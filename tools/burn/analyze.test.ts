import { describe, expect, it } from "vitest";
import { burnRate, describeForecast, forecast, intervals, median, plan, spikes, tablesActiveBetween, type LedgerRecord } from "./analyze.js";

const t0 = Date.parse("2026-08-22T10:00:00Z");
const at = (h: number) => new Date(t0 + h * 3_600_000).toISOString();
const rec = (h: number, balance: number, aeb = 1000, tables?: LedgerRecord["tables"]): LedgerRecord =>
  tables ? { ts: at(h), balance, actionExecutionBalance: aeb, tables } : { ts: at(h), balance, actionExecutionBalance: aeb };

describe("shadow paths", () => {
  it("empty ledger → no rate, insufficient confidence, no spikes", () => {
    expect(burnRate([], "balance")).toBeNull();
    const f = forecast([], "balance");
    expect(f.ratePerHour).toBeNull();
    expect(f.confidence).toBe("insufficient");
    expect(spikes([], "balance")).toEqual([]);
    expect(describeForecast(f)).toMatch(/not enough samples/);
  });
  it("single sample → no rate", () => {
    expect(burnRate([rec(0, 1000)], "balance")).toBeNull();
  });
  it("bad timestamp throws a named error", () => {
    expect(() => intervals([{ ts: "nope", balance: 1, actionExecutionBalance: 1 }, rec(1, 0)], "balance")).toThrow(/bad timestamp/);
  });
  it("plan rejects non-positive items", () => {
    expect(() => plan({ items: 0, credits: { balance: 1, actionExecutionBalance: 1 } })).toThrow();
  });
});

describe("intervals / burnRate", () => {
  it("steady burn of 100/h measures 100/h", () => {
    const L = [rec(0, 1000), rec(1, 900), rec(2, 800), rec(3, 700)];
    expect(burnRate(L, "balance", 24 * 3_600_000)).toBeCloseTo(100, 5);
  });
  it("a refill does not count as negative burn and does not pollute the rate", () => {
    const L = [rec(0, 500), rec(1, 400), rec(2, 2000) /* refill */, rec(3, 1900)];
    const iv = intervals(L, "balance");
    expect(iv).toHaveLength(2);
    expect(burnRate(L, "balance", 24 * 3_600_000)).toBeCloseTo(100, 5);
  });
  it("window excludes older samples", () => {
    const L = [rec(0, 1000), rec(1, 0) /* huge early burn */, rec(10, 0), rec(11, 0)];
    expect(burnRate(L, "balance", 3 * 3_600_000)).toBe(0); // only the last 3h: zero burn
  });
  it("budgets are independent", () => {
    const L = [rec(0, 1000, 500), rec(1, 1000, 400)];
    expect(burnRate(L, "balance", 24 * 3_600_000)).toBe(0);
    expect(burnRate(L, "actionExecutionBalance", 24 * 3_600_000)).toBeCloseTo(100, 5);
  });
});

describe("forecast", () => {
  it("hours to zero and cycle-end projection follow the trailing rate", () => {
    const L = [rec(0, 1000), rec(1, 900), rec(2, 800), rec(3, 700), rec(4, 600), rec(5, 500)];
    const f = forecast(L, "balance", { cycleEnd: at(7) });
    expect(f.ratePerHour).toBeCloseTo(100, 5);
    expect(f.hoursToZero).toBeCloseTo(5, 5);
    expect(f.projectedAtCycleEnd).toBeCloseTo(300, 5);
    expect(f.confidence).toBe("ok");
    expect(describeForecast(f)).toMatch(/5\.0 hours to zero/);
  });
  it("projection clamps at zero", () => {
    const L = [rec(0, 300), rec(1, 200), rec(2, 100)];
    expect(forecast(L, "balance", { cycleEnd: at(10) }).projectedAtCycleEnd).toBe(0);
  });
});

describe("spikes + attribution", () => {
  it("flags an interval >3× the median rate and names the tables that grew", () => {
    const tA = (rows: number) => [{ id: "tbl_a", name: "Institutions", rowCount: rows }];
    const L = [rec(0, 1000, 1000, tA(10)), rec(1, 990, 1000, tA(10)), rec(2, 980, 1000, tA(10)), rec(3, 970, 1000, tA(10)), rec(4, 600, 1000, tA(60)), rec(5, 590, 1000, tA(60))];
    const s = spikes(L, "balance", 3);
    expect(s).toHaveLength(1);
    expect(s[0]!.consumed).toBe(370);
    expect(s[0]!.activeTables).toEqual([{ id: "tbl_a", name: "Institutions", rowsAdded: 50 }]);
  });
  it("needs at least 4 intervals", () => {
    expect(spikes([rec(0, 100), rec(1, 90), rec(2, 0)], "balance")).toEqual([]);
  });
  it("tablesActiveBetween tolerates missing snapshots", () => {
    expect(tablesActiveBetween(rec(0, 1), rec(1, 0))).toEqual([]);
  });
});

describe("plan", () => {
  it("computes both budgets and a verdict", () => {
    const p = plan({ items: 50, estimatedCreditCost: { perRun: 2, actionExecution: 1 }, credits: { balance: 150, actionExecutionBalance: 40 } });
    expect(p.dataCredits.total).toBe(100);
    expect(p.dataCredits.fits).toBe(true);
    expect(p.actionExecutions.total).toBe(50);
    expect(p.actionExecutions.fits).toBe(false);
    expect(p.verdict).toBe("exceeds");
  });
  it("unknown estimate → unknown verdict, not a false 'fits'", () => {
    const p = plan({ items: 10, credits: { balance: 1, actionExecutionBalance: 1 } });
    expect(p.estimateKnown).toBe(false);
    expect(p.verdict).toBe("unknown");
  });
  it("one side known and fitting is still 'unknown' — never 'fits' on partial knowledge", () => {
    const p = plan({ items: 10, estimatedCreditCost: { perRun: 1 }, credits: { balance: 100, actionExecutionBalance: 0 } });
    expect(p.fullyKnown).toBe(false);
    expect(p.verdict).toBe("unknown");
  });
  it("one side known and exceeding is 'exceeds' even when the other is unknown", () => {
    const p = plan({ items: 10, estimatedCreditCost: { perRun: 50 }, credits: { balance: 100 } });
    expect(p.verdict).toBe("exceeds");
  });
  it("missing actionExecutionBalance → that side is unknown, not zero", () => {
    const p = plan({ items: 10, estimatedCreditCost: { perRun: 1, actionExecution: 1 }, credits: { balance: 100 } });
    expect(p.actionExecutions.balance).toBeNull();
    expect(p.actionExecutions.fits).toBeNull();
    expect(p.verdict).toBe("unknown");
  });
  it("ledger with a null action balance reports it as not reported, without crashing", () => {
    const L: LedgerRecord[] = [{ ts: at(0), balance: 100, actionExecutionBalance: null }, { ts: at(1), balance: 90, actionExecutionBalance: null }];
    const f = forecast(L, "actionExecutionBalance");
    expect(f.current).toBeNull();
    expect(describeForecast(f)).toMatch(/not reported/);
    expect(burnRate(L, "balance", 24 * 3_600_000)).toBeCloseTo(10, 5);
  });
  it("median helper", () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
  });
});

describe("exact workflow attribution", () => {
  it("sums per-workflow credits recorded on the closing sample and reports explained share", async () => {
    const { workflowsActiveAt, explainedShare } = await import("./analyze.js");
    const tA = (rows: number) => [{ id: "tbl_a", name: "Institutions", rowCount: rows }];
    const L: LedgerRecord[] = [rec(0, 1000, 1000, tA(10)), rec(1, 990, 1000, tA(10)), rec(2, 980, 1000, tA(10)), rec(3, 970, 1000, tA(10)), rec(4, 600, 1000, tA(60)), rec(5, 590, 1000, tA(60))];
    L[4] = { ...L[4]!, workflowRuns: [
      { workflowId: "wf_reachgap", workflowName: "Reach Gap", runId: "r1", dataCreditsUsed: 300, actionCreditsUsed: 40 },
      { workflowId: "wf_reachgap", workflowName: "Reach Gap", runId: "r2", dataCreditsUsed: 33, actionCreditsUsed: 4 },
      { workflowId: "wf_other", runId: "r3", dataCreditsUsed: 7, actionCreditsUsed: 1 },
    ] };
    const s = spikes(L, "balance", 3);
    expect(s).toHaveLength(1);
    expect(s[0]!.activeWorkflows).toEqual([
      { workflowId: "wf_reachgap", workflowName: "Reach Gap", runs: 2, dataCreditsUsed: 333, actionCreditsUsed: 44 },
      { workflowId: "wf_other", runs: 1, dataCreditsUsed: 7, actionCreditsUsed: 1 },
    ]);
    expect(explainedShare(s[0]!)).toBeCloseTo(340 / 370, 5);
    expect(workflowsActiveAt(undefined)).toEqual([]);
    expect(explainedShare({ ...s[0]!, activeWorkflows: [] })).toBeNull();
  });
});
