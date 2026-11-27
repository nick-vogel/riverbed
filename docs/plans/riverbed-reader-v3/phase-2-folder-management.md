---
title: Riverbed Reader v3 — Phase 2: folder management
status: approved
spec: ../../specs/riverbed-reader-v3.md
phase: 2
asana: 1216805328385651
created: 2026-07-22
updated: 2026-07-22
---

# Phase 2 — folder management

Makes folders manageable independent of the add-feed flow: empty folders are visible,
folders can be created standalone, and moving feeds into a just-created folder works —
which turns v2's unreachable folder-detail zero-feed empty state into a real, gated
surface. Move-feed and inline folder-create already exist from v2; this phase adds the
delta, it does not rebuild them.

*(Coarser than Phase 1 by design — its just-in-time `review-plan` pass will demand full
step detail against the codebase as it stands after Phase 1 ships. Current-state facts
below are the load-bearing anchors.)*

## AC ledger

- **Closes:** AC 9, 10, 11, 12, 13, 14.
- **Inherited-open from Phase 1:** none (Phase 1 closes AC 1–8).
- **Opens for later phases:** AC 15–21 (Phase 3, article sheet).

## Current-state facts (verified against source 2026-07-22)

- `getReaderBootstrapFn` already SSR-seeds `allFolders` (the full owned-folder list,
  including empty folders the unread summary omits) via a user-scoped
  `payload.find({ collection: 'folders', where: { user }, overrideAccess: false, req })`.
- `reader.tsx` holds `allFolders` state (now `~397` post-Phase-1, was cited ~378)
  seeded from `initialFolders`, but the sidebar renders folders from the **unread
  summary** `folders` (now `~1868` post-Phase-1, was cited ~1837), so a zero-feed or
  zero-unread folder never appears. *(Line numbers shifted by Phase 1's scope-state
  additions; substance unchanged — reverified 2026-07-22.)*
- `findOrCreateFolder` (`src/lib/addFeedActions.ts` ~28) does a case-insensitive
  name match against a known list and returns the existing folder id when matched (no
  new doc, no error), else `POST /api/folders`. This is the pinned duplicate behavior.
  Note: a second folder-create path also exists and reuses it —
  `createFolderAndMove` (`reader.tsx:819-834`, the per-feed-row "New folder…" submenu,
  `reader.tsx:2130`) — in addition to `AddFeedDialog`'s `NEW_FOLDER` path. Both funnel
  through `findOrCreateFolder`; no separate reimplementation.
- Move-feed exists: `ManageFeedsPanel.tsx` has a `move-folder-select` (~164) calling
  `moveSubscriptionFolder(subId, folderId)`; `AddFeedDialog.tsx` has an inline
  folder create (`NEW_FOLDER` path, ~50/88) using `findOrCreateFolder`.
- The folder-detail zero-feed empty state is present but was documented UNREACHABLE in
  v2 (promoted, not live-gated) — see `gate-empty-states.mjs`. It is gated on
  `selectedFolderRow` (`reader.tsx:1336-1339`, `folders.find(...)`), which reads the
  **canonical `folders` client state** — built exclusively from subscription grouping
  (`src/lib/unreadSummary.ts:180-196`), never from `allFolders`. This is exactly why a
  zero-feed folder is unreachable today, and why Step 1's merge target matters (see
  Step 1).
- `Folders` collection access (`src/collections/Folders.ts:12-17`, `adminOrOwner` on
  create/read/update/delete) genuinely user-scopes folder reads/writes, independently
  confirming AC 9's cross-user-hidden assertion.

## Steps

### Step 1 — Render the sidebar from the full folder set (AC 9)

- **Build:** Merge `allFolders` into the **canonical `folders` state** (not a
  display-only sidebar list) so a folder with zero feeds or zero unread renders (with a
  zero count): extend `folders` with `allFolders` entries not already present, shape
  `{ folderId, folderName, feeds: [], folderUnread: 0 }`. This is load-bearing, not
  cosmetic — `selectedFolderRow` (`reader.tsx:1336-1339`, `folders.find(...)`) reads the
  SAME `folders` state to gate the folder-detail empty state (AC 12, `reader.tsx`
  ~2543); merging only into a separate sidebar-display list would leave zero-feed
  folders unclickable into folder-detail (falls through to `all-caught-up` instead),
  breaking AC 12. `visibleFolders` and the sidebar both then derive from this one merged
  `folders` state — no second divergent folder representation. All reads/writes stay
  user-scoped (inherited `folders`-collection access; `req` + `overrideAccess: false`).
  *(review-plan finding, 2026-07-22 — see Review log.)*
- **Verify:** `gate-folders-empty.mjs` creates an empty folder via the API for the test
  user, loads the reader, asserts the folder renders in the sidebar with a zero count,
  AND asserts a second user's folder is NOT visible (live scoping). **Gate output:**
  `ok: empty folder in sidebar` + `ok: cross-user folder hidden`.

### Step 2 — Standalone create-folder affordance (AC 10)

- **Build:** A create-folder control in the reader outside the add-feed flow (placement
  — sidebar vs. Manage Feeds — decided at the rendered checkpoint; see Design note). On
  create, the folder appears in the sidebar immediately (no reload). A duplicate name
  silently resolves to the existing folder (case-insensitive), no new folder, no error —
  reuse `findOrCreateFolder`, do not reimplement.
- **Verify:** `gate-folders-empty.mjs` drives the affordance, asserts the sidebar gains
  the new folder without reload, then creates a duplicate in DIFFERENT CASE and asserts
  it returns the existing folder id and adds no second sidebar row. **Gate output:**
  `ok: create-folder live` + `ok: mixed-case duplicate resolves to existing`.

### Step 3 — Move feeds into empty folders + reachable zero-feed empty state (AC 11, 12)

- **Build:** Confirm/extend the existing move-feed flows to accept a just-created empty
  folder as a target and regroup the sidebar; opening a folder with no feeds shows the
  folder-detail zero-feed empty state with its action (now reachable).
- **Verify:** `gate-empty-states.mjs` extended to open an empty folder and assert the
  zero-feed empty state renders live (replacing the v2 promotion note); the same gate
  moves a feed into the folder and back out, asserting sidebar grouping and counts both
  ways. **Gate output:** `ok: folder-detail empty state live` + `ok: move feed in/out`.

### Step 4 — Regression (AC 13)

- **Verify:** `pnpm typecheck` clean; `pnpm test` green; full `scripts/gate-*.mjs`
  suite logged with 0 unexpected failures (watch `gate-folders`, `gate-folder-nav`,
  `gate-manage-feeds`, `gate-sidebar` for intended-change staleness).

### Step 5 — Walkthrough checkpoint (AC 14) — autonomous-run variant

- **Context:** v3 autonomous run (see spec Constraints); satisfied by a rendered-
  screenshot checkpoint + automated gates, Nick reviews at end.
- **Verify:** Capture screenshots of (a) an empty folder in the sidebar, (b) the
  create-folder affordance mid-use, (c) a feed moved into the new folder, (d) the
  folder-detail zero-feed empty state. Save to
  `docs/plans/riverbed-reader-v3/checkpoints/phase-2/` and note in the Execution log.
  The Steps 1–4 gates are the real verification.

## Design note

Placement of the create-folder affordance (AC 10) is a rendered-checkpoint decision:
present the sidebar-vs-Manage-Feeds options as rendered screenshots to Nick before
wiring, per the lightweight design constraint (no new Claude Design pass). The AC binds
behavior (folder appears immediately, duplicate resolves silently); only placement is
open.

## Traceability

| Spec AC | Proven by |
|---|---|
| 9 | Step 1 — `gate-folders-empty.mjs` empty-folder render + cross-user hidden |
| 10 | Step 2 — `gate-folders-empty.mjs` create + mixed-case duplicate |
| 11 | Step 3 — `gate-empty-states.mjs` move feed in/out |
| 12 | Step 3 — `gate-empty-states.mjs` live folder-detail zero-feed state |
| 13 | Step 4 — typecheck + `pnpm test` + full gate-suite log |
| 14 | Step 5 — Nick's attended sign-off |

## Risks

| Risk | Fallback |
|---|---|
| Merging `allFolders` with unread-summary folders double-counts or duplicates a folder row | Key the merged list by folder id, unread count from the summary defaulting to 0; gate asserts exactly one row per folder. |
| An empty folder has no feeds to scope, so the scoped reading view (Phase 1) has no items and could error | Confirmed no error: MongoDB `feed: { in: [] }` returns an empty result set, not a throw. The scoped `computeUnreadSummary` returns an empty scoped list; the folder-detail empty state (AC 12) is the intended surface. **This fallback only holds once Step 1 merges `allFolders` into the canonical `folders` state (see Step 1) — merging into a display-only list leaves `selectedFolderRow` null and the empty state unreachable, which was this review's blocking finding.** Gate covers both once Step 1 is corrected. |

## Verification (run before calling the phase done)

- [ ] `pnpm typecheck` clean.
- [ ] `pnpm test` green.
- [ ] `gate-folders-empty.mjs` passes (Steps 1–2).
- [ ] `gate-empty-states.mjs` (extended) passes (Step 3).
- [ ] Full `scripts/gate-*.mjs` suite logged, 0 unexpected failures.
- [ ] Nick's attended walkthrough signed off (AC 14).

## Execution log

**2026-07-22 — Phase 2 implemented (branch `project/riverbed-reader-v3`, dev on :3200).**

- **Step 1 (AC 9) — DONE.** Added a `mergedFolders` memo in `reader.tsx` (= the unread-
  summary `folders` + every owned `allFolders` entry not already present, shaped as an
  empty row); repointed BOTH `visibleFolders` and `selectedFolderRow` at it. Kept as a
  derived memo, NOT merged into `folders` state, so `loadUnread()`'s `setFolders` never
  clobbers the empty entries (implementation refinement of the plan's "extend `folders`"
  — same single-representation outcome the review required; documented here). Empty
  folders now render in the sidebar and select into folder-detail.
- **Step 2 (AC 10) — DONE.** Standalone "New folder" affordance in the sidebar Library
  group (inline input; Enter creates, Escape/blur cancels). `createStandaloneFolder`
  reuses `findOrCreateFolder` (duplicate silently resolves to existing) and adds to
  `allFolders` so the folder appears immediately, no reload. Placement (sidebar) is the
  autonomous-run checkpoint choice; screenshot captured.
- **Step 3 (AC 11, 12) — DONE, no new code.** Step 1's merge makes `selectedFolderRow`
  resolve for an empty folder, so the folder-detail zero-feed empty state
  (`reader.tsx` ~2543, `EmptyState variant="no-feeds"`) is now reachable; moving a feed
  in/out (existing move flow, empty folder as a valid target) regroups it.
- Evidence — `node scripts/gate-folders-empty.mjs` (AC 9-10):
  ```
  ok: (9) the empty folder renders in the sidebar
  ok: (9) another user's folder is NOT visible (user-scoped)
  ok: (10) creating a folder adds it to the sidebar immediately (no reload)
  ok: (10) a different-case duplicate adds NO second row
  gate-folders-empty: all assertions passed
  ```
  `node scripts/gate-empty-states.mjs` (AC 11-12, surface 5 now live):
  ```
  ok: (12) folder-detail zero-feed shows a live EmptyState (was unreachable in v2)
  ok: (11) after moving a feed in, the folder is no longer the empty state
  ok: (11) moving the feed back out restores the empty folder-detail state
  gate-empty-states: all assertions passed
  ```
- **Step 4 (AC 13) — DONE.** `pnpm typecheck` clean; `pnpm test` 44/44. Full gate suite
  = 45 passed / 5 failed, where 3 are the documented carve-outs (`gate-b-flag`,
  `gate-poll`, `gate-pwa-shell`) and **2 were suite-load flakes** (`gate-recently-read`,
  `gate-tokens`) that BOTH pass standalone on re-run (49 sequential Playwright gates on
  one dev server occasionally time out). No real regression.
- **Step 5 (AC 14): checkpoint captured** to `checkpoints/phase-2/` (the screenshots were removed before the repository went public): empty folder in
  sidebar, create-folder affordance mid-use, feed moved into folder, folder-detail
  zero-feed empty state.

## Review log

- 2026-07-22 — changes requested — 1 blocking / 3 advisory (JIT review-plan, Sonnet
  subagent, independent of the authoring session). Blocker: Step 1's "merge `allFolders`
  into the sidebar folder list" was ambiguous between a display-only merge and a merge
  into the canonical `folders` state — only the latter satisfies AC 12, because
  `selectedFolderRow` (which gates the folder-detail empty state) reads `folders`, not
  a sidebar-display list; a display-only merge leaves zero-feed folders unclickable into
  folder-detail. Fix applied: Step 1 now pins the merge target to the canonical `folders`
  state explicitly, and the Risks table's second fallback now notes the dependency.
  Advisories folded into Current-state facts: (1) line numbers refreshed post-Phase-1
  (~378→397, ~1837→1868); (2) a second existing folder-create path
  (`createFolderAndMove`, reader.tsx:819-834) noted alongside `AddFeedDialog`'s; (3) the
  `Folders` collection's `adminOrOwner` access rule cited directly, confirming AC 9's
  scoping claim independent of query call sites. A fourth advisory (client-side
  duplicate-check staleness under a cross-tab race hitting the collection's unique
  index) is pre-existing behavior, not introduced by this phase, and not folded in — a
  hardening note only, no plan change needed. Re-review pending.
- 2026-07-22 — approved — 0 blocking / 0 advisory. Re-review confirmed the Step 1
  merge-target blocker resolved and no new blocker; verified in source that both
  `visibleFolders` and `selectedFolderRow` derive from the single `folders` state, so
  the merge flows through with no second change. Approved for implementation.
- 2026-07-22 — review-code CLEAN — 0 blocking / 5 advisory (pinned Opus, commit
  20eb272). Verified: `mergedFolders` dedup correct (feeds-bearing version wins, no
  ungrouped dup), optimistic-add guarded against casing dup, `onBlur` no double-fire,
  empty-folder scoped load returns `[]` not an error, `forceOwnUser` enforces owner
  scoping (AC 9 cross-user), both gates give real (not smoke) coverage, no em-dash
  violations in UI copy. Advisories recorded on the Asana subtask, all non-blocking:
  (1) merged empty folders append at the bottom, not re-sorted alphabetically
  (cosmetic; full re-sort was NOT done — it risks changing the established sidebar
  order gate-sidebar/gate-folder-nav assert); (2) a stale-client cross-tab duplicate
  POST hits the unique index → graceful (no dup doc) but a slightly misleading toast
  (unreachable in one session); (3) `scopeFeedIds`/`scopeLabel`/`scopeUnread` read
  `folders` not `mergedFolders` — latent only (empty folder routes to folder-detail,
  not the scope toolbar); (4) a duplicate `new-folder-input` testid (standalone vs
  per-feed submenu) — only one mounts at a time; (5) `loadFolders` inline two-field
  projection — pre-existing pattern. Phase 2 complete.
