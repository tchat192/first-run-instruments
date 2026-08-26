# Show Your Work — the claims ledger (overview)

Twenty numeric claims about LA homelessness outcomes and spending, made by
public offices, each tested against a pre-registered public dataset under the
same published rules. This page is the overview; the working tables (method,
inbox, ledger, scores, request drafts, source registry, dataset map) live in
the Clay workspace as `SYW 00`–`SYW 06`, and the scoring policy is
[`SCORE.md`](../tools/score/SCORE.md).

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
