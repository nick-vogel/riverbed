# Pre-PR review: riverbed#157 Keep one date formatter for old articles (re-check)

**Branch:** `riverbed-157-date-formatter` vs `origin/main` (merge-base `e05ebb23eba7882ce9411c5c30f566d947754099`, `Merge pull request #152 from nick-vogel/riverbed-151-waitlist-history`)
**Reviewed at:** HEAD `c3a5bfe3ce0da0e942bd51fff54cdaced7fc1d2c` (`riverbed#157 pre-PR review 1: record the fix`), clean working tree (0 uncommitted files, 0 untracked files before this doc), 5 files total, +227 / −3
**Delta under review:** re-check of `docs/reviews/riverbed-157/pre-pr-review-1.md`. Its fixes are one commit, `d0db1366c37d9bbc8c8eb35b0002f2288606da36` (`riverbed#157 pre-PR review 1 finding 1: an old article showed the wrong day after a move between zones that share an offset today`). The closure table names the same commit.
**Reviewed against:** `nick-vogel/riverbed#157` and finding 1 of review 1
**Date:** 2027-01-01
**Reviewer:** 1 reader, no agents (re-check)

## What was verified and how

"Parent" is `d0db136^`, the code before the fix. All runs used Node 26.3.0 on a Mac.

| Check | Method | Result |
| --- | --- | --- |
| Finding 1's repro | `pnpm exec vitest run --config docs/reviews/riverbed-157/repro/vitest.config.ts` | 3 of 3 pass at HEAD. 3 of 3 fail on the parent's `shared.ts`, in a temporary folder |
| The regression tests the fix added | `pnpm exec vitest run src/app/_frontend/reader/shared.test.ts` | 17 of 17 pass at HEAD. With the parent's `shared.ts`, the three new cases fail on the wrong day and the other 14 pass |
| The stated trigger, there and back | `relativeTime` from the base, the parent and HEAD in one process: Denver, Phoenix, Denver, and the same for New York and Panama, and Paris and Lagos | HEAD matches the base at all 9 steps. The parent is wrong at the 3 middle steps |
| Regression | The same three versions over 419 time zones and 2,014 inputs each (843,866 comparisons): a date every 13 hours from 2024-01-01 to 2026-12-19, plus empty, invalid, recent and future dates | HEAD differs from the base 0 times, so no input was right on the parent and wrong at HEAD. The parent differs 657 times while the zone steps through the list |
| One formatter for a whole list | `builds one formatter for a whole list` in `shared.test.ts` | Passes at HEAD |
| Callers | `pnpm exec vitest run src/app/_frontend` | Passes (36 files, 622 tests) |
| Typecheck and lint | `pnpm typecheck`, and ESLint on the two changed files | No errors |
| Full unit suite | Not run | The re-check runs the tests that touch the changed files. CI runs the full suite on the pull request |
| Reader, demo and site gates | Not run | They need a dev server, and this review starts no infrastructure |
| Real browser | Not run at HEAD | Review 1 reproduced the defect in Chromium. This re-check ran the fix in Node only |

**Overall:** Finding 1 is closed, and its fix broke nothing that worked. The only open item is the comment correction that review 1 rated LOW and the remediation deferred.

## Approach decisions

- Carried forward from review 1, and the fix conforms: the formatter is fixed to `timeZone: 'UTC'`, the local day is read from `Date` and passed through `Date.UTC`, and no cache key tracks the device's zone.

## Prior-review closure

| Finding | Verdict |
| --- | --- |
| 1 (MEDIUM), wrong date after a move between two zones that share an offset today | Closed by `d0db136` |
| 2 (LOW), comment hygiene | Not fixed, deferred by the remediation. Carried below |

## Confirmed Issues

### 1. Comment hygiene [outside re-check] — LOW

- `src/app/_frontend/reader/ArticleCardBody.tsx:34-35`: "It also covers `relativeTime`'s tail, which calls `toLocaleDateString` for anything a week old." → "It also covers `relativeTime`'s tail, which shows a local month and day for anything a week old."

## Needs Further Investigation

None.

## Reviewed and Dismissed

- The formatter is now built when the module loads, not on the first old article: this is one build per page load, and the text is the same.
- The fix removed the comment that explained the offset check: the check is gone too, so the comment had nothing left to describe.

## Test quality

The fix added 3 test cases. All 3 fail on the parent for the right reason (the old zone's day is shown) and pass at HEAD. Each case also asserts that the two zones share today's offset and disagree on the article's day, so it cannot pass without testing the defect. Tautology shapes: 0.

## Before opening the PR

- **CI readiness:** typecheck, lint on the changed files and the 622 frontend tests pass at HEAD. The full suite was not run here.
- **Commit hygiene:** commit this doc. Nothing to drop.

## Verdict

**Ready to open a PR.** No finding of MEDIUM or higher is open. Finding 1 above is a one-line comment correction and does not block.
