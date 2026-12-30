# Pre-PR review: riverbed#87 Keep articles read by scrolling in the list until a refresh (adversarial)

**Branch:** `riverbed-87-keep-read-rows` vs `origin/main` (merge-base `ddb148d8616511a3262b5f3f43dc59d02676f056`, `Merge pull request #88 from nick-vogel/riverbed-86-test-purge`)
**Reviewed at:** HEAD `b2932762e61c908532b3b5be496e0a1fb370c9ea` (`riverbed#87 pre-PR review 2`), clean working tree, 40 files total, +2614 / −5667
**Reviewed against:** `nick-vogel/riverbed#87`, `docs/specs/riverbed-reading-experience.md` (ACs 16, 20, 21, 22, 28), `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-30
**Reviewer:** Gemini 4 Neon (high), adversarial pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Frontend unit & DOM suite | `pnpm exec vitest run src/app/_frontend/` | Pass (33 files, 527 tests) |
| Scripts test suite | `pnpm exec vitest run scripts/` | Pass (26 files, 470 tests) |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass |
| Lint | `pnpm lint` (`eslint .`) | Pass |
| Attack 1: overtaking failed unasked reload leaves `dropReadRef` stuck `true` | `vitest` against real `ReaderPage` (`adversarial.repro.test.tsx` Finding 1) | Broke (MEDIUM) |
| Attack 2: unasked reload fallback to `above` keeps negative `offset`, hiding new unread rows above screen across Refresh | `vitest` against real `ReaderPage` (`adversarial.repro.test.tsx` Finding 2) | Broke (MEDIUM) |
| Attack 3: capped list answer ending in an undated item returns `windowFloor: null`, dropping on-screen undated rows | `vitest` against real `listWindowFloor` + `ReaderPage` (`adversarial.repro.test.tsx` Finding 3) | Broke (MEDIUM) |
| Attack 4: failed late `autoMarkRead` resurrects row from `heldBackRef` after Mark all read or Unsubscribe | `vitest` against real `ReaderPage` (`adversarial.repro.test.tsx` Findings 4a, 4b) | Broke (MEDIUM) |
| Attack 5: Manage Feeds unsubscribe while viewing that feed leaves `selectedFeed` pointing at removed feed | `vitest` against real `ReaderPage` (`adversarial.repro.test.tsx` Finding 5) | Broke (LOW, pre-existing) |
| Attack 6a: grid mode off-screen reload then return to Unread after rAF scroll event | `vitest` against real `ReaderPage` (grid layout) | Held |
| Attack 6b: grid mode in-place reload then switch to Outbox before rAF scroll event | `vitest` against real `ReaderPage` (`adversarial.repro.test.tsx` Finding 6) | Broke (LOW) |
| Attack 7: on-screen rows inserted before held row with `offset > 0` added to `putAboveRef` | `vitest` against real `ReaderPage` (`adversarial.repro.test.tsx` Finding 7) | Broke (LOW) |
| Attack 8: zero `scrollTop` writes during scrolling, 10 min idle, and unasked reload adding rows below screen (list & grid) | `vitest` against real `ReaderPage` (list & grid) | Held |
| Attack 9: `mergeReload` & `placeAfterReload` pure edge inputs (empty `fresh` + `capped`, `aboveCount` boundaries, `restored` already present) | `vitest` against `readerReload.ts` | Held |
| Attack 10: clicking `Mark unread` on a dimmed auto-read row leaves pinned `Undo` button rendered | `vitest` against real `ReaderPage` (`adversarial.repro.test.tsx` Finding 8) | Broke (LOW, pre-existing, exposed) |
| Attack 11: feed rename updates `feedTitle` on dimmed rows without moving scroll position | `vitest` against real `ReaderPage` | Held |
| Attack 12: `flushSync` lifecycle safety in `replaceItems` callers | Code inspection (`reader.tsx:1269, 2399, 3726, 3940`) | Cleared |
| Attack 13: `/demo` regression surface | `git diff` + `demoReading.test.tsx` (40 tests) | Cleared |
| Live browser gate (`scripts/gate-retirement.mjs`) | Real Chromium + Mongo + `ALLOW_LOOPBACK_FETCH=1` | Not run (requires running lane server, Mailpit, and Mongo) |

**Overall:** The core keep-read-rows behaviour holds when scrolling, idling, and receiving ordinary reloads (zero scroll writes in both layouts). However, adversarial execution proved 4 MEDIUM defects introduced by this branch in reload concurrency (`dropReadRef` stickiness), above-screen fallback placement (`placeAfterReload`/`putAboveRef`), capped undated-tail detection (`windowFloor === null`), and stale `heldBackRef` resurrection after Mark all read or Unsubscribe, plus 4 LOW defects (2 introduced, 1 pre-existing exposed, 1 pre-existing untouched). Fix the 4 MEDIUM breaks before merging.

## Confirmed Issues

### 1. An unasked reload that overtakes a refresh and fails leaves `dropReadRef` stuck `true` — MEDIUM
- **Location:** `src/app/_frontend/reader.tsx:1294`
- **Attribution:** Introduced by `cb9fcd2` (`riverbed#87 Keep articles read by scrolling in the list until a refresh`), verified via `git log --oneline --reverse -S'dropReadRef' ddb148d..HEAD`.
- **Real-world trigger:** While scrolled down in River mode with dimmed read rows and an Add Feed or OPML import polling every 2 seconds, the user taps Refresh. An overtaking poll tick starts before Refresh responds and fails with a transient 500 or network drop. The next unasked poll tick (or Undo on a toast) then executes with `refresh = true`, removing all dimmed rows and jumping the scroll position to 0 (violating AC 5).
**Evidence** — `src/app/_frontend/reader.tsx:1240, 1257-1258, 1292-1296`
```ts
    if (dropRead) dropReadRef.current = true
    ...
        const refresh = dropReadRef.current
        dropReadRef.current = false
    ...
      .catch((err: unknown) => {
        if (dropRead && seq === loadSeqRef.current) dropReadRef.current = false
        throw err
      })
```
**Failure mode** — `loadUnread({ dropRead: true })` (`seq=1`) sets `dropReadRef.current = true`. An unasked `loadUnread()` (`seq=2`, `dropRead=false`) starts and rejects; `.catch` checks `dropRead && seq === loadSeqRef.current`, which is `false` because `dropRead` is `false`. `seq=1` resolves late and returns `null` without touching `dropReadRef`. The next unasked `loadUnread()` (`seq=3`, `dropRead=false`) reads `dropReadRef.current === true`, drops `a0..a5`, and jumps `scrollTop` from `634` to `0`.
**Recommended fix** —
```diff
       .catch((err: unknown) => {
-        if (dropRead && seq === loadSeqRef.current) dropReadRef.current = false
+        if (seq === loadSeqRef.current) dropReadRef.current = false
         throw err
       })
```
**Remediation brief**
- **Design intent:** `dropReadRef` carries a pending refresh/scope-switch intent across an overtaking unasked reload so that the newer response still drops read rows if it succeeds. Once the newest in-flight read (`seq === loadSeqRef.current`) fails, no refresh succeeded and `dropReadRef` must reset so no later unasked reload inherits a stale refresh flag.
- **Full surface:** `src/app/_frontend/reader.tsx:1294`.
- **Must preserve:** An unasked reload overtaking an in-flight refresh that *succeeds* still drops read rows (`src/app/_frontend/readerKeepRead.test.tsx`: "go on a refresh that another reload overtakes"). An older failed read (`seq !== loadSeqRef.current`) must not clear a newer refresh's `dropReadRef`. A refresh that fails directly still leaves read rows intact through subsequent unasked reloads (`readerKeepRead.test.tsx`: "stay when the refresh fails, and through the next reload that nobody asked for").
- **Do not touch:** `loadUnread`'s `seq !== loadSeqRef.current` superseding guard (`reader.tsx:1254`).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-87/repro/adversarial.vitest.config.ts --root . -t "Finding 1"` (fails now: `above()` becomes `[]` instead of `['a0', 'a1', 'a2', 'a3', 'a4', 'a5']`; must pass after fix).

### 2. Falling back to an above-screen row keeps its negative offset, placing new unread articles above the screen and hiding them across Refresh — MEDIUM
- **Location:** `src/app/_frontend/readerReload.ts:110-115` and `src/app/_frontend/reader.tsx:4499-4505`
- **Attribution:** Introduced by `cb9fcd2` (`riverbed#87 Keep articles read by scrolling in the list until a refresh`), verified via `git log --oneline --reverse -S'putAboveRef' ddb148d..HEAD`.
- **Real-world trigger:** A user scrolled partway down (e.g. in Triage mode, or in River mode when on-screen items were read on another device) triggers an unasked reload (adding a feed or importing OPML whose archive articles are older than a surviving article `a0` above the screen) while all rows from the screen down leave `next`. `placeAfterReload` falls back to `a0` (from `above`) with `where: 'a0'`. Its negative offset (`-624`) is kept verbatim, placing `a0` and newly arrived unread articles `n0..n4` above the screen while recording nothing in `putAboveRef`. Clicking Refresh then treats `n0..n4` as already seen above the screen and leaves them hidden above the viewport (violating AC 4).
**Evidence** — `src/app/_frontend/readerReload.ts:109-116` and `src/app/_frontend/reader.tsx:4499-4506`
```ts
  const listed = new Set(next)
  const held = onward.find((id) => listed.has(id)) ?? above.reverse().find((id) => listed.has(id))
  if (held === undefined) return null
  if (restored !== undefined && !before.includes(restored) && next[next.indexOf(held) - 1] === restored) {
    return { id: restored, where: held }
  }
  return { id: held, where: held }
```
```ts
    const from = place?.where ? screen.offsetOf(place.where) : 0
    const offset = from >= screen.height ? 0 : from
    if (refresh) putAboveRef.current.clear()
    else if (place) {
      const before = new Set(rows.map((r) => r.id))
      for (const row of nextRows.slice(0, nextIndex.get(place.id))) if (!before.has(row.id)) putAboveRef.current.add(row.id)
    }
```
**Failure mode** — `before = [a0..a15]` at `scrollTop = 624` (`aboveCount = 6`). `a1..a15` leave on server while `n0..n14` arrive older than `a0`, so `next = [a0, n0..n14]`. `placeAfterReload` returns `{ id: 'a0', where: 'a0' }`; `screen.offsetOf('a0')` is `-624`; `listTop` is `0 - (-624) = 624`; `nextRows.slice(0, 0)` adds nothing to `putAboveRef`. Both after the add and after clicking Refresh, `scrollTop` stays `624` and `above()` is `['a0', 'n0', 'n1', 'n2', 'n3', 'n4']`.
**Recommended fix** —
```diff
   const listed = new Set(next)
-  const held = onward.find((id) => listed.has(id)) ?? above.reverse().find((id) => listed.has(id))
+  const fromOnward = onward.find((id) => listed.has(id))
+  const held = fromOnward ?? above.reverse().find((id) => listed.has(id))
   if (held === undefined) return null
+  const where = fromOnward === undefined ? null : held
   if (restored !== undefined && !before.includes(restored) && next[next.indexOf(held) - 1] === restored) {
-    return { id: restored, where: held }
+    return { id: restored, where }
   }
-  return { id: held, where: held }
+  return { id: held, where }
```
**Remediation brief**
- **Design intent:** `ReloadPlace.where` names the row whose on-screen offset should be preserved (`null` means place `id` at the top of the screen). A row from `onward` has a real on-screen offset (including a partially scrolled top row with `-rowHeight < from < 0`, and a below-screen row clamped to `0` by `from >= screen.height`). A fallback row from `above` was completely off-screen above, so placing it with `where: null` brings it to the top of the screen (`offset = 0`), prevents any newly arrived articles older than it from being hidden above the viewport, and ensures every new article above it falls inside `nextRows.slice(0, nextIndex.get(place.id))` and enters `putAboveRef`.
- **Full surface:** `src/app/_frontend/readerReload.ts:109-116` and its unit test `src/app/_frontend/readerReload.test.ts:74-76` (update expected `{ id: 'b', where: 'b' }` to `{ id: 'b', where: null }`, since the dropped behaviour of keeping a fully-above fallback row off-screen above the viewport is the defect). Both list and grid layouts in `src/app/_frontend/reader.tsx:4491-4536` consume `place.where` and are fixed together.
- **Must preserve:** Partially visible top rows in `onward` keep their negative sub-row offset; Undo on a swiped row directly above an `onward` row still takes that row's screen offset (`src/app/_frontend/readerReload.test.ts`, `src/app/_frontend/readerKeepRead.test.tsx`).
- **Do not touch:** The `from >= screen.height ? 0 : from` clamp at `reader.tsx:4500` (still needed for `onward` rows that were below the viewport).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-87/repro/adversarial.vitest.config.ts --root . -t "Finding 2"` (fails now: `above()` after Refresh contains `'n0'`..`'n4'`; must pass after fix).

### 3. Capped list responses ending in an undated item report `windowFloor: null`, causing `mergeReload` to drop unread undated rows on screen — MEDIUM
- **Location:** `src/app/_frontend/reader.tsx:1268` (reading `listWindowFloor` from `src/lib/unreadSummary.ts:380-384`)
- **Attribution:** Introduced by `cb9fcd2` (`riverbed#87 Keep articles read by scrolling in the list until a refresh`), verified via `git log --oneline --reverse -S"typeof j?.windowFloor === 'string'" ddb148d..HEAD`.
- **Real-world trigger:** A reader with 500+ unread items in All whose unread list reaches into undated articles (94 undated items exist in the real corpus, per `src/lib/unreadSummary.ts:355`) scrolls down to those undated articles and adds a feed or runs an OPML import. New dated articles push the undated items past the 500-item cap while item #500 is still undated. `listWindowFloor` deliberately returns `null` when the oldest item in the window has no `publishedAt`, so `typeof j?.windowFloor === 'string'` is `false`. `mergeReload` treats the answer as uncapped and drops the unread undated rows currently on screen, violating AC 5.
**Evidence** — `src/app/_frontend/reader.tsx:1266-1269` and `src/lib/unreadSummary.ts:380-384`
```ts
        const next = refresh
          ? withoutLateMarks(fresh)
          : mergeReload(withFeedTitles(itemsRef.current, fresh, sorted), fresh, staysWhenRead, typeof j?.windowFloor === 'string')
```
```ts
export function listWindowFloor(docs: { publishedAt?: string | null }[], limit: number): string | null {
  if (docs.length < limit) return null
  const oldest = docs[docs.length - 1]?.publishedAt
  return typeof oldest === 'string' && oldest.length > 0 ? oldest : null
}
```
**Failure mode** — With `cap = 15`, 10 dated + 8 undated items, after scrolling down 7 rows (`d0..d6` auto-read, `u4` on screen) and adding 11 new dated items, the server returns 15 items ending in undated `u0` with `windowFloor: null` and `totalUnread: 22`. `loadUnread` passes `capped = false` to `mergeReload`, which drops `u1..u4` even though `u4` is unread and on screen (`onScreen()` becomes `['d3'..'d7', ...]` without `'u4'`).
**Recommended fix** —
```diff
+        const capped =
+          typeof j?.windowFloor === 'string' ||
+          (typeof j?.totalUnread === 'number' && fresh.length < j.totalUnread)
         const next = refresh
           ? withoutLateMarks(fresh)
-          : mergeReload(withFeedTitles(itemsRef.current, fresh, sorted), fresh, staysWhenRead, typeof j?.windowFloor === 'string')
+          : mergeReload(withFeedTitles(itemsRef.current, fresh, sorted), fresh, staysWhenRead, capped)
```
**Remediation brief**
- **Design intent:** `mergeReload`'s `capped` flag means "the server stopped at its limit and said nothing about rows sorting at or after `fresh.at(-1)`". `mergeReload` already handles an undated `last` correctly via `compareUnreadOrder(last, row) <= 0` (which breaks ties on `createdAt` descending). `listWindowFloor` returning `null` for an undated tail is intentional for the new-items probe (`src/lib/unreadSummary.ts:368-378`) and must NOT be changed; instead `loadUnread` also detects capping on unscoped responses via `fresh.length < j.totalUnread`. (For scoped reads, which omit `totalUnread` and cap at `SCOPE_LIMIT = 5000`, `fresh.length >= 5000` can also be ORed if desired, though `RIVER_LIMIT = 500` on All is the live surface.)
- **Full surface:** `src/app/_frontend/reader.tsx:1268`.
- **Must preserve:** `listWindowFloor` in `src/lib/unreadSummary.ts:380-384` stays unchanged so the new-items probe keeps its unbounded undated-tail contract. Uncapped responses (`fresh.length === j.totalUnread` and `windowFloor === null`) must still pass `capped = false` so items read on another device drop cleanly (`src/app/_frontend/readerReload.test.ts`, `src/app/_frontend/readerKeepRead.test.tsx`). When `fresh` is empty and `totalUnread > 0`, `mergeReload` guards `last = fresh.at(-1)` (`last !== undefined`), so empty `fresh` stays safe.
- **Do not touch:** `src/lib/unreadSummary.ts:380-384` (`listWindowFloor`).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-87/repro/adversarial.vitest.config.ts --root . -t "Finding 3"` (fails now: `onScreen()` loses `'u4'`; must pass after fix).

### 4. Failed late `autoMarkRead` resurrects an article from `heldBackRef` after Mark all read or Unsubscribe — MEDIUM
- **Location:** `src/app/_frontend/reader.tsx:1695-1701`, `2396-2400`, `3720-3727`
- **Attribution:** Introduced by `cb9fcd2` (`riverbed#87 Keep articles read by scrolling in the list until a refresh`), refined by `efd0130` (`riverbed#87 pre-PR review 1 finding 1: failed marks overwrote each other and dropped unread articles`), verified via `git log --oneline --reverse -S'heldBackRef' ddb148d..HEAD`.
- **Real-world trigger:** On a slow or flaky connection, an auto-mark POST for `a0` hangs while the user clicks Refresh (`withoutLateMarks` stashes `a0` in `heldBackRef`). Before that hanging mark times out or returns 500, the user either clicks Mark all read (which succeeds on the server and empties the list) or unsubscribes from `a0`'s feed (in Manage Feeds or the sidebar). When the old auto-mark POST then fails, `autoMarkRead`'s `.then` reads `a0` from `heldBackRef` and inserts it back into `items`, showing an already-read or unsubscribed article in the unread list.
**Evidence** — `src/app/_frontend/reader.tsx:1700, 2396-2400, 3720-3727`
```ts
    removeItems(itemsRef.current.filter((i) => inScope.has(i.feedId)).map((i) => i.id))
```
```ts
  const removeFeedRows = (feedId: string) => {
    const next = itemsRef.current.filter((i) => i.feedId !== feedId)
    if (next.length === itemsRef.current.length) return
    replaceItems(next, { refresh: false })
  }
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
**Failure mode** — `a0` (from `feed-1`) has a pending auto-mark; Refresh omits `a0` and saves it in `heldBackRef`. (a) Mark all read succeeds and empties the list (`mounted() === []`); `a0`'s mark then fails with 500 and `mounted()` becomes `['a0']`. (b) Unsubscribing from `feed-1` removes `feed-1`'s items; `a0`'s mark then fails with 500 and `a0` reappears in `mounted()`.
**Recommended fix** —
```diff
--- a/src/app/_frontend/reader.tsx
+++ b/src/app/_frontend/reader.tsx
@@ -1697,6 +1697,7 @@
     // position left to hold. `removeItems` needs no special case for that: the
     // floor in `compensatedScrollTop` takes the offset to the top of the now
     // empty list, which is where it belongs.
+    for (const [id, row] of heldBackRef.current) if (inScope.has(row.feedId)) heldBackRef.current.delete(id)
     removeItems(itemsRef.current.filter((i) => inScope.has(i.feedId)).map((i) => i.id))
@@ -2394,6 +2395,7 @@
   /** A feed the user left takes its rows with it, the read ones too. */
   const removeFeedRows = (feedId: string) => {
+    for (const [id, row] of heldBackRef.current) if (row.feedId === feedId) heldBackRef.current.delete(id)
     const next = itemsRef.current.filter((i) => i.feedId !== feedId)
     if (next.length === itemsRef.current.length) return
     replaceItems(next, { refresh: false })
```
**Remediation brief**
- **Design intent:** `heldBackRef` holds rows that Refresh excluded only because an auto-mark POST was still in flight, so a failed auto-mark can put the unread row back. If a subsequent user action (`markAllInScope` or `removeFeedRows` via sidebar/Manage Feeds unsubscribe) supersedes the feed or scope, those held-back rows no longer belong to the unread list and must be discarded before the early return in `removeFeedRows` (since a held-back row is already absent from `itemsRef.current`).
- **Full surface:** `src/app/_frontend/reader.tsx:1700` (`markAllInScope`) and `src/app/_frontend/reader.tsx:2396` (`removeFeedRows`, which covers both sidebar `unsubscribe` at `:2409` and `ManageFeedsPanel` `onChanged` at `:5289`).
- **Must preserve:** When Mark all read *fails*, `reloadAfterFailedMarkAll` reloads from the server so any still-unread `a0` returns from the server; when Mark all read is *undone*, Undo reloads from the server too. A failed late auto-mark with no intervening Mark all read or Unsubscribe still restores the row (`src/app/_frontend/readerKeepRead.test.tsx`: "come back unread when such a mark fails").
- **Do not touch:** `autoMarksInFlightRef` and `marksReadMayMissRef` handling in `autoMarkRead` and `mark`'s `unread`/`undo` branch.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-87/repro/adversarial.vitest.config.ts --root . -t "Finding 4"` (both 4a and 4b fail now; both must pass after fix).

### 5. Unsubscribing from the active feed in Manage Feeds leaves `selectedFeed` pointing at the removed feed — LOW
- **Location:** `src/app/_frontend/reader.tsx:5286-5293`
- **Attribution:** Pre-existing, untouched (`git show ddb148d:src/app/_frontend/reader.tsx` line 6095 had `<ManageFeedsPanel embedded onChanged={() => { fireLoadUnread(); void loadFolders() }} />` with no `selectedFeed` reset; this branch added `leftFeedId` for `removeFeedRows` only).
- **Real-world trigger:** The user selects a single feed (`feed-1`), opens Manage Feeds, unsubscribes from `feed-1`, and returns to Unread (without clicking All). Because `selectedFeed` is still `'feed-1'`, `fireLoadUnread()` fetches `/app-reader/unread?feed=feed-1` (returning empty and no sidebar folders), leaving the user on an empty scope for a feed they just left.
**Evidence** — `src/app/_frontend/reader.tsx:5286-5293` vs `:2408-2410`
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
**Failure mode** — Mounting with `scope: { feed: 'feed-1', folder: null }`, unsubscribing from `feed-1` in Manage Feeds, and returning to Unread via Recently Read -> Back renders `0` items instead of falling back to All as sidebar `unsubscribe` (`reader.tsx:2408`) does.
**Recommended fix** —
```diff
         <ManageFeedsPanel
           embedded
           onChanged={(leftFeedId) => {
+            if (leftFeedId && selectedFeed === leftFeedId) setSelectedFeed(null)
             if (leftFeedId) removeFeedRows(leftFeedId)
             fireLoadUnread()
             void loadFolders()
           }}
         />
```
**Remediation brief**
- **Design intent:** Leaving a feed from Manage Feeds should match leaving it from the sidebar (`reader.tsx:2408-2410`): clear `selectedFeed` when it is the feed being left so the reader returns to All and refreshes sidebar counts.
- **Full surface:** `src/app/_frontend/reader.tsx:5288-5292` (symmetric pair: `reader.tsx:2408-2410`).
- **Must preserve:** Leaving a *different* feed in Manage Feeds keeps the active `selectedFeed` and leaves other feeds' unread articles untouched (`src/app/_frontend/readerKeepRead.test.tsx`: "go with their feed when it is unsubscribed from in Manage feeds, and the others stay"). Note that when `setSelectedFeed(null)` runs, the `selectedFeed` effect calls `loadUnreadQuietly({ dropRead: true })` and replaces `fireLoadUnread()`.
- **Do not touch:** `ManageFeedsPanel.tsx` standalone `/feeds` behaviour (no `onChanged` prop passed).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-87/repro/adversarial.vitest.config.ts --root . -t "Finding 5"` (fails now: `mounted().length === 0`; must pass after fix).

### 6. Grid mode unmount before the next frame's `scroll` event saves a stale `virtualizer.scrollOffset` instead of `list.scrollTop` — LOW
- **Location:** `src/app/_frontend/ReaderVirtualList.tsx:112`
- **Attribution:** Introduced by `cb9fcd2` (`riverbed#87 Keep articles read by scrolling in the list until a refresh`), which added `replaceItems` writing `list.scrollTop` in grid mode (`reader.tsx:4525-4531`) without calling `tellVirtualizer`, and extended `ReaderVirtualList` unmount saving for grid mode.
- **Real-world trigger:** In Grid mode, an unasked reload (e.g. an Add Feed or OPML import poll) adds cards above the screen and shifts `list.scrollTop` (e.g. `408 -> 800`) inside `landRef`. If the user switches to Outbox/Manage Feeds/History within the single <16 ms frame before the browser dispatches the asynchronous `scroll` event to `@tanstack/react-virtual`, `ReaderVirtualList`'s unmount cleanup reads the stale `virtualizer.scrollOffset` (`408`) instead of `list.scrollTop` (`800`), so returning to Unread snaps the grid back to `408`.
**Evidence** — `src/app/_frontend/ReaderVirtualList.tsx:110-124`
```ts
    return () => {
      virtualizerRef.current = null
      const offset = virtualizer.scrollOffset ?? 0
      savedPlaceRef.current = { scope: scopeKey, offset }
      if (!isGrid || !list || offset <= 0) return
      const aboveCount = countAbove(list, rowsRef.current)
      const first = rowsRef.current[aboveCount]
      const el = first && cardOf(first.id)
      savedPlaceRef.current = {
        scope: scopeKey,
        offset,
        aboveCount,
        held: el ? { id: first.id, offset: contentBox(el, list, list.scrollTop).top - list.scrollTop } : undefined,
      }
    }
```
**Failure mode** — In Grid mode at `scrollTop = 408`, an Add Feed reload inserts 6 cards above `a6`, shifting `list.scrollTop` synchronously to `800`. Clicking Outbox before the next animation frame's `scroll` event and then returning to Unread restores `list.scrollTop` to `408` instead of `800`.
**Recommended fix** —
```diff
     return () => {
       virtualizerRef.current = null
-      const offset = virtualizer.scrollOffset ?? 0
+      const offset = list ? list.scrollTop : (virtualizer.scrollOffset ?? 0)
       savedPlaceRef.current = { scope: scopeKey, offset }
```
**Remediation brief**
- **Design intent:** `savedPlaceRef` records the live scroll offset of the outgoing scroll container so returning to the same scope restores the exact position. Reading `list.scrollTop` directly (which line 119 already reads for `contentBox`) avoids relying on `@tanstack/react-virtual`'s asynchronous `scroll`-event cache, which lags synchronous `scrollTop` writes by one frame in Grid mode.
- **Full surface:** `src/app/_frontend/ReaderVirtualList.tsx:112`.
- **Must preserve:** Returning from Outbox/History/Manage Feeds to the same scope in both List and Grid layouts restores the saved scroll offset, and switching to a different scope starts at `0` (`src/app/_frontend/readerListRender.test.tsx`, `src/app/_frontend/readerKeepRead.test.tsx`).
- **Do not touch:** `ReaderVirtualList.tsx:83` (`initialOffset`) and `:102-106` (`moved && held` grid restore).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-87/repro/adversarial.vitest.config.ts --root . -t "Finding 6"` (fails now: `list().scrollTop` is `408` instead of `800`; must pass after fix).

### 7. On-screen rows inserted before a held row with `offset > 0` are added to `putAboveRef` — LOW
- **Location:** `src/app/_frontend/reader.tsx:4504-4505`
- **Attribution:** Introduced by `cb9fcd2` (`riverbed#87 Keep articles read by scrolling in the list until a refresh`), verified via `git log --oneline --reverse -S'putAboveRef' ddb148d..HEAD`.
- **Real-world trigger:** In Triage mode, while scrolled partway down (`a6` at `y=0`, `a7` at `y=104`, `a8` at `y=208`), `a6` and `a7` are read on another device and an unasked reload inserts 2 new articles `n1, n2` right before `a8`. `a8` stays at `y=208`, so `n1` (`y=0`) and `n2` (`y=104`) render on screen, not above it. Because `reader.tsx:4505` adds every new row in `nextRows.slice(0, nextIndex.get(place.id))` to `putAboveRef`, `n1` and `n2` are marked as put above the screen. After the user scrolls past `n1, n2, a8..a10` and clicks Refresh, Refresh jumps back up to `n1` instead of staying on `a11`.
**Evidence** — `src/app/_frontend/reader.tsx:4502-4506`
```ts
    if (refresh) putAboveRef.current.clear()
    else if (place) {
      const before = new Set(rows.map((r) => r.id))
      for (const row of nextRows.slice(0, nextIndex.get(place.id))) if (!before.has(row.id)) putAboveRef.current.add(row.id)
    }
```
**Failure mode** — `a8` is held at `offset = 208` (index 8), so `n1` (index 6, `y=0`) and `n2` (index 7, `y=104`) render on screen yet enter `putAboveRef`. After scrolling to `a11` and refreshing, `onScreen()[0]` jumps back to `'n1'` instead of staying on `'a11'`.
**Recommended fix** —
```diff
     if (refresh) putAboveRef.current.clear()
     else if (place) {
       const before = new Set(rows.map((r) => r.id))
-      for (const row of nextRows.slice(0, nextIndex.get(place.id))) if (!before.has(row.id)) putAboveRef.current.add(row.id)
+      const aboveEnd = isGridRef.current
+        ? nextIndex.get(place.id)!
+        : Math.min(nextIndex.get(place.id)!, Math.floor(Math.max(0, nextIndex.get(place.id)! * rowEstimateRef.current - offset) / rowEstimateRef.current))
+      for (const row of nextRows.slice(0, aboveEnd)) if (!before.has(row.id)) putAboveRef.current.add(row.id)
     }
```
**Remediation brief**
- **Design intent:** `putAboveRef` tracks only newly arrived rows that an unasked reload placed *above* the viewport top without the reader seeing them, so the next Refresh scrolls up to show them. When `place.id` has `offset > 0`, rows immediately preceding `place.id` can land on screen rather than above it; in list layout, `Math.floor(listTop / rowEstimate)` is the exact count of rows fully above the viewport top after the reload.
- **Full surface:** `src/app/_frontend/reader.tsx:4502-4508` (also reuse `listTop` computed on line 4508 by hoisting `listTop` above line 4502).
- **Must preserve:** Any new row genuinely placed above the screen during an unasked reload (whether on-screen or off-screen) still enters `putAboveRef` and is surfaced by the next Refresh (`src/app/_frontend/readerKeepRead.test.tsx`: "goes back up, on a refresh, to the articles such a reload put above the screen").
- **Do not touch:** `putAboveRef.current.clear()` on `refresh` (`reader.tsx:4487, 4502`) and on scope switch (`reader.tsx:4061`).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-87/repro/adversarial.vitest.config.ts --root . -t "Finding 7"` (fails now: `onScreen()[0]` is `'n1'` instead of `'a11'`; must pass after fix).

### 8. Marking a dimmed auto-read row unread leaves its pinned `Undo` button rendered on the now-unread row — LOW
- **Location:** `src/app/_frontend/reader.tsx:3249-3256`
- **Attribution:** Pre-existing, exposed (`git show ddb148d:src/app/_frontend/reader.tsx` line 3468 cleared `justMarked` only on `action === 'undo'`; this branch keeps auto-read rows in the list indefinitely until Refresh instead of retiring them after 30 s, widening the surface where users click `Mark unread` or swipe left to unread a dimmed row per AC 6).
- **Real-world trigger:** In River mode, a user scrolls past an article (dimming it and pinning its in-row Undo button), scrolls back up, and clicks `Mark unread` (or presses `m` / swipes left) to make it unread again. The row returns to unread (`Mark read` button), but the `Undo` button (`data-testid="undo"`) remains pinned on the unread row and keeps reserving `pr-44` right padding.
**Evidence** — `src/app/_frontend/reader.tsx:3241-3256`
```ts
        if (action === 'unread' || action === 'undo') {
          pendingSheetRemovalRef.current.delete(itemId)
          autoMarksInFlightRef.current.delete(itemId)
          marksReadMayMissRef.current.delete(itemId)
        }
        if (action === 'undo') {
          setJustMarked((prev) => {
            const next = new Set(prev)
            next.delete(itemId)
            return next
          })
        }
```
**Failure mode** — Scrolling past `a2` dims it and adds `'a2'` to `justMarked`. Scrolling back up and clicking `Mark unread` clears `stateById.a2.readAt` to `null` (`isDimmed('a2') === false`), yet `within(card('a2')).queryByTestId('undo')` still returns the `<button data-testid="undo">` element.
**Recommended fix** —
```diff
-        if (action === 'undo') {
+        if (action === 'unread' || action === 'undo') {
           setJustMarked((prev) => {
             const next = new Set(prev)
             next.delete(itemId)
             return next
           })
         }
```
**Remediation brief**
- **Design intent:** `justMarked` marks a row as having been auto-read in River mode so `ReaderRow` pins its Undo control and `staysWhenRead` keeps it across reloads. Once the user explicitly marks that row unread (via `Mark unread`, `m`, or leftward swipe), it is no longer a just-auto-read row and the Undo button must disappear alongside `readAt`.
- **Full surface:** `src/app/_frontend/reader.tsx:3249-3256`.
- **Must preserve:** Marking a dimmed article unread still keeps the row in place, clears its dim, increments the unread count by 1, and keeps the article on the next Refresh (`src/app/_frontend/readerKeepRead.test.tsx`: "can still be marked unread, which keeps the article on the next refresh"). Clicking `Undo` still clears `justMarked` and undims the row.
- **Do not touch:** `staysWhenRead` (`reader.tsx:1203-1205`), which already checks `Boolean(stateByIdRef.current[id]?.readAt)` before `justMarkedRef`.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-87/repro/adversarial.vitest.config.ts --root . -t "Finding 8"` (fails now: `undo` button is still rendered on unread `a2`; must pass after fix).

## Reviewed and Dismissed
- held: Attack 6a (grid mode off-screen reload then returning to Unread after rAF scroll event) — `ReaderVirtualList` restored `a6` at `offset = 0` and preserved the shifted scroll offset when switching away after the frame's scroll event ran.
- held: Attack 8 (zero `scrollTop` writes during scrolling, 10 minutes idle, and an unasked reload adding items only below the screen, in both list and grid layouts) — `writes` stayed `[]` and all scrolled-past rows stayed dimmed.
- held: Attack 9 (`mergeReload` and `placeAfterReload` pure edge inputs: empty `fresh` with `capped: true`, `aboveCount = 0`, `aboveCount > before.length`, `restored` already in `before`) — all returned valid, non-throwing results.
- held: Attack 11 (feed rename updates `feedTitle` on dimmed rows via `withFeedTitles` without moving `scrollTop`) — dimmed row displayed the renamed feed title and `scrollTop` did not move.
- cleared: Attack 12 (`flushSync` lifecycle safety in `replaceItems`) — `reader.tsx:1269, 2399, 3726`, all three callers invoke `replaceItems` from async `.then` microtasks or event handlers, never inside a render or effect body, and deferred sheet removals go through `requestAnimationFrame` at `reader.tsx:3940`.
- cleared: Attack 13 (`/demo` parity and regression check) — `git diff` touches no runtime code imported by `demo.tsx` (only removing the unused `READ_RETIRE_DWELL_MS` constant in `reader/shared.ts` and updating comments in `reader/ReaderItemList.tsx`), and `src/app/_frontend/demoReading.test.tsx` passes all 40 tests.
- not run: Live browser gate (`scripts/gate-retirement.mjs`) — requires a running lane dev server with `ALLOW_LOOPBACK_FETCH=1`, Mailpit, and MongoDB; neither plain script nor narrowed vitest config can substitute for real Chromium/Mongo execution.

## Verdict
**Not ready to merge.** 8 proven breaks: **4 MEDIUM** (Findings 1–4, all introduced by this branch, merge blockers) and **4 LOW** (Findings 5–8: 2 introduced, 1 pre-existing exposed, 1 pre-existing untouched; follow-ups). Fix Findings 1–4 before opening or merging the PR.

## Remediation: 2026-12-30

Scope: Findings 1 to 4 only. Findings 5 to 8 are LOW and were left out of this pass.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `aa4caf6` a refresh that a failed reload overtook cleared the read articles later on | red→green: `pnpm exec vitest run src/app/_frontend/readerKeepRead.test.tsx -t "when that reload fails"` | 0 new, 1 existing comment corrected | proved by execution |
| 2 (MEDIUM) | `d3ba9a1` new articles landed above the screen when every article on it had gone; rework `13c4544`; comment follow-up `3b74844` | red→green: `pnpm exec vitest run src/app/_frontend/readerKeepRead.test.tsx src/app/_frontend/readerReload.test.ts -t "has gone\|down is gone\|down is left\|rows before are left"` | 0 new, 1 existing doc comment corrected | half-fixed, then fixed after the rework |
| 3 (MEDIUM) | `bac7839` unread articles with no date left the screen when an import filled the answer; rework `8f401d2` | red→green: `pnpm exec vitest run src/app/_frontend/readerKeepRead.test.tsx -t "with no date on screen\|only read ones that stay"` | 1 in `reader.tsx`, 2 in the test file | fixed, with 1 LOW introduced; fixed after the rework |
| 4 (MEDIUM) | `c217d45` a late failed mark brought an article back after Mark all read or an unsubscribe | red→green: `pnpm exec vitest run src/app/_frontend/readerKeepRead.test.tsx -t "stay away when such a mark fails"` | 0 | fixed; a LOW count mismatch is under Known regressions |
| 5 to 8 (LOW) | not worked | | | deferred, outside this pass |

After the last fix: 166 test files and 2,350 tests pass, and typecheck and lint pass. In `repro/adversarial.repro.test.tsx`, the 5 cases for Findings 1 to 4 pass, and the 4 for Findings 5 to 8 still fail, as expected. No live Mongo or browser gate was run, `gate-retirement.mjs` included.

### Known regressions, deferred

- **LOW:** after a refresh with marks still unanswered and then Mark all read, marks that fail late leave the sidebar with a count over an empty list, until the next read of All. Seen after `c217d45`, verdict "the sidebar shows unread articles over an empty list". The wrong count is older: before that commit the count was the same, with the articles listed beside it. Not fixed because it is larger than one line: `mark`'s rollback (`reader.tsx`, `adjustUnreadCount(markedFeedId, -countDelta)`) gives its count back whatever came after the mark, and stopping that needs a rule of its own.

### Rework briefs

- **Finding 2.** Achieve: when a reload nobody asked for leaves none of the old articles, the new list starts at its first one, so none lands above the screen. Preserve: an empty answer places nothing, and a surviving article on, below or above the screen is placed as in `d3ba9a1`. Proof: `readerKeepRead.test.tsx` "when the whole list has gone", in the list and the grid.
- **Finding 3.** Achieve: a complete answer that ends in a dated article never reads as capped, even when an article arrives between the server's list read and its count. Preserve: an answer at its limit that ends in an undated article still reads as capped, and `listWindowFloor` stays as it is. Proof: `readerKeepRead.test.tsx` "are the only read ones that stay".

### Open items from the verify pass

None was fixed, because each is outside the four briefs.

- **LOW, already there:** Mark all read does not cancel a refresh that is still waiting for its answer. The old answer puts the list back, and holds the unanswered marks again.
- **LOW, already there, from reading only:** an answer for one feed or folder carries no `totalUnread`. One that reaches its limit of 5,000 and ends in an undated article still reads as complete.
- **LOW, accepted:** the arrival race of the Finding 3 rework remains for a list that ends in an undated article. An article read elsewhere can stay until the next reload.
- **LOW, cosmetic, already there:** a grid that reloads while another view is open reopens 16 px down, past its top padding. No article is hidden.

### Approach decisions, added in this round

- The newest list read owns `dropReadRef`: it clears it when it lands and when it fails, whoever asked for it.
- `placeAfterReload` keeps an old offset only for an article found from the screen down. Any other article goes to the top of the screen with `where: null`, as the refresh branch does for a new one.
- The reader decides whether an answer is capped. `listWindowFloor` keeps its null for an undated end, because the new-items probe needs it.
- A route that takes a feed's or a scope's articles off the list also takes them out of `heldBackRef`, before any early return on the list itself.
