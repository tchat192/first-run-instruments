/**
 * burn/analyze.ts — pure functions over a credit ledger.
 *
 *   ledger.jsonl ──▶ rate(window) ──▶ forecast(cycleEnd) ──▶ alerts
 *        │                                   │
 *        └──▶ spikes(factor) ──▶ attribute(active tables in the spike window)
 *
 * Everything here is deterministic and side-effect free so it can be tested
 * against synthetic ledgers. The CLI (cli.ts) does the I/O.
 *
 * Clay exposes two independent budgets (`clay credits` →
 * `{ balance, actionExecutionBalance }`); every function treats them
 * separately because running out of either blocks a run.
 */

export interface LedgerRecord {
  /** ISO-8601 timestamp of the sample. */
  ts: string;
  balance: number;
  /** null when the workspace does not report an action-execution balance (the field is optional on Clay's side). */
  actionExecutionBalance: number | null;
  /** Optional snapshot of table row counts at sample time (heuristic attribution). */
  tables?: ReadonlyArray<{ id: string; name?: string; rowCount: number }>;
  /**
   * Optional: workflow runs that completed since the previous sample, with the
   * exact credits Clay reports for each (`clay workflows runs get` →
   * dataCreditsUsed / actionCreditsUsed). Exact attribution, workflows only.
   */
  workflowRuns?: ReadonlyArray<WorkflowRunCost>;
  note?: string;
}

export interface WorkflowRunCost {
  workflowId: string;
  workflowName?: string;
  runId: string;
  dataCreditsUsed: number;
  actionCreditsUsed: number;
  createdAt?: string;
}

export type Budget = "balance" | "actionExecutionBalance";
export const BUDGETS: ReadonlyArray<Budget> = ["balance", "actionExecutionBalance"];

const HOUR_MS = 3_600_000;

function tsMs(r: LedgerRecord): number {
  const t = Date.parse(r.ts);
  if (!Number.isFinite(t)) throw new Error(`burn/analyze: bad timestamp ${JSON.stringify(r.ts)}`);
  return t;
}

/** Sort ascending by time; drops nothing. */
export function sortLedger(records: ReadonlyArray<LedgerRecord>): LedgerRecord[] {
  return [...records].sort((a, b) => tsMs(a) - tsMs(b));
}

/**
 * Consecutive (prev, next) pairs where the budget went DOWN — i.e. consumption.
 * A balance that goes UP is a refill / cycle reset, not negative burn, so it
 * starts a new segment instead of producing a negative delta.
 */
export interface Interval {
  startTs: string;
  endTs: string;
  hours: number;
  consumed: number; // credits consumed in the interval (>= 0)
  ratePerHour: number;
}
export function intervals(records: ReadonlyArray<LedgerRecord>, budget: Budget): Interval[] {
  const s = sortLedger(records);
  const out: Interval[] = [];
  for (let i = 1; i < s.length; i++) {
    const a = s[i - 1]!;
    const b = s[i]!;
    const hours = (tsMs(b) - tsMs(a)) / HOUR_MS;
    if (hours <= 0) continue;
    const av = a[budget];
    const bv = b[budget];
    if (av === null || bv === null) continue; // budget not reported on one side: no interval
    const delta = av - bv;
    if (delta < 0) continue; // refill or reset: skip, do not count as burn
    out.push({ startTs: a.ts, endTs: b.ts, hours, consumed: delta, ratePerHour: delta / hours });
  }
  return out;
}

/** Credits/hour over the trailing window (default 6h), time-weighted. null when < 2 samples in window. */
export function burnRate(records: ReadonlyArray<LedgerRecord>, budget: Budget, windowMs = 6 * HOUR_MS, nowMs?: number): number | null {
  const s = sortLedger(records);
  if (s.length < 2) return null;
  const end = nowMs ?? tsMs(s[s.length - 1]!);
  const since = end - windowMs;
  const inWin = s.filter((r) => tsMs(r) >= since);
  if (inWin.length < 2) return null;
  const iv = intervals(inWin, budget);
  const hours = iv.reduce((acc, x) => acc + x.hours, 0);
  if (hours <= 0) return null;
  const consumed = iv.reduce((acc, x) => acc + x.consumed, 0);
  return consumed / hours;
}

/** Median of a list; null for empty. */
export function median(xs: ReadonlyArray<number>): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export interface Forecast {
  budget: Budget;
  /** number of samples in the ledger (0 = nothing sampled yet). */
  samples: number;
  /** null when the workspace does not report this budget (or nothing sampled yet). */
  current: number | null;
  ratePerHour: number | null;
  /** Hours until the budget hits zero at the trailing rate; null if rate is 0/unknown. */
  hoursToZero: number | null;
  /** Projected balance at cycleEnd at the trailing rate; null if cycleEnd not given or rate unknown. */
  projectedAtCycleEnd: number | null;
  /** "insufficient" (<3 samples) | "low" (<6) | "ok". Sample count is a proxy; we are honest about it. */
  confidence: "insufficient" | "low" | "ok";
}
export function forecast(records: ReadonlyArray<LedgerRecord>, budget: Budget, opts: { windowMs?: number; cycleEnd?: string; now?: string } = {}): Forecast {
  const s = sortLedger(records);
  const last = s[s.length - 1];
  const current: number | null = last ? last[budget] : null;
  const nowMs = opts.now ? Date.parse(opts.now) : last ? tsMs(last) : Date.now();
  const rate = current === null ? null : burnRate(s, budget, opts.windowMs ?? 6 * HOUR_MS, nowMs);
  const hoursToZero = rate && rate > 0 && current !== null ? current / rate : null;
  let projectedAtCycleEnd: number | null = null;
  if (opts.cycleEnd && rate !== null && current !== null) {
    const endMs = Date.parse(opts.cycleEnd);
    if (Number.isFinite(endMs)) projectedAtCycleEnd = Math.max(0, current - rate * ((endMs - nowMs) / HOUR_MS));
  }
  const n = s.length;
  const confidence: Forecast["confidence"] = n < 3 ? "insufficient" : n < 6 ? "low" : "ok";
  return { budget, samples: n, current, ratePerHour: rate, hoursToZero, projectedAtCycleEnd, confidence };
}

/** Intervals whose rate exceeds `factor` × the median rate of all intervals (needs ≥ 4 intervals). */
export interface Spike extends Interval {
  factor: number;
  /** Tables whose rowCount changed during the interval (heuristic attribution). */
  activeTables: Array<{ id: string; name?: string; rowsAdded: number }>;
  /** Workflows with runs in the interval and their exact credit totals. */
  activeWorkflows: Array<{ workflowId: string; workflowName?: string; runs: number; dataCreditsUsed: number; actionCreditsUsed: number }>;
}
export function spikes(records: ReadonlyArray<LedgerRecord>, budget: Budget, factor = 3): Spike[] {
  const s = sortLedger(records);
  const iv = intervals(s, budget);
  if (iv.length < 4) return [];
  const med = median(iv.map((x) => x.ratePerHour));
  if (med === null || med <= 0) return [];
  const byTs = new Map(s.map((r) => [r.ts, r] as const));
  return iv
    .filter((x) => x.ratePerHour > factor * med)
    .map((x) => ({ ...x, factor: x.ratePerHour / med, activeTables: tablesActiveBetween(byTs.get(x.startTs), byTs.get(x.endTs)), activeWorkflows: workflowsActiveAt(byTs.get(x.endTs)) }));
}

/** Exact attribution: workflow runs recorded on the sample that closes an interval, summed per workflow. */
export function workflowsActiveAt(b: LedgerRecord | undefined): Spike["activeWorkflows"] {
  if (!b?.workflowRuns || b.workflowRuns.length === 0) return [];
  const agg = new Map<string, Spike["activeWorkflows"][number]>();
  for (const r of b.workflowRuns) {
    const cur = agg.get(r.workflowId) ?? { workflowId: r.workflowId, runs: 0, dataCreditsUsed: 0, actionCreditsUsed: 0 };
    if (r.workflowName !== undefined && cur.workflowName === undefined) cur.workflowName = r.workflowName;
    cur.runs += 1;
    cur.dataCreditsUsed += Number.isFinite(r.dataCreditsUsed) ? r.dataCreditsUsed : 0;
    cur.actionCreditsUsed += Number.isFinite(r.actionCreditsUsed) ? r.actionCreditsUsed : 0;
    agg.set(r.workflowId, cur);
  }
  return [...agg.values()].sort((x, y) => y.dataCreditsUsed - x.dataCreditsUsed);
}

/**
 * Share of an interval's consumption covered by the reported totals of workflow
 * runs that overlap it (0–1, or null when no runs). "Covered", not "explained":
 * a run's total may land in a later sample, and tables/columns outside
 * Workflows are not visible here at all.
 */
export function explainedShare(spike: Spike): number | null {
  const wf = spike.activeWorkflows.reduce((acc, w) => acc + w.dataCreditsUsed, 0);
  if (spike.activeWorkflows.length === 0) return null;
  return spike.consumed > 0 ? Math.min(1, wf / spike.consumed) : null;
}

/** Tables whose rowCount rose between two samples (both must carry snapshots). */
export function tablesActiveBetween(a: LedgerRecord | undefined, b: LedgerRecord | undefined): Array<{ id: string; name?: string; rowsAdded: number }> {
  if (!a?.tables || !b?.tables) return [];
  const before = new Map(a.tables.map((t) => [t.id, t] as const));
  const out: Array<{ id: string; name?: string; rowsAdded: number }> = [];
  for (const t of b.tables) {
    const prev = before.get(t.id);
    const rowsAdded = t.rowCount - (prev?.rowCount ?? 0);
    if (rowsAdded > 0) {
      const entry: { id: string; name?: string; rowsAdded: number } = { id: t.id, rowsAdded };
      if (t.name !== undefined) entry.name = t.name;
      out.push(entry);
    }
  }
  return out.sort((x, y) => y.rowsAdded - x.rowsAdded);
}

/**
 * Pre-run sizing: what a routine will consume over N items against both budgets.
 * Mirrors the arithmetic Clay's own `routines` skill tells agents to do by hand.
 */
export interface PlanInput {
  items: number;
  estimatedCreditCost?: { perRun?: number; actionExecution?: number } | undefined;
  /** `actionExecutionBalance` is optional on Clay's side; when absent that budget is unknown, not zero. */
  credits: { balance: number; actionExecutionBalance?: number | null | undefined };
}
export interface PlanSide {
  perItem: number | null;
  total: number | null;
  balance: number | null;
  pctOfBalance: number | null;
  fits: boolean | null;
}
export interface Plan {
  items: number;
  estimateKnown: boolean;
  /** true only when BOTH per-item estimates and BOTH balances are known. */
  fullyKnown: boolean;
  dataCredits: PlanSide;
  actionExecutions: PlanSide;
  /** "fits" is only ever returned when fullyKnown; a single known side can still say "exceeds". */
  verdict: "fits" | "exceeds" | "unknown";
}
export function plan(input: PlanInput): Plan {
  if (!Number.isFinite(input.items) || input.items <= 0) throw new Error("burn/plan: items must be a positive number");
  const est = input.estimatedCreditCost;
  const side = (perItem: number | undefined, balance: number | null | undefined): PlanSide => {
    const bal = typeof balance === "number" && Number.isFinite(balance) ? balance : null;
    if (perItem === undefined || !Number.isFinite(perItem)) return { perItem: null, total: null, balance: bal, pctOfBalance: null, fits: null };
    const total = perItem * input.items;
    if (bal === null) return { perItem, total, balance: null, pctOfBalance: null, fits: null };
    const pct = bal > 0 ? (total / bal) * 100 : null;
    return { perItem, total, balance: bal, pctOfBalance: pct, fits: total <= bal };
  };
  const dataCredits = side(est?.perRun, input.credits.balance);
  const actionExecutions = side(est?.actionExecution, input.credits.actionExecutionBalance);
  const estimateKnown = dataCredits.perItem !== null || actionExecutions.perItem !== null;
  const fullyKnown = dataCredits.fits !== null && actionExecutions.fits !== null;
  let verdict: Plan["verdict"] = "unknown";
  if (dataCredits.fits === false || actionExecutions.fits === false) verdict = "exceeds"; // one known side already exceeds
  else if (fullyKnown) verdict = "fits"; // never "fits" on partial knowledge
  return { items: input.items, estimateKnown, fullyKnown, dataCredits, actionExecutions, verdict };
}

/** Human-readable one-liner for a forecast. */
export function describeForecast(f: Forecast): string {
  const name = f.budget === "balance" ? "data credits" : "action executions";
  if (f.samples === 0) return `${name}: no samples yet; not enough samples to measure a rate (${f.confidence}).`;
  if (f.current === null) return `${name}: not reported by this workspace.`;
  if (f.ratePerHour === null) return `${name}: ${f.current} remaining; not enough samples to measure a rate (${f.confidence}).`;
  const rate = f.ratePerHour.toFixed(1);
  const ttz = f.hoursToZero === null ? "no measurable burn" : f.hoursToZero > 48 ? `${(f.hoursToZero / 24).toFixed(1)} days to zero` : `${f.hoursToZero.toFixed(1)} hours to zero`;
  const cyc = f.projectedAtCycleEnd === null ? "" : `; projected ${Math.round(f.projectedAtCycleEnd)} left at cycle end`;
  return `${name}: ${f.current} remaining, burning ${rate}/h → ${ttz}${cyc} (confidence ${f.confidence}).`;
}
