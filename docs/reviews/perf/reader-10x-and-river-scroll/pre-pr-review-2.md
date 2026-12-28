# Pre-PR review: riverbed PR 27, re-check of the review 1 fixes

**Branch:** `perf/reader-10x-and-river-scroll` vs `origin/main` (merge-base `b77962f26d47a250fd144ec7c8bfff8a90800ae9`, "Merge pull request #47 from nick-vogel/riverbed-44-gate-waits")
**Reviewed at:** HEAD `f156f5b3a1b8bb4f66acf7e2675deceacb5b8d92` ("Merge remote-tracking branch 'origin/main' into perf/reader-10x-and-river-scroll"), no uncommitted changes, 0 untracked files. The whole branch is 43 files, +4720 / −370, and only the fix commits below were re-checked.
**Re-checked doc:** `docs/reviews/perf/reader-10x-and-river-scroll/pre-pr-review-1.md`, findings 1 to 4
**Scope, the fix commits:**
- `463b7e7` finding 1: a feed switch kept the old scroll position when the feed already had rows in the river
- `d468296` finding 2: opening or saving a Reddit article could wait about 62 seconds behind the poll cycle
- `6442963` finding 3: three test doubles answered without reading the query
- `2a28343` finding 4: the seed and Reddit clock rules had no test, and one test pinned the opposite of the app
- `9917219` finding 1 rework: a scope still reopened part-way down when the scope visited in between showed no list
- `738d10c` finding 2 rework: three comments still gave the politeness wait a fixed bound

**Reviewed against:** what findings 1 to 4 of review 1 say should change
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6 (`claude-opus-5-6`), one reader, no agents

The commit search for "pre-PR review 1 finding" also returns five `riverbed#44` commits (`37e3342`, `222a164`, `4c6350a`, `f4e19ba`, `417f18a`). They fix another branch's review and arrived through the merge of `main`, so they are out of scope. The other six match the closure table.

## What was verified and how

Old code and deliberate breaks were run in throwaway copies of HEAD, outside the repo.

| Check | Method | Result |
| --- | --- | --- |
| Finding 1 repro | `repro/feed-switch-offset.repro.test.tsx` at HEAD | 4 of 4 pass |
| Finding 1 tests can fail | HEAD's `readerRetirementRender.test.tsx` on the reader before `463b7e7`, and before `9917219` | 6 of 17 fail on the first. 2 fail on the second, both the "by way of" cases |
| Finding 1, effects tied to the list element | Read every use of `scrollRef` in `reader.tsx` against the new remount | The auto-mark observer is rebuilt on a scope change, the touch and scroll listeners compare the element on every commit, and the trace witness now depends on the scope |
| Finding 2 repro | `repro/reddit-interactive-wait.repro.test.ts` at HEAD | 2 of 2 pass |
| Finding 2 tests can fail | HEAD's `feedFetcherRedditBudget.test.ts` on the fetcher before `d468296` | 3 of 14 fail: 62 s instead of 5 s, 12 s instead of 2 s, 4 s instead of 2 s |
| Finding 2, same timing where it should not change | Fetcher before `d468296` against HEAD, 300 random schedules in each of 4 groups: background Reddit, the same with redirects, interactive Reddit, one ordinary host | Identical send times in all 1200 |
| Finding 2, mixed Reddit traffic | The same comparison, 300 random schedules without redirects | Requests stay at least 2 s apart and background ones at least 60 s apart. No call went out later than before, and 270 interactive calls went out earlier |
| Finding 3, tests can fail | One break at a time: mark-all's item query set to `where: {}`, the user filter dropped, the `$ne: null` clause dropped, the due-time filter widened | 6, 7, 8 and 1 tests fail |
| Finding 4, tests can fail | One break at a time: no `gcTime`, no `shouldReload`, `stampGroup` replacing the slots, `stampGroup` recording nothing | 1 test fails each time. The last is caught by an existing test, "paces the next call from the chain's LAST reddit request" |
| Finding 4, parser | Read, and `repro/route-seed.repro.test.ts` | The test router uses the app's parser and expects feed `'12'` |
| Merge of `main` after the fixes | Diff of the 12 source and test files the fixes touched, `7c1b64c` to HEAD | None changed |
| Full suite, typecheck, lint at HEAD | `npx vitest run`, `npx tsc --noEmit`, `npx eslint .` | 141 files, 1887 tests, all pass. Both others pass |
| Other repros | `import-shared-site`, and the `finding 8` case of `route-seed` | Both still fail. They belong to findings 6 and 8, which were deferred |
| CI | PR 27 checks at `f156f5b` | Every job was SKIPPED because the PR is a draft |
| Not run | Any `scripts/gate-*.mjs`, a browser, a device, a production build | A re-check runs the repros and tests. These need a server it did not start |

**Overall:** All four fixes close their findings, and no regression was found in any of the six commits. Every new regression test was seen to fail on the code it guards, except "steps past a reserved slot", which its commit says also passes on the old code. CI still has to run once the PR leaves draft.

## Prior-review closure

| Finding | Verdict | Why |
| --- | --- | --- |
| 1 (MEDIUM) | closed | All to a feed, All to a folder, a feed to All, and a return to a feed left part-way down all start at the top. So does a return through a scope with no list. Outbox and back still returns to the row |
| 2 (MEDIUM) | closed | An interactive Reddit request takes the first free 2 second gap, so it no longer waits behind a reserved poll slot. A caller that gives up releases its slot. Opening (`extraction.ts`) and saving (`boundedExtraction.ts`) both use the interactive scope |
| 3 (MEDIUM) | closed | The three doubles evaluate the query, and each break above turns the suite red |
| 4 (MEDIUM) | closed | Both route options, the app's parser and the Reddit clock rule are pinned |
| 5 to 11 (LOW) | not worked | Deferred by the remediation, so not re-checked |

## Approach decisions

Unchanged from review 1. The scroll offset is cleared by the page per scope, not by the list at mount, as the remediation recorded there.

## Confirmed Issues

None. No finding is still open among those marked fixed, and no fix broke behaviour that worked.

## Reviewed and Dismissed
- The keyed remount could leave the auto-mark observer on the detached list: its effect lists the selected feed and folder as dependencies, and it re-observes the rows already on screen.
- Clearing the offset in the page could lose the place on Outbox and back: that is not a scope change, so the effect does not run, and the existing test passes.
- Clearing could run before the old list saves: the list saves in a layout effect cleanup, which runs before the page's passive effect.
- A background Reddit request can now go out less than 60 seconds after an interactive one: only when its slot was already reserved. Review 1 requires that slot to stay where it is.
- An empty slot list gives `Math.max()` of nothing: that is `-Infinity`, so the caller goes at once, which is right for a group with no request in the last 60 seconds.

## Test quality

Covered in the table above. The fixes deleted one test, the shape-only `item-states` one, as finding 3 asked.

## Before opening the PR
- **CI readiness:** mark the PR ready and wait for a real run. Every job is skipped at this commit.
- **Commit hygiene:** the tree was clean. This re-check adds only this doc.

## Verdict

**Ready to leave draft**, on the condition that CI then passes. Findings 1 to 4 were the gate, and all 4 are closed. Findings 5 to 11 are LOW and still open, for follow-up.
