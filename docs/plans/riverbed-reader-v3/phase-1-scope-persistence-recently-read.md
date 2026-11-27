---
title: Riverbed Reader v3 — Phase 1: scope persistence + Recently Read
status: approved
spec: ../../specs/riverbed-reader-v3.md
phase: 1
asana: 1216805471762484
created: 2026-07-22
updated: 2026-07-22
---

# Phase 1 — scope persistence + Recently Read

Closes the two daily-use scope/history irritants: the selected feed/folder is lost on
refresh (drops to All, with the All-flash the v2 FOUC work fought), and Recently Read
grows unbounded while its article sheet wrongly pages. The SSR seed infrastructure that
killed the v2 refresh FOUC already exists; this phase threads a scope through it.

## AC ledger

- **Closes:** AC 1, 2, 3, 4, 5, 6, 7, 8.
- **Opens for later phases:** AC 9–14 (Phase 2, folder management), AC 15–21 (Phase 3,
  article sheet). None of those are touched here.

## Current-state facts (verified against source 2026-07-22)

- Scope is pure React state: `selectedFeed` / `selectedFolder` (`reader.tsx` ~342/347).
  **No URL involvement today.** Scope is set from MULTIPLE call sites, not just the main
  sidebar — before wiring the Step 2 URL-sync helper, **grep every `setSelectedFeed(`
  and `setSelectedFolder(` call site** and funnel each through the helper. Known sites
  include the sidebar (~1819, 1847, 1969, 2059), the **folder-detail feed row (~2545)**,
  and the **defensive unsubscribe-while-selected reset (~835)** — the fixed list is a
  starting point, not exhaustive; the grep is the source of truth (a missed site drops
  scope on refresh for that entry path — an AC 1 regression the main-sidebar gate won't
  catch).
- The reader route (`reader.tsx` ~85) is `createFileRoute('/_frontend/reader')` with
  `loader: async () => await getReaderBootstrapFn()` — no search params, no deps.
- `getReaderBootstrapFn` (`src/functions/readerBootstrap.functions.ts`) is a
  `createServerFn({ method: 'GET' }).handler(...)` taking NO input; it calls
  `computeUnreadSummary({ payload, req, user })` unscoped and seeds
  `unread` + `allFolders` into the first paint. This is the v2 AC 24 FOUC seed. **AC 24
  (no-flash) has NO automated gate today — v2 verified it by manual before/after
  capture only** (per that phase's review log). Step 1 adds the first real assertion.
- **`getReaderBootstrapFn:62` currently does `const unread = 'folders' in summary ? {…}
  : null`.** Since the scoped `computeUnreadSummary` branch returns `{ ok, items,
  scoped: true }` (NO `folders` key), a scoped call collapses to `unread: null` today —
  Step 1 MUST change this line and the `ReaderBootstrap.unread` type to carry the scoped
  payload through. Relatedly, `reader.tsx:339` unconditionally reads
  `initialUnread.folders` (`sortFolders(initialUnread.folders)`), which breaks if the
  scoped seed lacks `folders`. The scoped seed must keep serving last-known
  `folders`/`totalUnread` (sidebar counts don't change with scope) rather than nulling
  them.
- `computeUnreadSummary` (`src/lib/unreadSummary.ts` ~40) ALREADY accepts
  `scopeFeed?` / `scopeFolder?` and returns `{ ok: true; scoped: true; items }` for a
  scoped call vs. the `{ folders; items; totalUnread }` branch when unscoped.
- SSR seed hydrates `folders`/`items`/`totalUnread`/`loaded`/`scopeMountRef` from
  `initialUnread` (~339–363); the mount effect (~895) unconditionally calls
  `loadUnread()`, while the scope-change effect (~900–913) skips its own mount run via
  `scopeMountRef` to avoid double-fetching. For the scoped seed to converge cleanly,
  `selectedFeed`/`selectedFolder` (and their refs) MUST be initialized from the search
  params BEFORE the mount effect's closure captures them (state-init-before-mount
  ordering) — Step 1 must guarantee this.
- Recently Read: `view === 'history'`, fetched from `/app-reader/recently-read`
  (`reader.tsx` ~669). The endpoint (`src/app/app-reader.recently-read.ts`) already
  does `limit: 200, sort: '-readAt', overrideAccess: false, req` — a bounded query.
  (Note: the mongoose adapter already auto-appends an `-id` fallback to a non-unique
  sort, so ordering may already be deterministic at the boundary; Step 4 makes it
  explicit and verifies.)
- The sheet pager is `navigateSheet(dir)` (`reader.tsx` ~1216), which indexes into
  **`visibleItems`** (a `useMemo` derived from `items` filtered by scope, ~1274) — so an
  item opened from Recently Read is not in `visibleItems` and paging is already
  semantically wrong there; ArrowLeft/Right hand off to `navigateSheet` when `openItem`
  is set (~1471). Pager buttons render at ~3004/3131. **There is no entry-context flag
  today** distinguishing an unread-scope open from a Recently-Read open — Step 5 must
  introduce one.

## Steps

Dev stack for every gate: `docker compose -f docker-compose.dev.yml up -d` (mongo
:27019 + Mailpit), then `pnpm dev` on :3000 (use another port + `BASE_URL` if :3000 is
taken). **Restart `pnpm dev` after any route/config change** (not hot-reloaded). New
gates follow the existing `scripts/gate-*.mjs` Playwright shape (BASE_URL/MAILPIT/MONGO
env, `assert` helper, sign-in against the test admin).

### Step 1 — SSR-seed the scoped first paint (AC 3)

- **Build:** Add `validateSearch` to the reader route parsing optional `feed` and
  `folder` (string ids; unknown/malformed → undefined, e.g. via a `.catch`/coercion so
  a bad param never throws). Add `loaderDeps: ({ search }) => ({ feed, folder })` and
  pass them into the loader. Extend `getReaderBootstrapFn` to accept
  `{ scopeFeed, scopeFolder }` (add a `.validator()` and read from `data`, keeping the
  no-arg call valid → unscoped) and forward them to `computeUnreadSummary`. When a scope
  is present, seed the scoped items into the first paint and initialize `selectedFeed`/
  `selectedFolder` from the search params so the hydrated component matches the SSR
  scope (no mount-time snap to All). The unscoped path is unchanged. Also fix
  `getReaderBootstrapFn:62` and the `ReaderBootstrap.unread` type so a scoped response
  carries its items through (today's `'folders' in summary` check nulls it), keeping
  last-known `folders`/`totalUnread` for the sidebar; and ensure the scope state is
  initialized from the search params BEFORE the mount effect captures it
  (state-init-before-mount ordering) so the SSR seed and the mount `loadUnread()`
  converge on the same scoped query with no flash.
- **Verify:** The new `gate-scope-persist.mjs` reads the raw SSR response document for
  `/reader?feed=<seededFeedId>` (via Playwright) and asserts: (a) the scope label is the
  feed name, not "All"; (b) a control item that provably belongs to All's first paint
  but to a DIFFERENT feed is absent; and (c) the SSR body does NOT contain the
  "Loading"/bare-sidebar interim — the real no-flash assertion AC 24 never had a script
  for. **Gate output:** `ok: scoped SSR seed, negative control, no-flash`.

### Step 2 — URL round-trip on scope change + refresh restore (AC 1, 2)

- **Build:** On every scope change (the `setSelectedFeed`/`setSelectedFolder` call
  sites, ideally funneled through one helper) update the URL via
  `history.replaceState` (or the router's `navigate({ search, replace: true })`) to
  `/reader?feed=<id>` or `/reader?folder=<id>`, and clear the param when scope returns
  to All. No new history entries (replace, not push). Initialization from search
  (Step 1) means a direct load or Cmd+R restores the same scope.
- **Verify:** `gate-scope-persist.mjs` selects a feed, asserts the URL updated, reloads
  the page, and asserts the scope label + scoped items + active sidebar selection all
  match the pre-refresh state; repeats for a folder scope. **Gate output:**
  `ok: feed scope survives reload` + `ok: folder scope survives reload`.

### Step 3 — Invalid/unscoped fallback (AC 4)

- **Build:** A `?feed`/`?folder` id that is nonexistent or not owned by the user resolves
  to All with no error surface: the loader detects the id is not among the user's owned
  feeds/folders (or the scoped query returns empty) and falls back to the unscoped seed,
  and the client reconciles to All on the mount revalidation. Unscoped `/reader` still
  SSR-loads All exactly as today.
- **Verify:** `gate-scope-persist.mjs` loads `/reader?feed=deadbeef` and asserts the
  scope label reads All, no error toast/banner renders, and the item list is the All
  list; loads bare `/reader` and asserts unchanged All behavior. **Gate output:**
  `ok: bad scope id falls back to All, no error`.

### Step 4 — Cap Recently Read at 100 with a stable tiebreak (AC 5)

- **Build:** In `src/app/app-reader.recently-read.ts` change `limit: 200` → `limit: 100`
  and make the sort deterministic at the boundary by adding `id` as a secondary key
  using the ARRAY form only: `sort: ['-readAt', '-id']`. Do NOT use a comma-string
  (`'-readAt,-id'`) — the mongoose adapter wraps a string sort whole into a one-element
  array without splitting on commas, so the comma form becomes a bogus field path and
  corrupts the PRIMARY `readAt` ordering. (The adapter also auto-appends an `-id`
  fallback to non-unique sorts, so this may already be deterministic; the explicit form
  removes the doubt and the gate verifies it.) Nothing is deleted — the cap is purely a
  query limit; `ItemStates` keep `readAt`.
- **Verify:** `gate-recently-read.mjs` seeds >100 read `item-states` for the test user
  with DISTINCT `readAt` timestamps, opens Recently Read, asserts exactly 100 rows
  render, asserts the oldest (aged-out) item is absent from the view, and asserts that
  same item's `readAt` still returns from the API (state preserved). **Gate output:**
  `ok: Recently Read capped at 100, aged-out item still read in API`.

### Step 5 — Suppress the article-sheet pager in Recently Read (AC 6)

- **Build:** Track the sheet's entry context (opened from an unread scope vs. from
  Recently Read — e.g. a flag set in `openArticle`/the history-row click path). When the
  sheet was opened from Recently Read, DO NOT RENDER the top pager buttons or the bottom
  Previous/Next (node absent, not disabled), and make ArrowLeft/Right a no-op in that
  context (guard the `navigateSheet` handoff at ~1471). Opening from any unread scope
  pages exactly as in v2.
- **Verify:** `gate-recently-read.mjs` opens an item from Recently Read and asserts the
  pager nodes are absent and ArrowRight does not change the open item; opens an item
  from an unread scope and asserts the pager renders and ArrowRight pages. **Gate
  output:** `ok: no pager from Recently Read` + `ok: pager works from unread scope`.

### Step 6 — Regression: typecheck, unit tests, full gate suite (AC 7)

- **Build:** No new feature code; fix any gate made stale by Steps 1–5 (a scope-aware
  URL may shift assertions in `gate-refresh`/`gate-sidebar`). The v2 carve-out
  `gate-pwa-shell` stays as-is.
- **Verify:** `pnpm typecheck` clean; `pnpm test` green (44 unit tests + any added);
  run every `scripts/gate-*.mjs` against the running server and record pass/fail in the
  Execution log. AC 24 no-flash non-regression is proven by `gate-scope-persist.mjs`'s
  no-flash assertion (Step 1), NOT by `gate-refresh` (which covers refresh rate-limiting,
  not FOUC). **Gate output:** a gate-suite run log with 0 unexpected failures.

### Step 7 — Walkthrough checkpoint (AC 8) — autonomous-run variant

- **Context:** v3 runs autonomously (Nick, 2026-07-22; see spec Constraints). The
  attended walkthrough is satisfied for this run by a rendered-screenshot checkpoint +
  the automated gates, with Nick's review at the end of the whole run.
- **Build:** Nothing. Drive the running app headless.
- **Verify:** Capture screenshots of (a) a feed scope surviving a reload, (b) a folder
  scope surviving a reload, and (c) Recently Read with an item open showing no pager.
  Save them to `docs/plans/riverbed-reader-v3/checkpoints/phase-1/` and note them in the
  Execution log. Steps 1–6 gates (which prove the behavior) are the real verification;
  the screenshots are the artifact Nick reviews at the end.

## Traceability

| Spec AC | Proven by |
|---|---|
| 1 | Step 2 — `gate-scope-persist.mjs` feed round-trip |
| 2 | Step 2 — `gate-scope-persist.mjs` folder round-trip |
| 3 | Step 1 — `gate-scope-persist.mjs` SSR-body scope assertion |
| 4 | Step 3 — `gate-scope-persist.mjs` bad-id + bare-`/reader` fallback |
| 5 | Step 4 — `gate-recently-read.mjs` cap + aged-out-still-read |
| 6 | Step 5 — `gate-recently-read.mjs` pager suppression both paths |
| 7 | Step 6 — typecheck + `pnpm test` + full gate-suite log |
| 8 | Step 7 — Nick's attended sign-off |

## Risks

| Risk | Fallback |
|---|---|
| Extending `getReaderBootstrapFn` with a `.validator()` breaks the existing no-arg loader call | Keep the validator's fields optional and default to unscoped; the unscoped call site stays valid. Verified by the unchanged bare-`/reader` case in Step 3. |
| `replaceState` on scope change fights the router's own history management (double entries or a navigation loop) | Use the router's `navigate({ search, replace: true })` instead of raw `history.replaceState`; assert no extra history entries in the gate (back button after two scope changes lands outside `/reader`). |
| Scoped SSR seed diverges from the client's `loadUnread()` revalidation (seed shows X, mount fetch shows Y → a flash) | Reuse the SAME scoped query on both sides (`computeUnreadSummary` scoped path server-side, the existing scoped `loadUnread` client-side), and init scope state before the mount effect; `gate-scope-persist.mjs`'s no-flash assertion (Step 1) catches a visible reconcile flash. |
| Payload multi-key `sort` string form not honored (comma-string corrupts the primary sort) | Use the array form `sort: ['-readAt', '-id']` only; verify the 100th-boundary determinism in `gate-recently-read.mjs` by seeding tied `readAt` values in a targeted case. |

## Verification (run before calling the phase done)

- [ ] `pnpm typecheck` clean.
- [ ] `pnpm test` green.
- [ ] `gate-scope-persist.mjs` passes, including its no-flash assertion (Steps 1–3;
      this is the AC 24 no-flash proof, the first automated one).
- [ ] `gate-recently-read.mjs` passes (Steps 4–5).
- [ ] Full `scripts/gate-*.mjs` suite logged with 0 unexpected failures.
- [ ] Nick's attended walkthrough signed off (AC 8).

## Execution log

**2026-07-22 — Phase 1 implemented (branch `project/riverbed-reader-v3`, dev on :3000).**

- **Steps 1-3 (AC 1-4) — DONE.** Route gained `validateSearch` + `loaderDeps` (feed/
  folder), loader passes scope to `getReaderBootstrapFn`, which was extended with a
  `.validator()` taking `{ scopeFeed, scopeFolder }`, validates the id against the
  user's owned feeds/folders (unowned → All, no error), computes the scoped items via
  the SAME `computeUnreadSummary` the client's `/app-reader/unread` uses (so seed and
  mount revalidation are identical, no flash), keeps unscoped folders/counts for the
  sidebar, and returns the effective `scope`. Component inits `selectedFeed`/
  `selectedFolder` from `initialScope` (useState initializer = before the mount effect)
  and a new effect mirrors scope → URL via `navigate({ search, replace: true })` —
  covering EVERY scope-set call site at once (no per-site helper needed). Discovered the
  scope→URL sync effect is a cleaner fix than the plan's "funnel each call site"; noted.
  Evidence — `node scripts/gate-scope-persist.mjs`:
  ```
  ok: (1) selecting feed A sets ?feed=<id> in the URL
  ok: (1) reloaded feed A scope still shows A items only
  ok: (3) SSR HTML of ?feed=A carries the scoped item (seeded, not client-fetched)
  ok: (3) SSR HTML excludes the B control item (negative control, not vacuous)
  ok: (3) SSR HTML has no "Loading" interim in the list (no-flash)
  ok: (2) ?folder survives a reload
  ok: (4) bad ?feed id falls back to All (both feeds visible)
  gate-scope-persist: all assertions passed
  ```
- **Step 4-5 (AC 5-6) — DONE.** `app-reader.recently-read.ts`: `limit: 200 → 100`,
  `sort: ['-readAt', '-id']` (array form — comma-string would corrupt the primary
  sort). Sheet pager: new `sheetPageable` state, set false when `openArticle` is called
  from a Recently-Read row; gates both the top and bottom pager renders (nodes absent)
  and the ArrowLeft/Right handoff. Evidence — `node scripts/gate-recently-read.mjs`:
  ```
  ok: (5) Recently Read returns exactly 100 items (got 100)
  ok: (5) the oldest read item is aged out of the view
  ok: (5) the aged-out item still has a read item-state in the API (nothing deleted)
  ok: (6) no prev/next pager nodes when opened from Recently Read
  ok: (6) ArrowRight does not navigate from a Recently-Read-opened sheet
  ok: (6) ArrowRight pages to the next article from an unread scope
  gate-recently-read: all assertions passed
  ```
- **Step 6 (AC 7) — DONE.** `pnpm typecheck` clean; `pnpm test` = 44/44 passed. Full
  `scripts/gate-*.mjs` suite = **46 passed, 3 failed**, and all 3 failures are the
  documented pre-existing carve-outs, NOT regressions: `gate-b-flag` (needs the server
  booted per feature-flag mode), `gate-poll` (needs `CRON_SECRET`), `gate-pwa-shell`
  (v2 carve-out, `[data-riverbed]` only in demo.tsx). Every reader-touching gate passed
  (gate-sidebar, gate-folder-nav, gate-sheet, gate-keyboard, gate-density, gate-grid,
  gate-refresh, gate-read-model, gate-mark-all, gate-empty-states, gate-reader-unread).
- **Step 7 (AC 8): checkpoint captured** to `checkpoints/phase-1/` (the screenshots were removed before the repository went public) (autonomous-run
  variant): feed scope after reload, folder scope after reload, Recently-Read item open
  with no pager. Screenshots are the artifact for Nick's end-of-run review; Steps 1-6
  gates are the behavioral proof.

## Review log

- 2026-07-22 — changes requested — 3 blocking / 3 advisory (JIT review-plan, Sonnet).
  Blockers (all mechanical plan corrections, verified against source):
  1. `gate-refresh.mjs` does NOT cover the v2 AC 24 FOUC/no-flash behavior — no
     automated no-flash gate exists (v2 verified AC 24 by manual before/after capture
     only). Step 6 + Verification + the risk-table fallback all lean on it as if it
     did. Fix: fold a real no-flash assertion into `gate-scope-persist.mjs` (assert the
     scoped SSR body never contains the "Loading…"/bare-sidebar interim) and drop the
     `gate-refresh` reference for AC 24.
  2. Step 4 tiebreak sort: Payload's mongoose adapter does NOT split a comma-string
     sort — `'-readAt,-id'` becomes a bogus single field path and corrupts the primary
     ordering. Only the array form `['-readAt','-id']` works. (Adapter also already
     auto-appends an `-id` fallback, so the tiebreak likely exists implicitly — worth a
     note.) Fix: mandate the array form, delete the comma-string alternative.
  3. Current-state facts undercount the `setSelectedFeed`/`setSelectedFolder` call
     sites Step 2 must funnel through the URL-sync helper — misses 2545 (folder-detail
     feed row) and 835 (unsubscribe-while-selected). Fix: instruct grepping every call
     site before wiring, not trusting the fixed list.
  Advisories: (4) `getReaderBootstrapFn:62` `'folders' in summary` nulls a scoped
  payload + `reader.tsx:339` unconditionally reads `initialUnread.folders` — Step 1
  must fix both; scoped seed should keep serving last-known folders/counts. (5) state-
  init-before-mount-effect ordering for the scoped seed isn't spelled out. (6) current-
  state fact says `navigateSheet` indexes `items`; it indexes `visibleItems`.
  All 3 blockers + 3 advisories applied 2026-07-22 (Nick approved the mechanical fixes):
  no-flash assertion folded into `gate-scope-persist.mjs` (AC 24 proof), `gate-refresh`
  dropped for AC 24; sort mandated to `['-readAt','-id']` array form; call-site grep
  instruction added (2545 + 835 named); bootstrap:62 scoped-null + reader.tsx:339 +
  state-init ordering + `visibleItems`/entry-context-flag facts added. Re-review below.
- 2026-07-22 — approved — 0 blocking / 0 advisory. Re-review confirmed all 3 blockers +
  3 advisories resolved and found no new blocker; one cosmetic Step 3 typo fixed. Plan
  approved for implementation.
- 2026-07-22 — review-code CLEAN — 0 blocking / 4 advisory (pinned Opus, commit
  c25860b). Verified: no nav loop, no dropped search params, `__ungrouped__` round-trip,
  no cross-user leak, `req`+`overrideAccess:false` throughout, AC 1-6 genuinely gated.
  Advisory 3 (the `-id` tiebreak was not exercised — fixture used distinct readAt) CLOSED
  by adding a tied-readAt case to `gate-recently-read.mjs` (assertion 5b passes). The
  other 3 advisories recorded on the Asana subtask, non-blocking: (1) the URL-sync
  `navigate()` re-runs the loader on every scope change (~2 extra `computeUnreadSummary`
  per click, discarded — correct output, no flash, but new per-click server load;
  candidate for a `history.replaceState` swap if it ever bites); (2) the second scoped
  `computeUnreadSummary` per SSR load (unavoidable — sidebar needs unscoped counts);
  (4) mount-time navigate relies on router dedupe rather than an explicit guard (benign,
  no loop). Phase 1 complete.
