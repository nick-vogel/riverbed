# Pre-PR review: riverbed#148 The reader's list after two Mark all read, a quick Refresh or a failed Undo

**Branch:** `riverbed-148-list-order` vs `origin/main` (merge-base `a86cbfb3b30af4d0552ced0c765f8eaa5cce0111`, `Merge pull request #171 from nick-vogel/riverbed-7-unsaved-settings`)
**Reviewed at:** HEAD `778d92217445077a5dc19aab0c4f9b407e1ec05b` (`riverbed#148 Keep the list and its message right after two Mark all read, a quick Refresh or a failed Undo`), clean working tree (0 uncommitted files, 0 untracked files), 2 files total, +245 / -20
**Reviewed against:** issue `nick-vogel/riverbed#148`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, the global review rules, and findings 4, 5 and 6 of `docs/reviews/riverbed-125/pre-pr-review-3.md`, which this branch claims to fix. `--fresh` run, no earlier doc for #148.
**Date:** 2027-01-01
**Reviewer:** 1 code-review agent + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | Pass |
| Lint | `pnpm lint` | Pass |
| Full unit suite | `pnpm test` | Pass: 193 files, 3,290 tests |
| The issue's three cases | `pnpm exec vitest run --config docs/reviews/riverbed-125/repro/review-3.vitest.config.ts --root .` | Findings 4, 5 and 6 of that review now pass. `Finding 3` of it still fails; it is not part of #148 |
| New tests against the base | The branch's test file run in a scratch checkout of `a86cbfb` | 8 of the 12 new cases fail there. The other 4 pass there, see Test quality |
| Changed shared helpers in the test file | The other 99 cases in the same scratch checkout | Pass at the base too, so the new `cursor` and folder answers in the fake server weaken nothing |
| Mutants of the fix | 7, each in its own scratch checkout, with the whole test file | 4 fail at least one test. 3 survive, see Finding 3; each of the 3 fails its own case in the repro |
| Defects below | `docs/reviews/riverbed-148/repro/review-1.repro.test.tsx` on HEAD, on the base and on a trial of every recommended fix together | HEAD: 7 of 11 fail. Base: 9 of 11 fail. Trial: 11 of 11 pass, with typecheck and the 671 tests under `src/app/_frontend` |
| Server cursor | Read `computeUnreadSummary` and `newestArrivalCursor` in `src/lib/unreadSummary.ts` | Newest `createdAt` in the scope, read or not; server time for an empty scope; taken before the list query. The comparison in `isNew` is right for it |
| `/demo` | Read the imports of `DemoPage.tsx` | Shares none of the changed code |
| Browser gates (`gate-first-hundred`, the reader suite) | Not run | They need a dev server and Mongo, which this review does not start |

**Overall:** The three cases in the issue hold when the events come in the exact order the issue gives. The fix for the failed Undo misses two ordinary ways to press that button, and the count fix it brought along covers one swipe but not two. Fix findings 1 and 2 before the PR opens. Nothing here rates HIGH.

## Approach decisions

- **A refused Undo:** the decision to take the article off belongs to the whole chain of marks on that article, not to one call, and the Undo button says which article it swiped. Keep the decision in `followMark`, where the server's last accepted answer (`late.server`) is known. Deciding in the button's handler was considered and rejected: there, a swipe and an Undo that are both refused would remove an article that the server still has as unread.
- **A list or counts answer that overlapped a Mark all read is never used:** wait for the running ones and read again, as `loadUnread` does.
- **Arrival cursors** stay apart from `probeCursor`, which belongs to the new-items dot (decided in `docs/reviews/riverbed-125/pre-pr-review-3.md`, finding 5).

## Confirmed Issues

### 1. A refused Undo still leaves the article in the list, dimmed and with no Undo, when it is pressed early or twice — MEDIUM

- **Location:** `src/app/_frontend/reader.tsx:3363`, `src/app/_frontend/reader.tsx:3379`
- **Attribution:** Pre-existing, and this branch claims to close it. Both repro cases fail on `a86cbfb` too. `git log -S'hadLeft' a86cbfb..HEAD` shows the incomplete guard came with `778d922`.
- **Real-world trigger:** On a slow connection, swipe an article away and press Undo at once, before the swipe has its own answer. Or press Undo twice. In both, the Undo and the list read after it then fail. This is case 3 of the issue. Rated MEDIUM because it is the branch's own requirement; the effect is one wrong row until the next refresh.

**Evidence**

```ts
    const hadLeft = late.removed
    const intend = (next: boolean) => {
      late.read = next
      if (!next) late.removed = false
    }
...
    if (late.waiting > 0) return outcome
    intend(late.server)
    if (!outcome.ok && late.read && hadLeft) takeOffAgain(itemId)
```

**Failure mode**

- *Early:* the pending Undo has already cleared `readAt`, so `finishExit` puts the row back in place of removing it. `late.removed` was never true, so `hadLeft` is false. The Undo is refused, its rollback dims the row, and nothing takes it off.
- *Twice:* both presses share one request, but `followMark` runs for each. The first call holds `hadLeft = true` and leaves at `late.waiting > 0`. The second, which does reach the check, read `late.removed` after the first had cleared it.

In both, the list starts `a0, a1` where `a0, a2` is right, while the server has `a1` as read.

**Recommended fix** (run together with the others: all repro cases pass)

```diff
-  const lateMarksRef = useRef(new Map<string, LateMark & { waiting: number; server: boolean; changed: boolean }>())
+  const lateMarksRef = useRef(new Map<string, LateMark & { waiting: number; server: boolean; changed: boolean; hadLeft: boolean }>())
@@ followMark
-  const followMark = async <T extends { ok: boolean }>(itemId: string, read: boolean, send: () => Promise<T>): Promise<T> => {
+  const followMark = async <T extends { ok: boolean }>(itemId: string, read: boolean, send: () => Promise<T>, swiped?: UnreadItem): Promise<T> => {
@@
       changed: false,
+      hadLeft: false,
     }
-    const hadLeft = late.removed
+    late.row ??= swiped
+    late.hadLeft ||= late.removed || Boolean(swiped)
@@
-    if (!outcome.ok && late.read && hadLeft) takeOffAgain(itemId)
+    if (!outcome.ok && late.read && late.hadLeft) takeOffAgain(itemId)
+    late.hadLeft = false
@@ mark
-  const mark = async (itemId: string, action: MarkAction, source: 'manual' | 'auto' = 'manual') => {
+  const mark = async (itemId: string, action: MarkAction, source: 'manual' | 'auto' = 'manual', swiped?: UnreadItem) => {
@@ end of mark
-    }))
+    }), swiped)
   }
@@ markReadWithUndo, the Undo button
-            await mark(item.id, 'undo')
+            await mark(item.id, 'undo', 'manual', item)
```

**Remediation brief**

- **Design intent:** `followMark` keeps one record per article for all its marks that are still on their way. `late.server` is what the last accepted mark left on the server. When the last request of a chain ends, the screen must match `late.server`. An article whose row had left the list, or was leaving it by a swipe, and that the server still has as read must not be in the list. The comment above `lateMarksRef` explains each field, so it needs `hadLeft` added.
- **Full surface:** `reader.tsx:1052` (`lateMarksRef`), `:3353-3388` (`followMark`), `:3402` and `:3589` (`mark`), `:3672` (the Undo button). The other caller of `followMark`, `runSave` at `:3785`, passes no swiped article and stays as it is.
- **Must preserve:** An article that was scrolled past while the Undo was on its way stays, dimmed. An article whose swipe was refused too stays, because the server has it unread (the `GUARD` case in the repro). A refused save, and a refused Undo of an article read by scrolling, keep the article in place: dropping the `hadLeft` condition altogether breaks 7 tests in `readerKeepRead.test.tsx`.
- **Do not touch:** the `loadUnreadQuietly({ restored: item.id })` after the Undo. It must run after a refused Undo as well, because the server may have undone the mark and only the answer was lost. `shows the article again when the server had undone it and only the answer was lost` holds this.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-148/repro/review-1.vitest.config.ts --root . -t "Finding 1:"`

### 2. An undone swipe is not counted again in a feed when any list read started after the swipe — MEDIUM

- **Location:** `src/app/_frontend/reader.tsx:3439-3441`, with the deletion at `src/app/_frontend/reader.tsx:1329-1330`
- **Attribution:** Pre-existing, half fixed here. On `a86cbfb` no Undo of a swipe in a feed was counted. `778d922` added the `lateMarksRef` fallback, which covers one swipe with no list read in between.
- **Real-world trigger:** In a feed, swipe two articles away and press Undo on both. Or swipe an article away in All, open its feed, and press Undo while the message is still there. Every request succeeds, and no slow connection is needed.

**Evidence**

```ts
          // The Undo of a swipe, whose row has left the list.
          lateMarksRef.current.get(itemId)?.row?.feedId
```
```ts
    for (const [id, late] of lateMarksRef.current) {
      if (late.waiting === 0) lateMarksRef.current.delete(id)
```

**Failure mode** Each list read deletes the records of marks that have ended. The Undo then makes a new record with no article in it, so no feed is known and no count moves. A feed's list read brings no counts, so nothing corrects it. The article is back in the list, but All says 59 and the feed 29, where 60 and 30 are right, until All is read again.

**Recommended fix** The diff of Finding 1 fixes this too: `late.row ??= swiped` gives the record its article, and the fallback that is already there reads the feed from it. No other line is needed.

**Remediation brief**

- **Design intent:** Between two reads of All, the sidebar counts move only through `adjustUnreadCount`, once per mark, so each mark must know its feed. The Undo button is the one place that always holds the whole article.
- **Full surface:** the same lines as Finding 1. The Recently Read list has a similar fault with a cause of its own: Finding 5.
- **Must preserve:** A refused Undo moves the count back by the same amount (`counts the article right in its own feed ... when the Undo is refused`). In All, the counts come from the answer and must not move twice.
- **Do not touch:** the deletion at `:1329-1330`. Records of ended marks must go when a new read starts, or they would change an answer that already has them.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-148/repro/review-1.vitest.config.ts --root . -t "Finding 2:"`

### 3. Three branches of the fix can be deleted with every test still green — LOW

- **Location:** `src/app/_frontend/reader.tsx:3341-3344`, `:3345`, `:1397`
- **Attribution:** Introduced by `778d922`.
- **Real-world trigger:** None today. All three branches work. A later change could break one with no test failing. LOW because no user meets it now.

**Evidence** Each of these was removed on its own, and `readerKeepRead.test.tsx` still passed in full:

- the branch that keeps the article under an open sheet until the sheet closes;
- `if (selectedIdRef.current === itemId) advanceSelectionPastRemoved(itemId)`;
- `byFeed: new Map()` after a read of All, without which an article already seen in All counts as new after an older visit to its feed.

**Recommended fix** Move the three `Finding 3` cases of the repro into `readerKeepRead.test.tsx`, beside the tests of the same subject. They pass on the branch, and each one was written for one of these branches.

**Remediation brief**

- **Design intent:** `takeOffAgain` follows the two rules every other removal follows: the open article stays until the sheet changes, and the selection moves to the next article. A read of All shows every feed, so it replaces what earlier feed visits recorded.
- **Full surface:** `src/app/_frontend/readerKeepRead.test.tsx`: the describe at `:1396` for the first two, and next to the test at `:1378` for the third.
- **Must preserve:** the three branches themselves.
- **Do not touch:** the early return at `:3340`. It only saves a render, so it needs no test.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-148/repro/review-1.vitest.config.ts --root . -t "Finding 3:"` passes now. After the move, delete each branch in turn and see its test fail.

### 4. The separate read of the sidebar counts ignores a Mark all read — LOW

- **Location:** `src/app/_frontend/reader.tsx:1783-1790`
- **Attribution:** Pre-existing, untouched. The repro case fails on `a86cbfb` as well (`loadCounts` is at line 1762 there).
- **Real-world trigger:** Mark a feed all read, press Undo, and while the counts are on their way open another feed and mark that one all read. It has to happen within one request, and the next read of All corrects it, hence LOW.

**Evidence**

```ts
  const loadCounts = async () => {
    const claimSidebar = startSidebarRead()
    const page = await fetchUnread({ feed: null, folder: null })
```

**Failure mode** The answer was read before the second Mark all read, so it puts that feed's count back. All shows 60 where 30 is right.

**Recommended fix**

```diff
-  const loadCounts = async () => {
+  const loadCounts = async (): Promise<void> => {
     const claimSidebar = startSidebarRead()
+    const markAlls = markAllRef.current
+    const markAllsSent = markAlls.sent
+    const overlapsMarkAll = markAlls.running.size > 0
     const page = await fetchUnread({ feed: null, folder: null })
+    if (overlapsMarkAll || markAllsSent !== markAlls.sent) {
+      await Promise.all(markAlls.running)
+      return loadCounts()
+    }
```

**Remediation brief**

- **Design intent:** The same rule as `loadUnread` at `:1352-1354`. An answer that overlapped a Mark all read may hold all of its articles or none, so it is read again.
- **Full surface:** `reader.tsx:1783` only. `reloadScopedSidebar` reads the sidebar too, but keeps the counts on screen.
- **Must preserve:** `loadCounts` still rejects when its read fails, because `reloadListAndCounts` turns that into a message. It must not wait for the Mark all read whose failure started it; that one has left `running` by then.
- **Do not touch:** `claimSidebar`. It decides about folders and names, not about counts.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-148/repro/review-1.vitest.config.ts --root . -t "Finding 4:"`

### 5. Mark unread in Recently Read does not move the count while a feed is selected — LOW

- **Location:** `src/app/_frontend/reader.tsx:3705-3715`
- **Attribution:** Pre-existing, untouched. The repro case fails on `a86cbfb` as well.
- **Real-world trigger:** Select a feed, open Recently Read, press Mark unread on a row. The count stays one short until All is read. LOW: a display fault outside the issue.

**Evidence** `const { ok } = await mark(itemId, 'unread')`

**Failure mode** Two things are missing. The article is not in the unread list, so its feed is not known. Its read state is not in `stateById` either, so `mark` takes it for unread already and computes no change. `openArticle` has the same gap in its comment ("`stateById` never held their readAt") and fills it for the sheet.

**Recommended fix** (needs the fourth parameter of `mark` from Finding 1)

```diff
+    const row = historyRef.current.find((h) => h.id === itemId)
+    const subscribed = foldersRef.current.some((f) => f.feeds.some((x) => x.feedId === row?.feedId))
+    if (row) stateByIdRef.current = { ...stateByIdRef.current, [itemId]: { readAt: row.readAt ?? new Date().toISOString() } }
-    const { ok } = await mark(itemId, 'unread')
+    const { ok } = await mark(itemId, 'unread', 'manual', row && subscribed ? historyToItem(row) : undefined)
```

**Remediation brief**

- **Design intent:** A row in Recently Read is read by definition, so Mark unread always adds one to its feed.
- **Full surface:** `markUnreadFromRecentlyRead` (`:3705`), reached by the row's button and by the `m` key. `markUnreadInHistorySheet` (`:4058`) already has both facts through the open article. With this use, the parameter name `swiped` is too narrow; call it `gone`.
- **Must preserve:** An article of a feed the reader no longer follows must not change the total. `adjustUnreadCount` changes the total even for a feed it does not know, which is why `subscribed` is there.
- **Do not touch:** the `if (!ok) return` that keeps the row in Recently Read after a refusal.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-148/repro/review-1.vitest.config.ts --root . -t "Finding 5:"`

### 6. A Mark all read that is never answered holds Refresh in every feed — LOW

- **Location:** `src/app/_frontend/reader.tsx:1352-1354`, `src/app/_frontend/readerServerAdapter.ts:355-359`
- **Attribution:** Introduced for the case of a newer Mark all read that did end: the repro passes on `a86cbfb` and fails on HEAD. With a single Mark all read, the base waits without limit as well.
- **Real-world trigger:** The connection drops without an error during a Mark all read, for example on a phone that changes networks. Refresh then stays disabled on "Refreshing…" until the browser gives the request up. LOW: nobody has reported it, and how often a request hangs like this was not measured. Upgrade to MEDIUM if it is seen on a phone.

**Evidence** `return Promise.all(markAlls.running).then(...)`, while `sendMarkAll` has no time limit. A single mark has one: `MUTATION_TIMEOUT_MS`, 30 seconds.

**Recommended fix**

```diff
+import { MUTATION_TIMEOUT_MS } from './reader/optimisticMutation'
@@ sendMarkAll
-  return fetch('/app-items/mark-all', jsonInit('POST', { ...scope, action: 'read' }))
+  const answer = fetch('/app-items/mark-all', jsonInit('POST', { ...scope, action: 'read' }))
     .then((r) => jsonOrThrow<{ markedIds?: unknown }>(r))
     .catch(() => null)
+  return Promise.race([answer, new Promise<null>((resolve) => setTimeout(() => resolve(null), MUTATION_TIMEOUT_MS))])
```

**Remediation brief**

- **Design intent:** `null` from `sendMarkAll` already means "the outcome is unknown". The caller then reads the list again and says so. A time limit turns a hang into that known case.
- **Full surface:** `sendMarkAll` only. `/demo` does not use it.
- **Must preserve:** `sendMarkAll` never rejects, because `running` is cleared in a plain `then` at `reader.tsx:1864`.
- **When the fix itself is wrong:** a Mark all read that truly needs more than 30 seconds shows the failure message while the server goes on. The list is right again at the next refresh. Check how long the largest feed takes before choosing 30 seconds.
- **Do not touch:** the wait on all running requests. It is the fix for case 1 of the issue.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-148/repro/review-1.vitest.config.ts --root . -t "Finding 6:"`

### 7. Comment hygiene — LOW (aggregated)

- `src/app/_frontend/reader.tsx:388`: `/** The items of one reading scope: a feed, a folder, or everything. */` now sits on `feedIdsIn`, which returns the feed ids of a folder → move `feedIdsIn` above this comment, so that it describes `scopedItems` again.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- **A null first cursor makes every article new in `isNew`** (`reader.tsx:1631-1635`): `readerBootstrap.functions.ts` returns a null cursor only for a request with no session, and that page has no list.
- **The new-items dot still measures from the last feed read** (`reader.tsx:1410`): deliberate. `probeCursor` belongs to the scope on screen, and the dot goes down when All loads.
- **`takeOffAgain` does not move `itemsRef` itself** (`reader.tsx:3346`): no removal through `removeItems` does. It matters only when another article's refusal lands before React renders, and no case was produced.
- **`void running.delete(settled)` has no reason comment** (`reader.tsx:1864`): the `void` policy is about promises nobody awaits. `Set.delete` returns a boolean, and the line it replaces had the same form.
- **Two Mark all read, with a third sent during the wait:** `loadUnread` runs again and checks `running` again.
- **The cursor of a folder read, for each feed in it:** it is the newest arrival over the whole folder, so an article that arrived later in any of its feeds is newer.
- **A capped list and the cursor:** the cursor does not depend on the limit of the list.

## Minor / nits

- `readerKeepRead.test.tsx:1429`: the case `when the Undo works` sits in a describe named "with a swipe whose Undo is refused".

## Test quality

12 new cases. 8 fail against `a86cbfb`. The 4 that pass there should stay, because each guards against a fix that goes too far:

- `shows neither feed again in All when the second one ends last`: the base handled this order, and the new bookkeeping must as well.
- `counts the article right in its own feed ... when the Undo is refused`: the count must not move twice.
- `shows the article again when the server had undone it and only the answer was lost`: fails if the read after a refused Undo is skipped, which the recommendation in the #125 review would have done.
- `keeps the article, dimmed, when it was scrolled past in the meantime`.

No case asserts only an absence, mocks the code under test or computes its expectation with it. Three branches have no test: Finding 3.

## Before opening the PR

- **CI readiness:** typecheck, lint and the unit suite pass on HEAD.
- **Commit hygiene:** this doc and `docs/reviews/riverbed-148/repro/` are untracked and ride this PR.
- **Likely reviewer asks:** a run of `node scripts/gate-first-hundred.mjs`, which covers the same list in a real browser.

## Verdict

**Not ready.** The gate is findings 1 and 2, both MEDIUM, which one small change fixes together. Findings 3 to 7 are LOW and can follow. Finding 3 is cheap to do in the same pass, since its tests are written.

Of the three earlier findings the branch claims to fix (4, 5 and 6 of the third review of #125), two are fully fixed: two Mark all read, and the message after a quick Refresh. The failed Undo is fixed for the order in the issue and open for the two in Finding 1.

## Remediation: 2027-01-01

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 and 2 (MEDIUM) | `11f7ce7` the Undo of a swipe names its article, for the list and the counts | red→green: `pnpm exec vitest run src/app/_frontend/readerKeepRead.test.tsx -t "with an Undo button that knows"` (4 of 5 red before; the fifth is the guard, which has to pass on both) | 2 lines that explain `hadLeft`, as the brief asks | proved by execution |
| 3 to 7 (LOW) | not fixed | none | none | left for a follow-up, by the gate's rules |

Both findings are one commit, because one change closes both.
