import { describe, expect, it } from "vitest";
import {
  advance, initialLoopRow, LoopError, markSent, nextCycleDate, reopen,
  type LoopRow,
} from "./loop.js";

const row = (overrides: Partial<LoopRow> = {}): LoopRow => ({
  state: "WATCH", cyclesBelowPassSinceSent: 0, reminderDrafted: false, lastCycleId: null, ...overrides,
});

describe("advance — doctrine transition table", () => {
  it("PASSING/WATCH + PASS → PASSING, no effect", () => {
    expect(advance(row({ state: "PASSING" }), "PASS", "c1")).toEqual({ row: row({ state: "PASSING", lastCycleId: "c1" }), effect: "none" });
    expect(advance(row({ state: "WATCH" }), "PASS", "c2")).toEqual({ row: row({ state: "PASSING", lastCycleId: "c2" }), effect: "none" });
  });

  it("PASSING/WATCH + WATCH → WATCH, no effect", () => {
    expect(advance(row({ state: "PASSING" }), "WATCH", "c1").row.state).toBe("WATCH");
    expect(advance(row({ state: "WATCH" }), "WATCH", "c2").effect).toBe("none");
  });

  it("PASSING/WATCH + ACT → ACTION_DRAFTED with draft_request (drafted once)", () => {
    const t = advance(row({ state: "WATCH" }), "ACT", "c1");
    expect(t.row.state).toBe("ACTION_DRAFTED");
    expect(t.effect).toBe("draft_request");
  });

  it("ACTION_DRAFTED + PASS → RESOLVED with stop (Jessica's stop condition)", () => {
    const t = advance(row({ state: "ACTION_DRAFTED" }), "PASS", "c1");
    expect(t.row.state).toBe("RESOLVED");
    expect(t.effect).toBe("stop");
  });

  it("ACTION_DRAFTED below PASS keeps the standing draft without re-drafting", () => {
    for (const band of ["WATCH", "ACT"] as const) {
      const t = advance(row({ state: "ACTION_DRAFTED" }), band, `drafted-${band}`);
      expect(t.row.state).toBe("ACTION_DRAFTED");
      expect(t.effect).toBe("none");
    }
  });

  it("ACTION_SENT + PASS → RESOLVED stop", () => {
    const t = advance(row({ state: "ACTION_SENT" }), "PASS", "c1");
    expect(t.row.state).toBe("RESOLVED");
    expect(t.effect).toBe("stop");
  });

  it("ACTION_SENT below PASS: one reminder after two full cycles, never more", () => {
    let r = row({ state: "ACTION_SENT" });
    const c1 = advance(r, "ACT", "c1");
    expect(c1.effect).toBe("none");
    expect(c1.row.cyclesBelowPassSinceSent).toBe(1);
    const c2 = advance(c1.row, "ACT", "c2");
    expect(c2.effect).toBe("draft_reminder");
    expect(c2.row.reminderDrafted).toBe(true);
    const c3 = advance(c2.row, "WATCH", "c3");
    expect(c3.effect).toBe("none");
    const c4 = advance(c3.row, "ACT", "c4");
    expect(c4.effect).toBe("none"); // the single reminder is spent
  });

  it("RESOLVED is terminal under every band", () => {
    for (const band of ["PASS", "WATCH", "ACT"] as const) {
      const t = advance(row({ state: "RESOLVED" }), band, `resolved-${band}`);
      expect(t.row.state).toBe("RESOLVED");
      expect(t.effect).toBe("none");
      expect(t.row.lastCycleId).toBe(`resolved-${band}`);
    }
  });

  it("rejects missing rows, invalid states, invalid bands, and invalid row fields", () => {
    expect(() => advance(null, "PASS", "c1")).toThrow(LoopError);
    expect(() => advance({ ...row(), state: "BOGUS" as never }, "PASS", "c1")).toThrow(LoopError);
    expect(() => advance(row(), "MAYBE" as never, "c1")).toThrow(LoopError);
    expect(() => advance(row({ cyclesBelowPassSinceSent: -1 }), "PASS", "c1")).toThrow(LoopError);
    expect(() => advance(row({ cyclesBelowPassSinceSent: Number.NaN }), "PASS", "c1")).toThrow(LoopError);
    expect(() => advance(row({ reminderDrafted: "yes" as never }), "PASS", "c1")).toThrow(LoopError);
  });

  it("requires a non-empty cycle id and rejects a replay", () => {
    expect(() => advance(row(), "WATCH", "")).toThrow(LoopError);
    expect(() => advance(row(), "WATCH", "   ")).toThrow(LoopError);
    const first = advance(row(), "WATCH", "2026-08");
    expect(() => advance(first.row, "WATCH", "2026-08")).toThrowError(new LoopError("duplicate cycle"));
  });
});

describe("human actions", () => {
  it("markSent only from ACTION_DRAFTED, resets the counter/reminder, and preserves the last cycle", () => {
    const sent = markSent(row({
      state: "ACTION_DRAFTED", cyclesBelowPassSinceSent: 3,
      reminderDrafted: true, lastCycleId: "2026-08",
    }));
    expect(sent.state).toBe("ACTION_SENT");
    expect(sent.cyclesBelowPassSinceSent).toBe(0);
    expect(sent.reminderDrafted).toBe(false);
    expect(sent.lastCycleId).toBe("2026-08");
    expect(() => markSent(row({ state: "WATCH" }))).toThrow(/only ACTION_DRAFTED/);
  });

  it("reopen only from RESOLVED, back to a fresh WATCH row", () => {
    expect(reopen(row({ state: "RESOLVED", reminderDrafted: true, lastCycleId: "2026-08" }))).toEqual(initialLoopRow());
    expect(() => reopen(row({ state: "WATCH" }))).toThrow(/only RESOLVED/);
  });
});

describe("nextCycleDate", () => {
  it("mid-month rolls to the same day next month", () => {
    expect(nextCycleDate(new Date(Date.UTC(2026, 7, 26))).toISOString()).toBe("2026-09-26T00:00:00.000Z");
  });
  it("clamps Jan 31 to end of February, honoring leap years", () => {
    expect(nextCycleDate(new Date(Date.UTC(2026, 0, 31))).toISOString().slice(0, 10)).toBe("2026-02-28");
    expect(nextCycleDate(new Date(Date.UTC(2028, 0, 31))).toISOString().slice(0, 10)).toBe("2028-02-29");
  });
  it("rejects invalid dates", () => {
    expect(() => nextCycleDate(new Date("nope"))).toThrow(LoopError);
  });
});
