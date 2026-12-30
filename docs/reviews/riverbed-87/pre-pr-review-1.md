# Pre-PR review: riverbed#87 Keep articles read by scrolling in the list until a refresh

**Branch:** `riverbed-87-keep-read-rows` vs `origin/main` (merge-base `ddb148d8616511a3262b5f3f43dc59d02676f056`, `Merge pull request #88 from nick-vogel/riverbed-86-test-purge`)
**Reviewed at:** HEAD `ff2d4adaf6c8ff214c96eb99ec2136d9190db7a8` (`riverbed#87 Merge main (riverbed#86 test purge)`), clean working tree (0 uncommitted files, 0 untracked files before writing this review doc and its `repro/` files), 36 files total, +1744 / −5665
**Reviewed against:** issue `nick-vogel/riverbed#87` ("River mode's list jumps on iPhone when read articles leave it"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, `docs/specs/riverbed-reading-experience.md` (story 9, ACs 16, 20, 21, 22, 28), `docs/diagnoses/riverbed-90-jitter.md` (section 8), `docs/plans/riverbed-reading-experience/phase-6-read-row-retirement.md`, `docs/specs/riverbed-reading-experience-defects.md`, and global review rules (`measured-claims`, `tests-can-go-red`, `tests-state-a-rule`, `comments-must-be-load-bearing`, `whole-surface-of-a-change`, `test-every-fallback-path`, `leave-the-code-better`, `nearest-in-repo-precedent`, `card-is-one-link`). No prior `pre-pr-review-*.md` docs exist for `#87` (`--fresh` run).
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (exit 0) |
| Typed lint & `void` / `eslint-disable` policy | `pnpm lint` + filtered diff scan (`git diff ddb148d -- src/ scripts/` on added lines for `\bvoid\b\|eslint-disable`) | Lint pass (exit 0); **1 `void` policy defect** at `src/app/_frontend/reader.tsx:2541` (Finding 5) |
| Unit tests (full suite) | `pnpm exec vitest run` | Pass (166 files, 2,333 tests, exit 0) |
| Targeted frontend & `/demo` regression tests | `pnpm exec vitest run` on `readerReload.test.ts` (20), `readerKeepRead.test.tsx` (34), `readerListRender.test.tsx` (11), `readerPage.test.tsx` (69), `readerRemoval.test.ts` (13), `demoReading.test.tsx` (40) | Pass (6 files, 187 tests, exit 0) |
| CI source gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs` | Pass (all 3 exit 0; 20 added string literals checked for em-dashes, 0 violations; 23 shared reader modules verified) |
| Removal completeness | `git grep -inE 'readerRetirement\|retirementTrace\|RetirementTrace\|READ_RETIRE_DWELL_MS\|RETIREMENT_TICK_MS\|RETIREMENT_COALESCE' src/ scripts/` | Pass (0 hits) |
| `/demo` isolation check | `git diff --stat ddb148d -- src/app/_frontend/reader/` + import grep on `demo.tsx` | Pass (`demo.tsx` untouched; only `ReaderItemList.tsx` comments and deleted `READ_RETIRE_DWELL_MS` in `shared.ts` changed under `reader/`) |
| Repro suite (Phase 5) | `pnpm exec vitest run --config docs/reviews/riverbed-87/repro/vitest.config.mjs` | **5/5 repro assertions failed red** on HEAD, confirming Findings 1–4 |
| Tautology audit (Phase 4.5) | Read all 54 new tests (`readerReload.test.ts`, `readerKeepRead.test.tsx`) and all modified/renamed tests (`readerListRender.test.tsx`, `readerPage.test.tsx`, `readerRemoval.test.ts`) for removal tests and tautology shapes; compared behaviour against `$BASE` via `git show ddb148d:<path>` | Pass (0 removal tests, 0 tautology shapes; full base-checkout vitest execution via `git worktree add` was not run per non-Claude reviewer rules) |
| Live Mongo / Playwright gates (`gate-retirement.mjs`, `gate-mode.mjs`, `gate-keyboard.mjs`, `gate-ribbon.mjs`, `gate-fetch-status.mjs`, `gate-swipe-feedback.mjs`) | Not run locally (Phase 3 no-infrastructure rule: requires running dev server, MongoDB, and Mailpit) | Not run locally; static review of all changed gate files completed |

**Overall:** The core `#87` change is clean and well-engineered: the 30-second retirement timer, touch/scroll pauses, and trace panel are completely removed, `readerReload.ts` cleanly separates list merging and scroll-place calculation, `gate-retirement.mjs` and `readerKeepRead.test.tsx` cover both list and grid layouts, and the iOS diagnosis and spec updates honour `measured-claims`. However, Phase 5 execution proved **2 MEDIUM** defects introduced by this branch in `reader.tsx` — batched auto-mark failures silently overwrite each other when `scrollTop === 0` or off-screen, and unsubscribing from a feed in Manage Feeds bypasses off-screen place preservation and skips unread articles — plus **4 LOW** defects (stale `heldBackRef` resurrection after Mark all read, a 16 px top-padding offset when returning to an off-screen grid after a refresh with new items, a new `void` without a reason comment, and a stale count in `docs/lanes/README.md`). Fix the 2 MEDIUM findings before opening the PR.

## Approach decisions

- **Non-`flushSync` ref synchronisation in `replaceItems`:** Keep `itemsRef.current`, `visibleItemsRef.current`, and `selectedIdRef.current` in sync synchronously on `replaceItems`'s two non-`flushSync` early-return branches (`!screen` and `!screen.list`), matching the existing synchronous mirror pattern of `foldersRef.current = sorted` (`reader.tsx:1265`) so back-to-back calls in one tick or before a render never read a stale list snapshot.
- **Feed unsubscribe row removal through `replaceItems`:** Route `removeFeedRows` (`reader.tsx:2396`) through `replaceItems(next, { refresh: false })` instead of `removeItems`, so both on-screen (sidebar) and off-screen (`ManageFeedsPanel`) unsubscribes preserve the reading position through the single list-replacement path.
- **Grid first-row padding rule on both mount and live-land paths:** Mirror `reader.tsx:4525`'s `index === 0 && offset === 0 ? 0` check in `ReaderVirtualList.tsx:106` when restoring a `moved` off-screen grid.

## Confirmed Issues

### 1. Batched pre-refresh auto-mark failures overwrite each other and silently drop unread articles when at top or off-screen — MEDIUM

- **Location:** `src/app/_frontend/reader.tsx:3728` and `src/app/_frontend/reader.tsx:4466-4516`
- **Attribution:** Introduced by `cb9fcd2` (`riverbed#87 Keep articles read by scrolling in the list until a refresh`). Verified via `git show ddb148d8616511a3262b5f3f43dc59d02676f056:src/app/_frontend/reader.tsx | grep -n 'heldBackRef\|replaceItems'`: neither existed at `$BASE`.
- **Real-world trigger:** A reader in River mode scrolls past several articles (`a0..a4`) on a flaky mobile connection or during a transient server error, then taps Refresh (or switches to Outbox/History) while those auto-marks are still in flight. The refresh returns new articles (putting the list at `scrollTop = 0`) or lands while the list is off-screen (`!screen.list`), and `withoutLateMarks` hides `a0..a4` in `heldBackRef`. When the auto-mark requests fail together (5xx or connection drop), all five `.then` callbacks execute in one batch; each reads the same stale `itemsRef.current` and queues a non-functional `setItems(next)` without `flushSync`, so only the last article (`a4`) is restored while `a0..a3` silently vanish from the unread list even though the server and unread badges still count them as unread.

**Evidence** — `src/app/_frontend/reader.tsx:3722-3729` and `4470-4485`:
```ts
    void mark(itemId, 'read', 'auto').then((outcome) => {
      autoMarksInFlightRef.current.delete(itemId)
      const row = heldBackRef.current.get(itemId)
      heldBackRef.current.delete(itemId)
      if (outcome.ok) return
      marksReadMayMissRef.current.delete(itemId)
      if (row) replaceItems(restoreRemovedRow(itemsRef.current, [row], itemId, false), { refresh: false })
    })
```
```ts
    const screen = readScreen(rows)
    if (!screen) {
      if (refresh) putAboveRef.current.clear()
      apply()
      return
    }
```

**Failure mode** — Scroll past `a0..a4` with their `/app-items/mark` POSTs held open, add `new1` on the server, tap Refresh (landing at `scrollTop = 0` with `[new1, a5..]`), then fail all five mark requests with HTTP 500. Proved by execution (`docs/reviews/riverbed-87/repro/findings.repro.test.tsx`, `finding 1`): `mounted().slice(0, 6)` returns `['new1', 'a4', 'a5', 'a6', 'a7', 'a8']` instead of `['new1', 'a0', 'a1', 'a2', 'a3', 'a4']`; four genuinely unread articles (`a0..a3`) are silently dropped. The same overwrite happens on the `!screen.list` branch (`reader.tsx:4505-4516`) when the user is on Outbox/History/Manage Feeds.

**Recommended fix** — Update `itemsRef.current`, `visibleItemsRef.current`, and `selectedIdRef.current` synchronously before calling `apply()` on `replaceItems`'s two non-`flushSync` branches (`!screen` and `!screen.list`):
```diff
--- a/src/app/_frontend/reader.tsx
+++ b/src/app/_frontend/reader.tsx
@@ -4476,10 +4476,15 @@
       setItems(next)
       alongside?.()
     }
+    const commitAsync = () => {
+      if (selection) selectedIdRef.current = selection.id
+      itemsRef.current = next
+      visibleItemsRef.current = nextRows
+      apply()
+    }
 
     const screen = readScreen(rows)
     if (!screen) {
       if (refresh) putAboveRef.current.clear()
-      apply()
+      commitAsync()
       return
     }
@@ -4511,7 +4516,7 @@
           moved: true,
         }
       }
-      apply()
+      commitAsync()
       return
     }
```

**Remediation brief**
- **Design intent:** `replaceItems` is the single entry point that replaces `items`, advances selection if the selected row left, and reconciles scroll position (live via `flushSync` + `landRef` when on-screen and scrolled, or via `savedListPlaceRef` when off-screen). On the `flushSync(apply)` path (`reader.tsx:4529`), React renders immediately and updates `itemsRef.current`, `visibleItemsRef.current`, and `selectedIdRef.current`. On the two non-`flushSync` branches (`!screen` at `4480` and `!screen.list` at `4505`), React defers the render; any subsequent `replaceItems` call in the same microtask batch (such as multiple failing auto-marks or `removeFeedRows` followed by `fireLoadUnread`) reads those refs and overwrites earlier queued `setItems(next)` calls unless the refs are mirrored synchronously alongside the queued update.
- **Full surface:**
  - `src/app/_frontend/reader.tsx:4466-4517` (`replaceItems` non-`flushSync` branches)
  - `src/app/_frontend/reader.tsx:1269` (`loadUnread` caller — verify `alongside` does not depend on pre-update `itemsRef` / `visibleItemsRef`; it does not)
  - `src/app/_frontend/reader.tsx:3728` (`autoMarkRead` failure recovery caller)
  - `src/app/_frontend/readerKeepRead.test.tsx:523-536` (existing test only covered `scrollTop > 0` and checked only `a4`; add coverage for batched failures at `scrollTop === 0` and while off-screen checking all five restored ids)
- **Must preserve:** All 34 tests in `src/app/_frontend/readerKeepRead.test.tsx`, 11 tests in `src/app/_frontend/readerListRender.test.tsx`, and 69 tests in `src/app/_frontend/readerPage.test.tsx`. In particular: `replaceItems` still avoids `flushSync` and writes no `scrollTop` when `scrollTop === 0` (`!screen`) or off-screen (`!screen.list`), and `flushSync(apply)` on the scrolled on-screen branch stays unchanged.
- **Do not touch:** `restoreRemovedRow` in `src/app/_frontend/reader/optimisticMutation.ts` (already correctly splices a single row using `compareUnreadOrder`; the loss is caused by stale `itemsRef.current` passed into it).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-87/repro/vitest.config.mjs -t "finding 1"` (fails red today with `['new1', 'a4', 'a5', 'a6', 'a7', 'a8']`; must pass green after the fix, then port into `src/app/_frontend/readerKeepRead.test.tsx`).

---

### 2. Unsubscribing from a feed in Manage Feeds while scrolled down skips unread articles of surviving feeds — MEDIUM

- **Location:** `src/app/_frontend/reader.tsx:2396-2402` and `src/app/_frontend/reader.tsx:5282-5288`
- **Attribution:** Introduced by `cb9fcd2` (`removeFeedRows`, `ManageFeedsPanel`'s `leftFeedId` callback, and `replaceItems`'s off-screen `SavedListPlace` maintenance were all introduced on this branch; verified via `git show ddb148d8616511a3262b5f3f43dc59d02676f056:src/app/_frontend/reader.tsx` that none existed at `$BASE`, where `loadUnread` did not preserve off-screen scroll place at all).
- **Real-world trigger:** A reader in River mode (list or grid), scrolled part-way down All, opens Manage Feeds from the sidebar, unsubscribes from a feed that has articles above their reading position, and clicks back to All. Because `ManageFeedsPanel` unmounts `ReaderVirtualList`, `scrollRef.current` is `null`; `removeFeedRows` calls `removeItems`, which returns early without updating `savedListPlaceRef.current`. React commits the shortened list during the network round trip of `fireLoadUnread()`, so when `fireLoadUnread()` resolves, `replaceItems` runs `readScreen` on the already-shortened list against the stale `savedListPlaceRef` (`offset: 1010` / `aboveCount: 15`) and treats unread articles from surviving feeds that shifted upward as already above the screen. Returning to All jumps past them.

**Evidence** — `src/app/_frontend/reader.tsx:2396-2402` and `5282-5288`:
```ts
  const removeFeedRows = (feedId: string) => {
    const gone = itemsRef.current.filter((i) => i.feedId === feedId)
    if (gone.length === 0) return
    removeItems(gone.map((i) => i.id))
    // Not left to the next render: the list read that follows builds on this ref.
    itemsRef.current = itemsRef.current.filter((i) => i.feedId !== feedId)
  }
```
```tsx
        <ManageFeedsPanel
          embedded
          onChanged={(leftFeedId) => {
            if (leftFeedId) removeFeedRows(leftFeedId)
            fireLoadUnread()
            void loadFolders()
          }}
        />
```

**Failure mode** — Scroll to `1010` in All with alternating `feed-1`/`feed-2` articles (`a9` first surviving `feed-2` row in list, `a15` in grid), open Manage Feeds, unsubscribe `feed-1` with a realistic 50 ms `/app-reader/unread` round trip, then return to All. Proved by execution (`docs/reviews/riverbed-87/repro/findings.repro.test.tsx`, `finding 2`):
- List: `firstSurviving = a9` lands at `-594 px` above the viewport (`scrollTop = 1010`, screen shows `a19, a21, a23`), skipping 5 unread `feed-2` articles (`a9, a11, a13, a15, a17`).
- Grid: `firstSurviving = a15` lands at `-588 px` above the viewport (`scrollTop = 996`, screen shows `a31, a33, a35`), skipping 8 unread `feed-2` cards (`a15..a29`).

**Recommended fix** — Route `removeFeedRows` through `replaceItems(next, { refresh: false })` (relying on Finding 1's synchronous `itemsRef` / `visibleItemsRef` mirror on `replaceItems`'s non-`flushSync` branches):
```diff
--- a/src/app/_frontend/reader.tsx
+++ b/src/app/_frontend/reader.tsx
@@ -2393,12 +2393,10 @@
   }
 
   /** A feed the user left takes its rows with it, the read ones too. */
   const removeFeedRows = (feedId: string) => {
-    const gone = itemsRef.current.filter((i) => i.feedId === feedId)
-    if (gone.length === 0) return
-    removeItems(gone.map((i) => i.id))
-    // Not left to the next render: the list read that follows builds on this ref.
-    itemsRef.current = itemsRef.current.filter((i) => i.feedId !== feedId)
+    const next = itemsRef.current.filter((i) => i.feedId !== feedId)
+    if (next.length === itemsRef.current.length) return
+    replaceItems(next, { refresh: false })
   }
```

**Remediation brief**
- **Design intent:** `removeItems` exists for on-screen user removals (`mark`, `finishExit`, `markAllInScope`, deferred sheet sweep) and intentionally does nothing with `savedListPlaceRef` when `scrollRef.current` is null. `replaceItems` owns both on-screen and off-screen (`!screen.list`) list replacements and keeps `savedListPlaceRef` consistent with the surviving rows. Routing `removeFeedRows` through `replaceItems(next, { refresh: false })` ensures `savedListPlaceRef` is updated from the pre-unsubscribe `rows` before `fireLoadUnread()` runs, and that `itemsRef.current` and `visibleItemsRef.current` already reflect `next` whether `fireLoadUnread()` resolves synchronously in tests, after a real network RTT, or fails.
- **Full surface:**
  - `src/app/_frontend/reader.tsx:2396-2402` (`removeFeedRows` definition)
  - `src/app/_frontend/reader.tsx:2411` (sidebar `unsubscribe` caller — on-screen; check both `selectedFeed === feedId` and `selectedFeed !== feedId`)
  - `src/app/_frontend/reader.tsx:5285` (`ManageFeedsPanel` `onChanged` caller — off-screen)
  - `src/app/_frontend/reader.tsx:4466-4517` (depends on Finding 1's `commitAsync` mirroring `itemsRef` and `visibleItemsRef` synchronously when `!screen` / `!screen.list`)
  - `src/app/_frontend/readerKeepRead.test.tsx:561-576` (existing Manage Feeds unsubscribe test scrolled to 0 immediately; add a test checking reading place preservation with a delayed `/app-reader/unread` response in both list and grid)
- **Must preserve:** All 34 tests in `src/app/_frontend/readerKeepRead.test.tsx` (especially `'go with their feed when it is unsubscribed from in Manage feeds, and the others stay'`), sidebar `unsubscribe` clearing `selectedFeed` when leaving the currently selected feed (`reader.tsx:2410`), and on-screen scroll preservation when unsubscribing a feed from the sidebar while viewing All. Note: when `unsubscribe` in the sidebar leaves `selectedFeed === feedId`, `setSelectedFeed(null)` is queued right before `removeFeedRows(feedId)`; `replaceItems` flushes via `flushSync` when on-screen or updates refs when off-screen, and the scope-change effect then fetches All at `scrollTop = 0`.
- **Do not touch:** `ManageFeedsPanel.tsx:163-165` (`leftFeedId` extraction and propagation work as intended — see Reviewed and Dismissed).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-87/repro/vitest.config.mjs -t "finding 2"` (fails red today in both list and grid; must pass green after Findings 1 and 2 are applied).

---

### 3. A failed pre-refresh auto-mark resurrects an article already swept by Mark all read — LOW

- **Location:** `src/app/_frontend/reader.tsx:1208-1213`, `src/app/_frontend/reader.tsx:1694-1701`, `src/app/_frontend/reader.tsx:3720-3729`, and `src/app/_frontend/reader.tsx:4059-4065`
- **Attribution:** Introduced by `cb9fcd2` (`heldBackRef` and `withoutLateMarks` did not exist at `$BASE`, verified via `git show ddb148d8616511a3262b5f3f43dc59d02676f056:src/app/_frontend/reader.tsx`).
- **Real-world trigger:** On a slow/degraded connection, a reader scrolls past articles in River mode while auto-mark POSTs are still in flight, taps Refresh (`withoutLateMarks` hides them and stashes them in `heldBackRef`), and then taps **Mark all read** (emptying the list and marking all unread items in scope read on the server, including the stashed items). When an earlier hanging auto-mark subsequently returns 500 or times out, `autoMarkRead`'s `.then` reads the stale row from `heldBackRef` and inserts it back into the emptied list via `replaceItems`. Rated LOW because the four-step race window is narrow on a live network, though real when a single `/app-items/mark` hangs until `MUTATION_TIMEOUT_MS`. (Also closes a minor leak where an auto-mark that settles `ok` before a concurrent refresh resolves still leaves a row in `heldBackRef` inside `withoutLateMarks`.)

**Evidence** — `src/app/_frontend/reader.tsx:1208-1213`, `1694-1701`, and `3722-3729`:
```ts
  const withoutLateMarks = (fresh: UnreadItem[]): UnreadItem[] =>
    fresh.filter((item) => {
      if (!marksReadMayMissRef.current.has(item.id)) return true
      heldBackRef.current.set(item.id, item)
      return false
    })
```
```ts
    listGenRef.current += 1
    removeItems(itemsRef.current.filter((i) => inScope.has(i.feedId)).map((i) => i.id))
```
```ts
    void mark(itemId, 'read', 'auto').then((outcome) => {
      autoMarksInFlightRef.current.delete(itemId)
      const row = heldBackRef.current.get(itemId)
      heldBackRef.current.delete(itemId)
      if (outcome.ok) return
      marksReadMayMissRef.current.delete(itemId)
      if (row) replaceItems(restoreRemovedRow(itemsRef.current, [row], itemId, false), { refresh: false })
    })
```

**Failure mode** — Scroll past `a0..a4` with their marks held, tap Refresh (`a0..a4` stashed in `heldBackRef`), tap `Mark all read` (list becomes empty, `list() === null`), then fail the held marks with HTTP 500. Proved by execution (`docs/reviews/riverbed-87/repro/findings.repro.test.tsx`, `finding 3`): `a4` reappears as an unread row in the emptied list (`list()` is non-null, containing `a4`).

**Recommended fix** — Only stash in `heldBackRef` when the mark is still in flight, delete in-scope entries from `heldBackRef` in `markAllInScope`, and clear `heldBackRef` on scope changes:
```diff
--- a/src/app/_frontend/reader.tsx
+++ b/src/app/_frontend/reader.tsx
@@ -1208,7 +1208,7 @@
   const withoutLateMarks = (fresh: UnreadItem[]): UnreadItem[] =>
     fresh.filter((item) => {
       if (!marksReadMayMissRef.current.has(item.id)) return true
-      heldBackRef.current.set(item.id, item)
+      if (autoMarksInFlightRef.current.has(item.id)) heldBackRef.current.set(item.id, item)
       return false
     })
@@ -1691,6 +1691,9 @@
     const inScope = new Set(feedIds)
     // Optimistic clear: remove the scope's loaded items and zero its counts now.
     listGenRef.current += 1
+    for (const [id, item] of heldBackRef.current) {
+      if (inScope.has(item.feedId)) heldBackRef.current.delete(id)
+    }
     // ⚠ THIS IS THE ONE REMOVAL ROUTE THAT CAN LEAVE NO SURVIVOR. The rendered list IS
@@ -4061,6 +4064,7 @@
     if (shownScopeRef.current === listScopeKey) return
     shownScopeRef.current = listScopeKey
     putAboveRef.current.clear()
+    heldBackRef.current.clear()
     setItems((prev) => prev.filter((i) => !staysWhenRead(i)))
   }, [listScopeKey])
```

**Remediation brief**
- **Design intent:** `heldBackRef` holds only rows that a refresh dropped solely because their auto-mark was still in flight, so that if that mark fails, the row returns to the current list. Once `markAllInScope` sweeps those feeds (or the user switches scope, or the mark already settled `ok`), a later failure of an old auto-mark must not re-insert a swept or out-of-scope row into the list.
- **Full surface:**
  - `src/app/_frontend/reader.tsx:1208-1213` (`withoutLateMarks`)
  - `src/app/_frontend/reader.tsx:1691-1701` (`markAllInScope`)
  - `src/app/_frontend/reader.tsx:4059-4065` (`shownScopeRef` scope-change layout effect)
  - `src/app/_frontend/reader.tsx:3722-3729` (`autoMarkRead` consumer — unchanged, reads `heldBackRef.current.get(itemId)`)
- **Must preserve:** `readerKeepRead.test.tsx` tests `'go on a refresh / picking another feed that the server answers before it has the last of the marks'` and `'come back unread when such a mark fails'` (plus Finding 1's multi-failure test). Note: when an auto-mark fails during a normal refresh without Mark all read or a scope switch, `autoMarksInFlightRef` still contains `item.id` at `withoutLateMarks` time, so `heldBackRef` still captures and restores the row.
- **Do not touch:** `mark`'s own `rollback` (`reader.tsx:3262-3292`), which already reconciles `stateById` and `items` via `listGenRef` for manual marks.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-87/repro/vitest.config.mjs -t "finding 3"` (fails red today with `a4` resurrected into the emptied list; must pass green after the fix).

---

### 4. Off-screen Grid returning after a refresh with new articles scrolls to 16 px instead of 0, cropping top padding — LOW

- **Location:** `src/app/_frontend/ReaderVirtualList.tsx:102-107` (asymmetric with `src/app/_frontend/reader.tsx:4521-4526`)
- **Attribution:** Introduced by `cb9fcd2` (`ReaderVirtualList`'s `savedPlaceRef` restoration block and `reader.tsx:4525` were both introduced on this branch; verified via `git show ddb148d8616511a3262b5f3f43dc59d02676f056:src/app/_frontend/ReaderVirtualList.tsx`).
- **Real-world trigger:** A reader in Grid layout, scrolled down part-way, taps Refresh and switches to Outbox (or History / Manage Feeds / Settings / Account) before the refresh returns. The refresh brings new articles (`place = { id: 'new1', where: null }`, `offset = 0`, index `0`). When the reader returns to All, `ReaderVirtualList` writes `list.scrollTop = contentBox(el, list, list.scrollTop).top - 0 = 16`, scrolling past the grid container's 16 px (`p-4`) top padding instead of landing cleanly at `0` as on-screen refreshes do (`reader.tsx:4525`). Visual polish defect only, so LOW.

**Evidence** — `src/app/_frontend/ReaderVirtualList.tsx:102-107` vs `src/app/_frontend/reader.tsx:4521-4526`:
```ts
    const { scope, moved, held } = savedPlaceRef.current
    if (list && isGrid && moved && held && scope === scopeKey) {
      const el = cardOf(held.id)
      if (el) list.scrollTop = contentBox(el, list, list.scrollTop).top - held.offset
    }
```
```ts
      landRef.current = (list) => {
        const el = cardOf(place.id)
        if (!el) return null
        const top = contentBox(el, list, list.scrollTop).top
        // The first row of cards has the grid's own padding above it.
        return nextIndex.get(place.id) === 0 && offset === 0 ? 0 : top - offset
      }
```

**Failure mode** — Scroll to `1010` in Grid, start a Refresh, switch to Outbox before it answers, add `new1` and `new2`, let the refresh resolve, then click All. Proved by execution (`docs/reviews/riverbed-87/repro/findings.repro.test.tsx`, `finding 4`): `list.scrollTop` is `16` instead of `0`.

**Recommended fix** — Apply the same first-card padding check in `ReaderVirtualList.tsx:106` that `reader.tsx:4525` already applies:
```diff
--- a/src/app/_frontend/ReaderVirtualList.tsx
+++ b/src/app/_frontend/ReaderVirtualList.tsx
@@ -103,7 +103,8 @@
     const { scope, moved, held } = savedPlaceRef.current
     if (list && isGrid && moved && held && scope === scopeKey) {
       const el = cardOf(held.id)
-      if (el) list.scrollTop = contentBox(el, list, list.scrollTop).top - held.offset
+      if (el)
+        list.scrollTop = rowsRef.current[0]?.id === held.id && held.offset === 0 ? 0 : contentBox(el, list, list.scrollTop).top - held.offset
     }
```

**Remediation brief**
- **Design intent:** The grid container (`ReaderItemList.tsx:157`) applies `p-4` (16 px) padding above the first row of cards. When landing on the first card with `offset === 0` (new items at top or top-of-list reset), `scrollTop` must be `0` so the top padding stays visible; when holding a partially scrolled card (`offset < 0`) or a card below row 0, `scrollTop` is `contentBox(el).top - held.offset`. Both the live-land path (`reader.tsx:4525`) and the off-screen remount path (`ReaderVirtualList.tsx:106`) must obey this same rule.
- **Full surface:**
  - `src/app/_frontend/ReaderVirtualList.tsx:102-107` (off-screen grid return)
  - `src/app/_frontend/reader.tsx:4521-4526` (on-screen grid pair — already correct, keep in lockstep)
- **Must preserve:** `readerKeepRead.test.tsx` `'in the grid > keeps the place through a refresh and a reload that land while another view is open'` (where `held.offset` is `-14`, not `0`, so `scrollTop` still restores the exact partially-scrolled top card position).
- **Do not touch:** `ReaderVirtualList.tsx:83` (`initialOffset`) — list layout depends on it for returning to a saved offset (`readerListRender.test.tsx`).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-87/repro/vitest.config.mjs -t "finding 4"` (fails red today with `16 !== 0`; must pass green after the fix).

---

### 5. New fire-and-forget `void` expression lacks a reason comment (`CLAUDE.md` `void` policy) — LOW

- **Location:** `src/app/_frontend/reader.tsx:2541`
- **Attribution:** Introduced by `cb9fcd2`. Verified via `git show ddb148d8616511a3262b5f3f43dc59d02676f056:src/app/_frontend/reader.tsx | sed -n '2740,2746p'`: at `$BASE`, this line was `fireLoadUnread()`, with no `void` prefix.
- **Real-world trigger:** Repo coding-standard violation (`CLAUDE.md`, "Typed lint" -> `void` policy: "a NEW `void` needs a same-line comment (or a comment on the line directly above, when the line would exceed the column width) giving the reason the result is not awaited"). No runtime impact, so LOW.

**Evidence** — `src/app/_frontend/reader.tsx:2534-2542`:
```ts
  useEffect(() => {
    if (!loaded) return
    if (scopeMountRef.current) {
      scopeMountRef.current = false
      return
    }
    void loadUnreadQuietly({ dropRead: true })
  }, [selectedFeed, selectedFolder])
```

**Failure mode** — Introduces a new undocumented `void` site in `reader.tsx` where `fireLoadUnread` (`reader.tsx:1322-1324`) already exists to wrap `void loadUnreadQuietly()` for fire-and-forget callers.

**Recommended fix** — Forward the optional `options` parameter through `fireLoadUnread` (mirroring `loadUnreadQuietly` directly above it) and call `fireLoadUnread({ dropRead: true })`, removing the new `void` site altogether:
```diff
--- a/src/app/_frontend/reader.tsx
+++ b/src/app/_frontend/reader.tsx
@@ -1319,8 +1319,8 @@
       console.error('loadUnread failed', err)
       return null
     })
-  const fireLoadUnread = () => {
-    void loadUnreadQuietly()
+  const fireLoadUnread = (options?: Parameters<typeof loadUnread>[0]) => {
+    void loadUnreadQuietly(options)
   }
@@ -2538,7 +2538,7 @@
     if (scopeMountRef.current) {
       scopeMountRef.current = false
       return
     }
-    void loadUnreadQuietly({ dropRead: true })
+    fireLoadUnread({ dropRead: true })
   }, [selectedFeed, selectedFolder])
```

**Remediation brief**
- **Design intent:** `fireLoadUnread` is the existing fire-and-forget wrapper around `loadUnreadQuietly` (which itself already catches and logs rejections). Accepting `options` there avoids adding any new `void` expression outside the pre-`#71` exempt set.
- **Full surface:**
  - `src/app/_frontend/reader.tsx:1322-1324` (`fireLoadUnread` definition)
  - `src/app/_frontend/reader.tsx:2541` (scope-change effect call site)
- **Must preserve:** All existing `fireLoadUnread()` callers (`reader.tsx:2074, 2124, 3446, 3814, 5286`) continue to work with no arguments; `pnpm typecheck` and `pnpm lint` stay green.
- **Do not touch:** `src/app/_frontend/reader.tsx:5287` (`void loadFolders()`), which already existed at `$BASE` (`reader.tsx:6095`) and is merely reformatted onto its own line (see Reviewed and Dismissed).
- **Proof:** `git diff ddb148d8616511a3262b5f3f43dc59d02676f056 -- src/app/_frontend/reader.tsx | grep -E '^\+' | grep -vE '^\+\+\+' | grep -n '\bvoid\b'` (today prints `+    void loadUnreadQuietly({ dropRead: true })` alongside the reformatted pre-existing `+            void loadFolders()`; after the fix, only the pre-existing `void loadFolders()` and `void loadUnreadQuietly(options)` appear).

---

### 6. Comment hygiene — LOW (aggregated)

- `docs/lanes/README.md:137` — `Converting those five gates to a deterministic wait` → `Converting those four gates to a deterministic wait` (line 120 updated the heading from five gates to four after removing `gate-retirement`, leaving line 137 referring to five).

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `src/app/_frontend/reader.tsx:5287` (`void loadFolders()` in `ManageFeedsPanel`'s `onChanged`) — pre-existing `void` site from `$BASE` (`reader.tsx:6095`: `<ManageFeedsPanel embedded onChanged={() => { fireLoadUnread(); void loadFolders() }} />`), merely wrapped onto its own line when `leftFeedId` was added; exempt under the `CLAUDE.md` `void` policy.
- `src/app/_frontend/ManageFeedsPanel.tsx:163` (`subs.find((s) => s.id === id)?.feed?.id`) — verified `Sub` (`ManageFeedsPanel.tsx:22`) is fetched with populated `feed` (`depth` default populates the relationship), and `feedId === undefined ? undefined : String(feedId)` guards safely if absent.
- `src/app/_frontend/reader.tsx:1268` (`typeof j?.windowFloor === 'string'` as `capped` flag to `mergeReload`) — verified `listWindowFloor` in `src/lib/unreadSummary.ts:374-379` returns `null` whenever `docs.length < limit`, and returns the oldest `publishedAt` ISO string when the query hits `RIVER_LIMIT` (500) or `SCOPE_LIMIT` (5000).
- `src/app/_frontend/reader.tsx:4436` (`aboveCount: Math.min(rows.length, Math.floor(top / rowHeight))`) — verified exact parity with `isFullyAboveViewport` (`bottom <= viewportTop` <=> `(i + 1) * rowHeight <= top` <=> `i < Math.floor(top / rowHeight)`).
- `src/app/_frontend/reader.tsx:4664-4673` (`landRef` layout effect running before the `IntersectionObserver` layout effect at `4675`) — verified declaration order puts `landRef` ahead of the observer's `useIsomorphicLayoutEffect`, so `list.scrollTop` is written before `recordOnScreen` runs; `listReads` is bumped in `loadUnread`'s `alongside` and `visibleItems.length` changes on `autoMarkRead`'s restore, so the observer always re-syncs after `replaceItems`.
- `src/app/_frontend/reader.tsx:3246-3259` (`mark(itemId, 'unread')` leaving `justMarked` intact while clearing `readAt`) — pre-existing behaviour unchanged by `#87`; `staysWhenRead` (`reader.tsx:1203`) gates on `Boolean(stateByIdRef.current[id]?.readAt)` first, so an unread row is never kept as read, and manual `'read'` deletes `justMarked` (`reader.tsx:3225`).
- `src/app/_frontend/reader.tsx:1291` (`dropReadRef` staying `true` if a background poll overtakes a Refresh and then fails) — when a poll overtakes an in-flight Refresh, `refreshScope` dismisses its toast without reporting an error (`fresh === null`), so keeping `dropReadRef.current = true` ensures the next read honours the user's Refresh rather than silently dropping it.
- `src/app/_frontend/reader.tsx:4489-4498` (`putAboveRef` tracking new items put above the screen by non-refresh reloads) — verified across repeated polls, partially visible row 0 (`scrollTop = 20`), and Undo restores; cleared on refresh and scope change.
- `docs/diagnoses/riverbed-90-jitter.md` section 8, `docs/specs/riverbed-reading-experience.md` AC 20, and `scripts/gate-reader-timings.json` — verified against `measured-claims`: device/simulator/standalone-page scope is stated explicitly, every measurement row carries its run count, the WebKit bug attribution is marked "likely, not proved", and `totalMs` (`3312303 - (432532 - 29500) = 2909271`) matches the recorded `gate-retirement.mjs` delta exactly with transparent `$provenance`.
- `src/app/_frontend/demo.tsx` and `/demo` parity (AC 8) — verified zero changes to `demo.tsx`, `gate-module-boundary.mjs` and `demoReading.test.tsx` (40 tests) pass, and `src/app/_frontend/reader/` changed only comments in `ReaderItemList.tsx` and deleted unused `READ_RETIRE_DWELL_MS` from `shared.ts`.
- `scripts/gate-retirement.mjs` — rewritten cleanly for both `list` and `grid`, carries `WHAT THIS CANNOT OBSERVE` for the iOS compositor, blocks service workers so request inspection is accurate, runs both layouts in separate browsers so background throttling cannot skew timers, and cleans up fixtures in `finally`.

## Minor / nits

- `src/app/_frontend/readerReload.ts:44-47` — in `goesBefore`, when two `kept` rows and a newly arrived `fresh` row all share the exact same millisecond `publishedAt` and `createdAt`, `otherIndex === undefined` places every tie-matched `kept` row ahead of the new row even if an earlier `fresh` tie sat between them; negligible in practice because two items sharing both `publishedAt` and `createdAt` to the millisecond across separate fetches is vanishingly rare.
- `src/app/_frontend/readerKeepRead.test.tsx:365-370` (`writes no scroll position for a reload that changes nothing above the screen`) — asserts `writes === []` without also asserting that `onScreenAt(top)` stayed unchanged; adding `expect(onScreenAt(top)).toBe(at)` would make the test fail even against a `$BASE`-like implementation that dropped rows without writing `scrollTop`.

## Test quality

- **Tests added:** 54 (20 in `src/app/_frontend/readerReload.test.ts` + 34 in `src/app/_frontend/readerKeepRead.test.tsx`).
- **Tests renamed/modified:** `src/app/_frontend/readerListRender.test.tsx` (11 tests kept from `readerRetirementRender.test.tsx`, 2 retirement-specific tests removed), `src/app/_frontend/readerPage.test.tsx` (2 reload expectations updated for `#87`), `src/app/_frontend/readerRemoval.test.ts` (comments only).
- **Tests deleted:** 4 test files for deleted retirement/trace code (`RetirementTracePanel.test.tsx`, `readerRetirement.test.ts`, `retirementTrace.test.ts`, plus the 2 retirement tests in `readerListRender.test.tsx`).
- **Green against `$BASE` (assert nothing new):** 0 tautologies found by reading; note that `readerKeepRead.test.tsx:365` (`writes no scroll position for a reload that changes nothing above the screen`) guards `#87`'s new `Math.abs(list.scrollTop - target) >= 1` write-suppression rule (fails if that guard is removed), though at `$BASE` `loadUnread` did not write `scrollTop` at all (noted under Minor / nits). Full base-checkout vitest execution via `git worktree add` was not run per non-Claude reviewer rules.
- **Tautology shapes / removal tests found:** 0. Both `readerKeepRead.test.tsx` and `readerListRender.test.tsx` carry explicit `WHAT THIS CANNOT OBSERVE` / `What this does not cover` sections naming `scripts/gate-retirement.mjs`, satisfying `.claude/rules/no-test-database.md`.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (166 files / 2,333 tests), `gate-emdash-oracle.mjs`, `gate-module-boundary.mjs`, and `gate-capture-consumers.mjs` all pass. Live browser/Mongo gates (`gate-retirement.mjs`, `gate-mode.mjs`, `gate-keyboard.mjs`, `gate-ribbon.mjs`, `gate-swipe-feedback.mjs`, `gate-fetch-status.mjs`) were not run locally in this review and should be confirmed green in the lane before opening the PR.
- **Commit hygiene:** Remediate Confirmed Findings 1 and 2 (and optionally LOW Findings 3–6), drop the temporary repro or keep `docs/reviews/riverbed-87/` cleanly committed with `riverbed#87 pre-PR review 1` if preserving the review trail.
- **Likely reviewer asks:** Confirm `scripts/gate-retirement.mjs` ran green against a live local server and Mongo (both list and grid), and confirm whether the LOW findings (3–6) are fixed in the remediation pass or deferred.

## Verdict

**Not ready to open a PR yet.** Fix Confirmed MEDIUM findings **1** (batched pre-refresh auto-mark failures dropping unread articles when at top or off-screen) and **2** (Manage Feeds unsubscribe losing reading place and skipping unread articles in list and grid) before opening the PR. Findings **3**, **4**, **5**, and **6** are LOW and may either be fixed in the same pass or tracked as follow-ups.

## Remediation: 2026-12-30

Scope: Findings 1 and 2 only. Findings 3 to 6 are LOW and were left out of this pass.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `efd0130` failed marks overwrote each other and dropped unread articles | red→green: `pnpm exec vitest run src/app/_frontend/readerKeepRead.test.tsx -t "fail together"` | 0 new, 1 existing comment corrected | fixed |
| 2 (MEDIUM) | `a796585` leaving a feed in Manage feeds skipped unread articles of the others | red→green: `pnpm exec vitest run src/app/_frontend/readerKeepRead.test.tsx -t "unsubscribed from in Manage feeds"` | 2, both in the test file | fixed; a LOW remainder in the off-screen grid is under Open items |
| 3 to 6 (LOW) | not worked | | | deferred, outside this pass |

After both fixes: 166 test files and 2,339 tests pass, and typecheck and lint pass. In `repro/`, the 3 cases for Findings 1 and 2 pass, and the 2 for Findings 3 and 4 still fail, as expected. No live Mongo or browser gate was run, `gate-retirement.mjs` included.

### Known regressions, deferred

None. The verify pass found no defect introduced by either commit.

### Open items from the verify pass

The verify agent measured these, except where it says otherwise. None was fixed, because each is outside the two briefs.

- **MEDIUM, already there before these two commits:** a manual mark that fails in the same batch as automatic ones still loses its article when the list is at the top. `mark`'s rollback (`reader.tsx:3287`) queues a functional `setItems` and leaves `itemsRef` old, then `replaceItems` writes a whole list built from that ref. The save rollback (`reader.tsx:3598`) has the same shape, from reading only. Suggested fix: write `itemsRef.current` beside the queued update in both rollbacks.
- **LOW, remainder of Finding 2:** in the grid, when the first card on screen belongs to the feed that is left in Manage feeds, the right article comes back at offset 0 instead of its old offset (-58 to 0, and 182 to 0 when the whole top row left). Nothing unread is skipped. The saved place holds the offset of one card only (`reader.tsx:4437`).
- **LOW, already there:** a mark that fails after its feed was left brings that feed's articles back. `removeFeedRows` does not clear `heldBackRef`. Same family as Finding 3.
- **LOW, already there:** on screen in the grid, 6 failed marks moved the held card from -24 to 368. Every article came back.
- **LOW, tests:** the new unsubscribe test covers a late answer and not a failed one, and "fail together" runs in the list only. The verify agent ran a failed answer in both layouts, and the grid off screen, and they passed. The grid at the top was not run.
- **LOW, comments:** `reader.tsx:324`, `4218`, `4384` and `4455` say `replaceItems` only puts in a new server answer. It also restores failed marks and removes a left feed's rows.

### Approach decisions, added in this round

- Both fixes use the approaches recorded above. `replaceItems` moves the item, visible item and selection refs itself on its two branches that do not flush, as `loadUnread` does for `foldersRef`.
- Leaving a feed now moves the keyboard selection to the next article when the selected one goes with it, which is the rule `replaceItems` already had.
