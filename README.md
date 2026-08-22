# first-run-instruments

Two small experiments from studying Clay's developer surface as a new user — the
agent plugin, the `clay` CLI, the public API, and the Workflows docs — before and
during my first days in the product. Clay already exposes balances, per-item
estimates, run totals, warnings, and (on Enterprise) budgets; it also teaches
how to prompt its research agent for citations and a "not found" answer. These
two tools test whether a first-time user can turn those signals into a simple
forecast and a simple review routine.

> This repository reimplements general patterns I developed in production work,
> using new code and synthetic data. It contains no client code or confidential
> data. It is not affiliated with Clay and does not imply any integration
> beyond the public CLI and API.

<!-- TODO before sending: after the live weekend, replace this line with one
     sentence on what the instruments showed on my own workspace, and re-record
     the fixtures. Until then, every number in fixtures/ is synthetic. -->

## What's here

| Tool | One line | The learner's question it answers |
|---|---|---|
| `clay-burn` (`tools/burn`) | Samples `clay credits` on a schedule; estimates runway at the observed rate and a cycle-end projection; flags intervals that burn far above the median and lists the tables that grew and the workflow runs whose reported totals overlap the interval; sizes a routine before you run it (`plan`). | "At this pace, when do I run out — and which thing I did is the reason?" A planning view on top of Clay's existing usage and control surfaces. |
| `claygent-verify` (`tools/verify`) | Second pass over Claygent output. Deterministic checks first (URL resolves, quote is on the page, the claim's numbers are on the page, `found=false` rows carry no fabricated claim); a model judges only rows that passed; the judge's quoted span is itself checked against the page and rejected if it is not there. The offline subset also runs as a Python code node inside a Workflow. | "Can I trust what the research agent just wrote?" — asked the way a grader would ask it: novice error, deterministic check, human-review rule, measured result. |

Clean-room TypeScript, strict `tsc`, `vitest`; runtime deps are `@anthropic-ai/sdk`
and `zod` for the judge, nothing else.

## The rubric pattern (why `tools/verify` looks the way it does)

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

## Run it

```bash
npm install
npm run typecheck && npm test          # 72 tests, no network, no keys

# burn — needs the Clay agent plugin's `clay` CLI on PATH and `clay login`
npx tsx tools/burn/cli.ts sample --tables all --workflows all --note "started import"
npx tsx tools/burn/cli.ts report --window 6h --cycle-end 2026-09-01T00:00:00Z
npx tsx tools/burn/cli.ts watch --every 5m --workflows all --alert-pct 20 --alert-hours 24
npx tsx tools/burn/cli.ts plan function:tbl_xxx --items 250   # exit 3 = exceeds; "unknown" is not "fits"

# verify — rows from a file, or straight from a table via the CLI
npx tsx tools/verify/cli.ts --input rows.json --judge none --md report.md
npx tsx tools/verify/cli.ts --table tbl_xxx --map "claim=Research,url=Source URL,found=Found,quote=Quote,entity=Name" --judge anthropic --max-judge 100 --md report.md
# optional: create one row per result in a REVIEW table through its inbound webhook (the CLI cannot write cells)
npx tsx tools/verify/cli.ts --table tbl_xxx --map ... --push-webhook "<review table's inbound webhook URL>"

# no workspace attached? replay fixtures and synthetic pages:
CLAY_MODE=replay VERIFY_FETCH=fake npx tsx tools/verify/cli.ts --input tools/verify/golden/rows.example.json --judge none
```

The judge defaults to `claude-opus-5` via the Anthropic SDK (`ANTHROPIC_API_KEY`
or an `ant auth` profile). `--judge none` runs the deterministic layer only. The
live fetcher refuses loopback, private-range, and cloud-metadata hosts and
checks every redirect hop; it does not read PDFs (a PDF citation fails V05 with
the reason stated, for a human to read).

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
- Known limits of the attribution: only the first 50 workflows and 50 runs per
  sample are read; a run's total can land in a later sample than the balance
  drop it caused; tables and columns outside Workflows are not visible here.
  The report says "covering X% of the interval's consumption," not "explains."

## What this is not

Not a pricing argument, not a product, and not a claim that a weekend made me a
Clay expert. The note that accompanies this repo says what I did and did not
understand.
