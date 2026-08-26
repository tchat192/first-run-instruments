/**
 * loop.ts — the monthly verifiability loop as a pure state machine.
 *
 *   Source of truth: ./SCORE.md ("The verifiability loop"). Every transition
 *   in the doctrine table has a golden test in loop.test.ts.
 *
 *   The machine never sends anything. Its only side-effect vocabulary is
 *   "draft_request" / "draft_reminder" / "stop" — a human sends drafts
 *   (deliberate deviation, documented in the doctrine). No wall-clock reads
 *   here; the scheduler passes dates in.
 */

import type { Band } from "./score.js";

export type LoopState =
  | "PASSING"
  | "WATCH"
  | "ACTION_DRAFTED"
  | "ACTION_SENT"
  | "RESOLVED";

export const LOOP_STATES: ReadonlyArray<LoopState> = [
  "PASSING", "WATCH", "ACTION_DRAFTED", "ACTION_SENT", "RESOLVED",
];

export type LoopEffect = "none" | "draft_request" | "draft_reminder" | "stop";

export interface LoopRow {
  state: LoopState;
  /** full cycles spent below PASS since a human sent the request. */
  cyclesBelowPassSinceSent: number;
  /** the single allowed reminder has been drafted. */
  reminderDrafted: boolean;
  /** the last scheduler cycle applied to this row (replay guard). */
  lastCycleId: string | null;
}

export interface LoopTransition {
  row: LoopRow;
  effect: LoopEffect;
}

export class LoopError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LoopError";
  }
}

export function initialLoopRow(): LoopRow {
  return { state: "WATCH", cyclesBelowPassSinceSent: 0, reminderDrafted: false, lastCycleId: null };
}

function assertRow(row: LoopRow | null | undefined): asserts row is LoopRow {
  if (!row) throw new LoopError("loop row is missing");
  if (!LOOP_STATES.includes(row.state)) throw new LoopError(`invalid loop state ${String(row.state)}`);
  if (!Number.isSafeInteger(row.cyclesBelowPassSinceSent) || row.cyclesBelowPassSinceSent < 0) {
    throw new LoopError("cycle counter must be a non-negative safe integer");
  }
  if (typeof row.reminderDrafted !== "boolean") throw new LoopError("reminderDrafted must be boolean");
}

/**
 * Apply one monthly cycle's evaluation (SCORE.md transition table).
 * Exactly one transition per non-empty cycle id; RESOLVED is terminal.
 */
export function advance(row: LoopRow | null | undefined, band: Band, cycleId: string): LoopTransition {
  assertRow(row);
  if (typeof cycleId !== "string" || cycleId.trim().length === 0) {
    throw new LoopError("cycle id is required");
  }
  if (cycleId === row.lastCycleId) throw new LoopError("duplicate cycle");
  if (band !== "PASS" && band !== "WATCH" && band !== "ACT") {
    throw new LoopError(`invalid band ${String(band)}`);
  }
  const cycled = { ...row, lastCycleId: cycleId };
  switch (row.state) {
    case "RESOLVED":
      return { row: cycled, effect: "none" };
    case "PASSING":
    case "WATCH": {
      if (band === "PASS") return { row: { ...cycled, state: "PASSING" }, effect: "none" };
      if (band === "WATCH") return { row: { ...cycled, state: "WATCH" }, effect: "none" };
      return { row: { ...cycled, state: "ACTION_DRAFTED" }, effect: "draft_request" };
    }
    case "ACTION_DRAFTED": {
      if (band === "PASS") return { row: { ...cycled, state: "RESOLVED" }, effect: "stop" };
      return { row: cycled, effect: "none" }; // the draft stands; drafting again is noise
    }
    case "ACTION_SENT": {
      if (band === "PASS") return { row: { ...cycled, state: "RESOLVED" }, effect: "stop" };
      const cycles = row.cyclesBelowPassSinceSent + 1;
      if (cycles >= 2 && !row.reminderDrafted) {
        return {
          row: { ...cycled, cyclesBelowPassSinceSent: cycles, reminderDrafted: true },
          effect: "draft_reminder",
        };
      }
      return { row: { ...cycled, cyclesBelowPassSinceSent: cycles }, effect: "none" };
    }
  }
}

/** A human sent the standing draft: ACTION_DRAFTED → ACTION_SENT. */
export function markSent(row: LoopRow | null | undefined): LoopRow {
  assertRow(row);
  if (row.state !== "ACTION_DRAFTED") {
    throw new LoopError(`markSent from ${row.state}; only ACTION_DRAFTED drafts can be sent`);
  }
  return { ...row, state: "ACTION_SENT", cyclesBelowPassSinceSent: 0, reminderDrafted: false };
}

/** A human re-opens a terminal row (doctrine: re-opening requires a human). */
export function reopen(row: LoopRow | null | undefined): LoopRow {
  assertRow(row);
  if (row.state !== "RESOLVED") throw new LoopError(`reopen from ${row.state}; only RESOLVED rows re-open`);
  return initialLoopRow();
}

/**
 * Next monthly cycle date: same day next month, clamped to that month's last
 * day (Jan 31 → Feb 28/29). UTC arithmetic; caller supplies `from`.
 */
export function nextCycleDate(from: Date): Date {
  if (!(from instanceof Date) || Number.isNaN(from.getTime())) {
    throw new LoopError("invalid date");
  }
  const y = from.getUTCFullYear();
  const m = from.getUTCMonth();
  const day = from.getUTCDate();
  const lastOfNext = new Date(Date.UTC(y, m + 2, 0)).getUTCDate();
  return new Date(Date.UTC(y, m + 1, Math.min(day, lastOfNext),
    from.getUTCHours(), from.getUTCMinutes(), from.getUTCSeconds()));
}
