import { describe, expect, it } from "vitest";
import {
  EvidenceInputError,
  EvidenceLedgerDefectError,
  EvidenceUpstreamError,
  enforceVerdictBindings,
  validateBinding,
  type ArtifactCapture,
  type EvidenceBinding,
  type HtmlBinding,
} from "./evidence.js";

const hash = "a".repeat(64);

const binding: HtmlBinding = {
  binding_id: "B-001",
  claim_id: "C-001",
  url: "https://example.test/report",
  kind: "html",
  anchor: "permanently housed",
  expected_value: "23,532",
  sha256: hash,
  bound_at: "2026-08-26",
  supersedes: null,
};

const capture = (searchable_text: string): ArtifactCapture => ({
  status: "captured",
  searchable_text,
  sha256: hash,
});

describe("EB1 golden — anchored binding validation", () => {
  it("accepts the verbatim value at the ±160-character boundary", () => {
    const result = validateBinding(binding, capture(`permanently housed${"x".repeat(160)}23,532`));
    expect(result).toEqual({ binding_id: "B-001", claim_id: "C-001", valid: true });
  });

  it("rejects a value outside every anchor window and distinguishes missing evidence", () => {
    expect(validateBinding(binding, capture(`permanently housed${"x".repeat(161)}23,532`))).toMatchObject({
      valid: false,
      reason: "expected_value_outside_anchor_window",
    });
    expect(validateBinding(binding, capture("23,532 without context"))).toMatchObject({
      valid: false,
      reason: "anchor_missing",
    });
    expect(validateBinding(binding, capture("permanently housed without the value"))).toMatchObject({
      valid: false,
      reason: "expected_value_missing",
    });
  });

  it("fails typed shadow paths for nil, empty, and upstream captures", () => {
    expect(() => validateBinding(null, capture("text"))).toThrow(EvidenceInputError);
    expect(() => validateBinding(binding, capture(""))).toThrow(EvidenceInputError);
    expect(() => validateBinding(binding, { status: "upstream_error", message: "fetch timed out" }))
      .toThrow(EvidenceUpstreamError);
  });
});

describe("EB2 golden — every decided verdict cites valid evidence", () => {
  it("treats zero valid bindings as a ledger defect for all decided verdicts", () => {
    for (const verdict of ["SUPPORTED", "PARTIAL", "CONTRADICTED", "NOT_CHECKABLE"]) {
      expect(() => enforceVerdictBindings(verdict, [])).toThrow(EvidenceLedgerDefectError);
      expect(() => enforceVerdictBindings(verdict, [{
        binding_id: "B-001",
        claim_id: "C-001",
        valid: false,
        reason: "anchor_missing",
      }])).toThrow(EvidenceLedgerDefectError);
    }
  });

  it("accepts one valid binding and does not impose EB2 on an undecided row", () => {
    const valid = [{ binding_id: "B-001", claim_id: "C-001", valid: true }] as const;
    expect(() => enforceVerdictBindings("SUPPORTED", valid)).not.toThrow();
    expect(() => enforceVerdictBindings("PENDING", null)).not.toThrow();
  });
});

describe("EB4 golden — capture-specific provenance", () => {
  it("requires dashboard screenshot path and capture date", () => {
    const missing = { ...binding, kind: "dashboard_capture" } as unknown as EvidenceBinding;
    expect(() => validateBinding(missing, capture("permanently housed 23,532"))).toThrow(/screenshot_path/);

    const dashboard: EvidenceBinding = {
      ...binding,
      kind: "dashboard_capture",
      screenshot_path: "evidence/dashboard-2026-08-26.png",
      capture_date: "2026-08-26",
    };
    expect(validateBinding(dashboard, capture("permanently housed 23,532")).valid).toBe(true);
  });

  it("requires an OCR engine and positive page number", () => {
    const missing = { ...binding, kind: "pdf_ocr" } as unknown as EvidenceBinding;
    expect(() => validateBinding(missing, capture("permanently housed 23,532"))).toThrow(/ocr_engine/);

    const ocr: EvidenceBinding = {
      ...binding,
      kind: "pdf_ocr",
      ocr_engine: "tesseract-5",
      page_number: 12,
    };
    expect(validateBinding(ocr, capture("permanently housed 23,532")).valid).toBe(true);
  });
});
