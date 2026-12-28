# Pre-PR review: riverbed#28 Remove unit tests that repeat each other or can't fail (re-check of review 1)

**Branch:** `riverbed-28-unit-test-cleanup` vs `origin/main` (merge-base `2679983b3bb3dacdb4dd9fbbeb12afe4a2d4dae3`)
**Reviewed at:** HEAD `b1f336289758d058cb4374a3c183e12d05f06869` (`riverbed#28 pre-PR review 1 closure`) + 0 files with uncommitted changes, 0 untracked files. The branch total is 72 files, +1232 / −1457
**Re-check of:** `docs/reviews/riverbed-28/pre-pr-review-1.md` (added at `cf63c22`, `riverbed#28 pre-PR review 1`)
**Scope (fix commits):** 6 commits, 11 files outside `docs/`, +90 / −17. They match the closure table and its "Finding 4, second part" note.
- `2f507e7` finding 1: nothing checked that one write on two items stays independent
- `9c5184d` finding 2: the shared query reader skipped any clause beside `and` or `or`
- `bd223da` finding 3: the "returns without waiting" test passed when the trigger did wait
- `aba47d1` finding 5: the lane scan missed scripts that reach the server by another name
- `2402a94` finding 4: the shared fakes named gates for rules those gates do not check
- `0980f3b` finding 4: the manual steps clear the fetch claim and name a feed a refresh can reach

**Reviewed against:** findings 1 to 5 of review 1, with their briefs, Approach decisions and closure table. Findings 6 to 11 were not in the fix pass, so they are not re-checked.
**Date:** 2026-12-28
**Reviewer:** Claude (Opus 5.6), one reader, no subagents

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Finding 1 repro | `run-mutant.sh coalesce-across-keys.patch src/app/_frontend/reader/optimisticMutation.test.ts` | Exit 1, test 7 red. With the tests from `cf63c22`: 43 of 43 pass, so the break was missed before |
| Finding 2 repro | `run-mutant.sh unmodelled-clause-beside-and.patch src/test/evaluateWhere.ts src/lib/outboxAuth.test.ts` | Exit 1, 4 of 5 red with "unmodelled query operator: near". With the evaluator from `cf63c22`: 5 of 5 pass |
| Finding 2 new tests | HEAD's `evaluateWhere.test.ts` against the evaluator from `cf63c22` | 5 of 6 red. The one that passes pins the empty-group behaviour, which did not change |
| Finding 3 repro | `run-mutant.sh await-the-run.patch src/lib/jobTasksTrigger.test.ts` | Exit 1, "returns without waiting for the run" times out. With the test from `cf63c22`: 5 of 5 pass |
| Finding 5 repro | `run-mutant.sh undeclared-server.patch scripts/lib/lane.test.mjs` | Exit 1, names `gate-lane-mismatch.mjs`. With the scan from `cf63c22`: 64 of 64 pass |
| Finding 5, scripts selected before and after | Ran the old and the new regex over every `scripts/*.mjs` | 115 before, 117 after. Added: `gate-demo-suite.mjs` and `gate-lane-mismatch.mjs`. Dropped: none. Undeclared: none |
| Finding 4, claims about gates | Read the assertions of the named gates, and searched every `scripts/gate-*.mjs` for 429, folder kicks, claim clearing and poll cycles | The claims hold |
| Finding 4, manual steps | Read each step against `pollFeeds.ts`, `feedClaim.ts`, `scopeRefresh.ts`, `redditSchedule.ts` and the refresh route | The three steps listed as regressions in review 1 are now right. One other step has a small gap (item 1 below) |
| Finding 4, no code touched | Filtered both commits' `src` diffs to lines that are not comments | None |
| Typecheck, lint | `tsc --noEmit`, `pnpm lint` | Pass |
| Unit suite | `pnpm test` | Pass: 122 files, 1,703 tests |
| Browser and database gates, and the manual steps | Not run | They need Docker, a seeded Mongo and a dev server. Finding 4 is therefore checked by reading only |

**Overall:** All five MEDIUM findings are closed, and no fix broke anything that worked. Four are proved by running them. Finding 4 is comment text, so it is checked by reading. One LOW wording gap turned up beside it.

## Approach decisions
Carried forward from review 1 unchanged. The fixes follow them.

## Prior-review closure
- **Finding 1 (MEDIUM): closed** by `2f507e7`. The restored test runs one intent on two real `markKey` keys, which is the stated trigger.
- **Finding 2 (MEDIUM): closed** by `9c5184d`. A field beside `and` or `or` is now read, and an unknown operator there throws. The four behaviours in Must preserve are unchanged: the operator code was not edited, and the empty groups are now pinned by a test.
- **Finding 3 (MEDIUM): closed** by `bd223da`. The run in the test never settles. The failing job keeps its own test with the same body, and `beforeEach` replaces the stub, so it does not leak.
- **Finding 4 (MEDIUM): closed** by `2402a94` and `0980f3b`. The details:
  - `gate-kick-refresh.mjs` kicks by feed only, and no gate checks which feeds a folder kick fetched. The step for the `user` clause fails if that clause goes, because an all-feeds refresh would then move the other user's feed.
  - `gate-poll.mjs` has no 429, no Reddit feed and no subscribed feed that is due later. `gate-feed-health.mjs` also runs a cycle beside feeds that are not due, but those point at `.invalid` hosts and it does not check that they were skipped.
  - The "not due yet" step now clears the feed's claim row first, so a cycle with no due filter would fetch the feed and move `lastPolledAt`.
  - The 429 step now names a feed that is not on Reddit and starts the count at 3, so a reset and an increment both show.
  - The Reddit step now asks for a 200, where `redditNextDueAt` returns exactly `nextSlotOccurrence`.
- **Finding 5 (MEDIUM): closed** by `aba47d1`. A script that uses `lane.base` with no `server: true` now fails the build. `laneBaseUrl(` stays out, as decided.
- **Findings 6 to 11 (LOW): untouched**, by the scope of the fix pass.

**Regressions:** none found. The "Known regressions, deferred" that review 1 records against `2402a94` are fixed by `0980f3b`.

## Confirmed Issues

### 1. The manual step for a denied claim does not say to avoid a Reddit feed — LOW [outside re-check]
- **Location:** `src/lib/pollFeedsThrottle.test.ts:28-29`
- **Attribution:** introduced by `2402a94`. It is not a regression: the note it replaced named a gate that does not check this rule at all.
- **Real-world trigger:** someone follows the step on a due subreddit. Refresh skips Reddit feeds before it takes a claim (`src/app/app-feeds.$id.refresh.ts:47`, `src/lib/scopeRefresh.ts`), so the cycle fetches the feed and `nextDueAt` moves. The step then reports a fault that is not there. It cannot hide a real one, so it is LOW.

**Evidence**
```ts
// so no gate covers a denied claim inside one: by hand, refresh a due feed, run a
// cycle within the minute, and see `nextDueAt` and `consecutiveFailures` stay put.
```
**Failure mode:** read from the source, not performed.

**Recommended fix**
```diff
-// so no gate covers a denied claim inside one: by hand, refresh a due feed, run a
-// cycle within the minute, and see `nextDueAt` and `consecutiveFailures` stay put.
+// so no gate covers a denied claim inside one: by hand, refresh a due feed that is
+// not on Reddit (a refresh skips Reddit), run a cycle within the minute, and see
+// `nextDueAt` and `consecutiveFailures` stay put.
```
**Remediation brief**
- **Design intent:** a manual refresh takes the feed's 60-second claim. A poll cycle inside that minute is denied, and must leave the feed's schedule and failure count alone.
- **Full surface:** `src/lib/pollFeedsThrottle.test.ts:28-29`. `src/lib/pollFeedsRateLimit.test.ts:34-38` already has the same words.
- **Must preserve:** the sentences about `gate-kick-refresh.mjs` and `gate-poll.mjs`. Both are right.
- **Do not touch:** the test code in this file.
- **Proof:** `grep -n "not on Reddit" src/lib/pollFeedsThrottle.test.ts` prints one line after the fix and none now.

## Needs Further Investigation
None from this re-check. Item A of review 1 (the reading gate on a short article) is still open.

## Reviewed and Dismissed
- The two gates added to the lane scan could have been false matches. Both use the lane's server and both declare it.
- `evaluateWhere` now checks `and` and `or` for being present, not for being arrays. Payload's `Where` type allows only arrays there, and both callers pass arrays or plain fields.

## Minor / nits
None.

## Test quality
The fixes add 8 tests: one in `optimisticMutation.test.ts`, six in the new `evaluateWhere.test.ts`, and one from splitting the `jobTasksTrigger.test.ts` case. Seven of them go red on the code or the break they name. The empty-group test is green on both sides by design, because it pins behaviour the fix had to keep.

## Before merging
- **CI readiness:** typecheck, lint and the unit suite pass locally. PR #29 is still at `e89127b`, so its green checks do not cover these fixes. Push, then wait for CI.
- **Commit hygiene:** commit this doc.
- **PR text:** still uncorrected on the points review 1 raised: that the lane scan looks at "every script that uses the lane's address" (`laneBaseUrl(` is left out on purpose), and that no code change could turn two of the three deleted tests red. The test count is now 1,703 in 122 files.
- **Still open from review 1:** findings 6 to 11, item A, and the three entries under "Open, not introduced by this round". None were re-checked.

## Verdict
**Ready to merge with follow-ups**, once the fixes are pushed and CI is green on the new head. No MEDIUM or higher finding remains. Item 1 here and findings 6 to 11 of review 1 are LOW and can follow.
