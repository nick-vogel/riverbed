# Pre-PR review: riverbed#157 one date formatter for old articles (adversarial)

**Branch:** `riverbed-157-date-formatter` vs `origin/main` (merge-base `e05ebb23eba7882ce9411c5c30f566d947754099`)
**Reviewed at:** HEAD `37546094b56642608b125a2b8006b51127b54500` (riverbed#157 pre-PR review 3: record the fix), no uncommitted changes at the start
**Re-check of:** `docs/reviews/riverbed-157/pre-pr-review-3.md`, added in `d275be1b057694e798c97da28eb3127711caa591` (riverbed#157 pre-PR review 3)
**Scope:** one fix commit, `868cf098c551ffcc837abbf72edfd2eab302d214` (riverbed#157 pre-PR review 3 finding 1: a feed item with the earliest possible date crashed its row west of UTC), 2 files, +13 / −1. The closure table names the same commit.
**Files:** `src/app/_frontend/reader/shared.ts` (+4 / −1), `src/app/_frontend/reader/shared.test.ts` (+9)
**Reviewed against:** the findings of `pre-pr-review-3.md`, by the rules of a re-check: is each fixed finding closed, and did the fix break anything that worked
**Date:** 2027-01-01
**Reviewer:** Claude Opus 5.6 (high effort), adversarial pass, re-check

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Finding 1 closed | `pnpm exec vitest run --config docs/reviews/riverbed-157/repro/vitest.config.ts`: the date goes through `fetchFeed` and the row through `renderToString` | Closed. All 5 repro tests pass |
| Finding 2 closed | The same run, year 0 case | Closed |
| The regression tests can go red | The fix's `shared.test.ts` against the `shared.ts` of `868cf09^`, in a temporary folder | Both new cases fail on the parent (`RangeError: Invalid time value`, and `Mar 1` for `Feb 29`), the other 17 pass. On HEAD 19 of 19 pass |
| Findings 1 and 2 in a browser | `relativeTime` of base, parent and HEAD in Chromium and WebKit, 4 dates in each of 3 zone and locale pairs | HEAD equals base in all 24. The parent throws in both browsers for the finding 1 date in New York |
| Regression, ordinary dates | Base, parent and HEAD in Node: 419 zones x 300 instants from 1900 to 8 days ago, in each of `en_US`, `fa_IR`, `th_TH`, `ja_JP` | 125,700 cases per locale, 0 differences between HEAD and parent, and 0 between HEAD and base |
| Regression, edge dates | The same run: 28 instants in the first 2 days of the `Date` range and around the years -1 to 100 | 11,732 cases per locale, HEAD equals base in all and never throws. The parent threw in 520 per locale |
| Regression, other input | undefined, null, empty, malformed, a future date, the latest date a `Date` can hold, in the same 4 locales | Base, parent and HEAD agree |
| One formatter for a whole list | "builds one formatter for a whole list" in `shared.test.ts` | Green |
| Tests that touch the changed files | `pnpm exec vitest run src/app/_frontend/reader` | 20 files, 455 tests, green |
| Type check, and lint of the two files | `pnpm exec tsc --noEmit`, `pnpm exec eslint` | Green |
| A real Mongo and a running app | Not run | The row component was rendered by itself |

**Overall:** The fix closes findings 1 and 2, and no regression was found. In every case run, the text on HEAD equals the text the code gave before this branch.

## Prior-review closure
- Finding 1 (MEDIUM): fixed in `868cf09`. The stated trigger, a feed date of `-271821-04-20T00:00:00Z` read west of UTC, now renders `Apr 19`.
- Finding 2 (LOW): fixed by the same commit. `0000-02-29T12:00:00Z` in UTC shows `Feb 29`, and `0001-01-01T00:00:00Z` in Thai shows `3 ม.ค.`, both as on the base.
- Finding 3 (LOW): deferred with no code change, as that doc recommended. Not re-checked, because no fix exists.

## Confirmed Issues
None.

## Reviewed and Dismissed
- held: the fix changes the text of an ordinary date. 125,700 cases in each of 4 locales, 0 differences between parent and HEAD.
- held: the fix gets an edge date wrong that the parent got right. 11,732 cases in each of 4 locales, 0 such cases.
- held: the new fallback builds a formatter for ordinary rows. The one-formatter test sees 0 builds and 0 `toLocaleDateString` calls over 500 rows.
- cleared: the new fallback throws. `src/app/_frontend/reader/shared.ts:97` is reached only with a valid date, because `relativeTime` returns early for an invalid one.

## Verdict
No proven break. Findings 1 and 2 are closed, and nothing from this re-check blocks the merge.
