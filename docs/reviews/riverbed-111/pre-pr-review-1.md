# Pre-PR review: riverbed#111 Put a swiped article back on Undo without reading the whole list

**Branch:** `riverbed-111-undo-no-reload` vs `origin/main` (merge-base `583bf35c8faceded51f2907718fdec8a04cb1cab`, `Merge pull request #106 from nick-vogel/riverbed-87-keep-read-rows`)
**Reviewed at:** HEAD `fdffa7cf27594918398ac6a88718bae1556ff870` (`riverbed#111 Put a swiped article back on Undo without reading the whole list`), clean working tree (0 uncommitted files, 0 untracked files before writing this doc and its repros), 3 files total, +409 / −26
**Reviewed against:** `nick-vogel/riverbed#111` ("Undo on a swipe reloads the whole list to bring one row back"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, global review rules, and prior Approach decisions in `docs/reviews/riverbed-87/pre-pr-review-5.md`
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Working surface & commit range | `git diff --stat` / `--name-status` / `git log --oneline` from `583bf35c8faceded51f2907718fdec8a04cb1cab` to `fdffa7cf27594918398ac6a88718bae1556ff870` | Clean tree before doc write; 3 files (`scripts/gate-swipe-feedback.mjs`, `src/app/_frontend/reader.tsx`, `src/app/_frontend/readerKeepRead.test.tsx`), +409 / −26, 1 branch commit |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | **Pass** (0 errors) |
| Typed lint & `void` / `eslint-disable` policy | `pnpm lint` (`eslint .`) + filtered added-line diff scan over `src/` and `scripts/` | **Pass** (0 lint errors; 1 expression-position `void` addition at `reader.tsx:3463` carries its same-line reason comment; 0 `eslint-disable` additions) |
| CI source gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs` | **Pass** (all 3 exit 0) |
| Reader unit & DOM suites | `pnpm exec vitest run src/app/_frontend/readerKeepRead.test.tsx src/app/_frontend/readerReload.test.ts src/app/_frontend/readerListRender.test.tsx src/app/_frontend/readerPage.test.tsx src/app/_frontend/readerRemoval.test.ts` | **Pass** (5 files, 193 tests, exit 0) |
| Full unit & DOM test suite | `pnpm exec vitest run --reporter=dot` | **Pass** (166 files, 2,379 tests, exit 0) |
| Phase 5 candidate repros | Executed against `HEAD` and preserved in `docs/reviews/riverbed-111/repro/review-1.repro.test.tsx` (`pnpm exec vitest run --config docs/reviews/riverbed-111/repro/review-1.vitest.config.ts --root .`) | Confirmed 3 **MEDIUM** defects (9/9 repro cases fail red on their exact assertions) |
| Test tautology audit (Phase 4.5) | Manual inspection of all 20 added test cases in `src/app/_frontend/readerKeepRead.test.tsx` against `git show 583bf35:...`; full base-checkout Vitest execution via `git worktree add` not run per non-Claude reviewer rules | **Pass with gaps noted** (0 removal tests, 0 vacuous tautologies; 6 tests green at `$BASE` guard the reload-stays and left-feed gates; 2 tests omit assertions that Findings 1 and 2 expose) |
| Live Mongo / Playwright browser gates (`scripts/gate-swipe-feedback.mjs`, `scripts/gate-retirement.mjs`, etc.) | Not run locally (requires running lane dev server with `ALLOW_LOOPBACK_FETCH=1`, Mailpit, and MongoDB) | Not run locally; must be confirmed green in the lane before opening/merging the PR |

**Overall:** The core happy-path change works cleanly: `undoSwipe` restores the swiped row immediately through `replaceItems` and `restoreRemovedRow` with zero `/app-reader/unread` calls, handles single-row refusal, scroll preservation, keyboard selection handoff, two-in-a-row Undos, and sonner's 200 ms re-raise window via `undo-${itemId}`. Three **MEDIUM** defects were proved by execution across real mobile/reader paths: (1) a refused swipe followed by a refused Undo rolls back to the failed swipe's unconfirmed `readAt`, causing `undoSwipe` to remove the still-unread article when the reload also fails and leaving it dimmed (plus wrong counts in a scoped view) when reload succeeds; (2) Undoing a swipe for an unsubscribed feed bumps `totalUnread` (permanently in a feed/folder view) and puts the row back when the unsubscribe happened in a scoped view or its reload failed; and (3) `undoSwipe`'s fallback reload refreshes only the scoped list in a feed/folder view, leaving sidebar and header counts permanently wrong after an overlapping `All` list read. Fix the 3 **MEDIUM** findings and confirm the live browser gates in the lane before opening the PR.

## Approach decisions

- **Immediate swipe-Undo placement (`undoSwipe`):** restores the row held by the toast closure synchronously via `restoreRemovedRow(itemsRef.current, [item], item.id, false)` and `replaceItems(next, { refresh: false, restored: item.id })` whenever no list read is open and the feed is still subscribed (`fdffa7c`).
- **Refused Undo error toast id:** `mark`'s `onError` uses `undo-${itemId}` for `action === 'undo'` rather than `mark-${itemId}` so sonner's 200 ms post-dismiss drop window for the swipe toast does not swallow the refusal error (`fdffa7c`).
- **Chained `mark` rollback baseline:** `mark` uses `mutate`'s `snapshot` / `baseline` (mirroring `optimisticMutation.ts:48-53` and `renameFeed` / `moveFeed`) advanced only on a confirmed server `ok` response, so a failed follow-up mark never rolls back to an unconfirmed optimistic state from an earlier failed mark (added by Finding 1 below).
- **Unsubscribed-feed sidebar and count hygiene:** `adjustUnreadCount` honours its documented no-op when the feed is absent from `foldersRef.current`, and `removeFeedRows` evicts the unsubscribed feed from `foldersRef.current`, `folders`, and `totalUnread` synchronously before its early return (added by Finding 2 below).
- **Scoped count reconciliation on fallback reload:** when `undoSwipe` falls back to reloading the list while scoped to a feed or folder, it refreshes sidebar counts via `loadCounts(atSeq)` alongside `loadUnreadQuietly`, mirroring `reloadListAndCounts` (`reader.tsx:1639-1665`) (added by Finding 3 below).
- **Chained `mark`, as built:** the accepted read state moves on from the outcome `mutate` resolves, not inside `send`, so `isOk` keeps the only definition of success (`02e5f52`).
- **Left feed, as built:** `removeFeedRows` takes the count off through `adjustUnreadCount`, as `markAllInScope` does, then drops the feed from `foldersRef` and `folders` (`759dac3`).
- **Late counts, as built, still open:** `loadCounts(atSeq)` drops an answer only when All is on screen. The briefed guard (any newer list read) loses the counts when a running feed add reads the open feed again. See Open 1 to 3 below before changing it (`67de42d`).

## Confirmed Issues

### 1. A swipe and Undo that both fail remove the unread article on a failed reload, leave it dimmed after reload, and leave scoped counts off by one — MEDIUM
- **Location:** `src/app/_frontend/reader.tsx:3183-3209`, `src/app/_frontend/reader.tsx:3289-3326` (`mark`), and `src/app/_frontend/reader.tsx:3423-3426` (`undoSwipe`)
- **Attribution:** **Introduced** for removing the still-unread row when the fallback reload also fails (`git show 583bf35:src/app/_frontend/reader.tsx` lines 3417–3424 never called `removeItems` on Undo failure; `fdffa7c` added `removeItems([item.id])` in `undoSwipe` at `:3423-3426`). **Pre-existing, exposed** for the dimmed row and stale scoped counts after reload (`git show 583bf35:src/app/_frontend/reader.tsx` lines 3280–3289 already rolled `mark` back to `priorReadAt` instead of the chain's last confirmed state; `#111`'s new test at `readerKeepRead.test.tsx:1136` targets this exact case but does not assert `isDimmed('a2') === false`, failed reload, or scoped counts).
- **Real-world trigger:** On a brief server outage or loss of connectivity on mobile, the user swipes an article left (request in flight) and taps Undo before the swipe fails. Both `POST /app-items/mark` requests fail (500 / network error). Because the server is still unreachable, `undoSwipe`'s fallback `loadUnreadQuietly` also fails and the article — which was never marked read on the server — disappears from the unread list while counts drop by one. If connectivity returns in time for `loadUnreadQuietly`, the article reappears in `All` dimmed with a "Mark unread" control; in a single feed or folder view, it reappears dimmed AND the sidebar/header counts stay permanently off by `-1`.

**Evidence** — `src/app/_frontend/reader.tsx:3192-3193`, `:3289-3300`, and `:3423-3426`:
```ts
        const wasRead = Boolean(stateByIdRef.current[itemId]?.readAt)
        priorReadAt = stateByIdRef.current[itemId]?.readAt ?? null
```
```ts
      rollback: () => {
        if (markedFeedId && countDelta !== 0) adjustUnreadCount(markedFeedId, -countDelta)
        const putReadStateBack = (prev: typeof stateById) =>
          prev[itemId]?.readAt === optimisticReadAt ? { ...prev, [itemId]: { readAt: priorReadAt } } : prev
        stateByIdRef.current = putReadStateBack(stateByIdRef.current)
        setStateById(putReadStateBack)
```
```ts
    if (!ok && stateByIdRef.current[item.id]?.readAt && !staysWhenRead(item)) {
      if (selectedIdRef.current === item.id) advanceSelectionPastRemoved(item.id)
      removeItems([item.id])
    }
```

**Failure mode** — `mark('a2', 'read')` starts the key's mutation chain from unread (`readAt: null`) and applies `optimisticReadAt = T1`, count `-1`. Clicking Undo queues `mark('a2', 'undo')`, whose `apply` captures `priorReadAt = T1` (the unconfirmed optimistic stamp) and applies `optimisticReadAt = null`, count `+1`. When `read` fails, `optimisticMutation.ts:340` skips its rollback as superseded (`appliedSeq > call.seq`), and `finishExit` restores the row. When `undo` then also fails, it is not superseded, so its `rollback` restores `stateById['a2'] = { readAt: T1 }` and applies `adjustUnreadCount(feedId, -1)`. Immediately afterwards, `undoSwipe` sees `!ok && stateByIdRef.current['a2']?.readAt && !staysWhenRead(a2)` and calls `removeItems(['a2'])`. Proved by execution in `docs/reviews/riverbed-111/repro/review-1.repro.test.tsx`:
- `Finding 1a` (failed reload): `mounted().slice(0, 4)` returns `['a0', 'a1', 'a3', 'a4']` (`a2` dropped).
- `Finding 1b` (`All`, ok reload): `isDimmed('a2')` returns `true` (renders "Mark unread").
- `Finding 1c` (`Outlet 1`, ok reload): `isDimmed('a2')` returns `true` and `counts()` returns `{ all: 35, feeds: [17, 18], header: 17 }`.

**Recommended fix** — Track the chain's last server-confirmed `readAt` in a per-item ref (`markChainRef`) initialized via `mutate`'s `snapshot`, advanced in `send` only when the server accepts the mark for the still-active chain, and consumed by `rollback(baseline)`:
```diff
+  const markChainRef = useRef(new Map<string, { readAt: string | null }>())
```
In `mark` (`src/app/_frontend/reader.tsx:3175-3330`):
```diff
     let badgedJustMarked = false
     let unbadgedJustMarked = false
+    let chain: { readAt: string | null } | undefined
 
-    return await mutatorRef.current!.mutate({
+    const outcome = await mutatorRef.current!.mutate({
       key,
       intent,
+      snapshot: () => {
+        const box = { readAt: stateByIdRef.current[itemId]?.readAt ?? null }
+        markChainRef.current.set(itemId, box)
+        return box
+      },
       apply: () => {
+        chain = markChainRef.current.get(itemId)
         const wasRead = Boolean(stateByIdRef.current[itemId]?.readAt)
         priorReadAt = stateByIdRef.current[itemId]?.readAt ?? null
         markedFeedId =
           itemsRef.current.find((i) => i.id === itemId)?.feedId ??
           (openItem?.id === itemId ? openItem.feedId : feedId)
 
         countDelta = markCountDelta(wasRead, action)
         if (markedFeedId && countDelta !== 0) adjustUnreadCount(markedFeedId, countDelta)
 
         optimisticReadAt = action === 'read' ? new Date().toISOString() : null
+        stateByIdRef.current = { ...stateByIdRef.current, [itemId]: { readAt: optimisticReadAt } }
         setStateById((prev) => ({ ...prev, [itemId]: { readAt: optimisticReadAt } }))
```
```diff
-      rollback: () => {
-        if (markedFeedId && countDelta !== 0) adjustUnreadCount(markedFeedId, -countDelta)
+      rollback: (baseline) => {
+        if (baseline && markChainRef.current.get(itemId) === baseline) markChainRef.current.delete(itemId)
+        const confirmedReadAt = baseline ? baseline.readAt : priorReadAt
+        const rollbackDelta = (optimisticReadAt ? 1 : 0) - (confirmedReadAt ? 1 : 0)
+        if (markedFeedId && rollbackDelta !== 0) adjustUnreadCount(markedFeedId, rollbackDelta)
 
         const putReadStateBack = (prev: typeof stateById) =>
-          prev[itemId]?.readAt === optimisticReadAt ? { ...prev, [itemId]: { readAt: priorReadAt } } : prev
+          prev[itemId]?.readAt === optimisticReadAt ? { ...prev, [itemId]: { readAt: confirmedReadAt } } : prev
         stateByIdRef.current = putReadStateBack(stateByIdRef.current)
         setStateById(putReadStateBack)
 
         if (deferredRemoval) pendingSheetRemovalRef.current.delete(itemId)
         if (badgedJustMarked) {
           setJustMarked((prev) => {
             const next = new Set(prev)
             next.delete(itemId)
             return next
           })
         }
 
-        if (unbadgedJustMarked) setJustMarked((prev) => new Set(prev).add(itemId))
+        if (unbadgedJustMarked && confirmedReadAt) setJustMarked((prev) => new Set(prev).add(itemId))
 
         if (removedFrom) putRowBack(removedFrom, itemId, genAtApply)
       },
-      send: () => sendMark(itemId, action),
+      send: async () => {
+        const res = await sendMark(itemId, action)
+        const accepted =
+          res === true ||
+          (Boolean(res) && (typeof res !== 'object' || !('ok' in res) || Boolean((res as { ok: unknown }).ok)))
+        if (accepted && chain && markChainRef.current.get(itemId) === chain) chain.readAt = optimisticReadAt
+        return res
+      },
       onError: () => {
```
And right after `await mutatorRef.current!.mutate(...)` closes (`src/app/_frontend/reader.tsx:3355`):
```diff
       },
     })
+    if (chain && mutatorRef.current!.pending(key) === 0 && markChainRef.current.get(itemId) === chain) {
+      markChainRef.current.delete(itemId)
+    }
+    return outcome
   }
```

**Remediation brief**
- **Design intent:** Same-key marks serialize through `mutatorRef` (`optimisticMutation.ts`). When an earlier mark in a chain fails and is superseded by a queued mark, the queued mark's `apply` saw an unconfirmed optimistic `readAt`. Storing a mutable `{ readAt }` box in `snapshot` (created once per idle→busy transition), advancing `box.readAt` inside `send` only when the server accepts the mark AND `markChainRef.current.get(itemId) === box` (guarding against a late timed-out response after `MUTATION_TIMEOUT_MS`), and rolling back `stateById`, `adjustUnreadCount`, and `unbadgedJustMarked` against `baseline.readAt` ensures a failed tail always lands on the last server-confirmed state. Updating `stateByIdRef.current` synchronously in `apply` keeps same-tick callers consistent with `rollback`. If `send` rejects or times out, `chain.readAt` stays untouched and the `pending(key) === 0` cleanup keeps `markChainRef` bounded.
- **Full surface:** `src/app/_frontend/reader.tsx:3160-3355` (`mark` and `markChainRef` declaration beside `mutatorRef`), plus strengthening `src/app/_frontend/readerKeepRead.test.tsx:1136` to assert `expect(isDimmed('a2')).toBe(false)`. No change needed in `optimisticMutation.ts` or `demo.tsx` (in-memory adapter does not fail).
- **Must preserve:** Single-mark read failure rollback (`optimisticMutation.test.ts`, `readerPage.test.tsx`); single refused Undo removal and count rollback (`readerKeepRead.test.tsx:943`); swipe succeeding followed by Undo failing still removes the row and restores read state (`box.readAt` advances to `T1` when the swipe succeeds); failed inline Undo / Mark unread on an accepted auto-read still restores `justMarked` (`readerKeepRead.test.tsx:783`); `Undo` refusal superseded by a second `Undo` keeps the row (`readerKeepRead.test.tsx:979`).
- **Do not touch:** Do not remove `undoSwipe`'s `if (!ok && stateByIdRef.current[item.id]?.readAt && !staysWhenRead(item))` check (still required when the swipe succeeded and the Undo failed), and do not alter `optimisticMutation.ts`'s `baseline` contract tested by `optimisticMutation.test.ts`.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-111/repro/review-1.vitest.config.ts --root . -t "Finding 1"` (`Finding 1a`, `Finding 1b`, and `Finding 1c` fail red now and must all pass after the fix).

### 2. Undoing a swipe for an unsubscribed feed bumps `All` unread count (permanently in a feed or folder view) and reinserts the row when the unsubscribe did not refresh `folders` — MEDIUM
- **Location:** `src/app/_frontend/reader.tsx:1357-1366` (`adjustUnreadCount`), `src/app/_frontend/reader.tsx:2408-2413` (`removeFeedRows`), and `src/app/_frontend/reader.tsx:3413-3416` (`undoSwipe`)
- **Attribution:** **Introduced** for the `All` count bump (`git show 583bf35:src/app/_frontend/reader.tsx` lines 3151 and 3188 had no `feedId` parameter on `mark`, so Undo on a removed row never called `adjustUnreadCount`; `fdffa7c` added `feedId?: string` and passed `item.feedId` unconditionally from `undoSwipe` even when `placeNow` is false). **Pre-existing, exposed** for `removeFeedRows` leaving an unsubscribed feed inside `foldersRef.current` when `unsubscribe`'s follow-up `loadUnread()` is scoped or fails (`fdffa7c` relies on `foldersRef.current.some(...)` in `undoSwipe:3413` to decide `placeNow` and skip reload).
- **Real-world trigger:** The user swipes an article from Feed 1, unsubscribes from Feed 1 (via Manage feeds or the sidebar) within the 4-second toast window, and taps Undo on the toast:
  - In `All`: `All` count jumps from `18` to `19` while the only remaining feed (`Outlet 2`) has `18` (and stays `19` if the follow-up reload fails).
  - After selecting `Outlet 2` (or any folder): `All` stays permanently stuck at `19` because `undoSwipe`'s scoped `loadUnreadQuietly` carries no `totalUnread`.
  - If the user unsubscribed from Feed 1 while viewing `Outlet 2` (zero network errors!) or when `unsubscribe`'s follow-up `loadUnread()` failed, `foldersRef.current` still contains Feed 1, so `undoSwipe` computes `placeNow = true`, skips the reload, puts Feed 1's article back into `items`, and leaves Feed 1 and its counts in the sidebar.

**Evidence** — `src/app/_frontend/reader.tsx:1357-1366`, `:2408-2413`, and `:3413-3415`:
```ts
  // ... A no-op if the feed isn't in view.
  const adjustUnreadCount = (feedId: string, delta: number) => {
    setFolders((prev) =>
      prev.map((f) => {
        if (!f.feeds.some((x) => x.feedId === feedId)) return f
        const feeds = f.feeds.map((x) => (x.feedId === feedId ? { ...x, unreadCount: Math.max(0, x.unreadCount + delta) } : x))
        return { ...f, feeds, folderUnread: feeds.reduce((sum, x) => sum + x.unreadCount, 0) }
      }),
    )
    setTotalUnread((t) => Math.max(0, t + delta))
  }
```
```ts
  const removeFeedRows = (feedId: string) => {
    for (const [id, row] of heldBackRef.current) if (row.feedId === feedId) heldBackRef.current.delete(id)
    const next = itemsRef.current.filter((i) => i.feedId !== feedId)
    if (next.length === itemsRef.current.length) return
    replaceItems(next, { refresh: false })
  }
```
```ts
    const placeNow = !listReadOpenRef.current && foldersRef.current.some((f) => f.feeds.some((x) => x.feedId === item.feedId))
    const undone = mark(item.id, 'undo', 'manual', item.feedId)
```

**Failure mode** — `adjustUnreadCount` skips `folders` when `feedId` is absent but unconditionally runs `setTotalUnread((t) => Math.max(0, t + delta))`, contradicting its own comment (`"A no-op if the feed isn't in view"`). Separately, `removeFeedRows` evicts `heldBackRef` and `items` but leaves `foldersRef.current` and `folders` untouched; when the unsubscribe's follow-up `loadUnread` is scoped (returns no `folders`) or fails, `foldersRef.current` still holds the unsubscribed feed, defeating `undoSwipe`'s `placeNow` check. Proved by execution in `docs/reviews/riverbed-111/repro/review-1.repro.test.tsx`:
- `Finding 2a` (`All`, in-flight): `counts()` returns `{ all: 19, feeds: [18], header: 19 }` instead of `{ all: 18, feeds: [18], header: 18 }`.
- `Finding 2b` (`Outlet 2`, settled): `counts()` returns `{ all: 19, feeds: [18], header: 18 }` permanently.
- `Finding 2c` (unsubscribe reload failed): `card('a2')` is mounted back in `All`.
- `Finding 2d` (unsubscribe while viewing `Outlet 2`, zero failures): `counts()` returns `{ all: 36, feeds: [18, 18], header: 18 }` and `listReads === 0`.

**Recommended fix** — Make `adjustUnreadCount` a genuine no-op when `feedId` is not in `foldersRef.current`, and evict the unsubscribed feed from `foldersRef.current`, `folders`, and `totalUnread` synchronously inside `removeFeedRows` (before its early return):
```diff
   const adjustUnreadCount = (feedId: string, delta: number) => {
+    if (!foldersRef.current.some((f) => f.feeds.some((x) => x.feedId === feedId))) return
     setFolders((prev) =>
       prev.map((f) => {
         if (!f.feeds.some((x) => x.feedId === feedId)) return f
         const feeds = f.feeds.map((x) => (x.feedId === feedId ? { ...x, unreadCount: Math.max(0, x.unreadCount + delta) } : x))
         return { ...f, feeds, folderUnread: feeds.reduce((sum, x) => sum + x.unreadCount, 0) }
       }),
     )
     setTotalUnread((t) => Math.max(0, t + delta))
   }
```
```diff
   const removeFeedRows = (feedId: string) => {
     for (const [id, row] of heldBackRef.current) if (row.feedId === feedId) heldBackRef.current.delete(id)
+    const removed = foldersRef.current.flatMap((f) => f.feeds).find((x) => x.feedId === feedId)
+    if (removed) {
+      const nextFolders = foldersRef.current
+        .map((f) => {
+          if (!f.feeds.some((x) => x.feedId === feedId)) return f
+          const feeds = f.feeds.filter((x) => x.feedId !== feedId)
+          return { ...f, feeds, folderUnread: feeds.reduce((sum, x) => sum + x.unreadCount, 0) }
+        })
+        .filter((f) => f.folderId !== null || f.feeds.length > 0)
+      foldersRef.current = nextFolders
+      setFolders(nextFolders)
+      if (removed.unreadCount > 0) setTotalUnread((t) => Math.max(0, t - removed.unreadCount))
+    }
     const next = itemsRef.current.filter((i) => i.feedId !== feedId)
     if (next.length === itemsRef.current.length) return
     replaceItems(next, { refresh: false })
   }
```

**Remediation brief**
- **Design intent:** Both unsubscribe surfaces (`unsubscribe` at `:2415` and `ManageFeedsPanel`'s `onChanged` at `:5344`) call `removeFeedRows(feedId)` only after `unsubscribeFeed` has succeeded on the server. Updating `foldersRef.current`, `folders`, and `totalUnread` synchronously inside `removeFeedRows` (before its early return when no rows of that feed are mounted) keeps the sidebar, `totalUnread`, and `undoSwipe`'s `placeNow` gate accurate even when the follow-up `loadUnread` is scoped or fails. Guarding `adjustUnreadCount` on `foldersRef.current` honours its documented invariant and prevents both Undo and late rollbacks for an unsubscribed feed from corrupting `totalUnread`. If the follow-up `loadUnread` succeeds in `All`, its server `sorted` tree and `totalUnread` overwrite identically; if it fails, local state already matches the committed unsubscribe.
- **Full surface:** `src/app/_frontend/reader.tsx:1357-1366` (`adjustUnreadCount`) and `src/app/_frontend/reader.tsx:2408-2413` (`removeFeedRows`, already called by both unsubscribe surfaces at `:2422` and `:5345`), plus strengthening `src/app/_frontend/readerKeepRead.test.tsx:1147` to assert `counts()`.
- **Must preserve:** Named empty folders remain in `folders` (`f.folderId !== null || f.feeds.length > 0`, matching `ReaderSidebar.tsx:642`); `removeFeedRows` still evicts `heldBackRef` before its early return (`readerKeepRead.test.tsx:808`); `adjustUnreadCount` still moves counts for every subscribed feed in `All`, feed, and folder scopes (`readerKeepRead.test.tsx:1013`, `readerPage.test.tsx`).
- **Do not touch:** Do not remove `undoSwipe`'s `foldersRef.current.some(...)` check in `placeNow` (still needed when a feed is removed in another tab and a list read updates `foldersRef`).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-111/repro/review-1.vitest.config.ts --root . -t "Finding 2"` (`Finding 2a`, `Finding 2b`, `Finding 2c`, and `Finding 2d` fail red now and must all pass after the fix).

### 3. In a feed or folder view, `undoSwipe`'s fallback reload refreshes only the scoped list and leaves sidebar and header counts permanently wrong after an overlapping `All` read — MEDIUM
- **Location:** `src/app/_frontend/reader.tsx:3427` (`undoSwipe`) and `src/app/_frontend/reader.tsx:1639-1647` (`loadCounts`)
- **Attribution:** **Introduced** for the overlapping-swipe `+1` drift (`Finding 3a`: on `$BASE` `583bf35`, `mark(item.id, 'undo')` accepted no `feedId` and left counts at `36/18/18` once `a2` was absent from `Outlet 1`; `fdffa7c` passes `item.feedId`, bumping counts to `37/19/19`, while its fallback reload calls scoped `loadUnreadQuietly` which returns no `folders` or `totalUnread`). **Pre-existing, exposed** for the overlapping-Undo `-1` drift (`Finding 3b`: counts stay permanently at `35/17/17`), where `#111`'s acceptance criteria and `undoSwipe`'s JSDoc explicitly rely on the fallback reload to fix counts when a list read overlapped.
- **Real-world trigger:** While an `All` list read (a running feed-add/OPML-import poll or a Refresh) overlaps a swipe or an Undo, the user switches to a single feed (e.g. `Outlet 1`) or folder before the Undo completes. `undoSwipe` correctly detects `!swipeIsClean()` or `seq !== loadSeqRef.current` and runs `loadUnreadQuietly({ restored: item.id })`, which fetches `/app-reader/unread?feed=feed-1` (`scoped: true`, no `folders`, no `totalUnread`). The restored article appears in the feed list, but the sidebar and header unread counts stay permanently off by `+1` or `-1` until the user returns to `All`.

**Evidence** — `src/app/_frontend/reader.tsx:3427`:
```ts
    if (!placeNow || seq !== loadSeqRef.current || !swipeIsClean()) await loadUnreadQuietly({ restored: item.id })
```
Compared with the existing in-repo precedent in the same file (`src/app/_frontend/reader.tsx:1638-1663`):
```ts
  // The sidebar counts alone, for a scoped view: its own list read carries none.
  const loadCounts = async () => {
    const page = await fetchUnread({ feed: null, folder: null })
```

**Failure mode** — A scoped `/app-reader/unread` response omits `folders` and `totalUnread` (`reader.tsx:1231-1235`), so `loadUnreadQuietly` updates `items` without reconciling `folders` or `totalUnread`. Proved by execution in `docs/reviews/riverbed-111/repro/review-1.repro.test.tsx`:
- `Finding 3a` (`All` list read answered without swipe, user switches to `Outlet 1`, clicks Undo): `counts()` stays permanently at `{ all: 37, feeds: [19, 18], header: 19 }` instead of `{ all: 36, feeds: [18, 18], header: 18 }`.
- `Finding 3b` (Undo in `All`, list read misses it, user switches to `Outlet 1` before Undo settles): `counts()` stays permanently at `{ all: 35, feeds: [17, 18], header: 17 }` instead of `{ all: 36, feeds: [18, 18], header: 18 }`.

**Recommended fix** — Reuse `loadCounts` (with an optional `atSeq` guard so a late counts response cannot overwrite a newer list read) whenever `undoSwipe`'s fallback reload runs in a scoped view:
```diff
-  const loadCounts = async () => {
+  const loadCounts = async (atSeq?: number) => {
     const page = await fetchUnread({ feed: null, folder: null })
     if (!page?.folders) throw new Error('the unread counts did not arrive')
+    if (atSeq !== undefined && atSeq !== loadSeqRef.current) return
     const sorted = sortFolders(page.folders)
     setFolders(sorted)
     foldersRef.current = sorted
     setTotalUnread(page.totalUnread ?? 0)
     dismissStaleListNotices()
   }
```
```diff
-    if (!placeNow || seq !== loadSeqRef.current || !swipeIsClean()) await loadUnreadQuietly({ restored: item.id })
+    if (!placeNow || seq !== loadSeqRef.current || !swipeIsClean()) {
+      const reload = loadUnreadQuietly({ restored: item.id })
+      if (selectedFeedRef.current || selectedFolderRef.current) {
+        const countSeq = loadSeqRef.current
+        await Promise.all([
+          reload,
+          loadCounts(countSeq).catch((err) => console.error('loadCounts failed', err)),
+        ])
+      } else {
+        await reload
+      }
+    }
```

**Remediation brief**
- **Design intent:** Mirror `reloadListAndCounts` (`reader.tsx:1651-1665`): a scoped `loadUnread` returns no `folders` or `totalUnread`, so whenever `undoSwipe` takes its fallback reload path while a feed or folder is selected, it must also refresh counts via `loadCounts`. Calling `loadUnreadQuietly` first increments `loadSeqRef.current` synchronously; passing that `countSeq` to `loadCounts(countSeq)` lets both requests run in parallel while dropping `loadCounts`'s answer if a newer `loadUnread` starts before it settles. If `loadCounts` fails, the catch logs it (matching `loadUnreadQuietly`) without losing the list update from `reload`, and the next unscoped load or Refresh reconciles counts. In `All` scope, `loadCounts` does not run at all (preserving the 1-request fallback in `All` and the 0-request happy path).
- **Full surface:** `src/app/_frontend/reader.tsx:1639-1647` (`loadCounts`) and `src/app/_frontend/reader.tsx:3427` (`undoSwipe`).
- **Must preserve:** `reloadListAndCounts` (`reader.tsx:1651-1671`, which calls `loadCounts()` with no argument, pinned by `readerPage.test.tsx`); `All`-scope overlapping-read test expecting exactly one fallback read (`readerKeepRead.test.tsx:1054`, `expect(lists).toHaveLength(open + 2)`); single-feed open-read test (`readerKeepRead.test.tsx:1064`, whose `for (const answer of lists)` loop resolves both parallel requests); happy-path zero-list-reads tests (`readerKeepRead.test.tsx:926`, `943`, `996`, `1013` and `scripts/gate-swipe-feedback.mjs:1785`).
- **Do not touch:** Do not call `loadCounts` on the clean non-reload path (that would violate `#111`'s goal of avoiding `/app-reader/unread` on clean Undo), and do not make `loadCounts()` silently return without checking `atSeq !== undefined` (which would break `reloadListAndCounts`'s retry loop).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-111/repro/review-1.vitest.config.ts --root . -t "Finding 3"` (`Finding 3a` and `Finding 3b` fail red now and must both pass after the fix).

### 4. Comment hygiene — LOW (aggregated)
- `src/app/_frontend/reader.tsx:4255-4264` — `So there are exactly two callers, because a MARK removes a row in exactly two places... Two places, two ticks, two functions, one rule.` → update to note the third caller (`undoSwipe` at `:3424`, which advances only when the refused row is the currently selected row).

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `undoSwipe` happy-path placement & scroll anchoring (`reader.tsx:3411-3420`) — cleared: `restoreRemovedRow(itemsRef.current, [item], item.id, false)` splices the row in `compareUnreadOrder` order; `replaceItems(next, { refresh: false, restored: item.id })` reuses `#87`'s `placeAfterReload` rule (keeping the restored row on screen when it lands directly above the held row, adding rows above to `putAboveRef`, and keeping `itemsRef.current` / `visibleItemsRef.current` synchronous on both flush and non-flush paths).
- Refused Undo mid-exit when the swipe succeeded (`reader.tsx:3423-3426` + `finishExit:4648`) — cleared: if `transitionend` already finished, `exitingRef` was deleted and `undoSwipe` removes the row; if `transitionend` has not finished yet, `staysWhenRead` is true (`exitingRef.has(item.id)`) so `undoSwipe` defers to `finishExit`, which then sees `readAt` set and removes the row cleanly when the slide ends.
- `toast.error` id split for `action === 'undo'` (`reader.tsx:3344-3345`) — cleared: pressing Undo closes `mark-${itemId}`, and sonner 2.0.7 drops a new toast with that same id for 200 ms; using `undo-${itemId}` avoids the drop without affecting any existing `mark-${itemId}` merge test (`touchAutoDismiss.test.ts` and `readerPage.test.tsx` pass).
- Rapid double-click on Undo (`reader.tsx:3415`, `optimisticMutation.ts:182-183`) — cleared: identical `'undo:manual'` intent coalesces onto the first promise; `restoreRemovedRow` no-ops on the second call when already present; `advanceSelectionPastRemoved` and `removeItems` are idempotent if both continuations see `!ok`.
- `listReadOpenRef` lifecycle (`reader.tsx:559, 1243, 1258, 1302`) — cleared: set on `loadUnread` start and cleared on both `.then` and `.catch` gated on `seq === loadSeqRef.current`, matching `dropReadRef`'s ownership rule from `#87` (`aa4caf6`); a failed read clears `listReadOpenRef` cleanly (`readerKeepRead.test.tsx:1116`).
- `src/app/_frontend/demo.tsx:868-878` (`whole-surface-of-a-change` check) — cleared: `/demo` runs off an in-memory fixture adapter with no network round trip or 324 KB list fetch; `CLAUDE.md` trap #6 confirms `demo.tsx` owns its own copy separately from `reader.tsx`.
- `scripts/gate-swipe-feedback.mjs:1719-1812` — cleared: `ITEM_COUNT = 45` keeps `scope-strip-count` mounted (`unread > 0`); `markMode = 'pass'` before `releaseAll()` in `AC 6 (before)` prevents parking the queued Undo; `await sleep(50)` in the refused-Undo block intentionally releases the 500 inside sonner's 200 ms dismissal window so the `undo-${itemId}` fix is genuinely exercised; `p5.off('request', countListReads)` cleans up the listener.
- Pre-existing `removeItems` non-flush `itemsRef.current` staleness at `scrollTop <= 0` (`reader.tsx:4441-4444`) — already documented as Finding 1 (LOW) in `docs/reviews/riverbed-87/pre-pr-review-5.md`; not re-filed here.

## Minor / nits

- `src/app/_frontend/reader.tsx:3463` — `onClick: () => { void undoSwipe(item, () => clean) }` satisfies `CLAUDE.md`'s `void` policy with its same-line comment; other toast action handlers in `reader.tsx` (`:1688`, `:1727`, `:2011`, `:2322`) use `asVoidHandler(...)` so an unexpected synchronous throw is also logged rather than becoming an unhandled rejection.
- `scripts/gate-swipe-feedback.mjs:1798-1801` — waiting for `held.length >= 1` (with a short poll cap under 150 ms) before `releaseAll()` would avoid a rare slow-machine flake where `releaseAll()` runs before Playwright's `page.route` receives the Undo POST, while still staying inside sonner's 200 ms close window.

## Test quality

- **Tests added / modified since `$BASE` (`583bf35`):** 20 test cases across 18 `it` / `it.each` blocks in `src/app/_frontend/readerKeepRead.test.tsx:864-1159`, plus updated `AC 6` and refused-Undo assertions in `scripts/gate-swipe-feedback.mjs:1719-1812`.
- **Green against `$BASE` (assert nothing new):** 0 vacuous tautologies and 0 removal tests. Six tests pass at `$BASE` because `$BASE` always reloaded unconditionally (or never placed before the server answered): the two `keeps the article when a list read from before the Undo answers before/after` cases (`:1047`), `counts right when a list read answered without the swipe` (`:1088`), `counts right when a list read came and went while the swipe was on its way` (`:1103`), `keeps the article when the server refused the swipe and then the Undo` (`:1136`), and `does not bring back an article of a feed that was left since` (`:1147`). Each guards a real branch of `#111` that fails if its guard is removed; keep all six.
- **Assertion gaps found:** `readerKeepRead.test.tsx:1136` omits `expect(isDimmed('a2')).toBe(false)` (and scoped/failed-reload variants, see Finding 1); `readerKeepRead.test.tsx:1147` omits `counts()` (see Finding 2). Full base-checkout Vitest execution via `git worktree add` was not run per non-Claude reviewer rules. `readerKeepRead.test.tsx` retains its `WHAT THIS CANNOT OBSERVE` block per `.claude/rules/no-test-database.md`.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (166 files / 2,379 tests), `gate-emdash-oracle.mjs`, `gate-module-boundary.mjs`, and `gate-capture-consumers.mjs` all pass. Confirm live `scripts/gate-swipe-feedback.mjs` and `scripts/gate-retirement.mjs` pass in the lane after remediating Findings 1–3.
- **Commit hygiene:** Commit `docs/reviews/riverbed-111/pre-pr-review-1.md` and `docs/reviews/riverbed-111/repro/review-1.{repro.test.tsx,vitest.config.ts}` with subject `riverbed#111 pre-PR review 1`.
- **Likely reviewer asks:** Confirmation that live `scripts/gate-swipe-feedback.mjs` (both `AC 6` paths and the refused-Undo 200 ms sonner window) passed against a running lane server and MongoDB.

## Verdict

**Not ready** to open a PR.

**Merge gate:**
- **Must fix before PR:** Findings **1 (MEDIUM)**, **2 (MEDIUM)**, and **3 (MEDIUM)**, plus live lane confirmation of `scripts/gate-swipe-feedback.mjs` and `scripts/gate-retirement.mjs`.
- **Optional / follow-up:** Finding **4 (LOW, comment hygiene)**.

## Remediation — 2026-12-30

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `02e5f52` a refused swipe and a refused Undo left an unread article read | red→green: `pnpm exec vitest run src/app/_frontend/readerKeepRead.test.tsx`, and repro `-t "Finding 1"` | 1 | half-fixed (the inline Undo in a longer chain); introduced: Open 4 |
| 2 (MEDIUM) | `759dac3` Undo counted and brought back an article of a feed that was left | red→green: same file, and repro `-t "Finding 2"` | 0 | half-fixed (Manage feeds waits for its own reload first) |
| 3 (MEDIUM) | `67de42d` the reload after Undo left the counts wrong in one feed or folder | red→green: same file, and repro `-t "Finding 3"` | 2 (one in a test) | half-fixed; introduced: Open 1 to 3 and the early notice |
| 4 (LOW) | skipped | none | none | deferred: outside this pass |

Checks at `67de42d`: the 9 repro cases, the full unit suite (166 files, 2,390 tests), `pnpm typecheck` and `pnpm lint` pass. So do `gate-refresh-read`, `gate-swipe-feedback`, `gate-retirement`, `gate-optimistic-mark`, `gate-optimistic-feeds`, `gate-manage-feeds` and `gate-fetch-status`, run in this lane.

The verify pass reported more than 2 introduced defects, so the round stopped there with no rework.

### Known regressions, deferred

Open 1 to 4 are cases in `repro/review-1.repro.test.tsx`, run with `pnpm exec vitest run --config docs/reviews/riverbed-111/repro/review-1.vitest.config.ts --root . -t "Open"`. All 4 fail at `67de42d`. All are left because of the tripwire.

- **Open 1:** a swipe made while Undo's counts are on their way is lost from the counts. In `67de42d`, verdict "late counts erase a newer swipe". Before this pass the same case showed the same wrong counts. The briefed guard fails it too.
- **Open 2:** late counts replace those of a newer All read once another feed is open. Introduced by `67de42d`, verdict "late counts replace those of a newer All read". It passed before this pass and passes with the briefed guard.
- **Open 3:** late counts bring back a feed that was left since. In `67de42d`, verdict "late counts put a left feed back in the sidebar". It failed before this pass too, with other wrong counts. It passes with the briefed guard.
- **Open 4:** a save accepted between two refused marks is counted as unread. Introduced by `02e5f52`, verdict "a save accepted mid-chain is undone". It passed before this pass.
- **Not run, read from the code only:** `loadCounts` clears the "list could not reload" notice even when the list read beside it failed. Introduced by `67de42d`, verdict "the 'list could not reload' notice can be dismissed too early".

### Open, not regressions (read from the code only)

- Finding 1: Undo on an article read by scrolling, then the same article scrolled past or marked read again, both refused: the article stays read with no inline Undo, and the next list read drops it.
- Finding 2: `ManageFeedsPanel` reports the left feed only after its own reload, so an Undo in that window still puts the article back until the reload ends. A refused mark can also bring back a left feed's row, because `removeFeedRows` does not move `listGenRef`.
- Finding 3: when the fallback starts in All and a feed is opened before it answers, that answer is dropped and the counts stay one off.

### Rework briefs

- None: no rework was done. The verifier's suggestion for Open 1 to 3 is one counter for the counts, moved by each server tree, each local count change and each left feed. `loadCounts` drops an answer older than a server tree and reads again after a local change. For Open 4 it is that an accepted save also moves the accepted read state in `markChainRef`. Neither suggestion was tried.
