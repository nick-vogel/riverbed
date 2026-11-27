---
title: Reader v2 — Phase 3 — Polish, Platform Bugs, and Ship Gate
status: approved
spec: docs/specs/riverbed-reader-v2.md
phase: 3
asana: 1216702161987043
created: 2026-07-19
updated: 2026-07-21
---

# Reader v2 — Phase 3 — Polish, Platform Bugs, and Ship Gate

The finishing phase: empty states that carry weight, a real grid view, the three platform
bugs (FOUC, passkey residual bar, home button), a mobile sanity floor, a green full gate
suite, and the ship walkthrough that closes the spec. This is the final phase — it leaves
no AC open.

Coarse by design; its just-in-time review-plan pass runs right before implementation and
will demand detail against what Phases 1-2 actually shipped.

## AC ledger

- **Closes this phase:** 22, 23, 24, 25, 26, 27, 28.
- **Closed earlier:** 1-21 (Phases 1-2). Note AC 11 (Phase 1's attended walkthrough) was
  DEFERRED and closes at Phase 2's combined AC 11 + AC 21 walkthrough — do not start this
  phase until that sign-off lands (see Phase 2's ledger).
- **Open after this phase:** none. This is the final phase; AC 28 closes the spec.

## Starting state (re-verified against `project/riverbed-reader-v2` HEAD `5edc2f3`, 2026-07-21)

Phases 1-2 shipped since this file was drafted 2026-07-19; the JIT review-plan pass on
2026-07-21 re-verified every citation below against current source. `reader.tsx` lives at
`src/app/_frontend/reader.tsx`. Line numbers still drift as steps land, so re-grep by
symbol before editing.

- **Empty states are bare `<p>` text**, no icon/headline/CTA:
  - Reader unread-empty "Nothing unread here." at `reader.tsx:2448`. **This single copy
    string conflates two distinct cases** the AC 22 build must split: a user with *zero
    feeds subscribed* (the fix is "add your first feed") vs. a user who is *all caught up*
    (no fix action, a satisfied state). There is no code-level distinction today.
  - Recently Read empty (corrected off "Nothing dismissed yet." in Phase 1).
  - Feeds-empty at `feeds.tsx:284-286` — `/feeds` is Phase 2's Manage Feeds panel now.
    (Context only; feeds-empty is NOT one of Step 2's five target surfaces.)
  - Outbox empty (Phase 2's pending-only outbox view).
  - **The folder-detail view added in Phase 2's 2026-07-21 live-review revision**
    (`reader.tsx:2404-2444`): opening an empty/all-read folder shows its feeds (incl. read)
    + an Add-feed button. Its *all-read* state already meets AC 22's bar (it carries an
    action). Its *zero-feed inner* state is still a bare `<p>` at `reader.tsx:2426` — a
    fifth empty surface, explicitly IN SCOPE for Step 2 (resolved at the JIT review).
- **Grid layout is a single-column virtualized stack, NOT multi-column.** The list body is
  ONE `useVirtualizer` (`@tanstack/react-virtual`, imported `reader.tsx:40`; instance
  `:1282`) that renders exactly one `visibleItems[row.index]` per virtual row for EVERY
  layout (`reader.tsx:2465-2467`), keyed on a single per-row height
  `rowEstimate = ROW_HEIGHTS[layout][...]` (`:1281`). "Grid" today only adds `p-4` padding
  (`:2462`) and a taller flat height (`ROW_HEIGHTS.grid` = 220 across all densities, `:112`);
  the grid/article card share a render branch around `reader.tsx:2599-2624`. There is NO
  `measureElement` (heights are load-bearing for deterministic-scroll gates, comment
  `:100-109`). True side-by-side columns (Nick's decision at the JIT review, 2026-07-21)
  therefore require a real rework of the grid render path, scoped in Step 3.
- FOUC/layout-shift flash on `/reader` refresh (walkthrough note). Known adapter context:
  the coupled Payload-TanStack setup and the `_frontend` route-group Tailwind gotcha (see
  the `payload-tanstack-coupled-frontend-route-group` memory + `docs/payload-v4-feedback.md`).
  Baselines to diff against: a local checkout of `payloadcms/payload-tanstack-demo` and the
  decoupled reference repos named in the `payload-tanstack-coupled-frontend-route-group` vault
  memory (two local checkouts of other projects), NOT in
  `docs/payload-v4-feedback.md`, which does not mention them. Step 4 records the exact local
  paths it actually used before diagnosing.
- **Chrome bugs — only ONE of the three originally listed is still real** (re-verified at
  the JIT review):
  - **Passkey warning leaves a residual colored bar after dismissal — STILL OPEN**, the
    real AC 25 work.
  - ~~Serif save-why input~~ **already fixed**: both the list and sheet why-inputs are
    `font-sans` (`reader.tsx:2532-2533`, `:2802-2803`; Phase 2 Step 9, commit `c0c4c0e`).
    Step 5 keeps only a *guard* gate (assert no chrome input is serif), not a fix.
  - ~~Home/logo control active on `/reader`~~ **does not exist**: the `SidebarHeader` brand
    lockup (`reader.tsx:1642-1658`) is a plain non-interactive `<div>` — no `<a>`, `<Link>`,
    or click handler; a grep for `/reader` hrefs/onClicks across `reader.tsx` + `__root.tsx`
    is empty. Dropped from AC 25's build entirely.
- Gates are standalone `node scripts/gate-*.mjs`; no runner. `gate-content.mjs` re-seeds
  PLACEHOLDER marketing copy, so `node scripts/seed-marketing-copy.mjs` must run after it.
  **`gate-pwa-shell.mjs` has a known pre-existing failure** (queries `[data-riverbed]`,
  present only in `demo.tsx`, not the real app shell) logged as pre-existing/unrelated in
  Phase 2 Step 4's Execution log — Step 7's suite run carves it out, does not "fix" it here.

## Steps

Restart dev + `pnpm generate:types` after any collection change. This phase adds no new
collections, but Step 5's passkey work and Step 3's grid rework both touch client state.

**Design checkpoint (Step 1) gates the new-UI steps.** Steps 2 (empty states) and 3 (grid
cards) deliver new/reshaped visual surfaces; per the pipeline's design-checkpoint rule and
`docs/HANDOFF.md` ("Phase 3 is UI-heavy, so use the design checkpoint round-trip"), they are
NOT built until Step 1's screens are signed off. Steps 4 (FOUC, infra), 5 (passkey bar, a
bug fix not a new surface), 6 (mobile floor), and 7 (regression) do not gate on the checkpoint.

### Step 1 — Design checkpoint for the new UI surfaces (empty states + grid cards) — BLOCKING GATE

- **Dependency:** Nick, attended. Mirrors Phase 2's Step 2 (the first worked example of the
  round-trip). This gate exists because Steps 2-3 are new/reshaped UI and the failure this
  spec corrects is UI that passes every scripted gate but is not usable or attractive.
- Produce, in **Claude Design** (claude.ai/design), screens for the two new visual surfaces
  this phase builds, applying the existing Riverbed design system (push it up via
  `/design-sync` into the existing Riverbed project `d952891f-ce72-49e3-ba51-c2d3647ddb58`
  if it needs refreshing):
  1. **Empty states** for all five surfaces (zero-feeds unread, all-caught-up unread,
     empty Recently Read, empty Outbox, zero-feed folder-detail) — headline + the one CTA
     each (or, for all-caught-up, a deliberately action-free satisfied state).
  2. **Grid card** — the true multi-column card (image/favicon, title, source, summary) and
     how many columns at desktop width, so the Step 3 build has a concrete target rather
     than inventing the card next to the virtualizer rework.
- Nick signs off on the screens. Hand the approved design back by whichever path fits
  (export HTML, share link + WebFetch, or `/design-sync` pull into `docs/design/components/`).
  The approved screens are the acceptance target for Steps 2-3; gates verify behavior, the
  design is what "looks right" means, and the final visual judgment is AC 28.
- **Verify:** recorded design sign-off (date + verdict) in this file's Execution log. Neither
  Step 2 nor Step 3 is implemented before this sign-off.

### Step 2 — Empty states (AC 22)

- Every empty reader surface gets a large headline + the one action that fixes it, built to
  the Step 1 design. **The five surfaces (from Starting state):** (1) unread empty, split
  into *zero-feeds subscribed* → "Add your first feed" + add button wired to Phase 2's inline
  add-feed, and (2) *all caught up* → a satisfied headline with no fix-action (an intentional
  exception to "one action that fixes it" — there is nothing to fix); (3) empty Recently
  Read; (4) empty Outbox; (5) the zero-feed **folder-detail** inner state (`reader.tsx:2426`)
  → its Add-feed button already present, promote it from a bare `<p>` to headline + CTA.
  The all-read folder-detail state already meets the bar (it carries feeds + Add-feed) and is
  left as-is. **No em-dashes in any copy** (repo hard rule).
- **Verify:** `scripts/gate-empty-states.mjs` snapshots each of the five surfaces and asserts:
  the four action-bearing surfaces each expose a headline element + an action control (not a
  bare `<p>`); the all-caught-up surface exposes a headline (action-control assertion is
  explicitly skipped for it). Expected: exit 0. Final look judged at AC 28.

### Step 3 — Grid view is a real multi-column layout (AC 23)

- **Decision (Nick, JIT review 2026-07-21): true side-by-side multi-column, not a richer
  single-column card.** The current grid is one virtualized item per row (`reader.tsx:2465-2467`,
  `ROW_HEIGHTS.grid` 220 flat). Rework the grid render path to a real multi-column layout:
  **bucket `visibleItems` into rows of N columns** and virtualize the buckets, keeping the
  deterministic per-row height the gates depend on (no `measureElement`; each virtual row is
  one bucket of N cards at a fixed card height). **N is RESPONSIVE (Step 1 sign-off 2026-07-22):
  1 column narrow / 2 columns medium / 3 columns wide desktop, capped at 3 (4 dropped as too
  cramped for the content-rich card).** Compute N from the scroll container's width via a
  `ResizeObserver` (breakpoints locked in the build), and when N changes, re-bucket AND call
  `virtualizer.measure()` (the cache-invalidation caveat at `reader.tsx:1290-1296` —
  `estimateSize` alone does not invalidate). Card height stays FIXED regardless of N (the clamps
  absorb the width change), so the bucketed virtualizer stays deterministic. List and article
  layouts keep their existing single-item-per-row path untouched — only grid changes.
  Each card renders image/favicon, title, source, summary to the Step 1 design. **Keyboard nav
  (AC 4) must still traverse item-by-item across the grid** (←/→ move one card, not one bucket)
  — assert this survives.
- **ARIA structure of the bucket (do not break the `grid > row > gridcell` contract).** Today
  "row" and "item" are the same DOM node: the per-item div (`reader.tsx:2548`) carries
  `role="row"`, `id={reader-opt-${item.id}}`, `aria-selected`, `data-testid="unread-item"`,
  the whole-card `onClick`, and holds one `role="gridcell"` (`:2566`/`:2599`). Under bucketing,
  the **bucket wrapper becomes the single `role="row"`** and **each of its N cards becomes a
  `role="gridcell"`** that KEEPS its own `id`/`aria-selected`/`data-testid`/`onClick` (so
  `aria-activedescendant` at `:2461` and every existing per-item gate still resolve to the
  card, not the bucket). Do NOT nest N `role="row"` nodes inside a plain bucket div — that
  breaks `aria-required-children`/`aria-required-parent` and axe fails it. Also **remove the
  pre-existing inner `role="gridcell"` wrapper** (`:2566`/`:2599`) for the bucketed grid card:
  the card's own top-level element carries `role="gridcell"` directly, not a nested one, so
  there is no gridcell-inside-gridcell. Axe has no specific rule for that nesting, so the grid
  gate would NOT catch it; get it right in the build.
- **Verify:** `scripts/gate-grid.mjs`: toggling to grid produces a multi-column DOM (cards
  sharing a row's top offset), visibly distinct from list's one-per-row; **responsive column
  count checked at TWO viewports** — 3 cards per row at a wide desktop width and 2 per row at a
  medium width (assert the real per-row counts by top-offset grouping; the exact breakpoints are
  whatever the build locks); switching layouts changes the DOM structure; ←/→ still advances one
  item at a time in grid. **Plus grid-mode a11y:** extend
  `scripts/gate-a11y.mjs` to toggle the reader to grid before its axe audit (it currently only
  audits the default list layout, `gate-a11y.mjs:118-124`) — OR run an axe pass inside
  `gate-grid.mjs` against the grid DOM — and assert zero serious/critical violations (the
  `grid > row > gridcell` contract in particular). Expected: exit 0.
- **Note:** if the bucketed-virtualizer rework proves large enough to need independent
  verification (card build vs. virtualization), split into 3a (multi-column virtualization
  scaffold + ARIA structure + grid a11y, gated on column count + scroll determinism +
  zero-violation axe) and 3b (card content + keyboard traversal) at implement time; both still
  roll up under AC 23.

### Step 4 — FOUC root-cause (AC 24, infrastructure)

- Diagnose the refresh flash: Payload adapter vs TanStack Start SSR vs app code, using the
  demo and decoupled reference repos as baselines, and checking the `_frontend` route-group
  / `globals.css?url` linkage per the known gotcha. **Record the exact local checkout paths
  of both baseline repos in the Execution log** before diagnosing (advisory fix). If it's
  Riverbed's code, fix it (a reload shows no flash). If upstream, write the diagnosis +
  minimal repro into `docs/payload-v4-feedback.md` (the feedback deliverable) plus a
  best-effort mitigation.
- **Verify:** before/after reload capture showing no flash, OR the written diagnosis entry
  in `docs/payload-v4-feedback.md` with a minimal repro. Record which outcome held.

### Step 5 — Chrome fix: passkey residual bar (+ serif-input guard) (AC 25)

- **The only open AC 25 bug is the passkey residual bar:** dismissing the passkey warning
  leaves a thin colored bar. Fix it so dismissal leaves no residual bar. (The serif save-why
  input was already fixed in Phase 2 Step 9, and the "active home/logo control on `/reader`"
  never existed — both dropped from the build per the Starting-state re-verification; the
  serif case survives only as a regression *guard* in the gate below.)
- **Verify:** `scripts/gate-chrome.mjs`: (guard) computed `font-family` of every chrome input
  is sans, not the reading serif; (fix) after dismissing the passkey banner no residual bar
  element remains AND **the dismissal survives a page reload** (assert the banner + any bar
  stay gone after `page.reload()`, not just that the node is momentarily removed). Expected:
  exit 0. (May extend `gate-d-passkey.mjs` rather than adding a new file.)

### Step 6 — Mobile sanity floor (AC 26)

- At a 375px viewport the six core flows work with no overlap/overflow: browse list, open
  article, mark read/unread, save with why, switch mode, add a feed.
- **Verify:** `scripts/gate-mobile.mjs` at 375px width walks all six flows and asserts no
  horizontal overflow (`scrollWidth <= clientWidth`) on the key surfaces. Expected: exit 0.
  Also exercised in the AC 28 walkthrough on a phone-sized window.

### Step 7 — Regression: full gate suite (AC 27, infrastructure)

- Run the complete `scripts/gate-*.mjs` suite on the branch, including every gate added in
  Phases 1-3. After any `gate-content.mjs` run, re-run `node scripts/seed-marketing-copy.mjs`
  to restore real dev marketing copy.
- **Two known pre-existing failures are carved out of "every gate exits 0"** (record both as
  known-failing exclusions in the Execution log, do not treat as regressions):
  - `gate-pwa-shell.mjs` (queries `[data-riverbed]`, which exists only in `demo.tsx`; logged in
    Phase 2 Step 4's Execution log).
  - `gate-favicons.mjs` assertion (d) — the sidebar lucide fallback for a no-favicon feed renders
    0; confirmed pre-existing via a stash test during Step 4 (fails identically without the FOUC
    change). **Triage before ship** (stale gate vs a real sidebar-fallback bug); if it's a real
    bug it becomes its own fix + the gate stays, if stale the gate is corrected. Until triaged it
    is carved out here.
  Fixing either is out of Phase 3's core scope; if fixed opportunistically, drop its carve-out.
- **Verify:** every gate EXCEPT `gate-pwa-shell.mjs` exits 0; `pnpm typecheck` and `pnpm test`
  clean. Paste the suite output (gate names + pass, with the one carve-out named) into this
  file's Execution log.

### Step 8 — Ship walkthrough (AC 28) — BLOCKING GATE, closes the spec

- **Dependency:** Nick, attended, using the reader as his ACTUAL reader for a real session
  — his feeds, both modes, both themes, desktop plus a phone-sized window.
- He gives the explicit verdict: reader v2 is good enough to ship. A "not yet" is BLOCKING
  (produces findings, not a partial close): fix, re-run gates, re-walk.
- **Verify:** recorded sign-off (date + verdict) in the Execution log. On sign-off,
  review-code closes the final Asana subtask and the parent; the stacked branch is then
  eligible to roll up per the spec's branch plan.

## Traceability

| AC | Proven by |
|----|-----------|
| (design) | Step 1 — recorded Nick design sign-off gating Steps 2-3 |
| 22 | Step 2 — `gate-empty-states.mjs` (headline + action on the four action-bearing surfaces incl. the folder-detail zero-feed state; headline-only on all-caught-up) |
| 23 | Step 3 — `gate-grid.mjs` (real multi-column: > 1 card per visual row, distinct from list; ←/→ still item-by-item; grid-mode axe pass, `grid > row > gridcell` intact) |
| 24 | Step 4 — no-flash reload capture OR `payload-v4-feedback.md` diagnosis + repro (baseline repo paths recorded) |
| 25 | Step 5 — `gate-chrome.mjs` (passkey bar gone + survives reload; serif-input guard) |
| 26 | Step 6 — `gate-mobile.mjs` (six flows at 375px, no overflow) |
| 27 | Step 7 — full gate suite (minus the `gate-pwa-shell.mjs` carve-out) + typecheck + test green; output in Execution log |
| 28 | Step 8 — recorded Nick ship verdict |

## Risks

| Risk | Fallback |
|------|----------|
| FOUC is an upstream Payload-adapter issue with no clean app-side fix | AC 24 explicitly accepts a written diagnosis + minimal repro + best-effort mitigation as closure (the fallback IS a deliverable per the feedback discipline) |
| **Multi-column grid rework fights the single-item virtualizer** (bucketing breaks deterministic-scroll gates, or `measureElement`-free heights don't hold for a row of N cards) | Grid virtualizes fixed-height BUCKETS (one virtual row = N cards at one card height), preserving the no-`measureElement` deterministic model list/article already rely on; if the bucketed rework is large, Step 3 splits into 3a (virtualization scaffold) + 3b (card + keyboard), each independently gated; the list/article paths are untouched so a grid regression can't reach them |
| Grid card design stalls on taste | The card visual is fixed at the Step 1 design checkpoint BEFORE the build; AC 23 only requires cards be real, multi-column, and distinct; final polish is Nick's call at AC 28 |
| Design checkpoint (Step 1) slips because it needs Nick attended | Steps 4-7 (FOUC, passkey, mobile, regression) do NOT depend on the checkpoint and can proceed while it is pending; only Steps 2-3 wait on it, so a checkpoint slip does not stall the whole phase |
| A late gate regresses an earlier phase's behavior | Step 7 runs the whole suite (minus the known `gate-pwa-shell.mjs` carve-out); any real regression is caught before the ship walkthrough |
| `gate-pwa-shell.mjs`'s pre-existing failure masks a real PWA regression | The carve-out is named and scoped to this one known cause (`[data-riverbed]` only in `demo.tsx`); if the gate starts failing for any OTHER reason that is NOT carved out and must be investigated |
| Ship walkthrough surfaces a large miss late | The two prior attended walkthroughs (AC 11, 21) plus the Step 1 design checkpoint de-risk the core, navigation, and new visuals before this point; a miss here is scoped as findings, and continuous mode is off so the phase legitimately stays open |

## Verification

- [ ] Step 1 design checkpoint: Nick's recorded sign-off (empty states + grid card) before
      Steps 2-3 are built
- [ ] `gate-empty-states.mjs` (5 surfaces), `gate-grid.mjs` (multi-column + item-wise ←/→ +
      zero serious/critical axe violations on grid DOM; or grid-mode audit added to
      `gate-a11y.mjs`), `gate-chrome.mjs` (passkey bar gone + survives reload; serif guard),
      `gate-mobile.mjs` each exit 0
- [ ] AC 24: no-flash reload OR `docs/payload-v4-feedback.md` diagnosis entry (baseline repo
      paths recorded in the Execution log)
- [ ] Full `scripts/gate-*.mjs` suite exits 0 EXCEPT the named `gate-pwa-shell.mjs` carve-out
      (re-seed marketing copy after `gate-content.mjs`)
- [ ] `pnpm typecheck` + `pnpm test` clean
- [ ] AC 28 ship walkthrough: Nick's recorded verdict in the Execution log

## Execution log

### Step 1 — Design checkpoint (empty states + grid card) — 2026-07-21 — TEED UP, AWAITING NICK'S SIGN-OFF

- Confirmed the Riverbed Claude Design project `d952891f-ce72-49e3-ba51-c2d3647ddb58` is
  current (updated 2026-07-21) and still carries the full Phase 2 system: `styles.css`
  tokens, `brief.md`, all shipped components (`Sidebar`, `AddFeedDialog`, `ManageFeedsPanel`,
  `FolderReadingView`, `RefreshMarkControls`, `OutboxView`, `ArticleSheet`, `FeedContextMenu`),
  and the Feedly/Lire/NetNewsWire reference set. No system re-push needed for the new surfaces.
- Wrote a Phase 3 design brief (`docs/design/boards/phase-3-brief.html`, `@dsCard
  group="Phase 3 Brief"`) and pushed it into the project via `DesignSync` so it surfaces as a
  board Nick designs against. It specifies the exact acceptance targets for Steps 2-3:
  - **Surface A — 5 empty states:** (1) no-feeds unread → headline + "Add your first feed" CTA;
    (2) all-caught-up → headline only, NO action (deliberate, distinct from case 1, which today
    share the "Nothing unread here." string); (3) empty Recently Read; (4) empty Outbox
    (pending-only); (5) folder-detail zero-feed inner state → headline + existing Add-feed CTA.
    No em-dashes in copy.
  - **Surface B — multi-column grid card:** card anatomy (image/favicon, title, source, summary),
    distinct from a list row, selection/open states matching the list's language, fixed card
    height (virtualized, no re-measure).
  - **Three decisions flagged for sign-off:** grid **column count N at 1440px** (fixes what the
    gate asserts; viewport-responsive counts out of scope), the all-caught-up treatment
    (action-free vs a soft secondary link), and grid card height + summary clamp.
- **Refreshed the stale Design surfaces before the checkpoint (Nick flagged them, 2026-07-22).**
  Several component cards in the project were the Phase 2 design *intent* and had drifted past
  the shipped app during the 2026-07-21 live-review revisions (`Sidebar` still showed unbuilt
  "Smart Feeds"; `OutboxView` showed filter tabs + Sync-now that were dropped; `ManageFeedsPanel`
  showed an unbuilt bulk/refresh-all; `FolderReadingView` showed the old content-grow density).
  Rather than hand-rebuild the preview cards (drift risk), captured **real screenshots of every
  shipped surface in both themes** from the running app (a throwaway Playwright capture modeled
  on `gate-folder-nav`, verified by eye) and pushed them into the project as a **"Current App
  (shipped)"** board (`docs/design/boards/current-app.html`, 16 refs under
  `docs/design/references/current/`; 14 of them were removed before the repository went public), plus a corrected `readme.md` that annotates each stale card.
  The app is now the ground truth Nick designs against. The grid screenshot doubles as the Step 3
  before-state (single-column stack today).
- **SIGNED OFF (Nick, 2026-07-22).** Nick designed both surfaces in the Claude Design project;
  the prop contracts are pulled into `docs/design/components/` (`EmptyState.d.ts`,
  `GridCard.d.ts`) as the Step 2-3 target; the full `.jsx` designs (with a `GridCardDemo` grid
  wrapper) live in the Claude Design project and are the visual reference for the build.
  - **EmptyState** — one flexible component, 6 variants: `no-feeds` (primary, "Add your first
    feed" CTA), `all-caught-up` (success, **no action, by design**), `no-unread` (muted, soft
    "Show all" link), `no-results`, `no-saved` (ember), `offline` (destructive, retry). Title
    serif, body sans, glyph in a tinted rounded square, `compact` prop for inline/panel use. The
    five target surfaces map to it: zero-feeds unread + folder-detail zero-feed → `no-feeds`;
    all-caught-up unread → `all-caught-up`; empty Recently Read + empty Outbox → `no-unread`/
    `no-saved` with custom copy.
  - **GridCard** — 16:9 cover (optional → text-only when absent), favicon + source byline + a
    **read-time** (`readMins`), serif title, clamped summary, Save + Mark-read toggle footer,
    read = grayscale cover + dimmed. Fixed `height` + `summaryLines` clamp.
  - **The three sign-off decisions, LOCKED:**
    1. **all-caught-up = no action** (the satisfied state) — resolved by the design.
    2. **Grid columns = RESPONSIVE 1 → 2 → 3, capped at 3 (4 dropped).** Nick's call (delegated
       the UX): 4-up is cramped for this content-rich card; matches Feedly's 2-3. 1 col narrow /
       2 col medium / 3 col wide desktop. Cards keep the summary at both 2 and 3 (no `hideSummary`
       4-up mode). **This makes the grid viewport-responsive — a scope bump from the plan's earlier
       "fixed N"; Step 3 below is updated accordingly** (breakpoints + a resize-triggered
       `virtualizer.measure()`, gate at 2 viewports).
    3. **Card = fixed height + 3-line summary clamp** (exact height locked during the Step 3 build
       to fit the 3-col width), so the bucketed virtualizer stays deterministic.
  - Steps 4-7 (FOUC done; passkey, mobile, regression) do not gate on this. Steps 2-3 now build.

### Step 4 — FOUC root-cause (AC 24) — 2026-07-22 — ROOT-CAUSED, fix identified (not yet implemented)

- **Baseline repos (recorded per the plan):** the demo checkout is
  `~/Desktop/JavaScript/payload-tanstack-demo`; the decoupled reference repos (from the
  `payload-tanstack-coupled-frontend-route-group` memory) are two local checkouts of other
  projects. In the end no cross-repo diff was needed to
  root-cause this (see below), but they are on hand if the fix surfaces an adapter question.
- **Confirmed cause: client-side data population on the reader, NOT a theme/CSS FOUC.**
  Reproduced with a CPU-throttled (6x) reload burst capturing timed frames. At 90ms the reader
  chrome is already fully STYLED and correctly THEMED (light), so the `[data-frontend]`
  opacity-until-`data-theme` gate and the render-blocking `globals.css` link are both doing their
  job (the in-`<body>` theme script runs before first paint even under throttle). What is missing
  at 90ms is the **folder tree, the unread counts, and the item list** (a bare sidebar showing only
  "All" with no count, and a "Loading…" main column). These are all fetched client-side AFTER
  hydration: `/app-reader/unread` (`reader.tsx:479`), `/api/folders` (`:653`),
  `/app-reader/recently-read` (`:628`), `/app-reader/outbox` (`:641`), each in a `useEffect`. The
  shell paints, then the data pops in and the sidebar/list reflow = the reported "layout-shift
  flash on refresh." Settles by ~1.1s under throttle (near-instant unthrottled, which is why it
  reads as a flash, not a spinner).
- **Ruled out:** theme-opacity gate, unstyled-CSS FOUC, and the layer-order/`globals.css?url`
  linkage (all correct in the frames). This is app-side (the reader's data-loading approach),
  **not the Payload/TanStack adapter** — so AC 24's outcome is a code fix, not a
  `payload-v4-feedback.md` write-up.
- **Fix identified (idiomatic, the loader already exists):** `Route` at `reader.tsx:82` already
  has `loader: async () => await getReaderThemeFn()` (SSR, theme only). Extend it to ALSO fetch the
  initial `/app-reader/unread` summary (+ folders) server-side with the request's session, and seed
  the component's initial `items`/`folders`/counts state from `Route.useLoaderData()` instead of
  `useState([])` + a post-hydration fetch. Then first paint already carries the folders, counts, and
  list. The client keeps its existing refetch/refresh paths (loader data is just the initial paint).
- **Regression sensitivity (why this is a careful implement, not a one-liner):** this touches the
  reader's core data path that ~every reader gate renders against (folder-nav, density, keyboard,
  toggle, card-click, sheet, save, article...). Risks: SSR/client hydration mismatch (the SSR list
  must match the first client render), and auth in the loader (mirror how `getReaderThemeFn`
  resolves the user server-side). Verification will re-run the full reader gate suite plus a fresh
  before/after throttled-reload capture proving no flash.
- **Fix implemented (2026-07-22) — app-side, no adapter changes:**
  - `src/lib/unreadSummary.ts` (new): extracted the unread-summary computation (folder/feed
    grouping + real per-feed counts + the River item list) out of the `/app-reader/unread`
    handler into `computeUnreadSummary({ payload, req, user, scopeFeed?, scopeFolder? })`, so it
    can run in-process from the SSR loader with no HTTP round-trip.
  - `src/app/app-reader.unread.ts`: handler now auths + `createLocalReq` + parses the scope
    params + calls the shared fn (behavior identical; `gate-reader-unread` still green).
  - `src/functions/readerBootstrap.functions.ts` (new): `getReaderBootstrapFn` (a `createServerFn`
    mirroring the old theme fn's auth) returns `{ themeOverride, unread, allFolders }` — theme +
    the initial unscoped summary + the full owned-folder list. Replaces `readerTheme.functions.ts`
    (deleted; it only did theme).
  - `reader.tsx`: the route `loader` now calls `getReaderBootstrapFn`; the component seeds
    `folders`/`items`/`totalUnread`/`allFolders` and `loaded=true` from `Route.useLoaderData()`
    instead of empty `useState` + post-hydration fetch. A `scopeMountRef` (armed only when seeded)
    stops the scope effect from double-fetching over the mount revalidation. The mount effect still
    revalidates against the live server (SSR data is the initial paint, not the source of truth).
  - `reader.tsx` virtualizer: added `initialRect: { width: 1280, height: 1400 }` — `useVirtualizer`
    renders ZERO rows when `getScrollElement` is null (SSR + first client render), so without it the
    seeded item list stayed blank until client measurement. The initial rect makes it emit a full
    screenful into the SSR HTML; SSR and first client render use the same rect, so hydration matches.
- **Verified (before/after throttled-reload capture + gates + hydration):**
  - Before: `docs/design/references/fouc-before-reader.png` — at 90ms (6x CPU throttle) the chrome is
    styled/themed but the sidebar is bare (no folders/counts) and the main column reads "Loading…".
  - After: `docs/design/references/fouc-after-reader.png` — at 160ms the FULL reader is painted:
    sidebar + folder tree + counts AND the complete item list, no "Loading…", no reflow. No flash.
  - `pnpm typecheck` clean. Hydration check (console capture over load + reload on `/reader`): **0
    errors/warnings, 0 hydration mismatches.**
  - Reader gate suite green: `gate-reader-unread`, `gate-folder-nav`, `gate-density`, `gate-keyboard`,
    `gate-toggle`, `gate-card-click`, `gate-sheet`, `gate-save`, `gate-mode`, `gate-sidebar`,
    `gate-article`, `gate-article-layout`, `gate-manage-feeds`, `gate-feeds-add`, `gate-folders`,
    `gate-a11y` all PASS.
  - **Pre-existing failure found (NOT caused by this change):** `gate-favicons` assertion (d)
    ("sidebar renders the lucide fallback for the no-favicon feed") fails — confirmed it fails
    IDENTICALLY on the stashed pre-change tree (`git stash push reader.tsx app-reader.unread.ts`).
    A stale-gate-or-real-bug to triage separately; carve it out of Step 7 alongside `gate-pwa-shell`
    until triaged.
- **Follow-up during Nick's human-verify (2026-07-22): a SECOND, separate flash surfaced — flash
  of UNSTYLED content — and it is a Vite DEV-ONLY artifact, not a shipping bug.** With the data
  flash gone, a full page now paints immediately, which exposed that in `pnpm dev` the sidebar
  renders briefly unstyled (gray) because `globals.css` `@import`s `tailwindcss/utilities`, and
  Vite dev serves that `@import` as a SEPARATE, non-render-blocking request (Nick's Network panel:
  `globals.css` at 3.5ms render-blocking, the generated utilities `styles.css` at 417ms late).
  Nick's "Disable Caches" refetches the utilities every reload, so it repeated every time.
  - **Verified it does NOT ship:** `pnpm build` (exit 0) bundles EVERYTHING into one hashed,
    render-blocking stylesheet — `.output/public/assets/globals-RqI8jRlh.css` (78KB) contains the
    tokens (`--primary`, `--sidebar`), the Tailwind utilities (`.flex`, `.grid`, `.bg-sidebar`,
    `.gap-*`, …), `@font-face`, and the `[data-frontend]` gate, and the server bundle references
    that single file. In prod the `?url` link resolves to it, so there is no separate late
    `styles.css` and no unstyled flash.
  - **Runtime-verified on the production build (2026-07-22):** `pnpm build && vite preview`
    (the local prod server) at first content paint (90ms, 6x CPU throttle) shows the reader
    FULLY RENDERED AND FULLY STYLED — clean sidebar, no gray/unstyled bands (contrast Nick's dev
    screenshot). Evidence: `docs/design/references/fouc-prod-verified.png`. The dev unstyled flash
    does not reproduce in prod. Nick can verify himself: prod preview on `:4000`, dev on `:3000`.
  - **Reaching that prod verification required fixing a SEPARATE pre-existing deploy blocker** (a
    regression from adding `@better-auth/passkey`; preview last worked 2026-07-17 per
    `docs/payload-v4-feedback.md` item 8, before passkey). The built server crashed at boot with
    `ERR_MODULE_NOT_FOUND: tslib/modules/index.js`: passkey is externalized and imports the tslib
    SUBPATH (tslib's `exports` resolves the `node` import condition to `./modules/index.js`), but
    the `^tslib$` `resolve.alias` only rewrites the bare specifier, so Nitro copied a PARTIAL tslib
    (`tslib.es6.mjs` only). Fixed with `nitro({ traceDeps: ['tslib*'] })` in `vite.config.ts` —
    full-traces tslib so the whole package (incl. `modules/index.js`) lands in
    `.output/server/node_modules`. Logged in `docs/payload-v4-feedback.md`. This is a build-config
    fix, committed separately from the FOUC diff.
  - **Nothing to fix in app code** — this is standard Vite-dev CSS serving (each `@import` is a
    separate dev request; the build resolves+bundles them). Dev-verification guidance: uncheck
    "Disable Caches" and the utilities cache after the first load, or verify against a build.
- **Status: DONE.** AC 24's Riverbed-code cause (client-side data population) is fixed and a
  production reload shows no flash. The residual dev-only unstyled flash is a Vite tooling artifact
  that does not ship (build-verified).

### Step 4 — review-code (commit `78a4a16`) — 2026-07-22 — APPROVE (0 blocking / 5 advisory)

Independent Opus review of the FOUC-fix diff. Parity of `computeUnreadSummary` vs the original
endpoint confirmed line-for-line (every branch identical); hydration provably matched (SSR + first
client render use the same loader data + `initialRect` + null `getScrollElement`); `scopeMountRef`
guard correct (suppresses only the mount double-fetch, never swallows a real scope change);
access-control sound (`payload.auth` + `createLocalReq` + `overrideAccess:false` + per-user `where`,
no cross-user leak); typecheck clean; `gate-reader-unread` covers the extracted fn. Verdict APPROVE.
Advisories (logged, non-blocking): (1) no colocated `unreadSummary.test.ts` unit test (behavior is
gate-covered); (2) no automated no-flash gate (AC 24 verified by manual before/after capture only) —
consider a gate asserting the `/reader` SSR HTML carries folder/item markup, not "Loading…"; (3)
perf: the per-feed `payload.count()` fan-out now runs in the SSR loader on the TTFB path (fine for
Nick's library, scales with feed count); (4) `initialRect` is a hardcoded desktop size (cosmetic on
a 375px SSR render); (5) `opts.user` hand-narrowed to `{id}` (only `.id` used; the `Summary*` types
are correct client view-shapes, not collection docs). Pre-existing `gate-favicons` failure confirmed
unrelated. **Phase 3 Asana subtask NOT closed — this is a mid-phase per-step review; the phase closes
at the AC 28 walkthrough.**

### Step 4 — human-verify follow-ups (Nick, 2026-07-22)

Nick verified the flash is fixed on the prod build. Three issues surfaced during that pass:

- **(1) Density/layout snapped back to defaults on refresh — FIXED.** The SSR bootstrap seeded
  data + theme but NOT the user's reading prefs, so first paint used `list`/`comfortable` and then
  snapped to the stored pref once `/api/users/me` landed (a layout shift at condensed/full).
  `getReaderBootstrapFn` now also returns `layout`/`density`/`defaultMode` from the user, and
  `reader.tsx` seeds those `useState` initializers (hydration-safe, same loader data both sides).
  Verified: with `density: 'full'`, a throttled reload renders rows at 144px from the first paint
  (no comfortable→full snap). Committed with this follow-up.
- **(2) Favicons vanish on the PROD build — DEFERRED (deploy blocker, logged).** Not the FOUC
  change and not a dev issue. The app writes resolved favicons to `public/favicons` (cwd), but the
  prod build serves static from `.output/public/favicons` (build-time snapshot): 31 favicons written
  vs 1 served, so ~30 404 on `:4000` and a manual refresh writes to the unserved dir. In a container
  they'd also be ephemeral per redeploy. Fix is persistent served object storage (Nick: an R2
  bucket) for the Domains/Media uploads. Nick's call: log it, solve at deploy. Do NOT band-aid it
  into the FOUC work. Dev (`:3000`) favicons are unaffected.
- **(3) Refresh takes ~60s for 30 feeds — DEFERRED to a background-poll rework (direction set).**
  `refreshScope` does LIVE external RSS fetches, batches of 6 with a 10s timeout each, so 30 feeds
  ≈ 5 sequential batches. Feedly is instant because a background poller keeps feeds fresh and
  Refresh just re-reads. Nick's direction: the background-poll model (Refresh reads pre-polled data
  instantly + kicks a background poll + a live "N new" pill) — the deferred "live new-items
  indicator + polling-hardening" work already noted in `docs/HANDOFF.md` / `docs/monetization.md`.
  Nick flagged it intersects a product decision about poll frequency, so it is its own
  spec'd piece, not a Step-4 fix.

### Step 2 — Empty states (AC 22) — 2026-07-22 — DONE, gate green (awaiting Nick's design eyeball)

- **New component `src/app/_frontend/EmptyState.tsx`** — the signed-off design translated from the
  Claude Design `.jsx` (inline styles) into the app's Tailwind/token idiom against
  `docs/design/components/EmptyState.d.ts`. One flexible component, six variants; serif headline +
  tinted glyph square + sans body + optional primary CTA and/or soft link. Test hooks:
  `data-testid="empty-state"` + `data-variant`, `empty-title`, `empty-action`, `empty-link`. No
  em-dashes in any copy.
- **Wired into the reachable empty surfaces:**
  - unread-empty split (`reader.tsx`): `folders.length === 0` → `no-feeds` CTA (opens add-feed);
    else → `all-caught-up` (headline only, NO action, by design). This resolves the old single
    "Nothing unread here." string that conflated the two.
  - empty Recently Read → `no-unread` with custom copy + a soft **"Back to unread"** link
    (`setView('unread')`).
  - empty Outbox → `no-saved` with custom copy + a soft **"Back to unread"** link. (Nick's call this
    session: the four action-bearing surfaces each carry a control, so Recently Read + Outbox get the
    soft link rather than leaving `no-saved` action-free.)
  - folder-detail zero-feed inner (`reader.tsx`) → promoted from the bare `<p>` to `no-feeds`
    (compact) with an Add-feed CTA. **See the finding below — this branch is defensive/unreachable.**
- **PLAN/REALITY FINDING — surface 5 (folder-detail zero-feed) is unreachable via navigation.**
  The reader's `folders` state comes only from the server unread summary (`computeUnreadSummary`),
  whose folder map is built from subscriptions — an empty folder has no subscription pointing at it,
  so it never appears in `folders` and cannot be selected into the folder-detail view (verified:
  `folders` is only ever set from `j.folders` or an optimistic count nudge; no client injection of
  empty folders; unsubscribing a folder's last feed drops the folder entirely and falls to
  all-caught-up/no-feeds, never to the zero-feed inner state). The `<p>` was promoted to EmptyState
  for correctness (defensive), but it has no live snapshot. Making it genuinely reachable would mean
  surfacing empty folders in the sidebar + `folders` — a real feature beyond Step 2's scope. **Flagged
  to Nick; his call whether to spec "viewable empty folders" or leave the branch defensive.**
- **Gate:** `scripts/gate-empty-states.mjs` — asserts each reachable surface renders an EmptyState
  (not a bare `<p>`) with the right variant + a headline, action controls on the three reachable
  action-bearing surfaces (no-feeds CTA opens the dialog; the two soft links return to unread), and
  **NO action/link on all-caught-up** (the deliberate exception). The unreachable folder-detail
  zero-feed is documented in-gate, not snapshotted. Output: **all 20 assertions passed.**

### Step 3 — Multi-column grid (AC 23) — 2026-07-22 — DONE, gate green (awaiting Nick's design eyeball)

- **New component `src/app/_frontend/GridCard.tsx`** — the signed-off GridCard: optional 16:9 cover
  (text-only when absent), favicon/letter + source byline, serif title, clamped summary, and a
  Save/Mark-read footer; read = grayscale cover + dimmed. The design's simple toggles map onto the
  reader's real model: Save opens the signature **save-with-why** prompt (passed as a `savePrompt`
  slot), Mark-read runs the same `mark`. Two reader-only extensions the design contract lacks:
  `selected`/`strongSelected` (the keyboard/aria-activedescendant ring) and the save-prompt slot.
- **Bucketed multi-column virtualization (`reader.tsx`):** grid no longer shares the one-item-per-row
  path. The virtualizer now counts BUCKET ROWS in grid mode (`rowCount = ceil(items / N)`) at a fixed
  `GRID_ROW_HEIGHT` (card 236 + 16 gap); each virtual row is a `role="row"` CSS-grid wrapper of N
  `GridCard`s. **N is responsive** (1/2/3, capped at 3) via a `ResizeObserver` on the scroll container
  (`gridColumnsForWidth`: ≥1024→3, ≥640→2, else 1); on an N change the count re-buckets AND
  `virtualizer.measure()` re-lays-out. Card height is fixed regardless of N. List/article keep their
  untouched single-item path.
- **ARIA:** the bucket wrapper is the single `role="row"`; each card carries `role="gridcell"` +
  its own `id={reader-opt-…}` / `aria-selected` / `data-testid="unread-item"` / `data-item-id` /
  whole-card `onClick`, so `aria-activedescendant` and every per-item gate still resolve to the card.
  No gridcell-in-gridcell. Keyboard stays item-by-item (only the scroll target maps item→row).
- **DATA-AVAILABILITY NOTES for the checkpoint (both design elements lack backing data):**
  - **No cover images.** RSS `Items` carry no lead-image field, so every real card is text-only (the
    design's `image` is optional → text-only variant). At the locked 236px height this leaves visible
    bottom whitespace on short cards. Card height was to be "locked during the Step 3 build"; **236 may
    want trimming for text-only cards — Nick's call at the checkpoint.**
  - **No read-time.** No article-length data exists at list time; a read-time estimated from the short
    summary would be a plausible-but-wrong number, so `readMins` is deliberately OMITTED (not
    fabricated). Matches the HANDOFF's "read-time estimate" as an ArticleSheet-enhancement follow-up.
- **Gate:** `scripts/gate-grid.mjs` — (a) grid is multi-column: bucket rows are `role="row"`, cards
  are `role="gridcell"`, **3 per row at a wide container (1424px) and 2 at a medium container (724px)**;
  (b) list is one-per-row with no bucket wrappers (distinct DOM); (c) **ArrowRight advances ONE item
  at a time** (item 0 → item 1, not a full bucket); (d) grid-mode axe clean in **both themes** (0
  serious/critical). Output: **all assertions passed.**
- **Regression sweep (the grid rework touches the shared virtualizer + keyboard + render path):**
  `gate-density`, `gate-keyboard`, `gate-card-click`, `gate-toggle`, `gate-save`, `gate-sheet`,
  `gate-mode`, `gate-reader-unread`, `gate-folder-nav`, `gate-sidebar`, `gate-article`, `gate-a11y`
  all PASS. `pnpm typecheck` clean; `pnpm test` 44/44 pass.
- **Screenshots** (grid 3-col/2-col both themes; the four empty states) were rendered and delivered
  to Nick for the live design eyeball, not committed — the gates are the durable proof and the
  captures were ephemeral (the grid was subsequently rewritten, see the live-review revisions below).
- **NOT committed yet** — held for Nick's design eyeball (this project's rule: gates green is
  necessary but not sufficient; the attended look is the real gate). `/eng:commit` after sign-off.

### Steps 2-3 — live-review revisions (Nick, attended, 2026-07-22) — the checkpoint corrections

Gates green was necessary but not sufficient (as predicted). Nick's live pass drove a set of
corrections; all re-gated green.

- **GRID REWRITTEN — bucketed virtualizer → pure CSS grid.** The Step-3 bucketed/measureElement
  virtualizer was janky in practice: cards clipped mid-line (the measured row raced the content),
  gap-jumps on refresh, and a 3→1 column flash on load (the JS column count lagged the first paint).
  Replaced entirely with a **pure-CSS responsive grid** (`GRID_TEMPLATE`, the "RAM with a max column
  count" pattern): CSS computes the column count at paint (capped at 3, steps to 2 then 1), cards
  size to content (no clip), no virtualizer/ResizeObserver/measureElement. Each card is `role="row"`
  holding a `role="gridcell"` (grid > row > gridcell preserved); keyboard stays item-by-item via
  `scrollIntoView`. `gate-grid` rewritten to the new structure (3/2/1 columns at three viewports,
  item-wise arrows, axe clean both themes). Not virtualized — renders all `visibleItems` (≤ the
  summary's 500 cap); revisit only if a perf issue surfaces.
- **Shell locked to the viewport (double-scroll fix).** The reader body AND the pane both scrolled
  (`h-[calc(100vh-53px)]` ignored the passkey prompt + the Refresh bar, so content ran below the
  fold). Reworked to `h-dvh` + `overflow-hidden` on the outer with a flex-fill chain
  (SidebarProvider/Inset/main + a content wrapper all `min-h-0 flex-1`), so ONLY the inner pane
  scrolls. Verified `document.scrollHeight === clientHeight`. **Consequence:** with the shell honestly
  locked, the visible pane fits **7 comfortable rows** at 1440×900, not AC 20's 8 — the old 8 only
  "passed" because those rows were below the fold (the very bug). Nick accepted 7; `gate-density`'s
  AC-20 floor relaxed to 7 with a documented note (+ it now dismisses the transient passkey prompt).
- **Condensed density redesigned to one Feedly-style line** (source + title + time inline, vertically
  centered) — `ROW_HEIGHTS.list.condensed` 80 → 48; `gate-density` heights updated, deterministic
  scroll intact.
- **Nav active-state fix:** All/folders/feeds no longer stay lit under Outbox/Recently Read/Settings
  (gated on `view === 'unread'`).
- **List hover overlap fix** (comfortable density): the hover action cluster now fades in over the row
  (left gradient wash) instead of tangling with the summary text.
- **Add feed → filled primary-button style** (the sidebar's one action vs. nav rows).

### NEW — Manage Feeds as an in-reader panel (Nick's call, 2026-07-22) — beyond the Phase 3 plan

Not in the original AC ledger; added live. The sidebar "Manage feeds" was an `<a href="/feeds">` that
dropped the reader shell. Extracted the feeds manager into a reusable `ManageFeedsPanel` (`embedded`
mode) and made the nav a **main-pane view** (`view === 'manage-feeds'`, like Outbox/Settings): the
sidebar stays, it's marked active, persists across refresh, and reloads the tree on any rename/move/
unsubscribe. `/feeds` stays as a fallback route. `gate-manage-feeds` extended (entry point 3: stays on
`/reader`, panel in the main pane, sidebar present, survives reload) + `gate-sidebar` updated — green.
This overlaps the deferred "empty folders + create/move" idea (surface-5) but does not deliver it;
that remains its own follow-up.

- **Verified across the batch:** `pnpm typecheck` clean, `pnpm test` 44/44, and the reader gate suite
  (grid, density, a11y, keyboard, card-click, sheet, save, toggle, sidebar, article, folder-nav, mode,
  outbox-view, manage-feeds, folders, reader-unread) all PASS. (Dev ran on :3100 this session; port
  3000 was in use.) Ready for `/eng:commit` + `/eng:review-code`.

### Step 5 — Chrome fix: passkey residual bar (+ serif-input guard) (AC 25) — 2026-07-22 — DONE, gate green

- **The residual bar was already eliminated by the Steps 2-3 scroll-lock rework.** The original bug
  (dismissing the passkey warning left a thin colored seam) was a product of the old
  `h-[calc(100vh-53px)]` shell; the Steps 2-3 `h-dvh` + flex-fill rework removed it. Re-verified this
  session: dismissing the passkey banner + reloading leaves the app shell flush at `top:0` in BOTH
  headless Chromium and headless WebKit (Safari's engine) — no residual band in our markup.
- **A thin line Nick saw in a Safari private window is browser chrome, not our DOM.** It was
  non-selectable (no Inspect target), showed only in real Safari, and did not reproduce in either
  headless engine after dismiss+reload. Out of scope for AC 25 (which targets our markup); logged and
  set aside with Nick's agreement ("it looks like it's just safari").
- **New gate `scripts/gate-chrome.mjs`** (new file, not an extension of `gate-d-passkey.mjs`) locks in
  both halves of AC 25:
  - **(guard) no chrome input renders in the reading serif.** Opens the article sheet (its container is
    `font-serif`) and reveals the save-why input — the exact trap — and asserts it computes to the sans
    stack (`Geist Sans`), plus a sweep asserting NO mounted `input`/`textarea` resolves to Source
    Serif / Georgia / a bare `serif`, plus the add-feed URL input is sans.
  - **(fix) no residual bar after dismiss, across a reload.** Proven by layout, not DOM-absence alone:
    with the banner showing the shell is pushed down (baseline `top:46`); after permanent dismiss the
    shell must sit at `top:0` (nothing above it); and that must survive a reload (the dismissal is
    persisted, so a residual band would return too). A residual bar would push the shell down and fail
    the `top:0` assertion.
- **Gate output (BASE_URL=:3100):** all 11 assertions passed — sheet why-input sans, no serif inputs,
  add-feed input sans, baseline shell `top:46` with banner, banner+prompt gone after dismiss, shell
  `top:0` after dismiss, all still true after reload.

### Step 6 — Mobile sanity floor 375px (AC 26) — 2026-07-22 — DONE, gate green

- **Root cause found + fixed: the app had NO viewport meta tag.** Probed at 375px and the layout
  viewport reported `clientWidth = 980` (the no-meta default) — the reader was rendering zoomed out on
  phones. Added `{ name: 'viewport', content: 'width=device-width, initial-scale=1' }` to the root
  route `head.meta` (`src/app/__root.tsx`). After the fix the layout viewport is 375 and there is no
  horizontal page overflow in any flow. (Route-level `head` change needs a `pnpm dev` restart to take
  effect — HMR did not re-render the SSR head.)
- **New gate `scripts/gate-mobile.mjs`** — a mobile context (375×780, `isMobile`, touch) walks all six
  AC 26 flows and asserts `documentElement.scrollWidth <= clientWidth` (no sideways scroll) at each
  surface, plus asserts the layout viewport is the device width (proving the meta is in effect):
  1. **browse list** — default All view; item list renders, no overflow.
  2. **switch mode** — River↔Triage toggle flips `aria-pressed`, no overflow.
  3. **open article** — full-width article sheet, no overflow.
  4. **mark read** — `mark-read-top` in the sheet header, no overflow.
  5. **save with why** — sheet save → why-input → confirm-save completes, no overflow.
  6. **add a feed** — sidebar is off-canvas on mobile, so open it via `sidebar-toggle` first, then
     `add-feed-button` → the dialog opens with its URL input, no overflow.
- **Gate output (BASE_URL=:3100):** all assertions passed — layout viewport 375, and `scrollWidth 375
  <= clientWidth 375` on the list, Triage mode, article sheet, after-mark-read, save-with-why prompt,
  and the add-feed dialog. Visually verified the list and article sheet at 375px (titles truncate/wrap,
  no overlap).

### Step 7 — Regression: full gate suite (AC 27) — 2026-07-22 — DONE

Ran the complete `scripts/gate-*.mjs` suite (46 gate scripts) against `:3100`, re-seeding marketing
copy after `gate-content`. **Result (after this session's fixes): 42 pass; the single remaining
carve-out is `gate-pwa-shell`. The raw run surfaced 6 failures — 2 stale gates now FIXED + re-passing,
1 stale-setup gate (`gate-favicons`) now FIXED + un-carved per Nick's call, 2 harness-invocation
requirements that pass when invoked right, and the 1 sanctioned `gate-pwa-shell` carve-out. No reader-v2
regression.** `pnpm typecheck` clean; `pnpm test` 44/44.

**Two stale gates from intentional product changes — FIXED this session (re-run → pass):**
- `gate-d-passkey` — waited for a `<header>` on `/reader` that no longer exists (removed in Phase 2
  Step 14's Confluence realignment; the reader is a sidebar + toolbar `div`, no header/banner landmark,
  and `gate-a11y` confirms no landmark violation). It hadn't been re-run since. Repointed the "reader
  loaded" wait to `[data-testid="feed-row-all"]`. Re-run: all assertions pass.
- `gate-feeds-add` — asserted "Manage feeds still links to `/feeds`" (`href === '/feeds'`), but reader-v2
  Steps 2-3 turned Manage feeds into an in-reader main-pane view (the `<a href>` became a `<button>` with
  `onClick={setView('manage-feeds')}`; `/feeds` remains only as a fallback route). Updated the assertion
  to click Manage feeds and assert it stays on `/reader` with `aria-pressed=true`. Re-run: all pass.

**Two harness-invocation requirements (NOT reader regressions — pass when invoked correctly):**
- `gate-poll` needs `CRON_SECRET` in the environment (it exercises the cron route). The standalone runner
  didn't load `.env`; run as `node --env-file=.env scripts/gate-poll.mjs` it PASSES.
- `gate-b-flag` needs the server BOOTED in the mode named by `argv[2]` (`closed`|`open`) — its header says
  an orchestrator restarts the server between modes (env read at boot) — and it does not reset the shared
  rate limiter. Run correctly (server in open mode + a clean limiter), `gate-b-flag open` PASSES. Full
  `closed` coverage needs the server rebooted with registration closed, out of scope for a single-server
  regression pass.

**One remaining carve-out (per the plan — named, not treated as a regression):**
- `gate-pwa-shell` — queries `[data-riverbed]`, which exists only in `demo.tsx`, not the real app shell
  (logged pre-existing in Phase 2 Step 4). Carved out by name.

**`gate-favicons` assertion (d) — TRIAGED as stale-setup, FIXED + un-carved (Nick's call, 2026-07-22).**
The raw run showed `imgCount=2, fallbackCount=0`: the fallback (`<Rss data-testid="feed-favicon-fallback">`)
renders fine for VISIBLE feed rows, but the gate subscribed a no-favicon feed with **zero items** whose row
is not surfaced in the sidebar at check time (feeds render only inside a folder's feed list, and the two
arstechnica feeds have unread items via the gate's refresh while the `.invalid` no-favicon feed stayed at 0).
The fallback FEATURE was never broken — the gate's setup was. Presented the choice to Nick (fix the gate vs.
spec zero-unread feed visibility); he chose **fix the gate**. Gave the no-favicon fixture an unread item
(`gate-favicons.mjs`) so its row appears; re-run shows `fallbackCount=1` and the gate PASSES. Un-carved. The
broader "should a zero-unread feed show in the sidebar" question stays with the deferred "empty folders +
create/move" follow-up, not this gate.

Suite pass list (42): gate-a-methods, a11y, article-layout, article, c-limits, card-click, chrome,
content (+re-seed), demo-fixture, demo, density, empty-states, extraction, favicons, folder-nav, folders, grid,
keyboard, manage-feeds, mark-all, mobile, mode, opml, outbox-doc, outbox-view, pages-relocate,
pages-render, pages, read-model, reader-unread, refresh, save, seo, sheet, sidebar, subs, templates,
toggle, tokens, video-embed, video-shared-fixture, waitlist — plus d-passkey + feeds-add after the stale-
selector fixes, and poll + b-flag(open) when invoked correctly.

### Step 8 — Ship walkthrough (AC 28) — 2026-07-22 — SIGNED OFF, closes the spec

- **Nick performed the attended ship walkthrough and reported it DONE (2026-07-22) — reader-v2
  accepted to ship.** This is the AC 28 verdict; no blocking findings raised (a "not yet" would have
  produced findings, not a close). The walkthrough followed the seven step-5/6/7 gates plus the
  live-reviewed Steps 2-3 build; the session's iterative reviews (title sizing, condensed density,
  the mobile pass) fed the final look.
- **On sign-off:** Phase 3's Asana subtask (`1216702161987043`) and the reader-v2 parent
  (`1216699339615321`) are both completed — Phase 3 is the final phase, so AC 28 closes the whole
  reader-v2 spec. No AC remains open.
- **Next (Nick's call):** `/clear`, then spec **reader-v3** from the 6-item Asana backlog (Personal)
  before resuming the paused UI-overhaul back half (Phases 3-5). The stacked branch
  (`v1.5 ← ui-overhaul ← reader-v2`) still ships to main as the rollup PR per the spec's branch plan.

## Review log

- 2026-07-22 — **approved — 0 blocking / 4 advisory.** Independent Opus review-code pass (clean
  context) on commit `0065d60` (Phase 3 Steps 5-7: `gate-chrome`, viewport meta + `gate-mobile`, the
  full-suite regression with the two stale-gate fixes + gate-favicons un-carve, and the 0.9rem list-
  title bump). Verified AC 25/26/27 met against source; the viewport meta is correct/complete; the
  mobile gate exercises all six flows with real (non-swallowed) overflow assertions; the chrome gate's
  no-residual-bar check has a genuine `top>0`→`top===0` baseline; the two "fixed" stale gates were
  corrected not weakened; no secrets, no hand-written Payload types, no em-dashes; the title bump does
  not break `gate-density` (rows carry a fixed inline height). All 4 advisories ADDRESSED in a follow-up
  commit: (1) stale plan log on the gate-favicons un-carve corrected (42 pass, one carve-out); (2)
  `gate-chrome` serif-guard comment corrected (the sheet why-input is in the sans sticky header; the
  mounted-input sweep is the real guard); (3) AC-27 poll/b-flag invocation nuance folded into the log;
  (4) fixed `sleep()`s before assertions in `gate-chrome`/`gate-mobile` replaced with state-waits.
  **Mid-phase per-step review — the Phase 3 Asana subtask is NOT closed here; the phase closes at the
  AC 28 attended ship walkthrough (Step 8).**

- 2026-07-22 — **approved — 0 blocking / 6 advisory.** Independent Opus review-code pass on
  commit `0e3935a` (Phase 3 Steps 2-3 + the live-review corrections + the in-reader Manage Feeds
  view). Verified AC 22 and AC 23 met against source; ARIA `grid > row > gridcell` valid; the
  virtualizer fork for list/article is clean; the scroll-lock flex chain is complete; access
  control on the ManageFeedsPanel REST fetches is unchanged from the prior `feeds.tsx`; generated
  types used; no em-dashes in UI copy. Advisories: three stale comments describing the abandoned
  bucketed-virtualizer design (`reader.tsx` ROW_HEIGHTS, `GridCard.tsx` header, `gate-grid.mjs`
  header) + the spec's AC-20 "8 rows" text — **all four swept into the amend**; the two remaining
  (a 401 on the panel's secondary fetches falls through to empty data — pre-existing from
  `feeds.tsx`; the un-virtualized grid renders all ≤500 items — accepted in this plan) are logged,
  not blocking. **Mid-phase per-step review — the Phase 3 Asana subtask is NOT closed here; the
  phase closes at the AC 28 walkthrough (Step 8).**

- 2026-07-21 — changes requested — 7 blocking / 4 advisory. Independent just-in-time
  review-plan pass (Sonnet, pinned) verified the plan against the current repo (HEAD
  `5edc2f3`, branch `project/riverbed-reader-v2`; Phases 1-2 shipped since this file was
  drafted 2026-07-19). Blocking: (1) Step 2's "multi-column grid" gate is incompatible
  with the current virtualizer (`reader.tsx:2466`, `ROW_HEIGHTS.grid` at `:111`) — it's a
  strict one-item-per-virtual-row stack for every layout including grid; true side-by-side
  columns need a bucketing/2D-virtualizer rearchitecture the plan doesn't scope (spec AC 23
  itself only requires "actual cards," not multi-column — the multi-column requirement is
  the plan's own addition). (2) The "home/logo control is active on /reader" bug Step 4
  targets does not exist in current code — the `SidebarHeader` brand lockup
  (`reader.tsx:1642-1658`) is a plain non-interactive `<div>`, no `<a>`/`<Link>`/handler;
  grep for `/reader` hrefs/onClicks across `reader.tsx`/`__root.tsx` is empty. (3) Step 4's
  "serif save-why input" bug is already fixed (`reader.tsx:2532-2533`,
  `reader.tsx:2802-2803` are `font-sans`; Phase 2 Step 9, commit `c0c4c0e`) — two of Step
  4's three named "Chrome bugs" are phantom/already-resolved; only the passkey residual bar
  is confirmed still open. (4) Step 2 skips the design-checkpoint gate `docs/HANDOFF.md`
  explicitly calls for on Phase 3's UI work ("use the design checkpoint round-trip... same
  as Phase 2's Step 2") — deferring all card-visual judgment to AC 28 repeats the exact
  mistake Phase 2's own first review-plan pass was blocked on (missing design-checkpoint
  step). (5) Every Starting-State line citation is stale by 100+ lines:
  `reader.tsx:1121` (unread-empty text is actually `:2448`), `reader.tsx:1253-1284`
  (shared grid/article branch is actually `:2599-2624`), `feeds.tsx:112` (feeds-empty text
  is actually `:282-283`). (6) Step 1 doesn't account for the new folder-detail empty/
  all-read surface added in Phase 2's 2026-07-21 live-review revision
  (`reader.tsx:2404-2444`) — its all-read state already meets AC 22's bar, but its
  zero-feed inner state is still a bare `<p>` (`:2426`), and the plan is silent on whether
  this is in scope, leaving a real read-it-either-way ambiguity; separately, "Nothing
  unread here." conflates "zero feeds subscribed" and "all caught up" with no code-level
  distinction, but AC 22 wants different copy/CTA per case. (7) Step 6's "every gate exits
  0" has no carve-out for `gate-pwa-shell.mjs`'s known pre-existing failure (queries
  `[data-riverbed]`, which only exists in `demo.tsx`, not the real app shell; logged as
  pre-existing/unrelated in Phase 2 Step 4's Execution log). Advisory: Step 1's "one action
  that fixes it" framing doesn't map cleanly to every enumerated empty surface; Step 2 may
  need splitting if multi-column is kept; Step 3 doesn't say where the baseline reference
  repos are checked out; Step 4's passkey-bar gate should assert the dismissal survives a
  reload, not just that the DOM node is gone. Non-finding: `ROW_HEIGHTS`/its comment
  (`reader.tsx:100-114`) are current and correct (comfortable 104, matching the plan's own
  risk awareness) — not stale. Status stays `in-review`; resolving with Nick before
  re-review.
- 2026-07-21 — revised (all 7 blocking + 4 advisory addressed) — Nick made the two judgment
  calls at the JIT review: **(a) grid = true multi-column** (not a richer single-column card),
  so Step 3 now scopes a bucketed/2D virtualization rework with its own gate (> 1 card per
  visual row, item-wise ←/→) + a split-if-large note + a dedicated Risk; **(b) add the design
  checkpoint** — new **Step 1** (Nick attended, Claude Design round-trip) now gates the two
  new-UI steps (empty states + grid card), mirroring Phase 2's Step 2. Mechanical fixes:
  the phantom "home/logo on `/reader`" and already-fixed "serif save-why input" bugs dropped
  from AC 25's build (serif kept only as a gate guard; passkey residual bar is the one real
  fix), Step 5 renamed accordingly and its gate now asserts dismissal survives a reload; all
  Starting-state line citations re-verified and re-cited (`reader.tsx` is at
  `src/app/_frontend/reader.tsx`; unread-empty `:2448`, grid render `:2465-2467`/`:2599-2624`,
  `ROW_HEIGHTS` `:110-114`, folder-detail `:2404-2444`, feeds-empty `feeds.tsx:282-283`); the
  new folder-detail zero-feed surface added to Step 2 as an explicitly in-scope fifth empty
  surface; the unread-empty copy split into zero-feeds (CTA) vs all-caught-up (headline-only,
  no action) with the gate skipping the action assertion for the satisfied state;
  `gate-pwa-shell.mjs`'s known pre-existing failure carved out of Step 7 by name + a Risk row.
  Advisories: Step 4 now records baseline-repo checkout paths; Step 3 carries the split-if-large
  note; Step 5's gate asserts reload survival; Step 2's "one action" framing explicitly
  excepts the all-caught-up surface. Steps renumbered 1-8. Re-running review-plan.
- 2026-07-21 — re-review — 1 blocking / 3 advisory. Re-review confirmed all 7 prior blocking
  findings genuinely resolved (spot-checked line-for-line against current source), but the
  multi-column rework surfaced ONE new blocking gap and 3 advisories, all now fixed:
  - **B1 (blocking, fixed):** the bucketed grid changes the ARIA `grid > row > gridcell` shape
    and no a11y gate ever audits grid mode (`gate-a11y.mjs:118-124` only audits the default
    list layout). Step 3 now specifies the target ARIA shape (bucket wrapper = the single
    `role="row"`, each card = a `role="gridcell"` keeping its own id/aria-selected/testid/onClick
    so `aria-activedescendant` + per-item gates still resolve) and its Verify extends the axe
    audit to grid mode (assert zero serious/critical violations).
  - **A1 (fixed):** the FOUC baseline pointer was wrong — the decoupled reference repos are named
    in the `payload-tanstack-coupled-frontend-route-group` vault memory, NOT in
    `docs/payload-v4-feedback.md`; Starting state now points to the memory and inlines the two
    repo paths.
  - **A2 (fixed):** feeds-empty re-cited `feeds.tsx:282-283` → `:284-286` (context only, not a
    Step 2 target surface).
  - **A3 (fixed):** dropped "responsive to container width" from Step 3's scope — N is a fixed
    desktop column count matching the single gated viewport; viewport-responsive columns are
    explicitly out of scope (would need breakpoints + resize-triggered `measure()` + a
    multi-viewport gate, none required by AC 23).
  Re-running review-plan on the delta.
- 2026-07-21 — approved — 0 blocking / 1 advisory (folded). Delta re-review confirmed B1's
  ARIA fix genuinely resolved (target `grid > row > gridcell` shape correct, per-card
  `id`/`aria-selected` keeps `aria-activedescendant` unambiguous across N cards, grid-mode
  axe coverage added to the Verify + checklist + AC 23 trace; no conflict with the untouched
  list/article per-item `role="row"` path since layouts are mutually-exclusive render
  branches), and A1/A2/A3 all resolved (verified line-for-line against current source + the
  cited vault memory). One new advisory folded into Step 3: remove the pre-existing inner
  `role="gridcell"` wrapper so the bucketed card carries `role="gridcell"` at its top level
  (no gridcell-in-gridcell, which axe would not catch). Ledger 1-28 fully owned across
  Phases 1-3; no open ACs after Phase 3. `/eng:implement-plan` is next, starting with the
  attended Step 1 design checkpoint (Nick).
