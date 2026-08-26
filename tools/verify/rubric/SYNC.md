# Keeping the three layers aligned

The same rule lives three times on purpose:

| Layer | File | Audience | Changes when |
|---|---|---|---|
| Doctrine | `doctrine.md` | humans (reviewers, graders, the next maintainer) | you decide what "supported" means |
| Rules | `rules.ts` (+ `../codenode.py`) | the deterministic checker, the Clay code node | the doctrine's rule table changes |
| Prompt | `prompt.ts` | the judge model | the doctrine's judgment section changes |

They drift if you let them. The procedure:

1. Edit `doctrine.md` first. Add rows at the end of the rule table; never renumber.
2. Mirror the change in `rules.ts` (same id, same severity) and, if the rule is
   offline-checkable, in `codenode.py`.
3. If the change touches what the judge decides, update `JUDGE_SYSTEM` in
   `prompt.ts` and bump `JUDGE_PROMPT_VERSION`.
4. Add or update a golden case in `../golden/cases.json` — every rule id has at
   least one passing and one failing case.
5. Run `npm test`. `sync.test.ts` fails the build if:
   - a rule id in `doctrine.md` has no check in `rules.ts`,
   - a rule id in `rules.ts` is missing from `doctrine.md`,
   - the severities disagree between the two,
   - a rule id the judge prompt references does not exist,
   - `codenode.py` and `rules.ts` disagree on any golden case they both cover.

What model grading never decides alone is listed in `doctrine.md`; the sync
test asserts that the five boundaries are present in both doctrine and prompt,
and that the verbatim-fact rule ids are deterministic checks.
