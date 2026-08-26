/** Pure EB3 lifecycle transitions. */

import type { DecidedVerdict } from "./evidence.js";

export type BindingState = "valid" | "stale" | "superseded";

export interface EvidenceRowState {
  claim_id: string;
  binding_id: string;
  binding_sha256: string;
  binding_state: BindingState;
  review_status: string;
  final_verdict: DecidedVerdict | null;
  superseded_by: string | null;
}

export interface RevisionRow {
  revision_id: string;
  claim_id: string;
  binding_id: string;
  prior_sha256: string;
  observed_sha256: string;
  prior_verdict: DecidedVerdict | null;
  detected_at: string;
}

export type RefetchObservation =
  | { status: "captured"; sha256: string; checked_at: string }
  | { status: "upstream_error"; message: string };

export interface RefetchTransition {
  row: EvidenceRowState;
  revision: RevisionRow | null;
}

export class RevisionInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RevisionInputError";
  }
}

export class RevisionStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RevisionStateError";
  }
}

export class RevisionUpstreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RevisionUpstreamError";
  }
}

function requireText(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new RevisionInputError(`${field} must be a non-empty string`);
  }
}

function requireSha(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/i.test(value)) {
    throw new RevisionInputError(`${field} must be a 64-character sha256`);
  }
}

function requireIsoDate(value: string, field: string): void {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)
      || Number.isNaN(parsed.getTime())
      || parsed.toISOString().slice(0, 10) !== value) {
    throw new RevisionInputError(`${field} must be an ISO date (YYYY-MM-DD)`);
  }
}

/**
 * Compare a valid binding with a re-fetch. A mismatch preserves the binding id,
 * records the drift, clears the verdict, and forces review_status=recheck.
 */
export function applyRefetch(
  row: EvidenceRowState | null | undefined,
  observation: RefetchObservation | null | undefined,
): RefetchTransition {
  if (!row) throw new RevisionInputError("evidence row is required");
  if (!observation) throw new RevisionInputError("refetch observation is required");
  requireText(row.claim_id, "claim_id");
  requireText(row.binding_id, "binding_id");
  requireSha(row.binding_sha256, "binding_sha256");
  if (row.binding_state !== "valid") {
    throw new RevisionStateError(`refetch requires a valid binding, received ${row.binding_state}`);
  }
  if (observation.status === "upstream_error") {
    requireText(observation.message, "upstream error message");
    throw new RevisionUpstreamError(observation.message);
  }
  requireSha(observation.sha256, "observed sha256");
  requireIsoDate(observation.checked_at, "checked_at");

  if (row.binding_sha256.toLowerCase() === observation.sha256.toLowerCase()) {
    return { row: { ...row }, revision: null };
  }

  const revision: RevisionRow = {
    revision_id: `${row.binding_id}:${observation.checked_at}:${observation.sha256.slice(0, 12).toLowerCase()}`,
    claim_id: row.claim_id,
    binding_id: row.binding_id,
    prior_sha256: row.binding_sha256,
    observed_sha256: observation.sha256,
    prior_verdict: row.final_verdict,
    detected_at: observation.checked_at,
  };
  return {
    row: {
      ...row,
      binding_state: "stale",
      review_status: "recheck",
      final_verdict: null,
    },
    revision,
  };
}

/** EB3's final transition marks the old stale binding; it does not rebind it. */
export function markSuperseded(
  row: EvidenceRowState | null | undefined,
  supersedingBindingId: string | null | undefined,
): EvidenceRowState {
  if (!row) throw new RevisionInputError("evidence row is required");
  requireText(supersedingBindingId, "superseding binding id");
  if (row.binding_state !== "stale") {
    throw new RevisionStateError(`only a stale binding can be superseded, received ${row.binding_state}`);
  }
  if (row.binding_id === supersedingBindingId) {
    throw new RevisionInputError("a binding cannot supersede itself");
  }
  return { ...row, binding_state: "superseded", superseded_by: supersedingBindingId };
}
