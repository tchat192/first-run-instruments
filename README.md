# first-run-instruments

Two small instruments I built during my first week inside Clay, driven from
Claude Code through Clay's agent plugin and `clay` CLI. They exist because the
first things I wanted to know as a new user were *what is this going to cost
before I click* and *can I trust what the research agent just wrote* — and
neither question had a tool behind it yet.

> This repository reimplements general patterns I developed in production work,
> using new code and synthetic data. It contains no client code or confidential
> data. It is not affiliated with Clay and does not imply any integration
> beyond the public CLI and API.

## What's here

| Tool | One line | Why it matters to someone learning Clay |
|---|---|---|
| `clay-burn` (`tools/burn`) | Samples `clay credits` over time; measures burn rate, time-to-zero, cycle-end projection; flags spikes and names the tables that grew and the workflows whose runs explain the spend (exact, from `runs get`); sizes a routine before you run it. | Clay shows you a balance and a per-item estimate. The thing a learner actually needs is the *rate* — "at this pace you're out by Thursday" — and an answer to "what just ate 400 credits?" Predictability and attribution, not price. |
| `claygent-verify` (`tools/verify`) | Second pass over Claygent output. Deterministic checks first (URL exists and resolves, quote is on the page, the claim's numbers are on the page, `found=false` rows carry no fabricated claim); then a model judges only the rows that passed; then the judge's quoted span is itself checked against the page. Same rules as a Python code node for inside a Workflow. | Clay's docs teach the discipline — require a citation, force a schema, give the agent a "not found" exit — but nothing ships that checks whether the citation supports the claim. This is that check, and it is structured the way a certification rubric should be. |

Both are clean-room TypeScript, strict `tsc`, `vitest`, zero runtime deps beyond
`@anthropic-ai/sdk` + `zod` for the judge.

## The rubric pattern (why `tools/verify` looks the way it does)

The same rule lives three times on purpose, and a test fails if they drift:

```
tools/verify/rubric/
  doctrine.md   ← human intent, canonical (what "supported" means; rule table V01–V12)
  rules.ts      ← the same rules as deterministic checks with stable ids
  prompt.ts     ← the same judgment rules as the model's runtime prompt
  SYNC.md       ← the procedure that keeps the three aligned
tools/verify/golden/   ← golden cases + synthetic pages, shared by the TS and Python checks
tools/verify/codenode.py  ← the offline subset of the rules as a Clay Workflow code node
```

Deterministic checks decide everything that is a string or network fact; the
model decides meaning; the doctrine lists what a model must never decide alone.
`sync.test.ts` asserts that every rule in the doctrine has a check, that
severities match, that the prompt references only real rules, and that the
Python code node agrees with TypeScript on every golden case it covers.

## Run it

```bash
npm install
npm run typecheck && npm test          # 65 tests, no network, no keys

# burn — needs the Clay agent plugin's `clay` CLI on PATH and `clay login`
npx tsx tools/burn/cli.ts sample --tables all --workflows all --note "started Reach Gap import"
npx tsx tools/burn/cli.ts report --window 6h --cycle-end 2026-09-01T00:00:00Z
npx tsx tools/burn/cli.ts watch --every 5m --workflows all --alert-pct 20 --alert-hours 24 --slack-webhook "$SLACK_URL"
npx tsx tools/burn/cli.ts plan function:tbl_xxx --items 250

# verify — rows from a file, or straight from a table via the CLI
npx tsx tools/verify/cli.ts --input rows.json --judge none --md report.md
npx tsx tools/verify/cli.ts --table tbl_xxx --map "claim=Research,url=Source URL,found=Found,quote=Quote,entity=Name" --judge anthropic --max-judge 100 --md report.md
# write-back without write access: push results to a review table's inbound webhook
npx tsx tools/verify/cli.ts --table tbl_xxx --map ... --push-webhook "<your review table's inbound webhook URL>"

# no workspace attached? replay fixtures and synthetic pages:
CLAY_MODE=replay VERIFY_FETCH=fake npx tsx tools/verify/cli.ts --input tools/verify/golden/rows.example.json --judge none
```

The judge defaults to `claude-opus-5` via the Anthropic SDK (`ANTHROPIC_API_KEY`
or an `ant auth` profile). `--judge none` runs the deterministic layer only.

## What is verified vs. inferred

- Verified against Clay's developer docs, the published OpenAPI spec, and the
  plugin's SKILL files on 2026-08-22: `clay credits` → `{ balance,
  actionExecutionBalance }`; `clay routines get` → `estimatedCreditCost`;
  `clay workflows runs get` → `dataCreditsUsed` / `actionCreditsUsed`; the
  CLI error envelope and exit codes; code nodes are Python `handler(context)`
  with a 1-second ceiling.
- Inferred and marked as such in `fixtures/FIXTURES.md`: the item shape of
  `clay workflows runs list`. Re-record fixtures against a live workspace
  before trusting any number in them.

## What this is not

Not a pricing argument. Clay already warns at 15% remaining and on expensive
single runs, and Enterprise has hard budgets; what was missing for a new user
was a rate and a reason. Not a Clay product. Not a claim that a weekend made
me a Clay expert — the field note that accompanies this repo says exactly what
I did and did not understand.
