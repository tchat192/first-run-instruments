# Evaluator disagreement cases

I ran these three rows through the same `verifyBatch` path used by the CLI. The
rows, replay pages, and scripted judge answers are in
[`fixtures/`](../fixtures/); the run made two judge calls because the second row
failed before the judge gate.

```bash
npx tsx tools/verify/cli.ts --input fixtures/verify-disagreement-rows.json --fixture-pages fixtures/verify-disagreement-pages.json --fake-judge fixtures/verify-disagreement-judge.json --out disagreement-output.json
```

Run summary: 3 rows; 1 unsupported; 2 rejected; 2 judge calls.

## 1. Deterministic checks pass; the judge rejects

Input row:

```json
{
  "id": "d01",
  "entity": "Maple Street Food Cooperative",
  "entityDomain": "maplestreetfood.example",
  "claim": "Maple Street Food Cooperative's 2025 grant funded 480 weekly meal deliveries.",
  "found": true,
  "sourceUrl": "https://maplestreetfood.example/reports/regional-meals-2025",
  "quote": "A regional survey counted 480 weekly meal deliveries in 2025"
}
```

Layer outputs:

- Offline deterministic checks: pass; no findings.
- Replay page checks: HTTP 200, 268 characters; V05, V07, V08, and V09 pass.
- FakeJudge: `unsupported`, confidence 0.98. It quotes “A regional survey counted 480 weekly meal deliveries in 2025 across twelve independent providers” and says the total is regional, not attributed to the cooperative or its grant.
- Judge-span post-check: pass; the quoted span is on the page.
- Final status: `unsupported`.

The judge wins because the deterministic checks establish only that the quote,
numbers, entity, and page are real. The page puts the plausible quote in a
different context and expressly does not attribute the regional total to the
cooperative or its grant.

## 2. The judge would accept; a deterministic rule already rejected

Input row:

```json
{
  "id": "d02",
  "entity": "Maple Street Food Cooperative",
  "entityDomain": "maplestreetfood.example",
  "claim": "Maple Street Food Cooperative's 2025 grant supported 480 meal deliveries each week.",
  "found": true,
  "sourceUrl": "https://maplestreetfood.example/updates/grant-deliveries",
  "quote": "The grant funded 480 weekly deliveries throughout 2025"
}
```

Layer outputs:

- Offline deterministic checks: pass; no findings.
- Replay page checks: HTTP 200, 145 characters; V07 fails because the supplied quote has 13% best contiguous coverage. V05, V08, and V09 pass.
- FakeJudge in the harness: not called. A direct run of the configured FakeJudge against the same page returns `supported`, confidence 0.99, with the real page span “Maple Street Food Cooperative delivered 480 meals each week with support from its 2025 grant.”
- Judge-span post-check: not reached.
- Final status: `rejected`.

The deterministic layer wins because the row claimed a verbatim quote that is
not on the page. Semantic support cannot repair fabricated evidence, so the
harness rejects before spending or trusting a judge call.

## 3. The judge accepts; its own span fails the post-check

Input row:

```json
{
  "id": "d03",
  "entity": "Maple Street Food Cooperative",
  "entityDomain": "maplestreetfood.example",
  "claim": "Maple Street Food Cooperative trained 36 pantry volunteers in 2025.",
  "found": true,
  "sourceUrl": "https://maplestreetfood.example/updates/volunteer-training"
}
```

Layer outputs:

- Offline deterministic checks: pass; no findings.
- Replay page checks: HTTP 200, 133 characters; V05, V08, and V09 pass.
- FakeJudge: `supported`, confidence 0.97, with `supporting_span` “The cooperative trained thirty-six volunteers during the annual pantry program.”
- Judge-span post-check: V07 fails at 18% coverage; `spanMismatch=true`.
- Final status: `rejected`, with the judge output retained for human review.

The post-check wins because the judge invented the evidence span even though
the underlying page supports the claim. A correct verdict does not make an
unverifiable citation acceptable; the row returns to a human with both facts
visible.
