# Design candidates

These are the six follow-on instruments I scoped after the first pilot. I kept
the original Data Credit arithmetic; Clay Actions remain separate. The concepts
below are working designs, not claims that the systems have been deployed.

## 1. A Dollar Needs an Address

The instrument traces public homelessness spending from a contract line to a
documented service door. Linked tables hold contract lines, resolved entities,
programs and sites, and exceptions; deterministic joins stay separate from
model-assisted extraction and ambiguous chains remain unresolved for review.

**Credit arithmetic:** First run: 1,500 rows × (3 Argon extraction + 8 frontier
reconciliation + 5 weighted entity/channel enrichment) = **24,000 Data
Credits**. Monthly: 1,500 mutable surfaces × 3 = 4,500, plus 225 changed or
inconsistent rows × 8 = 1,800, for **6,300/month**.

**Status:** Built as a pilot — two published workflows, 82-org ledger.

**Risk:** A bad entity-to-program join could imply that money funded the wrong
service door, so uncertain joins stay visibly unresolved and human-gated.

## 2. Is This Door Actually Open?

The instrument compares hours, eligibility, referral requirements, languages,
and intake channels across directories and provider sites. Source observations
and stateful mismatch episodes preserve what each page said and when; frontier
reconciliation runs only after deterministic comparison finds a disagreement.

**Credit arithmetic:** First run: 2,400 observations × 3 = 7,200, plus 800
reconciliations × 7 = 5,600, plus 300 institutional channels × 4 = 1,200, for
**14,000 Data Credits**. Monthly: 1,800 observations × 3 × 4 = 21,600, plus 160
mismatches × 7 × 4 = 4,480, for **26,080/month**.

**Status:** Scoped.

**Risk:** Directory consistency cannot establish real-time bed availability, so
the output must never say that a program is available now.

## 3. The Single Point of Failure Map

The instrument maps documented dependencies across providers, contracts,
sites, subcontractors, and referral relationships. It reports funding
concentration, site status, and changed operational signals as sourced facts;
it does not predict that an organization will fail.

**Credit arithmetic:** First run: 500 providers × 18 = 9,000 (3 broad research,
10 multi-document reconciliation, and 5 entity/channel resolution), plus 1,500
edges × 5 = 7,500, for **16,500 Data Credits**. Monthly: 500 providers × 6 =
3,000, plus 100 high-dependency providers × 10 = 1,000, for **4,000/month**.

**Status:** Scoped.

**Risk:** Incomplete public signals can make a factual dependency label sound
like a prediction, so missing evidence stays explicit.

## 4. The 2,655-Turf Service Verification Corps

The instrument partitions countywide service-directory verification into 2,655
neutral geographic workloads. Each turf links three nearby civic anchor
institutions — libraries, neighborhood councils, faith institutions, or
mutual-aid groups — to a packet of service endpoints needing human verification.

**Credit arithmetic:** First run: 7,965 anchor rows × 11 = 87,615 (3 anchor
qualification + 3 weighted coordinator/email resolution + 5 weighted phone
fallback), plus 2,655 turf packets × 3 = 7,965, for **95,580 Data Credits**.
Monthly: 797 anchors × 7 = 5,579, plus 2,655 turfs × 1 = 2,655, for
**8,234/month**.

**Status:** Scoped.

**Risk:** The geographic partitioning must never look like political targeting.

## 5. Hold Music Is a Data Point

The instrument compares a published intake route with what a person encounters
when trying to use it. Human-made, non-emergency checks record approved time
windows, redacted observations, and failure stages; Clay structures imported
evidence but never places a call, and crisis lines are excluded.

**Credit arithmetic:** First run: 900 endpoints × 3 = 2,700, plus 900 phone
resolution rows × 5 = 4,500, plus 3,600 attempt transcripts × 7 = 25,200, for
**32,400 Data Credits**. Monthly: 225 endpoints × 3 = 675, plus 900 transcripts
× 7 = 6,300, plus 90 changed-phone rows × 5 = 450, for **7,425/month**.

**Status:** Scoped.

**Risk:** Test calls could burden scarce service capacity, so providers must
approve the protocol.

## 6. The Promise-to-Procurement Clock

The instrument follows public commitments through authorization, appropriation,
contract, program, and documented service launch. Linked meeting documents,
commitments, budget actions, contracts, milestones, and broken links preserve
lineage; missing links can create human-approved records-request drafts.

**Credit arithmetic:** First run: 2,000 documents × 3 = 6,000, plus 600
commitments × 10 = 6,000, plus 600 entity/contract rows × 4 = 2,400, for
**14,400 Data Credits**. Monthly: 250 documents × 3 = 750, plus 75 commitments ×
10 = 750, plus 75 resolution rows × 4 = 300, for **1,800/month**.

**Status:** Scoped.

**Risk:** Names, scopes, and funding sources change, so inferred links must not
look more certain than their evidence.
