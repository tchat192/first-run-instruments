#!/usr/bin/env node
/**
 * clay-burn — watch Clay credit burn, forecast exhaustion, attribute spikes.
 *
 *   clay credits ─┐                       ┌─ report: rate / hours-to-zero / cycle-end
 *   clay tables ──┼─▶ sample ─▶ ledger ───┼─ spikes: >N× median, tables that grew
 *   (rowCount)    ┘      ▲                └─ watch: loop + alert (stdout / Slack)
 *                        │
 *   clay routines get ───┴─▶ plan: estimatedCreditCost × items vs both balances
 *
 * Why this exists: Clay's dashboard and plugin skills give you a point-in-time
 * balance, a per-item estimate, and a static "expensive run" warning. None of
 * them watch the *rate* — the thing that tells you Thursday's table will
 * exhaust the month by Friday. This samples the two balances over time and
 * does the arithmetic Clay's own `routines` skill tells agents to do by hand.
 *
 * Frame: predictability and attribution. Not a pricing argument.
 *
 * Usage:
 *   clay-burn sample [--tables all|tbl_a,tbl_b] [--note "..."]
 *   clay-burn report [--window 6h] [--cycle-end 2026-09-01T00:00:00Z] [--json]
 *   clay-burn watch  --every 5m [--tables all] [--alert-pct 20] [--alert-hours 24] [--slack-webhook URL]
 *   clay-burn plan   <routineId> --items N
 * Env: CLAY_MODE=replay to read fixtures instead of spawning `clay`.
 */

import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { ClayError, getCredits, getRoutine, getTable, listTables, runClay, type ClayCliOptions } from "../../src/clay-cli.js";
import { BUDGETS, describeForecast, explainedShare, forecast, plan, spikes, type Forecast, type LedgerRecord, type WorkflowRunCost } from "./analyze.js";

const DEFAULT_LEDGER = path.resolve(".clay-burn", "ledger.jsonl");

/* ── ledger I/O ──────────────────────────────────────────────────────────── */

export async function readLedger(file: string): Promise<LedgerRecord[]> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  const out: LedgerRecord[] = [];
  for (const [i, line] of text.split("\n").entries()) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as LedgerRecord;
      if (typeof r.ts === "string" && typeof r.balance === "number" && (typeof r.actionExecutionBalance === "number" || r.actionExecutionBalance === null)) out.push(r);
      else process.stderr.write(`clay-burn: skipping malformed ledger line ${i + 1}\n`);
    } catch {
      process.stderr.write(`clay-burn: skipping unparsable ledger line ${i + 1}\n`);
    }
  }
  return out;
}

export async function appendLedger(file: string, rec: LedgerRecord): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await appendFile(file, JSON.stringify(rec) + "\n", "utf8");
}

/* ── sampling ────────────────────────────────────────────────────────────── */

export async function takeSample(opts: { tables?: string | undefined; workflows?: string | undefined; since?: string | undefined; note?: string | undefined; clay?: ClayCliOptions }): Promise<LedgerRecord> {
  const credits = await getCredits(opts.clay);
  const rec: LedgerRecord = { ts: new Date().toISOString(), balance: credits.balance, actionExecutionBalance: typeof credits.actionExecutionBalance === "number" ? credits.actionExecutionBalance : null };
  if (opts.note) rec.note = opts.note;
  if (opts.workflows) {
    // Reported per-run totals for runs created since the previous sample. Caveats: the `runs list` item shape is
    // inferred (see fixtures/FIXTURES.md); only the first 50 workflows and 50 runs are read per sample; a run's
    // total can land in a later sample than the balance drop it caused. This covers Workflows only — tables and
    // columns outside Workflows do not appear here.
    let wfIds: Array<{ id: string; name?: string }>;
    if (opts.workflows === "all") {
      const { data } = await runClay<{ data: Array<{ id: string; name?: string }> }>(["workflows", "list", "--limit", "50"], opts.clay);
      wfIds = data.map((w) => (w.name !== undefined ? { id: w.id, name: w.name } : { id: w.id }));
      if (data.length >= 50) process.stderr.write("clay-burn: reading the first 50 workflows only; pass --workflows id,id to choose\n");
    } else wfIds = opts.workflows.split(",").map((s) => s.trim()).filter(Boolean).map((id) => ({ id }));
    const sinceMs = opts.since ? Date.parse(opts.since) : Number.NEGATIVE_INFINITY;
    const runs: WorkflowRunCost[] = [];
    for (const wf of wfIds) {
      try {
        const list = await runClay<{ data?: Array<Record<string, unknown>>; runs?: Array<Record<string, unknown>> }>(["workflows", "runs", "list", wf.id, "--limit", "50"], opts.clay);
        const items = list.data ?? list.runs ?? [];
        for (const it of items) {
          const runId = String(it["id"] ?? it["runId"] ?? "");
          const createdAt = typeof it["createdAt"] === "string" ? it["createdAt"] : typeof it["created_at"] === "string" ? it["created_at"] : undefined;
          if (!runId || (createdAt && Date.parse(createdAt) <= sinceMs)) continue;
          const got = await runClay<Record<string, unknown>>(["workflows", "runs", "get", wf.id, runId], opts.clay);
          const entry: WorkflowRunCost = { workflowId: wf.id, runId, dataCreditsUsed: Number(got["dataCreditsUsed"] ?? 0), actionCreditsUsed: Number(got["actionCreditsUsed"] ?? 0) };
          if (wf.name !== undefined) entry.workflowName = wf.name;
          if (createdAt !== undefined) entry.createdAt = createdAt;
          runs.push(entry);
          if (runs.length >= 50) break;
        }
      } catch (e) {
        process.stderr.write(`clay-burn: could not read runs for ${wf.id}: ${(e as Error).message}\n`);
      }
    }
    rec.workflowRuns = runs;
  }
  if (opts.tables) {
    let ids: string[];
    if (opts.tables === "all") {
      const { data } = await listTables(opts.clay);
      ids = data.slice(0, 25).map((t) => t.id); // cap: each id is one CLI call
      if (data.length > 25) process.stderr.write(`clay-burn: sampling first 25 of ${data.length} tables; pass --tables id,id to choose\n`);
    } else {
      ids = opts.tables.split(",").map((s) => s.trim()).filter(Boolean);
    }
    const tables: Array<{ id: string; name?: string; rowCount: number }> = [];
    for (const id of ids) {
      try {
        const t = await getTable(id, opts.clay);
        if (typeof t.rowCount === "number") {
          const entry: { id: string; name?: string; rowCount: number } = { id, rowCount: t.rowCount };
          if (typeof t.name === "string") entry.name = t.name;
          tables.push(entry);
        }
      } catch (e) {
        process.stderr.write(`clay-burn: could not read ${id}: ${(e as Error).message}\n`);
      }
    }
    rec.tables = tables;
  }
  return rec;
}

/* ── reporting / alerting ────────────────────────────────────────────────── */

export interface Report {
  sampledAt: string | null;
  samples: number;
  forecasts: Forecast[];
  spikes: ReturnType<typeof spikes>;
}
export function buildReport(ledger: LedgerRecord[], o: { windowMs?: number; cycleEnd?: string | undefined }): Report {
  const last = ledger[ledger.length - 1];
  const fopts: { windowMs?: number; cycleEnd?: string } = {};
  if (o.windowMs !== undefined) fopts.windowMs = o.windowMs;
  if (o.cycleEnd !== undefined) fopts.cycleEnd = o.cycleEnd;
  return {
    sampledAt: last ? last.ts : null,
    samples: ledger.length,
    forecasts: BUDGETS.map((b) => forecast(ledger, b, fopts)),
    spikes: spikes(ledger, "balance"),
  };
}

export function renderReport(r: Report): string {
  const lines = [`clay-burn report — ${r.samples} samples${r.sampledAt ? `, last at ${r.sampledAt}` : ""}`];
  for (const f of r.forecasts) lines.push("  " + describeForecast(f));
  if (r.spikes.length) {
    lines.push(`  spikes (>${3}× median rate):`);
    for (const s of r.spikes) {
      const tables = s.activeTables.length ? `tables that grew: ${s.activeTables.map((t) => `${t.name ?? t.id} (+${t.rowsAdded} rows)`).join(", ")}` : "no table snapshot";
      const share = explainedShare(s);
      const wfs = s.activeWorkflows.length
        ? `workflow runs overlapping the interval (reported totals): ${s.activeWorkflows.map((w) => `${w.workflowName ?? w.workflowId} ${w.dataCreditsUsed} credits / ${w.actionCreditsUsed} actions over ${w.runs} run${w.runs === 1 ? "" : "s"}`).join(", ")}${share !== null ? ` — covering ${(share * 100).toFixed(0)}% of the interval's consumption` : ""}`
        : "no workflow runs recorded";
      lines.push(`    ${s.startTs} → ${s.endTs}: ${s.consumed} credits in ${s.hours.toFixed(2)}h (${s.factor.toFixed(1)}× median) — ${wfs}; ${tables}`);
    }
  }
  return lines.join("\n");
}

export interface AlertThresholds {
  pct?: number | undefined; // alert when balance < pct% of the first sampled balance in the ledger
  hours?: number | undefined; // alert when hoursToZero < hours
}
/** Returns alert strings; stateless — the watch loop dedupes. */
export function evaluateAlerts(ledger: LedgerRecord[], r: Report, th: AlertThresholds): string[] {
  const alerts: string[] = [];
  const first = ledger[0];
  for (const f of r.forecasts) {
    const name = f.budget === "balance" ? "data credits" : "action executions";
    const firstVal = first ? first[f.budget] : null;
    if (th.pct !== undefined && firstVal !== null && firstVal > 0 && f.current !== null) {
      const pct = (f.current / firstVal) * 100;
      if (pct < th.pct) alerts.push(`LOW ${name}: ${f.current} left (${pct.toFixed(0)}% of ${firstVal} at first sample)`);
    }
    if (th.hours !== undefined && f.hoursToZero !== null && f.hoursToZero < th.hours) {
      alerts.push(`RUNWAY ${name}: ${f.hoursToZero.toFixed(1)}h to zero at ${f.ratePerHour?.toFixed(1)}/h`);
    }
  }
  for (const s of r.spikes.slice(-1)) alerts.push(`SPIKE: ${s.consumed} credits in ${s.hours.toFixed(2)}h (${s.factor.toFixed(1)}× median)`);
  return alerts;
}

async function postSlack(webhook: string, text: string): Promise<void> {
  try {
    const res = await fetch(webhook, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
    if (!res.ok) process.stderr.write(`clay-burn: slack webhook returned ${res.status}\n`);
  } catch (e) {
    process.stderr.write(`clay-burn: slack webhook failed: ${(e as Error).message}\n`);
  }
}

/* ── helpers ─────────────────────────────────────────────────────────────── */

export function parseDuration(s: string): number {
  const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)$/.exec(s.trim());
  if (!m) throw new Error(`bad duration '${s}' (use e.g. 30s, 5m, 6h, 1d)`);
  const n = Number(m[1]);
  const unit = m[2]!;
  return n * ({ ms: 1, s: 1e3, m: 6e4, h: 3.6e6, d: 8.64e7 } as const)[unit as "ms" | "s" | "m" | "h" | "d"];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ── main ────────────────────────────────────────────────────────────────── */

export async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      ledger: { type: "string" },
      tables: { type: "string" },
      workflows: { type: "string" },
      note: { type: "string" },
      window: { type: "string", default: "6h" },
      "cycle-end": { type: "string" },
      json: { type: "boolean", default: false },
      every: { type: "string", default: "5m" },
      "alert-pct": { type: "string" },
      "alert-hours": { type: "string" },
      "slack-webhook": { type: "string" },
      items: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  const cmd = positionals[0];
  const ledgerFile = values.ledger ?? DEFAULT_LEDGER;
  const clay: ClayCliOptions = process.env["CLAY_MODE"] === "replay" ? { mode: "replay" } : {};

  if (!cmd || values.help) {
    process.stdout.write(
      [
        "clay-burn sample [--tables all|ids] [--workflows all|ids] [--note txt]",
        "clay-burn report [--window 6h] [--cycle-end ISO] [--json]",
        "clay-burn watch --every 5m [--tables all|ids] [--workflows all|ids] [--alert-pct 20] [--alert-hours 24] [--slack-webhook URL]",
        "clay-burn plan <routineId> --items N",
        "",
      ].join("\n"),
    );
    return cmd ? 0 : 2;
  }

  try {
    switch (cmd) {
      case "sample": {
        const prev = await readLedger(ledgerFile);
        const rec = await takeSample({ tables: values.tables, workflows: values.workflows, since: prev[prev.length - 1]?.ts, note: values.note, clay });
        await appendLedger(ledgerFile, rec);
        process.stdout.write(JSON.stringify(rec) + "\n");
        return 0;
      }
      case "report": {
        const ledger = await readLedger(ledgerFile);
        const r = buildReport(ledger, { windowMs: parseDuration(values.window ?? "6h"), cycleEnd: values["cycle-end"] });
        process.stdout.write((values.json ? JSON.stringify(r, null, 2) : renderReport(r)) + "\n");
        return 0;
      }
      case "watch": {
        const every = parseDuration(values.every ?? "5m");
        const th: AlertThresholds = {
          pct: values["alert-pct"] !== undefined ? Number(values["alert-pct"]) : undefined,
          hours: values["alert-hours"] !== undefined ? Number(values["alert-hours"]) : undefined,
        };
        const fired = new Set<string>();
        process.stderr.write(`clay-burn: watching every ${values.every}; ledger ${ledgerFile}\n`);
        for (;;) {
          const prev = await readLedger(ledgerFile);
          const rec = await takeSample({ tables: values.tables, workflows: values.workflows, since: prev[prev.length - 1]?.ts, clay });
          await appendLedger(ledgerFile, rec);
          const ledger = await readLedger(ledgerFile);
          const r = buildReport(ledger, { windowMs: parseDuration(values.window ?? "6h"), cycleEnd: values["cycle-end"] });
          process.stdout.write(renderReport(r) + "\n");
          for (const a of evaluateAlerts(ledger, r, th)) {
            const key = a.split(":")[0] ?? a; // dedupe per condition type
            if (fired.has(key)) continue;
            fired.add(key);
            process.stdout.write(`ALERT ${a}\n`);
            if (values["slack-webhook"]) await postSlack(values["slack-webhook"], `clay-burn: ${a}`);
          }
          await sleep(every);
        }
      }
      case "plan": {
        const routineId = positionals[1];
        if (!routineId) throw new Error("plan: routineId required");
        const items = Number(values.items);
        const [routine, credits] = await Promise.all([getRoutine(routineId, clay), getCredits(clay)]);
        const p = plan({ items, estimatedCreditCost: routine.estimatedCreditCost, credits });
        process.stdout.write(JSON.stringify(p, null, 2) + "\n");
        if (!p.estimateKnown) process.stderr.write("clay-burn: Clay returned no estimatedCreditCost for this routine; size it with a 1-item test run first.\n");
        else if (!p.fullyKnown && p.verdict === "unknown") process.stderr.write("clay-burn: one budget (estimate or balance) is unknown — the run is not confirmed to fit; size it with a 1-item test run first.\n");
        return p.verdict === "exceeds" ? 3 : 0;
      }
      default:
        process.stderr.write(`clay-burn: unknown command '${cmd}'\n`);
        return 2;
    }
  } catch (e) {
    if (e instanceof ClayError) {
      process.stderr.write(`clay-burn: ${e.name} [${e.code}] ${e.message}\n`);
      return e.code === "rate_limited" ? 4 : 1;
    }
    process.stderr.write(`clay-burn: ${(e as Error).message}\n`);
    return 1;
  }
}

if (process.argv[1] && /cli\.(ts|js)$/.test(process.argv[1])) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
