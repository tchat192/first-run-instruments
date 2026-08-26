# Evidence engine doctrine (canonical)

This document is the human-readable source of truth for evidence bindings. The
TypeScript modules encode these rules as pure transitions and checks; the
golden and sync tests prevent either layer from drifting away from this one.

## EB1 — A binding proves an anchored value

An evidence binding is
`{binding_id, claim_id, url, kind, anchor, expected_value, sha256, bound_at, supersedes}`.
`kind` is one of `html`, `pdf_text`, `pdf_ocr`, or `dashboard_capture`;
`anchor` is a context keyword that must appear within ±160 characters of the
verbatim `expected_value`; `sha256` identifies the captured artifact;
`bound_at` is an ISO date; and `supersedes` is either another `binding_id` or
`null`. A binding is VALID only when the `expected_value` was found inside that
anchor window at capture time.

## EB2 — Decided verdicts require evidence

Every decided verdict — `SUPPORTED`, `PARTIAL`, `CONTRADICTED`, or
`NOT_CHECKABLE` — must cite at least one valid binding. A decided verdict with
zero valid bindings is a ledger defect, not a warning.

## EB3 — Hash drift forces review

On re-fetch, a `sha256` mismatch makes the binding STALE, creates a revision
row, and moves the row's `review_status` to `recheck`. The transition never
silently rebinds the evidence and never silently keeps the verdict. The binding
lifecycle is `valid` → `stale` → `superseded`.

## EB4 — Capture-specific provenance is mandatory

A binding of kind `dashboard_capture` additionally requires a screenshot path
and capture date. A binding of kind `pdf_ocr` additionally records the OCR
engine and page number.

## EB5 — Balance is measured and explained

Among decided rows, compute a balance table by `issuer_owner`. Each owner's
share of decided rows is its decided count divided by all decided rows; its
favorable share is its `SUPPORTED` count divided by all `SUPPORTED` rows; and
its unfavorable share is its `CONTRADICTED` plus `NOT_CHECKABLE` count divided
by all such unfavorable rows. Any owner whose unfavorable share exceeds twice
its share of decided rows is flagged `needs_balance_note`. The check emits the
balance table and fails closed if a flagged owner has no written note.
