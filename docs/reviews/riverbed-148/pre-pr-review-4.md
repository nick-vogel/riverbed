# Pre-PR review: riverbed#148 Re-check of the fixes for review 3 (adversarial)

**Branch:** `riverbed-148-list-order` vs `origin/main` (merge-base `a86cbfb3b30af4d0552ced0c765f8eaa5cce0111`, `Merge pull request #171 from nick-vogel/riverbed-7-unsaved-settings`)
**Reviewed at:** HEAD `b9cdbc7e7cae70036f6d98fca02d274286762200` (`riverbed#148 pre-PR review 3: closure table`), 0 files with uncommitted changes, 0 untracked files at the start
**Delta under review:** `--recheck` of `docs/reviews/riverbed-148/pre-pr-review-3.md`. One fix commit: `e07fd7256753a9e4b06b0354e25ef8a9399449e9` (`riverbed#148 pre-PR review 3 findings 1 and 2: a refused request puts an article back where the server has it`), 2 files, +115 / -15. The closure table names the same commit.
**Reviewed against:** findings 1 and 2 of that doc
**Date:** 2027-01-01
**Reviewer:** Claude Opus 5.6 (low effort), adversarial pass, re-check

## What was verified and how

"Parent" is `e07fd72^`, the code just before the fix. "Base" is `a86cbfb`. Both ran from a scratch folder through `READER_SOURCE`. Everything ran on the real `/reader` page in jsdom with `fetch` stubbed. No browser and no real server ran.

| Check | Method | Result |
| --- | --- | --- |
| Repros of findings 1 and 2 | `pnpm exec vitest run --config docs/reviews/riverbed-148/repro/review-3.vitest.config.ts --root .`, on the parent and on HEAD | All 5 cases fail on the parent and pass on HEAD. The cases of findings 3 and 4 fail on both, as expected: those are not fixed |
| The tests the fix added or changed | The branch's `readerKeepRead.test.tsx` on the parent | 5 cases fail there, and all pass on HEAD. The 2 cases of "goes back to the read of a save on its way" pass on both. The closure table says so: they guard against the diff that review 3 recommended |
| Repros of reviews 1 and 2 | Both files, on the parent and on HEAD | No case got worse. Finding 3 of review 2 now passes. The unfixed ones (findings 4 to 6 of review 1, findings 1 and 2 of review 2) fail on both |
| Existing tests | `pnpm exec vitest run src/app/_frontend/reader` | 513 of 513 pass, 21 files |
| Typecheck and ESLint | `pnpm exec tsc --noEmit`, and ESLint on the two changed files | No findings |
| CI of PR 172 | `gh pr list` | All 10 checks succeeded on HEAD |
| Regression: the new `goBackTo` | Mark read, save and Mark unread on one article, all on their way together. All 24 combinations of worked or refused and of the order of the answers, on the parent and on HEAD | **Regression.** 3 combinations got worse (finding 1), 3 got better, 18 are the same |
| Regression: the new `hadLeft` check | Mark unread in Recently read whose answer is lost after a list read shows the article, on the base, the parent and HEAD | **Regression.** Finding 2 |
| Trial of the recommended fixes, together | A scratch copy of `reader.tsx` | All 3 repro cases of this doc pass, the 24 combinations have none worse than the parent or HEAD, `readerKeepRead.test.tsx` passes 122 of 122, the repros of reviews 1 to 3 give the same results as HEAD, and ESLint is clean. A partial type check of the copy gave 3 diagnostics, the same number as HEAD gives in that partial setup. The other reader test files were not run on it |
| Full unit suite, browser gates | Not run here | A re-check runs the tests that touch the changed files. CI ran its own suites on HEAD |

**Overall:** Findings 1 and 2 of review 3 are closed. The fix made two rare cases worse, both LOW. Nothing here holds the PR.

## Prior-review closure

| Finding of review 3 | Verdict |
| --- | --- |
| 1. An article read by scrolling leaves the list when a second request on it is refused (MEDIUM) | Closed. Both Retry and Mark unread keep the row, dimmed |
| 2. When a swipe and its Undo are both refused, the article shows as read until the page is reloaded (MEDIUM) | Closed. The row is undimmed and All is 60, whether the next list read fails, works, or is followed by a refresh |
| 3 and 4 (LOW) | Not fixed, left for a follow-up. Both repros still fail, as on the parent |

## Confirmed Issues

### 1. The unread count is one too high when a save works between a refused Mark read and a refused Mark unread — LOW

- **Location:** `src/app/_frontend/reader.tsx:3552-3554` (the count in the `rollback` of `mark`), with the save's answer at `:3960`
- **Attribution:** introduced by `e07fd72`, a regression. Both repro cases pass on the base and on the parent, and fail on HEAD. `git log -S'goBackTo' a86cbfb..HEAD -- src` names only that commit.
- **Real-world trigger:** The reader opens an article, presses Mark read, saves it, and presses Mark unread, all before the first request has its answer. Both marks are refused and the save works. LOW: it takes three overlapping requests on one article with exactly that mix of answers, and the count is right again after the next read of All.

**Evidence**

```ts
const goBackTo = lateMarksRef.current.get(itemId)?.goBackTo ?? null
const countBack = markCountDelta(optimisticReadAt !== null, goBackTo ? 'read' : 'undo')
```

**Failure mode** — `goBackTo` is taken when the first mark is sent, so it is "unread". Only a mark that works moves it on, and a save that works does not. Mark unread adds one to the count. When it is refused, the rollback sees "unread" and leaves the count. The save's answer then sets the article to read without touching the count. The server has the article read. Expected count of All: 59. Actual: 60. It happens whether the save is answered before or after the last refusal.

**Recommended fix** — Let a save that worked move `goBackTo` on while a mark is pending. When no mark is pending and the article shows as unread, count it there.

```diff
     const json = body as SaveResponse
-    setStateById((prev) => ({ ...prev, [itemId]: { readAt: json.state?.readAt ?? null } }))
+    const savedReadAt = json.state?.readAt ?? null
+    if (mutatorRef.current!.pending(markKey(itemId)) > 0) {
+      const late = lateMarksRef.current.get(itemId)
+      if (late) late.goBackTo = savedReadAt
+    } else if (savedFeedId && savedReadAt && !stateByIdRef.current[itemId]?.readAt) {
+      adjustUnreadCount(savedFeedId, -1)
+    }
+    setStateById((prev) => ({ ...prev, [itemId]: { readAt: savedReadAt } }))
```

**Remediation brief**
- **Design intent:** A refused mark goes back to what the server accepted last. Marks and saves on one article have separate queues, so a save can be accepted while marks wait. The save's answer sets the read state on screen, and the count must follow that state.
- **Full surface:** `src/app/_frontend/reader.tsx:3960` is the only line that changes. It works with the `snapshot` of `mark` at `:3446`, its `rollback` at `:3550`, and the line after `followMark` that moves `goBackTo` on at `:3615`.
- **Must preserve:** When only Mark unread is refused and the save is still on its way, the count stays 59, and returns to 60 if the save is then refused ("goes back to the read of a save on its way" in `src/app/_frontend/readerKeepRead.test.tsx`). When all three requests are refused, the article is unread and the count is 60: the parent got that wrong and HEAD gets it right.
- **Behaviour changed on purpose:** When Mark unread works first and the save's answer comes after it, the article shows as read and the count is now 59. Today it shows as read with a count of 60, on the base too.
- **If the fix itself fails:** the count is off by one until the next read of All, as today.
- **Do not touch:** the `rollback` in `runSave`. It is right in all 12 combinations with a refused save.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-148/repro/review-4.vitest.config.ts --root . -t "1: Mark read refused"`. Both cases are red now and must be green after.

### 2. Mark unread in Recently read can hide an article that the server has as unread — LOW

- **Location:** `src/app/_frontend/reader.tsx:3380`, acted on in `takeOffAgain` at `:3348`
- **Attribution:** introduced by `e07fd72`, a regression. The repro passes on the base and on the parent, and fails on HEAD.
- **Real-world trigger:** The reader read an article earlier in the session, opens Recently read and presses Mark unread. The server takes it, but the answer is lost or takes longer than 30 seconds. In that gap a list read shows the article as unread. Then the request counts as refused. LOW: it takes a lost answer and a list read inside that gap, and the next list read that works brings the article back.

**Evidence**

```ts
late.hadLeft ||= swiped !== undefined || !itemsRef.current.some((i) => i.id === itemId)
...
if (!outcome.ok && late.read && late.hadLeft) takeOffAgain(itemId)
```

**Failure mode** — The article is not on the list when Mark unread is pressed, so `hadLeft` is true. On the parent, `hadLeft` needed `late.removed`, which is false for an article that left before the newest list read. The list read then brings the article back. When the answer is lost, `takeOffAgain` removes it. Expected list: `a0, a1`. Actual: `a0, a2`.

**Recommended fix** — Ask for both: the mark took the article off since the newest list read, and it is still off.

```diff
-    late.hadLeft ||= swiped !== undefined || !itemsRef.current.some((i) => i.id === itemId)
+    late.hadLeft ||= swiped !== undefined || (late.removed && !itemsRef.current.some((i) => i.id === itemId))
```

**Remediation brief**
- **Design intent:** `takeOffAgain` is for an article that a list answer brought back although the reader had read it. That can only be an answer to a read sent before the mark that removed it. `loadUnread` drops the settled entries of `lateMarksRef` when it sends a new read, so `late.removed` is true only for an article that left after the newest read was sent.
- **Full surface:** `src/app/_frontend/reader.tsx:3380`, its one reader at `:3396` and the reset after it. The callers of `followMark` are `mark` and `runSave`.
- **Must preserve:** finding 1 of review 3: a row that is on the list never sets `hadLeft` by itself. A refused Undo of a swipe still takes the article off, through `swiped`. The suites are the `riverbed#148` blocks of `src/app/_frontend/readerKeepRead.test.tsx`, and `review-3.repro.test.tsx`.
- **If the fix itself fails:** a read article stays on the list, dimmed, until the next refresh, as on the base.
- **Do not touch:** `swiped`. Finding 1 of `pre-pr-review-2.md` is about that half, and is left for a follow-up.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-148/repro/review-4.vitest.config.ts --root . -t "2: Mark unread in Recently read"`.

## Reviewed and Dismissed

- held: of the 24 combinations of a mark, a save and a second mark, 21 are the same as the parent or better. All three refused now ends unread with 60, and the parent said read with 59.
- held: Mark unread in Recently read, with its answer lost, on an article the page never saw being read in this session. The article stays on the list.
- cleared: `reader.tsx:3447`, the `!` on the map entry. `followMark` sets the entry before it calls `send`, and `snapshot` runs inside `send`.
- cleared: `reader.tsx:3615`, a repeat of a mark gets a new time stamp. The next mark on an idle article takes its own snapshot, so that stamp is only used as "read".

## Verdict

**Ready to merge, with follow-ups.** Both fixed findings are closed. Two regressions: 0 critical, 0 high, 0 medium, 2 low.

- Merge blockers: none.
- Follow-ups: findings 1 and 2 of this doc. Both were introduced by `e07fd72`.
