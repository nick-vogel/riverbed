# Pre-PR review: riverbed#148 Re-check of the fixes for review 1

**Branch:** `riverbed-148-list-order` vs `origin/main` (merge-base `a86cbfb3b30af4d0552ced0c765f8eaa5cce0111`, `Merge pull request #171 from nick-vogel/riverbed-7-unsaved-settings`)
**Reviewed at:** HEAD `3fc719f63dafb3c6e163fca2951269e6d64ae2d5` (`riverbed#148 pre-PR review 1: closure table`), clean working tree (0 uncommitted files, 0 untracked files)
**Delta under review:** `--recheck` of `docs/reviews/riverbed-148/pre-pr-review-1.md`. One fix commit: `11f7ce70a5a3247df48114a917dfc7ec9387c379` (`riverbed#148 pre-PR review 1 findings 1 and 2: the Undo of a swipe names its article, for the list and the counts`), 2 files, +124 / -8. The closure table names the same commit.
**Reviewed against:** findings 1 and 2 of that doc, and issue `nick-vogel/riverbed#148`
**Date:** 2027-01-01
**Reviewer:** 1 reader, no agents (a re-check) + verify pass

## What was verified and how

"Parent" is `11f7ce7^`, the code just before the fix, in a scratch folder.

| Check | Method | Result |
| --- | --- | --- |
| Repro of findings 1 and 2 | `pnpm exec vitest run --config docs/reviews/riverbed-148/repro/review-1.vitest.config.ts --root .` | All cases of findings 1, 2 and 3 pass. The cases of findings 4, 5 and 6 fail, as expected: those are not fixed |
| The fix's 5 new tests | The branch's `readerKeepRead.test.tsx` on the parent | 4 fail there, and all 5 pass on HEAD. The fifth is the guard, which has to pass on both |
| The guard can fail | `late.read &&` removed from the check in a scratch copy | The guard goes red |
| Existing tests | `pnpm exec vitest run src/app/_frontend` | Pass: 37 files, 676 tests |
| Typecheck, and ESLint on the two changed files | `pnpm typecheck`, `pnpm exec eslint` | Pass |
| Regressions | 16 event sequences around the Undo of a swipe, run on the parent and on HEAD, comparing list, selection and counts. Then the cases in `repro/review-2.repro.test.tsx` on the base, the parent, HEAD and a trial of the fixes below | Two regressions, findings 1 and 2. The other differences are improvements. One sequence (S10, a second swipe of an article whose first swipe was undone) stopped on both sides because the test could not find the second message, so its Undo was not compared |
| Trial of the recommended fixes for findings 1 and 2, together | Scratch copy: both repro cases, the 676 tests under `src/app/_frontend`, typecheck | Pass |
| Full unit suite, browser gates | Not run | A re-check runs the tests that touch the changed files. The gates need a dev server and Mongo |

**Overall:** Findings 1 and 2 of review 1 are closed. The fix made two rare cases worse, both LOW, and each has a one-place fix. Nothing here holds the PR.

## Prior-review closure

| Finding of review 1 | Verdict |
| --- | --- |
| 1. A refused Undo leaves the article in the list when pressed early or twice (MEDIUM) | Closed. Both orders pass, and an article whose swipe was refused too still stays |
| 2. An undone swipe is not counted again in a feed (MEDIUM) | Closed. Both orders pass. The count is now also right when another feed was opened before the Undo |
| 3 to 7 (LOW) | Not fixed, left for a follow-up. Not re-checked |

## Approach decisions

- Carried forward from review 1: the decision to take an article off belongs to `followMark`, and the Undo button says which article it swiped.
- Added here: naming the swiped article does not by itself prove that its row is gone. `followMark` also looks at the list when the Undo is pressed.
- Added here: `adjustUnreadCount` does nothing at all for a feed the sidebar does not have, as its comment already says.

## Confirmed Issues

### 1. A refused Undo takes away an article that the list had already brought back as unread — LOW

- **Location:** `src/app/_frontend/reader.tsx:3374`
- **Attribution:** Introduced by `11f7ce7`, a regression. The repro case passes on `a86cbfb` and on the parent, and fails on HEAD.
- **Real-world trigger:** Swipe an article away. Before its message goes (4 seconds), another tab or device marks it unread and a refresh here brings it back. Then press Undo, and both the Undo and the list read after it fail. LOW: it takes a second device within seconds and two failed requests, and the next list read that works brings the article back.

**Evidence**

```ts
    late.hadLeft ||= late.removed || swiped !== undefined
```

**Failure mode** `swiped` is set for every Undo of a swipe, also when the row is in the list again. `late.server` comes from this page's own memory, which still says "read". So `takeOffAgain` removes an article that the server has as unread. The list starts `a0, a2` where `a0, a1` is right. Before the fix the row stayed.

**Recommended fix**

```diff
+    const listed = itemsRef.current.some((i) => i.id === itemId) && !exitingRef.current.has(itemId)
-    late.hadLeft ||= late.removed || swiped !== undefined
+    late.hadLeft ||= late.removed || (swiped !== undefined && !listed)
```

**Remediation brief**

- **Design intent:** When the last mark on an article ends, a row that had left the list, or was leaving it by a swipe, goes again if the server still has the article as read. A row that a list answer brought back before the Undo was pressed is there because the server had it unread. A row that is still sliding out is in `itemsRef` but has an entry in `exitingRef`, and counts as leaving.
- **Full surface:** `reader.tsx:3374`, and the comment on `hadLeft` at `:1052-1053`, which stays true.
- **Must preserve:** the five tests under `with an Undo button that knows which article it swiped` and the four tests under `with a swipe whose Undo is refused after the list brought its article back`, in `readerKeepRead.test.tsx`. `hadLeft` stays set once one call of the chain has set it: the second press of Undo relies on that.
- **Do not touch:** `late.row ??= swiped` at `:3373`. The counts need it, whether or not the row is listed.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-148/repro/review-2.vitest.config.ts --root . -t "Finding 1:"`

### 2. Undo after unsubscribing from the article's feed makes the total one too high — LOW

- **Location:** `src/app/_frontend/reader.tsx:3373`, which reaches `adjustUnreadCount` at `src/app/_frontend/reader.tsx:1498`
- **Attribution:** Introduced by `11f7ce7`, a regression. The repro case passes on `a86cbfb` and on the parent, and fails on HEAD. The unconditional total in `adjustUnreadCount` is older; the fix made it reachable here.
- **Real-world trigger:** Swipe an article away, unsubscribe from its feed, open another feed, and press Undo while the message is still there (4 seconds). LOW: few people do all that in the time, and the next read of All corrects the number.

**Evidence**

```ts
    setTotalUnread((t) => Math.max(0, t + delta))
```

**Failure mode** The Undo now always knows the article's feed. `adjustUnreadCount` finds no such feed in the sidebar and moves no feed's count, but still adds one to the total. All shows 31 where 30 is right.

**Recommended fix**

```diff
   const adjustUnreadCount = (feedId: string, delta: number) => {
+    if (!foldersRef.current.some((f) => f.feeds.some((x) => x.feedId === feedId))) return
```

**Remediation brief**

- **Design intent:** The total is the sum of the feeds in the sidebar. The comment above `adjustUnreadCount` already says "A no-op if the feed isn't in view".
- **Full surface:** `adjustUnreadCount` only. Its five callers (`reader.tsx:1863`, `:3456`, `:3543`, `:3828`, `:3865`) all want this. With this guard, the `subscribed` check in the recommended fix for Finding 5 of review 1 is no longer needed.
- **Must preserve:** a mark on a listed feed moves its feed, its folder and the total together. The suites under `src/app/_frontend` hold this.
- **Do not touch:** the `Math.max(0, ...)` floors.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-148/repro/review-2.vitest.config.ts --root . -t "Finding 2:"`

### 3. An Undo and a new mark on the same article, both refused, leave the count one too high — LOW [outside re-check]

- **Location:** `src/app/_frontend/reader.tsx:3543`, with the rule at `src/app/_frontend/reader/optimisticMutation.ts:340`
- **Attribution:** Pre-existing, untouched. The repro case fails on `a86cbfb`, on the parent and on HEAD with the same number.
- **Real-world trigger:** Swipe an article away on a slow connection, press Undo, and mark the article read again (or scroll past it) before the Undo has its answer. Both requests then fail. LOW: it needs two failures in a row, and the next read of All corrects it.

**Evidence** `if (markedFeedId && countDelta !== 0) adjustUnreadCount(markedFeedId, -countDelta)`

**Failure mode** The Undo adds one and the new mark takes one off. The Undo's rollback is skipped, because a later mark has overtaken it. The rollback of the new mark then adds one. All shows 60 where 59 is right. A comment in `doSave` describes the same fault for saves, which avoid it by allowing one save at a time.

**Recommended fix** Not tried. When the last mark of a chain ends, set the count from `late.server`, compared with what the server had when the chain began, in place of each call taking back its own change. That is a change to how counts roll back, so it belongs in a ticket of its own.

**Remediation brief**

- **Design intent:** Each mark moves the count when it is made. Once a chain has ended, the count must match the last answer the server accepted.
- **Full surface:** `followMark` (`reader.tsx:3357`) and the `apply` and `rollback` of `mark` (`:3437-3598`).
- **Must preserve:** the rule in `optimisticMutation.ts:334-342` that a later write is not undone by an earlier one's failure.
- **Do not touch:** the one-save-at-a-time guard in `doSave` and `runSave`.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-148/repro/review-2.vitest.config.ts --root . -t "Finding 3:"`

## Needs Further Investigation

None.

## Reviewed and Dismissed

- **A swiped article that was scrolled past during its Undo now leaves the list when both requests are refused:** right. The server has it as read, and before the fix it stayed there as if unread. When only the Undo is refused it stays, dimmed, as review 1 asked.
- **The count moves twice in All, now that the Undo knows the feed:** it does not. It was right in every sequence with a list read before, during and after the Undo.
- **`row` of another feed ends up in the list on screen:** it does not. `settleAnswer` uses it for counts only, and its own feed's count is the one that moves.

## Minor / nits

- `reader.tsx:3391`, `late.hadLeft = false`: no test fails without it. The list read after every Undo deletes the record anyway, so it is a safeguard.

## Test quality

The fix added 5 tests. 4 fail on the parent, and the fifth fails when the check it guards is removed. None asserts only an absence, mocks the code under test or computes its own expectation.

## Before opening the PR

- **CI readiness:** typecheck, ESLint on the changed files and the 676 frontend tests pass. CI runs the full suite.
- **Commit hygiene:** this doc, `repro/review-2.repro.test.tsx` and `repro/review-2.vitest.config.ts` are untracked and ride this PR.
- **Likely reviewer asks:** a run of `node scripts/gate-first-hundred.mjs`, as review 1 said.

## Verdict

**Ready with follow-ups.** Both MEDIUM findings of review 1 are closed, and nothing at MEDIUM or higher is open. Findings 1 and 2 here are LOW and can follow, together with findings 3 to 7 of review 1. Finding 3 here is older than this branch.
