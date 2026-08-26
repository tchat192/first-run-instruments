# Composite verifiability score + action loop — doctrine (canonical)

This file is the human-readable source of truth for the scoring and loop
modules. Two files carry it into machines and must stay aligned (a sync test
enforces the factor/state ids):

- `score.ts` — the composite score, one pure function per factor family
- `loop.ts` — the monthly verifiability loop as a state machine

If this file and either of those disagree, this file wins and the other is a
bug.

## What this is for

A ledger row (a claim by an official, or a provider receiving public money)
carries numbers. For each number there is public data that could confirm it —
or there isn't. Every check lands in exactly one of three readings:

- `checks_out` — the public data confirms it
- `doesnt` — the public data contradicts or fails to support it
- `cant_check` — the data that would settle it is not public

`cant_check` is not a neutral shrug. In this domain, opacity is the finding.
The composite score therefore counts `cant_check` against the row's score, and
the action the score triggers is a records request aimed at exactly the data
that was missing. The request engine targets opacity, not wrongness.

## Factors

Weights are integers; a factor with reading `unknown` (not yet evaluated)
contributes nothing to numerator or denominator, and the `coverage` output
exposes how much of the row has been evaluated at all.

### Claim rows (Show Your Work ledger)

| id  | factor | weight | reading rules |
|-----|--------|--------|---------------|
| CF1 | source_live — the cited page resolves and its content hash matches the evidence snapshot | 1 | fetch ok + hash match = checks_out; fetch ok + hash drift = doesnt (stale evidence); unreachable = cant_check |
| CF2 | quote_verbatim — the exact quote appears on the page | 2 | on page = checks_out; absent = doesnt |
| CF3 | numbers_on_page — every number in the claim appears on the cited page | 2 | all present = checks_out; any missing = doesnt |
| CF4 | dataset_public — a pre-registered public dataset exists that could settle the claim | 2 | mapped dataset exists and is public = checks_out; none exists = cant_check |
| CF5 | dataset_confirms — the mapped dataset's figures support the claim | 4 | verdict SUPPORTED = checks_out; PARTIAL = half-credit (counts weight 2 in the numerator, 4 in the denominator); CONTRADICTED = doesnt; NOT_CHECKABLE = cant_check |
| CF6 | second_source — an independent press/report source corroborates the number | 1 | corroborated = checks_out; contradicted = doesnt; nothing found = cant_check |

### Provider rows (A Dollar Needs an Address ledger)

| id  | factor | weight | reading rules |
|-----|--------|--------|---------------|
| PF1 | resolved_canonical — the raw name resolves to a canonical org | 2 | RESOLVED = checks_out; UNRESOLVED = cant_check; NOT_A_PROVIDER rows are excluded from provider scoring entirely |
| PF2 | ein_verified — EIN confirmed against the IRS/ProPublica record | 3 | nonprofit + well-formed EIN + registry verification = checks_out; well-formed but unverified EIN = unknown; nonprofit with no/malformed EIN = doesnt; government/company = not applicable (excluded); null/empty/unknown org type = applicable and unknown |
| PF3 | filings_current — a filing within the last two fiscal years is publicly retrievable | 1 | found = checks_out; nonprofit with none found = doesnt; registry is search-only/no API = cant_check |
| PF4 | payment_visible — a payment to this org is visible in an official spending ledger | 2 | found in Checkbook (entity-verified, never name-prefix alone) = checks_out; org paid only via LAHSA pass-through (invisible one hop down) = cant_check |
| PF5 | amounts_verbatim — the org's extracted contract amounts all passed the verbatim gate | 2 | all gate-pass = checks_out; any gate-fail = doesnt |

Only PF2 and PF3 may carry `notApplicable`; every other factor is always part
of its family's applicable weight. `halfCredit` is accepted only for CF5.

## The composite

For the evaluated factors of a row:

- `verifiability_score` = 100 × (checks_out weight, with CF5 PARTIAL counting half) ÷
  (total evaluated weight, where `cant_check` counts fully in the denominator
  and contributes nothing to the numerator)
- `coverage` = evaluated weight ÷ total weight for the row's factor family
- `opacity_share` = cant_check weight ÷ evaluated weight — the number that
  aims the request engine
- `deficits` = factors that read `doesnt` or `cant_check`; CF5 PARTIAL is listed
  separately in `partial_gaps`, not as a deficit

PASS additionally requires coverage ≥ 0.75; a row that has not been evaluated
cannot pass, only watch.

`verifiability_score`: low means act.

Bands (inclusive lower bounds):

- `PASS` — verifiability_score ≥ 70 and coverage ≥ 0.75: no action; a looping row that reaches PASS stops
  emailing (Jessica's stop condition)
- `WATCH` — 40 ≤ verifiability_score < 70, or verifiability_score ≥ 70 with coverage < 0.75: recheck next cycle, no outreach
- `ACT` — verifiability_score < 40: draft a records/update request for the factors
  that read `doesnt` or `cant_check`

## The verifiability loop (monthly)

States: `PASSING`, `WATCH`, `ACTION_DRAFTED`, `ACTION_SENT`, `RESOLVED`.

Each cycle re-evaluates the row's factors and applies exactly one transition.
Every transition requires a non-empty cycle id, and a row accepts at most one
transition per cycle id:

| from | score band | to | side effect |
|------|-----------|----|-------------|
| any of PASSING/WATCH | PASS | PASSING | none |
| PASSING/WATCH | WATCH | WATCH | none |
| PASSING/WATCH | ACT | ACTION_DRAFTED | draft request (once) |
| ACTION_DRAFTED | PASS | RESOLVED | stop; no more drafts for this row |
| ACTION_DRAFTED | WATCH or ACT | ACTION_DRAFTED | none — the draft stands; drafting again is noise |
| ACTION_SENT (a human sent the draft) | PASS | RESOLVED | stop |
| ACTION_SENT | WATCH or ACT | ACTION_SENT | after 2 full cycles below PASS, draft ONE reminder; never more |
| RESOLVED | any | RESOLVED | terminal; re-opening requires a human |

Deliberate deviation from the suggestion that inspired this: the loop
**auto-drafts and never auto-sends**. Sends are human-approved, to
institutional channels only (press office, CPRA portal, published contact).
An accountability instrument that emails officials unsupervised is a spam
cannon; the draft queue is the demo.

## Split research lanes

One Claygent research pass cannot check press coverage, official data, and
filings with equal depth. Three lanes, each producing readings for the factors
it owns; the merge is deterministic:

| lane id | checks | owns factors |
|---------|--------|--------------|
| L-press | independent press/reports corroborating the number | CF6 |
| L-data | official datasets/dashboards (the pre-registered map) | CF4, CF5 |
| L-filings | 990s, AG registry, audited financials | PF2, PF3 |

Deterministic checks (CF1–CF3, PF1, PF4, PF5) are not lanes; they run in code
before any lane spends a model call. A lane may only write readings for the
factors it owns; the merge rejects readings for foreign factors rather than
silently accepting them. A completed lane must return every factor it owns,
and each reading must be `checks_out`, `doesnt`, or `cant_check`; to represent
a lane that was not run, omit that LaneResult entirely.

## The request clock (RQ rules)

A drafted request that a human sends starts a clock. The clock, not the reply,
is what the instrument measures: offices are scored on whether public-data
requests get answered at all.

| id | rule |
|----|------|
| RQ1 | channel is `cpra` or `press`; endpoints are institutional only (CPRA portal, records officer, press office) |
| RQ2 | cpra determination due = sent_at + 10 calendar days (Cal. Gov. Code §7922.535(a)); one agency extension of at most 14 further days may be recorded with its stated reason (§7922.535(b)); press courtesy clock = sent_at + 7 calendar days |
| RQ3 | outcomes: `pending`, `produced`, `referred`, `denied`, `silence`; `silence` is DERIVED — past due with no response — and can never be set by hand |
| RQ4 | the first response of any kind stamps `first_response_at` exactly once; the outcome may still change afterward (pending → produced) |
| RQ5 | overdue-and-pending is the loop condition under which an ACTION_SENT row's single reminder drafts |
| RQ6 | office stats: response_rate = (produced + referred + denied) ÷ sent count; median calendar days to first response; overdue count. Silence is the complement the instrument exists to expose |
| RQ7 | no function sends anything; a send is a human act recorded with its date |
