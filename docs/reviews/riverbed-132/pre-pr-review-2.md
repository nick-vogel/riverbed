# Pre-PR review: riverbed#132 Manage Feeds counts-only read and sidebar sync (adversarial)

**Branch:** `riverbed-132-counts-only` vs `origin/main` (merge-base `bc6cbd3ae1c60095adbcec4b63eb3443419e7a49`, `Merge pull request #140 from nick-vogel/riverbed-133-outbox-hidden-tab`)
**Reviewed at:** HEAD `a79be5720fe8a4c263be53fd89a1f62a821b11e4` (`riverbed#132 pre-PR review 1`) + 0 files with uncommitted changes (17 files total on branch, +790 / -49; 14 non-review files, +542 / -49, skipping `docs/reviews/riverbed-132/pre-pr-review-1.md` and its `repro/` files per adversarial rules)
**Reviewed against:** `nick-vogel/riverbed#132` ("Manage Feeds and a folder rename load the whole list to update a few numbers", including Nick's scope comment narrowing folder rename to keep its list read), `CLAUDE.md`, and `.claude/rules/no-test-database.md`.
**Date:** 2026-12-31
**Reviewer:** Gemini 4 Neon (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Setup: branch unit suites | `pnpm exec vitest run src/app/app-reader.unread.test.ts src/app/_frontend/ManageFeedsPanel.test.tsx src/app/_frontend/readerManageFeeds.test.tsx src/app/_frontend/reader/sidebarTree.test.ts src/app/_frontend/readerServerAdapter.test.ts src/lib/unreadSummary.test.ts src/lib/unreadSummaryAggregation.test.ts` | Pass (7 files, 133 tests passed) |
| Setup: typecheck | `pnpm typecheck` | Pass (0 errors) |
| Setup: typed lint | `pnpm lint` | Pass (0 errors) |
| Setup: full unit suite | `pnpm exec vitest run` (plus isolated re-run of `src/app/app-items.mark-all.test.ts`, which timed out once under parallel CPU contention during simultaneous repro runs) | Pass (185 test files, 2,621 tests passed) |
| Attack 1: `?counts=only` parity across edge inputs (`seededFrom` floor, undated items, 0-unread feeds, failing/throttled feeds, dangling subscription, ignored `feed`/`folder` params) | Executed against `GET /app-reader/unread` and `payloadStandIn(..., { mongo: true })` in vitest | Held (`{ ok, folders, totalUnread }` matched full unscoped read byte-for-byte, omitted `items`/`cursor`/`windowFloor`/`scoped`, and ran `{ subscriptions: 1, 'item-states': 1, aggregate: 1 }` with 0 `items` finds) |
| Attack 2: non-`'only'` `counts` query values (`?counts=false`, `?counts=true`, `?counts=ONLY`, `?counts=`) | Executed against `GET /app-reader/unread` in vitest | Held (all four returned the full unread list with `items`, `cursor`, and `windowFloor`) |
| Attack 3: failure paths on `computeUnreadSummary({ countsOnly: true })` (`readActedItemIds` rejecting with feeds, rejecting after `subscriptions` fails first, or rejecting while `subscriptions` is empty) | Executed against `computeUnreadSummary` with a `process.on('unhandledRejection')` listener in vitest | Held (propagated rejection when feeds exist; produced 0 unhandled rejections when subscriptions failed first or returned empty) |
| Attack 4: non-Mongo `payload.count` fallback with `countsOnly: true` | Executed against `GET /app-reader/unread?counts=only` with `payloadStandIn(..., { mongo: false })` in vitest | Held (matched Mongo aggregation counts identically and ran 0 `items` finds) |
| Attack 5: out-of-order `move` and `rename` PATCH responses in `ManageFeedsPanel` on a scoped `/reader?feed=f3` view | Executed in jsdom via `docs/reviews/riverbed-132/repro/out-of-order-patch-responses.repro.test.tsx` | **Broke** (late PATCH 1 response reverted the sidebar to Tech / `First` while Manage Feeds and the server held Unsorted / `Second`, permanently stuck on the scoped view) |
| Attack 6: moving a feed from `ManageFeedsPanel` into an empty folder renamed in the visible sidebar on a scoped `/reader?feed=f3` view | Executed in jsdom via `docs/reviews/riverbed-132/repro/stale-empty-folder-name.repro.test.tsx` | **Broke** (sidebar reverted the renamed folder `Projects` back to stale `Work` and sorted it under `W` while Manage Feeds and the server held `Projects`) |
| Attack 7: unsubscribing the currently selected feed (`f3`) from `ManageFeedsPanel` on `/reader?feed=f3` | Executed in jsdom via `docs/reviews/riverbed-132/repro/deleted-feed-list-read.repro.test.tsx` | **Broke** (fired a guaranteed-discarded `GET /app-reader/unread?feed=f3` read for the deleted feed before the scope effect fired `GET /app-reader/unread` for All) |
| Attack 8: `ManageFeedsPanel` failure paths (`move` 500 does not mutate sidebar, `?counts=only` 500 still lists feeds without counts, clearing title override falls back to feed URL) | Executed in jsdom against `ReaderPage` + `ManageFeedsPanel` in vitest | Held (failed move left sidebar untouched; 500 on `?counts=only` rendered all 3 rows with 0 panel count badges; whitespace-only rename fell back to feed URL in sidebar) |
| Attack 9: unsubscribing the last feed in Unsorted removes the Unsorted group and decrements `totalUnread` | Executed in jsdom against `ReaderPage` + `ManageFeedsPanel` in vitest | Held (Unsorted group removed from sidebar and `all-unread-count` decremented from 15 to 12) |
| `SUBS_READ` `populate[domains]` with production `s3Storage` (`prefix: 'favicons'`, `_objectKey`) | Code inspection of `node_modules/@payloadcms/plugin-cloud-storage/dist/utilities/getStorageLocationSelect.js`, `plugin.js`, `node_modules/payload/dist/collections/operations/find.js:38-46`, and `dataloader.js:57-73` | Cleared (when `s3Storage` is enabled, Payload attaches `getStorageLocationSelect` as `Domains.select`, and `dataloader`'s `payload.find` invokes `resolveSelect`, automatically adding `filename`, `prefix`, `_objectKey`, and `_stored` whenever `url: true` is selected) |
| `fetchAllFolders` narrowed query (`depth=0&select[name]=true`) and all callers | `git grep fetchAllFolders src/` and inspection of `src/app/_frontend/reader.tsx:1968-1974` and `readerServerAdapter.ts:329-332` | Cleared (only `id` and `name` are read across all callers, and `HttpError` rejection semantics are pinned by `readerServerAdapter.test.ts`) |
| `computeUnreadSummary` concurrency and caller contract | Code inspection of `src/lib/unreadSummary.ts:498-601` and all callers via `git grep computeUnreadSummary src/` | Cleared (pure per-request reads with no shared mutable state; TypeScript overloads preserve `UnreadSummary` for all existing callers) |
| `CLAUDE.md` `void` policy, `.claude/rules/no-test-database.md`, and issue #132 scope comment | Diff scan of added lines (`git diff bc6cbd3ae -- ':!docs/reviews/riverbed-132'`), reading `src/app/app-reader.unread.test.ts`, `src/app/_frontend/readerManageFeeds.test.tsx`, and Nick's scope comment on `nick-vogel/riverbed#132` | Cleared (zero new expression-position `void` or `eslint-disable` directives; both new test files carry `WHAT THIS CANNOT OBSERVE.` comments naming the covering gates; folder rename deliberately keeps its full list read per the owner's scope comment) |
| Live Playwright/Mongo gates (`gate-manage-feeds`, `gate-favicons`, `gate-reader-unread`, `gate-feed-health`, `gate-reddit-manage-state`, `gate-folders`, `gate-folder-kebab`, `gate-optimistic-feeds`, `gate-fetch-status`) | Requires running dev server and MongoDB | Not run (live infrastructure is not started in this adversarial pass) |

**Overall:** The server-side `?counts=only` endpoint, the non-Mongo fallback, the narrowed Payload REST `select`/`populate` queries, and the failure paths held across every executed attack. However, three defects broke on execution in the new scoped-sidebar synchronization between `ManageFeedsPanel` and `ReaderPage`: two **MEDIUM** merge blockers where the sidebar permanently diverges from Manage Feeds and the server on a scoped view (out-of-order `move`/`rename` PATCH responses, and moving a feed into an empty folder that was renamed in the sidebar), plus one **LOW** follow-up where unsubscribing the selected feed fires a redundant `/app-reader/unread?feed=<deleted>` request before switching to All.

## Confirmed Issues

### 1. Out-of-order `move` and `rename` PATCH responses in `ManageFeedsPanel` revert the sidebar on a scoped view — MEDIUM
- **Location:** `src/app/_frontend/ManageFeedsPanel.tsx:134-155`
- **Attribution:** Introduced by `e0b5912` (`riverbed#132 Manage Feeds reads counts and its own fields alone, and the sidebar shows its edits with a feed or folder selected`). Verified via `git show bc6cbd3ae:src/app/_frontend/ManageFeedsPanel.tsx` (on `$BASE`, `reload` passed only `leftFeedId`, never folder or title edits) and `git log --oneline --reverse -S'FeedEdit' bc6cbd3ae..HEAD`.
- **Real-world trigger:** On `/reader` with a feed or folder selected (e.g. `/reader?feed=<id>` or `/reader?folder=<id>`), the user opens Manage Feeds (`embedded`) and either changes a feed's folder dropdown twice quickly before the first PATCH returns, or saves a rename, corrects a typo while the first PATCH is still in flight (the rename input stays open until the PATCH resolves), and saves again. When the server processes PATCH 1 then PATCH 2, and PATCH 2's HTTP response arrives before PATCH 1's response, Manage Feeds refreshes to the server's real state (PATCH 2), while PATCH 1's late response unconditionally calls `reload(edit1)` -> `onChanged(edit1)` -> `showFeedEdit(edit1)`, moving the feed back to the old folder (with stale folder unread counts) or reverting its title in the sidebar. Because the reader is scoped, `fireLoadUnread()` returns `{ scoped: true }` with no sidebar tree, leaving the sidebar permanently out of sync with Manage Feeds right beside it and with the server until the user switches back to All or reloads. Severity tops out at MEDIUM as a view-inconsistency defect with a real user path.

**Evidence** (`src/app/_frontend/ManageFeedsPanel.tsx:134-155`):
```ts
  const rename = async (subId: string, title: string) => {
    clearMessages()
    const ok = await renameSubscription(subId, title).catch(() => false)
    if (!ok) {
      setError('Rename did not save. Try again.')
      return
    }
    setRenamingId((open) => (open === subId ? null : open))
    const sub = subs.find((s) => s.id === subId)
    await reload(sub && { subscriptionId: subId, title: displayTitle({ ...sub, title: title.trim() }) })
  }

  const latestMove = useRef(new Map<string, number>())
  const move = async (subId: string, folderId: string | null) => {
    clearMessages()
    const nth = (latestMove.current.get(subId) ?? 0) + 1
    latestMove.current.set(subId, nth)
    const ok = await moveSubscriptionFolder(subId, folderId).catch(() => false)
    if (!ok && latestMove.current.get(subId) === nth) setError('Move did not save. Try again.')
    if (ok) await reload({ subscriptionId: subId, folder: folders.find((f) => f.id === folderId) ?? null })
  }
```

**Failure mode** — With `f3` selected and `f1` (`Alpha`, 3 unread) in `News`:
- Move: user picks `Tech` (PATCH 1, server applies `tech`, response delayed) then picks `Top level` (PATCH 2, server applies `null`, responds first). Sidebar moves `Alpha` to `Unsorted`. When PATCH 1 responds late, `ManageFeedsPanel` refreshes and keeps `Alpha` at `Top level`, while `reload` passes `{ subscriptionId: 's1', folder: { id: 'tech', name: 'Tech' } }` to `onChanged`, moving `Alpha` into `Tech` in the sidebar.
- Rename: user saves `First` (PATCH 1, server applies `First`, response delayed) then edits the open input to `Second` and saves (PATCH 2, server applies `Second`, responds first). Sidebar shows `Second`. When PATCH 1 responds late, `ManageFeedsPanel` shows `Second`, while `reload` passes `{ subscriptionId: 's1', title: 'First' }` to `onChanged`, reverting the sidebar row to `First`.

**Recommended fix** — Return the freshly loaded `{ subs, folders }` from `refresh()` when `read === latestRead.current` (else `null`), track `latestRename` per `subId` just like `latestMove`, and when a mutation finishes after a newer one for the same `subId` (`!isLatest`), reconcile the sidebar from the server's actual state returned by `refresh()` instead of pushing the superseded request's local `edit` (and avoid closing an open rename input or raising a stale error for a superseded rename):

```diff
--- a/src/app/_frontend/ManageFeedsPanel.tsx
+++ b/src/app/_frontend/ManageFeedsPanel.tsx
@@ -80,7 +80,7 @@ export function ManageFeedsPanel({ embedded = false, onChanged }: { embedded?: b
   const [refreshNotice, setRefreshNotice] = useState<string | null>(null)
 
   const latestRead = useRef(0)
-  const refresh = async () => {
+  const refresh = async (): Promise<{ subs: Sub[]; folders: FolderOption[] } | null> => {
     const read = ++latestRead.current
     setLoadFailed(false)
     try {
@@ -93,23 +93,26 @@ export function ManageFeedsPanel({ embedded = false, onChanged }: { embedded?: b
       ])
       if (subsRes.status === 401 || subsRes.status === 403) {
         window.location.href = '/login'
-        return
+        return null
       }
       // An error body has no `docs`, so reading it would show an empty list.
       if (!subsRes.ok || !foldersRes.ok) throw new Error('a feed list read was refused')
       const subsJson = await subsRes.json()
       const foldersJson = await foldersRes.json()
-      if (read !== latestRead.current) return
-      setSubs(subsJson?.docs ?? [])
-      setFolders(foldersJson?.docs ?? [])
+      if (read !== latestRead.current) return null
+      const nextSubs: Sub[] = subsJson?.docs ?? []
+      const nextFolders: FolderOption[] = foldersJson?.docs ?? []
+      setSubs(nextSubs)
+      setFolders(nextFolders)
       const byFeed = new Map<string, number>()
       for (const folder of unreadJson?.folders ?? []) {
         for (const feed of folder.feeds ?? []) byFeed.set(feed.feedId, feed.unreadCount)
       }
       setUnreadByFeed(unreadJson ? byFeed : null)
       setLoaded(true)
+      return { subs: nextSubs, folders: nextFolders }
     } catch {
       if (read === latestRead.current) setLoadFailed(true)
+      return null
     }
   }
 
@@ -131,27 +134,47 @@ export function ManageFeedsPanel({ embedded = false, onChanged }: { embedded?: b
   // A dropped request rejects, and to the person that is the same failure as a
   // refused one. It is caught here and not in `feedManageActions`: the reader's
   // folder Undo needs the rejection to tell the two apart.
+  const latestRename = useRef(new Map<string, number>())
   const rename = async (subId: string, title: string) => {
     clearMessages()
+    const nth = (latestRename.current.get(subId) ?? 0) + 1
+    latestRename.current.set(subId, nth)
     const ok = await renameSubscription(subId, title).catch(() => false)
+    const isLatest = latestRename.current.get(subId) === nth
     if (!ok) {
-      setError('Rename did not save. Try again.')
+      if (isLatest) setError('Rename did not save. Try again.')
       return
     }
-    setRenamingId((open) => (open === subId ? null : open))
+    if (isLatest) setRenamingId((open) => (open === subId ? null : open))
     const sub = subs.find((s) => s.id === subId)
-    await reload(sub && { subscriptionId: subId, title: displayTitle({ ...sub, title: title.trim() }) })
+    if (isLatest) {
+      await reload(sub && { subscriptionId: subId, title: displayTitle({ ...sub, title: title.trim() }) })
+      return
+    }
+    const fresh = await refresh()
+    const current = fresh?.subs.find((s) => s.id === subId)
+    if (current) onChanged?.({ subscriptionId: subId, title: displayTitle(current) })
   }
 
   const latestMove = useRef(new Map<string, number>())
   const move = async (subId: string, folderId: string | null) => {
     clearMessages()
     const nth = (latestMove.current.get(subId) ?? 0) + 1
     latestMove.current.set(subId, nth)
     const ok = await moveSubscriptionFolder(subId, folderId).catch(() => false)
-    if (!ok && latestMove.current.get(subId) === nth) setError('Move did not save. Try again.')
-    if (ok) await reload({ subscriptionId: subId, folder: folders.find((f) => f.id === folderId) ?? null })
+    const isLatest = latestMove.current.get(subId) === nth
+    if (!ok && isLatest) setError('Move did not save. Try again.')
+    if (!ok) return
+    if (isLatest) {
+      await reload({ subscriptionId: subId, folder: folders.find((f) => f.id === folderId) ?? null })
+      return
+    }
+    const fresh = await refresh()
+    const current = fresh?.subs.find((s) => s.id === subId)
+    if (current) {
+      const currentFolderId = folderIdOf(current)
+      onChanged?.({ subscriptionId: subId, folder: fresh!.folders.find((f) => f.id === currentFolderId) ?? null })
+    }
   }
```

**Remediation brief**
- **Design intent:** `ManageFeedsPanel` reports saved edits to its embedded host (`ReaderPage`) via `onChanged(edit)` before `refresh()` so sequential edits whose panel reloads stall still paint in order, while concurrent overlapping `move` and `rename` requests for the same `subId` are allowed to overlap on the wire. When a superseded request (`!isLatest`) resolves, it must never overwrite the sidebar with its stale intent; reconciling from the winning `refresh()` snapshot handles both response-reordering (PATCH 2 won on the server) and server-side reordering or a later failure (PATCH 1 won on the server while PATCH 2 failed or landed first). If `refresh()` itself fails in the `!isLatest` branch, `refresh()` sets `loadFailed(true)` (exposing the panel's Try again alert) and returns `null`, leaving the sidebar on the newer intent rather than applying stale data.
- **Full surface:** `src/app/_frontend/ManageFeedsPanel.tsx:83-155` (`refresh`, `rename`, `move`). `unsubscribe` (`ManageFeedsPanel.tsx:180-192`) is already serialized per subscription via `leaving.current`. `doRefresh` (`ManageFeedsPanel.tsx:157-178`) passes no `FeedEdit`.
- **Must preserve:**
  - `src/app/_frontend/ManageFeedsPanel.test.tsx` (34 tests), specifically `two actions that overlap` (`lines 307-388`): overlapping `move` calls MUST still issue two concurrent `fetch` requests (do not client-queue them), an older failed move must stay silent after a newer move succeeds, a failed move on another feed must still alert, and an older rename saving on feed 1 must leave feed 2's open rename input untouched.
  - `src/app/_frontend/readerManageFeeds.test.tsx` (10 tests), specifically `ends on the last of two edits when the panel reads after the first come in late` (`lines 167-180`), where `isLatest` is `true` for both sequential moves and `onChanged` fires before `refresh()`.
  - `src/app/_frontend/feeds.tsx` standalone usage (omits `onChanged`).
- **Do not touch:** `src/app/_frontend/ManageFeedsPanel.tsx:180-192` (`unsubscribe` already deduplicates via `leaving.current`) and `src/app/_frontend/ManageFeedsPanel.tsx:119-124` (`reload` must keep calling `onChanged?.(edit)` before `await refresh()` for `isLatest` edits).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-132/repro/review-2.vitest.config.ts --root . docs/reviews/riverbed-132/repro/out-of-order-patch-responses.repro.test.tsx` (fails 2/2 now; must pass 2/2 after fix).

---

### 2. Moving a feed from `ManageFeedsPanel` into an empty folder renamed in the sidebar reverts that folder's name in the sidebar — MEDIUM
- **Location:** `src/app/_frontend/reader.tsx:2447`
- **Attribution:** Introduced by `e0b5912` (`riverbed#132 Manage Feeds reads counts and its own fields alone, and the sidebar shows its edits with a feed or folder selected`). Verified via `git show bc6cbd3ae:src/app/_frontend/reader.tsx | grep -n showFeedEdit` (absent on `$BASE`) and `git log --oneline --reverse -S'showFeedEdit' bc6cbd3ae..HEAD`.
- **Real-world trigger:** On `/reader` with a feed or folder selected (e.g. `/reader?feed=<id>` or `/reader?folder=<id>`), the user owns an empty folder (e.g. `Work`, which lives only in `allFolders` and not in `folders`). The user opens Manage Feeds (`embedded`), where the sidebar remains visible beside the panel. `ManageFeedsPanel` caches `Work` from its mount-time `/api/folders` read. The user renames `Work` to `Projects` in the sidebar (`renameFolder` updates `allFolders` to `Projects`), then moves a feed into that folder using Manage Feeds' dropdown. `ManageFeedsPanel` emits `{ subscriptionId, folder: { id: 'empty1', name: 'Work' } }`, and `showFeedEdit` passes stale `edit.folder.name` (`Work`) into `withFeedMoved`. Because `empty1` was absent from `folders`, `withFeedMoved` creates a new `FolderRow` named `Work` in `folders`, which causes `mergedFolders` (`reader.tsx:4054-4066`) to ignore `allFolders`'s `Projects` entry. Even after `loadFolders()` returns `Projects` and Manage Feeds itself refreshes to `Projects`, the sidebar stays reverted to `Work` (and re-sorted under `W`) until the user switches back to All or reloads. Severity tops out at MEDIUM as a view-inconsistency defect with a direct real user path.

**Evidence** (`src/app/_frontend/reader.tsx:2443-2451`):
```ts
    setFolders((prev) => {
      if ('title' in edit) return withFeedTitle(prev, subscriptionId, edit.title)
      const next =
        'folder' in edit
          ? withFeedMoved(prev, subscriptionId, edit.folder?.id ?? null, edit.folder?.name ?? '')
          : withoutFeed(prev, subscriptionId)
      // Unsorted is no folder of its own, so it goes with its last feed.
      return next.filter((f) => f.folderId !== null || f.feeds.length > 0)
    })
```

**Failure mode** — On `/reader?feed=f3` with empty folder `empty1` (`Work`): opening Manage Feeds, renaming `Work` -> `Projects` in the sidebar, and moving `Alpha` (`s1`) into `empty1` via Manage Feeds leaves the sidebar rendering `{ News: ['Beta'], Tech: ['Gamma'], Work: ['Alpha'] }` instead of `{ News: ['Beta'], Projects: ['Alpha'], Tech: ['Gamma'] }`.

**Recommended fix** — Mirror `allFolders` into `allFoldersRef` beside `allFolders` (`reader.tsx:850`) and resolve the target folder's live name in `showFeedEdit` via `folderNameOf(prev, allFoldersRef.current, edit.folder.id) || edit.folder.name`, matching `moveFeed` (`reader.tsx:2238`) while keeping `edit.folder.name` as fallback for a folder created in another tab that is not yet in `allFolders`:

```diff
--- a/src/app/_frontend/reader.tsx
+++ b/src/app/_frontend/reader.tsx
@@ -848,6 +848,8 @@ function ReaderPage() {
   // still needs to appear as a move-to destination. `renamingSubId` is the
   // subscription currently in inline rename mode.
   const [allFolders, setAllFolders] = useState<FolderOption[]>(initialFolders)
+  const allFoldersRef = useRef<FolderOption[]>(allFolders)
+  allFoldersRef.current = allFolders
   // Step 5 (AC 13): the inline Add Feed dialog, opened from the sidebar.
   const [addFeedOpen, setAddFeedOpen] = useState(false)
@@ -2441,10 +2443,12 @@ function ReaderPage() {
       removeFeedRows(edit.leftFeedId)
     }
     setFolders((prev) => {
       if ('title' in edit) return withFeedTitle(prev, subscriptionId, edit.title)
+      const targetName =
+        'folder' in edit && edit.folder ? folderNameOf(prev, allFoldersRef.current, edit.folder.id) || edit.folder.name : ''
       const next =
         'folder' in edit
-          ? withFeedMoved(prev, subscriptionId, edit.folder?.id ?? null, edit.folder?.name ?? '')
+          ? withFeedMoved(prev, subscriptionId, edit.folder?.id ?? null, targetName)
           : withoutFeed(prev, subscriptionId)
       // Unsorted is no folder of its own, so it goes with its last feed.
       return next.filter((f) => f.folderId !== null || f.feeds.length > 0)
```

**Remediation brief**
- **Design intent:** `ReaderPage` holds empty folders in `allFolders` and non-empty folders in `folders`, combining them in `mergedFolders` (`reader.tsx:4054-4066`) where `folders` takes precedence over `allFolders` for any `folderId` present in `folders`. When `withFeedMoved` promotes an empty folder into `folders`, it must seed `folderName` from `ReaderPage`'s live folder stores (`folderNameOf(prev, allFoldersRef.current, id)`) before falling back to `ManageFeedsPanel`'s cached `edit.folder.name` (which still covers folders created in another tab). Reading `allFoldersRef.current` rather than the render closure `allFolders` also stays fresh if the sidebar folder rename finishes while the Manage Feeds move PATCH is already in flight.
- **Full surface:** `src/app/_frontend/reader.tsx:850` (`allFolders` + new `allFoldersRef`) and `src/app/_frontend/reader.tsx:2443-2451` (`showFeedEdit`). Symmetric pair `moveFeed` (`reader.tsx:2238`) already uses `folderNameOf(folders, allFolders, folderId)`.
- **Must preserve:**
  - `src/app/_frontend/readerManageFeeds.test.tsx` (10 tests), including moving a feed into an empty folder, into Unsorted (`edit.folder === null`), and into a folder created outside `ReaderPage`'s initial `allFolders` (falls back to `edit.folder.name`).
  - `src/app/_frontend/reader/sidebarTree.test.ts` (25 tests).
- **Do not touch:** `src/app/_frontend/reader.tsx:4054-4066` (`mergedFolders` precedence) and `src/app/_frontend/reader/sidebarTree.ts:81-107` (`withFeedMoved`).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-132/repro/review-2.vitest.config.ts --root . docs/reviews/riverbed-132/repro/stale-empty-folder-name.repro.test.tsx` (fails 1/1 now; must pass 1/1 after fix).

---

### 3. Unsubscribing the currently selected feed from `ManageFeedsPanel` fires a redundant `/app-reader/unread?feed=<deleted>` read — LOW
- **Location:** `src/app/_frontend/reader.tsx:2440` and `src/app/_frontend/reader.tsx:5358-5362`
- **Attribution:** Introduced by `e0b5912` (`riverbed#132 Manage Feeds reads counts and its own fields alone, and the sidebar shows its edits with a feed or folder selected`). Verified via `git show bc6cbd3ae:src/app/_frontend/reader.tsx` (on `$BASE`, `ManageFeedsPanel`'s `onChanged` did not call `setSelectedFeed(null)`).
- **Real-world trigger:** On `/reader?feed=<id>`, the user opens Manage Feeds and unsubscribes from that same selected feed. `showFeedEdit` calls `setSelectedFeed(null)` without clearing `selectedFeedRef.current`, and `onChanged` immediately invokes `fireLoadUnread()` on the next line. `loadUnread()` reads `selectedFeedRef.current` (still `<id>`) and sends `GET /app-reader/unread?feed=<id>` for the deleted feed; on the very next commit, `useEffect([selectedFeed, selectedFolder])` (`reader.tsx:2570-2579`) sends `GET /app-reader/unread` (All), incrementing `loadSeqRef` and guaranteeing the first request's answer is discarded. Rated LOW because the UI still converges cleanly to All with no wrong state shown; the impact is one wasted server read per selected-feed unsubscribe.

**Evidence** (`src/app/_frontend/reader.tsx:2437-2442,5358-5362`):
```ts
    if ('leftFeedId' in edit) {
      const leaving = foldersRef.current.flatMap((f) => f.feeds).find((x) => x.subscriptionId === subscriptionId)
      if (leaving) setTotalUnread((t) => Math.max(0, t - leaving.unreadCount))
      if (selectedFeedRef.current === edit.leftFeedId) setSelectedFeed(null)
      removeFeedRows(edit.leftFeedId)
    }
```
```tsx
          onChanged={(edit) => {
            if (edit) showFeedEdit(edit)
            fireLoadUnread()
            void loadFolders()
          }}
```

**Failure mode** — Unsubscribing `f3` while viewing `/reader?feed=f3` issues `['/app-reader/unread?feed=f3', '/app-reader/unread?feed=f3', '/app-reader/unread']` (mount read, then a redundant `?feed=f3` read after delete, then All) instead of `['/app-reader/unread?feed=f3', '/app-reader/unread']`.

**Recommended fix** — Update `selectedFeedRef.current` synchronously inside `showFeedEdit` when clearing the selected feed, and skip `fireLoadUnread()` in `onChanged` when `loaded` is `true` and the scope change itself will trigger `useEffect([selectedFeed, selectedFolder])`:

```diff
--- a/src/app/_frontend/reader.tsx
+++ b/src/app/_frontend/reader.tsx
@@ -2437,7 +2437,10 @@ function ReaderPage() {
     if ('leftFeedId' in edit) {
       const leaving = foldersRef.current.flatMap((f) => f.feeds).find((x) => x.subscriptionId === subscriptionId)
       if (leaving) setTotalUnread((t) => Math.max(0, t - leaving.unreadCount))
-      if (selectedFeedRef.current === edit.leftFeedId) setSelectedFeed(null)
+      if (selectedFeedRef.current === edit.leftFeedId) {
+        selectedFeedRef.current = null
+        setSelectedFeed(null)
+      }
       removeFeedRows(edit.leftFeedId)
     }
     setFolders((prev) => {
@@ -5356,8 +5359,9 @@ function ReaderPage() {
         <ManageFeedsPanel
           embedded
           onChanged={(edit) => {
+            const leavingSelected = Boolean(edit && 'leftFeedId' in edit && selectedFeedRef.current === edit.leftFeedId)
             if (edit) showFeedEdit(edit)
-            fireLoadUnread()
+            if (!leavingSelected || !loaded) fireLoadUnread()
             void loadFolders()
           }}
         />
```

**Remediation brief**
- **Design intent:** `useEffect([selectedFeed, selectedFolder])` (`reader.tsx:2570-2579`) already calls `loadUnreadQuietly({ dropRead: true })` whenever `selectedFeed` changes after `loaded` is `true`. Skipping `fireLoadUnread()` when `leavingSelected && loaded` removes the redundant `?feed=<deleted>` read, while keeping `!loaded` and clearing `selectedFeedRef.current` synchronously ensures that an unsubscribe before the initial mount load settles still reloads All rather than the deleted feed.
- **Full surface:** `src/app/_frontend/reader.tsx:2440` (`showFeedEdit`) and `src/app/_frontend/reader.tsx:5358-5362` (`<ManageFeedsPanel onChanged>`).
- **Must preserve:**
  - `src/app/_frontend/readerManageFeeds.test.tsx` (10 tests), specifically `goes back to All when the selected feed is the one that was left` (`lines 181-186`) and `with a feed selected` (`lines 128-149`, asserting 2 list reads for edits to a non-selected feed).
- **Do not touch:** `src/app/_frontend/reader.tsx:2414-2426` (the sidebar's own `unsubscribe` handler awaits `loadUnread()` to surface `manageNote` on failure and is pre-existing outside this branch's diff).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-132/repro/review-2.vitest.config.ts --root . docs/reviews/riverbed-132/repro/deleted-feed-list-read.repro.test.tsx` (fails 1/1 now; must pass 1/1 after fix).

## Reviewed and Dismissed

- held: Attack 1 (`src/app/app-reader.unread.ts:21-23` and `src/lib/unreadSummary.ts:572-601`, `?counts=only` parity across edge inputs), executed against `GET /app-reader/unread?counts=only&feed=...&folder=...` with `seededFrom` floors, undated items, 0-unread feeds, failing/throttled feeds, and a dangling subscription; response matched the full unscoped read's `{ ok, folders, totalUnread }`, omitted `items`/`cursor`/`windowFloor`/`scoped`, and ran 0 `items` finds.
- held: Attack 2 (`src/app/app-reader.unread.ts:21`, non-`'only'` `counts` params), executed `?counts=false`, `?counts=true`, `?counts=ONLY`, and `?counts=`; all returned the full unread list with `items`, `cursor`, and `windowFloor`.
- held: Attack 3 (`src/lib/unreadSummary.ts:508-510,597-600`, `countsOnly` failure paths), executed `computeUnreadSummary({ countsOnly: true })` with `readActedItemIds` rejecting while feeds exist (propagated rejection), while `subscriptions` rejected first (0 unhandled rejections), and while `subscriptions` returned empty (returned empty counts with 0 unhandled rejections).
- held: Attack 4 (`src/lib/unreadSummary.ts:226-260,597-600`, non-Mongo `payload.count` fallback), executed `GET /app-reader/unread?counts=only` with `mongo: false`; returned identical counts to the Mongo aggregation path with 0 `items` finds.
- held: Attack 8 (`src/app/_frontend/ManageFeedsPanel.tsx:86-155`, failure paths and fallback title), executed in jsdom on `ReaderPage` + `ManageFeedsPanel`; a 500 on `move` did not mutate the sidebar, a 500 on `?counts=only` still rendered all feeds with no panel count badges, and a whitespace-only rename cleared the override and fell back to `feed.url` in the sidebar.
- held: Attack 9 (`src/app/_frontend/reader.tsx:2435-2452` and `src/app/_frontend/reader/sidebarTree.ts:109-114`, removing last Unsorted feed), executed in jsdom on `/reader?feed=f3`; unsubscribing the only Unsorted feed removed the Unsorted group from the sidebar and decremented `totalUnread` accurately.
- cleared: `src/app/_frontend/ManageFeedsPanel.tsx:35-36` (`populate[domains]` with production `s3Storage`), `@payloadcms/plugin-cloud-storage`'s `getStorageLocationSelect` is registered as `Domains.select` whenever `s3Storage` is enabled, and `payload/dist/collections/dataloader.js:57-73` calls `payload.find` which invokes `resolveSelect` (`find.js:40`), automatically adding `filename`, `prefix`, `_objectKey`, and `_stored` whenever `url: true` is selected.
- cleared: `src/app/_frontend/readerServerAdapter.ts:329-332` (`fetchAllFolders`), `git grep fetchAllFolders src/` confirms the sole runtime caller (`src/app/_frontend/reader.tsx:1969-1974`) reads only `id` and `name`, and `readerServerAdapter.test.ts` verifies `HttpError` rejection semantics.
- cleared: `src/lib/unreadSummary.ts:498-601` (`computeUnreadSummary` concurrency and caller contract), per-request read-only queries hold no shared mutable state and the overload signatures preserve `UnreadSummary` for all existing callers.
- cleared: `CLAUDE.md` `void` policy, `.claude/rules/no-test-database.md`, and issue #132 folder-rename scope; changed lines introduce no expression-position `void` or `eslint-disable`, both new test files carry `WHAT THIS CANNOT OBSERVE.` comments naming covering gates, and Nick's scope comment on `nick-vogel/riverbed#132` explicitly keeps the full list read on folder rename.
- not run: live Playwright and MongoDB gates (`gate-manage-feeds`, `gate-favicons`, `gate-reader-unread`, `gate-feed-health`, `gate-reddit-manage-state`, `gate-folders`, `gate-folder-kebab`, `gate-optimistic-feeds`, `gate-fetch-status`), skipped because this adversarial pass does not start dev server or database infrastructure.

## Verdict

**Not ready to merge as-is.** Three breaks proved by execution:

- **CRITICAL:** 0
- **HIGH:** 0
- **MEDIUM:** 2 (merge blockers: Findings 1 and 2)
- **LOW:** 1 (follow-up: Finding 3)

## Remediation — 2026-12-31

Nick's decision for this round replaces both recommended fixes: the part that painted Manage Feeds edits into the reader's sidebar is taken out, with no request tracking and no name lookup.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `1c4c7ad` riverbed#132 pre-PR review 2 findings 1 and 2: Manage Feeds no longer paints its edits into the sidebar | `pnpm exec vitest run --config docs/reviews/riverbed-132/repro/review-2.vitest.config.ts --root .` fails with the same assertions and received values on this branch and on `bc6cbd3`, so the branch adds no difference | 0 (3 lines are main's, restored) | proved by execution |
| 2 (MEDIUM) | `1c4c7ad`, the same removal | the same command and comparison | 0 | proved by execution |
| 3 (LOW) | none of its own | the code it describes went with `1c4c7ad`; the reader's reads are those of main | 0 | gone with the removal |

The repros stay red on purpose: they assert that the sidebar follows an edit, which main does not do either. `git diff origin/main -- src/app/_frontend/reader.tsx src/app/_frontend/reader/sidebarTree.ts` is empty.

`394be49` adds two assertions to `scripts/gate-manage-feeds.mjs`. Taking out the field list for a subscription's folder, or for the reader's folder list, failed no check before it.

## Approach decisions

- Sidebar after a Manage Feeds edit with a feed or folder selected: left as on main, stale until the next read of All. It is older than this branch and gets its own issue.
- `onChanged` from Manage Feeds: main's contract, called after the panel's own reload with the id of the feed that was left, or with nothing.
