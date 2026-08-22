/**
 * verify.ts — orchestrates the two layers over a batch of Claygent rows.
 *
 *   rows ──▶ offline rules (V01–V04,V06,V10,V12) + batch V11
 *              │ fail → REJECTED (no fetch, no judge)
 *              ▼
 *          fetch page ──▶ page rules (V05,V07,V08,V09)
 *              │ fail → REJECTED (no judge)
 *              ▼
 *          judge (meaning) ──▶ supported | partial | unsupported | contradicted
 *              │
 *              ▼
 *          post-check: supporting_span must be on the page (V07-class) else demote
 *
 *   found=false rows that pass V02 are NOT_FOUND_OK and never fetched.
 */

import type { Fetcher } from "./fetch.js";
import type { Judge, JudgeResult } from "./judge.js";
import { checkV11, quoteCoverage, runOfflineRules, runPageRules, summarize, type ClaimRow, type Finding, type PageInfo, type RuleOptions } from "./rubric/rules.js";

export type FinalStatus = "supported" | "partial" | "unsupported" | "contradicted" | "rejected" | "not_found_ok" | "unjudged";

export interface RowResult {
  id: string;
  status: FinalStatus;
  findings: Finding[];
  page?: { status: number | null; chars: number; error?: string };
  judged?: JudgeResult;
  /** Set when the judge's supporting_span was not found on the page. */
  spanMismatch?: boolean;
}

export interface BatchSummary {
  rows: number;
  byStatus: Record<FinalStatus, number>;
  rates: {
    fabricationUnderNotFound: number; // V02 fails / found=false rows
    deadUrl: number; // V05 fails / rows with a URL
    numberMismatch: number; // V08 fails / rows checked for numbers
    quoteMismatch: number; // V07 fails / rows with a quote
    supportRateAmongJudged: number; // supported / judged
  };
  spotCheckFirst: Array<{ id: string; reason: string }>;
  judgeCalls: number;
}

export interface VerifyOptions {
  fetcher: Fetcher;
  judge: Judge | null; // null = deterministic only
  rules?: RuleOptions;
  maxJudge?: number; // cap judge calls per batch
  concurrency?: number; // fetch/judge concurrency, default 4
  onRow?: (r: RowResult) => void;
}

export async function verifyBatch(rows: ReadonlyArray<ClaimRow>, opts: VerifyOptions): Promise<{ results: RowResult[]; summary: BatchSummary }> {
  if (!rows) throw new Error("verifyBatch: rows is required");
  const ruleOpts = opts.rules ?? {};
  const dup = checkV11(rows, ruleOpts);
  const maxJudge = opts.maxJudge ?? Number.POSITIVE_INFINITY;
  let judgeCalls = 0;
  const conc = Math.max(1, opts.concurrency ?? 4);

  const results: RowResult[] = new Array(rows.length);
  let next = 0;
  const worker = async () => {
    while (next < rows.length) {
      const i = next++;
      const row = rows[i]!;
      const r = await verifyRow(row, dup.get(row.id), ruleOpts, opts, () => {
        if (judgeCalls >= maxJudge) return false;
        judgeCalls++;
        return true;
      });
      results[i] = r;
      opts.onRow?.(r);
    }
  };
  await Promise.all(Array.from({ length: Math.min(conc, rows.length || 1) }, worker));
  return { results, summary: summarize_(rows, results, judgeCalls) };
}

async function verifyRow(row: ClaimRow, dupFinding: Finding | undefined, ruleOpts: RuleOptions, opts: VerifyOptions, takeJudgeSlot: () => boolean): Promise<RowResult> {
  const findings = runOfflineRules(row, ruleOpts);
  if (dupFinding) findings.push(dupFinding);
  let det = summarize(findings, row);
  if (!det.passed) return { id: row.id, status: "rejected", findings };
  if (det.notFoundOk) return { id: row.id, status: "not_found_ok", findings };
  if (!row.sourceUrl) return { id: row.id, status: "rejected", findings: [...findings, { ruleId: "V03", severity: "fail", message: "no sourceUrl" }] };

  let page: PageInfo;
  try {
    page = await opts.fetcher.get(row.sourceUrl);
  } catch (e) {
    page = { status: null, text: "", error: (e as Error).message };
  }
  findings.push(...runPageRules(row, page));
  det = summarize(findings, row);
  const pageMeta = { status: page.status, chars: page.text.length, ...(page.error ? { error: page.error } : {}) };
  if (!det.passed) return { id: row.id, status: "rejected", findings, page: pageMeta };

  if (!opts.judge || !row.claim || !takeJudgeSlot()) return { id: row.id, status: "unjudged", findings, page: pageMeta };
  let judged: JudgeResult;
  try {
    judged = await opts.judge.judge({ entity: row.entity ?? null, claim: row.claim, url: row.sourceUrl, pageText: page.text });
  } catch (e) {
    findings.push({ ruleId: "V05", severity: "warn", message: `judge unavailable: ${(e as Error).message}` });
    return { id: row.id, status: "unjudged", findings, page: pageMeta };
  }
  // Post-check: the span the judge quotes must really be on the page. The doctrine
  // classes a fabricated span as a V07 failure, so the judge's answer is rejected,
  // not softened — the row goes back to a human with the judge output attached.
  let spanMismatch = false;
  let status: FinalStatus = judged.verdict;
  if (judged.supporting_span && judged.supporting_span.trim().length > 0) {
    const cov = quoteCoverage(judged.supporting_span, page.text);
    if (cov < 0.9) {
      spanMismatch = true;
      status = "rejected";
      findings.push({ ruleId: "V07", severity: "fail", message: `judge's supporting_span not found verbatim on page (coverage ${(cov * 100).toFixed(0)}%) — judge output rejected` });
    }
  }
  return { id: row.id, status, findings, page: pageMeta, judged, spanMismatch };
}

function summarize_(rows: ReadonlyArray<ClaimRow>, results: RowResult[], judgeCalls: number): BatchSummary {
  const byStatus: Record<FinalStatus, number> = { supported: 0, partial: 0, unsupported: 0, contradicted: 0, rejected: 0, not_found_ok: 0, unjudged: 0 };
  for (const r of results) byStatus[r.status]++;
  const has = (r: RowResult, id: string, sev?: "fail" | "warn") => r.findings.some((f) => f.ruleId === id && (!sev || f.severity === sev));
  const notFoundRows = rows.filter((r) => r.found === false).length;
  const urlRows = rows.filter((r) => r.sourceUrl && r.sourceUrl.trim()).length;
  const quoteRows = rows.filter((r) => r.quote && r.quote.trim()).length;
  const numberRows = rows.filter((r) => r.claim && /\d/.test(r.claim) && r.found === true).length;
  const judged = results.filter((r) => r.judged).length;
  const rate = (n: number, d: number) => (d > 0 ? n / d : 0);
  const spot = results
    .filter((r) => r.status !== "rejected" && r.findings.some((f) => f.severity === "warn"))
    .map((r) => ({ id: r.id, reason: r.findings.filter((f) => f.severity === "warn").map((f) => `${f.ruleId}: ${f.message}`).join(" | ") }))
    .slice(0, 25);
  return {
    rows: rows.length,
    byStatus,
    rates: {
      fabricationUnderNotFound: rate(results.filter((r) => has(r, "V02", "fail")).length, notFoundRows),
      deadUrl: rate(results.filter((r) => has(r, "V05", "fail")).length, urlRows),
      numberMismatch: rate(results.filter((r) => has(r, "V08", "fail")).length, numberRows),
      quoteMismatch: rate(results.filter((r) => has(r, "V07", "fail")).length, quoteRows),
      supportRateAmongJudged: rate(byStatus.supported, judged),
    },
    spotCheckFirst: spot,
    judgeCalls,
  };
}

/* ── rendering ───────────────────────────────────────────────────────────── */

export function renderMarkdown(results: RowResult[], s: BatchSummary): string {
  const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
  const lines: string[] = [];
  lines.push(`# claygent-verify report`);
  lines.push("");
  lines.push(`${s.rows} rows · supported ${s.byStatus.supported} · partial ${s.byStatus.partial} · unsupported ${s.byStatus.unsupported} · contradicted ${s.byStatus.contradicted} · rejected ${s.byStatus.rejected} · not-found-ok ${s.byStatus.not_found_ok} · unjudged ${s.byStatus.unjudged} · judge calls ${s.judgeCalls}`);
  lines.push("");
  lines.push(`| rate | value |`);
  lines.push(`|---|---|`);
  lines.push(`| fabrication under not-found (V02) | ${pct(s.rates.fabricationUnderNotFound)} |`);
  lines.push(`| dead or unreachable URLs (V05) | ${pct(s.rates.deadUrl)} |`);
  lines.push(`| numbers not on page (V08) | ${pct(s.rates.numberMismatch)} |`);
  lines.push(`| quotes not verbatim (V07) | ${pct(s.rates.quoteMismatch)} |`);
  lines.push(`| support rate among judged | ${pct(s.rates.supportRateAmongJudged)} |`);
  lines.push("");
  lines.push(`| id | status | findings | judge |`);
  lines.push(`|---|---|---|---|`);
  for (const r of results) {
    const f = r.findings.map((x) => `${x.ruleId}${x.severity === "warn" ? "?" : "!"} ${x.message}`).join("<br>") || "—";
    const j = r.judged ? `${r.judged.verdict} (${r.judged.confidence.toFixed(2)})${r.spanMismatch ? " span-mismatch" : ""}: ${r.judged.reasoning}` : "—";
    lines.push(`| ${r.id} | ${r.status} | ${f.replace(/\|/g, "\\|")} | ${j.replace(/\|/g, "\\|")} |`);
  }
  if (s.spotCheckFirst.length) {
    lines.push("");
    lines.push(`## Spot-check first`);
    for (const x of s.spotCheckFirst) lines.push(`- ${x.id}: ${x.reason}`);
  }
  return lines.join("\n");
}
