# Pre-PR review: riverbed#145 sidebar follows an edit while a feed or folder is selected

**Branch:** `riverbed-145-sidebar-edits` vs `origin/main` (merge-base `d060dbe7414376086a55c56a356db27fb259a82d`, `Merge pull request #169 from nick-vogel/notes-as-words`)
**Reviewed at:** HEAD `89f793ce7f39deebf8a723a023328cf5d2409cf5` (`riverbed#145 Merge main`), 0 files with uncommitted changes, 0 untracked files at the start, 7 files total, +519 / -32
**Reviewed against:** issue nick-vogel/riverbed#145, `CLAUDE.md`, `.claude/rules/no-test-database.md`, the global rules, and the riverbed#132 reviews that recorded the two earlier traps
**Date:** 2027-01-01
**Reviewer:** 1 code-review agent + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | Pass |
| Lint | `pnpm lint` | Pass |
| Unit suite | `pnpm exec vitest run src/app/_frontend`, then the rest with `--exclude 'src/app/_frontend/**'` | Pass: 646 and 2,619 tests |
| New tests against the base | The two test files run in a scratch worktree at the merge-base | 21 of 22 new tests red, and the changed `readerKeepRead` case red. See Test quality |
| Guards broken on purpose | 14 single edits to `reader.tsx` in scratch worktrees, each with the reader tests | 9 caught, 5 not. See finding 6 |
| Source-only gates | `gate-emdash-oracle`, `gate-module-boundary`, `gate-capture-consumers`, `gate-demo-fixture` | Pass |
| Source-only gate `gate-optimistic-sources` | `node scripts/gate-optimistic-sources.mjs` at HEAD and at the base | **Fails at HEAD** on AC 21. At the base AC 21 passes, and only AC 22 fails, because there is no diff. See finding 1 |
| Repros | `repro/scoped-sidebar.repro.test.tsx` at HEAD and at the base | 6 of 8 red at both. See findings 2 to 5 |
| Recommended fixes | Applied together in a scratch worktree | Repros 8 of 8 green, 253 of 253 tests green in `reader*.test.tsx` and `ManageFeedsPanel.test.tsx`, typecheck clean. Finding 1's fix was tried on its own: the gate passes |
| `gate-public-css`, `gate-reader-chunk` | Started | Not run: they need `pnpm build` output |
| `gate-manage-feeds`, with the branch's new block | `node --check` only | **Not run:** it needs a dev server and a browser |
| CI | `gh run list`, `gh pr list` | No run and no PR for this branch yet |

**Overall:** The change does what the issue asks. With a feed or folder selected, a rename, a move and an unsubscribe in Manage Feeds reach the sidebar, and leaving the selected feed goes to All. Neither earlier trap leaves a wrong final value when the reads succeed. One source gate is red because of this branch and must be fixed first. The same missing-sidebar problem also remains for a feed that is added while another feed is selected.

## Approach decisions

- The sidebar's folders, names and feeds come from a read that is not older than one already used, and never from a painted edit in Manage Feeds. This keeps the decision recorded in riverbed#132 review 2.
- The unread counts on screen stay when a light sidebar read lands (`withCountsOf`), because the server may not have the newest marks.
- A list answer that may not set the sidebar still gives its counts, as `loadCounts` already does (finding 5).
- One helper, `reloadScopedSidebar`, brings the sidebar after any change to the feeds or folders. Finding 4 makes it run on All too, so the remediator renames it to `reloadSidebar`.

## Confirmed Issues

### 1. The source gate fails: it still expects 24 transports — MEDIUM

- **Location:** `scripts/gate-optimistic-sources.mjs:458`
- **Attribution:** introduced. The branch adds `fetchSidebar` to `src/app/_frontend/readerServerAdapter.ts`, and the same check passes at the base.
- **Real-world trigger:** anyone who runs `pnpm gate:reader`, which includes this gate, gets a red suite on every run. CI does not run this gate as its own step, so the pull request would not show it.

**Evidence**

```js
const EXPECTED_TRANSPORTS = 24
```

**Failure mode** — `FAIL: AC 21: derived 25 transport(s) ... expected 24`, exit 1.

**Recommended fix**

```diff
-  const EXPECTED_TRANSPORTS = 24
+  const EXPECTED_TRANSPORTS = 25
```

**Remediation brief**
- **Design intent:** the gate derives every exported transport from the two adapter modules and checks that the optimistic edits never call one directly. The count is a deliberate tripwire for a derivation that loses names. A real new transport means the count goes up.
- **Full surface:** `scripts/gate-optimistic-sources.mjs:458` only. `fetchSidebar` is already in the derived list the gate prints.
- **Must preserve:** the derivation and the three AC 21 checks (save, settings, feed management), which all pass at HEAD.
- **Do not touch:** `EXPECTED_GRADED` in the same file. No graded function was added.
- **Proof:** `node scripts/gate-optimistic-sources.mjs` exits 1 now and must print `gate-optimistic-sources: PASS`.

### 2. A feed added while a feed or folder is selected does not show in the sidebar — MEDIUM

- **Location:** `src/app/_frontend/reader.tsx:2230` (one feed) and `src/app/_frontend/reader.tsx:2279` (OPML import)
- **Attribution:** pre-existing, untouched. The repro is red at the base too. It is the issue's own cause by another route, and the helper that fixes it is new on this branch.
- **Real-world trigger:** the user has a feed or folder open and adds a feed from the dialog. The toast says "Feed added." and the sidebar does not list it until All is selected or the page reloads. This happens every time.

**Evidence**

```ts
const [listRead] = await Promise.allSettled([loadUnread(), loadFolders()])
const tail = listRead.status === 'rejected' ? ' Refresh to see it.' : ''
```

**Failure mode** — `loadUnread()` for a feed or folder brings no `folders`, and nothing else reads them. The repro waits for `Unsorted: ['Newcomer']` and gets `undefined` with a feed or a folder selected. It passes on All.

**Recommended fix** — at both sites:

```diff
-    const [listRead] = await Promise.allSettled([loadUnread(), loadFolders()])
+    const [listRead] = await Promise.allSettled([loadUnread(), loadFolders(), reloadScopedSidebar()])
```

**Remediation brief**
- **Design intent:** a list read of All brings the sidebar with it, and a read of one feed or folder does not. After any change to the feeds, the sidebar needs its own light read.
- **Full surface:** `reader.tsx:2230` and `reader.tsx:2279`. The comment at the `onTick` of `runAddFeed` (just above `reader.tsx:2214`) and the header comment of `runOpmlImport` say feeds appear between polls. That is true on All only, so correct both.
- **Must preserve:** `listRead` stays the first entry, because it alone decides the "Refresh to see" wording. Leave the two `onTick` handlers (`reader.tsx:2214` and `:2264`) without the light read: a feed first seen with 0 unread would keep that 0 (`withCountsOf` keeps the count on screen), and the sidebar hides a feed with 0 unread.
- **Do not touch:** the toast copy, which must not branch on `reused`.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-145/repro/review-1.vitest.config.ts --root . -t "an added feed"`. Two of three are red now. Move the cases into `src/app/_frontend/readerManageFeeds.test.tsx`.

### 3. A failed sidebar read tells the user nothing, and no test drives the new catch — LOW

- **Location:** `src/app/_frontend/reader.tsx:1262`
- **Attribution:** introduced. The stale sidebar itself is older, but this catch is new and only logs.
- **Real-world trigger:** with a feed selected, the user deletes a folder or leaves another feed from the sidebar, and the light read fails on a bad connection while the other requests succeed. The deleted folder or the left feed stays listed. Capped at LOW because it needs one request of several to fail, and the next good read corrects it.

**Evidence**

```ts
} catch (err) {
  console.error('reloading the sidebar failed', err)
}
```

**Failure mode** — the repro deletes folder News while `?counts=only` answers 500. The toast says the folder was deleted, the sidebar still shows it, and no text asks for a refresh.

**Recommended fix**

```diff
       console.error('reloading the sidebar failed', err)
+      if (selectedFeedRef.current || selectedFolderRef.current) setManageNote((note) => note ?? 'The sidebar did not update. Refresh to see the change.')
```

**Remediation brief**
- **Design intent:** a saved edit whose redraw fails is reported as saved but not shown, never as a failed edit. The precedent is `moveFeed`: "Moved. Refresh to see it."
- **Full surface:** `reloadScopedSidebar` at `reader.tsx:1256-1266`. Its callers are `reader.tsx:1274`, `:2440`, `:2470`, `:2515` and `:2556`, and the two sites of finding 2.
- **Must preserve:** the `console.error`. A note that is already there stays, so "Rename did not save" is never replaced. No note on All, where the list read brings the sidebar. The function still never rejects, because one caller does not await it.
- **Do not touch:** the silent `.catch(() => null)` in `ManageFeedsPanel.tsx`. The panel hides its own counts when that read fails, and that behaviour is older.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-145/repro/review-1.vitest.config.ts --root . -t "whose sidebar read fails"` is red now. Move it into `readerManageFeeds.test.tsx`. That also gives the new catch the failing-path test it lacks: the existing test "keeps the sidebar as it was when the read for it fails" goes through the panel's catch.

### 4. An edit made on All is lost when a feed is selected before the list answers — LOW

- **Location:** `src/app/_frontend/reader.tsx:1257`
- **Attribution:** pre-existing, untouched. The repro is red at the base too.
- **Real-world trigger:** on All, the user leaves a feed or deletes a folder from the sidebar and clicks another feed before the list of All has answered. The old entry stays until All is read again. Capped at LOW because it needs a click inside one request. Upgrade to MEDIUM if the list of All is often slower than about a second for real accounts.

**Evidence**

```ts
if (!selectedFeedRef.current && !selectedFolderRef.current) return
```

**Failure mode** — the click starts a newer list read, so `loadSeqRef` drops the answer for All, and the newer read brings no sidebar. The repro expects `{ all: 12, News: ['Beta'] }` and still sees Alpha and 15.

**Recommended fix**

```diff
-    if (!selectedFeedRef.current && !selectedFolderRef.current) return
     const show = startSidebarReadKeepingCounts()
```

**Remediation brief**
- **Design intent:** the light read has its own order (`sidebarReadRef`), so a change of selection cannot drop it. The list read can be dropped.
- **Full surface:** `reader.tsx:1255-1257`. Rename the function to `reloadSidebar` at its definition and its callers (`:1274`, `:2440`, `:2470`, `:2515`, `:2556`, and finding 2's two sites), and delete the second sentence of its doc comment.
- **Must preserve:** the list read after each edit stays, because it also updates the rows. This fix costs one light request per sidebar edit on All, which is intended. The commit message of `5969c54` already says an edit in the sidebar sends one light read.
- **Do not touch:** the `loadSeqRef` check in `loadUnread`.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-145/repro/review-1.vitest.config.ts --root . -t "before the list answers"` is red now.

### 5. A folder's old name can come back while its rename is still being saved — LOW

- **Location:** `src/app/_frontend/reader.tsx:1378` (any folder, on All) and `src/app/_frontend/reader.tsx:2097` (an empty folder, any selection)
- **Attribution:** pre-existing, untouched. Both repros are red at the base. The branch's new guard covers the other route, a folder with feeds while a feed is selected, and that case passes.
- **Real-world trigger:** the user renames a folder in the sidebar on a slow connection and moves a feed in Manage Feeds before the rename is saved. The old name shows until the rename is saved and read again. Capped at LOW because it corrects itself.

**Evidence**

```ts
if (sorted) {
  claimSidebar()
  foldersRef.current = sorted
}
```

**Failure mode** — `claimSidebar()` says the answer overlapped a save, and the result is ignored. In `loadFolders`, only the order is checked, not a running save. The repro renames the folder to Projects, holds the save, moves a feed, and no longer finds `Projects`.

**Recommended fix** — in `loadUnread`:

```diff
-          folders: sorted,
+          folders: settled,
           heldBack,
```

```diff
+        const sorted = settled && !claimSidebar() ? withCountsOf(foldersRef.current, settled) : settled
         for (const row of heldBack) heldBackRef.current.set(row.id, row)
```

```diff
-        if (sorted) {
-          claimSidebar()
-          foldersRef.current = sorted
-        }
+        if (sorted) foldersRef.current = sorted
```

In the ref, `saveFromSidebar` and `loadFolders`:

```diff
-  const sidebarReadRef = useRef({ sent: 0, settled: 0, saving: 0 })
+  const sidebarReadRef = useRef({ sent: 0, settled: 0, saving: 0, foldersSkipped: false })
```

```diff
     reads.settled = reads.sent
+    if (reads.saving === 0 && reads.foldersSkipped) {
+      reads.foldersSkipped = false
+      void loadFolders() // it reports its own failure
+    }
```

```diff
         if (nth !== folderReadsRef.current) return
+        if (sidebarReadRef.current.saving > 0) {
+          sidebarReadRef.current.foldersSkipped = true
+          return
+        }
```

**Remediation brief**
- **Design intent:** two stores draw the sidebar. `folders` holds folders with feeds, and `allFolders` holds every folder name and draws the empty ones. A rename in the sidebar paints both at once, so neither may take an answer read before the save.
- **Full surface:** `reader.tsx:562`, `:1268-1276`, `:1360-1381` and `:2093-2106`. Apply it with finding 4 or after it, never before: on All, a refused answer needs the light read that finding 4 adds, also after a save that the server refused.
- **Must preserve:** the synchronous write to `foldersRef`, which `refreshScope` reads after it awaits the list. The counts of a refused answer are still used, as in `loadCounts`. `claimSidebar()` is still called once for each answer that brings the sidebar.
- **Do not touch:** `settleAnswer` in `readerAnswer.ts`. It settles marks, not names.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-145/repro/review-1.vitest.config.ts --root . -t "while the rename is on its way"`. Two of three are red now.

### 6. Five new steps in the sidebar code can be removed with every test still green — LOW

- **Location:** `src/app/_frontend/readerManageFeeds.test.tsx`
- **Attribution:** introduced.
- **Real-world trigger:** none today. A later edit could drop one of these steps and nothing would say so.

**Evidence** — each row was removed on its own in a scratch worktree, and the reader tests stayed green:

| Step removed | Location in `reader.tsx` |
| --- | --- |
| Sidebar read after the Undo of a deleted folder | `:2470` |
| Sidebar read after "new folder" from a feed's menu | `:2515` |
| `saveFromSidebar` around a feed rename in the sidebar | `:2308` |
| `saveFromSidebar` around a feed move in the sidebar | `:2356` |
| `claimSidebar()` when a list of All lands | `:1379` |

**Failure mode** — a regression in any of the five ships with a green suite.

**Recommended fix** — add four cases to `describe('an edit in the sidebar itself, with another feed selected')`: the Undo puts the folder and its feeds back, "new folder" shows the feed in the new folder, a feed rename cleared to empty shows the feed's own name, and a feed move whose save is held does not go back when an older light read lands. The repro case "with All selected, folder News keeps its new name" covers the fifth step once finding 5 is fixed.

**Remediation brief**
- **Design intent:** every edit in the sidebar ends with a light read, and a read that overlapped the edit is not used. Each test states one of those outcomes as what the sidebar shows.
- **Full surface:** `src/app/_frontend/readerManageFeeds.test.tsx`. The `fetch` stub needs `POST /api/folders` for the first two cases.
- **Must preserve:** the file's `WHAT THIS CANNOT OBSERVE` header.
- **Do not touch:** the 22 tests that are there. They are sound.
- **Proof:** for each new test, remove its step from the table, see it go red, and put the step back. Then `pnpm test src/app/_frontend/readerManageFeeds.test.tsx`.

### 7. Comment hygiene — LOW (aggregated)

- `src/app/_frontend/reader.tsx:1231` — "only the newest read sent may, because answers arrive in any order" → "a read older than one already used may not, because answers arrive in any order"
- `src/app/_frontend/readerManageFeeds.test.tsx:8` — "`scripts/gate-manage-feeds.mjs` makes the same edits against a real Mongo." → "`scripts/gate-manage-feeds.mjs` makes the rename, the move and the unsubscribe in Manage Feeds against a real Mongo, with a feed selected. No gate covers a selected folder, leaving the selected feed, or answers out of order."

## Needs Further Investigation

### A. A mark could be lost from the count for one frame's length — a browser run that marks by scrolling as a light read lands would confirm it

`adjustUnreadCount` (`reader.tsx:1476`) queues its change and does not update `foldersRef`. `paintSidebar` takes the counts from `foldersRef`. An answer that lands between the two would paint the older count, and the next read of All would correct it. Not reproduced.

## Reviewed and Dismissed

- Leaving the selected feed before any list was answered does not read All (`reader.tsx:5501`) — reproduced in a stub at HEAD, but a page with a selected feed always arrives with its list. The loader returns `unread: null` only for a signed-out request, with no scope (`src/functions/readerBootstrap.functions.ts:78`).
- `saveFromSidebar` has no `finally`, so a rejected save would block the sidebar — `mutate` always settles and never rejects (`reader/optimisticMutation.ts`), also on a timeout.
- `loadCounts` no longer uses the server's `totalUnread` — the list read already uses the sum of the folders, and both come from the same counts.
- `reload` in Manage Feeds now calls the host first — intended, stated in its comment, and a test fails when the order is put back.
- A light read sent for an edit in Manage Feeds is ignored while a sidebar save runs — the save ends with a new read, also when it is refused. Two tests cover it.
- `/demo` and `/feeds` — neither uses the changed reader code, and the new panel callback is optional.

## Minor / nits

- `reader.tsx:2097`: when the newest folder-list read fails and an older good one lands after it, the good one is dropped. The failure already raises a toast.
- `createStandaloneFolder` adds a folder without making an older folder read invalid, so a read already on its way could hide the new folder until the next one. Older than this branch.

## Test quality

- **Tests added:** 22, and 1 changed in `readerKeepRead.test.tsx`.
- **Green against the base:** 1, "keeps the sidebar as it was when the read for it fails". Keep it: it guards a failure path of the new callback, and there was no callback at the base to break.
- **Tautology shapes found:** 0. Expected values are written out and read from the rendered sidebar. No removal tests.
- **To strengthen:** finding 6, and the missing catch test in finding 3.

## Before opening the PR

- **CI readiness:** typecheck, lint and the unit suite pass. `gate-optimistic-sources` fails (finding 1) and CI will not report it.
- **Run first:** `pnpm gate gate-manage-feeds` with the lane's server up. The branch adds a block to it, and this review did not run it.
- **Commit hygiene:** the tree holds only this review folder as untracked.
- **Likely reviewer asks:** why adding a feed is not covered (finding 2).

## Verdict

**Not ready to open a PR yet.** Two fixes come first: finding 1, a red gate that this branch caused, and finding 2, the same symptom for an added feed, which takes one more entry at two places. Findings 3 to 7 are LOW and can be follow-ups. Findings 4 and 5 go together.

## Remediation: 2027-01-01

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `be9628a` the source gate counts the new sidebar read | red→green: `node scripts/gate-optimistic-sources.mjs` | 0, the count's own list was corrected | proved by execution |
| 2 (MEDIUM) | `49d9623` a new feed shows in the sidebar while a feed or folder is selected | red→green: `pnpm exec vitest run src/app/_frontend/readerManageFeeds.test.tsx -t "a new feed shows in the sidebar"` (4 of 6 red before, for the added feed and for the imported file) | 0, two comments corrected | proved by execution |
| 3 to 7 (LOW) | not fixed | none | none | left for a follow-up, by the gate's rules |

After the fixes: typecheck and lint pass, and `src/app/_frontend` passes 652 of 652 tests.
