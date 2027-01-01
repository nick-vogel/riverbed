# Pre-PR review: riverbed#7 re-check of the fix for review 1

**Branch:** `riverbed-7-unsaved-settings` vs `origin/main` (merge-base `a2428d43fcb913b5120cc224ce9553a51d7ff7b6`, `Merge pull request #170`)
**Reviewed at:** HEAD `981d39ff015deb7a237a3e5f64cc3d8db589fdfd` (`riverbed#7 Name the account in the message, the wording Nick approved`) + 0 files with uncommitted changes, 0 untracked files. The branch is 6 files, +538 / -13
**Delta under review:** re-check of `docs/reviews/riverbed-7/pre-pr-review-1.md`. Its one fix commit is `dbf8a5cdf5dc67beede41e7f42018e059ae51961` (`riverbed#7 pre-PR review 1 finding 1: the tests see an early notice and a write with no user id`), 1 file, +2 / -2. The closure table names the same commit
**Reviewed against:** finding 1 of that doc, and issue nick-vogel/riverbed#7
**Date:** 2027-01-01
**Reviewer:** 1 reader, no agents (Opus 5.6)

## What was verified and how

"The 7 tests" are the ones in `src/app/_frontend/readerPage.test.tsx` under `a setting changed while the current-user read has failed`. "Parent" is `dbf8a5c^`, which is `75a7b58`. Mutations ran in scratch checkouts, now removed.

| Check | Method | Result |
| --- | --- | --- |
| Early notice, on the parent | `repro/notice-at-read-failure.patch`, the 7 tests | 7 pass: the gap was real |
| Early notice, at the fix commit | Same | Caught. Only `says nothing until a setting is changed` is red |
| Early notice, at HEAD | Same | Caught. The same test is red, and 5 others with it (finding 1) |
| Early notice, at HEAD, with the notice id in the patch corrected | Same | Caught. Only `says nothing until a setting is changed` is red |
| A write with no user id, on the parent | A call to `sendUserPref` added before both early returns, the 7 tests | 7 pass: the gap was real |
| A write with no user id, at HEAD | Same | Caught. 5 red: the theme, layout, density and reading mode cases, and `does not say so for a change made before a read that succeeds` |
| The whole test file, no mutation | `pnpm exec vitest run src/app/_frontend/readerPage.test.tsx` | 85 of 85 pass on the parent and at HEAD |
| Typecheck | `pnpm typecheck` | Pass |
| Lint | `pnpm exec eslint` on `reader.tsx` and `readerPage.test.tsx` | Pass |
| Repros for review 1's findings 2 to 4 | `pnpm exec vitest run --config docs/reviews/riverbed-7/repro/unsaved-settings.vitest.config.ts` | 6 of 6 red, as expected: the closure table leaves them unfixed |
| Full unit suite and browser gates | None | Not run. CI runs the unit suite on the PR. The browser gates need a dev server |

**Overall:** Finding 1 is closed. Both mistakes that the tests used to miss now turn them red, and the fix broke nothing. It changes two test lines and no production code.

## Prior-review closure

- **Finding 1 (MEDIUM): closed.** Both halves are proved by execution on the parent and at HEAD.
- **Findings 2, 3 and 4 (LOW): not fixed**, as the closure table says. They are follow-ups and were not re-checked beyond the repro run above.
- **Needs Further Investigation A, the wording: settled, by the record in review 1.** That doc says Nick chose the text on 2027-01-01. The code and the test hold exactly that text, and it has no em-dash. This re-check did not see the thread where Nick chose it.

## Confirmed Issues

### 1. The saved patch for the early notice uses the old notice id — LOW [outside re-check]

- **Location:** `docs/reviews/riverbed-7/repro/notice-at-read-failure.patch:7`
- **Attribution:** introduced by `981d39f`, which renamed the id in `reader.tsx:3152` and changed the text in the patch, but not the id there.
- **Real-world trigger:** someone runs the patch again to check the tests. No reader of the app meets this.

**Evidence**

```
{ id: 'settings-not-loaded', duration: 6000 }
```

**Failure mode**: The code now uses `account-not-loaded`, so the early notice and the real one no longer replace each other. Two show, and 5 more tests go red. The command in review 1 still gives the right answer, because it runs only `says nothing until a setting is changed`.

**Recommended fix**: in the patch, change `settings-not-loaded` to `account-not-loaded`. With that edit, only the intended test is red.

**Remediation brief**

- **Design intent:** the patch is the mutation that proves one test. It should differ from the real code only in when the notice shows.
- **Full surface:** line 7 of the patch. No other file holds the old id.
- **Must preserve:** the patch still applies to `reader.tsx` with `git apply`.
- **Do not touch:** `reader.tsx` and `readerPage.test.tsx`.
- **Proof:** run these from the repo root. The second command shows 6 red now, and 1 red after the edit. Always run the last one, which takes the mutation out again.
  1. `git apply docs/reviews/riverbed-7/repro/notice-at-read-failure.patch`
  2. `pnpm exec vitest run src/app/_frontend/readerPage.test.tsx -t "a setting changed while"`
  3. `git apply -R docs/reviews/riverbed-7/repro/notice-at-read-failure.patch`

## Needs Further Investigation

None.

## Reviewed and Dismissed

- The shorter wait, 1 second in place of 10, no longer sees a notice that first shows several seconds after the read fails. The code has no such delay, and the rule is about the moment the read fails.
- The wider filter in `writes()` counts any path under `/api/users/` except `/api/users/me`. No other request in the 7 tests matches it.
- `981d39f` is not a fix commit for a finding, so it is not in the re-check's scope. It changes the message, its id and one comment in production code.

## Test quality

The fix adds no tests. It makes two existing assertions able to fail, which was the finding.

## Before opening the PR

- **CI readiness:** typecheck passes, and lint passes on the two source files. The 85 page tests pass. The full unit suite was not run here.
- **Commit hygiene:** commit this doc.

## Verdict

**Ready to open a PR.** Nothing blocks it. Review 1's findings 2, 3 and 4 stay as follow-ups, and finding 1 here is a one-word edit to a review file.
