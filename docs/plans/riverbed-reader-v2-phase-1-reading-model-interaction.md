---
title: Reader v2 — Phase 1 — Reading Model and Interaction Core
status: approved
spec: docs/specs/riverbed-reader-v2.md
phase: 1
asana: 1216709846410682
created: 2026-07-19
updated: 2026-07-19
---

# Reader v2 — Phase 1 — Reading Model and Interaction Core

Rebuilds the reader's core interaction on the confirmed model: read = done (dismiss
gone), one labeled toggle, whole-card click, ←/→ keys, an explicit global River/triage
switch with River auto-read + undo, and a full-article view that reads well. Ends at an
attended walkthrough (AC 11), which is the only thing that closes the phase.

## AC ledger

- **Closes this phase:** 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11.
- **Open after this phase:** 12–28 (Phases 2 and 3).
- **Cross-phase note:** AC 7 (unread behavior) is owned and closed here for the two mark
  paths that exist in Phase 1 (manual mark, River auto-mark). The mark-all path does not
  exist until AC 17 (Phase 2); that step appends a mark-all case to this phase's
  `gate-read-model.mjs` proving the same "lands in Recently Read" invariant. AC 7 is not
  re-opened by that; Phase 2 only extends its gate.

## Starting state (verified 2026-07-19)

- `ItemStates` (`src/collections/ItemStates.ts`) has `readAt`, `pinned`, `dismissedAt`.
  Lazily created; no doc = unread/unpinned/not-dismissed. Unique `(user, item)` index.
- The single write path is `applyItemStateAction` in `src/app/app-items.mark.ts`:
  `PATCH_BY_ACTION` (line 18) maps `read | undo | unread | dismiss | save`. `read` already
  does `{ readAt: now, pinned: false }` — **exactly what `dismiss` does minus the
  `dismissedAt` stamp**, so folding dismiss into read is a deletion, not a rewrite.
  HTTP whitelist `ROUTE_ACTIONS` (line 105) = `read | undo | unread | dismiss`.
- `mode` (river/triage) is **per-subscription** (`src/collections/Subscriptions.ts:39`),
  edited only on `/feeds`. Consumed in `reader.tsx` at line 618 (River auto-mark
  IntersectionObserver fires only when the item's feed `mode === 'river'`) and line 1161
  (row "Dismiss" X renders only when `mode === 'triage'`). No global mode, no reader
  switch. `Users` (`src/collections/Users/index.ts`) already persists `layout`,
  `density`, `theme` as per-user selects — the pattern a global `defaultMode` follows.
- Reading history endpoint `src/app/app-reader.history.ts` = `GET /app-reader/history`,
  queries `dismissedAt exists`, sort `-dismissedAt`. Unread endpoint
  `src/app/app-reader.unread.ts` anti-joins item-states with `readAt` OR `dismissedAt`
  set (lines 55-65).
- `reader.tsx` (1462 lines), plain `fetch`, no react-query. Row wrapper 1207-1221;
  list body 1222-1252; grid/article body 1253-1284. Click-to-open is bound ONLY to the
  headline `<button data-testid="open-item">` (1228-1235 list, 1264-1271 grid/article).
  Mark controls (check `mark-read`, circle `mark-unread`, X `dismiss`, bookmark `save`,
  undo) at 1153-1185. Keyboard handler 648-697 binds `j/k/o/Enter/m/s/Esc`, **no arrow
  keys**. Sidebar 873-979 (logo+collapse 876-905, add-feed link 906-920). Article sheet
  (Radix Dialog) 1305-1459; body via `dangerouslySetInnerHTML` at 1371-1377 with CSS for
  `h2/h3/blockquote/img/ul/li` (line 1374); "Go to source" only at the bottom action bar
  (1413-1423). Sheet action bar (1391-1424) has unread + save + source but NO read check
  button (the "sheet Mark unread doesn't toggle" bug).
- `POST /app-items/:id/open` (`app-items.$id.open.ts`) returns **full extracted article
  HTML** via `extractArticle` (readability-style), cached on the item; client falls back
  to the short RSS `summary` only on extraction failure (`reader.tsx:1378-1387`). So AC 9
  is extractor/CSS tuning, not a new pipeline — the precondition check confirms which.
- Gates: standalone Playwright-chromium `.mjs` in `scripts/`, run `node scripts/gate-*.mjs`
  against `pnpm dev` (:3000) + `docker compose -f docker-compose.dev.yml up -d` (Mongo
  :27019, Mailpit :8025). Shared `otpLogin(page, email)` (Mailpit OTP), direct Mongo
  cleanup of `rateLimit`/`authOtpCounters`, hand-rolled `assert`/`failures` +
  `process.exit(1)`, `data-testid` selectors matching component testids. NOT wired to npm.
  Fixed row heights are load-bearing for scroll math (`gate-triage.mjs` comment;
  `reader.tsx:59-63` `ROW_HEIGHTS`).

## Steps

Each step ends in one verifiable output (a passing gate or a confirmed migration) that
gates the next. Restart `pnpm dev` after any `payload.config`/collection/Users field edit
(config is not hot-reloaded). Run `pnpm generate:types` after every collection change.

### Step 1 — Branch + read-model migration (AC 1; backend of AC 8)

- Create `project/riverbed-reader-v2` off `project/riverbed-ui-overhaul` (currently
  checked out). All Phase 1 commits land here.
- Write `scripts/migrate-read-model.mjs` (standalone Mongo script, same connect pattern as
  the gate cleanup blocks): for every `item-states` doc with `dismissedAt` set and `readAt`
  empty, set `readAt = dismissedAt`. Idempotent: a doc that already has `readAt` is
  skipped; re-running reports 0 changes. Log counts. A doc with BOTH `readAt` and
  `dismissedAt` already set is left untouched (readAt is already the source of truth; the
  stale `dismissedAt` becomes inert once the field is dropped from config) — only
  dismissedAt-only docs are backfilled.
- Dropping `dismissedAt` from the collection config relies on Mongo being schemaless
  (mongooseAdapter stops reading/writing/validating the field; existing values become
  inert document cruft, not deleted, not erroring) — confirm this holds (quick check
  against the mongooseAdapter behavior / `docs/payload-v4-feedback.md`) before relying on
  the migrate-then-drop sequence; if it does not, add an explicit `$unset` pass to the
  migration.
- **Pin drop (spec amendment 2026-07-19): remove `pinned` end to end, alongside dismiss.**
  The keep-unread pin is gone; the item is strictly read/unread. Full touch-point list
  (from the spec delta review's feasibility sweep — all must land or AC 1's gate fails):
  - `ItemStates.ts`: remove BOTH `dismissedAt` AND `pinned` fields; drop them from
    `defaultColumns`; delete the "Access + reuse boundaries" / shared-terminal-action
    comment that describes the pin; `readAt` becomes the single read state.
  - `app-items.mark.ts`: delete `dismiss` from `PATCH_BY_ACTION`, `ItemStateAction`,
    `ROUTE_ACTIONS`. Drop `pinned` from `StatePatch`, from `ItemStateResult`, from every
    `PATCH_BY_ACTION` entry (read/save no longer set `pinned:false`), and from the
    `create()` defaults. Change `unread` from `{ readAt: null, pinned: true }` to
    `{ readAt: null }` (the toggle-inverse of read; no pin). `undo` stays `{ readAt: null }`.
  - `reader.tsx:618`: delete the now-dead `!s?.pinned` clause from the River auto-mark
    guard (the effective guard becomes `wasVisible && scrolledPastUpward && mode==='river'
    && !s?.readAt`). Per the spec delta review, an undone item is off-screen
    (`wasVisible=false`) so it is NOT re-auto-read on the next tick; it only re-marks if it
    re-enters the viewport and is scrolled past again (defensible River behavior — call it
    out at the AC 11 walkthrough so it is not read as a regression).
  - Frontend local state: drop `pinned` from `ItemLocalState` (`reader.tsx:77`) and every
    `isPinned` / `s?.pinned` read in the row and sheet rendering (the dim-styling
    condition, the `aria-pressed` on the mark-unread button, the sheet action bar's
    `aria-pressed={Boolean(stateById[openItem.id]?.pinned)}`). Step 2's toggle rewrite
    naturally sheds most of these; name them here so none is left defaulting to `undefined`.
- **Remove the frontend Dismiss control in the SAME commit** (so there is never a window
  with a live control hitting a now-400 action — `mark()` at `reader.tsx:453-461` silently
  no-ops on a non-ok response, so a stale Dismiss button would be a dead, unexplained
  control): delete the Dismiss button (`data-testid="dismiss"`, `reader.tsx:1161-1165`),
  the `dismiss` member of the LOCAL `MarkAction` type (`reader.tsx:50` — note this type is
  NOT the backend's `ItemStateAction`, so `pnpm typecheck` will not flag a missed
  reference; a `grep -rn "dismiss" src/` is the real safety net), and the
  `HistoryItem.dismissedAt` field (`reader.tsx:78`), and the now-dead
  `if (action === 'dismiss') {...}` branch inside `mark()` (originally `reader.tsx:463-469`,
  which filtered `items` and cleared `justMarked` on dismiss — its `items`-filter role is
  repurposed for manual read in Step 5, so fold rather than orphan it). Leave Save
  (1166-1178) and Undo (1179-1183) untouched — Step 2 handles the read/unread toggle, not
  these. The old circle "mark-unread"/keep-unread control is subsumed by Step 2's two-state
  toggle (no standalone pin control remains).
- **Handle the THREE pre-existing gates this phase breaks, IN this phase (not deferred to
  Phase 3's sweep), splitting `gate-triage.mjs`'s retirement by what actually breaks when:**
  - Now (Step 1): delete only `gate-triage.mjs`'s dismiss- and history-dependent assertions
    (the `[data-testid="dismiss"]` click and the `view-history`/`history-item` checks) —
    those premises break at Step 1. Its pin assertions are deleted outright (the pin no
    longer exists per the amendment). Its River auto-mark + undo assertions still work
    unchanged through Step 4 (mode is still per-subscription until Step 5), so carry them
    forward as a NAMED transplant into `gate-mode.mjs` at Step 5 — do not lose them.
  - Now (Step 1): `scripts/gate-save.mjs:118` asserts
    `Boolean(saveJson.state?.readAt) && saveJson.state?.pinned === false` against `/app-save`
    (same `ItemStateResult` shape this step strips `pinned` from — `undefined === false` is
    `false`, so it breaks). Update it to drop the `pinned` check, e.g.
    `assert(Boolean(saveJson.state?.readAt), 'save sets readAt, same as an explicit mark-read')`.
  - Step 3: update `scripts/gate-sheet.mjs`'s `openRow()` selector (`[data-testid="open-item"]`)
    to the new whole-row activation, and confirm the gate still exits 0 (see Step 3 verify).
  - Enumerate the touched gates in each commit message.
- Rename `app-reader.history.ts` → `app-reader.recently-read.ts`, route
  `/app-reader/recently-read`, query `readAt exists`, sort `-readAt`, return
  `{ id, title, url, readAt }`. Update `app-reader.unread.ts` anti-join to drop the
  `dismissedAt` clause (unread = subscribed items with no `readAt`).
- `pnpm generate:types`; restart dev.
- **Verify:** run `node scripts/migrate-read-model.mjs` twice against dev Mongo; second run
  logs `0 updated` (idempotent). New `scripts/gate-read-model.mjs` asserts: (a) `POST
  /app-items/mark {action:'dismiss'}` → HTTP 400; (b) a fixture item stamped with the old
  `dismissedAt` (pre-migration shape) appears in `GET /app-reader/recently-read` after the
  migration; (c) the mark endpoint's returned `state` shape carries neither a `dismissedAt`
  nor a `pinned` field (AC 1's "no distinct dismissed/pinned state"); (d) `pnpm typecheck`
  clean AND `grep -rn "dismiss\|pinned" src/` shows no live code reference (typecheck alone
  will not catch the untyped `.mjs` gates or the reader's local `MarkAction` type); (e) the
  dismiss/history assertions are removed from `gate-triage.mjs` and its River auto-mark/undo
  assertions are marked as a TODO to transplant into `gate-mode.mjs` at Step 5. Expected:
  gate exits 0, typecheck passes, grep clean. Also confirm `node scripts/gate-save.mjs`
  exits 0 with its updated (pinned-free) assertion.

### Step 2 — One labeled toggle everywhere + Recently Read view (AC 2, AC 8)

- Replace the per-row check/circle icon pair (`reader.tsx:1153-1185`) with ONE text
  control: "Mark read" when unread, "Mark unread" when read. It calls `mark(id,'read')` /
  `mark(id,'unread')` and flips label+state optimistically. Render it in all three
  surfaces with a shared component: list row, grid/article card body, AND the sheet action
  bar (1391-1424, which today lacks the read button). Keep `data-testid="mark-read"` /
  `mark-unread` on the single control (state-dependent) so gates track it.
- Recently Read view: repoint the reader's history view (`loadHistory`, `reader.tsx:283`)
  at `/app-reader/recently-read`; each row shows "Mark unread" calling `mark(id,'unread')`,
  which removes it from Recently Read and returns it to unread. Replace the "Nothing
  dismissed yet." copy (1104) — final empty-state polish is AC 22, here just correct copy
  ("Nothing read yet.") and correct data.
- **Verify:** `scripts/gate-toggle.mjs` (Playwright): from a fixture unread item, (a) the
  control reads "Mark read"; click it → reads "Mark unread", item state readAt set (`GET
  /api/item-states`); (b) open the same item's sheet → control shows "Mark unread" (state
  consistent, no reload); (c) the item now appears in Recently Read; (d) "Mark unread" in
  Recently Read returns it to the unread list. Expected: exit 0.

### Step 3 — Whole-card click + a11y (AC 3)

- Move the open-article activation from the headline-only `<button data-testid="open-item">`
  to the row/card wrapper (`reader.tsx:1207-1221`), covering title, summary, byline, and
  whitespace. Add `cursor: pointer` to the row/card.
- A11y: the row's KEYBOARD activation is already satisfied by the existing model — the
  `role="grid"` container with `tabIndex={0}`, `aria-activedescendant` on the selected row,
  and the document-level keydown handler mapping Enter/`o` → open (`reader.tsx:648-697`,
  1130-1133). Do NOT add per-row `tabIndex`/`onKeyDown` (that would create N Tab stops and
  duplicate the activedescendant Enter handling that Step 4 also extends). Step 3's work is
  scoped to MOUSE activation: an `onClick` on the row/card wrapper that opens the article,
  plus the a11y invariant that no interactive control (Mark read/unread toggle, save,
  source link) is nested inside another interactive element (no button-in-button /
  anchor-in-button). There is no pin control (dropped per the spec amendment). Clicks on a
  nested control do not also open the article (stop propagation).
- **Verify:** `scripts/gate-card-click.mjs`: (a) click the summary/byline region (not the
  headline) → sheet opens; (b) click the Mark read control → state flips and the sheet
  does NOT open; (c) computed `cursor` on the row = `pointer`; (d) extend `gate-a11y.mjs`
  (or a new assertion) to fail on any nested interactive element rendered inside another
  `button`/`a` on the row; (e) update `scripts/gate-sheet.mjs`'s `openRow()` selector to the
  new whole-row activation and confirm `gate-sheet.mjs` still exits 0. Expected: exit 0, no
  nested-interactive violation, gate-sheet green.

### Step 4 — Keyboard navigation (AC 4)

- In the keydown handler (`reader.tsx:648-697`) add `ArrowLeft` = previous item,
  `ArrowRight` = next item: move the visible selection, and when the sheet is open, load
  the prev/next article into it. Preserve `j/k/o/Enter/Esc/m/s`. Ignore the keys when focus
  is in an input/textarea/contenteditable (so the save-why field and the add-feed input
  are unaffected). Confirm the handler is actually attached when the reader mounts (the
  walkthrough finding was that keys "don't respond" — verify the listener target/focus
  guard is correct, not just that the binding exists).
- **Verify:** `scripts/gate-keyboard.mjs` (extend the existing one): dispatch real
  `ArrowRight`/`ArrowLeft` keydowns → selected `data-testid="unread-item"` changes in the
  right direction; with the sheet open, `ArrowRight` changes the displayed article; `j/k/o`
  still work; a keydown while an input is focused does NOT move selection. Expected: exit 0.

### Step 5 — Global mode + discoverable switch + River auto-read/undo (AC 5, 6, 7)

- Add `defaultMode` select (`river` | `triage`, default `river`) to `Users`, sibling to
  `layout`/`theme`. `pnpm generate:types`; restart dev. Persist via the existing
  `/api/users/:id` PATCH path the reader already uses for layout/density/theme
  (`reader.tsx:407-451`).
- Reader reads mode from the user's `defaultMode` (global), not the per-item feed mode.
  Switch the River auto-mark gate at `reader.tsx:618` and the (now-removed) dismiss-button
  condition at 1161 to the global value. Leave `Subscriptions.mode` in place but unread for
  now (its removal + the `/feeds` rework happen in Phase 2, where feeds.tsx is reworked);
  note it as dead so Phase 2's review catches it.
- Add a labeled, discoverable River/triage switch to the reader chrome (placement —
  sidebar vs toolbar — proposed by this plan as the toolbar control cluster next to
  layout/theme, `reader.tsx:702-798`; Nick confirms placement at the AC 11 walkthrough).
  It writes `defaultMode` and applies globally, feed-independent, persisting across reload.
- River auto-read: scrolling an item past the top marks it read (existing observer at
  618) AND surfaces a visible undo affordance restoring unread (`mark(id,'undo')`, which
  clears `readAt`). Triage: nothing auto-marks. Per-mode unread behavior (AC 7): a River
  auto-read dims the item in place until next load; a manual/triage mark removes it from the
  unread view immediately; both land in Recently Read at once. The general Mark read/unread
  toggle is NEVER suppressed on an auto-read row (spec confirmed-model note) — Undo is the
  in-context recovery, the toggle is the general one.
- Implement the split by trigger source in `mark()`: a MANUAL 'read' (the toggle or the
  keyboard `m`) filters the item out of `items` immediately, matching how `dismiss` filtered
  today (`reader.tsx:463-464`, which this phase repurposes for manual read); `autoMarkRead`
  keeps calling 'read' but only dims (no `items` filter) until the next load. Thread the
  source through `mark()` via a `source: 'manual' | 'auto'` arg: `source` defaults to
  `'manual'`, and only `autoMarkRead`'s call passes `source: 'auto'` explicitly (so the
  toggle, keyboard `m`, sheet controls, and Recently Read "Mark unread" all get manual
  behavior without threading anything).
- Transplant the River auto-mark + undo assertions carried forward from `gate-triage.mjs`
  (Step 1) into `gate-mode.mjs` here, so that coverage is not lost across Steps 2-4.
- **Verify:** `scripts/gate-mode.mjs`: (a) set the switch to triage → persists across
  reload (`GET /api/users/:id` `defaultMode:'triage'`); (b) in triage, scrolling past a
  fixture item does NOT set `readAt`; (c) in river, scrolling past sets `readAt`, shows
  undo, and undo clears it; (d) river auto-read dims-in-place (item still in the DOM list,
  dimmed) while a manual mark removes the row; (e) both a manual mark and a river auto-mark
  appear in Recently Read; (f) the transplanted auto-mark/undo assertions from the retired
  `gate-triage.mjs` are present and pass. Behavior is identical regardless of any feed's old
  `Subscriptions.mode`. Expected: exit 0.

### Step 6 — Full article + reading typography (AC 9, AC 10)

- **Precondition check first:** open a fixture article known to contain `h1`–`h6` via
  `POST /app-items/:id/open` and inspect the returned `extractedHtml`. If headings survive
  extraction, this step is CSS: extend the injected-HTML styles (`reader.tsx:1374`, today
  `h2/h3/...`) to cover `h1`,`h4`–`h6` and render them as headings. If the extractor
  strips headings, fixing extraction (`src/lib/extraction`) to preserve them is in scope
  here (record which case held in the Execution log).
- Reading typography: article body computes to ≥ 17px on desktop with the reading scale
  applied consistently in the sheet body. Move "Go to source" to the TOP region of the
  sheet (near the title, visible without scrolling) in addition to / instead of the
  bottom-only placement (1413-1423). Extraction-failure fallback still says so and offers
  the source link prominently.
- **Verify:** `scripts/gate-article.mjs`: (a) a heading fixture opened in the sheet renders
  `<h2>`/`<h3>` (and h1/h4-h6) as heading elements end to end; (b) a truncation/failure
  fixture shows the fallback notice + prominent source link; (c) computed `font-size` of
  the sheet body text ≥ 17px; (d) the source link is present in the top region of the sheet
  (above the fold — its `getBoundingClientRect().top` is within the sheet's initial
  viewport). Expected: exit 0.

### Step 7 — Phase A attended walkthrough (AC 11) — BLOCKING GATE

- **Dependency:** Nick, attended, ~30-45 min, with his fresh Feedly OPML imported (import
  via the existing OPML path). This is the phase's real gate; scripted gates passing is
  necessary but not sufficient.
- Nick drives the reader on real data and confirms: the toggle reads as one obvious
  control; cards click anywhere; ←/→ and the other keys respond with no setup; the mode
  switch is findable unprompted; River sweep + undo feel right; the article view reads
  comfortably with headings and a top-of-sheet source link. He also confirms the mode-
  switch placement and the keyboard map (the two Phase-A open questions).
- Any miss Nick names is a BLOCKING finding: fix, re-run the affected gate, re-walk that
  part before the phase closes.
- **Verify:** recorded sign-off (date + verdict + any deltas) written into this file's
  Execution log. review-code closes the Asana subtask only after this sign-off.

## Traceability

| AC | Proven by |
|----|-----------|
| 1  | Step 1 — migration idempotent + `gate-read-model.mjs` (dismiss action 400, migrated item in Recently Read) + clean typecheck |
| 2  | Step 2 — `gate-toggle.mjs` (labeled toggle in row + card + sheet, state consistent) |
| 3  | Step 3 — `gate-card-click.mjs` + `gate-a11y.mjs` (whole-card open, nested controls safe, cursor) |
| 4  | Step 4 — `gate-keyboard.mjs` (←/→ move selection + article; existing keys; input guard) |
| 5  | Step 5 — `gate-mode.mjs` (global switch persists, feed-independent, discoverable) |
| 6  | Step 5 — `gate-mode.mjs` (river auto-read + undo; triage never auto-marks) |
| 7  | Step 5 — `gate-mode.mjs` (per-mode dim-vs-remove; both land in Recently Read; mark-all case appended in Phase 2 AC 17) |
| 8  | Steps 1-2 — `gate-read-model.mjs` + `gate-toggle.mjs` (Recently Read lists read items newest-first, Mark-unread round trip) |
| 9  | Step 6 — `gate-article.mjs` (headings render end to end; failure fallback) |
| 10 | Step 6 — `gate-article.mjs` (body ≥ 17px; source link in top region) |
| 11 | Step 7 — recorded Nick sign-off in the Execution log |

## Risks

| Risk | Fallback |
|------|----------|
| Extractor strips headings (AC 9 precondition fails), turning a CSS fix into an extraction change | The step already scopes the extraction fix; if `src/lib/extraction` proves large, cap Phase 1 at "headings render when present in source" and log any deeper extractor rework as a follow-up for Nick to scope at the walkthrough |
| Removing `dismissedAt`/`pinned` breaks a gate or code path that still reads it | `pnpm typecheck` catches TYPED references, but the reader's local `MarkAction`/`HistoryItem` types and the untyped `.mjs` gates are invisible to it — so `grep -rn "dismiss\|pinned" src/` is the load-bearing check, and Step 1 explicitly removes the frontend control + splits `gate-triage.mjs`'s retirement (dismiss/history assertions now, auto-mark/undo transplanted to `gate-mode.mjs` at Step 5) + updates `gate-sheet.mjs` in-phase. `app-reader.unread` anti-join updated in the same step; the migration preserves the read data as `readAt`; dropped `pinned` values are inert (nothing to preserve) |
| Global mode leaves `Subscriptions.mode` as confusing dead state | Left deliberately for Phase 2's feeds rework; flagged dead in code + here so review-plan/review-code for Phase 2 removes it |
| Keyboard listener attaches but focus/target guard still swallows keys (the original bug) | Step 4 verifies real dispatched events change selection AND that the input-focus guard is correct, not merely that a binding exists |

## Verification

Run before calling Phase 1 done (dev stack up: `docker compose -f docker-compose.dev.yml
up -d` + `pnpm dev`):

- [ ] `node scripts/migrate-read-model.mjs` idempotent (second run: 0 updated)
- [ ] `grep -rn "dismiss\|pinned" src/` shows no live code reference (frontend control +
      pin gone)
- [ ] `gate-triage.mjs` dismiss/history assertions removed (Step 1) and its auto-mark/undo
      assertions transplanted into `gate-mode.mjs` (Step 5); `gate-sheet.mjs` updated to the
      new whole-row activation selector and still exits 0; `gate-save.mjs` assertion updated
      (pinned check dropped) and still exits 0
- [ ] `node scripts/gate-read-model.mjs` exits 0
- [ ] `node scripts/gate-toggle.mjs` exits 0
- [ ] `node scripts/gate-card-click.mjs` exits 0
- [ ] `node scripts/gate-a11y.mjs` exits 0 (no nested-interactive violation on rows)
- [ ] `node scripts/gate-keyboard.mjs` exits 0
- [ ] `node scripts/gate-mode.mjs` exits 0
- [ ] `node scripts/gate-article.mjs` exits 0
- [ ] `pnpm typecheck` clean
- [ ] AC 11 walkthrough: Nick's recorded sign-off in the Execution log

## Execution log

### Step 1 — Branch + read-model migration (AC 1; backend of AC 8) — 2026-07-20 — DONE

- Branch `project/riverbed-reader-v2` created off `project/riverbed-ui-overhaul`; the
  uncommitted reader-v2 spec + 3 phase plans + HANDOFF ride this step's commit.
- **Pin + dismiss removed end to end:** `ItemStates.ts` (dropped `pinned` + `dismissedAt`
  fields, `defaultColumns`, stale comment); `app-items.mark.ts` (`ItemStateAction` and
  `ROUTE_ACTIONS` now `read|undo|unread` [+ direct-call `save`]; `StatePatch`/`ItemStateResult`/
  create-defaults/return all readAt-only; `unread` is `{readAt:null}`, no pin); `reader.tsx`
  (local `MarkAction` dropped `dismiss`; `ItemLocalState` dropped `pinned`; `HistoryItem`
  `dismissedAt`→`readAt`; removed the Dismiss button + the dead `dismiss` branch in `mark()`;
  `reader.tsx:618` guard now `wasVisible && scrolledPastUpward && mode==='river' && !s?.readAt`;
  `isPinned` and every `s?.pinned` read gone incl. the two `setStateById` writes, keyboard `m`,
  row dim/font, and the sheet mark-unread `aria-pressed`; removed the now-unused `X` import).
- **Endpoints:** `app-reader.history.ts` renamed (git mv) → `app-reader.recently-read.ts`,
  route `/app-reader/recently-read`, `readAt exists` sort `-readAt`, returns `{id,title,url,readAt}`;
  route tree regenerated by the tanstack plugin on dev start. `app-reader.unread.ts` anti-join
  dropped the `dismissedAt` clause (unread = subscribed items with no `readAt`).
- **Migration** `scripts/migrate-read-model.mjs`: backfills `readAt = dismissedAt` for
  dismissedAt-set/readAt-empty docs; both-set and readAt-set docs untouched (idempotent). Relies
  on mongooseAdapter being schemaless (dropped fields go inert, values preserved as `readAt`);
  no `$unset` needed. Run 1: `26 candidate(s); 26 updated`. Run 2: `0 candidate(s); 0 updated`.
- **Gates touched:** `gate-triage.mjs` slimmed to the River auto-mark + undo core (pin/dismiss/
  history assertions deleted; **TODO header marks the auto-mark/undo assertions for transplant
  into `gate-mode.mjs` at Step 5**, then retire this file). `gate-save.mjs:118` dropped the
  `state.pinned === false` half. New `gate-read-model.mjs` covers dismiss→400, the migration→
  Recently Read round trip (+ idempotency), and the readAt-only state shape.
- **Evidence (dev stack up, migration already applied to dev Mongo):**
  - `node scripts/migrate-read-model.mjs` ×2 → `26 updated` then `0 updated`.
  - `node scripts/gate-read-model.mjs` → exit 0 (incl. `returned state carries no
    pinned/dismissedAt (keys: readAt)`).
  - `node scripts/gate-save.mjs` → exit 0 (updated pinned-free assertion).
  - `node scripts/gate-triage.mjs` → exit 0 (river auto-mark + undo).
  - `node scripts/gate-reader-unread.mjs` → exit 0 (anti-join change did not regress).
  - `pnpm typecheck` → exit 0. `pnpm test` (vitest) → 41 passed.
  - `grep -rn "dismiss\|pinned" src/` → no live read-model code reference; remaining hits are
    new-model comments, the `demo.tsx` showcase mock (Phase 3), the history empty-copy
    "Nothing dismissed yet." (Step 2 owns it), and `Subscriptions.mode` (dead until Phase 2).
  - NOTE: `pnpm lint`/eslint is not installed in this repo (binary absent, pre-existing);
    typecheck + gates + vitest are the enforceable checks here.

### Step 2 — One labeled toggle everywhere + Recently Read view (AC 2, AC 8) — 2026-07-20 — DONE

- **Shared toggle:** new `readToggle(itemId, isRead, className)` helper renders ONE control
  whose label AND `data-testid` flip with state ("Mark read"/`mark-read` when unread, "Mark
  unread"/`mark-unread` when read). Replaces the per-row check/circle icon pair (`Check`/`Circle`
  imports removed) in the list row + grid/article card, AND fills the sheet action bar (which
  previously had a mark-unread-only button and no read control, the "sheet Mark unread doesn't
  toggle" bug). `rowToggleClass` styles the compact row variant; the sheet uses `itemBtnClass`.
- **Recently Read view:** `loadHistory` repointed at `/app-reader/recently-read`. Each row now
  shows a "Mark unread" button (`markUnreadFromRecentlyRead`) that clears `readAt`, drops the row,
  and refetches unread so the item returns. Empty copy `Nothing dismissed yet.` → `Nothing read
  yet.`; view toggle label `History` → `Recently read` (testid stays `view-history`; the full
  sidebar restructure is Phase 2).
- **Out-of-plan (Nick, mid-session):** added a bottom-pinned **Log out** control to the sidebar
  rail (icon-only when collapsed), same `authClient.signOut()` → `/login` path as `/account`; no
  user menu yet. `gate-sidebar.mjs` asserts it redirects to `/login`. Committed separately
  (`f1fe5da`).
- **Evidence:**
  - `node scripts/gate-toggle.mjs` → exit 0 (row label flips + readAt set; sheet shows the same
    state with no reload; item in Recently Read; Mark-unread there clears readAt and it returns to
    `/app-reader/unread`).
  - `node scripts/gate-sidebar.mjs` → exit 0 (incl. logout → /login).
  - Regression: `gate-sheet.mjs`, `gate-a11y.mjs`, `gate-triage.mjs` → all exit 0.
  - `pnpm typecheck` → exit 0.

### Step 3 — Whole-card click + a11y (AC 3) — 2026-07-20 — DONE

- **Whole-card open:** `onClick={() => openArticle(item)}` + `cursor-pointer` moved to the
  row/card wrapper `<div role="row">`. The two headline `<button data-testid="open-item">`
  became plain `<h3 data-testid="open-item">` (no button-in-a-clickable-row nesting).
- **a11y scope = mouse only:** no per-row `tabIndex>=0`/`onKeyDown` added — keyboard activation
  stays the grid `aria-activedescendant` + document keydown (Enter/o) model. Nested controls
  (`readToggle`, save, undo, save-prompt) sit in containers with `onClick stopPropagation`, so a
  control click never also opens the article.
- **Focus-return fix (regression the gate caught):** the sheet's `onCloseAutoFocus` focuses the
  `open-item` element; as a non-focusable `<h3>` that broke AC 26 focus return (gate-sheet (d)/(f)
  failed). Added `tabIndex={-1}` to both headings — a programmatic focus target with NO Tab stop
  (Tab stops are `tabIndex>=0`), consistent with the "no per-row Tab stops" rule.
- **Evidence:**
  - `node scripts/gate-card-click.mjs` → exit 0: cursor=pointer; 0 nested interactive elements;
    Mark read flips state and does NOT open the sheet; clicking the summary region opens the
    correct article.
  - `node scripts/gate-sheet.mjs` → exit 0 with `openRow()` updated to whole-row activation
    (clicks the row wrapper, not a headline button); focus-return (d)/(f) green again.
  - Regression sweep all exit 0: `gate-toggle`, `gate-save`, `gate-triage`, `gate-keyboard`,
    `gate-reader-unread`, `gate-a11y`.
  - `pnpm typecheck` → exit 0.

### Step 4 — Keyboard navigation (AC 4) — 2026-07-20 — DONE

- Added `ArrowRight` = next / `ArrowLeft` = prev to the document keydown handler. They work
  **whether or not the sheet is open**: closed, they move the roving selection; open, they also
  load the prev/next article INTO the sheet (read straight through). The anchor is the open
  article when the sheet is open, the selection otherwise. `j/k/o/Enter/Esc/m/s` preserved; the
  `inField` guard makes arrows (and every shortcut) inert while typing.
- Root-cause note for the walkthrough report ("keyboard nav doesn't respond"): arrows were simply
  never bound (only j/k were). The listener is on `document` and already fired without the list
  being focused, so it was a missing binding, not a focus/target-guard bug. Confirmed by the gate
  dispatching real key events with no manual focus step.
- **Evidence:** `node scripts/gate-keyboard.mjs` → exit 0. New assertions: ArrowRight/ArrowLeft
  move the selection the right direction (index 14→15→13); with the sheet open they swap the
  displayed article (13→14→13) and the selection follows on close; arrows pressed inside the why
  field do NOT move the selection; j/k/o/m/s still pass. `pnpm typecheck` → exit 0.

### Step 5 — Global mode + discoverable switch + River auto-read/undo (AC 5, 6, 7) — 2026-07-20 — DONE

- **`Users.defaultMode`** select (`river`|`triage`, default `river`) added sibling to
  `layout`/`density`/`theme`; `generate:types` + dev restart. Reader reads it from
  `/api/users/me`, persists via the existing `/api/users/:id` PATCH (`setDefaultModePref`).
- **Auto-mark is now global, feed-independent:** the IntersectionObserver guard changed from
  the per-row `dataset.itemMode` to a live `defaultModeRef` mirror (`=== 'river'`), so flipping
  the switch takes effect without re-creating the observer. `Subscriptions.mode` left in place
  but DEAD (Phase 2 removes it in the feeds rework; flagged in code).
- **Discoverable switch:** a LABELED River/Triage segmented control (text, not an icon) added as
  the first item in the toolbar cluster (`data-testid="mode-toggle"`, `mode-river`/`mode-triage`).
  Placement is Nick's call at the AC 11 walkthrough (this is one of the two open questions).
- **Per-mode unread behavior (AC 7) via a `source` arg on `mark()`:** a MANUAL read (toggle or
  keyboard `m`, `source:'manual'` default) filters the item out of the unread view immediately;
  `autoMarkRead` passes `source:'auto'` and only dims in place (no filter) until the next load.
  Both stamp `readAt`, so both land in Recently Read. The toggle is never suppressed on an
  auto-read row; Undo (from `justMarked`) is the in-context recovery.
- **Gates:** new `gate-mode.mjs` is the transplant home for the river auto-mark + undo assertions
  and adds the AC 5/6/7 coverage; **`gate-triage.mjs` retired** (git rm). `gate-toggle.mjs`
  updated for the new manual-read-removes-row behavior (tests the shared toggle via the sheet +
  the Recently Read round trip + the returned row label), which is the one gate the behavior
  change broke.
- **Evidence:** `node scripts/gate-mode.mjs` → exit 0: switch present + defaults River; Triage
  persists across reload AND to the Users doc; Triage does NOT auto-mark; River auto-marks on
  scroll-past + Undo restores; auto-read DIMS in place (opacity 0.6, row stays) while a manual
  mark REMOVES the row; both land in Recently Read; **behavior held even though the fixture feed's
  own `Subscriptions.mode` was `triage`** (global wins). Full regression all exit 0: `gate-toggle`,
  `gate-card-click`, `gate-keyboard`, `gate-save`, `gate-reader-unread`, `gate-sheet`, `gate-a11y`,
  `gate-sidebar`. `pnpm typecheck` → 0; `pnpm test` → 41 passed.
- **Open for the AC 11 walkthrough:** the switch placement (toolbar vs sidebar) and the keyboard
  map beyond ←/→ — both Nick's call.

### Step 6 — Full article + reading typography (AC 9, AC 10) — 2026-07-20 — DONE

- **Precondition (recorded):** ran Mozilla Readability against hand-made HTML with h1-h6.
  Result — **h2-h6 survive extraction; h1 is stripped** (Readability folds the top h1 into the
  article title, which the sheet already renders separately as its own `<h1>`). So AC 9 is CSS
  work, NOT an extraction change. `src/lib/extraction.ts` untouched.
- **Typography (AC 10):** injected-HTML body bumped `text-[1.05rem]` (16.8px) → `text-[1.15rem]`
  (18.4px, ≥17). Heading CSS extended from h2/h3 only to **h1 + h4/h5/h6** (and `ol`), with a
  clear size ramp (h2 2xl, h3 xl, h4 lg, h5 base, h6 sm-caps) so headings read as headings.
- **Source link at top (AC 10):** added a prominent "Read at source ↗" link
  (`data-testid="source-link"`) in the sheet's top region next to the date, visible without
  scrolling. The old bottom action-bar link is kept as a convenience, retestid'd
  `source-link-foot` to avoid a duplicate. The extraction-failure fallback still shows its notice
  + the original-site link, and the top source link is present on failure too.
- **Evidence:** `node scripts/gate-article.mjs` → exit 0: h1-h6 all render as heading elements;
  h2 font-weight 600; body computes to 18.4px (≥17); top source link at `top=143` within the
  900px viewport (near the top, not the foot); extraction failure renders the fallback + a
  prominent source link. Regression: `gate-extraction`, `gate-article-layout`, `gate-sheet` all
  exit 0. `pnpm typecheck` → 0.

### Walkthrough round 1 — Nick's feedback (2026-07-20) — Phase-1 fixes applied

Nick did a first pass and flagged items; triaged into Phase-1 fixes vs later phases.

**Applied here (Phase 1):**
- **AC 9 extractor fix (the important one).** Nick opened
  an article from one of his real feeds: headings absent, its first section heading missing
  entirely. Diagnosis: Readability keeps ALL prose (3842/3897
  chars) but DROPS the `<h2 class="scroll-mt-40">` section headings — its class-weight heuristic
  penalizes the heading class. My Step-6 precondition (trivial doc) missed this; real articles hit
  it. Fix: `extractFromHtml` (split out of `extractArticle`, now unit-testable) strips `class`/`id`
  from h1-h6 before Readability scores the DOM (we render headings with our own CSS, so those
  attrs are noise). All 3 section headings now survive. `src/lib/extraction.test.ts` added (3
  cases incl. the penalizing-class case). This is the plan's "extractor strips headings" risk,
  resolved with a SMALL fix (not the capped fallback).
- **Source link doubled.** Removed the bottom `source-link-foot`; the top-of-sheet one (AC 10) is
  enough, per Nick.
- **Recently Read was too bare** ("can't open what's in read, no indication where it came from").
  `/app-reader/recently-read` now returns `feedTitle` + `summary`/`publishedAt` (depth 2); rows
  show the source feed and open the article on click (Mark unread stops propagation).
  `gate-toggle.mjs` extended (source shown + row opens the article).

**Deferred to their planned phases (Nick confirmed / spec-located; NOT changed here):**
- Card/list fonts too small → **Phase 3** (grid card design is AC 23, Nick's call at that
  walkthrough). Sheet typography confirmed good.
- Login/"Home" flash to the homepage and back → **Phase 3** AC 24 (FOUC/flash root-cause); the
  `/feeds` Home link also lives on the route Phase 2 reworks.
- Add-feed "did it save?" confirmation → **Phase 2** (AC 13 add-feed inline / AC 18 self-sufficient
  feeds).

**Evidence:** all 13 gates PASS; `pnpm typecheck` 0; `pnpm test` 44 passed. Dev extraction cache
cleared so already-opened articles re-extract with the heading fix on the re-walk.

### Step 7 — AC 11 attended walkthrough — DEFERRED to Phase 2 (decided 2026-07-20, Nick)

The AC 11 walkthrough requires Nick's real Feedly library, and importing it needs an OPML import
UI that does not exist yet (there is no import on `/feeds`; that lands in Phase 2, AC 13). Nick
cannot meaningfully walk the reader on fixture feeds, so **he authorized deferring the Phase 1
walkthrough until Phase 2 delivers OPML import**, at which point he walks the Phase 1 core AND
Phase 2 together on his real data (effectively folding AC 11's sign-off into the AC 21 walkthrough).

Consequences:
- Phase 1 is **code-complete and review-CLEAN**; its ONLY open item is the attended sign-off, now
  deferred. The Asana P1 subtask (`1216709846410682`) stays OPEN until that combined walkthrough.
- **Phase 2 may proceed** despite Phase 1's sign-off being open — this is a deliberate, Nick-
  authorized exception to "don't open Phase 2 before Phase 1 is signed off", because the sign-off's
  own dependency (OPML import) lives in Phase 2. The two open Phase-1 questions (mode-switch
  placement, keyboard map) are answered at that same combined walkthrough.
- This is a walkthrough-TIMING deferral, not an AC or scope change, so no re-run of review-spec.

## Review log

- 2026-07-20 — review-code re-review (Fable, pinned) — **CLEAN, 0 blocking**. All 4 prior blockers
  verified genuinely fixed at HEAD (per-call timestamp; ordering gate; extraction-cache reset in
  the migration; generated Item/Feed types), and no new blocking defects in the fixes. Post-review
  advisory polish applied + gate-verified: (a) re-observe already-mounted rows when the auto-mark
  observer is recreated (a PRE-EXISTING River gap where on-screen rows stopped auto-marking after a
  manual mark until remount); (b) `gate-mode` (e2) now also asserts the two `readAt` timestamps
  differ (deterministic backstop, not luck); (c) dropped the dead `data-item-mode` row attribute.
  Remaining advisories deferred (non-blocking, several Phase 2/3 or ops): arrow-nav from a
  Recently-Read-opened sheet pages the unread list; silent optimistic-write failures; demo.tsx
  shows the retired dismiss model; the migration reset re-clears valid caches if replayed (benign);
  DEPLOY MUST run `scripts/migrate-read-model.mjs`. **Code-review gate is CLEAN; the phase still
  closes only on the AC 11 attended walkthrough (Nick).**

- 2026-07-20 — review-code (Fable, pinned; migration + auth-field diff) — **4 blocking / 8
  advisory**. Blocking all fixed + re-verified: (1) `PATCH_BY_ACTION` baked `new Date()` at
  module load → every mark-read stamped boot time, breaking AC 8 order; now a per-action function
  taking `now` computed per call. (2) No Recently-Read ORDER gate → added `gate-mode.mjs` (e2)
  asserting the later-read item sorts first. (3) Stale extraction cache → `migrate-read-model.mjs`
  now clears `extractedHtml`/`extractionStatus:'ok'` so pre-fix articles lazily re-extract with
  headings. (4) Hand-written item/feed type in `recently-read.ts` → uses generated `Item`/`Feed`.
  Advisories folded: extraction strips `class` only now (keeps heading `id` so anchor links live;
  test asserts it), Recently Read query `limit: 200`, `wasVisibleRef` cleared on observer
  re-create. Deferred advisories (noted, not blocking): arrow-nav after sheet-mark-read jumps to
  list top + arrows from a Recently-Read-opened sheet page the unread list (edge cases in the
  read-through flow); optimistic write failures in `mark()`/`setDefaultModePref` are silent
  (pre-existing pattern); `demo.tsx`/`gate-demo` still show the retired dismiss model (Phase 2/3
  cleanup); deploy must run `migrate-read-model.mjs` (unread anti-join drops the dismissedAt clause
  on deploy). Re-review pending on the fixed diff. All 13 gates + 44 unit tests green post-fix.

- 2026-07-19 — changes requested — 3 blocking / 4 advisory. Applied: (1) frontend Dismiss
  control removal folded into Step 1's same commit as the backend removal, with the local
  `MarkAction`/`HistoryItem` types + `grep` safety net called out (typecheck can't see
  them); (2) pre-existing gate handling pulled into Phase 1 — `gate-triage.mjs` retired,
  `gate-sheet.mjs` selector updated — not deferred to Phase 3; (3) Step 3 a11y scoped to
  mouse activation, deferring keyboard to the existing grid/activedescendant/document-keydown
  model. Advisories folded: migration both-fields case, AC 7 trigger-source split spelled
  out as code, Payload/Mongo field-removal citation. Step-5 bundling advisory acknowledged,
  kept single (sub-assertions are individually clear).
- 2026-07-19 — re-review — 2 new blocking (gate-triage retirement timing referenced a
  Step-5 gate as a Step-1 gate; pin-affordance conflict with the spec's out-of-scope line).
  Resolution: (1) split `gate-triage.mjs`'s retirement — dismiss/history assertions dropped
  at Step 1, auto-mark/undo assertions transplanted to `gate-mode.mjs` at Step 5, Step 1
  verify made achievable; (2) the pin conflict escalated to Nick, who chose to DROP the pin
  entirely — spec amended + re-approved (delta re-review clean), and this plan updated with
  the full pin-removal touch-point list (ItemStates `pinned` field + comment, mark.ts
  `unread` action / PATCH_BY_ACTION / StatePatch / ItemStateResult / create defaults,
  reader.tsx:618 `!s?.pinned` clause) and the `no pinned state` gate assertion. Advisories
  folded: `gate-sheet` into Step 3's own verify, `mark()` `source` default, dead
  dismiss-branch enumeration, later-scroll re-auto-read note.
- 2026-07-19 — re-review (3rd pass) — 1 blocking (Finding F: `gate-save.mjs:118` also
  asserts `state.pinned === false`, a third pre-existing gate the pin-removal list missed)
  + 1 advisory (Finding G: frontend `ItemLocalState.pinned` + `isPinned` reads not named).
  Both applied: `gate-save.mjs` added to Step 1's gate-handling bullet, Verify, and the
  checklist with its assertion updated to drop the pinned check; the frontend local-state
  touch points (reader.tsx:77 + the aria-pressed/dim reads) named in Step 1's pin list.
  Findings A/E confirmed resolved by this pass.
- 2026-07-19 — approved — 0 blocking. Final pass verified every fix against the live
  source and gate files, ran an exhaustive `pinned`/`dismiss` sweep across `src/` and
  `scripts/` (all remaining hits unrelated false positives), and confirmed unnamed frontend
  call sites are force-caught by Step 1's typecheck gate. Plan internally consistent across
  Steps 1/2/3/5, Verify sections, and the checklist.
