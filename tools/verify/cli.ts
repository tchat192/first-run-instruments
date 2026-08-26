#!/usr/bin/env node
/**
 * claygent-verify — second-pass verification of Claygent output.
 *
 *   --input rows.json            (array of ClaimRow, or of raw objects + --map)
 *   --table tbl_xxx [--map ...]  (live: `clay tables rows list`, paged)
 *   --map claim=Claim,url=Source URL,found=Found,quote=Quote,entity=Name,entityDomain=Domain,confidence=Confidence,asOf=As of
 *   --judge anthropic|none       (default: anthropic if ANTHROPIC_API_KEY or an `ant auth` profile is present, else none)
 *   --fixture-pages pages.json   (use replay page text instead of the network)
 *   --fake-judge judge.json      (use scripted FakeJudge answers instead of a model)
 *   --fixture-report-header      (prepend five reproducibility lines to markdown)
 *   --model claude-opus-5        (judge model)
 *   --max-judge N                (cap model calls)
 *   --out report.json --md report.md
 *   --push-webhook URL           (create one row per result in a REVIEW table via its inbound webhook; exit 5 if any POST fails)
 *   --confidence-vocab high,medium,low
 *
 * Env: CLAY_MODE=replay reads `clay` fixtures; VERIFY_FETCH=fake uses ./golden/pages.json.
 */

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { ClayError, listRows, type ClayCliOptions, type ClayRow } from "../../src/clay-cli.js";
import { FakeFetcher, LiveFetcher, type Fetcher } from "./fetch.js";
import { AnthropicJudge, FakeJudge, JudgeOutput, type Judge } from "./judge.js";
import type { ClaimRow, PageInfo } from "./rubric/rules.js";
import { renderMarkdown, verifyBatch } from "./verify.js";

const here = path.dirname(fileURLToPath(import.meta.url));

export interface FieldMap {
  claim: string;
  url: string;
  found?: string | undefined;
  quote?: string | undefined;
  entity?: string | undefined;
  entityDomain?: string | undefined;
  confidence?: string | undefined;
  asOf?: string | undefined;
  id?: string | undefined;
}

interface FakeJudgeFixture {
  script: Array<{ claimIncludes: string; answer: JudgeOutput }>;
  fallback?: JudgeOutput;
}

function shellArg(s: string): string {
  return /^[A-Za-z0-9_./:=,-]+$/.test(s) ? s : `'${s.replace(/'/g, `'"'"'`)}'`;
}

async function loadFakeJudge(file: string): Promise<FakeJudge> {
  const parsed = JSON.parse(await readFile(file, "utf8")) as Partial<FakeJudgeFixture>;
  if (!Array.isArray(parsed.script)) throw new Error("--fake-judge fixture needs a script array");
  const script = parsed.script.map((entry, i) => {
    if (!entry || typeof entry.claimIncludes !== "string") throw new Error(`--fake-judge script[${i}] needs claimIncludes`);
    return { claimIncludes: entry.claimIncludes, answer: JudgeOutput.parse(entry.answer) };
  });
  const fallback = parsed.fallback === undefined ? undefined : JudgeOutput.parse(parsed.fallback);
  return fallback ? new FakeJudge(script, fallback) : new FakeJudge(script);
}

export function parseMap(s: string | undefined): FieldMap | null {
  if (!s) return null;
  const m: Record<string, string> = {};
  for (const part of s.split(",")) {
    const i = part.indexOf("=");
    if (i <= 0) throw new Error(`bad --map entry '${part}' (use key=Field Name)`);
    m[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  if (!m["claim"] || !m["url"]) throw new Error("--map needs at least claim=… and url=…");
  return { claim: m["claim"], url: m["url"], found: m["found"], quote: m["quote"], entity: m["entity"], entityDomain: m["entityDomain"], confidence: m["confidence"], asOf: m["asOf"], id: m["id"] };
}

/** Pull a value out of a raw object or a Clay row (cells are { status, value }). */
function cellValue(obj: Record<string, unknown>, field: string | undefined): unknown {
  if (!field) return undefined;
  const v = obj[field];
  if (v && typeof v === "object" && "status" in (v as Record<string, unknown>)) {
    const c = v as { status: string; value?: unknown };
    return c.status === "success" ? c.value : null;
  }
  return v;
}

function toBool(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  if (typeof v === "string") {
    const t = v.trim().toLowerCase();
    if (["true", "yes", "found", "1"].includes(t)) return true;
    if (["false", "no", "not found", "0", ""].includes(t)) return false;
  }
  if (v === null || v === undefined) return null;
  return null;
}

export function mapRows(raw: ReadonlyArray<Record<string, unknown>>, map: FieldMap | null): ClaimRow[] {
  return raw.map((o, i) => {
    if (!map) {
      // already ClaimRow-shaped
      const r = o as Partial<ClaimRow>;
      return { id: String(r.id ?? i + 1), entity: r.entity ?? null, entityDomain: r.entityDomain ?? null, claim: r.claim ?? null, found: typeof r.found === "boolean" ? r.found : toBool(r.found), sourceUrl: r.sourceUrl ?? null, quote: r.quote ?? null, confidence: r.confidence ?? null, asOf: r.asOf ?? null };
    }
    const claim = cellValue(o, map.claim);
    const url = cellValue(o, map.url);
    const foundRaw = cellValue(o, map.found);
    const found = map.found ? toBool(foundRaw) : (typeof claim === "string" && claim.trim().length > 0) || (typeof url === "string" && url.trim().length > 0); // no found column: infer
    const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
    return {
      id: String(cellValue(o, map.id) ?? o["id"] ?? i + 1),
      entity: str(cellValue(o, map.entity)),
      entityDomain: str(cellValue(o, map.entityDomain)),
      claim: str(claim),
      found,
      sourceUrl: str(url),
      quote: str(cellValue(o, map.quote)),
      confidence: (cellValue(o, map.confidence) as string | number | null | undefined) ?? null,
      asOf: str(cellValue(o, map.asOf)),
    };
  });
}

async function readTableRows(tableId: string, clay: ClayCliOptions): Promise<ClayRow[]> {
  const out: ClayRow[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 1000; page++) {
    const res = await listRows(tableId, clay, cursor ? ["--cursor", cursor] : []);
    out.push(...res.data);
    if (!res.cursor) break;
    cursor = res.cursor;
  }
  return out;
}

export async function main(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      input: { type: "string" },
      table: { type: "string" },
      map: { type: "string" },
      judge: { type: "string" },
      "fixture-pages": { type: "string" },
      "fake-judge": { type: "string" },
      "fixture-report-header": { type: "boolean", default: false },
      model: { type: "string", default: "claude-opus-5" },
      "max-judge": { type: "string" },
      out: { type: "string" },
      md: { type: "string" },
      "push-webhook": { type: "string" },
      "confidence-vocab": { type: "string" },
      concurrency: { type: "string", default: "4" },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help || (!values.input && !values.table)) {
    process.stdout.write("claygent-verify --input rows.json | --table tbl_x [--map claim=..,url=..,found=..] [--judge anthropic|none] [--fixture-pages pages.json] [--fake-judge judge.json] [--fixture-report-header] [--model m] [--max-judge N] [--out r.json] [--md r.md] [--push-webhook URL]\n");
    return values.help ? 0 : 2;
  }
  try {
    const map = parseMap(values.map);
    let raw: Record<string, unknown>[];
    if (values.input) {
      const text = await readFile(values.input, "utf8");
      const parsed = JSON.parse(text) as unknown;
      if (!Array.isArray(parsed)) throw new Error("--input must be a JSON array");
      raw = parsed as Record<string, unknown>[];
    } else {
      const clay: ClayCliOptions = process.env["CLAY_MODE"] === "replay" ? { mode: "replay" } : {};
      raw = (await readTableRows(values.table!, clay)) as unknown as Record<string, unknown>[];
    }
    const rows = mapRows(raw, map);
    if (rows.length === 0) {
      process.stderr.write("claygent-verify: no rows\n");
      return 0;
    }

    let fetcher: Fetcher;
    if (values["fixture-pages"] || process.env["VERIFY_FETCH"] === "fake") {
      const pagesFile = values["fixture-pages"] ?? path.join(here, "golden", "pages.json");
      const pages = JSON.parse(await readFile(pagesFile, "utf8")) as Record<string, PageInfo>;
      fetcher = new FakeFetcher(pages);
    } else fetcher = new LiveFetcher();

    if (values["fake-judge"] && values.judge) throw new Error("use either --fake-judge or --judge, not both");
    const wantJudge = values["fake-judge"] ? "fake" : (values.judge ?? (process.env["ANTHROPIC_API_KEY"] ? "anthropic" : "none"));
    let judge: Judge | null = null;
    if (wantJudge === "anthropic") judge = new AnthropicJudge({ model: values.model ?? "claude-opus-5" });
    else if (wantJudge === "fake") judge = await loadFakeJudge(values["fake-judge"]!);
    else if (wantJudge !== "none") throw new Error(`--judge must be anthropic|none`);

    if (values["fixture-report-header"] && (!values["fixture-pages"] || !values["fake-judge"])) {
      throw new Error("--fixture-report-header needs --fixture-pages and --fake-judge");
    }

    const vocab = values["confidence-vocab"] ? values["confidence-vocab"].split(",").map((s) => s.trim()) : undefined;
    const maxJudge = values["max-judge"] !== undefined ? Number(values["max-judge"]) : undefined;
    const opts: Parameters<typeof verifyBatch>[1] = { fetcher, judge, concurrency: Number(values.concurrency ?? 4), rules: { confidenceVocabulary: vocab } };
    if (maxJudge !== undefined) opts.maxJudge = maxJudge;
    const { results, summary } = await verifyBatch(rows, opts);

    const report = renderMarkdown(results, summary);
    const md = values["fixture-report-header"]
      ? [
          `> This is the verifier's generated evaluation report over replay rows from \`${values.input}\`.`,
          `> Page reads came from \`${values["fixture-pages"]}\` through \`FakeFetcher\`.`,
          `> Semantic judgments came from \`${values["fake-judge"]}\` through \`FakeJudge\`.`,
          "> The run makes no network calls and needs no API key.",
          `> Regenerate: \`node --import tsx tools/verify/cli.ts ${argv.map(shellArg).join(" ")}\``,
          "",
          report,
        ].join("\n")
      : report;
    if (values.md) await writeFile(values.md, md, "utf8");
    if (values.out) await writeFile(values.out, JSON.stringify({ results, summary }, null, 2), "utf8");
    if (!values.md && !values.out) process.stdout.write(md + "\n");
    else process.stdout.write(`claygent-verify: ${summary.rows} rows → supported ${summary.byStatus.supported}, rejected ${summary.byStatus.rejected}, not-found-ok ${summary.byStatus.not_found_ok}, unjudged ${summary.byStatus.unjudged} (${summary.judgeCalls} judge calls)\n`);

    if (values["push-webhook"]) {
      // This creates rows in a REVIEW table through its inbound webhook source. It is not a
      // write-back to the source table — the CLI/API cannot write cells (see README).
      let ok = 0;
      const failed: string[] = [];
      for (const r of results) {
        try {
          const res = await fetch(values["push-webhook"], { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: r.id, status: r.status, findings: r.findings.map((f) => `${f.ruleId} ${f.severity}: ${f.message}`).join(" | "), judge_verdict: r.judged?.verdict ?? null, judge_reasoning: r.judged?.reasoning ?? null }) });
          if (res.ok) ok++;
          else failed.push(`${r.id} (HTTP ${res.status})`);
        } catch (e) {
          failed.push(`${r.id} (${(e as Error).message})`);
        }
      }
      process.stderr.write(`claygent-verify: created ${ok}/${results.length} review rows via webhook${failed.length ? `; failed: ${failed.slice(0, 10).join(", ")}${failed.length > 10 ? ", …" : ""}` : ""}\n`);
      if (failed.length) return 5;
    }
    return 0;
  } catch (e) {
    if (e instanceof ClayError) {
      process.stderr.write(`claygent-verify: ${e.name} [${e.code}] ${e.message}\n`);
      return e.code === "rate_limited" ? 4 : 1;
    }
    process.stderr.write(`claygent-verify: ${(e as Error).message}\n`);
    return 1;
  }
}

if (process.argv[1] && /cli\.(ts|js)$/.test(process.argv[1])) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
