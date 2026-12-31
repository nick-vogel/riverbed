# Pre-PR review: riverbed#111 Put a swiped article back on Undo without reading the whole list (re-check of review 1)

**Branch:** `riverbed-111-undo-no-reload` vs `origin/main` (merge-base `583bf35c8faceded51f2907718fdec8a04cb1cab`, `Merge pull request #106 from nick-vogel/riverbed-87-keep-read-rows`)
**Reviewed at:** HEAD `06584974ebc61cf0f498d9cdb9cbc73ce328eed8` (`riverbed#111 pre-PR review 1: record the fix pass and its open cases`), clean working tree (0 uncommitted files, 0 untracked files before writing this doc and its repros)
**Re-checked doc:** `docs/reviews/riverbed-111/pre-pr-review-1.md` (added at `ccf44f14e295f26a7ec518ba9dc8249a51dd91fb`, `riverbed#111 pre-PR review 1`)
**Scope (fix commits):** 3 commits matching `pre-PR review 1 finding` (`+204 / −13` across `src/app/_frontend/reader.tsx` and `src/app/_frontend/readerKeepRead.test.tsx`):
- `02e5f529f6fd1630cedecfca3645dfc2fc077bed` — `riverbed#111 pre-PR review 1 finding 1: a refused swipe and a refused Undo left an unread article read`
- `759dac3c1c6577e03404e01298f75816aaaa869b` — `riverbed#111 pre-PR review 1 finding 2: Undo counted and brought back an article of a feed that was left`
- `67de42d64b978627fc0208aa6475e4a9c352b503` — `riverbed#111 pre-PR review 1 finding 3: the reload after Undo left the counts wrong in one feed or folder`
(Matches the remediation closure table in `docs/reviews/riverbed-111/pre-pr-review-1.md` exactly.)
**Reviewed against:** `docs/reviews/riverbed-111/pre-pr-review-1.md` (Findings 1–4, Approach decisions, and Remediation section), `CLAUDE.md`, and `~/.claude/docs/review/recheck.md`
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Fix-commit surface | `git log --reverse --format='%H %s' ccf44f1..HEAD --grep "pre-PR review 1 finding"` + `git show` on `02e5f52`, `759dac3`, `67de42d` | Clean tree before doc write; 3 fix commits (`+204 / −13` in `reader.tsx` and `readerKeepRead.test.tsx`), matching `pre-pr-review-1.md`'s closure table |
| Typecheck & typed lint | `pnpm typecheck` (`tsc --noEmit`), `pnpm lint` (`eslint .`) | **Pass** (0 type errors, 0 lint errors, 0 new `void` or `eslint-disable` additions in `ccf44f1..HEAD`) |
| CI source gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs` | **Pass** (all 3 exit 0) |
| Existing suites touching changed files | `pnpm exec vitest run src/app/_frontend/readerKeepRead.test.tsx src/app/_frontend/readerReload.test.ts src/app/_frontend/readerListRender.test.tsx src/app/_frontend/readerPage.test.tsx src/app/_frontend/readerRemoval.test.ts` and `src/app/_frontend/reader/optimisticMutation.test.ts` | **Pass** (6 files, 246 tests, exit 0) |
| Prior review 1 repros (Findings 1–3) | `pnpm exec vitest run --config docs/reviews/riverbed-111/repro/review-1.vitest.config.ts --root . -t "Finding"` | **Pass** (9/9 repro cases pass on HEAD) |
| Prior review 1 open cases (Open 1–4) on HEAD vs parent commit | Executed `review-1.repro.test.tsx -t "Open"` against HEAD (`0658497`) and against `git show 67de42d^:src/app/_frontend/reader.tsx` / `02e5f52^:src/app/_frontend/reader.tsx` via `mktemp -d` override | **4/4 fail on HEAD**; on parent commits: `Open 2`, `Open 3` **pass on `67de42d^` (`759dac3`)**, `Open 4` **passes on `02e5f52^` (`ccf44f1`)**, `Open 1` fails on `67de42d^` (but its clean-swipe variant passes on `67de42d^` and fails on HEAD) |
| New regression probes on HEAD vs parent commit | Executed in `mktemp -d` against `67de42d^`, `02e5f52^`, and HEAD; confirmed regressions preserved in `docs/reviews/riverbed-111/repro/review-2.repro.test.tsx` (`pnpm exec vitest run --config docs/reviews/riverbed-111/repro/review-2.vitest.config.ts --root .`) | Proved **2 additional regressions** of `67de42d` (clean-swipe variant of `Open 1`, and premature dismissal of stale-list notice); proved scroll-read inline-Undo 2-mark chain is **not** a regression (`02e5f52^` failed worse); proved named-folder unsubscribe passes |
| Live Mongo / Playwright browser gates | Not re-run in this re-check (no new code commits since `67de42d`, where the remediation table recorded all 7 reader browser gates passing in this lane) | Must re-run in this lane after fixing Findings 1–3 below |

**Overall:** All three **MEDIUM** findings from `pre-pr-review-1.md` are closed on their stated failures and pass all 9 preserved repros plus all 13 added regression tests. However, two of the fix commits introduced three **MEDIUM** regressions, all proved by execution to pass on the fix commit's parent and fail on `HEAD`: (1) `67de42d`'s `allIsShown` guard in `loadCounts` allows late counts to overwrite a newer `All` read after switching to a feed, erase an in-flight swipe from counts, and resurrect an unsubscribed feed in the sidebar; (2) `67de42d`'s parallel `loadCounts` call in `undoSwipe` dismisses the persistent `"list could not reload"` recovery notice even when the scoped list reload beside it failed; and (3) `02e5f52`'s `markChainRef` baseline ignores an accepted save mid-chain so a later refused mark rolls the saved article back to unread in the counts and read state. Fix these 3 **MEDIUM** regressions and re-run the lane browser gates before opening the PR.

## Prior-review closure

- **Fully closed (3 of 4):**
  - **Review 1 Finding 1 (MEDIUM)** — Closed by `02e5f52` (all 3 repros `Finding 1a–1c` and 5 new tests pass), but `02e5f52` introduced **Finding 3 (MEDIUM)** below.
  - **Review 1 Finding 2 (MEDIUM)** — Closed by `759dac3` (all 4 repros `Finding 2a–2d`, 3 new tests, and a named-folder unsubscribe check pass), with zero regressions introduced.
  - **Review 1 Finding 3 (MEDIUM)** — Closed by `67de42d` (both repros `Finding 3a–3b` and 5 new tests pass), but `67de42d` introduced **Findings 1 and 2 (MEDIUM)** below.
- **Partially closed (0 of 4):** None.
- **Untouched / deferred (1 of 4):**
  - **Review 1 Finding 4 (LOW, comment hygiene)** — Explicitly skipped in the remediation pass; carried below as **Finding 7 (LOW [outside re-check])**.

## Approach decisions

- **Immediate swipe-Undo placement (`undoSwipe`) & refused Undo toast id (`undo-${itemId}`):** Carried forward unchanged from `fdffa7c` / `pre-pr-review-1.md`.
- **Unsubscribed-feed sidebar and count hygiene (`759dac3`):** `adjustUnreadCount` no-ops when the feed is absent from `foldersRef.current`; `removeFeedRows` deducts the count through `adjustUnreadCount` and evicts the feed from `foldersRef` and `folders` synchronously. Carried forward unchanged.
- **Chained `mark` rollback baseline (`02e5f52`, extended by Finding 3 below):** `mark` records the server-confirmed `{ readAt }` box once per chain in `markChainRef` and advances it from `outcome.ok` after `mutate` resolves (keeping `isOk` as the single success predicate). `runSave` also advances `markChainRef.current.get(itemId).readAt` when an accepted `/app-save` response sets `state.readAt`, because a save is a second server-confirmed writer of the same item's `readAt`.
- **Scoped count reconciliation on fallback reload (`67de42d`, overturned by Findings 1 and 2 below):** Replaces `67de42d`'s `allIsShown` / `atSeq` guard in `loadCounts` with two generation counters: `countsServerGenRef` (incremented whenever a full server sidebar tree lands in `loadUnread` or `loadCounts`) and `countsMutationGenRef` (incremented by `adjustUnreadCount` on non-zero deltas and by `removeFeedRows` when a feed leaves). A guarded `loadCounts` drops its answer if `countsServerGenRef` moved, retries (bounded) if `countsMutationGenRef` moved while it was in flight, and leaves stale-list notice dismissal to `undoSwipe` only after both the scoped list reload and `loadCounts` succeed.

## Confirmed Issues

### 1. Stale `loadCounts` from `undoSwipe` overwrites newer `All` counts, erases swipes made while counts are in flight, and resurrects unsubscribed feeds — MEDIUM
- **Location:** `src/app/_frontend/reader.tsx:552` (`foldersRef`), `src/app/_frontend/reader.tsx:1269` (`loadUnread`), `src/app/_frontend/reader.tsx:1357-1367` (`adjustUnreadCount`), `src/app/_frontend/reader.tsx:1640-1652` (`loadCounts`), `src/app/_frontend/reader.tsx:2412-2425` (`removeFeedRows`), and `src/app/_frontend/reader.tsx:3451-3457` (`undoSwipe`)
- **Attribution:** **Introduced** by `67de42d` (`riverbed#111 pre-PR review 1 finding 3`). Proved by execution on both sides: `Open 2`, `Open 3` (in `review-1.repro.test.tsx`), and `Finding 1 (clean-swipe variant)` (in `review-2.repro.test.tsx`) all **pass** on `67de42d^` (`759dac3`) and **fail** on `HEAD` (`0658497`). (`Open 1` in `review-1.repro.test.tsx` also fails on `HEAD` and is closed by the same fix.)
- **Real-world trigger:** While an `undoSwipe` fallback `loadCounts` request is in flight in a feed or folder view:
  1. The user swipes another article (e.g. `a4`) in that feed — the swipe settles on the server and drops counts by 1, then the older `loadCounts` arrives and restores the pre-swipe counts.
  2. The user clicks `All` (fresh server counts land) and then opens another feed (`Outlet 2`) — `allIsShown` is `false` again, so the older `loadCounts` arrives and overwrites the newer `All` counts.
  3. The user unsubscribes from `Outlet 1` and returns to `Outlet 2` — the older `loadCounts` arrives and writes the pre-unsubscribe `folders` tree back, putting the unsubscribed feed and its unread count back into the sidebar.

**Evidence** — `src/app/_frontend/reader.tsx:1640-1652` and `:3451-3457`:
```ts
  const loadCounts = async (atSeq?: number) => {
    const page = await fetchUnread({ feed: null, folder: null })
    if (!page?.folders) throw new Error('the unread counts did not arrive')
    // A newer read of one feed or folder brings no counts, so it does not make these old. One of All does.
    const allIsShown = !selectedFeedRef.current && !selectedFolderRef.current
    if (atSeq !== undefined && atSeq !== loadSeqRef.current && allIsShown) return
    const sorted = sortFolders(page.folders)
    setFolders(sorted)
    foldersRef.current = sorted
    setTotalUnread(page.totalUnread ?? 0)
    dismissStaleListNotices()
  }
```
```ts
    if (!placeNow || seq !== loadSeqRef.current || !swipeIsClean()) {
      const reload = loadUnreadQuietly({ restored: item.id })
      if (selectedFeedRef.current || selectedFolderRef.current) {
        await loadCounts(loadSeqRef.current).catch((err) => console.error('loadCounts failed', err))
      }
      await reload
    }
```

**Failure mode** — `loadCounts` only drops a stale response when `allIsShown` is `true` at settlement time, ignoring any `All` read that landed before switching back to a scoped view and ignoring every local count adjustment or unsubscribe that occurred while the request was in flight. Proved by execution:
- `review-2.repro.test.tsx` (`Finding 1 (clean-swipe variant)`): **PASS** on `67de42d^` (`759dac3`); on `HEAD`, `counts()` returns `{ all: 36, feeds: [18, 18], header: 18 }` instead of `{ all: 35, feeds: [17, 18], header: 17 }`.
- `review-1.repro.test.tsx` (`Open 1`): on `HEAD`, `counts()` returns `{ all: 36, feeds: [18, 18], header: 18 }` instead of `{ all: 35, feeds: [17, 18], header: 17 }`.
- `review-1.repro.test.tsx` (`Open 2`): **PASS** on `67de42d^` (`759dac3`); on `HEAD`, `counts()` returns `{ all: 36, feeds: [18, 18], header: 18 }` instead of `{ all: 35, feeds: [17, 18], header: 18 }`.
- `review-1.repro.test.tsx` (`Open 3`): **PASS** on `67de42d^` (`759dac3`); on `HEAD`, `counts()` returns `{ all: 36, feeds: [18, 18], header: 18 }` instead of `{ all: 18, feeds: [18], header: 18 }`.

**Recommended fix** — Replace `atSeq` / `allIsShown` with `countsServerGenRef` (bumped whenever a full server tree is applied) and `countsMutationGenRef` (bumped on local count deltas and unsubscribes), so a guarded `loadCounts` drops when a newer server tree landed and re-reads (bounded) when local counts changed while it was in flight:
```diff
   const foldersRef = useRef<FolderRow[]>(folders)
   foldersRef.current = folders
+  const countsServerGenRef = useRef(0)
+  const countsMutationGenRef = useRef(0)
```
In `loadUnread` (`src/app/_frontend/reader.tsx:1269`):
```diff
-        if (sorted) foldersRef.current = sorted
+        if (sorted) {
+          countsServerGenRef.current += 1
+          foldersRef.current = sorted
+        }
```
In `adjustUnreadCount` (`src/app/_frontend/reader.tsx:1357-1360`):
```diff
   const adjustUnreadCount = (feedId: string, delta: number) => {
     if (!foldersRef.current.some((f) => f.feeds.some((x) => x.feedId === feedId))) return
+    if (delta !== 0) countsMutationGenRef.current += 1
     setFolders((prev) =>
```
In `removeFeedRows` (`src/app/_frontend/reader.tsx:2412-2416`):
```diff
   const removeFeedRows = (feedId: string) => {
     const leaving = foldersRef.current.flatMap((f) => f.feeds).find((x) => x.feedId === feedId)
     if (leaving) {
+      countsMutationGenRef.current += 1
       adjustUnreadCount(feedId, -leaving.unreadCount)
```
In `loadCounts` (`src/app/_frontend/reader.tsx:1640-1652`):
```diff
-  const loadCounts = async (atSeq?: number) => {
-    const page = await fetchUnread({ feed: null, folder: null })
-    if (!page?.folders) throw new Error('the unread counts did not arrive')
-    // A newer read of one feed or folder brings no counts, so it does not make these old. One of All does.
-    const allIsShown = !selectedFeedRef.current && !selectedFolderRef.current
-    if (atSeq !== undefined && atSeq !== loadSeqRef.current && allIsShown) return
-    const sorted = sortFolders(page.folders)
-    setFolders(sorted)
-    foldersRef.current = sorted
-    setTotalUnread(page.totalUnread ?? 0)
-    dismissStaleListNotices()
+  const loadCounts = async ({ guarded = false }: { guarded?: boolean } = {}) => {
+    const maxAttempts = guarded ? 3 : 1
+    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
+      const serverGen = countsServerGenRef.current
+      const mutationGen = countsMutationGenRef.current
+      const page = await fetchUnread({ feed: null, folder: null })
+      if (!page?.folders) throw new Error('the unread counts did not arrive')
+      if (guarded && countsServerGenRef.current !== serverGen) return false
+      if (guarded && countsMutationGenRef.current !== mutationGen) continue
+      countsServerGenRef.current += 1
+      const sorted = sortFolders(page.folders)
+      setFolders(sorted)
+      foldersRef.current = sorted
+      setTotalUnread(page.totalUnread ?? 0)
+      dismissStaleListNotices()
+      return true
+    }
+    return false
   }
```
In `undoSwipe` (`src/app/_frontend/reader.tsx:3451-3457`):
```diff
     if (!placeNow || seq !== loadSeqRef.current || !swipeIsClean()) {
       const reload = loadUnreadQuietly({ restored: item.id })
       if (selectedFeedRef.current || selectedFolderRef.current) {
-        await loadCounts(loadSeqRef.current).catch((err) => console.error('loadCounts failed', err))
+        await loadCounts({ guarded: true }).catch((err) => console.error('loadCounts failed', err))
       }
       await reload
     }
```

**Remediation brief**
- **Design intent:** Sidebar counts have two kinds of writers: full server trees (`loadUnread` when `sorted !== null`, and `loadCounts` when it applies `sorted`) and local deltas (`adjustUnreadCount` on non-zero deltas and `removeFeedRows` on a leaving feed, including 0-unread feeds). Scoped `loadUnread` responses carry no `folders` and move neither counter, so a running feed-add poll on the open feed never invalidates `loadCounts`. When a newer server tree lands while a guarded `loadCounts` is in flight, `countsServerGenRef` moves and the older `loadCounts` drops cleanly regardless of which scope is currently shown. When a local mark or unsubscribe happens while a guarded `loadCounts` is in flight, `countsMutationGenRef` moves, so the stale response is discarded and `loadCounts` re-reads (bounded to 3 attempts so rapid continuous swiping cannot loop forever, and dropping without writing stale data if all 3 attempts see concurrent local writes). If a retry fetch fails, the stale earlier response was already discarded, the error is logged by `undoSwipe`'s catch, and local state remains intact until the next `All` read or Refresh.
- **Full surface:** `src/app/_frontend/reader.tsx:552` (ref declarations), `:1269` (`loadUnread`), `:1357-1360` (`adjustUnreadCount`), `:1640-1652` (`loadCounts`), `:2412-2416` (`removeFeedRows`), and `:3451-3457` (`undoSwipe`). Add regression tests in `src/app/_frontend/readerKeepRead.test.tsx` for Open 1 (and its clean-swipe variant), Open 2, and Open 3.
- **Must preserve:** `reloadListAndCounts` (`reader.tsx:1655-1673`, calling `loadCounts()` with default `{ guarded: false }`, pinned by `readerPage.test.tsx`); running feed-add polling the open feed while `loadCounts` is in flight (`readerKeepRead.test.tsx:1161`); newer `All` read dropping late counts (`readerKeepRead.test.tsx:1176`); failed `loadCounts` still showing the restored article and logging `'loadCounts failed'` (`readerKeepRead.test.tsx:1194`); all 9 `Finding 1–3` repros in `review-1.repro.test.tsx`.
- **Do not touch:** Do not gate `loadCounts` on `loadSeqRef.current` (that breaks `readerKeepRead.test.tsx:1161` when a running feed add polls the scoped feed), and do not bypass `countsServerGenRef` in `reloadListAndCounts`'s `loadCounts()` call (bumping it ensures `reloadListAndCounts` also supersedes any older `undoSwipe` `loadCounts`).
- **Proof:** Both commands must fail red now and pass after the fix:
  - `pnpm exec vitest run --config docs/reviews/riverbed-111/repro/review-1.vitest.config.ts --root . -t "Open [123]"`
  - `pnpm exec vitest run --config docs/reviews/riverbed-111/repro/review-2.vitest.config.ts --root . -t "Finding 1"`

### 2. `undoSwipe`'s parallel `loadCounts` dismisses the persistent "list could not reload" notice when the scoped list reload beside it failed — MEDIUM
- **Location:** `src/app/_frontend/reader.tsx:1640-1652` (`loadCounts`) and `src/app/_frontend/reader.tsx:3451-3457` (`undoSwipe`)
- **Attribution:** **Introduced** by `67de42d` (`riverbed#111 pre-PR review 1 finding 3`). Proved by execution on both sides: `Finding 2` in `review-2.repro.test.tsx` **passes** on `67de42d^` (`759dac3`) and **fails** on `HEAD` (`0658497`).
- **Real-world trigger:** After a failed Mark All Read whose reload also failed, the reader displays the persistent (`duration: Infinity`) error notice `"Something went wrong with Mark all read, and the list could not reload."` with its `"Try again"` action (`reader.tsx:1688-1693`). While that notice is standing, the user triggers an `undoSwipe` fallback reload in a scoped feed or folder, and the scoped list read fails while the parallel `loadCounts` call succeeds. `loadCounts` calls `dismissStaleListNotices()`, clearing the persistent error notice and its recovery action even though the scoped list failed to reload.

**Evidence** — `src/app/_frontend/reader.tsx:1650` and `:3451-3457`:
```ts
    setTotalUnread(page.totalUnread ?? 0)
    dismissStaleListNotices()
  }
```
```ts
    if (!placeNow || seq !== loadSeqRef.current || !swipeIsClean()) {
      const reload = loadUnreadQuietly({ restored: item.id })
      if (selectedFeedRef.current || selectedFolderRef.current) {
        await loadCounts(loadSeqRef.current).catch((err) => console.error('loadCounts failed', err))
      }
      await reload
    }
```

**Failure mode** — `reloadListAndCounts` (`reader.tsx:1661-1666`) awaits the scoped list read first and calls `loadCounts()` only after the list read succeeded, so calling `dismissStaleListNotices()` inside `loadCounts` was previously safe. `undoSwipe` runs `loadUnreadQuietly` and `loadCounts` in parallel, so `loadCounts` can succeed while `loadUnreadQuietly` fails (`returns null`), dismissing `staleListNoticesRef` while the displayed list is still stale. Proved by execution in `docs/reviews/riverbed-111/repro/review-2.repro.test.tsx` (`Finding 2`): **PASS** on `67de42d^` (`759dac3`); on `HEAD`, `staleNotice()` returns `undefined` after the failed scoped reload.

**Recommended fix** — Add a `dismissStaleNotices` option (default `true` for `reloadListAndCounts`) to `loadCounts`, pass `dismissStaleNotices: false` from `undoSwipe`, and call `dismissStaleListNotices()` in `undoSwipe` only when both `reload` returned non-null and `loadCounts` applied fresh counts (shown on top of Finding 1's `loadCounts` signature):
```diff
-  const loadCounts = async ({ guarded = false }: { guarded?: boolean } = {}) => {
+  const loadCounts = async ({
+    guarded = false,
+    dismissStaleNotices = true,
+  }: { guarded?: boolean; dismissStaleNotices?: boolean } = {}) => {
     const maxAttempts = guarded ? 3 : 1
     for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
       const serverGen = countsServerGenRef.current
       const mutationGen = countsMutationGenRef.current
       const page = await fetchUnread({ feed: null, folder: null })
       if (!page?.folders) throw new Error('the unread counts did not arrive')
       if (guarded && countsServerGenRef.current !== serverGen) return false
       if (guarded && countsMutationGenRef.current !== mutationGen) continue
       countsServerGenRef.current += 1
       const sorted = sortFolders(page.folders)
       setFolders(sorted)
       foldersRef.current = sorted
       setTotalUnread(page.totalUnread ?? 0)
-      dismissStaleListNotices()
+      if (dismissStaleNotices) dismissStaleListNotices()
       return true
     }
     return false
   }
```
```diff
     if (!placeNow || seq !== loadSeqRef.current || !swipeIsClean()) {
       const reload = loadUnreadQuietly({ restored: item.id })
       if (selectedFeedRef.current || selectedFolderRef.current) {
-        await loadCounts({ guarded: true }).catch((err) => console.error('loadCounts failed', err))
+        const [fresh, countsOk] = await Promise.all([
+          reload,
+          loadCounts({ guarded: true, dismissStaleNotices: false }).catch((err) => {
+            console.error('loadCounts failed', err)
+            return false
+          }),
+        ])
+        if (fresh !== null && countsOk) dismissStaleListNotices()
+      } else {
+        await reload
       }
-      await reload
     }
```

**Remediation brief**
- **Design intent:** The invariant at `reader.tsx:1678-1679` requires a failed mark-all reload notice to remain visible until both the list and counts have reloaded. `reloadListAndCounts` satisfies this sequentially (list read succeeds, then `loadCounts()` runs with `dismissStaleNotices: true`). In `undoSwipe`, the scoped list reload and `loadCounts` run in parallel, so `loadCounts` must not dismiss stale-list notices on its own; `undoSwipe` dismisses them only after `Promise.all` confirms both `fresh !== null` (list read succeeded and was not superseded) and `countsOk` (`loadCounts` applied fresh counts). If either half fails or is dropped as stale, the notice and its `"Try again"` button stay on screen.
- **Full surface:** `src/app/_frontend/reader.tsx:1640-1652` (`loadCounts`) and `src/app/_frontend/reader.tsx:3451-3457` (`undoSwipe`). Add a regression test in `src/app/_frontend/readerKeepRead.test.tsx` (or `readerPage.test.tsx`) matching `Finding 2` in `review-2.repro.test.tsx`.
- **Must preserve:** `readerPage.test.tsx:461-505` (`the notice that the list could not reload`: notice clears on Refresh in `All` and on Mark-all Undo in a single feed via `reloadListAndCounts`); `readerKeepRead.test.tsx:1194` (failed `loadCounts` still restores the article and logs `'loadCounts failed'`).
- **Do not touch:** Do not remove `if (sorted) dismissStaleListNotices()` in `loadUnread` (`reader.tsx:1297`) or change `reloadListAndCounts`'s default `loadCounts()` call (`reader.tsx:1665`).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-111/repro/review-2.vitest.config.ts --root . -t "Finding 2"` (fails red now, passes after the fix).

### 3. An accepted save mid-chain is rolled back to unread by a later refused mark, leaving counts one too high — MEDIUM
- **Location:** `src/app/_frontend/reader.tsx:3750-3751` (`runSave`) and `src/app/_frontend/reader.tsx:3200-3375` (`mark`)
- **Attribution:** **Introduced** by `02e5f52` (`riverbed#111 pre-PR review 1 finding 1`). Proved by execution on both sides: `Open 4` in `review-1.repro.test.tsx` **passes** on `02e5f52^` (`ccf44f1`) and **fails** on `HEAD` (`0658497`).
- **Real-world trigger:** The user opens an unread article in the article sheet, presses `m` (mark read; request slow/in flight), saves the article (`/app-save` succeeds on the server and marks the article read, keeping count at `-1`), and then presses `m` again (mark unread; queued behind the first mark). When the two mark requests fail (e.g. `/app-items/mark` returns 500), the second mark's rollback uses `markChainRef`'s stale pre-save `{ readAt: null }` instead of the save's confirmed `readAt`, leaving the saved article counted as unread (`36` instead of `35`) and shown unread in the sheet. (The same mismatch also occurs if the first mark alone fails after the save succeeds: its rollback sees `confirmed.readAt === null` and adds `+1` back to the unread count.)

**Evidence** — `src/app/_frontend/reader.tsx:3750-3751` (`runSave`) vs `:3307-3318` (`mark`'s `rollback`):
```ts
    const json = body as SaveResponse
    setStateById((prev) => ({ ...prev, [itemId]: { readAt: json.state?.readAt ?? null } }))
```
```ts
      rollback: (confirmed) => {
        const countDelta = (optimisticReadAt ? 1 : 0) - (confirmed.readAt ? 1 : 0)
        if (markedFeedId && countDelta !== 0) adjustUnreadCount(markedFeedId, countDelta)
```

**Failure mode** — `mark` and `runSave` use separate mutator keys (`markKey(itemId)` vs `saveKey(itemId)`), so a save can execute and succeed on the server while a mark chain for the same `itemId` is open. `runSave` writes `json.state?.readAt ?? null` to `stateById`, but never updates `markChainRef.current.get(itemId)`. When the tail of the mark chain fails, `rollback(confirmed)` rolls `stateById` and `adjustUnreadCount` back to `{ readAt: null }` from before the save. Proved by execution in `docs/reviews/riverbed-111/repro/review-1.repro.test.tsx` (`Open 4`): **PASS** on `02e5f52^` (`ccf44f1`); on `HEAD`, `counts().all` returns `36` instead of `35`.

**Recommended fix** — Advance the open mark chain's confirmed `readAt` when `runSave` receives an accepted save response (`src/app/_frontend/reader.tsx:3750-3751`):
```diff
     const json = body as SaveResponse
-    setStateById((prev) => ({ ...prev, [itemId]: { readAt: json.state?.readAt ?? null } }))
+    const savedReadAt = json.state?.readAt ?? null
+    const markChain = markChainRef.current.get(itemId)
+    if (markChain) markChain.readAt = savedReadAt
+    setStateById((prev) => ({ ...prev, [itemId]: { readAt: savedReadAt } }))
```

**Remediation brief**
- **Design intent:** `markChainRef` holds the last server-confirmed `readAt` for an item with an active mark chain. Because `/app-save` also commits `readAt` on the server under a separate mutator key (`saveKey(itemId)`), `runSave` must advance `markChain.readAt` alongside `setStateById` on the `outcome.ok` path (and never in `apply`, so a failed save leaves `markChain.readAt` untouched). If no mark chain is open for `itemId`, `markChainRef.current.get(itemId)` is `undefined` and the update is a no-op. If `runSave` fails (`!outcome.ok`), it returns early at `:3737` before reaching this line.
- **Full surface:** `src/app/_frontend/reader.tsx:3750-3751` (`runSave`). No other writer commits a server `readAt` while a mark chain is open (`openArticle` at `:3835` only seeds from history). Add a regression test in `src/app/_frontend/readerKeepRead.test.tsx` matching `Open 4` (and optionally the single refused mark + accepted save case).
- **Must preserve:** All 3 `Finding 1a–1c` repros in `review-1.repro.test.tsx`; all 5 mark-chain tests in `readerKeepRead.test.tsx` (`:795`, `:1150–1199`); save rollback when `/app-save` fails (`readerPage.test.tsx`, `optimisticMutation.test.ts`).
- **Do not touch:** Do not update `markChainRef` inside `runSave`'s `apply` (that is optimistic, not server-confirmed), and do not change `runSave`'s `if (!outcome.ok)` early return (`:3737`) or its `typeof body !== 'object'` narrowing (`:3749`).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-111/repro/review-1.vitest.config.ts --root . -t "Open 4"` (fails red now, passes after the fix).

### 4. Scroll-read inline Undo followed by a second mark, both refused, drops the inline Undo badge — LOW [outside re-check]
- **Location:** `src/app/_frontend/reader.tsx:3325` (`mark`'s `rollback`)
- **Attribution:** **Pre-existing, partially improved** by `02e5f52`. Proved not a regression: on `02e5f52^` (`ccf44f1`), clicking inline Undo on an accepted scroll-read article and then marking it read again with both refused left `{ dimmed: false, hasUndo: false }` (wrong read state AND no inline Undo); on `02e5f52` (`HEAD`), it now keeps `{ dimmed: true, hasUndo: false }`. Because `justMarked` is tracked per-call (`unbadgedJustMarked`) rather than on the chain, the second mark's rollback does not restore the inline Undo badge. Outside re-check per `recheck.md` (not a regression; Finding 1's stated failure is closed).

### 5. Pre-existing gaps around unsubscribed feeds (`ManageFeedsPanel` refresh-before-`onChanged` window and `removeFeedRows` not bumping `listGenRef`) — LOW [outside re-check]
- **Location:** `src/app/_frontend/ManageFeedsPanel.tsx:99-102` (`reload`) and `src/app/_frontend/reader.tsx:2412-2429` (`removeFeedRows`)
- **Attribution:** **Pre-existing, untouched** by `759dac3`. `ManageFeedsPanel.reload` already awaited `refresh()` before calling `onChanged?.(leftFeedId)` on `759dac3^` (and `refresh()` catches its own errors, so `onChanged(leftFeedId)` still runs and cleans up as soon as `refresh()` settles); `removeFeedRows` likewise did not bump `listGenRef` on `759dac3^`, so a refused mark's `putRowBack` could restore a row from a feed left mid-request. Neither was introduced or widened by `759dac3`. Outside re-check per `recheck.md`.

### 6. Fallback reload started in `All` and overtaken by opening a feed drops the `All` counts — LOW [outside re-check]
- **Location:** `src/app/_frontend/reader.tsx:3451-3457` (`undoSwipe`) and `src/app/_frontend/reader.tsx:1259` (`loadUnread`)
- **Attribution:** **Pre-existing, untouched** by `67de42d`. When `undoSwipe` starts its fallback `loadUnreadQuietly` in `All` and the user clicks a single feed before that `All` read answers, `loadUnread` drops the superseded `All` response (including its counts) and the new scoped feed read carries no counts. Already happened on `67de42d^` (`759dac3`) and outside Finding 3's scoped-view trigger. Outside re-check per `recheck.md`.

### 7. Comment hygiene (deferred from review 1 Finding 4) — LOW [outside re-check]
- `src/app/_frontend/reader.tsx:4286-4295` — `So there are exactly two callers, because a MARK removes a row in exactly two places... Two places, two ticks, two functions, one rule.` → update to note the third caller (`undoSwipe` at `:3448`, which advances only when the refused row is the currently selected row).

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `removeFeedRows` named-folder `folderUnread` update (`reader.tsx:2412-2425`, `759dac3`) — cleared by execution: unsubscribing one of two feeds in a named folder when the follow-up list reload fails (`500`) updates `all`, `feeds`, and the folder `header` count to `18` cleanly (`adjustUnreadCount` subtracts `leaving.unreadCount` from `folderUnread` before `setFolders(withoutFeed)` removes the feed).
- `mark` moving `chain.readAt` from `outcome.ok` instead of inside `send` (`reader.tsx:3372-3376`, `02e5f52`) — cleared: `sendMark` awaits `fetch`, so `call.settle` schedules `mark`'s continuation ahead of any queued mark's async settlement, and checking `outcome.ok` avoids advancing `chain.readAt` on a `MUTATION_TIMEOUT_MS` timeout.
- `void` / `eslint-disable` policy across `02e5f52`, `759dac3`, `67de42d` — cleared: filtered added-line diff over `src/` introduces zero new `void` expressions and zero `eslint-disable` directives; `pnpm lint` exits 0.

## Minor / nits

None beyond the `LOW [outside re-check]` items above.

## Test quality

- **Tests added in `02e5f52`, `759dac3`, `67de42d`:** 13 tests added to `src/app/_frontend/readerKeepRead.test.tsx` (5 in `02e5f52`, 3 in `759dac3`, 5 in `67de42d`), all passing.
- Each fix commit's commit message documents red-before-green verification against its parent, and all 9 preserved repros in `review-1.repro.test.tsx` pass.
- **Gaps exposed by this re-check:** `readerKeepRead.test.tsx` needs regression tests for Findings 1, 2, and 3 above (covering `Open 1` / clean-swipe variant, `Open 2`, `Open 3`, premature stale-list notice dismissal, and `Open 4`).

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, the 6 unit/DOM test suites touching changed files (246 tests), `gate-emdash-oracle.mjs`, `gate-module-boundary.mjs`, and `gate-capture-consumers.mjs` all pass. Re-run the full unit suite and the lane browser gates (`gate-swipe-feedback`, `gate-retirement`, `gate-refresh-read`, `gate-optimistic-mark`, `gate-optimistic-feeds`, `gate-manage-feeds`, `gate-fetch-status`) after fixing Findings 1–3.
- **Commit hygiene:** Commit `docs/reviews/riverbed-111/pre-pr-review-2.md` and `docs/reviews/riverbed-111/repro/review-2.{repro.test.tsx,vitest.config.ts}` with subject `riverbed#111 pre-PR review 2`.
- **Likely reviewer asks:** Confirmation that all 6 regression proofs (`Open 1–4` in `review-1.repro.test.tsx` and `Finding 1–2` in `review-2.repro.test.tsx`) plus the live lane browser gates pass after remediation.

## Verdict

**Not ready** to open a PR.

**Merge gate:**
- **Must fix before PR:** Findings **1 (MEDIUM)**, **2 (MEDIUM)**, and **3 (MEDIUM)** (all proved regressions of the review 1 fix commits), plus re-running the live lane browser gates after those fixes land.
- **Optional / follow-up:** Findings **4–7 (LOW [outside re-check])**.

## Remediation — 2026-12-31

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `efd37b7` late counts after Undo replaced newer ones | red→green: `pnpm exec vitest run src/app/_frontend/readerKeepRead.test.tsx` (5 new tests), repro 1 `-t "Open [123]"`, repro 2 `-t "Finding 1"` | 1, in a test | half-fixed (Open 2 below); introduced: Open 1 |
| 2 (MEDIUM) | `a063a66` Undo took away the "could not reload" notice too early | red→green: same file (3 new tests, 1 of them red before), repro 2 `-t "Finding 2"` | 1, in a test | half-fixed (a notice raised after the list landed); introduced: Open 3 |
| 3 (MEDIUM) | `9f2b4be` a saved article was counted as unread after a refused mark | red→green: same file (2 new tests), repro 1 `-t "Open 4"` | 0 | half-fixed (Open 4 below); introduced: Open 5 |
| 4 to 7 (LOW) | skipped | none | none | deferred: outside this pass |

Checks at `9f2b4be`: all 13 cases in `repro/review-1.repro.test.tsx`, both Finding cases in `repro/review-2.repro.test.tsx`, the full unit suite (166 files, 2,400 tests), `pnpm typecheck`, `pnpm lint` and `pnpm build` pass. So do `gate-swipe-feedback`, `gate-refresh-read`, `gate-retirement`, `gate-optimistic-mark`, `gate-optimistic-feeds`, `gate-manage-feeds` and `gate-fetch-status`, run in this lane.

The verify pass reported 3 introduced defects, one per fix. That is more than 2, so the round stopped there with no rework.

### Known regressions, deferred

The Open cases below are in `repro/review-2.repro.test.tsx`, run with `pnpm exec vitest run --config docs/reviews/riverbed-111/repro/review-2.vitest.config.ts --root . -t "Open"`. They are other cases than Open 1 to 4 of review 1. All 5 fail at `9f2b4be`. Each was also run at `75edcfa`, `efd37b7` and `a063a66`. All are left because of the tripwire.

- **Open 1 (MEDIUM):** two Undos in one feed or folder, both with a reload: the first counts arrive, and the second, newer counts are dropped. The counts stay one too low until the next All read. Introduced by `efd37b7`, verdict "an older counts answer makes the newer one drop". It passes at `75edcfa`. The verifier ran the same loss with the counts read of a failed Mark all read in place of the first Undo.
- **Open 3 (LOW to MEDIUM):** a Refresh overtakes the reload of an Undo and everything arrives, but the "could not reload" notice stays. Introduced by `a063a66`, verdict "the notice stays after everything has reloaded". It passes at `efd37b7`.
- **Open 5 (LOW):** a save answers late, after a newer Mark unread was accepted, and the next mark is refused: the article is counted as read while the server has it unread. Introduced by `9f2b4be`, verdict "a late save answer overwrites a newer accepted 'unread'". It passes at `a063a66`.

### Open, not regressions

- **Open 2 (MEDIUM):** the half of finding 1 that is left. The counts are read again after a swipe, but the server answers before it has the swipe's mark, so the counts end one too high. It also fails at `75edcfa`. The brief's fix does not cover it. A swipe made just before the first counts read, with its mark still on its way, ends the same (run in a temporary probe).
- **Open 4 (LOW to MEDIUM):** the half of finding 3 that is left. The refused mark's rollback still cancels the removal, so the saved article stays on the list after its sheet closes. It also fails at `75edcfa`.
- Run by the verifier, no case here: a "could not reload" notice raised after Undo's list read landed is still taken away by the counts. A refused save under an open Mark unread counts one too many. Both were wrong before this pass.
- Read from the code only: late counts can put back an old feed or folder name or place, because a rename and a move change neither counter. That was so before this pass.

### Rework briefs

None: no rework was done. The verifier's suggestions, none of them tried:

- **Open 1:** number each tree read when it starts, and drop an answer only when a read that started later has been applied.
- **Open 2:** treat an answer as old when a mark, save or mark-all was open as its read started or landed, and wait for those before reading again.
- **Open 3:** follow the newest list read, as `reloadListAndCounts` does with `newestReadRef`.
- **Open 4:** in `mark`'s `rollback`, keep the pending removal and leave the row out when `confirmed.readAt` is set.
- **Open 5:** move the chain's read state only when no mark on that article was accepted since the save was sent.

The approach for each fix is the one in this doc's Approach decisions. Open 1 is a fault in the server counter as recorded there: it says that a tree landed, not when its read started.
