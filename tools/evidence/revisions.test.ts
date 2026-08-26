import { describe, expect, it } from "vitest";
import {
  RevisionInputError,
  RevisionStateError,
  RevisionUpstreamError,
  applyRefetch,
  markSuperseded,
  type EvidenceRowState,
} from "./revisions.js";

const oldHash = "a".repeat(64);
const newHash = "b".repeat(64);

const validRow: EvidenceRowState = {
  claim_id: "C-001",
  binding_id: "B-001",
  binding_sha256: oldHash,
  binding_state: "valid",
  review_status: "decided",
  final_verdict: "SUPPORTED",
  superseded_by: null,
};

describe("EB3 golden — valid → stale → superseded", () => {
  it("leaves a matching re-fetch valid without creating a revision", () => {
    expect(applyRefetch(validRow, {
      status: "captured",
      sha256: oldHash,
      checked_at: "2026-08-27",
    })).toEqual({ row: validRow, revision: null });
  });

  it("makes hash drift stale, records the prior verdict, and forces recheck", () => {
    const transition = applyRefetch(validRow, {
      status: "captured",
      sha256: newHash,
      checked_at: "2026-08-27",
    });
    expect(transition.row).toMatchObject({
      binding_id: "B-001",
      binding_state: "stale",
      review_status: "recheck",
      final_verdict: null,
      superseded_by: null,
    });
    expect(transition.revision).toMatchObject({
      claim_id: "C-001",
      binding_id: "B-001",
      prior_sha256: oldHash,
      observed_sha256: newHash,
      prior_verdict: "SUPPORTED",
    });

    const superseded = markSuperseded(transition.row, "B-002");
    expect(superseded).toMatchObject({
      binding_id: "B-001",
      binding_state: "superseded",
      superseded_by: "B-002",
      final_verdict: null,
    });
  });

  it("rejects nil, upstream failure, and illegal lifecycle jumps", () => {
    expect(() => applyRefetch(null, null)).toThrow(RevisionInputError);
    expect(() => applyRefetch(validRow, { status: "upstream_error", message: "HTTP 503" }))
      .toThrow(RevisionUpstreamError);
    expect(() => markSuperseded(validRow, "B-002")).toThrow(RevisionStateError);
  });
});
