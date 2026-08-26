# Fixtures

Replay fixtures for `runClay` in `CLAY_MODE=replay` / `{ mode: "replay" }`.
File name = `fixtureKey(args)` + `.json` (see `src/clay-cli.ts`).

Provenance: the JSON **shapes** here are transcribed from the plugin's SKILL.md
files (github.com/clay-run/agent-plugins, read 2026-08-22) — e.g. `clay credits`
returns `{ balance, actionExecutionBalance }`; error envelopes are
`{ error: { code, message, details? } }`; exit 4 = `rate_limited` with
`details.retryAfter`. The **values** are synthetic. Re-record against a live
workspace before trusting any number: `clay credits > fixtures/credits.json`.

`workflows_runs_get_*` carry `dataCreditsUsed` / `actionCreditsUsed` — field names
as reported in Clay's workflow docs and the plugin's workflows-cli skill (Lane A,
2026-08-22); the `runs list` item shape (`id`, `createdAt`) is INFERRED — re-record.

## Verifier disagreement fixtures

`verify-disagreement-rows.json`, `verify-disagreement-pages.json`, and
`verify-disagreement-judge.json` are synthetic assessment fixtures, not
`runClay` recordings. The verifier CLI reads them through `--input`,
`--fixture-pages`, and `--fake-judge`; the run uses no network or API key.
