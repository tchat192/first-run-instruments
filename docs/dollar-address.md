# A Dollar Needs an Address — the provider ledger (overview)

Trace public homelessness money from a board vote to the organization that
received it. The run started from 40 LAHSA board and committee packets
(2019–2026) and produced 275 contract actions worth about $993M, resolving 117
raw vendor names into 82 real organizations with 61 registry-verified EINs —
roughly 480 Clay credits, every run attributed.

- Extract every contract action from each agenda page: provider, amount, term,
  fund source, verbatim.
- Gate each row in code: an amount that is not on the page word for word fails
  closed.
- Resolve every raw name to a real organization — EIN from the IRS record,
  spelling variants collapsed ("Volunteers of America" arrived eight different
  ways).
- Cross-check the City's own checkbook, entity-verified: a name match is a
  candidate, never a join.

Working tables live in the Clay workspace as `DOLLAR 01`–`DOLLAR 03`.

Top authorized organizations:

| organization | EIN | authorized (sum of actions) | score | band |
|---|---|---|---|---|
| HOM, Inc. (Housing Operations and Management) | — | $210,466,288 | 67 | WATCH |
| Special Service for Groups, Inc. | 95-1716914 | $176,583,517 | 50 | WATCH |
| Weingart Center Association | 95-6054617 | $85,439,536 | 90 | PASS |
| Volunteers of America of Los Angeles (Volunteers of America Inc.) | 95-1691330 | $26,453,481 | 50 | WATCH |
| National Health Foundation | 23-7314808 | $25,343,486 | 50 | WATCH |
| People Assisting The Homeless (PATH) | 95-3950196 | $23,034,819 | 70 | PASS |
| Hope of the Valley Rescue Mission (dba Hope the Mission) | 27-2053273 | $20,204,250 | 50 | WATCH |
| The Whole Child-Mental Health & Housing Services | 95-2031148 | $17,397,155 | 50 | WATCH |
| St. Joseph Center | 95-3874381 | $17,065,301 | 90 | PASS |
| L A Family Housing Corporation | 95-3920560 | $11,809,476 | 70 | PASS |
| The People Concern | 95-6143865 | $10,461,737 | 50 | WATCH |
| City of Long Beach | — | $10,395,200 | 67 | WATCH |

Score bands across all 77 scored providers: WATCH 39 · PASS 36 · ACT 2.
Two rows sit below the action threshold; their drafted records requests are in
the workspace request queue. Sums are authorization lines as printed, not
deduplicated spend — amendments restate totals, and the ledger says so.
