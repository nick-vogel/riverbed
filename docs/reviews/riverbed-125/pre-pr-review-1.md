# Pre-PR review: riverbed#125 Send the first 100 articles with the page and settle later answers in one place

**Branch:** `riverbed-125-first-hundred` vs `origin/main` (merge-base `b96cd849f3aae1fe81356ada3f831a87ab3cd73b`, `Merge pull request #147 from nick-vogel/riverbed-132-counts-only`)
**Reviewed at:** HEAD `9cbe88a478aaece018efab292bd7a3c92475866c` (`riverbed#125 Make gate-cursor-clock wait for the page before the faster poll`), clean working tree (0 uncommitted files, 0 untracked files at review start); branch total 10 files, +919 / −82
**Reviewed against:** `nick-vogel/riverbed#125` (including Nick's 2026-12-31 approval of the AC 4 spec change), `docs/specs/riverbed-reader-v3.md` AC 4, `CLAUDE.md`, `.claude/rules/no-test-database.md`, and the global review rule set (`~/.claude/rules/`, `~/.claude/docs/review/rules/`).
**Date:** 2026-12-31
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon, High) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (exit 0, 0 errors) |
| Typed lint and `void` / `eslint-disable` policy | `pnpm lint` (`eslint .`) plus diff scan of changed lines (`git diff b96cd849f3aae1fe81356ada3f831a87ab3cd73b` filtered to `^[+-]`) | Pass (exit 0, 0 errors; the one new fire-and-forget promise `void mark(itemId, 'read', 'auto')` at `reader.tsx:3832` carries a same-line reason comment; 0 `eslint-disable` directives added) |
| Full unit and DOM suite | `pnpm test` (`node scripts/with-env.mjs test`) | Pass (189 files, 2,670/2,670 tests passed, including `readerAnswer.test.ts` (8), `readerKeepRead.test.tsx` (81), `readerBootstrap.functions.test.ts` (7)) |
| Static source gates and gate syntax | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs`, `node scripts/gate-optimistic-sources.mjs`, `node --check` on all 3 touched gate scripts, and `readerMembers()` check in `scripts/lib/gate-suites.mjs` | Pass (all 4 static gates exit 0; all 3 gate scripts syntax-valid; `gate-first-hundred.mjs` is picked up by `readerMembers()` via `signInToReader`; 0 em-dashes in added string literals) |
| Tautology and test-quality audit (Phase 4.5) | Static audit of `readerAnswer.test.ts`, `readerKeepRead.test.tsx` (20 new tests), and `readerBootstrap.functions.test.ts` (modified 5-case table) against `tautology-audit.md`, `tests-can-go-red`, `tests-state-a-rule`, `test-every-fallback-path`, and `no-test-database`, plus `git show b96cd84:...` inspection of `$BASE` | Pass: 0 removal tests, 0 tautology shapes, `WHAT THIS CANNOT OBSERVE.` notes present in both stand-in/jsdom suites; full base-checkout vitest run not executed because `git worktree add` is excluded from non-Claude runs (recorded per skill rules) |
| Adversarial jsdom repros against `ReaderPage` | `pnpm exec vitest run --config docs/reviews/riverbed-125/repro/review-1.vitest.config.ts --root .` plus scratch verification of failed Mark all read overlapping an early mount read and failed save before early mount read | Confirmed 2 defects (Findings 1 and 2, 3/3 repro assertions red on HEAD); dismissed 2 candidates (failed save before early mount read survived via `staysWhenRead`; failed Mark all read overlapping early mount read recovered cleanly) |
| Live Playwright and MongoDB gates (`gate-first-hundred.mjs`, `gate-cursor-clock.mjs`, `gate-kick-failure.mjs`) | Requires running dev server, MongoDB, and Mailpit | Not run (live infrastructure is not started in this review pass) |

**Overall:** The core change for `riverbed#125` is clean and well-structured: `getReaderBootstrapFn` trims only `items` to 100 while preserving full counts, cursor, and `windowFloor`, `settleAnswer` centralizes answer reconciliation cleanly, `refreshScope` counts arrivals against `probeCursor`, retry recovery keeps painted rows intact, and all 2,670 unit/DOM tests, typecheck, lint, and static gates pass. Two branch-introduced defects were proved by execution in `src/app/_frontend/reader.tsx`: saving an already scroll-read (dimmed) article loses its row permanently when `/app-save` fails across a list read (MEDIUM), and a failed scope switch whose retry lands before an in-flight auto-mark settles lets that scroll-read row reappear dimmed in the new scope (LOW). Fix Finding 1 before opening the PR; Finding 2 can ride with it or ship as a follow-up.

## Approach decisions

- Track confirmed removal state (`serverRemoved`) separately from confirmed read state (`server`) in `followMark`'s `lateMarksRef` entries, and record whether a held-back row was dropped by a refresh (`{ row, refresh }`) in `heldBackRef` only while a mark/save is still in flight (`waiting > 0`). This keeps read-count reconciliation (`read`) orthogonal to list-removal rollback (`removed`), fixes both the `early` and `late` failed-save races on already scroll-read articles, avoids resurrecting rows that a real Refresh legitimately cleared, and eliminates retaining settled marks in `heldBackRef`.
- Mark rows removed by the scope-switch layout effect (`useIsomorphicLayoutEffect` on `listScopeKey`) as `removed: true` in `lateMarksRef` (mirroring `removeItems` at `reader.tsx:4511-4514`), rather than keeping `dropReadRef.current = true` across `.catch`, so a failed Refresh still does not unexpectedly clear dimmed scroll-read rows on retry while a failed scope switch keeps them out.
- Remediation of Finding 1 (`eda6e9d`) replaces the first decision above. `readClearsRef` counts the times the articles read by scrolling left the list for good (a refresh, a change of scope, Mark all read, an unsubscribe), and a failed save compares it in `putRowBack`, as `genAtApply` and `listGenRef` already do. `serverRemoved` was rejected: a scroll mark answered while the save is in flight would record the save's removal as confirmed.

## Confirmed Issues

### 1. Saving an already scroll-read article loses its row from the list when the save fails across a list read — MEDIUM

- **Location:** `src/app/_frontend/reader.tsx:1039-1040`, `src/app/_frontend/reader.tsx:1304`, `src/app/_frontend/reader.tsx:3213-3238`, `src/app/_frontend/reader.tsx:4511-4514`
- **Attribution:** Introduced by `807222b5caad6aec93b4af1dce3dc1d44c099ca7` (`riverbed#125 Send the first 100 articles with the page, and settle every later answer in one place`). Verified with `git show b96cd849f3aae1fe81356ada3f831a87ab3cd73b:src/app/_frontend/reader.tsx | grep -n -E "followMark|lateMarksRef|heldBackRef"`: on `$BASE`, `followMark` and `lateMarksRef` did not exist and `heldBackRef` tracked only `autoMarksInFlightRef`, so an `early` mount read still included the scroll-read row and returned it to the list rather than filtering it out and discarding it. On this branch, `settleAnswer` filters the row out of an `early` read into `heldBackRef`, and `followMark` refuses to put it back when `/app-save` fails (and on a `late` read, the row is absent from both `answer.items` and `shown.items`, so neither `heldBackRef` nor `putRowBack` restores it).
- **Real-world trigger:** In the default River mode on a slow connection, a reader scrolls past an article (auto-marking it read on the server while keeping it dimmed in the list with its Save control), then clicks Save on that dimmed article while the mount list read (or a background poll) is still in flight. `/app-save` runs live extraction (seconds) and fails after the list read lands. The user gets the failure toast with Retry, while the article row disappears from the list and cannot be un-read, opened, or re-saved from the list.

**Evidence** — `src/app/_frontend/reader.tsx:3213-3238`:
```ts
  const followMark = async <T extends { ok: boolean }>(itemId: string, read: boolean, send: () => Promise<T>): Promise<T> => {
    const known = lateMarksRef.current.get(itemId)
    const late = known ?? {
      row: itemsRef.current.find((i) => i.id === itemId) ?? (openItemRef.current?.id === itemId ? openItemRef.current : undefined),
      read,
      removed: false,
      waiting: 0,
      server: Boolean(stateByIdRef.current[itemId]?.readAt),
    }
    const intend = (next: boolean) => {
      late.read = next
      if (!next) late.removed = false
    }
    ...
    if (outcome.ok) late.server = read
    if (late.waiting > 0) return outcome
    intend(late.server)
    const row = heldBackRef.current.get(itemId)
    heldBackRef.current.delete(itemId)
    if (row && !late.read) replaceItems(restoreRemovedRow(itemsRef.current, [row], itemId, false), { refresh: false })
    return outcome
  }
```

**Failure mode** — When an article (`a1`) has already been auto-marked read by scrolling, `late.server` is `true` while the row remains visible (dimmed) in the River list (`removed: false`). Saving `a1` calls `followMark('a1', true, ...)` and `runSave`'s `apply` calls `removeItems(['a1'])`, which removes `a1` from `items` and sets `late.removed = true`. If an in-flight non-refresh `loadUnread()` lands before `/app-save` fails:
1. On an `early` answer (server still had `a1` unread), `settleAnswer` sees `mark.read && mark.removed`, excludes `a1` from `next`, puts `a1` into `heldBackRef`, and `loadUnread` increments `listGenRef`. When `/app-save` fails, `runSave`'s `rollback` skips `putRowBack` because `listGenRef !== genAtApply`, and `followMark` sets `late.read = late.server` (`true`), leaves `late.removed = true`, deletes `a1` from `heldBackRef`, and skips `replaceItems` because `!late.read` is `false`.
2. On a `late` answer (server already had `a1` read from the auto-mark), `a1` is absent from both `answer.items` and `shown.items`, so `heldBack` never receives `a1`, `listGenRef` increments, and when `/app-save` fails neither `putRowBack` nor `followMark` restores `a1`.

Proved by execution (`docs/reviews/riverbed-125/repro/review-1.repro.test.tsx`): in both `early` and `late` cases, after `/app-save` responds 500, `mounted().slice(0, 3)` is `['a0', 'a2', 'a3']` instead of `['a0', 'a1', 'a2']`.

**Recommended fix** —
```diff
--- a/src/app/_frontend/reader.tsx
+++ b/src/app/_frontend/reader.tsx
@@ -1036,8 +1036,8 @@ function ReaderPage() {
   // to the answer, and the rows it leaves out wait here in case their mark fails.
   // `waiting` counts the requests with no answer, and `server` is what the last one that
   // worked left behind.
-  const lateMarksRef = useRef(new Map<string, LateMark & { waiting: number; server: boolean }>())
-  const heldBackRef = useRef(new Map<string, UnreadItem>())
+  const lateMarksRef = useRef(new Map<string, LateMark & { waiting: number; server: boolean; serverRemoved: boolean }>())
+  const heldBackRef = useRef(new Map<string, { row: UnreadItem; refresh: boolean }>())
   // The newest Mark all read. A list read that overlapped one cannot be used at all.
   const markAllRef = useRef<{ running: boolean; settled: Promise<unknown> }>({ running: false, settled: Promise.resolve() })
@@ -1301,7 +1301,15 @@ function ReaderPage() {
           capped,
           stays: staysWhenRead,
         })
-        for (const row of heldBack) heldBackRef.current.set(row.id, row)
+        if (refresh) {
+          for (const entry of heldBackRef.current.values()) entry.refresh = true
+        }
+        for (const row of heldBack) {
+          if ((lateMarksRef.current.get(row.id)?.waiting ?? 0) > 0) heldBackRef.current.set(row.id, { row, refresh })
+        }
+        if (!refresh) {
+          for (const [id, late] of lateMarksRef.current) {
+            if (late.waiting > 0 && late.removed && !late.serverRemoved && late.row && staysWhenRead(late.row) && !heldBackRef.current.has(id)) {
+              heldBackRef.current.set(id, { row: late.row, refresh: false })
+            }
+          }
+        }
         // Mirrored into the ref SYNCHRONOUSLY, not left to the next render.
@@ -1755,7 +1763,7 @@ function ReaderPage() {
     // Optimistic clear: remove the scope's loaded items and zero its counts now.
     listGenRef.current += 1
-    for (const [id, row] of heldBackRef.current) if (inScope.has(row.feedId)) heldBackRef.current.delete(id)
+    for (const [id, entry] of heldBackRef.current) if (inScope.has(entry.row.feedId)) heldBackRef.current.delete(id)
@@ -2460,7 +2468,7 @@ function ReaderPage() {
   /** A feed the user left takes its rows with it, the read ones too. */
   const removeFeedRows = (feedId: string) => {
-    for (const [id, row] of heldBackRef.current) if (row.feedId === feedId) heldBackRef.current.delete(id)
+    for (const [id, entry] of heldBackRef.current) if (entry.row.feedId === feedId) heldBackRef.current.delete(id)
     const next = itemsRef.current.filter((i) => i.feedId !== feedId)
@@ -3216,24 +3224,27 @@ function ReaderPage() {
     const late = known ?? {
       row: itemsRef.current.find((i) => i.id === itemId) ?? (openItemRef.current?.id === itemId ? openItemRef.current : undefined),
       read,
       removed: false,
       waiting: 0,
       server: Boolean(stateByIdRef.current[itemId]?.readAt),
+      serverRemoved: false,
     }
-    const intend = (next: boolean) => {
+    const intend = (next: boolean, removed?: boolean) => {
       late.read = next
-      if (!next) late.removed = false
+      if (removed !== undefined) late.removed = removed
+      else if (!next) late.removed = false
     }
     intend(read)
     late.waiting += 1
     lateMarksRef.current.set(itemId, late)
     const outcome = await send()
     late.waiting -= 1
-    if (outcome.ok) late.server = read
+    if (outcome.ok) {
+      late.server = read
+      late.serverRemoved = late.removed
+    }
     if (late.waiting > 0) return outcome
-    intend(late.server)
-    const row = heldBackRef.current.get(itemId)
+    intend(late.server, late.serverRemoved)
+    const held = heldBackRef.current.get(itemId)
     heldBackRef.current.delete(itemId)
-    if (row && !late.read) replaceItems(restoreRemovedRow(itemsRef.current, [row], itemId, false), { refresh: false })
+    if (held && (!late.read || (!late.removed && !held.refresh))) {
+      replaceItems(restoreRemovedRow(itemsRef.current, [held.row], itemId, false), { refresh: false })
+    }
     return outcome
   }
@@ -4510,7 +4521,10 @@ function ReaderPage() {
     const removeSet = new Set(ids)
     for (const id of removeSet) {
       const late = lateMarksRef.current.get(id)
-      if (late) late.removed = true
+      if (late) {
+        late.removed = true
+        if (late.waiting === 0) late.serverRemoved = true
+      }
     }
```

**Remediation brief**
- **Design intent:** `lateMarksRef` tracks two orthogonal facts about an item while a mark or save overlaps a list read: whether the item is read (`read` / `server`, governing unread counts and unread-preservation) and whether the item has left the unread list (`removed` / `serverRemoved`, governing row exclusion and rollback). A River auto-read leaves the row in the list (`read: true, removed: false`), whereas a save or manual mark-read removes it (`read: true, removed: true`). When a save on an already scroll-read row fails after a non-refresh list read, `read` stays `true` (still read on server, count unchanged) while `removed` reverts to `false` and the held row returns to the list dimmed. If a real Refresh (`refresh: true`) intervened while the save was in flight, an already-read row must not return because Refresh clears scroll-read rows; an unread row whose mark/save failed must still return even after a Refresh.
- **Full surface:**
  - `src/app/_frontend/reader.tsx:1039-1040` (`lateMarksRef` and `heldBackRef` type declarations)
  - `src/app/_frontend/reader.tsx:1304` (`loadUnread` recording `heldBackRef` entries and marking existing entries on `refresh: true`)
  - `src/app/_frontend/reader.tsx:1758` (`markAllInScope` clearing `heldBackRef` entries by `entry.row.feedId`)
  - `src/app/_frontend/reader.tsx:2463` (`removeFeedRows` clearing `heldBackRef` entries by `entry.row.feedId`)
  - `src/app/_frontend/reader.tsx:3213-3238` (`followMark` tracking `serverRemoved` and restoring held rows on `!late.read || (!late.removed && !held.refresh)`)
  - `src/app/_frontend/reader.tsx:4511-4514` (`removeItems` setting `late.serverRemoved = true` when `late.waiting === 0`, e.g. `finishExit` removing a swiped row after `mark` already settled)
  - `src/app/_frontend/readerKeepRead.test.tsx` (add regression test cases for saving a scroll-read article when `/app-save` fails after an `early` and `late` mount read, plus the case where a Refresh intervenes so the already-read row stays cleared)
- **Must preserve:**
  - Failed manual mark-read or failed save on an **unread** article still restores the row undimmed and restores the unread count (`src/app/_frontend/readerKeepRead.test.tsx`: `puts an article back that was marked read/saved when the request fails after the rest arrived`).
  - Successful manual mark-read, swipe, or save still keeps the row out and counts it once on both `early` and `late` reads (`src/app/_frontend/readerKeepRead.test.tsx`).
  - Failed auto-read across a Refresh still restores the unread row (`src/app/_frontend/readerKeepRead.test.tsx`).
  - Failed save on a scroll-read article across a **Refresh** (`refresh: true`) does not reinsert the already-read row.
  - `markAllInScope` and `removeFeedRows` still evict matching feed entries from `heldBackRef` so a late mark failure never resurrects rows from a cleared or unsubscribed feed.
  - `restoreRemovedRow` remains idempotent if the row is already present in `itemsRef.current`; if the user switched scope before the failure, `scopedItems` keeps foreign-feed rows hidden and the next scope switch reloads cleanly.
  - Existing suites: `src/app/_frontend/readerKeepRead.test.tsx`, `src/app/_frontend/readerAnswer.test.ts`, `src/app/_frontend/readerPage.test.tsx`.
- **Do not touch:** Do not alter `settleAnswer`'s `goes` or count-adjustment logic in `src/app/_frontend/readerAnswer.ts`, and do not change the failed-save-before-mount-read path (cleared in Reviewed and Dismissed below).
- **Proof:**
  `pnpm exec vitest run --config docs/reviews/riverbed-125/repro/review-1.vitest.config.ts --root .`
  Currently fails on both `Finding 1` cases (`early` and `late`) with `expected [ 'a0', 'a2', 'a3' ] to deeply equal [ 'a0', 'a1', 'a2' ]`; both must pass after the fix.

### 2. A failed scope switch whose retry lands before an in-flight auto-mark settles lets scroll-read articles reappear dimmed in the new scope — LOW

- **Location:** `src/app/_frontend/reader.tsx:1337-1340`, `src/app/_frontend/reader.tsx:1352-1359`, `src/app/_frontend/reader.tsx:4170-4176`
- **Attribution:** Introduced by `807222b5caad6aec93b4af1dce3dc1d44c099ca7` (`riverbed#125 Send the first 100 articles with the page, and settle every later answer in one place`). Verified with `git show b96cd849f3aae1fe81356ada3f831a87ab3cd73b:src/app/_frontend/reader.tsx | grep -n retryUnansweredList` (0 matches): `$BASE` did not retry failed scope reads through `fireLoadUnread()`.
- **Real-world trigger:** In River mode on a slow or flaky connection, a reader scrolls past an article in `All` (starting its auto-mark POST), then immediately selects that article's feed or folder in the sidebar. The first scoped `GET /app-reader/unread` fails (e.g. 502), `.catch` resets `dropReadRef.current = false` and schedules `retryUnansweredList()` -> `fireLoadUnread()` (`dropRead: false`) 1 second later. If the retry is answered before the slow auto-mark commits on the server, `settleAnswer` runs with `refresh: false` and `late.removed === false`, so the scroll-read article reappears dimmed at the top of the newly opened feed or folder. Rated LOW because it requires two concurrent network faults (an auto-mark slow enough to overlap a 1s retry plus a failed first scoped GET) and causes only a dimmed row to linger until the next refresh or scope switch.

**Evidence** — `src/app/_frontend/reader.tsx:1335-1342` and `4170-4176`:
```ts
      .catch((err: unknown) => {
        // No later read clears the read articles for a refresh this one overtook.
        if (seq === loadSeqRef.current) {
          dropReadRef.current = false
          retryUnansweredList()
        }
        throw err
      })
```
```ts
  useIsomorphicLayoutEffect(() => {
    if (shownScopeRef.current === listScopeKey) return
    shownScopeRef.current = listScopeKey
    putAboveRef.current.clear()
    setItems((prev) => prev.filter((i) => !staysWhenRead(i)))
  }, [listScopeKey])
```

**Failure mode** — Switching scopes removes scroll-read rows from `items` directly via `setItems` in `useIsomorphicLayoutEffect`, bypassing `removeItems`, so `lateMarksRef.get(id).removed` stays `false`. When the scope effect's `loadUnreadQuietly({ dropRead: true })` fails once, `.catch` resets `dropReadRef.current = false` and `retryUnansweredList()` schedules `fireLoadUnread()` (which passes `dropRead = false`). On the retry, `settleAnswer` sees `refresh: false` and `mark.removed: false`, so `goes(row)` returns `false` and the already-scrolled-past row returns to `items` dimmed.

Proved by execution (`docs/reviews/riverbed-125/repro/review-1.repro.test.tsx`): `Finding 2` fails with `expected [ 'a0', 'a2', 'a4', 'a6', 'a8', ...(9) ] to not include 'a0'` (`a0` reappeared dimmed in `Outlet 1`).

**Recommended fix** —
```diff
--- a/src/app/_frontend/reader.tsx
+++ b/src/app/_frontend/reader.tsx
@@ -4171,6 +4171,12 @@ function ReaderPage() {
   useIsomorphicLayoutEffect(() => {
     if (shownScopeRef.current === listScopeKey) return
     shownScopeRef.current = listScopeKey
     putAboveRef.current.clear()
+    for (const late of lateMarksRef.current.values()) {
+      if (late.row && staysWhenRead(late.row)) {
+        late.removed = true
+        if (late.waiting === 0) late.serverRemoved = true
+      }
+    }
     setItems((prev) => prev.filter((i) => !staysWhenRead(i)))
   }, [listScopeKey])
```

**Remediation brief**
- **Design intent:** `riverbed#87` requires that picking another feed or folder clears articles read by scrolling, whether or not the scope's server read arrives immediately. Because `useIsomorphicLayoutEffect` already drops every `staysWhenRead` row from `items` on scope change, marking those same `lateMarksRef` entries as `removed = true` keeps `lateMarksRef` consistent with `items` (matching `removeItems`), so a retried scoped read with `refresh: false` still excludes them while holding them in `heldBackRef` in case their auto-mark fails. Keeping `dropReadRef.current = false` in `.catch` preserves the separate rule that a failed Refresh does not later sweep scroll-read rows on a background retry.
- **Full surface:**
  - `src/app/_frontend/reader.tsx:4170-4176` (`useIsomorphicLayoutEffect` on `listScopeKey`; depends on `serverRemoved` from Finding 1 if both land together, or sets `late.removed = true` alone if applied standalone)
  - `src/app/_frontend/readerKeepRead.test.tsx` (add regression test for a failed scope-switch fetch retrying while an auto-mark is still in flight)
- **Must preserve:**
  - Failed Refresh (`refreshScope`) on a cut list still leaves dimmed scroll-read rows in place when `retryUnansweredList()` subsequently completes the list.
  - If the in-flight auto-mark subsequently **fails**, `followMark` reverts `late.read` and `late.removed` to `false` and restores the unread row from `heldBackRef` into the list (if in the current scope).
  - Existing suites: `src/app/_frontend/readerKeepRead.test.tsx` (especially the scope-switch and retry tests) and `src/app/_frontend/readerAnswer.test.ts`.
- **Do not touch:** Do not remove `dropReadRef.current = false` from `loadUnread`'s `.catch` at `src/app/_frontend/reader.tsx:1338`, because that line protects a failed Refresh from clearing scroll-read rows on a later non-refresh read.
- **Proof:**
  `pnpm exec vitest run --config docs/reviews/riverbed-125/repro/review-1.vitest.config.ts --root .`
  Currently fails on `Finding 2` with `expected [ 'a0', 'a2', 'a4', 'a6', 'a8', ...(9) ] to not include 'a0'`; must pass after the fix.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- **Saving a scroll-read article that fails *before* an early mount read lands** (`src/app/_frontend/reader.tsx:3213-3238`, `src/app/_frontend/readerAnswer.ts:69`) — Executed against `ReaderPage` in jsdom: `runSave`'s `rollback` restores `a1` to `items` before the mount read arrives, and `mergeReload`'s `stays` predicate (`staysWhenRead`) keeps `a1` in the list even though `goes(a1)` filtered it from `answer.items`; `mounted().slice(0, 5)` stayed `['a0', 'a1', 'a2', 'a3', 'a4']`.
- **Mark all read failing after an overlapping mount read already returned** (`src/app/_frontend/reader.tsx:1275-1278`, `1771-1834`) — Executed against `ReaderPage` in jsdom: `markAll.settled` triggers a fresh read and `reloadAfterFailedMarkAll` supersedes it with `reloadListAndCounts()`; the list recovers cleanly with `['a0', 'a1', 'a2', 'a3', 'a4']`.
- **Switching from an older scoped feed back to All and tapping Refresh before All lands** (`src/app/_frontend/reader.tsx:1543`) — On `$BASE`, `isNew` was `!before.has(i.id)` with no cursor filter at all, so this pre-existing behaviour is unchanged by the branch, while the cut-list Refresh bug on `/reader` is fixed.
- **Replacing `scopeMountRef` with `effectScopeRef` in the scope effect** (`src/app/_frontend/reader.tsx:850`, `2599-2605`) — Verified against React StrictMode double-mount and unseeded mount (`loaded === false` has no sidebar feeds to click until `loadUnreadOnMount` sets `loaded = true`); stops StrictMode's second mount run from setting `dropReadRef.current = true` while still firing on every real scope change.
- **Using `unreadIn(sorted)` in `loadUnread` in place of `j.totalUnread`** (`src/app/_frontend/reader.tsx:1315`, `src/lib/unreadSummary.ts:591-594`) — Verified in `unreadSummary.ts` that `sidebarOf` adds every subscribed feed in `feedIds` to `folderMap` and sets `folderUnread` to the sum of its feeds, so `unreadIn(sorted)` equals `j.totalUnread` when no late marks adjust it and stays consistent with adjusted per-feed counts when late marks do.
- **`scripts/gate-first-hundred.mjs` suite membership and exit code** (`scripts/lib/gate-suites.mjs`, `scripts/lib/gate-setup.mjs`) — Verified `readerMembers()` automatically includes `gate-first-hundred.mjs` via `signInToReader`, and `assert` calls `countFailure()` which sets `process.exitCode = 1`, matching `gate-retirement.mjs`.
- **`scripts/gate-kick-failure.mjs` `waitTerminal` signature change and `nextKick` teardown** (`scripts/gate-kick-failure.mjs:167-192`, `456`, `531`, `641`) — Verified all 5 callers of `waitTerminal` pass either no argument or an options object; `nextKick` waits for the case's own `jobId` to reach a terminal outcome before the next case clears claims.
- **`scripts/gate-cursor-clock.mjs` probe acceleration wait** (`scripts/gate-cursor-clock.mjs:228-230`) — Waiting for `typeof window.__riverbedAccelerateProbe === 'function'` closes a real race where `domcontentloaded` preceded React mount and optional chaining silently skipped accelerating the probe.

## Minor / nits

- `src/app/_frontend/reader.tsx:2601-2604`: `listRetryRef.current.failures` is reset only when a read succeeds (`reader.tsx:1286`), not when switching to a different scope; if one scope failed 5 times (reaching the 15s backoff), switching to another scope that fails once starts at 15s instead of 1s.
- `src/app/_frontend/reader.tsx:572,1352-1359`: Unmounting `ReaderPage` while a `fetchUnread` is still in flight can still arm a retry timer if that fetch later rejects (low practical reach because `/reader` has no in-app `<Link>` navigations away from the route, only browser history navigation).
- `src/functions/readerBootstrap.functions.test.ts:74-91`: The first `it.each` (`small` feed/folder with 2 items) does not assert `seed.unread?.cut === false` (the second `it.each` does assert `cut: false` on `emptyFolder` and `cut: true` on all 4 >100 cases).

## Test quality

- **Tests added / modified:** 8 new tests in `src/app/_frontend/readerAnswer.test.ts`, 20 new tests in `src/app/_frontend/readerKeepRead.test.tsx`, 5 modified table cases in `src/functions/readerBootstrap.functions.test.ts`.
- **Green against `$BASE`:** Full base-checkout vitest run not executed (`git worktree add` is excluded from non-Claude runs); static diff inspection against `git show b96cd849f3aae1fe81356ada3f831a87ab3cd73b:...` confirms `readerAnswer.ts`, the 100-item seed cut and `cut` flag, `retryUnansweredList`, and cursor-filtered `isNew` did not exist at `$BASE`.
- **Removal tests found:** 0.
- **Tautology shapes found:** 0. All new tests assert literal expected outputs or rendered DOM state against the real `settleAnswer`, `getReaderBootstrapFn`, and `ReaderPage` implementations, and both non-DB suites (`readerBootstrap.functions.test.ts` and `readerKeepRead.test.tsx`) carry `WHAT THIS CANNOT OBSERVE.` notes pointing at their live browser gates (`gate-scope-persist.mjs`, `gate-retirement.mjs`, `gate-first-hundred.mjs`).

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm test` (189 files, 2,670 tests), and all 4 static source gates (`gate-emdash-oracle`, `gate-module-boundary`, `gate-capture-consumers`, `gate-optimistic-sources`) pass locally.
- **Live gates not yet verified in this review:** Run `pnpm gate gate-first-hundred`, `pnpm gate gate-cursor-clock`, and `pnpm gate gate-kick-failure` (or `pnpm gate:reader`) against a running lane server + MongoDB + Mailpit before merging.
- **Manual check from issue #125:** Scroll on an iPhone while the full list arrives.
- **Commit hygiene:** Working tree had 0 uncommitted files at review start; commit this review doc (and its `repro/` files) as `riverbed#125 pre-PR review 1`, or remediate Finding 1 first.

## Verdict

**Not ready to open PR as-is.** Fix **Finding 1 (MEDIUM)** before opening the PR (remediating **Finding 2 (LOW)** in the same pass is inexpensive and shares the same `lateMarksRef` mechanism, or it can ship as a follow-up ticket). Re-run `pnpm typecheck`, `pnpm lint`, `pnpm test`, the preserved repro (`docs/reviews/riverbed-125/repro/review-1.vitest.config.ts`), and the live reader gates (`gate-first-hundred`, `gate-cursor-clock`, `gate-kick-failure`) before merge.

## Remediation: 2026-12-31

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `eda6e9d` riverbed#125 pre-PR review 1 finding 1 | red to green: `pnpm exec vitest run src/app/_frontend/readerKeepRead.test.tsx`, and both `Finding 1` cases of the repro | 4 lines (what the counter means, why `putRowBack` takes it, and the read order in one test) | proved by execution; 5 mutants of the fix each fail one test |
| 2 (LOW) | not worked | the `Finding 2` repro case still fails | 0 | deferred: below MEDIUM, out of this pass |

The repro command in Finding 1 therefore still exits 1, on the `Finding 2` case alone.
