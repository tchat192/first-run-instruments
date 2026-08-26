> This is the verifier's generated evaluation report over replay rows from `tools/verify/golden/rows.example.json`.
> Page reads came from `tools/verify/golden/pages.json` through `FakeFetcher`.
> Semantic judgments came from `tools/verify/golden/judge.json` through `FakeJudge`.
> The run makes no network calls and needs no API key.
> Regenerate: `node --import tsx tools/verify/cli.ts --input tools/verify/golden/rows.example.json --fixture-pages tools/verify/golden/pages.json --fake-judge tools/verify/golden/judge.json --fixture-report-header --md examples/sample-evaluation-report.md`

# claygent-verify report

13 rows · supported 2 · partial 0 · unsupported 0 · contradicted 0 · rejected 10 · not-found-ok 1 · unjudged 0 · judge calls 2

| rate | value |
|---|---|
| fabrication under not-found (V02) | 67% |
| dead or unreachable URLs (V05) | 10% |
| numbers not on page (V08) | 29% |
| quotes not verbatim (V07) | 50% |
| support rate among judged | 100% |

| id | status | findings | judge |
|---|---|---|---|
| g01 | supported | — | supported (0.95): The page attributes the stated amount and event to the named Friends group. |
| g02 | not_found_ok | — | — |
| g03 | rejected | V02! not-found floor violated: claim text present under found=false | — |
| g04 | rejected | V02! not-found floor violated: sourceUrl present under found=false | — |
| g05 | rejected | V03! found=true without a sourceUrl | — |
| g06 | rejected | V04! sourceUrl contains whitespace | — |
| g07 | rejected | V01! found must be boolean | — |
| g08 | rejected | V06? citation host localnews.example differs from entity domain example.edu (third-party source — spot-check)<br>V10? homepage cited for a claim with numbers/dates<br>V08! numbers in claim not on page: 4150, 2025<br>V09! entity 'Northgate Community College' not named on page (0/3 tokens) | — |
| g09 | rejected | V05! HTTP 404 | — |
| g10 | rejected | V08! numbers in claim not on page: 15000 | — |
| g11 | rejected | V07! quote not found verbatim on page (best contiguous coverage 40%) | — |
| g12 | rejected | V09! entity 'Pinecrest Tenants Union' not named on page (0/3 tokens) | — |
| g13 | supported | — | supported (0.94): The page states the enrollment total and change for the named college. |