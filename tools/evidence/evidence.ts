/**
 * Pure validation for EVIDENCE.md rules EB1, EB2, and EB4.
 */

export const EVIDENCE_RULE_IDS = ["EB1", "EB2", "EB3", "EB4", "EB5"] as const;
export type EvidenceRuleId = (typeof EVIDENCE_RULE_IDS)[number];

export const EVIDENCE_KINDS = ["html", "pdf_text", "pdf_ocr", "dashboard_capture"] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

export const DECIDED_VERDICTS = ["SUPPORTED", "PARTIAL", "CONTRADICTED", "NOT_CHECKABLE"] as const;
export type DecidedVerdict = (typeof DECIDED_VERDICTS)[number];

interface BindingBase {
  binding_id: string;
  claim_id: string;
  url: string;
  anchor: string;
  expected_value: string;
  sha256: string;
  bound_at: string;
  supersedes: string | null;
}

export interface HtmlBinding extends BindingBase {
  kind: "html";
}

export interface PdfTextBinding extends BindingBase {
  kind: "pdf_text";
}

export interface PdfOcrBinding extends BindingBase {
  kind: "pdf_ocr";
  ocr_engine: string;
  page_number: number;
}

export interface DashboardCaptureBinding extends BindingBase {
  kind: "dashboard_capture";
  screenshot_path: string;
  capture_date: string;
}

export type EvidenceBinding = HtmlBinding | PdfTextBinding | PdfOcrBinding | DashboardCaptureBinding;

export type ArtifactCapture =
  | { status: "captured"; searchable_text: string; sha256: string }
  | { status: "upstream_error"; message: string };

export type InvalidBindingReason =
  | "artifact_hash_mismatch"
  | "anchor_missing"
  | "expected_value_missing"
  | "expected_value_outside_anchor_window";

export type BindingValidation =
  | { binding_id: string; claim_id: string; valid: true }
  | { binding_id: string; claim_id: string; valid: false; reason: InvalidBindingReason };

export class EvidenceInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvidenceInputError";
  }
}

export class EvidenceUpstreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvidenceUpstreamError";
  }
}

export class EvidenceLedgerDefectError extends Error {
  readonly verdict: DecidedVerdict;

  constructor(verdict: DecidedVerdict) {
    super(`decided verdict ${verdict} has zero valid evidence bindings`);
    this.name = "EvidenceLedgerDefectError";
    this.verdict = verdict;
  }
}

function requireText(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new EvidenceInputError(`${field} must be a non-empty string`);
  }
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function requireSha256(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/i.test(value)) {
    throw new EvidenceInputError(`${field} must be a 64-character sha256`);
  }
}

function requireBindingShape(binding: EvidenceBinding): void {
  requireText(binding.binding_id, "binding_id");
  requireText(binding.claim_id, "claim_id");
  requireText(binding.url, "url");
  let parsed: URL;
  try {
    parsed = new URL(binding.url);
  } catch {
    throw new EvidenceInputError("url must be an absolute http(s) URL");
  }
  if (!(["http:", "https:"] as const).includes(parsed.protocol as "http:" | "https:")) {
    throw new EvidenceInputError("url must be an absolute http(s) URL");
  }
  if (!(EVIDENCE_KINDS as ReadonlyArray<string>).includes(binding.kind)) {
    throw new EvidenceInputError(`unknown evidence kind ${String(binding.kind)}`);
  }
  requireText(binding.anchor, "anchor");
  requireText(binding.expected_value, "expected_value");
  requireSha256(binding.sha256, "sha256");
  if (!isIsoDate(binding.bound_at)) throw new EvidenceInputError("bound_at must be an ISO date (YYYY-MM-DD)");
  if (binding.supersedes !== null) requireText(binding.supersedes, "supersedes");

  if (binding.kind === "dashboard_capture") {
    requireText(binding.screenshot_path, "screenshot_path");
    if (!isIsoDate(binding.capture_date)) {
      throw new EvidenceInputError("capture_date must be an ISO date (YYYY-MM-DD)");
    }
  }
  if (binding.kind === "pdf_ocr") {
    requireText(binding.ocr_engine, "ocr_engine");
    if (!Number.isSafeInteger(binding.page_number) || binding.page_number < 1) {
      throw new EvidenceInputError("page_number must be a positive integer");
    }
  }
}

function allIndices(text: string, needle: string): number[] {
  const indices: number[] = [];
  let from = 0;
  while (from <= text.length - needle.length) {
    const index = text.indexOf(needle, from);
    if (index === -1) break;
    indices.push(index);
    from = index + Math.max(needle.length, 1);
  }
  return indices;
}

/** EB1: exact value, exact anchor, and a ±160-character anchor window. */
export function validateBinding(
  binding: EvidenceBinding | null | undefined,
  capture: ArtifactCapture | null | undefined,
): BindingValidation {
  if (!binding) throw new EvidenceInputError("binding is required");
  if (!capture) throw new EvidenceInputError("capture is required");
  requireBindingShape(binding);
  if (capture.status === "upstream_error") {
    requireText(capture.message, "upstream error message");
    throw new EvidenceUpstreamError(capture.message);
  }
  if (capture.searchable_text.length === 0) {
    throw new EvidenceInputError("captured artifact text is empty");
  }
  requireSha256(capture.sha256, "captured artifact sha256");
  if (binding.sha256.toLowerCase() !== capture.sha256.toLowerCase()) {
    return { binding_id: binding.binding_id, claim_id: binding.claim_id, valid: false, reason: "artifact_hash_mismatch" };
  }

  const anchorIndices = allIndices(capture.searchable_text, binding.anchor);
  if (anchorIndices.length === 0) {
    return { binding_id: binding.binding_id, claim_id: binding.claim_id, valid: false, reason: "anchor_missing" };
  }
  if (!capture.searchable_text.includes(binding.expected_value)) {
    return { binding_id: binding.binding_id, claim_id: binding.claim_id, valid: false, reason: "expected_value_missing" };
  }
  const expectedIndices = allIndices(capture.searchable_text, binding.expected_value);
  for (const anchorIndex of anchorIndices) {
    const anchorEnd = anchorIndex + binding.anchor.length;
    for (const expectedIndex of expectedIndices) {
      const expectedEnd = expectedIndex + binding.expected_value.length;
      const gap = expectedIndex >= anchorEnd
        ? expectedIndex - anchorEnd
        : anchorIndex >= expectedEnd
          ? anchorIndex - expectedEnd
          : 0;
      if (gap <= 160) {
        return { binding_id: binding.binding_id, claim_id: binding.claim_id, valid: true };
      }
    }
  }
  return {
    binding_id: binding.binding_id,
    claim_id: binding.claim_id,
    valid: false,
    reason: "expected_value_outside_anchor_window",
  };
}

function asDecidedVerdict(verdict: string | null | undefined): DecidedVerdict | null {
  const normalized = (verdict ?? "").trim().toUpperCase();
  return (DECIDED_VERDICTS as ReadonlyArray<string>).includes(normalized)
    ? normalized as DecidedVerdict
    : null;
}

/** EB2: zero valid bindings on a decided row is a hard ledger defect. */
export function enforceVerdictBindings(
  verdict: string | null | undefined,
  validations: ReadonlyArray<BindingValidation> | null | undefined,
): void {
  const decided = asDecidedVerdict(verdict);
  if (!decided) return;
  if (!validations || !validations.some((result) => result.valid)) {
    throw new EvidenceLedgerDefectError(decided);
  }
}
