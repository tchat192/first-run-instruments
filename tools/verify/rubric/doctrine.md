# Claygent output verification — doctrine (canonical)

This file is the human-readable source of truth. Two other files carry the same
rules into machines and must stay aligned with it (see `SYNC.md`):

- `rules.ts` — the deterministic checks, one per rule id below
- `prompt.ts` — the judge prompt, a runtime copy of the judgment rules

If this file and either of those disagree, this file wins and the other is a bug.

## What the verifier is for

Claygent (Clay's AI research agent) returns a claim, usually with a source URL,
sometimes with a quote and a confidence. Clay's Claygent guidance recommends
asking for citations, forcing an output schema, and giving the agent an explicit
"not found" answer; the platform does not guarantee any of those, and nothing in
the product re-checks whether a cited page actually supports the claim. This
verifier is that second pass. It runs after research, before anyone acts on the
row. It is a learner's review routine, not a product feature.

Two layers, in this order:

1. **Deterministic checks** (`rules.ts`) decide everything that does not need
   judgment: is there a URL when there should be, does it resolve, is the quote
   on the page, are the numbers in the claim on the page. Failures here reject
   the row without spending a model call.
2. **A judge** (`prompt.ts`) reads the claim and the fetched page text and says
   whether the page supports the claim. It only sees rows that passed layer 1.

## Definitions

- **Supported** — the cited page itself states the claim's key facts: the
  entity, the action/attribute, and any numbers/dates, within normal rounding.
  Linked documents are not followed; if the evidence is one click away, the
  citation should point at that page.
- **Partial** — the page supports part of the claim (e.g., the entity and the
  event, but not the number) and contradicts nothing.
- **Unsupported** — the page does not contain the claim's key facts. Absence
  of evidence, not evidence of absence.
- **Contradicted** — the page states something incompatible with the claim.
- **Rejected** — a deterministic check failed; the judge was not consulted.
- **Not found (ok)** — the agent said it could not find the fact and, correctly,
  returned no URL and no claim text. This is a good outcome, not a failure.

## Rules

Severity: **fail** rejects the row; **warn** lets the row through to the judge
and is reported. Ids are stable; never renumber, add new ids at the end.

| Id | Name | Check | Severity |
|---|---|---|---|
| V01 | schema_valid | `found` is a boolean; when `found` is true, `claim` is a non-empty string; `sourceUrl`, `quote`, `confidence`, `asOf` are strings or null. | fail |
| V02 | not_found_floor | When `found` is false: `sourceUrl` must be empty and `claim` must be empty or a "not found" phrase. A claim or URL under `found=false` is a fabrication signal. | fail |
| V03 | url_present_when_found | When `found` is true, `sourceUrl` is non-empty. | fail |
| V04 | url_wellformed | `sourceUrl` parses as an absolute http(s) URL with a host and no whitespace. | fail |
| V05 | url_resolves | Fetching `sourceUrl` returns 2xx/3xx with a non-empty body. 404/410 → fail; 5xx/timeout → fail with category `unreachable` (re-run later before trusting). | fail |
| V06 | domain_matches_entity | When `entityDomain` is known and the citation host is not the same site (registrable domain), warn. Third-party sources are legitimate; the warning is for reviewers, not a rejection. | warn |
| V07 | quote_verbatim | When `quote` is given, its normalized text (whitespace, case, curly quotes, dashes) appears in the normalized page text, allowing a contiguous match of ≥ 90% of the quote's tokens. | fail |
| V08 | numbers_present | Every numeric token in the claim (integers, decimals, percentages, currency, years) appears on the page after formatting normalization (1,200 ≡ 1200; $4.5M ≡ 4.5 million ≡ 4,500,000 is NOT assumed — only separator/percent/currency normalization). Missing → fail. | fail |
| V09 | entity_named_on_page | When `entity` is given, at least two of its significant tokens (or the whole name if one token) appear on the page, case-insensitive. | fail |
| V10 | homepage_for_specific_claim | The URL path is `/` or empty while the claim contains a number or a date. Homepages rarely carry specific facts; warn. | warn |
| V11 | duplicate_citation | The same URL is cited by more than N distinct claims across the batch (default N = 5). Warn on each. | warn |
| V12 | confidence_enum | When a confidence vocabulary is configured, `confidence` must be in it. | warn |

## What the judge must never decide alone

- Whether a URL exists or resolves (V04/V05).
- Whether a quote is verbatim on the page (V07).
- Whether a number in the claim appears on the page (V08).
- Whether `found=false` rows are clean (V02).

These are string and network facts; a model guessing at them is the failure mode
this tool exists to catch. The judge decides *meaning*: does the page say what
the claim says.

## Judge output contract

`verdict` ∈ {supported, partial, unsupported, contradicted} · `supporting_span`
(verbatim text from the page, ≤ 300 chars, or null) · `reasoning` (≤ 60 words)
· `confidence` ∈ [0, 1]. A `supporting_span` that is not actually on the page is
a V07 failure: it is checked deterministically after the judge answers, the
judge's verdict is discarded, and the row is **rejected** with the judge output
attached for a human.

PDF citations are not fetched; a PDF source fails V05 with the reason stated,
and a human reads it.

## Report

Per row: deterministic findings (rule id, severity, message), judge result if
consulted, and a final status from the vocabulary above. Batch summary: counts
by status; rates for fabrication-under-not-found (V02), dead URLs (V05), number
mismatch (V08), quote mismatch (V07); support rate among judged rows; and the
list of warn-only rows a human should spot-check first.

## What model grading never decides alone

- Verbatim facts — whether the quote is on the page or the number is present —
  are decided deterministically, never by a model.
- No model output alone triggers an action toward a real person.
- A model never grades output it produced itself.
- Band thresholds and rubric weights are human policy, versioned in doctrine.
- Irreversible state transitions require a human.

The judge answers one bounded question — does this page support this claim —
and the judge's own quoted span is then checked deterministically.
