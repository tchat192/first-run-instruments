/**
 * score.ts — composite verifiability score.
 *
 *   Source of truth: ./SCORE.md (canonical). This file ENCODES the doctrine's
 *   factor tables and composite formula as pure functions with stable ids
 *   (CF1…, PF1…). score.test.ts holds a golden test per factor and band;
 *   score-sync.test.ts keeps ids aligned with the doctrine.
 *
 *   No I/O here. Reading production (fetching pages, hitting ProPublica,
 *   querying Checkbook) happens elsewhere; these functions only combine
 *   already-produced readings.
 */

export type Reading = "checks_out" | "doesnt" | "cant_check" | "unknown";

export type ClaimFactorId = "CF1" | "CF2" | "CF3" | "CF4" | "CF5" | "CF6";
export type ProviderFactorId = "PF1" | "PF2" | "PF3" | "PF4" | "PF5";
export type FactorId = ClaimFactorId | ProviderFactorId;

export const CLAIM_FACTOR_IDS: ReadonlyArray<ClaimFactorId> = [
  "CF1", "CF2", "CF3", "CF4", "CF5", "CF6",
];
export const PROVIDER_FACTOR_IDS: ReadonlyArray<ProviderFactorId> = [
  "PF1", "PF2", "PF3", "PF4", "PF5",
];

/** Doctrine weights (SCORE.md factor tables). */
export const WEIGHTS: Readonly<Record<FactorId, number>> = {
  CF1: 1, CF2: 2, CF3: 2, CF4: 2, CF5: 4, CF6: 1,
  PF1: 2, PF2: 3, PF3: 1, PF4: 2, PF5: 2,
};

export interface FactorReading {
  factorId: FactorId;
  reading: Reading;
  /**
   * CF5 only: PARTIAL verdicts earn half the factor weight in the numerator
   * while the full weight stays in the denominator (doctrine: half-credit).
   */
  halfCredit?: boolean;
  /** Optional provenance note ("verdict=SUPPORTED", "hash drift", …). */
  note?: string;
  /** true when the factor does not apply to this row (excluded entirely). */
  notApplicable?: boolean;
}

export type Band = "PASS" | "WATCH" | "ACT";

export interface CompositeScore {
  /** 0–100; cant_check counts fully against it (doctrine). */
  verifiabilityScore: number;
  band: Band;
  /** evaluated weight ÷ family weight, 0–1. */
  coverage: number;
  /** cant_check weight ÷ evaluated weight, 0–1 (0 when nothing evaluated). */
  opacityShare: number;
  evaluatedWeight: number;
  familyWeight: number;
  /** factors that read doesnt/cant_check — what a request would ask about. */
  deficits: FactorId[];
  /** CF5 PARTIAL factors: a gap, but not a doesnt/cant_check deficit. */
  partialGaps: FactorId[];
}

export class ScoreInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScoreInputError";
  }
}

export function bandFor(verifiabilityScore: number): Band {
  if (Number.isNaN(verifiabilityScore)) throw new ScoreInputError("verifiabilityScore is NaN");
  if (verifiabilityScore >= 70) return "PASS";
  if (verifiabilityScore >= 40) return "WATCH";
  return "ACT";
}

function familyOf(readings: ReadonlyArray<FactorReading>): ReadonlyArray<FactorId> {
  const hasClaim = readings.some((r) => (CLAIM_FACTOR_IDS as ReadonlyArray<string>).includes(r.factorId));
  const hasProvider = readings.some((r) => (PROVIDER_FACTOR_IDS as ReadonlyArray<string>).includes(r.factorId));
  if (hasClaim && hasProvider) {
    throw new ScoreInputError("mixed claim (CF*) and provider (PF*) factors in one row");
  }
  return hasProvider ? PROVIDER_FACTOR_IDS : CLAIM_FACTOR_IDS;
}

/**
 * Combine readings into the composite (SCORE.md "The composite").
 *
 * Shadow paths: null/empty input → ScoreInputError (a row with no readings is
 * a caller bug, not a zero score); duplicate factor ids → ScoreInputError;
 * all-unknown readings → verifiabilityScore 0, band ACT, coverage 0 — an unevaluated
 * row must not silently pass.
 */
export function computeScore(readings: ReadonlyArray<FactorReading> | null | undefined): CompositeScore {
  if (!readings || readings.length === 0) {
    throw new ScoreInputError("no factor readings supplied");
  }
  const seen = new Set<string>();
  for (const r of readings) {
    if (seen.has(r.factorId)) throw new ScoreInputError(`duplicate reading for ${r.factorId}`);
    seen.add(r.factorId);
    if (!(r.factorId in WEIGHTS)) throw new ScoreInputError(`unknown factor id ${String(r.factorId)}`);
    if (r.notApplicable !== undefined && r.factorId !== "PF2" && r.factorId !== "PF3") {
      throw new ScoreInputError(`notApplicable is only allowed on PF2 and PF3 (received ${r.factorId})`);
    }
    if (r.halfCredit !== undefined && r.factorId !== "CF5") {
      throw new ScoreInputError(`halfCredit is only allowed on CF5 (received ${r.factorId})`);
    }
  }
  const family = familyOf(readings);
  const applicable = readings.filter((r) => !r.notApplicable);
  const familyWeight = family
    .filter((id) => !readings.some((r) => r.factorId === id && r.notApplicable))
    .reduce((a, id) => a + WEIGHTS[id], 0);

  let numerator = 0;
  let evaluatedWeight = 0;
  let cantWeight = 0;
  const deficits: FactorId[] = [];
  const partialGaps: FactorId[] = [];
  for (const r of applicable) {
    if (r.reading === "unknown") continue;
    const w = WEIGHTS[r.factorId];
    evaluatedWeight += w;
    if (r.reading === "checks_out") {
      numerator += r.halfCredit ? w / 2 : w;
      if (r.halfCredit) partialGaps.push(r.factorId);
    } else {
      deficits.push(r.factorId);
      if (r.reading === "cant_check") cantWeight += w;
    }
  }

  const verifiabilityScore = evaluatedWeight === 0 ? 0 : Math.round((100 * numerator) / evaluatedWeight);
  const coverage = familyWeight === 0 ? 0 : evaluatedWeight / familyWeight;
  const thresholdBand = bandFor(verifiabilityScore);
  return {
    verifiabilityScore,
    band: thresholdBand === "PASS" && coverage < 0.75 ? "WATCH" : thresholdBand,
    coverage,
    opacityShare: evaluatedWeight === 0 ? 0 : cantWeight / evaluatedWeight,
    evaluatedWeight,
    familyWeight,
    deficits,
    partialGaps,
  };
}

/* ── reading constructors: map upstream artifacts to doctrine readings ───── */

/** CF5 from a Show Your Work verdict (doctrine reading rules). */
export function cf5FromVerdict(verdict: string | null | undefined): FactorReading {
  const v = (verdict ?? "").trim().toUpperCase();
  if (v === "SUPPORTED") return { factorId: "CF5", reading: "checks_out", note: `verdict=${v}` };
  if (v === "PARTIAL") return { factorId: "CF5", reading: "checks_out", halfCredit: true, note: `verdict=${v}` };
  if (v === "CONTRADICTED") return { factorId: "CF5", reading: "doesnt", note: `verdict=${v}` };
  if (v === "NOT_CHECKABLE") return { factorId: "CF5", reading: "cant_check", note: `verdict=${v}` };
  // AMBIGUOUS / PENDING_* / SOURCE_UNAVAILABLE / empty: not yet evaluated.
  return { factorId: "CF5", reading: "unknown", note: `verdict=${v || "(none)"}` };
}

/** PF1 from a resolve run's resolution_status (doctrine reading rules). */
export function pf1FromResolution(status: string | null | undefined): FactorReading {
  const s = (status ?? "").trim().toUpperCase();
  if (s === "RESOLVED") return { factorId: "PF1", reading: "checks_out" };
  if (s === "NOT_A_PROVIDER") {
    throw new ScoreInputError("NOT_A_PROVIDER rows are excluded from provider scoring (SCORE.md)");
  }
  if (s === "UNRESOLVED") return { factorId: "PF1", reading: "cant_check" };
  return { factorId: "PF1", reading: "unknown", note: `status=${s || "(none)"}` };
}

/** PF2 from org type + registry-verified EIN (doctrine reading rules). */
export function pf2FromEin(
  orgType: string | null | undefined,
  ein: string | null | undefined,
  registryVerified: boolean,
): FactorReading {
  const t = (orgType ?? "").trim().toLowerCase();
  if (t === "government" || t === "company") {
    return { factorId: "PF2", reading: "unknown", notApplicable: true, note: `org_type=${t}` };
  }
  if (t !== "nonprofit") {
    return { factorId: "PF2", reading: "unknown", note: `org_type=${t || "(none)"}` };
  }
  const e = (ein ?? "").trim();
  if (/^\d{2}-?\d{7}$/.test(e)) {
    return registryVerified
      ? { factorId: "PF2", reading: "checks_out", note: `ein=${e}` }
      : { factorId: "PF2", reading: "unknown", note: "EIN unverified against registry" };
  }
  return { factorId: "PF2", reading: "doesnt", note: "nonprofit with no verifiable EIN" };
}

/** PF5 from the row's verbatim-gate outcomes. */
export function pf5FromGates(passCount: number, failCount: number): FactorReading {
  if (!Number.isSafeInteger(passCount) || passCount < 0
      || !Number.isSafeInteger(failCount) || failCount < 0) {
    throw new ScoreInputError("gate counts must be non-negative safe integers");
  }
  if (passCount + failCount === 0) return { factorId: "PF5", reading: "unknown", note: "no gated actions" };
  return failCount === 0
    ? { factorId: "PF5", reading: "checks_out", note: `${passCount}/${passCount} gate-pass` }
    : { factorId: "PF5", reading: "doesnt", note: `${failCount} gate-fail of ${passCount + failCount}` };
}
