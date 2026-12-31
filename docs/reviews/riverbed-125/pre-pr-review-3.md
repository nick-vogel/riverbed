# Pre-PR review: riverbed#125 first 100 articles in the page (adversarial)

**Branch:** `riverbed-125-first-hundred` vs `origin/main` (merge-base `b96cd84` Merge pull request #147 from nick-vogel/riverbed-132-counts-only)
**Reviewed at:** HEAD `3551360` (riverbed#125 pre-PR review 2), working tree clean, 14 files total (10 non-review files), +1765 / −84 (+1039 / −84 excluding `docs/reviews/`)
**Reviewed against:** `nick-vogel/riverbed#125`, `docs/specs/riverbed-reader-v3.md`, `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-31
**Reviewer:** Gemini 4 Neon (high), adversarial pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Typecheck and lint | `pnpm typecheck && pnpm lint` | Pass (0 errors) |
| Changed unit suites | `pnpm exec vitest run src/app/_frontend/readerAnswer.test.ts src/app/_frontend/readerKeepRead.test.tsx src/functions/readerBootstrap.functions.test.ts` | Pass (3 files, 107 tests) |
| Gate suites and ESLint config tests | `pnpm exec vitest run scripts/lib/gate-suites.test.mjs scripts/lib/eslint-config.test.mjs` | Pass (2 files, 103 tests) |
| Diff hygiene (`void` policy and em-dashes) | `git diff b96cd84 -- src/ scripts/` filtered to added lines | Pass (the one new promise `void` carries a same-line reason comment; 0 em-dashes) |
| Attack 1: failed Save on auto-read row before early mount `loadUnread` lands | Executed via vitest jsdom harness | Held (`mergeReload` keeps row via `staysWhenRead`) |
| Attack 2: failed scope-switch retry with in-flight auto-mark | Executed via `docs/reviews/riverbed-125/repro/review-3.repro.test.tsx` (`Finding 2`) | **Broke** (cleared scroll-read rows `a0`, `a2` resurrected into Outlet 1) |
| Attack 3: failed mark-read on item already read on server before in-flight `loadUnread` lands | Executed via `docs/reviews/riverbed-125/repro/review-3.repro.test.tsx` (`Finding 1`) | **Broke** (`a1` stayed in list and `All` count inflated to `60` instead of `59`) |
| Attack 4: quieter feed -> All -> Refresh before All lands | Executed via `docs/reviews/riverbed-125/repro/review-3.repro.test.tsx` (`Finding 5`) | **Broke** (toast showed `"50 new items"` instead of `"Nothing new"`, pre-existing) |
| Attack 5: concurrent `Mark all read` across two feeds then switch to All | Executed via `docs/reviews/riverbed-125/repro/review-3.repro.test.tsx` (`Finding 4`) | **Broke** (Outlet 1's rows resurrected while its mark-all was still running, pre-existing) |
| Attack 6: article sheet at last seeded row with new arrival above (list and grid) | Executed via vitest jsdom harness | Held (stays open, `Next` enables and advances to `a40` in list and grid) |
| Attack 7: swipe + Undo where Undo and follow-up reload fail after early mount read | Executed via `docs/reviews/riverbed-125/repro/review-3.repro.test.tsx` (`Finding 6`) | **Broke** (`a1` left dimmed in unread list, pre-existing) |
| Attack 8: `getReaderBootstrapFn` boundaries (`100` vs `101`, scoped feed/folder > 100) | Executed via vitest against `payloadStandIn` | Held (`100` -> `cut: false`; `101` and scoped `120` -> 100 items, `cut: true`, unscoped counts/cursor/floor) |
| Attack 9: `settleAnswer` edge inputs (empty capped answer, `row: undefined`, missing feed, 0 clamp) | Executed via vitest | Held |
| Attack 10a: marking all seeded items read shows `Loading…` | Executed via vitest jsdom harness | Held |
| Attack 10b: retry backoff resets on scope switch | Executed via `docs/reviews/riverbed-125/repro/review-3.repro.test.tsx` (`Finding 3`) | **Broke** (fresh scope inherited 15s delay instead of 1s) |
| Attack 11: capped `All` reload after marking past-cap feed item read | Executed via vitest jsdom harness | Held (past-cap feed kept `9`, other feed updated to `51`, total `60`) |
| Attack 12: article marked read inside open sheet when early mount read lands | Executed via vitest jsdom harness | Held (sheet stayed anchored, count stayed `59`, row left on `Next`) |
| StrictMode mount scope effect and legacy `cut` omission | Static code trace (`src/app/_frontend/reader.tsx:568,2604-2610`) | Cleared |
| Live Playwright/Mongo gates (`gate-first-hundred.mjs`, `gate-cursor-clock.mjs`, `gate-kick-failure.mjs`) and iPhone scroll check | Requires live server, MongoDB, Mailpit, and iOS device | Not run |

**Overall:** The core cut-seed pipeline (`getReaderBootstrapFn`, `settleAnswer` happy paths, sheet paging past article 100 in list and grid, and the `Loading…` empty-seed guard) holds under attack. Two introduced MEDIUM defects broke by execution in `reader.tsx`: a failed mark or save stays in `lateMarksRef` and overrides an arriving `loadUnread` into resurrecting already-read items and inflating the sidebar count, and a failed scope-switch retry loses `dropRead` without marking layout-cleared rows as removed, resurrecting scroll-read rows into the new feed. Four LOW breaks (one introduced retry-backoff leak across scopes, three pre-existing untouched races) were also proven. Fix Findings 1 and 2 before merging; Findings 3 through 6 can ship as follow-ups.

## Confirmed Issues

### 1. Failed mark or save stays in `lateMarksRef` and makes an arriving `loadUnread` resurrect already-read items and inflate unread counts — MEDIUM
- **Location:** `src/app/_frontend/reader.tsx:3225-3249`
- **Attribution:** Introduced (`git log --oneline --reverse -S'const followMark' b96cd84..HEAD` -> `807222b riverbed#125 Send the first 100 articles with the page, and settle every later answer in one place`; `followMark` and `lateMarksRef` do not exist at `b96cd84`)
- **Real-world trigger:** A reader opens `/reader` on a cut list (slow mount `loadUnread` in flight) or triggers a background reload, and marks or saves an article that is already read on the server (e.g., read in another tab/device, or a prior timed-out mark that actually landed on the server). Their local mark/save fails (500/offline/timeout) before the in-flight `loadUnread` returns. The arriving `loadUnread` carries the server's authoritative state (article absent, count `59`), yet `settleAnswer` sees the leftover `{ read: false }` entry in `lateMarksRef`, treats it as an intentional mark-unread, keeps the read article in the unread list, and inflates the sidebar unread count to `60`. Symmetrically, a failed mark-unread on an article that is unread on the server leaves `{ read: true }` in `lateMarksRef` and subtracts 1 from the server's count.

**Evidence** — `src/app/_frontend/reader.tsx:3234-3248`
```ts
    const intend = (next: boolean) => {
      late.read = next
      if (!next) late.removed = false
    }
    intend(read)
    late.waiting += 1
    lateMarksRef.current.set(itemId, late)
    const outcome = await send()
    late.waiting -= 1
    if (outcome.ok) late.server = read
    if (late.waiting > 0) return outcome
    intend(late.server)
    const row = heldBackRef.current.get(itemId)
    heldBackRef.current.delete(itemId)
    if (row && !late.read) replaceItems(restoreRemovedRow(itemsRef.current, [row], itemId, false), { refresh: false })
```

**Failure mode** — Unread item `a1` (`totalUnread = 60`) is already read on the server (`readOnServer.add('a1')`, server count `59`) while mount `loadUnread` is in flight. User clicks `mark-read` on `a1`, which fails with HTTP 500; `followMark` sets `late.waiting = 0`, calls `intend(false)`, and leaves `a1 -> { row: a1, read: false, removed: false, waiting: 0, server: false }` in `lateMarksRef`. When mount `loadUnread` resolves without `a1` and with count `59`, `settleAnswer` evaluates `madeUnread(a1) === true` (`readerAnswer.ts:68`) and `!sent.has('a1') && !read` (`readerAnswer.ts:86`), producing `{ hasA1: true, count: '60' }` instead of `{ hasA1: false, count: '59' }`. Proved by `Finding 1` in `docs/reviews/riverbed-125/repro/review-3.repro.test.tsx`.

**Recommended fix**
```diff
--- a/src/app/_frontend/reader.tsx
+++ b/src/app/_frontend/reader.tsx
@@ -1038,7 +1038,7 @@ function ReaderPage() {
   // `waiting` counts the requests with no answer, and `server` is what the last one that
   // worked left behind.
-  const lateMarksRef = useRef(new Map<string, LateMark & { waiting: number; server: boolean }>())
+  const lateMarksRef = useRef(new Map<string, LateMark & { waiting: number; server: boolean; changed: boolean }>())
   const heldBackRef = useRef(new Map<string, UnreadItem>())
@@ -3227,6 +3227,7 @@ function ReaderPage() {
       removed: false,
       waiting: 0,
       server: Boolean(stateByIdRef.current[itemId]?.readAt),
+      changed: false,
     }
     const intend = (next: boolean) => {
       late.read = next
@@ -3237,9 +3238,13 @@ function ReaderPage() {
     lateMarksRef.current.set(itemId, late)
     const outcome = await send()
     late.waiting -= 1
-    if (outcome.ok) late.server = read
+    if (outcome.ok) {
+      late.server = read
+      late.changed = true
+    }
     if (late.waiting > 0) return outcome
     intend(late.server)
+    if (!late.changed) lateMarksRef.current.delete(itemId)
     const row = heldBackRef.current.get(itemId)
     heldBackRef.current.delete(itemId)
     if (row && !late.read) replaceItems(restoreRemovedRow(itemsRef.current, [row], itemId, false), { refresh: false })
```

**Remediation brief**
- **Design intent:** `lateMarksRef` holds only marks that are currently in flight (`waiting > 0`) or that actually changed the server (`changed === true`) since the newest `loadUnread` started. When all requests for an item finish with zero successes (`waiting === 0 && !changed`), no server mutation occurred during this window, so the entry must be deleted rather than kept as a synthetic override against the next arriving list answer.
- **Full surface:** `src/app/_frontend/reader.tsx:1041` (`lateMarksRef` type), `src/app/_frontend/reader.tsx:3225-3249` (`followMark`). Callers of `followMark` (`mark` at `reader.tsx:3290`, `runSave` at `reader.tsx:3648`) and consumer `settleAnswer` (`readerAnswer.ts:50-96`) need no signature changes.
- **Must preserve:**
  - While `waiting > 0`, `late` stays in `lateMarksRef` so an overlapping `loadUnread` still applies the optimistic state and records held-back rows in `heldBackRef`.
  - When a `loadUnread` landed while `waiting > 0` and placed the row in `heldBackRef`, and the mark/save then fails (`!changed`), `heldBackRef.current.get(itemId)` still runs after the `lateMarksRef` delete and restores the row via `replaceItems`.
  - When an earlier request in the same `late` entry succeeded (`changed === true`, e.g. `autoMarkRead` succeeded before a subsequent `unread` failed), the entry remains in `lateMarksRef` with `read = late.server` so an `early` `loadUnread` still applies the successful change.
  - All existing tests in `src/app/_frontend/readerKeepRead.test.tsx` and `src/app/_frontend/readerAnswer.test.ts` stay green.
  - Fix failure mode: if a mark timed out client-side (`MUTATION_TIMEOUT_MS`) and returned `outcome.ok === false` while actually succeeding on the server, deleting the entry lets the arriving `loadUnread` reconcile to the server's true state rather than overriding it back.
- **Do not touch:** `settleAnswer` in `src/app/_frontend/readerAnswer.ts` (Attack 9 held) and `mergeReload`'s `staysWhenRead` retention for failed saves on already-auto-read rows (Attack 1 held).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-125/repro/review-3.vitest.config.ts --root . -t "Finding 1:"`

---

### 2. Failed scope-switch retry loses `dropRead` without marking cleared scroll-read rows as removed, resurrecting them into the new scope — MEDIUM
- **Location:** `src/app/_frontend/reader.tsx:1337-1362`, `src/app/_frontend/reader.tsx:4183-4190`
- **Attribution:** Introduced (`git log --oneline --reverse -S'const retryUnansweredList' b96cd84..HEAD` -> `807222b riverbed#125 Send the first 100 articles with the page, and settle every later answer in one place`; on `b96cd84`, a failed scope switch did not schedule `retryUnansweredList` with `dropRead = false`)
- **Real-world trigger:** On a slow connection in River mode, a user scrolls past articles in `All` (firing `autoMarkRead` requests that are still in flight) and clicks a feed or folder in the sidebar. The layout effect immediately clears the dimmed scroll-read rows from screen, and the scope effect fetches that feed with `{ dropRead: true }`. If that first request fails once (502 or transient drop), `.catch` resets `dropReadRef.current = false` and `retryUnansweredList` retries 1 second later via `fireLoadUnread()` (`dropRead = false`). When the retry's server snapshot precedes the slow auto-mark, `settleAnswer` sees `refresh = false` and `late.removed = false`, and puts the already-cleared, already-read articles right back at the top of the feed dimmed with Undo buttons.

**Evidence** — `src/app/_frontend/reader.tsx:1337-1345` and `4183-4190`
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
  const shownScopeRef = useRef(listScopeKey)
  useIsomorphicLayoutEffect(() => {
    if (shownScopeRef.current === listScopeKey) return
    shownScopeRef.current = listScopeKey
    putAboveRef.current.clear()
    readClearsRef.current += 1
    setItems((prev) => prev.filter((i) => !staysWhenRead(i)))
  }, [listScopeKey])
```

**Failure mode** — User scrolls past `a0`, `a1`, `a2` in `All` (`autoMarkRead` in flight), clicks `Outlet 1` (`feed-1`), `Outlet 1`'s first `loadUnread` returns 502, and the 1s retry returns `early` (before `autoMarkRead` reached the server). Even after `autoMarkRead` resolves ok, `a0` and `a2` remain mounted at the top of `Outlet 1`. Proved by `Finding 2` in `docs/reviews/riverbed-125/repro/review-3.repro.test.tsx`.

**Recommended fix**
```diff
--- a/src/app/_frontend/reader.tsx
+++ b/src/app/_frontend/reader.tsx
@@ -4186,6 +4186,11 @@ function ReaderPage() {
     shownScopeRef.current = listScopeKey
     putAboveRef.current.clear()
     readClearsRef.current += 1
+    for (const item of itemsRef.current) {
+      if (!staysWhenRead(item)) continue
+      const late = lateMarksRef.current.get(item.id)
+      if (late) late.removed = true
+    }
     setItems((prev) => prev.filter((i) => !staysWhenRead(i)))
   }, [listScopeKey])
```

**Remediation brief**
- **Design intent:** Whenever a row is removed from `items` on screen, its `lateMarksRef` entry must have `removed = true` so `settleAnswer` keeps it out of any non-refresh reload that was read before its mark reached the server (and places it in `heldBackRef` so `followMark` restores it if the mark fails). `removeItems` (`reader.tsx:4526-4529`) already upholds this invariant; `shownScopeRef`'s layout effect bypassed `removeItems` with a direct `setItems` filter and missed the `late.removed = true` update.
- **Full surface:** `src/app/_frontend/reader.tsx:4183-4191` (`shownScopeRef` layout effect). Keep `reader.tsx:1341` (`dropReadRef.current = false` on `.catch`) intact so a failed manual Refresh does not clear scroll-read rows on a later background retry.
- **Must preserve:**
  - If the in-flight `autoMarkRead` subsequently fails after the scope retry held the row back in `heldBackRef`, `followMark` (`reader.tsx:3246-3248`) sees `!late.read` and restores the unread row into `items`.
  - A failed manual Refresh on a cut `All` list still leaves `dropReadRef.current = false` and keeps scroll-read rows dimmed when `retryUnansweredList` retries.
  - All tests in `src/app/_frontend/readerKeepRead.test.tsx` (including `'leaves it out when the save fails after opening its feed, when the first answer fails'`) stay green.
  - Fix failure mode: if `itemsRef.current` had not yet been updated for a newly-rendered scope (impossible here because `itemsRef.current = items` assigns during render at line 4223 before layout effects commit), a row dropped by `setItems` would miss the flag; because render always precedes `useIsomorphicLayoutEffect`, `itemsRef.current` matches `prev` before the filter.
- **Do not touch:** `effectScopeRef` (`reader.tsx:2604-2610`, cleared in StrictMode check) and `loadUnread`'s `.catch` `dropReadRef.current = false` reset (`reader.tsx:1341`).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-125/repro/review-3.vitest.config.ts --root . -t "Finding 2:"`

---

### 3. Retry backoff counter is not reset on scope switch — LOW
- **Location:** `src/app/_frontend/reader.tsx:2604-2610`
- **Attribution:** Introduced (`git log --oneline --reverse -S'listRetryRef' b96cd84..HEAD` -> `807222b riverbed#125 Send the first 100 articles with the page, and settle every later answer in one place`)
- **Real-world trigger:** During a brief outage, retries on one unanswered scope (`All` or a feed) climb the `LIST_RETRY_MS` ladder to 15 seconds. The user clicks a different feed in the sidebar (which renders `Loading…`), and its first fetch fails once right as connectivity returns. Instead of retrying in 1 second, the new scope waits the full 15 seconds inherited from the previous scope.

**Evidence** — `src/app/_frontend/reader.tsx:1355-1362` and `2604-2610`
```ts
  const retryUnansweredList = () => {
    const retry = listRetryRef.current
    if (!loadedRef.current || answeredScopeRef.current === scopeKeyOf(selectedFeedRef.current, selectedFolderRef.current)) return
    const wait = LIST_RETRY_MS[Math.min(retry.failures, LIST_RETRY_MS.length - 1)]
    retry.failures += 1
    clearTimeout(retry.timer)
    retry.timer = setTimeout(fireLoadUnread, wait)
  }
```
```ts
  useEffect(() => {
    const scope = scopeKeyOf(selectedFeed, selectedFolder)
    const changed = scope !== effectScopeRef.current
    effectScopeRef.current = scope
    if (!loaded || !changed) return
    void loadUnreadQuietly({ dropRead: true })
  }, [selectedFeed, selectedFolder])
```

**Failure mode** — After 5 failed reads on `All`, switching to `Outlet 1` and failing its first read once produces no retry within `1_500ms` (`reads.length` remains `7` instead of `8`). Proved by `Finding 3` in `docs/reviews/riverbed-125/repro/review-3.repro.test.tsx`.

**Recommended fix**
```diff
--- a/src/app/_frontend/reader.tsx
+++ b/src/app/_frontend/reader.tsx
@@ -2606,6 +2606,7 @@ function ReaderPage() {
     const changed = scope !== effectScopeRef.current
     effectScopeRef.current = scope
     if (!loaded || !changed) return
+    listRetryRef.current.failures = 0
     void loadUnreadQuietly({ dropRead: true })
   }, [selectedFeed, selectedFolder])
```

**Remediation brief**
- **Design intent:** `LIST_RETRY_MS` backs off repeated failures of the same unanswered scope. Switching to a new scope is a new user-initiated load and should start its retry schedule from `LIST_RETRY_MS[0]` (1s).
- **Full surface:** `src/app/_frontend/reader.tsx:2604-2610` (scope-change effect). `loadUnread` already cancels any pending timer (`clearTimeout(listRetryRef.current.timer)` at line 1261) and resets `failures` to `0` on success (line 1289).
- **Must preserve:** StrictMode double mount must still skip this effect (`!changed`), and backoff on repeated failures within one scope (`readerKeepRead.test.tsx` `'asks again on its own when the answer fails'`) must remain intact.
- **Do not touch:** `LIST_RETRY_MS` values (`reader.tsx:398`) and the `answeredScope` guard in `retryUnansweredList` (`reader.tsx:1357`).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-125/repro/review-3.vitest.config.ts --root . -t "Finding 3:"`

---

### 4. `markAllRef` tracks only the single newest `Mark all read`, letting a second mark-all clear the overlap guard while the first is still running — LOW
- **Location:** `src/app/_frontend/reader.tsx:1044`, `src/app/_frontend/reader.tsx:1262-1280`, `src/app/_frontend/reader.tsx:1775-1776`
- **Attribution:** Pre-existing, untouched (`b96cd84` had no `markAllRef` at all, so any `loadUnread` overlapping a pending `Mark all read` resurrected items; `807222b` closed the single-mark-all overlap while leaving two overlapping mark-alls across different scopes unguarded)
- **Real-world trigger:** A user marks a large feed (`Outlet 1`) all read (request takes a second or two), switches to a small feed (`Outlet 2`) and marks it all read (finishes immediately), then switches to `All` before `Outlet 1`'s request finishes on the server. Because `Outlet 2`'s mark-all overwrote `markAllRef.current` and then set `running = false`, `All`'s `loadUnread` does not wait for `Outlet 1` and resurrects `Outlet 1`'s items and counts back onto the screen.

**Evidence** — `src/app/_frontend/reader.tsx:1262-1280` and `1775-1776`
```ts
    const markAll = markAllRef.current
    const overlapsMarkAll = markAll.running
...
        if (overlapsMarkAll || markAll !== markAllRef.current) {
          return markAllRef.current.settled.then(() => (seq === loadSeqRef.current ? loadUnread() : null))
        }
```
```ts
    const markPromise = sendMarkAll(scopeBody)
    const markAll = { running: true, settled: markPromise.then(() => void (markAll.running = false)) }
    markAllRef.current = markAll
```

**Failure mode** — `Outlet 1`'s `Mark all read` is still pending, `Outlet 2`'s `Mark all read` finishes, and switching to `All` loads an `early` answer containing `Outlet 1`'s items: 14 of `Outlet 1`'s rows (`a0`, `a2`, ..., `a26`) reappear in `All` instead of `[]`. Proved by `Finding 4` in `docs/reviews/riverbed-125/repro/review-3.repro.test.tsx`.

**Recommended fix**
```diff
--- a/src/app/_frontend/reader.tsx
+++ b/src/app/_frontend/reader.tsx
@@ -1041,7 +1041,7 @@ function ReaderPage() {
   const lateMarksRef = useRef(new Map<string, LateMark & { waiting: number; server: boolean }>())
   const heldBackRef = useRef(new Map<string, UnreadItem>())
-  const markAllRef = useRef<{ running: boolean; settled: Promise<unknown> }>({ running: false, settled: Promise.resolve() })
+  const markAllRef = useRef<{ seq: number; running: Set<Promise<unknown>> }>({ seq: 0, running: new Set() })
@@ -1259,8 +1259,8 @@ function ReaderPage() {
     clearTimeout(listRetryRef.current.timer)
-    const markAll = markAllRef.current
-    const overlapsMarkAll = markAll.running
+    const markAllSeq = markAllRef.current.seq
+    const overlapsMarkAll = markAllRef.current.running.size > 0
@@ -1275,8 +1275,8 @@ function ReaderPage() {
-        if (overlapsMarkAll || markAll !== markAllRef.current) {
-          return markAllRef.current.settled.then(() => (seq === loadSeqRef.current ? loadUnread() : null))
+        if (overlapsMarkAll || markAllSeq !== markAllRef.current.seq) {
+          return Promise.all([...markAllRef.current.running]).then(() => (seq === loadSeqRef.current ? loadUnread() : null))
         }
@@ -1772,8 +1772,9 @@ function ReaderPage() {
     const markPromise = sendMarkAll(scopeBody)
-    const markAll = { running: true, settled: markPromise.then(() => void (markAll.running = false)) }
-    markAllRef.current = markAll
+    markAllRef.current.seq += 1
+    const settled = markPromise.finally(() => markAllRef.current.running.delete(settled))
+    markAllRef.current.running.add(settled)
```

**Remediation brief**
- **Design intent:** Any `loadUnread` that overlapped one or more `Mark all read` requests (whether already running when the read started or started before the read landed) must wait for all currently-running `Mark all read` requests to settle before re-reading the list. Tracking a monotonic `seq` plus a `Set` of active promises prevents a fast second `Mark all read` from hiding an older still-running one.
- **Full surface:** `src/app/_frontend/reader.tsx:1044` (`markAllRef`), `src/app/_frontend/reader.tsx:1262-1280` (`loadUnread`), `src/app/_frontend/reader.tsx:1775-1777` (`markAllInScope`).
- **Must preserve:** Single-scope `Mark all read` behavior (including `readerKeepRead.test.tsx` `'leaves the list empty after Mark all read when the server read it early/late'`), `reloadAfterFailedMarkAll`, and `Mark all read` Undo. If a third `Mark all read` begins while `Promise.all` waits, the recursive `loadUnread()` checks `running.size > 0` again and waits for it too.
- **Do not touch:** `sendMarkAll` in `src/app/_frontend/readerServerAdapter.ts` (catches errors and resolves to `null`, so `finally` always cleans up `running`).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-125/repro/review-3.vitest.config.ts --root . -t "Finding 4:"`

---

### 5. Switching from a quieter feed to `All` and tapping Refresh before `All` lands reports incumbent items as `"N new items"` — LOW
- **Location:** `src/app/_frontend/reader.tsx:1325`, `src/app/_frontend/reader.tsx:1543-1575`
- **Attribution:** Pre-existing, untouched (`git show b96cd84:src/app/_frontend/reader.tsx | grep -n -A3 'const arrived ='` shows `b96cd84` counted `fresh.filter((i) => !before.has(i.id)).length`, which already reported `"50 new items"` on this sequence; `807222b` added the `probeCursor` guard in `isNew`, which fixes Refresh on a cut SSR list as `riverbed#125` asked, while scoped reads still move `probeCursor` backwards at line 1325)
- **Real-world trigger:** A user has a busy feed (`Outlet 1`, newer items) and a quiet feed (`Outlet 2`, older items). They open `Outlet 2` (which sets `probeCursor` to `Outlet 2`'s older cursor), click `All`, and tap Refresh before `All`'s scope read lands. Every incumbent item in `Outlet 1` is absent from `before` and has `createdAt > probeCursor`, so the Refresh toast announces `"50 new items"` when 0 items arrived.

**Evidence** — `src/app/_frontend/reader.tsx:1543-1546`
```ts
    const before = new Set(items.map((i) => i.id))
    // The list on screen may be only the start of a longer one, so an article that was
    // not on it is new only when it arrived after the reader's own cursor.
    const isNew = (i: UnreadItem) => !before.has(i.id) && (!probeCursor || !i.createdAt || i.createdAt > probeCursor)
```

**Failure mode** — `Outlet 1` holds 50 articles (`createdAt` 4755..5000) and `Outlet 2` holds 10 articles (`createdAt` 955..1000). After visiting `Outlet 2` and switching to `All` with Refresh overtaking `All`'s read, the toast displays `"50 new items"` instead of `"Nothing new"`. Proved by `Finding 5` in `docs/reviews/riverbed-125/repro/review-3.repro.test.tsx`.

**Recommended fix**
```diff
--- a/src/app/_frontend/reader.tsx
+++ b/src/app/_frontend/reader.tsx
@@ -527,6 +527,7 @@ function ReaderPage() {
   // from its own clock, which would skew against the server clock that mints
   // `createdAt`.
   const [probeCursor, setProbeCursor] = useState<string | null>(initialCursor ?? null)
+  const refreshCursorRef = useRef<string | null>(initialCursor ?? null)
@@ -1322,7 +1323,10 @@ function ReaderPage() {
-          if (typeof j.cursor === 'string') setProbeCursor(j.cursor)
+          if (typeof j.cursor === 'string') {
+            setProbeCursor(j.cursor)
+            if (!refreshCursorRef.current || j.cursor > refreshCursorRef.current) refreshCursorRef.current = j.cursor
+          }
@@ -1543,7 +1547,8 @@ function ReaderPage() {
     const before = new Set(items.map((i) => i.id))
-    const isNew = (i: UnreadItem) => !before.has(i.id) && (!probeCursor || !i.createdAt || i.createdAt > probeCursor)
+    const seenCursor = refreshCursorRef.current
+    const isNew = (i: UnreadItem) => !before.has(i.id) && (!seenCursor || !i.createdAt || i.createdAt > seenCursor)
```

**Remediation brief**
- **Design intent:** `probeCursor` intentionally tracks the active scope's cursor so `useNewItemsProbe` checks arrivals for that scope (`unreadSummary.ts:703-705`), which means it moves backwards when opening a quieter feed. Refresh's `"N new items"` count needs a monotonic arrival high-water mark (`refreshCursorRef`) so moving from a quieter feed back to `All` never counts older incumbent articles as newly arrived.
- **Full surface:** `src/app/_frontend/reader.tsx:529` (state/ref init), `src/app/_frontend/reader.tsx:1325` (`loadUnread` cursor update), `src/app/_frontend/reader.tsx:1546` (`refreshScope` `isNew`).
- **Must preserve:** `probeCursor` passed to `useNewItemsProbe` (`reader.tsx:597`) must remain unchanged so scoped dot probing (`gate-dot`, `gate-cursor-clock`) is unaffected, and Refresh before a cut mount read lands must still report `"Nothing new"` for 0 arrivals and `"2 new items"` for 2 arrivals (`readerKeepRead.test.tsx:969`).
- **Do not touch:** `computeUnreadSummary` in `src/lib/unreadSummary.ts` and `getReaderBootstrapFn` in `src/functions/readerBootstrap.functions.ts`.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-125/repro/review-3.vitest.config.ts --root . -t "Finding 5:"`

---

### 6. Failed swipe Undo after an early mount `loadUnread` and failed follow-up reload leaves the swiped-away read article dimmed in the unread list — LOW
- **Location:** `src/app/_frontend/reader.tsx:3530-3537`
- **Attribution:** Pre-existing, untouched (`b96cd84` already ran `mergeReload` with an early mount `loadUnread` containing `a1`, re-inserting `a1` into `items` while `undo` was in flight, and `markReadWithUndoInner` called `loadUnreadQuietly` unconditionally without removing `a1` on a failed `mark(item.id, 'undo')`)
- **Real-world trigger:** On a slow connection, a user swipes an article left (`read` succeeds and removes the row), taps Undo on the toast while an early mount `loadUnread` is still in flight (which re-adds the row), and both the Undo request and its follow-up `loadUnreadQuietly` fail (500/offline). The article remains dimmed in the unread list with no Undo control until the user manually refreshes.

**Evidence** — `src/app/_frontend/reader.tsx:3530-3537`
```ts
        onClick: () => {
          void (async () => {
            // `mark` clears readAt but never re-adds a row it removed — the
            // in-row Undo button only exists while the row is still on screen.
            // A swiped row is gone, so the scope has to be refetched or Undo
            // silently does nothing visible.
            await mark(item.id, 'undo')
            await loadUnreadQuietly({ restored: item.id })
          })()
        },
```

**Failure mode** — `a1` is swiped away, Undo is clicked, `reads[0].early()` re-inserts `a1`, `sendMark('a1', 'undo')` returns 500, and the follow-up `loadUnreadQuietly` returns 502: `mounted()` still contains `a1` (dimmed, with `readAt` rolled back to read). Proved by `Finding 6` in `docs/reviews/riverbed-125/repro/review-3.repro.test.tsx`.

**Recommended fix**
```diff
--- a/src/app/_frontend/reader.tsx
+++ b/src/app/_frontend/reader.tsx
@@ -3533,7 +3533,11 @@ function ReaderPage() {
-            await mark(item.id, 'undo')
+            const outcome = await mark(item.id, 'undo')
+            if (!outcome.ok) {
+              if (itemsRef.current.some((i) => i.id === item.id)) removeItems([item.id])
+              return
+            }
             await loadUnreadQuietly({ restored: item.id })
```

**Remediation brief**
- **Design intent:** A failed swipe-Undo means the server still holds the item as read and `mark`'s rollback has already restored `readAt` and the count. If an early `loadUnread` re-inserted the row during the in-flight Undo, removing it locally keeps the list consistent with the failed Undo without relying on a follow-up network read during an outage.
- **Full surface:** `src/app/_frontend/reader.tsx:3530-3538` (`markReadWithUndoInner` Undo action handler).
- **Must preserve:** A successful swipe-Undo still calls `loadUnreadQuietly({ restored: item.id })` and keeps the scroll-anchor behavior tested by `readerKeepRead.test.tsx` (`'do not come back with a swipe that is undone, which shows its article again'`). Guarding `removeItems` on `itemsRef.current.some(...)` avoids an extra render when the row was never re-inserted.
- **Do not touch:** `finishExit` (`reader.tsx:4715-4765`) and `mark`'s `rollback` (`reader.tsx:3392-3428`).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-125/repro/review-3.vitest.config.ts --root . -t "Finding 6:"`

## Reviewed and Dismissed
- held: Attack 1 — failed Save on an auto-read article before early mount `loadUnread` lands kept the dimmed row on screen via `mergeReload`'s `staysWhenRead` predicate (`readerAnswer.ts:70`).
- held: Attack 6 — opening the last seeded article (`a39`) in the article sheet in both `list` and `grid` while mount `loadUnread` is held and a new article arrives above kept `a39` open, enabled `next-article` once the full list landed, and advanced to `a40`.
- held: Attack 8 — `getReaderBootstrapFn` exact boundary tests against `payloadStandIn`: `100` items returned `100` items with `cut: false`; `101` items and scoped feed/folder `120` items returned `100` items with `cut: true` and unscoped counts, cursor, and `windowFloor`.
- held: Attack 9 — `settleAnswer` edge inputs (empty capped answer, `row: undefined` mark, mark on unsubscribed feed absent from `answer.folders`, and 0-clamped `unreadCount`) returned clean results with no throw or negative count.
- held: Attack 10a — marking all seeded items read while mount `loadUnread` is held rendered `Loading…` instead of `"You're all caught up"`.
- held: Attack 11 — capped `All` reload after marking a past-cap feed item read preserved that feed's count (`9`) while updating another feed (`51`) and `All` (`60`).
- held: Attack 12 — marking an article read inside the open article sheet kept the sheet anchored and count at `59` when an early mount `loadUnread` landed, then removed the row when advancing to `Next`.
- cleared: `src/app/_frontend/reader.tsx:568` — `!initialUnread.cut` evaluates to `true` when `cut` is omitted in existing fixtures or legacy callers, initializing `answeredScope` to the current scope rather than triggering spurious retries.
- cleared: `src/app/_frontend/reader.tsx:2604-2610` — React StrictMode's second mount run sees `scope === effectScopeRef.current` (`changed === false`) and does not fire `loadUnreadQuietly({ dropRead: true })`.
- not run: Live Playwright/MongoDB gates (`scripts/gate-first-hundred.mjs`, `scripts/gate-cursor-clock.mjs`, `scripts/gate-kick-failure.mjs`) and the iPhone scroll-while-list-arrives check — live dev server, MongoDB, Mailpit, and iOS device are outside this pass's scope (plain scripts and the jsdom runner cannot observe the real browser, Mongo queries, or iOS scroll compositor).

## Verdict
**Not ready to merge:** 2 MEDIUM breaks (Findings 1 and 2, both introduced) are merge blockers and must be fixed before merging. 4 LOW breaks (Finding 3 introduced; Findings 4, 5, and 6 pre-existing untouched) can ship as follow-ups.

## Remediation: 2026-12-31

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `dd95265` riverbed#125 pre-PR review 3 finding 1 | red to green: 4 of the 5 new cases in `readerKeepRead.test.tsx` (the fifth pins an earlier read that worked and was green before), and the `Finding 1` repro case | 0 new lines, 1 extended to name `changed` | proved by execution; 3 mutants of the fix each fail at least one test |
| 2 (MEDIUM) | `afaa2c3` riverbed#125 pre-PR review 3 finding 2 | red to green: both new cases in `readerKeepRead.test.tsx` (the marks work, the marks fail), and the `Finding 2` repro case | 0 | proved by execution |
| 3 to 6 (LOW) | not worked | their 4 repro cases still fail | 0 | deferred: below MEDIUM, out of this pass |

The repro config of this review therefore still exits 1, on the cases of Findings 3 to 6 alone. After both fixes: `readerKeepRead.test.tsx` passes with the 11 tests of `eda6e9d` in it, the 3 cases of the review 1 repro pass, the unit suite passes (189 files, 2,688 tests), and `pnpm typecheck`, `pnpm lint` and `gate-first-hundred` pass. Not run: `gate-cursor-clock`, `gate-kick-failure`, the rest of the reader suite, and the iPhone scroll check.

## Approach decisions

- A late mark counts against a list answer only while it is on its way, or when one worked since the newest list read was sent (`changed`). `loadUnread` resets `changed` for the marks still on their way. The review's diff had no reset: there, a Mark unread sent before a new read and refused after it kept the older read in force, and the count was one too low.
- The scope-change layout effect sets `removed` on every late mark that is a read, without asking `staysWhenRead` for each row on screen. `dropReadRef` still resets when a read fails, so a failed Refresh keeps the read articles.
