/** Pure claim-verb compatibility using crosswalk.json. */

import data from "./crosswalk.json" with { type: "json" };

export type Compatibility = "compatible" | "incompatible" | "needs_review";

interface SubsetRule {
  narrower: string;
  broader: string;
  rationale: string;
}

interface ForbiddenRule {
  families: [string, string];
  rationale: string;
}

export interface CrosswalkData {
  version: string;
  metric_families: string[];
  equivalences: Record<string, string[]>;
  subsets: SubsetRule[];
  forbidden: ForbiddenRule[];
}

export const CROSSWALK = data as unknown as CrosswalkData;

function normalized(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function isForbidden(crosswalk: CrosswalkData, left: string, right: string): boolean {
  return crosswalk.forbidden.some(({ families }) =>
    (families[0] === left && families[1] === right)
    || (families[0] === right && families[1] === left));
}

export function compatibleWith(
  crosswalk: CrosswalkData,
  claimVerb: string | null | undefined,
  datasetAllowedVerbs: ReadonlyArray<string> | null | undefined,
): Compatibility {
  const claim = normalized(claimVerb);
  const known = new Set(crosswalk.metric_families);
  if (!known.has(claim) || claim === "other" || !datasetAllowedVerbs || datasetAllowedVerbs.length === 0) {
    return "needs_review";
  }

  const allowed = datasetAllowedVerbs.map(normalized);
  const knownAllowed = allowed.filter((verb) => known.has(verb) && verb !== "other");
  if (knownAllowed.length === 0) return "needs_review";

  const equivalents = new Set(crosswalk.equivalences[claim] ?? []);
  if (knownAllowed.some((verb) => equivalents.has(verb))) return "compatible";

  if (crosswalk.subsets.some((rule) =>
    rule.broader === claim && knownAllowed.includes(rule.narrower))) {
    return "compatible";
  }

  const reverseSubset = crosswalk.subsets.some((rule) =>
    rule.narrower === claim && knownAllowed.includes(rule.broader));
  if (reverseSubset || knownAllowed.some((verb) => isForbidden(crosswalk, claim, verb))) {
    return "incompatible";
  }
  return "needs_review";
}

export function compatible(
  claimVerb: string | null | undefined,
  datasetAllowedVerbs: ReadonlyArray<string> | null | undefined,
): Compatibility {
  return compatibleWith(CROSSWALK, claimVerb, datasetAllowedVerbs);
}
