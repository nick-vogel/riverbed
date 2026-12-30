# Pre-PR review: riverbed#73 measure gate-probe's margin in database reads (re-check of review 1)

**Branch:** `riverbed-73-probe-speed-check` vs `origin/main` (merge-base `17617388fc18510ef3ec60365527c705f5dc8b96`, `Merge pull request #72 from nick-vogel/riverbed-68-dot-gate-clock`)
**Reviewed at:** HEAD `d46c234defee9949a5557782a8f6a753266902ab` (`riverbed#73 pre-PR review 1: record the fixes`), no uncommitted changes and no untracked files, 5 files total, +351 / −19
**Re-checked doc:** `docs/reviews/riverbed-73/pre-pr-review-1.md`
**Scope:** the four fix commits after `1d1c107` (`riverbed#73 pre-PR review 1`), all in `scripts/gate-probe.mjs`. They match the closure table in that doc.
- `09e0109` finding 1: queries are counted beside rows
- `8989fc8` finding 2: the plan cache for `items` is cleared before each count
- `4c94462` finding 3: the profiler goes off before its collection is dropped
- `9edbd2a` finding 5: one comment corrected

Finding 4 is a change to the text of pull request #76, which was read as it stood at the time of this check.
**Reviewed against:** issue `nick-vogel/riverbed#73`, and the findings of review 1
**Date:** 2026-12-29
**Reviewer:** Claude Opus 5.6, one reader, no agents

## What was verified and how

Live checks ran on this lane's own server and database. "Before" is the gate as it stood on the parent of the fix commit, run from a temporary folder. The load average was 20 to 33 where it was read. The probe was changed on the lane for the red cases, and the change was taken out again.

| Check | Method | Result |
| --- | --- | --- |
| App unchanged | Whole gate, before (`1d1c107`) and HEAD in turn, 3 runs each | Both passed 3 of 3. HEAD: 9 queries, 1 of them on `items` or `item-states`, 8 reads |
| Finding 1, one `items` query per feed | `query-per-feed-probe.patch`, 3 runs each | Before passed 3 of 3. HEAD failed 3 of 3 (31 and 39 queries) |
| Finding 1, one `feeds` query per feed | The same patch on `feeds`, 3 runs each | Before passed 3 of 3. HEAD failed 3 of 3 (39 queries) |
| Finding 1, 1,500 items through a `$lookup` | `lookup-probe.patch`, 3 runs each | Before passed 3 of 3. HEAD failed 3 of 3 (3,068 reads, 2 queries) |
| Finding 2 | `lane-state.mjs`: 20 rows, gate, 160 more rows, gate. Once on `09e0109`, once on HEAD | `09e0109`: 368 reads, failed. HEAD: 0 reads, passed |
| Finding 3 | `lane-state.mjs profiler-on`, then the gate. Once on `8989fc8`, once on HEAD | `8989fc8` aborted with the "retryable writes" message. HEAD passed |
| Finding 4 | Pull request text read against the tables in review 1 | The three sentences are corrected, and the per-feed and lookup probes are in the table |
| Finding 5 | A probe that loads the read states, whole gate, once before and once on HEAD | The new comment is true: HEAD fails on reads (1,008) and on queries (3). The source check passed, because the test change used double quotes |
| Regression: what the gate caught before | The same read-state probe | Still caught, now by two assertions |
| Regression: other gates that use the profiler | `gate-outbox-render` straight after this gate | Pass |
| Regression: `gate-probe-index` | Alone, after the gate from `origin/main`, after `1d1c107`, and after HEAD, each with cleared plans | Fails the same two assertions every time, so the fixes did not cause it. `MANUAL_GATES` already lists it as flaky on a small database, for this reason |
| Regression: a scheduled poll in progress | Read `liveCycleJobId` and `outstandingJob`. Not run | At most one more query on a small collection, so 10 against a limit of 30 |
| Unit tests for `scripts/` | `pnpm exec vitest run scripts/lib` | 463 of 463 passed |
| Typecheck, ESLint on the gate | Run once | Pass |
| `gate-optimistic-sources`, `gate-emdash-oracle`, `gate-module-boundary`, `gate-capture-consumers` | Run once | Pass |
| Full unit suite | Not run. The fixes touch one gate script, and the tests that cover `scripts/` did run | Not checked here |
| CI on the fixes | Not possible yet. The pushed head is `a2b114d`, before the fixes | Not checked |

**Overall:** All five findings are closed, and no fix broke something that worked. Each executable finding was seen to fail on the code before its fix and to hold on HEAD.

## Approach decisions
- Carried forward from review 1 unchanged: cost comes from Mongo's profiler, queries are counted in all collections, and rows only in `items` and `item-states`.

## Prior-review closure
Five of five findings fully fixed: 1 (MEDIUM), 2, 3, 4 and 5 (LOW). None partial, none left open. Finding 5 was a comment by nature. Finding 4 was the pull request text.

## Confirmed Issues
None.

## Needs Further Investigation
None.

## Reviewed and Dismissed
- **Clearing the plan cache breaks `gate-probe-index`.** It fails the same way alone and after the gate from `origin/main`.

## Minor / nits
None.

## Test quality
The branch adds no test file. The two new gate assertions can go red: "asks the items once" failed for the per-feed `items` probe, the lookup and the read-state probe, and "no query per feed" failed for both per-feed probes. Both passed with the app unchanged.

## Before opening the PR
The pull request (#76) is already open.
- **CI readiness:** the fix commits are not pushed. The green checks on #76 are for `a2b114d`, and its text already describes the query count. Push, then wait for CI on the new head.
- **Base:** `origin/main` has moved since the merge-base. It does not change `scripts/gate-probe.mjs` or `src/lib/newItemsProbe.ts`, and a trial merge has no conflicts.
- **Commit hygiene:** one commit per finding, nothing to drop.

## Verdict
**Ready to merge once the fixes are pushed and CI is green on that head.** No finding is open.
