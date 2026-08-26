# first-run-instruments

A citation verifier for Claygent output, plus the small credit sampler I used
to measure my own first run. Both came out of studying Clay's developer
surface as a new user — the agent plugin, the `clay` CLI, the public API, and
the Workflows docs — before and during my first days in the product.

> This repository reimplements general patterns I developed in production work,
> using new code and synthetic data. It contains no client code or confidential
> data. It is not affiliated with Clay and does not imply any integration
> beyond the public CLI and API.

## An assessment harness in three layers

The idea: when an AI does research for you, someone should check its work — the
way a grader checks an exam. This repo is that grader, written down.

Every rule lives in three places that must agree. A plain-English policy file
says what the rule is and why. A prompt gives the model its one narrow job. A
test proves the code actually enforces it. If any of the three drift apart, a
test fails; [`SYNC.md`](tools/verify/rubric/SYNC.md) is the checklist for
changing them together.

The order of operations is the point. The cheap, certain checks run first: does
the cited link actually load, is the quoted sentence really on that page, do
the claim's numbers appear there. Only rows that survive get a model's
judgment, and the model answers one question — does this page support this
claim? Then even the model's own citation gets checked before the verdict
stands. The [golden cases](tools/verify/golden/cases.json), a
[sample report](examples/sample-evaluation-report.md), and
[three worked disagreements](examples/disagreement-cases.md) show it behaving
in practice.

## The scoring layer (`tools/score`)

Built for a civic project: checking the numbers public officials publish about
homelessness in Los Angeles. The full policy is in
[`SCORE.md`](tools/score/SCORE.md); the short version:

- Every number gets checked against public data and marked one of three ways:
  **checks out**, **doesn't**, or **can't be checked** because the data isn't
  public.
- "Can't be checked" lowers the score. In this domain, missing public data is
  the finding, not an excuse.
- A row can't pass on a good score alone — enough of it has to have actually
  been checked.
- A low score automatically drafts a public-records request aimed at exactly
  the data that was missing. A person approves every send; nothing emails
  anyone on its own.
- The loop rechecks monthly. When a row finally passes, the requests stop.

The two applied builds have overview pages: [Show Your Work — the claims
ledger](docs/show-your-work.md) and [A Dollar Needs an Address — the provider
ledger](docs/dollar-address.md). The
[six design candidates](docs/design-candidates.md) apply the same rules to new
problems.

Live run 2026-08-24 (Clay workspace 1338438): the rule-checking layer ran
inside a Clay workflow against my own AI extraction. Across five runs it
refused twice — the model hedged rather than name a place and time period — and
passed only when every fact was on the page, word for word. 5 credits, 5
actions, every run logged. Fixtures in `fixtures/` are still synthetic.

## claygent-verify (`tools/verify`) — the thing this repo is for

Claygent's own guidance already hardens research: force a schema, ask for the
source URL, allow "Not found," test in Claygent Builder, and — Clay's own
recommendation — spot-check a sample by hand. What nobody ships is the step
after that: **fetch the cited page and check whether it actually supports the
claim.** This does that, the way a grader would: deterministic checks first
(URL resolves, the quote is on the page, the claim's numbers are on the page,
`found=false` rows carry no fabricated claim), then a model judges only the rows
that passed, then the judge's own quoted span is checked against the page and
the row is rejected if it is not there. The offline subset also runs as a Python
code node inside a Workflow, and it fails closed.

The same rule lives three times on purpose, and a test fails if they drift:

```
tools/verify/rubric/
  doctrine.md   ← human intent, canonical (what "supported" means; rule table V01–V12)
  rules.ts      ← the same rules as deterministic checks with stable ids
  prompt.ts     ← the same judgment rules as the model's runtime prompt
  SYNC.md       ← the procedure that keeps the three aligned
tools/verify/golden/      ← golden cases + synthetic pages, shared by the TS and Python checks
tools/verify/codenode.py  ← the offline subset of the rules as a Clay Workflow code node (fails closed)
```

Deterministic checks decide everything that is a string or network fact; the
model decides meaning; the doctrine lists what a model must never decide alone.
`sync.test.ts` asserts that every rule in the doctrine has a check with the same
severity, that every rule has a failing golden case, that the prompt references
only real rules, and that the Python code node agrees with TypeScript on every
golden case it covers.

```bash
npx tsx tools/verify/cli.ts --input rows.json --judge none --md report.md
npx tsx tools/verify/cli.ts --table tbl_xxx --map "claim=Research,url=Source URL,found=Found,quote=Quote,entity=Name" --judge anthropic --max-judge 100 --md report.md
# optional: create one row per result in a REVIEW table through its inbound webhook (the CLI cannot write cells)
npx tsx tools/verify/cli.ts --table tbl_xxx --map ... --push-webhook "<review table's inbound webhook URL>"
# no workspace attached? replay fixtures and synthetic pages:
CLAY_MODE=replay VERIFY_FETCH=fake npx tsx tools/verify/cli.ts --input tools/verify/golden/rows.example.json --judge none
# replay the golden rows, pages, and FakeJudge answers used by the sample report:
node --import tsx tools/verify/cli.ts --input tools/verify/golden/rows.example.json --fixture-pages tools/verify/golden/pages.json --fake-judge tools/verify/golden/judge.json --fixture-report-header --md examples/sample-evaluation-report.md
```

The judge defaults to `claude-opus-5` via the Anthropic SDK (`ANTHROPIC_API_KEY`
or an `ant auth` profile). `--judge none` runs the deterministic layer only. The
`--fake-judge` and `--fixture-pages` flags run the same pipeline entirely from
replay fixtures; they do not change the live defaults. The
live fetcher refuses loopback, private-range, and cloud-metadata hosts and
checks every redirect hop; it does not read PDFs (a PDF citation fails V05 with
the reason stated, for a human to read).

## clay-burn (`tools/burn`) — the sampler behind the numbers in my note

Clay already shows spend over time (usage graphs with per-interval breakdown,
July 2026), attributes spend to workbooks, functions, and MCP users (June
2026), warns on expensive runs, and — as of **August 17, 2026**, days before I
wrote this — raises **Credit Spike Alerts** automatically. Enterprise adds hard
spend limits. So this is not a gap-filler. It is a ~300-line CLI-side sampler I
ran in a terminal during my first weekend so the note could quote my own
numbers: it polls `clay credits`, estimates runway at the observed rate, flags
intervals far above the median, and lists the tables that grew and the workflow
runs whose reported totals overlap the interval. The one thing it adds that I
did not find in the product is a forward runway estimate ("at this rate,
exhausted in N hours / projected balance at cycle end") and a pre-run `plan`
that refuses to say "fits" when either budget is unknown.

```bash
npx tsx tools/burn/cli.ts watch --every 5m --tables all --workflows all --alert-pct 20 --alert-hours 24
npx tsx tools/burn/cli.ts report --window 6h --cycle-end 2026-09-01T00:00:00Z
npx tsx tools/burn/cli.ts plan function:tbl_xxx --items 250   # exit 3 = exceeds; "unknown" is not "fits"
```

## Run the gates

```bash
npm install
npm run typecheck && npm test          # 156 tests, no network, no keys
```

Clean-room TypeScript, strict `tsc`, `vitest`; runtime deps are `@anthropic-ai/sdk`
and `zod` for the judge, nothing else.

## What is verified vs. inferred

- Verified against Clay's developer docs, the published OpenAPI spec, and the
  plugin's SKILL files on 2026-08-22: `clay credits` → `{ balance,
  actionExecutionBalance? }` (the second is optional — treated as unknown, not
  zero); `clay routines get` → `estimatedCreditCost`; `clay workflows runs get` →
  `dataCreditsUsed` / `actionCreditsUsed`; the CLI error envelope and exit
  codes; code nodes are Python `handler(context)` with a 1-second ceiling.
- Inferred and marked as such in `fixtures/FIXTURES.md`: the item shape of
  `clay workflows runs list`. Re-record fixtures against a live workspace
  before trusting any number in them.
- Known limits of the sampler's attribution: only the first 50 workflows and 50
  runs per sample are read; a run's total can land in a later sample than the
  balance drop it caused; tables and columns outside Workflows are not visible.
  The report says "covering X% of the interval's consumption," not "explains."

## What this is not

Not a pricing argument, not a product, and not a claim that a weekend made me a
Clay expert. The note that accompanies this repo says what I did and did not
understand.
