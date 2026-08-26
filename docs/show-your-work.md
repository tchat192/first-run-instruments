# Show Your Work — the claims ledger (overview)

Check every number an official publishes against the public data that could
prove it. Twenty claims from LA's homelessness offices, same rules for every
office, verdicts a reader can re-derive.

The pipeline:

- Extract each claim from the official page, word for word — paraphrase does
  not survive the gate.
- Map it to the pre-registered public dataset that could settle it. No such
  dataset is a verdict, not a dead end: NOT CHECKABLE.
- Gate the comparison in code — same verb, same geography, same clock — before
  any model gives an opinion.
- Score each row three ways: checks out, doesn't, or can't be checked. Low
  scores auto-draft the records request that asks for exactly what's missing;
  a person approves every send.

The working tables (method, inbox, ledger, scores, request drafts, source
registry, dataset map) live in the Clay workspace as `SYW 00`–`SYW 06`; the
scoring policy is [`SCORE.md`](../tools/score/SCORE.md).

The method sentence, verbatim: *"This ledger tests public outcome claims
against public evidence using the same published rules for every office and
program; it does not grade people or infer motives."*

| claim | office | program | number | verdict | score | band |
|---|---|---|---|---|---|---|
| C001 | Mayor of Los Angeles (Karen Bass) | ds_controller_insidesafe | 6,000 | needs_evidence | 100 | WATCH |
| C003 | Mayor of Los Angeles (Karen Bass) | ds_lahsa_pit | 11% | AMBIGUOUS | 100 | WATCH |
| C004 | Mayor of Los Angeles (Karen Bass) | ds_hhap_state | $70 million | needs_evidence | 100 | WATCH |
| C005 | Mayor of Los Angeles (Karen Bass) | — | 85,000 | NOT_CHECKABLE | 40 | WATCH |
| C006 | Mayor of Los Angeles (Karen Bass) | ds_lahsa_interim | 200 | needs_evidence | 100 | WATCH |
| C008 | Mayor of Los Angeles (Karen Bass) | ds_lahsa_pit_unsheltered | 18% | PARTIAL | 82 | PASS |
| C009 | LAHSA | ds_lahsa_pit | 73,040 (1.2% increase) | SUPPORTED | 100 | PASS |
| C010 | LAHSA | ds_lahsa_pit | 45,194 (3.4% increase) | SUPPORTED | 100 | PASS |
| C011 | LAHSA | ds_lahsa_kpi | 6,590 (down from 10,308) | SUPPORTED | 100 | PASS |
| C012 | LAHSA | ds_lahsa_kpi | 23,532 (down from 28,625) | SUPPORTED | 100 | PASS |
| C013 | LAHSA | ds_lahsa_kpi | 2.37 | SUPPORTED | 100 | PASS |
| C016 | LA County Board of Supervisors / Dept. of Homeless Services and Housing (DHSH) | ds_measure_a | $843 million | SUPPORTED | 100 | PASS |
| C017 | LA County DHSH | ds_measure_a | 6,185 | SUPPORTED | 100 | PASS |
| C019 | LA County Dept. of Homeless Services and Housing | ds_county_quarterly | 4,000+ | needs_human_read | 100 | WATCH |
| C020 | LA County Dept. of Homeless Services and Housing | ds_county_quarterly | ~5,000 | needs_human_read | 100 | WATCH |
| C021 | LA County Dept. of Homeless Services and Housing | ds_measure_a | $97 million | SUPPORTED | 100 | PASS |
| C022 | LA County Dept. of Public Health | ds_mortality | 2,208 deaths (10% rate decrease) | needs_human_read | 100 | WATCH |
| C023 | LA City Controller (Kenneth Mejia) | ds_controller_spend | $473 million | SUPPORTED | 100 | WATCH |
| C026 | LA City Council District 4 (Councilmember Nithya Raman) | ds_council_files | 0 | NOT_CHECKABLE | 43 | WATCH |
| C028 | Governor Gavin Newsom / CA Dept. of Housing and Community Development (HCD) | ds_hhap_state | $328.8 million | SUPPORTED | 100 | PASS |

Verdict counts: needs_evidence 3 · AMBIGUOUS 1 · NOT_CHECKABLE 2 · PARTIAL 1 · SUPPORTED 10 · needs_human_read 3.
Score bands: WATCH 10 · PASS 10. Rows
below the action threshold auto-draft a records request that a human approves;
nothing sends itself.

## The action layer

A row that scores below the action threshold auto-drafts a records/update
request. Nothing sends itself: a human approves every send, and requests go to
institutional channels only — the records (CPRA) portal or press office of the
office that owns the missing data, never to an individual. A sent CPRA request
starts the statutory 10-calendar-day determination clock (Cal. Gov. Code
§7922.535); responses are stamped once, silence is derived rather than
declared, offices earn a response-rate scoreboard, and a row that reaches PASS
stops the loop. The full policy is the "request clock" section of
[`SCORE.md`](../tools/score/SCORE.md).

The drafts standing in the queue right now:

**REQ001** — Venice Community Housing Corporation (score undefined, deficits PF4 PF5):

> Records/update request re: Venice Community Housing Corporation — row Venice Community Housing Corporation. Our public-data check could not verify this row (score 0/100). Specifically: PF4: no direct City payment visible; LAHSA pass-through is invisible one hop down; PF5: 1 gate-fail of 2. We request the current figures or the public dataset location that settles them.

**REQ002** — Liberacion Y Restauracion, Inc. (score undefined, deficits PF1 PF2 PF3 PF4 PF5):

> Records/update request re: Liberacion Y Restauracion, Inc. — row Liberacion Y Restauracion, Inc. Our public-data check could not verify this row (score 0/100). Specifically: PF1: cant_check; PF2: nonprofit with no verifiable EIN; PF3: CA AG registry is search-only; currency not programmatically checkable; PF4: no direct City payment visible; LAHSA pass-through is invisible one hop down; PF5: 1 gate-fail of 1. We request the current figures or the public dataset location that settles them.

Both are addressed to the funder's records office as data custodian.
Populating the per-office channel directory (portal URLs, records-officer
addresses) is the next data pass; drafting stays automatic, sending stays
human.
