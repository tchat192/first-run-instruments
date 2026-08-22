/**
 * rules.ts — deterministic verification checks for Claygent output.
 *
 *   Source of truth: ./doctrine.md (canonical). The judge prompt copy is
 *   ./prompt.ts. This file ENCODES the doctrine's rule table as pure
 *   functions with stable ids (V01…). `SYNC.md` + sync.test.ts keep the
 *   three aligned.
 *
 *   Inputs are already-parsed rows plus (optionally) fetched page text.
 *   Network happens elsewhere (fetch.ts); these functions are pure so every
 *   rule has a golden test.
 */

export interface ClaimRow {
  id: string;
  /** The thing the claim is about, e.g. an organization name. */
  entity?: string | null;
  /** Registrable domain of the entity if known, e.g. "example.org". */
  entityDomain?: string | null;
  claim: string | null;
  found: boolean | null;
  sourceUrl: string | null;
  quote?: string | null;
  confidence?: string | number | null;
  asOf?: string | null;
}

export type Severity = "fail" | "warn";
export interface Finding {
  ruleId: RuleId;
  severity: Severity;
  message: string;
}
export type RuleId = "V01" | "V02" | "V03" | "V04" | "V05" | "V06" | "V07" | "V08" | "V09" | "V10" | "V11" | "V12";

export const RULE_IDS: ReadonlyArray<RuleId> = ["V01", "V02", "V03", "V04", "V05", "V06", "V07", "V08", "V09", "V10", "V11", "V12"];

/** Fetch outcome handed to the page-dependent rules. */
export interface PageInfo {
  status: number | null; // null = network failure / timeout
  text: string; // extracted visible text ("" if none)
  error?: string;
}

export interface RuleOptions {
  confidenceVocabulary?: ReadonlyArray<string> | undefined;
  duplicateThreshold?: number | undefined; // V11, default 5
}

/* ── normalization helpers ───────────────────────────────────────────────── */

export function normalizeText(s: string): string {
  return s
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[–—−]/g, "-")
    .replace(/ /g, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const NOT_FOUND_PHRASES = /^(not\s*found|n\/?a|none|null|unknown|no\s+(data|information|result)s?|could\s+not\s+(find|determine)|unable\s+to\s+(find|determine))\.?$/i;
export function isNotFoundPhrase(s: string | null | undefined): boolean {
  if (s === null || s === undefined) return true;
  const t = s.trim();
  return t.length === 0 || NOT_FOUND_PHRASES.test(t);
}

/** Numeric tokens in a claim, normalized: "1,200" → "1200", "12%" → "12", "$4.5M" → "4.5". Years included. */
export function numericTokens(claim: string): string[] {
  const out = new Set<string>();
  const re = /(?<![\w.])[$€£]?\d[\d,]*(?:\.\d+)?%?/g;
  for (const m of claim.matchAll(re)) {
    const raw = m[0]!.replace(/[$€£%]/g, "").replace(/,/g, "");
    if (raw.length === 0) continue;
    out.add(raw);
  }
  return [...out];
}

/** True if `num` (normalized) appears on the page in any common formatting. */
export function numberOnPage(num: string, pageText: string): boolean {
  const t = pageText.replace(/ /g, " ");
  const stripped = t.replace(/,/g, "");
  // exact token boundary on comma-stripped text, or with thousands separators re-inserted
  const esc = num.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?<![\\d.])${esc}(?![\\d])`);
  if (re.test(stripped)) return true;
  const withCommas = num.includes(".") ? num : num.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return withCommas !== num && t.includes(withCommas);
}

export function registrableDomain(host: string): string {
  const parts = host.toLowerCase().split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  // crude eTLD+1: treat 2-letter ccTLD second-level (co.uk, com.au) as part of the suffix
  const last = parts[parts.length - 1]!;
  const second = parts[parts.length - 2]!;
  if (last.length === 2 && ["co", "com", "org", "net", "ac", "gov", "edu"].includes(second)) return parts.slice(-3).join(".");
  return parts.slice(-2).join(".");
}

export function parseUrl(u: string | null | undefined): URL | null {
  if (!u || /\s/.test(u.trim()) === true && u.trim().includes(" ")) return null;
  try {
    const url = new URL(u.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.hostname) return null;
    return url;
  } catch {
    return null;
  }
}

/** Tokens worth matching for an entity name (drops stopwords/short tokens). */
export function significantTokens(name: string): string[] {
  const stop = new Set(["the", "of", "and", "for", "inc", "llc", "ltd", "co", "corp", "company", "group", "a", "an", "&"]);
  return normalizeText(name)
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !stop.has(t));
}

/** Fuzzy containment: longest run of consecutive quote tokens found in page, as a fraction of quote tokens. */
export function quoteCoverage(quote: string, pageText: string): number {
  const q = normalizeText(quote).replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  const p = normalizeText(pageText).replace(/[^a-z0-9\s]/g, " ");
  if (q.length === 0) return 0;
  const pTokens = p.split(/\s+/).filter(Boolean);
  const pJoined = " " + pTokens.join(" ") + " ";
  // try windows from longest to shortest; first hit gives coverage
  for (let len = q.length; len >= 1; len--) {
    for (let i = 0; i + len <= q.length; i++) {
      const window = " " + q.slice(i, i + len).join(" ") + " ";
      if (pJoined.includes(window)) return len / q.length;
    }
  }
  return 0;
}

/* ── rules: offline (no page needed) ─────────────────────────────────────── */

export function checkV01(row: ClaimRow): Finding | null {
  const bad: string[] = [];
  if (typeof row.found !== "boolean") bad.push("found must be boolean");
  if (row.found === true && (typeof row.claim !== "string" || row.claim.trim().length === 0)) bad.push("claim empty while found=true");
  for (const k of ["sourceUrl", "quote", "asOf"] as const) {
    const v = row[k];
    if (v !== undefined && v !== null && typeof v !== "string") bad.push(`${k} must be string|null`);
  }
  const c = row.confidence;
  if (c !== undefined && c !== null && typeof c !== "string" && typeof c !== "number") bad.push("confidence must be string|number|null");
  return bad.length ? { ruleId: "V01", severity: "fail", message: bad.join("; ") } : null;
}

export function checkV02(row: ClaimRow): Finding | null {
  if (row.found !== false) return null;
  const problems: string[] = [];
  if (row.sourceUrl && row.sourceUrl.trim().length > 0) problems.push("sourceUrl present under found=false");
  if (!isNotFoundPhrase(row.claim)) problems.push("claim text present under found=false");
  return problems.length ? { ruleId: "V02", severity: "fail", message: `not-found floor violated: ${problems.join("; ")}` } : null;
}

export function checkV03(row: ClaimRow): Finding | null {
  if (row.found !== true) return null;
  if (!row.sourceUrl || row.sourceUrl.trim().length === 0) return { ruleId: "V03", severity: "fail", message: "found=true without a sourceUrl" };
  return null;
}

export function checkV04(row: ClaimRow): Finding | null {
  if (!row.sourceUrl || row.sourceUrl.trim().length === 0) return null; // V03 owns absence
  if (/\s/.test(row.sourceUrl.trim())) return { ruleId: "V04", severity: "fail", message: "sourceUrl contains whitespace" };
  return parseUrl(row.sourceUrl) ? null : { ruleId: "V04", severity: "fail", message: `sourceUrl is not an absolute http(s) URL: ${row.sourceUrl.slice(0, 120)}` };
}

export function checkV06(row: ClaimRow): Finding | null {
  const url = parseUrl(row.sourceUrl);
  if (!url || !row.entityDomain) return null;
  const a = registrableDomain(url.hostname);
  const b = registrableDomain(row.entityDomain.replace(/^https?:\/\//, "").split("/")[0] ?? "");
  if (!b || a === b) return null;
  return { ruleId: "V06", severity: "warn", message: `citation host ${a} differs from entity domain ${b} (third-party source — spot-check)` };
}

export function checkV10(row: ClaimRow): Finding | null {
  const url = parseUrl(row.sourceUrl);
  if (!url || !row.claim) return null;
  const isHome = (url.pathname === "/" || url.pathname === "") && !url.search && !url.hash;
  const specific = /\d/.test(row.claim);
  return isHome && specific ? { ruleId: "V10", severity: "warn", message: "homepage cited for a claim with numbers/dates" } : null;
}

export function checkV12(row: ClaimRow, opts: RuleOptions): Finding | null {
  const vocab = opts.confidenceVocabulary;
  if (!vocab || vocab.length === 0 || row.confidence === null || row.confidence === undefined) return null;
  const c = String(row.confidence).toLowerCase();
  return vocab.map((v) => v.toLowerCase()).includes(c) ? null : { ruleId: "V12", severity: "warn", message: `confidence '${row.confidence}' not in vocabulary [${vocab.join(", ")}]` };
}

/** V11 is batch-level: returns a map rowId → Finding for rows sharing an over-used URL. */
export function checkV11(rows: ReadonlyArray<ClaimRow>, opts: RuleOptions): Map<string, Finding> {
  const threshold = opts.duplicateThreshold ?? 5;
  const byUrl = new Map<string, Set<string>>(); // url → distinct claims
  const rowsByUrl = new Map<string, string[]>();
  for (const r of rows) {
    const u = parseUrl(r.sourceUrl);
    if (!u || !r.claim) continue;
    const key = u.origin + u.pathname + u.search;
    if (!byUrl.has(key)) byUrl.set(key, new Set());
    byUrl.get(key)!.add(normalizeText(r.claim));
    if (!rowsByUrl.has(key)) rowsByUrl.set(key, []);
    rowsByUrl.get(key)!.push(r.id);
  }
  const out = new Map<string, Finding>();
  for (const [key, claims] of byUrl) {
    if (claims.size > threshold) {
      for (const id of rowsByUrl.get(key) ?? []) out.set(id, { ruleId: "V11", severity: "warn", message: `URL cited for ${claims.size} distinct claims (> ${threshold}): ${key.slice(0, 100)}` });
    }
  }
  return out;
}

/* ── rules: page-dependent ───────────────────────────────────────────────── */

export function checkV05(row: ClaimRow, page: PageInfo | null): Finding | null {
  if (!parseUrl(row.sourceUrl)) return null; // V04 owns malformed
  if (!page) return { ruleId: "V05", severity: "fail", message: "page not fetched (unreachable)" };
  if (page.status === null) return { ruleId: "V05", severity: "fail", message: `unreachable: ${page.error ?? "network error"}` };
  if (page.status >= 400) return { ruleId: "V05", severity: "fail", message: `HTTP ${page.status}` };
  if (page.text.trim().length === 0) return { ruleId: "V05", severity: "fail", message: "empty body" };
  return null;
}

export function checkV07(row: ClaimRow, page: PageInfo | null): Finding | null {
  if (!row.quote || row.quote.trim().length === 0 || !page || page.status === null || page.status >= 400) return null;
  const cov = quoteCoverage(row.quote, page.text);
  return cov >= 0.9 ? null : { ruleId: "V07", severity: "fail", message: `quote not found verbatim on page (best contiguous coverage ${(cov * 100).toFixed(0)}%)` };
}

export function checkV08(row: ClaimRow, page: PageInfo | null): Finding | null {
  if (!row.claim || !page || page.status === null || page.status >= 400) return null;
  const nums = numericTokens(row.claim);
  if (nums.length === 0) return null;
  const missing = nums.filter((n) => !numberOnPage(n, page.text));
  return missing.length ? { ruleId: "V08", severity: "fail", message: `numbers in claim not on page: ${missing.join(", ")}` } : null;
}

export function checkV09(row: ClaimRow, page: PageInfo | null): Finding | null {
  if (!row.entity || !page || page.status === null || page.status >= 400) return null;
  const toks = significantTokens(row.entity);
  if (toks.length === 0) return null;
  const pageNorm = normalizeText(page.text).replace(/[^a-z0-9\s-]/g, " ");
  const hits = toks.filter((t) => pageNorm.includes(t)).length;
  const need = Math.min(2, toks.length);
  return hits >= need ? null : { ruleId: "V09", severity: "fail", message: `entity '${row.entity}' not named on page (${hits}/${toks.length} tokens)` };
}

/* ── orchestration of the deterministic layer ────────────────────────────── */

export interface DeterministicResult {
  findings: Finding[];
  /** true when no `fail` finding — the row may go to the judge. */
  passed: boolean;
  /** true when the row is a clean not-found (found=false, no URL/claim). */
  notFoundOk: boolean;
}

export function runOfflineRules(row: ClaimRow, opts: RuleOptions = {}): Finding[] {
  return [checkV01(row), checkV02(row), checkV03(row), checkV04(row), checkV06(row), checkV10(row), checkV12(row, opts)].filter((f): f is Finding => f !== null);
}

export function runPageRules(row: ClaimRow, page: PageInfo | null): Finding[] {
  return [checkV05(row, page), checkV07(row, page), checkV08(row, page), checkV09(row, page)].filter((f): f is Finding => f !== null);
}

export function summarize(findings: Finding[], row: ClaimRow): DeterministicResult {
  const passed = !findings.some((f) => f.severity === "fail");
  const notFoundOk = row.found === false && passed;
  return { findings, passed, notFoundOk };
}
