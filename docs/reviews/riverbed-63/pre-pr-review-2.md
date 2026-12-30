# Pre-PR review: riverbed#63 re-check of the fix for a feed type with a character code

**Branch:** `riverbed-63-page-feed-links` vs `origin/main` (merge-base `4f27e79476f904ff9b904bbbc76835bccbf1304b`, `Merge pull request #62 from nick-vogel/riverbed-61-small-ui-bugs-3`)
**Reviewed at:** HEAD `4d08624309e6121ac688bbec607f11fabf0050ed` (`riverbed#63 pre-PR review 1 finding 1: Record the fix in the review`), no uncommitted changes and no untracked files at the start
**Delta under review:** the fixes for `docs/reviews/riverbed-63/pre-pr-review-1.md`: `eb14fa8` (`Find a feed link whose type holds a character code`, 2 files, +2 / −1) and `4d08624` (`Record the fix in the review`, the doc only). The closure table names `eb14fa8`, the only one of the two that changes code
**Reviewed against:** finding 1 of review 1, `nick-vogel/riverbed#63` and `CLAUDE.md`
**Date:** 2026-12-29
**Reviewer:** Claude Opus 5.6, re-check

## What was verified and how

"Before" is `src/lib/feedFetcher.ts` at `b3241e0`, the parent of the fix. "After" is HEAD. "Real pages" are 32 pages fetched once on 2026-12-29 that answered 200, among them gohugo.io/news, kubernetes.io, WordPress, Ghost, GitHub releases and Wikipedia. "Live" is this lane's own server, database and mail, signed in with a code.

| Check | Method | Result |
| --- | --- | --- |
| Finding 1 is closed: its repro | `pnpm exec vitest run --config docs/reviews/riverbed-63/repro/vitest.config.ts --root .` | The finding 1 test passes. The 5 tests for findings 2 and 3 fail, as expected: those findings are open |
| Finding 1 is closed: the new test can go red | HEAD's test file against the code before | Only `a number code in the type` fails, with "no feed link found". The other 110 pass |
| Finding 1 is closed: live, its own trigger | Add `https://gohugo.io/news/` through the app as a new user | "Feed added." |
| The address is still decoded once | Live, a local page with `rss&#43;xml` and the address `/feed?a=1&amp;b=x&amp;amp;y` | "Feed added." The server was asked for `/feed?a=1&b=x&amp;y`, which is one decode |
| The address guard has a test | HEAD with the decoded tag also passed to `hrefOf` | `a code written twice, decoded once` fails |
| Pages that worked still work | Before and after on the 32 real pages | The same result on 31: the same address on 29, no address on 2. The other is gohugo.io/news, which now gives its feed |
| Time, real pages | Before and after on the 32 real pages, median of 21 runs each | The largest difference is under 0.1 ms |
| Time, built pages | 14 shapes at the 2 MB page limit: many alternate links, and one very long one, with and without codes. The 6 with many links again at half size, and one long tag at an eighth, a quarter and half | The added time grows roughly in line with the length of the page. See Dismissed |
| `gate-feeds-add` | Live, against the same server | All 44 assertions pass |
| Unit suite, typecheck, lint | `pnpm exec vitest run`, `pnpm exec tsc --noEmit`, `pnpm exec eslint .` | 151 files and 2,095 tests pass. Both others are clean |
| Other gates | Not run | `fetchAndDiscover` has one caller, the add in `src/lib/feedActions.ts`, and `gate-feeds-add` covers it |

**Overall:** Finding 1 is closed, and the fix broke nothing that was checked. No new finding.

## Prior-review closure

| Finding of review 1 | State |
| --- | --- |
| 1 (MEDIUM) | Closed by `eb14fa8` |
| 2, 3 and 4 (LOW) | Open, not part of this fix |

## Confirmed Issues

None.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- A tag that passed the type check before and fails it now: not possible. Decoding only replaces text from `&` to `;`, and `application/rss+xml` and `application/atom+xml` hold neither.
- The whole tag is decoded, not only its type, so a code in a title could complete the type text there. The check already read the whole tag before the fix, and none of the 32 real pages changed because of it.
- Decoding every alternate link makes the page slower to read: no measurable difference on the real pages. Only a built page near the size limit, filled with codes, shows one, and it grows roughly in line with the page's length. Before the fix, the same codes in the address of a feed link took about as long to decode.

## Minor / nits

None.

## Test quality

Tests added: 1. Green against the code before the fix: 0. Tautology shapes found: 0. Removal tests: 0.

## Before opening the PR

- **CI readiness:** unit suite, typecheck and lint are clean here. PR #64 is open at `81d3fb2`, so its checks have not run on the fix yet.
- **Commit hygiene:** nothing to drop. This doc is new and uncommitted.
- **Likely reviewer asks:** none beyond the open LOW findings of review 1.

## Verdict

Ready. The one finding that blocked review 1 is closed. Push the fix so that the PR's checks run on it.
