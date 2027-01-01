# Pre-PR review: riverbed#145 sidebar edits while a feed or folder is selected (adversarial)

**Branch:** `riverbed-145-sidebar-edits` vs `origin/main` (merge-base `d060dbe7414376086a55c56a356db27fb259a82d`)
**Reviewed at:** HEAD `a906c59d7b8236225693c20217ec0b3b48899b86` (`riverbed#145 pre-PR review 2`) + 0 files with uncommitted changes, 12 files total, +1150 / -42
**Reviewed against:** issue nick-vogel/riverbed#145 and the repo's `CLAUDE.md`. No brief. The prior review docs were not read for findings.
**Date:** 2027-01-01
**Reviewer:** Opus 5.6 (effort level not exposed to the session), adversarial pass

## What was verified and how

All repro commands run `docs/reviews/riverbed-145/repro/break-3.repro.test.tsx`, which drives the real `/reader` page in jsdom against a stand-in server. "Base" is a scratch copy of the merge-base with the same repro.

| Check | Method | Result |
| --- | --- | --- |
| Setup: the branch's own tests | `pnpm exec vitest run src/app/_frontend/readerManageFeeds.test.tsx src/app/_frontend/readerKeepRead.test.tsx src/app/app-reader.unread.test.ts` | Pass, 129 of 129 |
| Setup: typecheck | `pnpm exec tsc --noEmit -p .` | No output, no errors |
| Setup: CI on PR #170 at this HEAD | `gh pr list`, `gh pr view 170` | Every listed check succeeded |
| A1: All selected, edit in the sidebar, another feed opened before the list of All answers | Executed, unsubscribe and add | **Broke** (finding 1). Red on base too |
| A6: All selected, one feed renamed in the sidebar and then in the panel, the first refused | Executed | **Broke** (finding 1). Red on base too |
| A5: All selected, folder rename on its way, then a move in the panel | Executed | **Broke** (finding 2). Red on base too |
| A3: feed selected, unsubscribe in the sidebar, the sidebar read fails | Executed | **Broke** (finding 3). Red on base too |
| A4: feed selected, feed added, the sidebar read fails | Executed | **Broke** (finding 3). Red on base too |
| A6 with a feed selected | Executed | Held. Red on base |
| A7: the only feed, selected, is left | Executed | Held. Red on base |
| A8: a feed's own name cleared in the sidebar, another feed selected | Executed | Held. Red on base |
| A9: two sidebar saves at once, and a panel move between their answers | Executed | Held. Red on base |
| A10: the panel closed before the sidebar read answers | Executed | Held. Red on base |
| A12: the selected feed is left and the list read of All fails | Executed | Held. Red on base |
| A mark made in the same browser task as a sidebar answer | None | Not run, see Reviewed and Dismissed |
| The same edits against the real routes and Mongo | None | Not run, see Reviewed and Dismissed |
| The recommended fixes | Applied in scratch copies, one after the other | See below the table |

The fixes were tried in the order of the findings. With fix 1, A1 and A6 pass. With fixes 1 and 2, A5 passes too. With all three, every attack in the table that ran passes, `pnpm exec vitest run src/app/_frontend` passes (652 of 652 in 37 files), and `tsc` reports nothing. Lint and the browser gates were not run on the fixes.

**Overall:** The ticket's own case holds: with a feed or folder selected, edits in Manage Feeds reach the sidebar, and the two "old value comes back" cases from the ticket do not return there. What breaks is next to it: the same guards are not applied while All is selected, and a failed sidebar read is not reported. All three findings fail the same way on the merge-base, so none is a regression.

## Confirmed Issues

### 1. With All selected, an edit sends no sidebar read of its own, so the sidebar can keep the old state — LOW

- **Location:** `src/app/_frontend/reader.tsx:1256-1257`
- **Attribution:** pre-existing, untouched. Both A1 cases and A6 are red on the merge-base. The branch added `reloadScopedSidebar` and its early return, which closes the gap for a feed or folder and leaves All as it was.
- **Real-world trigger:** with All selected, a reader unsubscribes from a feed in the sidebar, or an add finishes, and they open another feed before the list of All answers. The window is one list read, so it grows on a slow connection. A6 is rarer: it needs one feed renamed in both places while the first request is still out, and that request refused. LOW because the window is short, the server holds the right value, and All or a reload repairs the screen. Upgrade to MEDIUM if the list read of All is often slower than about a second in production.

**Evidence**

```ts
const reloadScopedSidebar = async () => {
  if (!selectedFeedRef.current && !selectedFolderRef.current) return
  const show = startSidebarReadKeepingCounts()
```

**Failure mode**
- A1: on All, the edit relies on the list read to bring the sidebar. Opening a feed starts a newer list read, so `loadUnread` drops the answer for All (`seq !== loadSeqRef.current`), and the scoped answer carries no sidebar. Executed: after unsubscribing from Alpha the sidebar still lists Alpha and counts 15 instead of 12. After an add, the toast says "Feed added." and the sidebar has no such feed.
- A6: on All, the panel's rename is painted, then the refused sidebar rename rolls back to the name from before both. Nothing reads again, because the outcome is not ok and the early return skips All. Executed: the server holds "Panel" and the sidebar shows "Alpha".

**Recommended fix**

```diff
-  /** After a change to the feeds or folders. Only the list read of All brings the sidebar with it. */
-  const reloadScopedSidebar = async () => {
-    if (!selectedFeedRef.current && !selectedFolderRef.current) return
+  const reloadSidebar = async () => {
     const show = startSidebarReadKeepingCounts()
```

Rename the seven call sites to match.

**Remediation brief**
- **Design intent:** every read that brings the sidebar takes a number in `startSidebarRead`, and only the newest may set folders, names and feeds. A read sent for the sidebar alone is not tied to the selected scope, so opening another feed cannot drop it. It keeps the unread counts on screen, because the server may not have the newest marks.
- **Full surface:** `src/app/_frontend/reader.tsx:1256` (the function) and its calls at `:1274` (`saveFromSidebar`), `:2230` (add), `:2280` (OPML import), `:2441` (folder delete), `:2471` (folder delete Undo), `:2516` (create folder and move), `:2557` (unsubscribe). Add A1 and A6 to `src/app/_frontend/readerManageFeeds.test.tsx`.
- **Must preserve:** counts on screen stay (`keeps the counts on screen, which can hold a mark that the server does not have yet`), and a read older than a saved change is refused (the `answers that come back out of order` tests). The early return's saving is dropped on purpose: an edit on All now costs one more `?counts=only` request.
- **Do not touch:** the panel's own read through `onSidebarRead`. It already runs in every scope.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-145/repro/break-3.vitest.config.ts --root . -t "A1|A6"` is red now (3 tests) and must pass.

### 2. With All selected, a list answer puts the old folder name back while a rename is being saved — LOW

- **Location:** `src/app/_frontend/reader.tsx:1378-1387`
- **Attribution:** pre-existing, untouched. A5 is red on the merge-base. The branch wrote the rule that forbids this (`startSidebarRead`) and calls it here, but ignores its answer.
- **Real-world trigger:** with All selected and Manage Feeds open, a reader renames a folder in the sidebar and moves a feed in the panel before the rename is saved. LOW because the old name shows only until the rename is saved.

**Evidence**

```ts
if (sorted) {
  claimSidebar()
  foldersRef.current = sorted
}
```

**Failure mode** - `claimSidebar()` returns false while `saving > 0`, and the answer is painted anyway. Executed: "News" renamed to "Papers", then a move in the panel. The sidebar shows "News" again until the rename is saved, then "Papers".

**Recommended fix** (apply after finding 1)

```diff
-        if (sorted) {
-          claimSidebar()
-          foldersRef.current = sorted
-        }
+        const tree = sorted && (claimSidebar() ? sorted : withCountsOf(foldersRef.current, sorted))
+        if (tree) foldersRef.current = tree
         replaceItems(next, { refresh, restored }, () => {
           setListReads((n) => n + 1)
-          if (sorted) {
-            setFolders(sorted)
-            setTotalUnread(unreadIn(sorted))
+          if (tree) {
+            setFolders(tree)
+            setTotalUnread(unreadIn(tree))
           }
```

**Remediation brief**
- **Design intent:** an answer that may not set the folders still brings good counts. `loadCounts` (`reader.tsx:1767`) already does exactly this, and is the precedent.
- **Full surface:** `src/app/_frontend/reader.tsx:1378-1387`. `if (sorted) dismissStaleListNotices()` below it stays on `sorted`, because the counts did arrive. Add A5 to `src/app/_frontend/readerManageFeeds.test.tsx`.
- **Must preserve:** `foldersRef.current` is still written before `replaceItems`, because `refreshScope` reads it after awaiting the read. The `readerKeepRead.test.tsx` and `readerManageFeeds.test.tsx` suites stay green.
- **Order:** finding 1 comes first. Without it, a refused answer on All can hide a panel edit, and when the sidebar rename is then refused too, no later read brings that edit.
- **Do not touch:** `settleAnswer` in `readerAnswer.ts`. It settles marks, not names.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-145/repro/break-3.vitest.config.ts --root . -t "A5"` is red now and must pass.

### 3. With a feed or folder selected, a failed sidebar read is not reported — LOW

- **Location:** `src/app/_frontend/reader.tsx:1261-1263`, `:2230-2231`, `:2280-2281`, `:2555-2558`
- **Attribution:** pre-existing, exposed. On the merge-base these views never read the sidebar, and said nothing either. The branch added the read that makes the edit show, and its failure reaches only the console.
- **Real-world trigger:** a dropped or refused request on a weak connection, while the list read beside it succeeds. LOW because it takes one failed request among several, and All or a reload repairs the screen.

**Evidence**

```ts
const [listRead] = await Promise.allSettled([loadUnread(), loadFolders(), reloadScopedSidebar()])
const tail = listRead.status === 'rejected' ? ' Refresh to see it.' : ''
```

**Failure mode** - executed with `/app-reader/unread?counts=only` answering 500 and a feed selected. A3: after an unsubscribe the feed is still listed, with no "Unsubscribed. Refresh to update the list.". A4: the toast says "Feed added." without " Refresh to see it.", and the sidebar has no such feed. The OPML import at `:2280` has the same shape and was not run.

**Recommended fix** (apply after finding 1, whose new name it uses)

```diff
-  const reloadSidebar = async () => {
+  const reloadSidebar = async (): Promise<boolean> => {
     const show = startSidebarReadKeepingCounts()
     try {
       const page = await fetchSidebar()
-      if (page?.folders) show(page.folders)
+      if (!page?.folders) throw new Error('the sidebar did not arrive')
+      show(page.folders)
+      return true
     } catch (err) {
       console.error('reloading the sidebar failed', err)
+      return !selectedFeedRef.current && !selectedFolderRef.current
     }
   }
```

```diff
-    const [listRead] = await Promise.allSettled([loadUnread(), loadFolders(), reloadSidebar()])
-    const tail = listRead.status === 'rejected' ? ' Refresh to see it.' : ''
+    const [listRead, , sidebarRead] = await Promise.allSettled([loadUnread(), loadFolders(), reloadSidebar()])
+    const tail = listRead.status === 'rejected' || (sidebarRead.status === 'fulfilled' && !sidebarRead.value) ? ' Refresh to see it.' : ''
```

```diff
-    const [listRead] = await Promise.allSettled([loadUnread(), loadFolders(), reloadSidebar()])
-    const redrawFailed = listRead.status === 'rejected'
+    const [listRead, , sidebarRead] = await Promise.allSettled([loadUnread(), loadFolders(), reloadSidebar()])
+    const redrawFailed = listRead.status === 'rejected' || (sidebarRead.status === 'fulfilled' && !sidebarRead.value)
```

```diff
-      reloadSidebar(),
+      reloadSidebar().then((shown) => {
+        if (!shown) setManageNote('Unsubscribed. Refresh to update the list.')
+      }),
```

The last block is the call in `unsubscribe` only.

**Remediation brief**
- **Design intent:** the edit is already saved when these reads run, so a failed read is reported as "refresh to see it" and never as a failed edit. On All the list read brings the sidebar as well, so there only the list read's failure counts. That is why the catch returns true on All.
- **Full surface:** `src/app/_frontend/reader.tsx:1256-1265`, `:2230-2231`, `:2280-2281`, `:2555-2558`. Add A3 and A4 to `src/app/_frontend/readerManageFeeds.test.tsx`, and the OPML case beside A4. The other callers paint their change first or already stay silent when the list read fails, so they are left alone.
- **Must preserve:** `reloadSidebar` never rejects, because `saveFromSidebar` calls it with `void` and `deleteFolder` holds it in a `Promise.all`. A `loadFolders` failure still adds nothing to these messages. The test `keeps the sidebar as it was when the read for it fails` stays green.
- **Failure of the fix itself:** if the list read and the sidebar read both fail, both set the same note, so one message shows.
- **Do not touch:** the panel's read in `ManageFeedsPanel.tsx`. A failure of its counts read was not attacked beyond the branch's own test for it.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-145/repro/break-3.vitest.config.ts --root . -t "A3|A4"` is red now (2 tests) and must pass.

## Reviewed and Dismissed

- held: A6 with a feed selected. After the refused rename rolls back, the follow-up read brings the panel's name.
- held: A7, the only feed is left while selected. The reader reads All, and the sidebar has no feed rows and no count.
- held: A8, a cleared name in the sidebar with another feed selected. The feed's own title appears.
- held: A9, two folder renames in flight with a panel move between their answers. Both names and the move are right at the end.
- held: A10, the panel closed before its sidebar read answers. The answer still lands.
- held: A12, the selected feed is left and the list of All answers 500. The sidebar still drops the feed and its count.
- cleared: a save that throws and leaves `saving` above zero for good. `src/app/_frontend/reader/optimisticMutation.ts:193`, `mutate` settles on every path and never rejects, with a 30 second limit.
- cleared: a different shape from `?counts=only` than from the list of All. `src/lib/unreadSummary.ts:572`, both answers are built by the same `sidebarOf`.
- cleared: a sidebar read called from an old render using old state. `src/app/_frontend/reader.tsx:1235-1253`, it uses refs, state setters and the module function `sortFolders`.
- cleared: a new feed with no articles yet, such as a subreddit, not showing. `src/app/_frontend/reader.tsx:4203`, the sidebar leaves out feeds with no unread articles by a recorded decision, in every scope.
- cleared: clipped or wrong new copy. The diff adds no text that a user sees.
- not run: a mark made by scrolling in the same browser task as a sidebar answer, which could lose that one count change. In jsdom only a forced `act()` batch produces that timing, so a red run would prove the batch and not a user path.
- not run: the edits against the real routes and Mongo (`scripts/gate-manage-feeds.mjs`). It needs a dev server, Mailpit and a browser, which this pass did not start.

## Verdict

Three proven breaks, all LOW: 0 CRITICAL, 0 HIGH, 0 MEDIUM. No merge blocker. Findings 1, 2 and 3 are follow-ups, to be fixed in that order.
