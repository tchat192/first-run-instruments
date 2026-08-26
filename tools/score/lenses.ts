/**
 * lenses.ts — split research lanes and their deterministic merge.
 *
 *   Source of truth: ./SCORE.md ("Split research lanes"). One Claygent pass
 *   cannot check press, official data, and filings with equal depth, so each
 *   lane owns specific factors and may only write readings for those. The
 *   merge REJECTS foreign readings (LaneError) rather than accepting them —
 *   a lane hallucinating outside its ownership is a bug worth crashing on.
 */

import type { FactorId, FactorReading } from "./score.js";

export type LaneId = "L-press" | "L-data" | "L-filings";

export const LANE_IDS: ReadonlyArray<LaneId> = ["L-press", "L-data", "L-filings"];

/** Doctrine ownership table. Deterministic factors have no lane. */
export const LANE_OWNERSHIP: Readonly<Record<LaneId, ReadonlyArray<FactorId>>> = {
  "L-press": ["CF6"],
  "L-data": ["CF4", "CF5"],
  "L-filings": ["PF2", "PF3"],
};

export interface LaneResult {
  lane: LaneId;
  readings: FactorReading[];
}

export class LaneError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LaneError";
  }
}

/**
 * Merge lane outputs into one reading list for the scorer.
 *
 * Shadow paths: null/empty input → empty list (no lanes ran is a valid state:
 * deterministic factors may still score the row); a supplied lane is complete
 * and must return every owned factor with a final reading. Unknown lane ids,
 * incomplete/unknown readings, foreign factors, or duplicate writes → LaneError.
 */
export function mergeLaneReadings(results: ReadonlyArray<LaneResult> | null | undefined): FactorReading[] {
  if (!results || results.length === 0) return [];
  const merged: FactorReading[] = [];
  const writtenBy = new Map<FactorId, LaneId>();
  for (const r of results) {
    const owned = LANE_OWNERSHIP[r.lane];
    if (!owned) throw new LaneError(`unknown lane ${String(r.lane)}`);
    const supplied = r.readings ?? [];
    for (const reading of supplied) {
      if (!owned.includes(reading.factorId)) {
        throw new LaneError(`${r.lane} wrote foreign factor ${reading.factorId} (owns ${owned.join(", ")})`);
      }
      if (reading.reading === "unknown") {
        throw new LaneError("completed lane returned unknown");
      }
      if (reading.reading !== "checks_out" && reading.reading !== "doesnt" && reading.reading !== "cant_check") {
        throw new LaneError(`completed lane returned invalid reading ${String(reading.reading)}`);
      }
    }
    for (const factorId of owned) {
      if (!supplied.some((reading) => reading.factorId === factorId)) {
        throw new LaneError(`${r.lane} missing owned factor ${factorId}`);
      }
    }
    for (const reading of supplied) {
      const prior = writtenBy.get(reading.factorId);
      if (prior) throw new LaneError(`${reading.factorId} written by both ${prior} and ${r.lane}`);
      writtenBy.set(reading.factorId, r.lane);
      merged.push({ ...reading });
    }
  }
  return merged;
}

/* ── lane prompt builders (the split Claygent columns) ───────────────────── */

export interface LaneRowContext {
  /** the claim sentence or provider name being checked */
  subject: string;
  /** the number(s) at issue, verbatim */
  numbers: string;
  /** issuer office / funder, for search anchoring */
  office: string;
  /** the pre-registered dataset ids this row may cite (L-data only) */
  datasetIds?: string;
}

export function buildLanePrompt(lane: LaneId, ctx: LaneRowContext): string {
  if (!ctx || !ctx.subject?.trim()) throw new LaneError("lane prompt needs a subject");
  const head = `Subject: ${ctx.subject}\nNumbers at issue: ${ctx.numbers}\nOffice: ${ctx.office}`;
  switch (lane) {
    case "L-press":
      return [
        "You check INDEPENDENT PRESS COVERAGE only. Do not consult the issuer's own site or official dashboards; other lanes own those.",
        head,
        "Find reporting from an outlet independent of the office that states, corroborates, or contradicts the number. Return: reading (checks_out | doesnt | cant_check), the outlet, the exact sentence, and the URL. cant_check means you found no independent coverage addressing the number — say that plainly; never substitute the issuer's own materials.",
      ].join("\n\n");
    case "L-data":
      return [
        "You check OFFICIAL DATA SOURCES only — the pre-registered dataset map for this row. Do not consult press coverage; another lane owns it.",
        head,
        `Permitted datasets: ${ctx.datasetIds ?? "(none mapped — if so, the reading is cant_check)"}. Open the mapped dataset, find the figure that would confirm or contradict the number, and return: reading (checks_out | doesnt | cant_check), the dataset id, the figure you found, and the URL. Never use a dataset outside the permitted list; if the mapped data cannot settle the number, that is cant_check, not a license to search elsewhere.`,
      ].join("\n\n");
    case "L-filings":
      return [
        "You check FILINGS only: IRS 990s via ProPublica Nonprofit Explorer, the CA Attorney General registry, audited financial statements. Do not consult press or program dashboards; other lanes own those.",
        head,
        "Confirm the organization's EIN and whether a filing from the last two fiscal years is publicly retrievable. Return: reading per factor (checks_out | doesnt | cant_check), the EIN, the filing year found, and the URL of the record. A registry that exists but cannot be queried programmatically is cant_check for currency — say so.",
      ].join("\n\n");
    default:
      throw new LaneError(`unknown lane ${String(lane)}`);
  }
}
