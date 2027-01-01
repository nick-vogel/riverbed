# Pre-PR review: riverbed#148 list and message after two Mark all read, a quick Refresh or a failed Undo (adversarial)

**Branch:** `riverbed-148-list-order` vs `origin/main` (merge-base `a86cbfb3b30af4d0552ced0c765f8eaa5cce0111`)
**Reviewed at:** HEAD `4e46af32e615d0472615fd1571b2f5524b0087ae` (`riverbed#148 pre-PR review 2`), 0 files with uncommitted changes, 0 untracked files at the start, 8 files total, +1930 / -26. Code: `src/app/_frontend/reader.tsx` (+91 changed lines in the stat) and `src/app/_frontend/readerKeepRead.test.tsx`. The other 6 files are review records
**Reviewed against:** issue nick-vogel/riverbed#148, `CLAUDE.md`, `.claude/rules/no-test-database.md`. The prior review docs were not read
**Date:** 2027-01-01
**Reviewer:** Claude Opus 5.6 (low effort), adversarial pass

## What was verified and how

All attacks drive the real `/reader` page in jsdom, with `fetch` stubbed, on the setup of `readerKeepRead.test.tsx`. No browser and no real server ran.

| Check | Method | Result |
| --- | --- | --- |
| Setup: CI of PR 172 | `gh pr view 172` | All 10 checks succeeded on the branch head |
| Setup: reader tests | `src/app/_frontend/reader*.test.tsx` and `src/app/_frontend/reader/*.test.tsx` at HEAD | 267 of 267 pass |
| Setup: base comparison | The repros against the base's `reader.tsx`, through `READER_SOURCE` in the repro config | Finding 1 passes at the base. Findings 2 to 4 fail there in the same way |
| Attack 1: refused save, then a refused Retry or Mark unread, on an article read by scrolling | Executed, 2 cases | **Broke.** Finding 1 |
| Attack 2: a swipe and its Undo both refused | Executed, 3 cases | **Broke.** Finding 2 |
| Attack 3: Mark unread in Recently read refused while the first list is on its way | Executed | **Broke.** Finding 3 |
| Attack 4: Mark all read while the counts after an Undo are on their way | Executed | **Broke.** Finding 4 |
| Attack 5: the first of two Mark all read fails after the second worked | Executed | Held |
| Attack 6: Undo of the second Mark all read while the first is on its way | Executed | Held |
| Attack 7: arrivals after an article was seen in its feed | Executed | Held |
| Attack 8: an Undo refused while its article is open | Executed | Held |
| Attack 9: an Undo refused while the list is scrolled down | Executed | Held |
| Attack 10: a folder read, then a refresh of one feed in it | Executed | Held |
| Attack 11: an Undo that works after another feed was opened | Executed | Held |
| Recommended fixes | Finding 1's fix alone, then all four together, on scratch copies of `reader.tsx` | Fix 1 alone: its 2 cases pass, and 267 of 267 reader tests. All four: 7 of 7 repro cases, and 267 of 267 reader tests. Fixes 2 to 4 were not run one by one. Typecheck and lint were not run on the fixes |

**Overall:** The three faults of the issue are closed in the order of events that the issue describes. The fix for the third one causes a regression: an article read by scrolling leaves the list when a second request on it is refused. A failed Undo also still leaves the wrong state when the swipe before it was refused too. Fix findings 1 and 2 before the merge.

## Confirmed Issues

### 1. An article read by scrolling leaves the list when a second request on it is refused — MEDIUM

- **Location:** `src/app/_frontend/reader.tsx:3374`, acted on at `:3390`
- **Attribution:** introduced. `git log -S'late.hadLeft ||='` finds the line first added to `reader.tsx` by `11f7ce7` (`riverbed#148 pre-PR review 1 findings 1 and 2: ...`), and `takeOffAgain` does not exist at the base. Both repro cases pass with the base's `reader.tsx`.
- **Real-world trigger:** River mode on a bad connection. The reader scrolls past an article, goes back and saves it. The save fails and the row returns, dimmed. The reader presses Retry in the message, and that fails too. The row is gone. Pressing Mark unread instead of Retry, and having that refused, does the same. It needs no list read between the scroll and the second request, which is the normal state while reading.

**Evidence**

```ts
late.hadLeft ||= late.removed || swiped !== undefined
...
if (!outcome.ok && late.read && late.hadLeft) takeOffAgain(itemId)
```

**Failure mode** — The read mark from scrolling worked, so the entry in `lateMarksRef` stays, with `server: true`. The save removes the row, and `removeItems` sets `removed = true`. The refused save puts the row back through `putRowBack`, but nothing clears `removed`. The next request copies that stale flag into `hadLeft`. When it is refused, `rollback` puts the row back and `takeOffAgain` then removes it. Expected list: `a0, a1, a2`. Actual: `a0, a2, a3`.

**Recommended fix** — Ask the list itself whether the article is off it, and not the flag.

```diff
-    late.hadLeft ||= late.removed || swiped !== undefined
+    late.hadLeft ||= swiped !== undefined || !itemsRef.current.some((i) => i.id === itemId)
```

**Remediation brief**
- **Design intent:** An article read by scrolling stays on the list, dimmed, until a refresh or a change of scope. A refused request on it must leave it there. `takeOffAgain` exists only for an article that was off the list, or sliding out of it, when its Undo was sent, and that a list answer then brought back. The comment on `hadLeft` at `reader.tsx:1052` already says this, and the fix makes the code match it.
- **Full surface:** `src/app/_frontend/reader.tsx:3374` (the only writer that sets `hadLeft` to true), `:3390` (its only reader), `:3391` (reset). The callers of `followMark` are `mark` (`:3437`) and `runSave` (`:3797`). The evaluation must stay before `send()`, because `send` removes the row.
- **Must preserve:** An Undo of a swipe that is refused still takes the article off (`swiped` covers a row that is still sliding out). A refused Mark unread from Recently read still counts as off the list, because the row is not in `itemsRef`. The suites are the `riverbed#148` blocks of `src/app/_frontend/readerKeepRead.test.tsx` and "with an article read by scrolling whose save is on its way" in the same file, which pins the earlier fix `eda6e9d` (`riverbed#125 pre-PR review 1 finding 1: A failed save loses the row of an article read by scrolling`).
- **Behaviour dropped on purpose:** `late.removed` no longer sets `hadLeft` for a row that is on the list.
- **If the fix itself fails:** the row would stay on the list, dimmed, until the next refresh. That is the base's behaviour.
- **Do not touch:** `removed` itself. `settleAnswer` in `src/app/_frontend/readerAnswer.ts` reads it for other cases.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-148/repro/review-3.vitest.config.ts --root . -t "1: an article read by scrolling"`. Both cases are red now and must be green after.

### 2. When a swipe and its Undo are both refused, the article shows as read until the page is reloaded — MEDIUM

- **Location:** `src/app/_frontend/reader.tsx:3542-3563`, the `rollback` of `mark`
- **Attribution:** pre-existing, untouched. The base's rollback has the same lines and all three repro cases fail there in the same way. It is listed as a blocker because the third point of the issue asks that the list match the server after a failed Undo, and this is that case when the swipe failed too. The branch's own test for this state (`readerKeepRead.test.tsx:1517`, "but not when the swipe itself was refused too, so the server has it unread") checks that the row is there, and not that it is undimmed or counted.
- **Real-world trigger:** the connection drops. The reader swipes an article away and presses Undo before the swipe has its answer. Both requests fail. One dropped connection causes both failures.

**Evidence**

```ts
if (markedFeedId && countDelta !== 0) adjustUnreadCount(markedFeedId, -countDelta)
...
return { ...prev, [itemId]: { readAt: priorReadAt } }
```

**Failure mode** — The mutation core skips the rollback of the swipe, because the Undo was applied after it. The rollback of the Undo then returns to `priorReadAt`, which is the stamp the refused swipe painted. The server has the article unread, but the row is dimmed and the count of All is 59 and not 60. No list read writes `stateById`, so a list read that works corrects the count and leaves the row dimmed. A refresh that works leaves it dimmed too. Only a page reload, or a later mark on that article, clears it.

**Recommended fix** — Roll back to what the server has, which `lateMarksRef` already records as `server`.

```diff
       rollback: () => {
-        if (markedFeedId && countDelta !== 0) adjustUnreadCount(markedFeedId, -countDelta)
+        const stillRead = lateMarksRef.current.get(itemId)?.server ?? Boolean(priorReadAt)
+        const back = markCountDelta(optimisticReadAt !== null, stillRead ? 'read' : 'undo')
+        if (markedFeedId && back !== 0) adjustUnreadCount(markedFeedId, back)
@@
           if (prev[itemId]?.readAt !== optimisticReadAt) return prev
-          return { ...prev, [itemId]: { readAt: priorReadAt } }
+          return { ...prev, [itemId]: { readAt: stillRead ? (priorReadAt ?? new Date().toISOString()) : null } }
@@
-        if (unbadgedJustMarked) setJustMarked((prev) => new Set(prev).add(itemId))
+        if (unbadgedJustMarked && stillRead) setJustMarked((prev) => new Set(prev).add(itemId))
```

**Remediation brief**
- **Design intent:** Marks on one article are sent one at a time, and only the last one applied may roll back. So that rollback has to undo the whole chain, and must end at what the server accepted last. `late.server` holds that: `followMark` sets it when a request works, before the next queued request can have its answer over the network.
- **Full surface:** `src/app/_frontend/reader.tsx:3542` (`rollback` of `mark`), the count line, the `readAt` write at `:3550` and the badge line at `:3563`. `markCountDelta` is in `src/app/_frontend/reader/mutationKeys.ts:144` and does not change. The symmetric rollback in `runSave` (`:3865-3879`) has its own mutation key and refuses a second save on one article, so a save cannot form this chain with itself. It is left alone.
- **Must preserve:** One refused mark still returns to the state from before it, with the count. A refused Undo after a swipe that worked still ends read, with the article off the list and the count one lower. The guard `prev[itemId]?.readAt !== optimisticReadAt` stays. A refused Mark unread of an article read by scrolling keeps its badge. The suites are `readerKeepRead.test.tsx` ("with a request that failed while the rest was on its way" and the `riverbed#148` blocks) and `src/app/_frontend/reader/optimisticMutation.test.ts`.
- **Behaviour dropped on purpose:** the rollback no longer returns to a stamp that an earlier refused mark painted. The in-row Undo badge is no longer put back on an article the server has unread.
- **If the fix itself fails:** when a request reached the server and only its answer was lost, `server` is wrong, as `priorReadAt` is today. The list read after an Undo then corrects the row's place and the count.
- **Do not touch:** the precedence rule in `src/app/_frontend/reader/optimisticMutation.ts`. Its `snapshot` baseline does not fit here: it would return to unread after a swipe that worked.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-148/repro/review-3.vitest.config.ts --root . -t "2: a swipe and its Undo"`. Three cases are red now and must be green after. Add the dimmed state and the count to the test at `readerKeepRead.test.tsx:1517`.

### 3. A refused Mark unread in Recently read brings the article back to the list, dimmed — LOW

- **Location:** `src/app/_frontend/reader.tsx:3377` and `:3343-3351`
- **Attribution:** pre-existing, untouched. The line `if (!next) late.removed = false` is at the base, and the repro fails there in the same way.
- **Real-world trigger:** the first full list is still loading. The reader marks an article read by hand, opens Recently read and presses Mark unread there. That is refused, and then the first list arrives. Four steps have to fall inside one slow first load, so it is rare.

**Evidence**

```ts
const intend = (next: boolean) => {
  late.read = next
  if (!next) late.removed = false
}
```

**Failure mode** — Mark unread clears `removed`. When it is refused, `read` returns to true and `removed` does not. `settleAnswer` only leaves out a row that is read and removed, so a list read before the mark puts the article back, dimmed. Expected list: `a0, a2`. Actual: `a0, a1`. The row stays until the next refresh.

**Recommended fix** — When the Undo fails and the article is not on the list, record again that it left.

```diff
   const takeOffAgain = (itemId: string) => {
-    if (!itemsRef.current.some((i) => i.id === itemId)) return
+    if (!itemsRef.current.some((i) => i.id === itemId)) {
+      const late = lateMarksRef.current.get(itemId)
+      if (late) late.removed = true
+      return
+    }
```

**Remediation brief**
- **Design intent:** `removed` tells `settleAnswer` that a read article is off the list and a list answer must not bring it back. After a refused Mark unread the article is as it was before: read, and off the list.
- **Full surface:** `src/app/_frontend/reader.tsx:3343` (`takeOffAgain`), its one caller at `:3390`, and the reader of the flag, `goes` in `src/app/_frontend/readerAnswer.ts`. It works with finding 1's fix in place and was only run with it.
- **Must preserve:** an article that is open keeps its row until it closes, so `removed` is not set on that branch. An article that is on the list and was read by scrolling never reaches this code after finding 1's fix.
- **If the fix itself fails:** the row returns dimmed, as today, and a refresh takes it out.
- **Do not touch:** the reset in `intend`. A Mark unread that works needs it.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-148/repro/review-3.vitest.config.ts --root . -t "3: Mark unread in Recently read"`.

### 4. The sidebar count of a feed comes back after Mark all read, when the counts of an earlier Undo arrive late — LOW

- **Location:** `src/app/_frontend/reader.tsx:1787-1794`, `loadCounts`
- **Attribution:** pre-existing, untouched. `loadCounts` came with `a87c5da` (`riverbed#53 Say when Mark all read fails and reload the list and the counts`), and the repro fails at the base in the same way.
- **Real-world trigger:** the reader marks a feed all read and presses Undo. The list returns, and the counts are still on their way. In that gap the reader marks another feed all read. The gap is one request long, so it is rare.

**Evidence**

```ts
const page = await fetchUnread({ feed: null, folder: null })
if (!page?.folders) throw new Error('the unread counts did not arrive')
const sorted = sortFolders(page.folders)
paintSidebar(claimSidebar() ? sorted : withCountsOf(foldersRef.current, sorted))
```

**Failure mode** — `loadUnread` refuses an answer that overlapped a Mark all read. `loadCounts` reads the same route and has no such check, so it paints the counts from before the mark. The feed shows 30 and not 0 until All is read again.

**Recommended fix** — Give `loadCounts` the check that `loadUnread` has.

```diff
-  const loadCounts = async () => {
+  const loadCounts = async (): Promise<void> => {
+    const markAlls = markAllRef.current
+    const markAllsSent = markAlls.sent
+    const overlapsMarkAll = markAlls.running.size > 0
     const claimSidebar = startSidebarRead()
     const page = await fetchUnread({ feed: null, folder: null })
     if (!page?.folders) throw new Error('the unread counts did not arrive')
+    if (overlapsMarkAll || markAllsSent !== markAlls.sent) {
+      await Promise.all(markAlls.running)
+      return loadCounts()
+    }
```

**Remediation brief**
- **Design intent:** An answer that overlapped a Mark all read may hold every article it took, or none of them, so it cannot be used. The reader waits for the marks and asks again.
- **Full surface:** `src/app/_frontend/reader.tsx:1787` and its one caller, `reloadListAndCounts` at `:1808`. The precedent is `loadUnread` at `:1339-1357`.
- **Must preserve:** a counts read that fails still throws, so the message "the list could not reload" still shows. `startSidebarRead` is called once per request, just before it is sent. `dismissStaleListNotices` still runs after a good answer.
- **Behaviour changed on purpose:** the "Restoring…" message now waits for the other Mark all read.
- **If the fix itself fails:** a second counts read that fails throws to the same handler as the first.
- **Do not touch:** `reloadScopedSidebar`. It keeps the counts on screen and cannot bring old ones back.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-148/repro/review-3.vitest.config.ts --root . -t "4: Mark all read in a feed"`.

## Reviewed and Dismissed

- held: the first of two Mark all read failed after the second worked, with All open. The first feed came back with 30, and the second stayed at 0.
- held: Undo of the second Mark all read while the first was on its way. The second feed came back with 30, and the first ended at 0.
- held: an article was seen in its feed and marked read there, then one more arrived. The feed said "Nothing new" and All said "1 new item".
- held: an Undo was refused while its article was open. The article stayed open, and its row left the list when it closed.
- held: an Undo was refused with the list scrolled down. The rows on screen did not move, and the article was gone at the top.
- held: a folder was read, then a refresh of one feed in it counted only the article that came after the folder read.
- held: an Undo worked after another feed was opened. The open feed did not get the article, and the counts were 60, 30 and 30.
- cleared: `reader.tsx:3684` and `:3363`, a double press of Undo. The second call merges with the first in `optimisticMutation.ts`, and `followMark` acts only when `waiting` is 0.
- cleared: `reader.tsx:1353`, list answers that arrive out of order cannot move an arrival cursor back. The sequence check returns before the cursor is written.
- cleared: `reader.tsx:538`, a page opened on a feed or folder. `readerBootstrap.functions.ts` always seeds the cursor of All, which is what `all` has to hold.
- cleared: `reader.tsx:1396`, an empty or missing cursor. The server always sends one, with its own clock as the fallback for a feed with no articles (`newestArrivalCursor` in `src/lib/unreadSummary.ts`).
- cleared: `reader.tsx:1868`, a Mark all read that rejects and stays in `running`. `sendMarkAll` in `readerServerAdapter.ts:355` turns every failure into `null`.
- cleared: `reader.tsx:1357`, a Mark all read that never gets an answer holds back every list read. One such request does that at the base too. Waiting for all of them is what the first point of the issue needs.
- cleared: `/demo`. `DemoPage.tsx` has its own `mark` and no list read, and imports nothing from `reader.tsx`.

## Verdict

**Not ready to merge.** Four proved breaks: 0 critical, 0 high, 2 medium, 2 low.

- Merge blockers: finding 1, which this branch introduced, and finding 2, which is older but leaves the third point of the issue open.
- Follow-ups: findings 3 and 4. Both are older than this branch.

## Remediation: 2027-01-01

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `e07fd72` a refused request puts an article back where the server has it | red→green: the two cases of "with an article read by scrolling whose save was refused" in `readerKeepRead.test.tsx`, and both repro cases | 0 | proved by execution |
| 2 (MEDIUM) | `e07fd72`, the same commit | red→green: "but not when the swipe was refused too" and "counts the article once when its Undo and a new mark are both refused" in `readerKeepRead.test.tsx`, and the three repro cases | 4 lines that explain `goBackTo` and its two uses | proved by execution |
| 3 and 4 (LOW) | not fixed | none | none | left for a follow-up, by the gate's rules |

Finding 2 does not use the recommended diff. That one goes back to `late.server`, which a save on its way has not changed yet. When Mark unread is refused while the article's save is on its way, it leaves the count one too high. Both cases of the new test "goes back to the read of a save on its way" fail on that version and pass on `main`'s rollback and on this one. The commit keeps the state from before the chain of marks instead, and moves it on when one of them works.

The change also closes finding 3 of `pre-pr-review-2.md`: an Undo and a new mark, both refused, count the article once.
