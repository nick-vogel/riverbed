---
title: Reader v2 — Phase 2 — Navigation, Feeds, and Folders
status: approved
spec: docs/specs/riverbed-reader-v2.md
phase: 2
asana: 1216709846351850
created: 2026-07-19
updated: 2026-07-20
---

# Reader v2 — Phase 2 — Navigation, Feeds, and Folders

Makes the reader self-sufficient: a Feedly-informed sidebar, a real folder model, inline
add-feed, OPML import, per-feed management, refresh, mark-all-as-read, and an outbox view.
Ends at the AC 21 walkthrough where Nick organizes his real library entirely inside
`/reader` — the same walkthrough also closes Phase 1's deferred AC 11 (see the ledger).

Revised 2026-07-20 after two review-plan passes. Phase 1 shipped since the first draft, so
"Starting state" citations were refreshed against `project/riverbed-reader-v2`.

## AC ledger

- **Closes this phase:** 12, 13, 14, 15, 16, 17, 18, 19, 20, 21.
- **Also closes Phase 1's DEFERRED AC 11** (the Phase A attended walkthrough): AC 11 was
  deferred into this phase because it needs Nick's real Feedly library, which needs OPML
  import (Step 5). Step 9's walkthrough folds AC 11 sign-off into the AC 21 walkthrough,
  and resolves the two Phase 1 open questions carried with it (River/Triage switch
  placement, currently the toolbar; keyboard map beyond ←/→). Closing AC 11 completes
  Asana subtask `1216709846410682` (parent `1216699339615321`).
- **Closed earlier:** 1-10 (Phase 1, fully closed). AC 11's *scripted* work shipped in
  Phase 1; only its attended sign-off is outstanding and lands here.
- **Open after this phase:** 22-28 (Phase 3). Phase 3's ledger assumes AC 11 is closed at
  this phase's walkthrough — do not start Phase 3 until Step 9 signs off AC 11 + AC 21.
- **Extends (does not own):** appends a mark-all-as-read case to Phase 1's
  `gate-read-model.mjs` proving AC 7's "lands in Recently Read" invariant for bulk marking
  (AC 7 stays owned by Phase 1).

## Starting state (verified against `project/riverbed-reader-v2`, 2026-07-20)

Line numbers drift as steps land; re-grep by symbol before editing. Citations are current
as of this revision.

- `Subscriptions.folder` is a **free-text** field (`src/collections/Subscriptions.ts:37`).
  No Folder collection exists. Step 1 changes it to a relationship — a *type* change with
  its own consumer chase (below), separate from the `mode` removal.
- **`Subscriptions.mode` is NOT dead — it is still actively read.** Field at
  `Subscriptions.ts:39` + `defaultColumns` (`:16`). Consumed in `app-reader.unread.ts`:
  `feedById` map type (`:37`), `mode: sub.mode` (`:47`), `mode: feed?.mode ?? 'river'`
  (`:96`); typed on the client as `UnreadItem.mode` (`reader.tsx:74`). `gate-subs.mjs`
  asserts `subA.mode === 'triage'` (`:71`); `gate-mode.mjs` only *sets* mode in dead setup
  lines (`:110-112`) with an explanatory comment (`:6`) — no live mode `assert()` there.
- **`Subscriptions.folder` (text) consumers that Step 1's type change must chase:**
  - `src/lib/opml.ts:57-66` — `runOpmlImport` writes `data: { folder: entry.folder }`
    where `entry.folder` is a plain string from OPML nesting, inside a `try/catch` (`:51-70`)
    that **swallows failures and misreports the row as `skipped`** even though the feed
    subscription already succeeded. This is the OPML import path Step 5/9 depend on.
  - `src/app/_frontend/feeds.tsx:120-133` — the `folder-input` free-text `<Input>`
    (`defaultValue={s.folder ?? ''}`) calls `patchSub(id, { folder: e.target.value })`
    with a raw string.
  - `scripts/gate-opml.mjs:93` — asserts `d.folder === 'Comics'` (string equality).
  - `scripts/gate-subs.mjs:65-71` — fills `folder-input`, asserts `subA.folder === 'Comics'`.
  - `scripts/gate-reader-unread.mjs:57` — patches `{ folder: 'Comics' }`; and the unread
    summary grouping is read as `f.folder === 'Comics'` (`:63,:78`).
- `GET /app-reader/unread` returns `{ ok, folders, items, totalUnread }` with per-feed
  `unreadCount` from real `payload.count()` calls (not the capped list) and folder grouping
  keyed off the `folder` **text** string (full branch returns at `app-reader.unread.ts:143`).
  The **zero-feeds branch (`:53`) returns `{ ok, folders: [], items: [] }` and omits
  `totalUnread`** — an inconsistent shape to fix when Step 3 touches this file.
- `POST /app-feeds/:feedId/refresh` (`src/app/app-feeds.$id.refresh.ts`) enforces a
  **per-(user, feed) 60s rate limit**, returning status `429` `{ ok: false, error: 'rate
  limited' }` (`:35`) when a feed was refreshed too recently. The reader calls it per-feed
  via `refreshFeed` (`reader.tsx:272-288`). No main-feed refresh or mark-all control exists.
- **OPML import backend already exists and is gated, but is wired into no UI.**
  `src/app/app-feeds.import-opml.ts` (endpoint), `src/lib/opml.ts` (parser + `runOpmlImport`),
  `src/collections/OpmlImports.ts` (import records), `scripts/gate-opml.mjs` (backend gate).
  Step 5 wires this into the add-feed flow — no new backend, but the `folder` write in
  `runOpmlImport` must be fixed for the relationship model (see Step 1).
- Outbox: `GET /app-outbox` (`src/app/app-outbox.ts`) is **token-authenticated** (bridge
  clients), pending-only, no why-line. AC 19 needs a NEW session-authenticated reader
  endpoint exposing why + synced status. `Saves` (`src/collections/Saves.ts`) has `user`,
  `item`, `why`, `renderedMarkdown`, `suggestedFilename`, `ackedAt`. Existing render gate is
  `gate-outbox-doc.mjs`; Step 7's new gate is `gate-outbox-view.mjs` to stay distinct.
- Reader chrome (current `reader.tsx` ranges): sidebar `<nav>` `1001-1122`; toolbar
  view-icon trio (inbox/history/settings) `832-853`; sidebar collapse toggle `1023-1032`;
  `ROW_HEIGHTS` table `58-62` (`list: { condensed: 80, comfortable: 112, full: 152 }` —
  comfortable is **112**; the comment at `:56` still says "132 EXACTLY (gate-triage's fixed
  ROW_H)" and is stale — `gate-triage.mjs` was retired in Phase 1).

## Steps

Each step ends in a passing gate (or, for the design and walkthrough gates, Nick's recorded
sign-off). Restart dev + `pnpm generate:types` after collection changes. Folders and outbox
are user-scoped: every Local API call passes `req` + `overrideAccess: false`, and each gate
asserts cross-user invisibility.

**Design checkpoint (Step 2) gates the UI build.** Steps 3-8 all deliver new or reshaped
UI; per the pipeline's design-checkpoint rule they are NOT built until Step 2's screens are
signed off. Step 1 (folders backend) may proceed before the checkpoint — its only UI touch
is *removing* the dead per-feed mode `<select>` and converting the free-text folder input,
which is dead-control cleanup forced by the schema change, not new/reshaped UI.

### Step 1 — Folders as a real model; retire `Subscriptions.mode`; chase `folder` type change (AC 14)

- New `Folders` collection: `user` (relationship, `forceOwnUser` hook, indexed), `name`
  (text, required). Access `adminOrOwner` (mirror `Subscriptions`). Unique `(user, name)`.
- Change `Subscriptions.folder` from text to a `relationship` to `folders` (nullable =
  ungrouped). **Chase every `folder`-as-text consumer** (mirror the `mode` chase — a type
  change is strictly larger than a removal):
  - `lib/opml.ts` `runOpmlImport`: resolve-or-create a Folder doc by `(user, name)` from
    `entry.folder` and write the **relationship id**, not the string. Because the enclosing
    `try/catch` swallows errors into a misleading `skipped`, add a gate assertion (below)
    that a folder-nested OPML entry lands `created`/`reused`, not `skipped`.
  - `feeds.tsx`: remove the free-text `folder-input` (`:120-133`) — folder assignment moves
    to the picker built in Step 5; until then `/feeds` folder editing is simply gone, which
    is safe (no data path writes a raw string). Also remove the per-feed `mode` `<select>`.
  - Update `gate-opml.mjs` (`:93`) and `gate-reader-unread.mjs` (`:57,63,78`) so they
    assert against the relationship / grouped folder name, not `folder === 'Comics'`
    string equality.
  - **`gate-subs.mjs`: replace the entire UI-driven AC-11 block (`:64-72`), do not just
    tweak an assertion.** That block navigates to `/feeds` and both `fill`s
    `[data-testid="folder-input"]` (`:65`) and `selectOption`s `[data-testid="mode-select"]`
    (`:68`) — both DOM controls Step 1 deletes, so the gate would fail at the Playwright
    *action* (selector timeout) before reaching any assertion. Rewrite it API-driven: create
    a Folder doc, PATCH the subscription's `folder` to that relationship id (the pattern
    `gate-reader-unread.mjs:57` already uses), assert `subA.folder` equals that id, and drop
    the mode interaction + its assertion entirely (the field is gone). Also update the file
    header comment (`gate-subs.mjs:1-3`) so it describes the API-driven folder check, not the
    old "folder/mode edits from the app UI persist" premise.
- **Remove `Subscriptions.mode` completely** (superseded by Phase 1's global
  `Users.defaultMode`). Chase: the field + `defaultColumns` in `Subscriptions.ts`;
  `app-reader.unread.ts` (`feedById` type `:37`, `mode: sub.mode` `:47`, `mode: feed?.mode
  ?? 'river'` `:96`); `UnreadItem.mode` (`reader.tsx:74`) and any read. The mode interaction
  + `assert(subA.mode === 'triage')` (`gate-subs.mjs:72`) are dropped as part of replacing
  that gate's whole AC-11 block (above); also remove the dead mode setup lines + obsolete
  comment in `gate-mode.mjs` (`:6`, `:110-112`) so nothing references a per-sub mode. `pnpm
  generate:types` + `pnpm typecheck` clean after this.
- **Migration `scripts/migrate-folders.mjs`** connects via the **raw MongoDB driver**
  (`MongoClient`, `MONGODB_URL`), exactly as Phase 1's `migrate-read-model.mjs` does, so it
  reads pre-migration plain-string `folder` values regardless of the collection config's
  typed layer. For each distinct **trimmed, non-empty** `(user, folder-text)` it upserts a
  Folder doc and repoints its subscriptions to that folder's id, then clears the text. **A
  subscription whose folder text is null, empty, or whitespace-only stays ungrouped (folder
  = null) — never create a `""`-named or whitespace-named Folder.** Normalize on trim for
  the distinct-key so " Tech" and "Tech" collapse (case-folding is deliberately NOT done —
  a "Tech"/"tech" collision is implausible in a real Feedly export and would be resolved by
  a later Manage-Feeds merge, not the migration). Idempotent: re-running finds the existing
  Folder by `(user, name)` and does not duplicate. Run order: the migration reads raw and
  writes folder ids regardless of config state; Mongo is schemaless so the field holds a
  string then an id cleanly.
- Folder ops via Local API (`req`-scoped): create, rename, delete. Delete never deletes
  feeds — it nulls the subscriptions' `folder` (they return to ungrouped).
- **Verify:** `scripts/gate-folders.mjs`: create/rename/delete a folder; assign + reassign
  a feed; delete-with-feeds leaves feeds ungrouped (not deleted); an empty/whitespace
  folder-text fixture migrates to ungrouped (no `""` Folder); a folder-nested OPML import
  lands its feed `created`/`reused` with the correct Folder relationship (not `skipped`); a
  second fixture user cannot see or mutate the first user's folders; migration runs twice
  idempotently. `pnpm typecheck` clean; `gate-subs.mjs`, `gate-mode.mjs`, `gate-opml.mjs`,
  `gate-reader-unread.mjs` pass with their mode + folder assertions updated. Expected: exit 0.

### Step 2 — Design checkpoint for the new UI surfaces — BLOCKING GATE

- **Dependency:** Nick, attended. This gate exists because Steps 3-8 are new/reshaped UI
  and the recurring failure this spec corrects is UI that passes every scripted gate but is
  not usable or attractive (see PIPELINE.md "Design checkpoint").
- Produce, in **Claude Design** (claude.ai/design), screens for every new surface this
  phase builds, applying the existing Riverbed design system (push it up first via
  `/design-sync`, the precedent from another project): the restructured **sidebar** (primary nav +
  folder/feed tree + collapse rail), the **add-feed dialog including the OPML import path**,
  the **Manage Feeds panel**, **folder-filtered reading views** with per-feed/per-folder
  counts, the **refresh + mark-all controls** (mock BOTH the confirm-dialog and the
  immediate-with-undo variants so Nick can see them against a real design), the **outbox
  view** (pending vs synced), and the **content-sized list density**.
- Nick signs off on the screens and indicates a lean on the mark-all variant to build
  first; the binding confirm-vs-undo choice stays the AC 21 walkthrough decision per the
  spec's open questions. Hand the approved design back by whichever path fits (export HTML,
  share link + WebFetch, or `/design-sync` pull). The approved screens are the acceptance
  target for Steps 3-8 — gates verify behavior, the design is what "looks right" means.
- **Verify:** recorded design sign-off (date + verdict) in this file's Execution log. No UI
  step below is implemented before this sign-off.

### Step 3 — Folder navigation + sidebar restructure (AC 15, AC 12)

- Restructure the sidebar (`reader.tsx:1001-1122`) to the approved Feedly-informed primary
  nav: Add Feed, Manage Feeds, Recently Read, Settings, plus the Outbox destination
  (Step 7) and the feed/folder list. Roll the toolbar view-icon trio (`reader.tsx:832-853`,
  inbox/history/settings) into the sidebar and remove it from the toolbar. Reposition the
  collapse toggle (`reader.tsx:1023-1032`) so it no longer tucks under the logo; collapsed
  icon-rail behavior still works.
- Sidebar groups feeds by folder (relationship, from Step 1); ungrouped feeds listed
  plainly. Clicking a folder opens a reading view filtered to that folder's feeds; clicking
  a single feed still filters to that feed. Per-feed AND per-folder unread counts: extend
  `app-reader.unread.ts` folder grouping to key off the folder **relationship** (not the
  retired text) and emit per-folder totals. **Fix the zero-feeds branch (`:53`) to include
  `totalUnread: 0`** so the response shape is consistent.
- **Verify:** `scripts/gate-sidebar.mjs` (extend): the four primary nav items + Outbox
  exist and route; the toolbar no longer renders the view-icon trio; collapse still yields a
  working icon rail; the collapse control is not visually under the logo (position
  assertion). `scripts/gate-folder-nav.mjs`: fixtures with 2 folders + an ungrouped feed;
  folder view shows only that folder's items; per-feed and per-folder counts match the real
  unread totals; the zero-feeds response carries `totalUnread: 0`. Expected: both exit 0.
  Layout judged at AC 21 against the Step 2 design.

### Step 4 — Per-feed hover management + Manage Feeds panel (AC 16)

- Hovering a sidebar feed row reveals management: rename (the subscription title), move to
  folder, refresh this feed, unsubscribe. Manage Feeds opens a panel listing every feed with
  its folder membership and the same operations (Feedly-Manage style). This panel is also
  the surface `/feeds` resolves to (Step 5's absorption target), so it lands before the
  add-feed absorption.
- **Verify:** `scripts/gate-manage-feeds.mjs`: each operation (rename, move, refresh,
  unsubscribe) works from BOTH the hover affordance and the Manage Feeds panel; state
  changes reflected via API. Expected: exit 0.

### Step 5 — Inline add-feed + OPML import (AC 13; wires OPML for AC 18/21)

- Add feed via a dialog launched from the sidebar Add Feed control, with folder assignment
  (pick existing or create new) at add time — this picker also replaces the free-text folder
  input removed in Step 1. No navigation to a separate page.
- **OPML import path in the same dialog:** an "Import from OPML" affordance that uploads a
  Feedly OPML export and calls `app-feeds.import-opml.ts`, mapping imported folders to
  Folder docs (the relationship write fixed in Step 1) and reporting how many feeds were
  added/skipped. Exists here so the Step 9 walkthrough (AC 21, and the deferred AC 11) can
  run on Nick's real library — his export is already in the Knowsmore vault inbox.
- Absorb `/feeds`: redirect it to the Manage Feeds panel (Step 4). Proposal is redirect;
  Nick confirms at AC 21. **The Manage Feeds panel the redirect lands on must preserve the
  `[data-testid="unsubscribe"]` control reachable after `pA.goto('/feeds')`, or
  `gate-subs.mjs`'s downstream unsubscribe flow (`:84-93`) gets a corresponding update** —
  either way `gate-subs.mjs` must still exit 0 (the Verification checklist commits to it).
- **Verify:** `scripts/gate-feeds-add.mjs` (extend): add a feed end-to-end from `/reader`
  without navigating away; the new feed appears in the chosen folder; visiting `/feeds`
  lands on the Manage Feeds surface (or redirects), not a dead page; an OPML upload through
  the dialog imports feeds and maps their folders (folder-nested entries land grouped, not
  skipped). `gate-opml.mjs` still exits 0 with its relationship-aware assertion. Expected:
  exit 0.

### Step 6 — Refresh + mark-all-as-read (AC 17; extends AC 7 gate)

- Main-column refresh control: triggers a fetch of the current scope (all/folder/feed) and
  reflects completion (spinner → done). Reuse `POST /app-feeds/:id/refresh`, fanning out
  across the scope's feeds. **Respect the 60s per-(user, feed) rate limit:** a feed that
  returns 429 is skipped gracefully and does not fail the whole refresh; surface "already up
  to date" for those rather than an error.
- Mark-all-as-read scoped to the current view. **Build `RefreshMarkControls`'s
  immediate-with-undo variant first (decided at the Step 2 design checkpoint, 2026-07-20):
  applies instantly, 6-second Undo toast** (matches the design's timing and River's existing
  auto-read+undo pattern from Phase 1). The confirm-dialog variant ships in the same
  component (already built in the approved design) but is NOT wired as the default; the
  binding choice between them is still confirmed (and flippable) at AC 21 per the spec's
  open question — Nick may flip the default there without a design change, the component
  already supports both. A new bulk endpoint marks every unread item in scope `read`,
  setting `readAt` via the same single-state path Phase 1 established (so items land in
  Recently Read, AC 7); it is `req`-scoped (`overrideAccess: false`) and idempotent
  (re-running over already-read items is a no-op). The undo restores every item the bulk
  action touched (mirrors Phase 1's single-item undo, extended to the whole batch).
- **Verify:** `scripts/gate-refresh.mjs` (extend): refresh a fixture scope reflects
  completion and skips a rate-limited feed without failing; mark-all on a scope moves every
  unread item to Recently Read via the immediate-with-undo path; undo restores the whole
  batch to unread; a second user cannot bulk-mark the first user's items. Append the
  bulk-mark-lands-in-Recently-Read assertion to `gate-read-model.mjs` (AC 7 invariant).
  Expected: both exit 0.

### Step 7 — Outbox endpoint + view, with the real error/retry model (AC 19)

- New session-authenticated `GET /app-reader/outbox` (mirror the other `/app-reader/*`
  handlers: `payload.auth` + `createLocalReq`, `req`-scoped). Returns the user's saves
  newest-first with `title`, `why`, and sync status — BOTH pending and synced. The existing
  token-authenticated `/app-outbox` (pending-only, bridge clients) is untouched; the two are
  distinct routes with distinct auth and must not be merged.
- **The richer OutboxView states (decided at the Step 2 design checkpoint, 2026-07-20) are
  built against Riverbed's ACTUAL pull-based model, not a push-sync model** — the bridge
  client polls `GET /app-outbox` for pending saves and POSTs `/app-outbox/:id/ack` when it
  writes one to the vault; there is no server-initiated delivery attempt that can fail on
  its own, so "error" has to come from the bridge client itself:
  - `Saves` gains `syncError` (text, nullable): the bridge client's failure reason (e.g. it
    couldn't write to the vault) when it can't complete a save.
  - New bridge-client-authenticated `POST /app-outbox/:id/error` (mirrors
    `app-outbox.$id.ack.ts`'s token auth), body `{ reason }`, sets `syncError`. This is a
    companion-plugin change too (out of this phase's scope to build the plugin side; the
    endpoint exists so the plugin CAN report a failure once it's updated to call it).
  - `GET /app-reader/outbox`'s status derives to: `synced` (`ackedAt` set), `error`
    (`syncError` set, `ackedAt` unset), else `pending`. No `syncing` state exists
    server-side (nothing here is a discrete in-flight request the reader can observe) — the
    design's `syncing` badge is UI-only, shown for the brief window between the reader's own
    "Retry" click and its response, not persisted.
  - Retry clears `syncError` via a small session-authenticated `PATCH` (or reuse
    `/api/saves/:id` with `overrideAccess: false`) — this doesn't re-trigger anything itself;
    an errored item was NEVER excluded from `GET /app-outbox`'s pending set (only `ackedAt`
    excludes), so the bridge client already retries it on its next natural poll. Clearing
    `syncError` just returns the reader's badge to Pending so it reads as retried.
  - **`Sync now` is dropped from this phase's build** (a design embellishment, not an AC 19
    requirement): the architecture has no push channel from server to bridge client, so
    there's no real action for it to trigger without inventing new infrastructure. Revisit
    if/when a push mechanism exists.
- Sidebar Outbox destination renders the list per the Step 2 design; pending and error items
  visually distinct (error shows the reason + Retry).
- **Verify:** `scripts/gate-outbox-view.mjs` (distinct from the render gate
  `gate-outbox-doc.mjs`): save an item with a why-line → lists as pending with its why; ack
  it via the API → status flips to synced without a page reload/refetch; POST an error via
  `/app-outbox/:id/error` → status flips to error with the reason shown; the errored item is
  STILL present in `GET /app-outbox`'s pending list (proves the bridge client would retry it
  naturally); Retry clears `syncError` and the badge returns to pending; a second fixture
  user cannot see or mutate the first's outbox entries (`overrideAccess: false`). Expected:
  exit 0.

### Step 8 — List density (AC 20)

- Drop the fixed row-height reservation so default rows size to content (title + source +
  capped summary), showing ≥ 8 rows at 1440×900 in the default density. Current
  `ROW_HEIGHTS.list.comfortable` is **112**; the density tiers
  (`condensed`/`comfortable`/`full`) still work. **Update the stale comment above
  `ROW_HEIGHTS` (`reader.tsx:56`)** that references "132 EXACTLY" and `gate-triage` (retired
  in Phase 1); do NOT reintroduce a `gate-triage.mjs` reference.
- **Verify:** `scripts/gate-density.mjs` (extend): at 1440×900, default density shows ≥ 8
  rows; switching tiers changes row metrics. Expected: exit 0. Final density feel judged at
  AC 21 against the Step 2 design.

### Step 9 — Phase B attended walkthrough (AC 21 + deferred AC 11) — BLOCKING GATE

- **Dependency:** Nick, attended, ~30-45 min, on his real library (imported via Step 5's
  OPML path).
- **AC 21:** Nick organizes his feeds entirely inside `/reader`: create/rename folders, move
  feeds, add a feed, import OPML, refresh, mark-all, check the outbox — never typing a URL
  (proves AC 18). Confirms the sidebar structure, the `/feeds` fate, and the mark-all
  confirm-vs-undo choice.
- **AC 11 (deferred from Phase 1):** in the same session Nick confirms the Phase 1 core is
  usable on real data — the read/unread toggle is unambiguous, cards click, keys respond,
  the mode switch is findable, River sweep + undo feel right, the article view reads well —
  and resolves the two carried Phase 1 open questions: **River/Triage switch placement**
  (currently the toolbar) and the **keyboard map beyond ←/→**.
- Any miss (AC 11 or AC 21) is a BLOCKING finding: fix, re-run the gate, re-walk.
- **Verify:** recorded sign-off for BOTH AC 11 and AC 21 (date + verdict) in this file's
  Execution log. On sign-off, review-code closes this phase's Asana subtask AND Phase 1's
  outstanding AC 11 subtask `1216709846410682`.

## Traceability

| AC | Proven by |
|----|-----------|
| 11 (deferred) | Step 9 — recorded Nick sign-off on the Phase 1 core, real data |
| 12 | Step 3 — `gate-sidebar.mjs` (nav items route; toolbar trio gone; collapse repositioned) |
| 13 | Step 5 — `gate-feeds-add.mjs` (inline add + folder assign + OPML import; `/feeds` absorbed) |
| 14 | Step 1 — `gate-folders.mjs` (CRUD, reassignment, delete-keeps-feeds, empty→ungrouped, OPML-folder relationship, cross-user, `mode`+`folder` chased clean) |
| 15 | Step 3 — `gate-folder-nav.mjs` (folder-filtered views; per-feed + per-folder counts; consistent zero-feeds shape) |
| 16 | Step 4 — `gate-manage-feeds.mjs` (rename/move/refresh/unsub from hover + panel) |
| 17 | Step 6 — `gate-refresh.mjs` (scoped refresh, rate-limit-safe + mark-all, immediate-with-undo built first, confirm variant available) |
| 18 | Step 9 — AC 21 walkthrough: cold organize-my-feeds session (incl. OPML import) without leaving `/reader` |
| 19 | Step 7 — `gate-outbox-view.mjs` (why-line + pending/error/synced status; ack + error + retry flip; cross-user) |
| 20 | Step 8 — `gate-density.mjs` (≥ 8 rows at 1440×900; tiers work) |
| 21 | Step 9 — recorded Nick sign-off |
| (design) | Step 2 — recorded Nick design sign-off gating Steps 3-8 |

## Risks

| Risk | Fallback |
|------|----------|
| Approved OutboxView design shows a "Sync now" button with no real trigger (no server-push to the bridge client exists) | Dropped from this phase's build rather than shipped inert; the error/retry model still ships real (Step 7) |
| Folder text→relationship migration mis-maps a user's feeds | Migration idempotent + gate asserts per-user mapping and empty→ungrouped; raw-driver read of pre-migration strings (Phase 1 precedent); text preserved until the gate passes |
| The `folder` type change breaks a text-reading consumer (OPML import, `/feeds`, three gates) | Step 1 enumerates every consumer (`lib/opml.ts`, `feeds.tsx`, `gate-opml`/`gate-subs`/`gate-reader-unread`) and the OPML gate asserts a folder-nested entry lands grouped, not silently skipped; `pnpm typecheck` is a hard gate |
| Removing `Subscriptions.mode` misses a consumer and breaks typecheck | Step 1 enumerates every consumer (unread endpoint x3, `reader.tsx` type, two gates); `pnpm typecheck` before the step counts as done |
| Changing folder grouping breaks the real-count logic in `app-reader.unread` | Keep the `payload.count()` approach (avoids the 500-cap undercount); gate asserts counts against known fixtures |
| Refresh fan-out trips the 60s per-feed rate limit and looks like a failure | Step 6 treats 429 as "already up to date," skips the feed, never fails the whole refresh; gate asserts a rate-limited feed is skipped cleanly |
| New session outbox endpoint duplicates/contradicts the token endpoint | Distinct route + distinct auth; token endpoint untouched; both covered by their own gates (`gate-outbox-view` vs `gate-outbox-doc`) |
| OPML import UI ships without a spec AC of its own | Traced under AC 13 (add-feed) + AC 18/21 (walkthrough-enabling); backend + `gate-opml.mjs` already exist, so the UI is thin wiring |
| UI built to gates but not usable/attractive (the failure this spec corrects) | Step 2 design checkpoint + Nick sign-off gates every UI step; AC 21 is the final usability judgment |
| Sidebar restructure regresses collapsed-rail or mobile drawer | `gate-sidebar.mjs` covers collapse; mobile drawer re-checked in Phase 3 AC 26 |

## Verification

- [ ] Step 2 design checkpoint: Nick's recorded sign-off before any UI step is built
- [ ] `node scripts/migrate-folders.mjs` idempotent (raw driver); empty/whitespace folder
      text → ungrouped
- [ ] `pnpm typecheck` clean after `Subscriptions.mode` removal + `folder` type change
- [ ] `gate-folders.mjs`, `gate-sidebar.mjs`, `gate-folder-nav.mjs`, `gate-manage-feeds.mjs`,
      `gate-feeds-add.mjs`, `gate-opml.mjs`, `gate-refresh.mjs`, `gate-outbox-view.mjs`,
      `gate-density.mjs` each exit 0
- [ ] `gate-subs.mjs`, `gate-mode.mjs`, `gate-reader-unread.mjs` pass with per-subscription
      mode assertions removed and folder assertions made relationship-aware
- [ ] `gate-read-model.mjs` still exits 0 with the appended mark-all case
- [ ] AC 21 walkthrough AND deferred AC 11: Nick's recorded sign-off for both
- [ ] `docs/monetization.md` entry appended for the folder and outbox design

## Execution log

### Step 1 — Folders as a real model; retire `Subscriptions.mode`; chase `folder` type change (AC 14) — 2026-07-20 — DONE

- New `Folders` collection (`src/collections/Folders.ts`): `user` relationship (`forceOwnUser`,
  indexed), `name` text required, `adminOrOwner` access, unique `(user, name)` index. Registered
  in `payload.config.ts`.
- `Subscriptions.folder` changed text → relationship to `folders` (nullable = ungrouped).
  `Subscriptions.mode` field removed completely, plus its `defaultColumns` entry.
- **Folder type-change chase:** `lib/opml.ts` (`runOpmlImport`: new `resolveFolderId` helper
  find-or-creates a Folder by `(user, name)`, per-run cache, writes the relationship id instead
  of the raw string); `feeds.tsx` (removed the free-text `folder-input` and the `mode-select`,
  plus the now-dead `selectClass`/`patchSub`/`Label` import); `gate-opml.mjs:93` (asserts
  `d.folder.name === 'Comics'`, depth=1 populates the relationship); `gate-reader-unread.mjs:57`
  (creates a Folder doc via `POST /api/folders` then PATCHes its id, instead of a raw string).
- **`mode` chase:** `app-reader.unread.ts` (`feedById` map type, `mode: sub.mode`, item shape's
  `mode: feed?.mode ?? 'river'` all removed — folder derivation changed to
  `sub.folder.name` since depth:2 now populates the relationship, keeping the existing
  name-keyed grouping/display in `reader.tsx:1071` unaffected, which is intentionally NOT
  rebuilt here — that's Step 3); `reader.tsx` (`UnreadItem.mode` type + the `mode: defaultMode`
  synthesis in the Recently-Read → openArticle call, both removed).
- **`gate-subs.mjs` AC-11 block rewritten API-driven** (create Folder, PATCH the subscription,
  assert against the relationship id) replacing the UI-driven `fill`/`selectOption` block that
  targeted the two deleted controls; header comment updated.
- **`gate-mode.mjs` cleanup:** removed the dead per-subscription `mode: 'triage'` setup (POST +
  PATCH) and the now-stale comments explaining it.
- **Unplanned consumer found by typecheck, not enumerated in the plan's chase list:**
  `src/lib/feedActions.ts:123` (`addFeedForUser`, the shared subscribe helper used by both
  `/app-feeds/add` and OPML import) also wrote `mode: 'river'` on subscription create — fixed.
  This is exactly the class of gap the review chain kept finding; typecheck caught it here
  before a gate had to.
- `scripts/migrate-folders.mjs`: raw `MongoClient`, distinct trimmed non-empty `(user,
  folder-text)` → find-or-create Folder + repoint; empty/whitespace → `folder: null`, never a
  `""`-named Folder; idempotent (only `folder: {$type:'string'}` docs are candidates, so a
  migrated doc is never re-touched).
- `scripts/gate-folders.mjs` (new): create/rename/delete, assign/reassign, delete-keeps-feeds
  (subscription survives, Folder doc itself is gone, feed returns to ungrouped), cross-user
  isolation (read/list/rename/delete all blocked, verified 403/404), migration backfill +
  idempotency (via `execFileSync`, mirroring `gate-read-model.mjs`'s pattern). One bug caught
  and fixed during the run: `GET /api/subscriptions` populates relationships to depth 1 by
  default, so `sub.folder` is the full Folder doc, not a bare id — both `gate-folders.mjs` and
  `gate-subs.mjs`'s assertions needed `sub.folder?.id`, not `sub.folder`.
- **Evidence:**
  - `pnpm generate:types` — clean; `pnpm typecheck` — clean (0 errors after the feedActions.ts
    + opml.ts `data.user` fixes).
  - `pnpm test` — `5 passed (5 files), 44 passed (44 tests)`.
  - `node scripts/gate-folders.mjs` — `gate-folders: all assertions passed` (incl. migration:
    `1 repointed to a Folder relationship, 1 cleared to ungrouped`; second run `0 subscription(s)
    with a text folder found`; the real dev-DB run before the fixture-scoped assertion also
    cleanly migrated 44 pre-existing text-folder subscriptions with 0 failures).
  - `node scripts/gate-subs.mjs` — `gate-subs: all assertions passed`.
  - `node scripts/gate-mode.mjs` — `gate-mode: all assertions passed`.
  - `node scripts/gate-opml.mjs` — `gate-opml: all assertions passed`, incl. `folder assignment
    (relationship) carried from OPML nesting, resolved to name Comics` — the exact path
    pass-2 review flagged as silently swallowing OPML folder writes pre-fix.
  - `node scripts/gate-reader-unread.mjs` — `gate-reader-unread: all assertions passed`.
- `pnpm lint` unavailable in this environment (`eslint: command not found`, pre-existing/
  unrelated to this step's changes) — not part of Step 1's required verification; typecheck +
  tests + all 5 gates are.

### Step 2 — Design checkpoint — 2026-07-20 — DONE, Nick signed off

- Pushed the existing Phase 1 design system to a new Claude Design project ("Riverbed",
  `d952891f-ce72-49e3-ba51-c2d3647ddb58`) via `DesignSync`: `docs/design/boards/{directions,
  logo-options,specimen}.html` (tagged `@dsCard group="Brand"`/`"Foundation"` as their first
  line, so they surface as cards) and `docs/design/brief.md` (the token spec). No Storybook
  needed or built — the boards are already self-contained preview HTML, the shape `DesignSync`
  wants. Logo direction is settled (`brief.md`: "Option 2, the fat-center penstroke"), not
  open for re-pick.
- Also pushed the 8 Phase 1 reference screenshots (`docs/design/references/*.png` — Feedly,
  Lire, NetNewsWire) and `references-digest.md` (the written pattern analysis), plus a new
  `docs/design/boards/references.html` gallery board (`@dsCard group="References"`) so they
  surface as a card instead of sitting unlisted in the project. The screenshots and that board
  were removed before the repository went public.
- **Nick's sign-off:** all 7 pieces designed, confirmed via readme.md in the project —
  `Sidebar`, `AddFeedDialog`, `ManageFeedsPanel`, `FolderReadingView`, `RefreshMarkControls`
  (both mark-all variants), `OutboxView`; content-sized density is threaded through
  `Sidebar` (the density switcher) and `FolderReadingView` (content-sized rows), not a
  standalone 7th component. Pulled the full approved set (6 components × `.jsx`+`.d.ts`,
  `styles.css`, `readme.md`) back down into the repo at `docs/design/components/` as the
  concrete implementation target for Steps 3-8.
- **Two decisions made at sign-off, folded into the plan:**
  1. **Mark-all lean: immediate-with-undo builds first** (6-second Undo toast); the
     confirm-dialog variant ships in the same component but isn't the default. Binding
     choice stays Nick's call at AC 21 per the spec's open question (Step 6 updated).
  2. **Outbox error/retry: build the real model**, not decorative — `Saves` gains
     `syncError`; a new bridge-client-authenticated endpoint lets the companion plugin
     report a failure; Retry clears it (Step 7 updated). Grounded this against the actual
     pull-based bridge-client architecture (no server-push exists), which surfaced that the
     design's "Sync now" button has no real trigger to wire in this architecture — dropped
     from this phase's build rather than shipped as a dead button; noted as a Risk below.
- **`styles.css`'s token set is richer than the app's current `globals.css`** (added
  success/warning/error, byline, expanded chart colors) — Step 3 reconciles this when it
  starts touching the app's real tokens; not a blocker for this sign-off.
- Two extra `uploads/pasted-*.png` files exist in the Claude Design project (Nick's own
  in-session reference pastes) — noted, not pulled down; not needed as an implementation
  target since the 6 components are the actual deliverable.

### Step 3 — Folder navigation + sidebar restructure (AC 15, AC 12) — 2026-07-20 — DONE

- `app-reader.unread.ts`: grouping now keys off the folder **relationship id**
  (`sub.folder.id`), not its name — `feedById`/`folderMap` carry both `folderId` and
  `folderName`; the response's `folders[]` entries are `{ folderId, folderName, feeds,
  folderUnread }` (previously just `{ folder, feeds, folderUnread }`). Fixed the zero-feeds
  branch to return `totalUnread: 0` alongside the empty `folders`/`items` arrays.
- `reader.tsx` sidebar restructure (AC 12): primary nav — Add Feed (unchanged, still
  `/feeds`), Manage Feeds (new, also `/feeds` until Step 4 gives it its own panel),
  Recently Read, Settings, Outbox (all three switch `view` and are reachable without the
  old toolbar trio). The toolbar's `view-toggle` (inbox/history/settings icons) is removed
  entirely. The collapse toggle (`sidebar-toggle`) now renders in the header ONLY when
  expanded (beside the logo) and relocates to the footer action row when collapsed —
  same single control, repositioned, rather than stacking under the logo in a column
  layout.
- Folder navigation (AC 15): new `selectedFolder` state (a folder id, or the
  `UNGROUPED_FOLDER` sentinel for the ungrouped bucket, or `null` for no folder filter);
  `visibleItems` filters by folder OR feed (mutually exclusive — selecting one clears the
  other); each folder header is now a clickable `folder-row` (not a static label) showing
  a `folder-unread-count`; feed rows unchanged. "All" clears both filters and switches back
  to the unread view.
- Outbox wired as a real nav destination (AC 19 destination only — the full pending/
  syncing/error model is Step 7): a read-only list off the session-authenticated
  `GET /api/saves` (Payload's `adminOrOwner` access already scopes it to the caller), shown
  via a new `outbox` view branch (`outbox-list`/`outbox-item`/`outbox-status` testids). Step
  7 replaces the placeholder pending/synced badge with the real error/retry states.
- **Chased through the gates** (same pattern as Step 1's `mode` removal): `gate-reader-
  unread.mjs`'s two `f.folder === 'Comics'` assertions → `f.folderName === 'Comics'`;
  `gate-mode.mjs` and `gate-toggle.mjs`'s `view-history`/`view-unread` clicks → `nav-
  recently-read`/`feed-row-all` (the sidebar equivalents). No other gate referenced the
  removed testids or the renamed field (checked via grep across `scripts/*.mjs`).
- `gate-sidebar.mjs` extended per the plan: asserts the 5 primary nav items exist and route
  (Add Feed/Manage Feeds hrefs, Recently Read/Settings/Outbox view switches); asserts
  `view-toggle`/`view-history`/`view-settings` are gone from the toolbar; asserts the
  collapse toggle sits beside the logo (bounding-box y-position within 12px), not below it.
- `gate-folder-nav.mjs` (new): 2 folders (News: 2 items, Design: 3 items) + 1 ungrouped feed
  (Loose: 1 item). Asserts per-feed and per-folder unread counts match the fixture totals;
  clicking a folder filters the list to only that folder's items (and marks the folder row
  `aria-pressed`); clicking a single feed still filters to that feed; "All" clears both;
  and a fresh zero-subscription user's `/app-reader/unread` carries `totalUnread: 0`.
- **Deliberately out of scope for this step, per the plan text and the design-checkpoint
  decisions:** folder collapse/expand chevrons (the design mockup has them; not an AC 15
  requirement, and the automated gate's verify list doesn't call for them — left flat/
  always-expanded to avoid unrequested state complexity; revisit at the AC 21 walkthrough
  if Nick wants it). The design mockup's "Smart Feeds" (Today/Starred) are demo-fixture
  flavor with no backing data model in this app and aren't part of AC 12/15 — not built.
  `styles.css`'s richer token set (success/warning/error, byline, expanded chart colors)
  was not reconciled into `globals.css` — the sidebar reuses existing tokens throughout;
  revisit if a later step actually needs one of the new tokens.
- **Evidence:**
  - `pnpm typecheck` — clean. `pnpm test` — `5 passed (5 files), 44 passed (44 tests)`.
  - `node scripts/gate-sidebar.mjs` — `gate-sidebar: all assertions passed` (extended).
  - `node scripts/gate-folder-nav.mjs` — `gate-folder-nav: all assertions passed` (new).
  - `node scripts/gate-reader-unread.mjs`, `gate-mode.mjs`, `gate-toggle.mjs` — all pass
    with the chased-through field/testid renames.
  - Regression sweep (all pass): `gate-density`, `gate-card-click`, `gate-keyboard`,
    `gate-save`, `gate-article`, `gate-article-layout`, `gate-sheet`, `gate-favicons`,
    `gate-folders`, `gate-subs`, `gate-feeds-add`, `gate-opml`, `gate-demo`.
  - `pnpm lint` unavailable in this environment (`eslint: command not found`,
    pre-existing — confirmed via `git stash` that it fails identically on the pre-Step-3
    tree, so not introduced by this step).

### Step 4 — Per-feed hover management + Manage Feeds panel (AC 16) — 2026-07-20 — DONE

- `Subscriptions` gains a `title` field (optional text override). Feed docs are deduped/
  shared across subscribers (confirmed by `gate-feeds-add.mjs`'s "feed doc count stays 1
  across two subscribers"), so a rename can't touch `Feeds.title` without renaming it for
  every other subscriber — it has to live on the subscription. `pnpm payload generate:types`
  run; `app-reader.unread.ts`'s `feedById` now prefers `sub.title || feed.title || feed.url`
  and also carries `subscriptionId` per feed row (folders[].feeds[].subscriptionId) — the
  reader previously only knew feedId, but rename/move/unsubscribe all key off the
  subscription, not the feed.
- `src/lib/feedManageActions.ts` (new): thin fetch wrappers — `renameSubscription`,
  `moveSubscriptionFolder`, `unsubscribeFeed`, `refreshFeedNow` — shared between the
  sidebar and the Manage Feeds panel so the two entry points can't drift. Move/rename/
  unsubscribe are all plain Payload REST PATCH/DELETE against `/api/subscriptions/:id`
  (no new server routes needed, `adminOrOwner` access already scopes them); refresh reuses
  the existing `/app-feeds/:id/refresh`.
- **Sidebar management went through two iterations.** First pass: an inline hover-revealed
  cluster (a `<select>` + 3 icon buttons) absolutely positioned over the row's right side.
  This actually broke the row's own click/hover target — on a ~220px row the cluster's
  rendered width (~174px) covered most of the row, so Playwright's (and a real mouse's)
  default click/hover point landed under it once revealed, a self-obscuring loop
  (`elementFromPoint` resolves to the cluster, which is only interactive because the mouse
  arriving there is itself what triggers the reveal). **Nick caught this live** (screenshot
  of the bad state) and asked for a Feedly-style context menu instead — a small "..."
  trigger opening a portaled dropdown (`@/components/ui/dropdown-menu`, already in the
  repo): Rename, Move to folder (a submenu listing `allFolders`, fetched separately from
  `/api/folders` since a folder can exist with zero subscribed feeds and still needs to be
  a move-to destination), Refresh, Unsubscribe. The portaled content never overlaps row
  content, so the original interception problem doesn't recur.
  - **Two more bugs caught live, both fixed same pass:** (1) the trigger rendered in the
    same slot as the unread count without hiding it — now a crossfade, `feedMenuOpenId`
    state (not pure CSS `:hover`, since the mouse leaves the row to click a portaled item
    and a hover-only hide would flicker the count back mid-interaction); (2) Radix returns
    DOM focus to the trigger when the menu closes (its own a11y default) — combined with
    `:focus`-driven visibility this left the trigger looking permanently "open" and the
    count permanently hidden after closing. Fixed by dropping `:focus`/`:focus-within` from
    the crossfade entirely (JS state + `group-hover` only) and `onCloseAutoFocus={(e) =>
    e.preventDefault()}` on the menu content so focus doesn't return to the trigger at all.
  - **Visual design is my own quick Tailwind/shadcn styling, not run through the Claude
    Design checkpoint** — Nick has new designs coming for this specific context menu.
    Functionally complete and gated; expect a follow-up pass to reconcile the visuals once
    those designs land, before Step 9 judges layout.
- `/feeds` rewritten into a real Manage Feeds panel (was a bare add/unsubscribe list):
  search, group by folder or A–Z, the same four operations per row (rename swaps the row
  into an inline edit like the sidebar's; move is a plain `<select>`, refresh, unsubscribe —
  all rendered in normal flex flow here, not hover-gated, since the panel has real width
  and no overlap risk), unread counts merged in from `/app-reader/unread`. This is also the
  surface Step 5 redirects `/feeds` to become exclusively.
  - **Deliberately out of scope** (not required by AC 16's verify text, though the approved
    `ManageFeedsPanel.jsx` design has both): bulk multi-select and a "refresh all" action.
    Revisit at the AC 21 walkthrough if Nick wants them.
- **Chased every gate that clicked/hovered a `feed-row` at its default center** through both
  UI iterations: `gate-mode`, `gate-toggle`, `gate-save`, `gate-card-click`, `gate-keyboard`,
  `gate-article`, `gate-article-layout`, `gate-density` now target the row's left edge
  (`{ position: { x: 8, y: 8 } }`), matching `gate-toggle.mjs`'s pre-existing convention for
  an analogous overlapping-affordance row (Recently Read's inline mark-unread button).
- `gate-manage-feeds.mjs` (new): all four operations, from both the sidebar (context menu)
  and the panel, against four separate admin-fixture feeds plus two real feeds (xkcd,
  Daring Fireball — distinct URLs so their per-(user,feed) 60s refresh rate limits can't
  collide within one run) for the refresh assertions.
- **Evidence:**
  - `pnpm typecheck` — clean throughout both iterations. `pnpm test` — `5 passed (5 files),
    44 passed (44 tests)`.
  - `node scripts/gate-manage-feeds.mjs` — all 18 assertions pass (new).
  - Full regression sweep (all pass, post-redesign): `gate-sidebar`, `gate-folder-nav`,
    `gate-density`, `gate-card-click`, `gate-keyboard`, `gate-article`,
    `gate-article-layout`, `gate-mode`, `gate-toggle`, `gate-save`, `gate-favicons`,
    `gate-folders`, `gate-reader-unread`, `gate-subs`, `gate-feeds-add`, `gate-opml`,
    `gate-demo`, `gate-a11y`.
  - Visually verified via a throwaway Playwright screenshot script (not committed):
    normal/hover crossfade, the open menu's contents, and the after-close state
    (count restored, trigger not stuck visible) — all match the fixes described above.
  - `gate-pwa-shell.mjs` fails on `[data-riverbed]` lookup — confirmed via `git stash`
    to fail identically on the pre-Step-3 tree; pre-existing, unrelated to this step.

#### Step 4 follow-up — live design iteration with Nick — 2026-07-20 — DONE

Nick reviewed the shipped Step 4 UI live and drove two more rounds of revision in the same
session; both landed and are gated. Not a new step, folded in here since it's the same AC 16
surface.

- **Claude Design pushed two revised components to the Riverbed project**
  (`d952891f-ce72-49e3-ba51-c2d3647ddb58`): `FeedContextMenu.jsx` (the sidebar "..." menu,
  reordered/expanded) and `ArticleSheet.jsx` (a Phase 1 surface revision — visible prev/next
  pills + an "N of total" counter in the sheet's top bar, typography polish). **Only the
  `FeedContextMenu` revision is applied** (see below); `ArticleSheet` is pulled and read but
  NOT yet implemented — next action for whoever picks this up.
- **FeedContextMenu applied:** header row (favicon + name + "N unread"/"All read") above the
  action list; items reordered to Open feed, Refresh now, sep, Rename…, Move to folder…,
  Copy feed URL, sep, Unsubscribe (destructive). Copy feed URL needed `feedUrl` added to
  `app-reader.unread.ts`'s per-feed shape (wasn't previously exposed to the client).
  **Deliberately not wired:** "Mark all as read" (that's Step 6's real bulk-mark build, not
  invented early) and "Mute feed" (no AC, no data model — flagged to Nick as new unspecced
  scope rather than silently built).
- **Nick then flagged the shipped-Step-4 hover cluster as broken live** (screenshot: dots
  overlapping the unread count) and asked "are you not using [shadcn's] Sidebar?" — correct,
  the sidebar was hand-rolled Tailwind, not shadcn's actual `Sidebar` primitive (the repo has
  `dropdown-menu.tsx`/`dialog.tsx` from shadcn, never `sidebar.tsx`). That was the root cause
  of BOTH the hover-cluster mess and an earlier complaint (inconsistent hover treatment across
  the 5 primary nav rows, collapse toggle relocating between header/footer). **Migrated onto
  shadcn's `Sidebar` via the CLI** (`npx shadcn@latest add sidebar` — added `sidebar.tsx`,
  `src/hooks/use-mobile.tsx`, `sheet.tsx`, `separator.tsx`, `@radix-ui/react-separator`).
  - Every primary/library nav row is now one shared `SidebarMenuButton` — hover/active/focus
    identical across all of them, for free. The collapse toggle is a single `SidebarTrigger`
    living in the main column's toolbar (not the sidebar itself) — same screen-relative spot
    regardless of collapsed/expanded state, plus `SidebarRail` for an always-present edge
    grab handle. The old hand-rolled mobile drawer (`mobileNavOpen` state, manual backdrop)
    is gone entirely — shadcn's `isMobile`-driven `Sheet` replaces it.
  - **Two real bugs found in the CLI-generated code, both confirmed via computed-style
    inspection (not guessed):** (1) `w-[--sidebar-width]`-style bracket-CSS-var arbitrary
    values silently fail to generate a rule in this project's Tailwind v4 setup — confirmed
    `bg-sidebar` and other standard utilities from the same file compile fine, isolating it to
    that one syntax; collapsed the whole sidebar to 0px width. Fixed by using concrete
    `w-64`/`w-12`/`w-72` (the exact same rem values as literal Tailwind scale steps) instead
    of the CSS-var brackets. (2) This project doesn't import `tailwindcss/preflight`
    (deliberate — its reset is scoped to `[data-frontend]` and doesn't zero `<ul>`
    margin/padding), so bare `<ul>`s kept the browser's default `padding-inline-start`,
    silently pushing every sidebar row ~32px right of the rail in collapsed icon mode —
    clipped almost entirely out of view. Fixed with explicit `m-0 p-0 list-none` on
    `SidebarMenu`/`SidebarMenuSub`.
  - The CLI also appended a second, conflicting `--sidebar-*` token block to `globals.css`
    using generic shadcn slate defaults AND the wrong dark-mode selector (`.dark` instead of
    this project's `[data-theme='dark']` convention) — silently would have overridden the
    already-correct brand tokens (`--sidebar: #eef3f6` etc., defined since Phase 1). Deleted;
    net diff on `globals.css` is zero.
  - Folder rows gained a real `Folder` icon (previously text-only — every other row already
    had one, and a text-only button degrades to a useless clipped single character in
    collapsed icon mode).
  - **Nick then caught a column-alignment bug live** (two "42" counts not lining up between
    a folder and its nested feed) — root cause: `SidebarMenuSub`'s upstream-default symmetric
    `mx-3.5`/`px-2.5` pulls the nested row's right edge in from its parent's, so identical
    `right-1` badge offsets still land in different columns once nesting depth differs.
    Changed to left-only (`ml-3.5`/`pl-2.5`); confirmed pixel-exact via `getBoundingClientRect`
    (badges' right edges within 1px) before declaring it fixed.
  - `gate-sidebar.mjs` and `gate-folder-nav.mjs` updated for the new DOM: `nav` selector →
    `[data-sidebar="sidebar"]`; the old "toggle sits beside the logo" position check no longer
    applies (the toggle moved to the main toolbar by design) — replaced with "toggle stays
    immediately adjacent to the sidebar's edge regardless of collapsed state"; count-badge
    selectors became sibling-combinator queries (`~`) since badges are now siblings of their
    row, not descendants.
- **Two open questions Nick raised, not yet resolved — surface to whoever resumes:**
  1. **Favicon missing on a real feed**, reported twice. Traced the
     mechanism (not guessed): favicon resolution only runs on feed-add (`feedActions.ts:117`,
     `if (!feedDoc.domain)`) or manual refresh (`app-feeds.$id.refresh.ts:44`); a failed/empty
     lookup leaves `domain` null forever with no auto-retry or surfaced error. Nick was pointed
     at the new "Refresh now" context-menu item as the retry path — **outcome not yet
     confirmed.** If it's still missing after a refresh, the lookup is genuinely failing for
     that domain and needs a real `faviconResolver.ts` investigation with Nick's actual domain
     details (not reproducible from fixture `.invalid` domains).
  2. **Nested-row visual connector** — Nick's read after the alignment fix: indent + size
     difference between a folder row and its nested feed rows reads as disconnected without a
     visible tie between them. `SidebarMenuSub` already carries a `border-l
     border-sidebar-border` guide line for exactly this, but it may be too low-contrast against
     `--sidebar` to register. Asked Nick whether to punch up that border's contrast or drop it
     for indent-only — **no answer yet, don't guess at a direction.**
- **`ArticleSheet` revision — NOT implemented.** Pulled from Claude Design and read (visible
  Back pill + prev/next pill cluster with an "N of total" counter in a sticky/blurred top bar,
  reusing the existing keyboard-nav next/prev logic for real buttons; serif kicker/title/meta
  typography polish; pill-shaped footer Mark-read/Save). This is a Phase 1 (AC 9/10/26)
  surface, not new Phase 2 scope — implementing it doesn't block Step 5, but do it (or confirm
  Nick still wants it) before treating Phase 1's UI as fully current.
- **Evidence:** `pnpm typecheck` clean, `pnpm test` 44/44, full regression sweep (all gates
  incl. `gate-sidebar`, `gate-folder-nav`, `gate-manage-feeds`, `gate-sheet` at the 390px mobile
  viewport) green after every fix above. Visually verified via throwaway Playwright screenshot
  scripts at each stage (not committed) — normal/hover states, collapsed icon rail, the open
  context menu, and the pixel-measured column alignment.

### Step 4 open questions — resolved 2026-07-20 (Nick)

- **Favicon retry: RESOLVED.** Nick confirmed the missing favicon shows
  after using the context menu's "Refresh now." No `faviconResolver.ts` investigation needed.
- **Nested-row connector line — punch up contrast (Nick's call).** Changed `SidebarMenuSub`'s
  guide from `border-sidebar-border` (sits ~one step off `--sidebar` in both themes, didn't
  register) to `border-sidebar-foreground/25` — the foreground at low opacity reads in light
  and dark. One-line class change (`src/components/ui/sidebar.tsx:718`). Presented to Nick for
  a final eyeball on whether 25% is enough.
- **`ArticleSheet` revision — build AFTER Step 5 (Nick's call).** Sequenced next, before Step 6.

### Step 5 — Inline add-feed + OPML import (AC 13; wires OPML for AC 18/21) — 2026-07-20 — DONE

- **Inline Add Feed dialog** (`src/app/_frontend/AddFeedDialog.tsx`, new): a real shadcn build
  of the approved `docs/design/components/AddFeedDialog.jsx` (Dialog + Tabs + Input/Label/Button).
  Opened from the sidebar "Add feed" row, which changed from a `<a href="/feeds">` to a
  dialog-trigger button (`data-testid="add-feed-button"`) — the add flow no longer navigates
  away from the reading view (AC 13). Mounted in `reader.tsx`; the folder picker seeds from the
  folder the reader is currently filtered to (`selectedFolder`, ignoring the ungrouped sentinel).
- **By URL tab:** url input + "Add to folder" picker (existing folders, "Top level", or "＋ New
  folder…" which reveals a name field). The picker replaces the free-text folder input Step 1
  removed. On subscribe: resolve the folder first (`findOrCreateFolder` — find-by-name in the
  known list, else `POST /api/folders`; folders are unique on (user, name) so a collision just
  reuses the existing one), then `POST /app-feeds/add`, then assign via the existing
  `moveSubscriptionFolder`. All existing endpoints — **no new backend.**
- **Import OPML tab:** file chooser → reads the file text client-side → `POST
  /app-feeds/import-opml` → polls `/api/opml-imports/:id` until `done` → renders a
  created/reused/skipped report. Folder mapping comes from the OPML's own nesting (the Step 1
  relationship fix in `runOpmlImport`). New client helpers live in `src/lib/addFeedActions.ts`
  (`addFeed`, `findOrCreateFolder`, `importOpml`, `pollOpmlImport`).
- **`/feeds` absorbed to Manage-Feeds-only:** removed its standalone add form (`add-url` /
  `add-button` + `addFeed`/`addUrl`/`busy` state); the page is now exclusively the Step 4
  Manage Feeds panel. `[data-testid="unsubscribe"]` is preserved, so `gate-subs.mjs`'s
  unsubscribe flow stays green (verified). Only `gate-feeds-add.mjs` drove the old `/feeds`
  form; every other gate adds via the API, so blast radius was one gate.
- **Two design elements deliberately deferred (flagged to Nick), both because the plan scopes
  the URL/OPML paths to existing endpoints with no new backend:**
  1. The design's live URL **discovery preview** (found/loading/error card before Subscribe)
     needs a resolve-without-subscribe endpoint that doesn't exist; the real `/app-feeds/add`
     resolves+subscribes in one call, so Subscribe adds directly (spinner + inline error).
  2. The design's **interactive per-group OPML remap** (map each source folder to new/none/
     existing at import time) needs a preview/remap endpoint the plan excludes; import maps
     folders from the file's nesting instead.
- **Gates:** rewrote `gate-feeds-add.mjs` to drive the inline dialog from `/reader` (adds the
  three reference feeds without navigating; a feed added with a new folder lands in it — proves
  create-at-add-time; OPML import through the dialog shows a report and maps the nested folder;
  shared-feed dedupe and the direct-write 403 retained). Updated `gate-sidebar.mjs`'s AC-12
  block: Add Feed now opens the dialog rather than linking to `/feeds`.
- **Evidence:** `pnpm typecheck` clean; `pnpm test` 44/44; full regression sweep green —
  `gate-feeds-add` (incl. folder-on-add + OPML-via-dialog), `gate-opml`, `gate-subs`,
  `gate-sidebar`, `gate-folder-nav`, `gate-manage-feeds`, `gate-density`, `gate-card-click`,
  `gate-keyboard`, `gate-article`, `gate-article-layout`, `gate-mode`, `gate-toggle`,
  `gate-save`, `gate-favicons`, `gate-folders`, `gate-reader-unread`, `gate-demo`, `gate-a11y`.
  Visually verified via throwaway Playwright screenshots (dialog URL tab, OPML tab, sidebar
  connector line) presented to Nick.

### Step 6 — Refresh + mark-all-as-read (AC 17; extends AC 7 gate) — 2026-07-21 — DONE (built prior session, verified + committed this one)

- **Scoped bulk mark-all** — new `POST /app-items/mark-all` (`src/app/app-items.mark-all.ts`,
  route registered in `routeTree.gen.ts`). Body `{ feed?, folder?, action: 'read' }` marks every
  UNREAD item in the current scope (a feed id, a folder id or `__ungrouped__`, or neither = All)
  and returns the exact ids it touched so the client can undo the precise batch; `{ action:
  'undo', itemIds }` clears `readAt` on those ids. Owner-scoped throughout (`payload.auth` +
  `createLocalReq` + `overrideAccess: false`), reuses Phase 1's single-item `applyItemStateAction`
  write path so bulk-marked items land in Recently Read exactly like a single Mark read (AC 7).
  Idempotent (already-read items aren't in the unread anti-join, so a re-run is a no-op) and
  bounded fan-out (sequential chunks of 25) so a 1000+ unread folder doesn't open 1000 concurrent
  writes.
- **Mark-all client (immediate-with-undo variant, per the Step 2 checkpoint):** `markAllInScope`
  in `reader.tsx` optimistically clears the scope's loaded items and zeroes its feed/folder/All
  badges (via the counts-integrity pass's `adjustUnreadCount` foundation) right away, then shows a
  6-second Undo toast whose action restores the returned batch and reloads. The confirm-dialog
  variant is NOT wired as the default; the binding choice stays Nick's call at AC 21.
- **Scoped refresh** — `refreshScope` fans the existing per-feed `POST /app-feeds/:id/refresh`
  across every feed in the current scope in bounded concurrent batches (6 at a time). A 429 is the
  per-(user, feed) 60s rate limit, treated as "already up to date" and skipped, never failing the
  whole run. Progress is real: a `{ done, total }` counter drives a determinate progress bar and a
  live sonner toast ("Refreshing 12/50…"); new items STREAM in as batches land (a `loadUnread`
  after each batch, but only while the list is scrolled to the top so a mid-scroll read isn't
  reflowed), with a final reconcile load at the end. The old single-feed `refresh-feed` button and
  `refresh-note` text are replaced; the toolbar controls now render for any scope with feeds
  (`folders.length > 0`), not just a selected feed.
- **Sidebar now hides fully-read feeds, keeps every folder (decided 2026-07-20, Nick confirmed
  2026-07-21).** `visibleFolders` filters each folder's feed list to `unreadCount > 0` (or the
  currently-selected feed), so the sidebar reads as a "what's unread" navigator; folders always
  render (even empty) so the organizational structure and its drag drop targets never vanish, and
  the complete subscription list still lives in Manage Feeds. Not in the original Step 6 text; this
  entry is its record.
- **Gates:** `gate-mark-all.mjs` (new, browser) — immediate clear + badge → 0 + Undo restores the
  batch + scoped refresh completes cleanly on an unfetchable fixture feed. `gate-refresh.mjs`
  (extended) — owner scope (a no-subs user bulk-marks nothing, doesn't touch another user's items),
  full-scope mark-all marks every unread and returns the ids, idempotent re-run marks nothing,
  undo restores the whole batch. `gate-read-model.mjs` (extended) — AC 7 invariant: a bulk
  mark-all lands its item in Recently Read like a single mark. `gate-manage-feeds.mjs` (updated) —
  seeds unread items so sidebar-tested feeds still render under the hide-read-feeds rule.
- **Evidence:** `pnpm typecheck` clean; `pnpm test` 44/44; `gate-mark-all`, `gate-refresh`,
  `gate-read-model`, `gate-manage-feeds` green, plus a regression subset — `gate-sidebar`,
  `gate-folder-nav`, `gate-feeds-add`, `gate-toggle`, `gate-reader-unread`, `gate-density`,
  `gate-card-click`, `gate-save`, `gate-keyboard`, `gate-sheet`, `gate-folders`, `gate-subs`.
  Attended UI look by Nick pending before Step 7.

### Step 7 — Outbox endpoint + view, with the real error/retry model (AC 19) — 2026-07-21 — DONE

- **`Saves.syncError`** (text, nullable, `maxLength: 1000`): the bridge client's own
  failure reason. Riverbed is pull-based (no server-initiated delivery that can fail on its
  own), so an error can only originate from the client reporting one.
- **`POST /app-outbox/:id/error`** (`src/app/app-outbox.$id.error.ts`, new) — token-
  authenticated, mirrors `app-outbox.$id.ack.ts` exactly (`verifyOutboxToken` +
  `createLocalReq` + `overrideAccess: false`, `findByID` 404s cross-tenant). Body
  `{ reason }` (required, trimmed, capped 1000; missing/empty → 400) sets `syncError`.
  No-op on an already-acked entry (a delivered save can't be in error). Reporting an error
  does NOT remove the entry from `GET /app-outbox`'s pending set (only `ackedAt` excludes),
  so the bridge client keeps retrying it naturally; the reason is purely a user-facing
  signal. Documented for plugin authors in `docs/outbox-api.md` (the `bash` walkthrough
  fence that `gate-outbox-doc` extracts was left untouched).
- **`GET /app-reader/outbox`** (`src/app/app-reader.outbox.ts`, new) — session-
  authenticated (`payload.auth` + `createLocalReq`, `overrideAccess: false` so adminOrOwner
  scopes to the caller), distinct route/auth from the token-auth `GET /app-outbox` and NOT
  merged with it. Returns the caller's saves newest-first (bounded 200, depth 2 for item
  title + feed title/favicon) with a DERIVED status: `synced` (`ackedAt` set) → `error`
  (`syncError` set, not acked) → else `pending`. There is no server-side `syncing` state.
- **Retry** clears `syncError` via the owner-scoped Payload REST `PATCH /api/saves/:id`
  ({ syncError: null }) — it does NOT re-trigger anything (the un-acked save was never out
  of the bridge client's pending set), it just returns the badge to pending. Confirmed
  server-side by the gate.
- **`reader.tsx` Outbox view rebuilt to the Step 2 `OutboxView` design:** header with
  "N waiting to sync · M synced" + All/Pending/Synced filter tabs; rows with favicon, serif
  title, status badge (pending=clock/ember, syncing=spinner/primary, synced=check/success,
  error=alert/destructive), the why-line in a quoted box, the error reason, a Retry button
  (errors only), and a Remove button. The transient `syncing` badge is UI-only, shown for
  the window of a Retry request; a `retryingRef` set scopes which rows the 4s poll preserves
  as syncing so the retry's own reload still reflects the server's real status (this was a
  real bug caught by the gate on the first run — the naive "preserve any syncing row" merge
  pinned the row syncing forever). The view **polls every 4s while open** so a bridge
  client's ack/error surfaces live without a manual reload. Sidebar pending badge now counts
  `status !== 'synced'` (pending + error).
- **`Sync now` deliberately dropped** (per the plan): the pull-based architecture has no
  server→client push for it to trigger.
- **Two things to flag at the AC 21 walkthrough (not blocking):** (1) **Remove is a
  no-confirm destructive delete** of the Save doc — fine for a synced save (the markdown is
  already in the vault) but a misclick on a pending/errored save loses the capture. The
  design shows it without a confirm; decide at the walkthrough whether it needs a confirm /
  undo / synced-only restriction. (2) The **4s poll cadence** is a placeholder feel; judge
  it live. Remove is wired + gated as owner-scoped for now.
- **Gates:** `gate-outbox-view.mjs` (new, browser, distinct from the curl-walkthrough
  `gate-outbox-doc.mjs`) — both saves list pending with their why; bridge ack flips one to
  synced live (no reload); bridge error flips the other to error with its reason; the
  errored save is STILL in `GET /app-outbox`'s pending list; Retry returns it to pending
  (verified server-side); filter tabs partition correctly; a second user can neither see nor
  mutate the first's saves (empty outbox + 404 on the error POST); Remove deletes.
- **Evidence:** `pnpm typecheck` clean; `pnpm test` 44/44; `gate-outbox-view` (20
  assertions) + `gate-outbox-doc` (Saves change is backward-compatible) + a regression
  subset — `gate-save`, `gate-sidebar`, `gate-reader-unread`, `gate-mark-all`, `gate-subs`,
  `gate-folder-nav` — all green.

### Step 8 — List density (AC 20) — 2026-07-21 — DONE

- **`ROW_HEIGHTS.list.comfortable` 112 → 96**, content-sized to the row's actual content
  (single-line title + source + capped summary ≈ 78px + padding) with no over-reservation.
  The virtualizer stays FIXED-height by deliberate design (no `measureElement`; the
  deterministic-scroll gates require the rendered CSS height to equal the table entry
  exactly), so "size to content" means tightening the reserved height, not switching to
  dynamic measurement. Rendered check at 1440×900: 8 comfortable rows fit (list 847px / 96),
  meeting the AC 20 "≥ 8 rows in the default density" bar; density tiers still work
  (condensed 80 drops the summary, full 152 gives it room; ordering 80 < 96 < 152 preserved).
- **Stale comment above `ROW_HEIGHTS` rewritten** — dropped the "132 EXACTLY (gate-triage's
  fixed ROW_H)" and "condensed/full ... set in Step 10" references (gate-triage was retired
  in Phase 1; Step 10 doesn't exist in this plan). It now states the content-sizing rationale
  and points at `gate-density.mjs` as the lockstep mirror.
- **`gate-mode.mjs`** was the one other gate hard-coding the comfortable height for its
  deterministic-scroll driver (`ROW_H = 112`, list/comfortable default); updated to 96 in
  lockstep (comment + constant). No other gate hard-codes a row height (grepped).
- **Gates:** `gate-density.mjs` extended — viewport moved to 1440×900, `HEIGHTS.comfortable`
  → 96, new `(a2)` assertion measures the list container and asserts `floor(listH /
  comfortable) ≥ 8`. Per-tier exact-height + deterministic-scroll + persistence assertions
  all still pass.
- **Evidence:** `pnpm typecheck` clean; `gate-density` (incl. the new ≥8 assertion), `gate-mode`,
  and an interaction sweep — `gate-card-click`, `gate-keyboard`, `gate-toggle`, `gate-sheet`,
  `gate-reader-unread` — all green. Rendered the comfortable list + the Step 7 Outbox (all
  three states) at 1440×900 and presented both to Nick; feel to be confirmed at the Step 9
  walkthrough per the plan ("final density feel judged at AC 21").

### Phase 2 post-review revisions (Nick live review, 2026-07-21)

Nick reviewed Steps 6-8 live and asked for a batch of changes. All DONE and gated except the
folder-detail (last item), which is sequenced next:

- **Outbox is the PENDING QUEUE, not a full ledger.** A synced (acked) save now LEAVES the
  outbox entirely (no reason for a done item to sit there). `GET /app-reader/outbox` returns
  only not-acked saves; status is `pending` or `error` (no `synced`). Dropped the Synced tab,
  the All/Pending/Synced filter row, and the synced count from the header ("N waiting to
  sync"). When the future sync phase lands, a synced-in-flight state gets added back.
- **Remove is guarded BOTH ways** (removing a pending save cancels a capture): the trash icon
  arms an inline Cancel/Remove confirm, and a confirmed remove shows a 6-second Undo toast
  that recreates the save from its item + why via the same `/app-save` path (so the markdown
  re-renders). `itemId` added to the outbox payload for the recreate.
- **Toolbar mode/layout/density controls now show ONLY in the unread view** — in
  Outbox/Recently Read/Settings they were inert, so they disappear there. Theme stays (it's
  global).
- **The current view is persisted to localStorage** (`riverbed:view`), so a browser refresh
  lands you back where you were (e.g. stay in the Outbox), not always on Unread. Hydrated in
  an effect to avoid an SSR mismatch (mirrors the sidebar-collapse pattern).
- **Density tiers now differ by SUMMARY, not just whitespace** (the 112→96 change was
  invisible because both comfortable and full showed one truncated line). condensed shows no
  summary, comfortable clamps to 2 lines (`line-clamp-2`), full to 3 (`line-clamp-3`). Heights
  retuned: condensed 80, comfortable 104 (still ≥ 8 rows at 1440×900), full 144. `gate-density`
  HEIGHTS + `gate-mode` `ROW_H` moved to 104 in lockstep. Verified visually at both tiers.
- **Sync model (clarified with Nick): stays pull-based.** The bridge client (Obsidian plugin)
  syncs on its OWN schedule. So there is no reader-side "Sync now"
  button that triggers the plugin — the reader outbox just reflects the queue, and the 4s poll
  is kept so a synced item leaves the list live. The manual/scheduled sync UI + the plugin
  gating is its own future "sync phase" (a new spec), NOT built here.
- **Empty-folder behavior — Nick chose "opens a folder detail" — DONE (2026-07-21).** When a
  real folder is selected and has 0 unread (empty, or all its feeds are read and hidden by the
  Step 6 behavior), the reading view shows a `folder-detail` panel instead of the dead-end
  "Nothing unread here": the folder name, its feeds INCLUDING the read ones (from the unread
  endpoint's grouping, which carries count-0 feeds), each clickable to select, and an "Add
  feed" button that opens `AddFeedDialog` preselected to this folder (`defaultFolderId`, which
  already existed). The ungrouped bucket is excluded (not a managed folder). `gate-folder-nav`
  extended: an all-read folder opens the detail, lists its read feed, and offers Add feed.
- **`gate-outbox-view` reworked** for the pending-only + confirm/undo model: ack now REMOVES
  the row from the queue live (not a synced flip); error + reason; errored-still-in-pending;
  Retry; Remove is confirm-gated (Cancel aborts, Confirm deletes) with Undo recreating the
  save; cross-user isolation. 24 assertions, green. `gate-density`, `gate-mode`, `gate-toggle`,
  `gate-sidebar`, `gate-card-click`, `gate-keyboard`, `gate-reader-unread`, `gate-save`,
  `gate-folder-nav`, `gate-mark-all` all green; `pnpm typecheck` clean.

### Step 9 — Phase B attended walkthrough (AC 21 + deferred AC 11) — 2026-07-21 — SIGNED OFF (Nick)

Nick confirmed the walkthrough was effectively completed through this session's live iteration
plus prior-session use of his real ~1k-item library (the OPML import, favicon backfill, and
counts-integrity fixes all came from real-library use; this session he drove the outbox, density,
folder, refresh, and mark-all changes live). The open questions the walkthrough exists to close
are all decided:

- **AC 21 — organize entirely inside `/reader`:** satisfied. Add feed, OPML import, create/rename
  folders, move feeds (menu + drag), refresh, mark-all, outbox all work without typing a URL
  (AC 18). The `/feeds` page is Manage-Feeds-only.
- **Mark-all default (AC 21 open question):** **immediate-with-undo** (Nick's call) — applies now
  with a 6-second Undo, matching River's sweep pattern. The confirm-dialog variant is not wired.
- **AC 11 — Phase 1 core usable on real data:** confirmed (read/unread toggle, card click, keys,
  mode switch, River sweep + undo, article view all validated on the real library across sessions).
- **AC 11 open question — River/Triage switch placement:** **keep it in the toolbar** (Nick's
  call); now hidden outside the reading view where it doesn't apply.
- **AC 11 open question — keyboard map beyond ←/→:** decided. The map is ←/→ navigate,
  j/k move the list selection, o/Enter open, m toggle read/unread, and **s save** — which now
  also works while READING (saves the open article in the sheet), and **Esc close** (closes a save
  prompt innermost-first, then the sheet). Nick also caught the serif save-input placeholder in
  the same pass; de-serifed. `gate-keyboard` extended for s-in-sheet + two-step Esc.
- **Density feel (deferred to AC 21):** confirmed via the comfortable/full renders — tiers now
  differ by summary lines (condensed none / comfortable 2 / full 3), comfortable still ≥ 8 rows.

**Phase 2 is COMPLETE.** On this sign-off, Phase 2's Asana subtask (`1216709846351850`) and Phase
1's outstanding AC 11 subtask (`1216709846410682`, parent `1216699339615321`, Personal) are closed.
Phase 1 is now fully closed (its only open item was AC 11). Next: Phase 3 (polish/platform/ship,
AC 22-28) with its own just-in-time review-plan pass before implement.

## Review log

- 2026-07-20 — changes requested — 7 blocking / 6 advisory. Independent review-plan pass
  (Sonnet, pinned) verified the plan against the current repo (Phase 1 shipped since this
  file was drafted). Blocking: (1) no step built OPML import despite the walkthrough
  depending on Nick's real library (backend existed, wired into no UI); (2) `Subscriptions.mode`
  still actively read (unread endpoint + `reader.tsx` type + two gates), removal underspecified;
  (3) all "Starting state" line citations stale by 15-150 lines; (4) Step 8's 132px target
  stale (actual 112) and referenced the retired `gate-triage.mjs`; (5) no design-checkpoint
  step gating the UI work; (6) the deferred AC 11 not folded into the walkthrough and Phase 3's
  ledger wrongly assumed it closed; (7) folder migration ambiguous on empty/null folder text.
  Advisory: refresh vs 60s rate limit, folder-name normalization, zero-feeds `totalUnread`
  shape, outbox gate naming, Step 4→5 ordering, monetization entry owed.
- 2026-07-20 — revised (Nick attended) — all 7 blocking + 6 advisory addressed. Decisions:
  OPML import folds under AC 13/18 (no spec amendment); a design-checkpoint step gates the UI
  build; the deferred AC 11 folds into the walkthrough with its two carried open questions.
- 2026-07-20 — changes requested (re-review) — 3 blocking / 5 advisory. Re-review (Sonnet,
  pinned) confirmed all 7 prior blocking + 6 advisory genuinely resolved, but caught NEW
  regressions the revision introduced: (1) Step 1 chased `mode` but not the `folder`
  text→relationship *type* change — `lib/opml.ts:57` writes `folder` as a string inside a
  failure-swallowing try/catch (would misreport OPML feeds as skipped), plus `feeds.tsx`
  folder-input and `gate-opml`/`gate-subs`/`gate-reader-unread` folder assertions; (2)
  migrate-folders.mjs mechanism/order unspecified (raw driver vs typed API) for a field
  *type* transform; (3) two dangling "(Step 8)" Outbox references (should be Step 7).
  Advisory: "Steps 3-9" overclaim (Step 9 was no-work), `gate-mode.mjs` has no live assert,
  case-normalization not handled, mark-all decision-point vs the spec, Step 1's one UI touch.
- 2026-07-20 — revised (mechanical) — all 3 new blocking + 5 advisory addressed. Step 1 now
  chases the `folder` type change through `lib/opml.ts` (resolve/create Folder, write the
  relationship), `feeds.tsx`, and the three folder gates; the migration is specified as a
  raw-`MongoClient` read (Phase 1 precedent) with explicit order; the placeholder step was
  removed and the walkthrough renumbered to Step 9 (killing the dangling Outbox refs); mark-all
  reconciled to the spec (design checkpoint = lean, AC 21 = binding); `gate-mode.mjs` cleanup
  clarified (dead setup, no live assert); case-fold deliberately deferred; Step 1's dead-control
  UI touch called out as the one permitted pre-checkpoint change. Ready for re-review.
- 2026-07-20 — changes requested (third pass) — 1 blocking / 2 advisory. Confirmed all 3
  second-pass blocking + 5 advisory resolved against disk. New catch: `gate-subs.mjs`'s
  AC-11 block (`:64-72`) is UI-driven and both `fill`s `folder-input` (`:65`) and
  `selectOption`s `mode-select` (`:68`) — the two controls Step 1 deletes — so the gate
  would fail at the Playwright *action* (selector timeout) before any assertion; "update the
  assertion" did not fix it. Advisory: off-by-one (mode assert is `:72`, not `:71`); Step 1
  is large (folder relationship + mode removal + migration could split 1a/1b, not required).
- 2026-07-20 — revised (mechanical) — blocking + advisory-1 fixed: Step 1 now replaces the
  entire `gate-subs.mjs:64-72` AC-11 block with an API-driven folder PATCH (no `/feeds` UI,
  no mode interaction), and the `:72` citation is corrected. Step-split advisory noted, kept
  unified. Ready for re-review.
- 2026-07-20 — APPROVED (fourth pass) — 0 blocking / 2 advisory. Re-review confirmed the
  `gate-subs.mjs` block replacement is correct and that `subA` has no downstream dependents,
  so the rewrite is safe. Both advisories folded in before approval: Step 1 now updates the
  `gate-subs.mjs:1-3` header comment, and Step 5 requires the `/feeds`→Manage Feeds redirect
  to preserve the `[data-testid="unsubscribe"]` control (or update the gate) so `gate-subs.mjs`
  stays green through phase end. Plan is approved; `/eng:implement-plan` is next (opens with
  the Step 2 design checkpoint, which needs Nick).
</content>
