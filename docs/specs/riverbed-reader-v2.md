---
title: Riverbed Reader v2
status: approved
asana: 1216699339615321
created: 2026-07-19
updated: 2026-07-19
---

# Riverbed Reader v2

## Problem / Goal

Nick's 2026-07-19 hands-on walkthrough of the redesigned reader found it not good enough
to ship: real bugs (dead keyboard nav, inert grid view, a broken and confusing
read/unread model, cards that only open from the headline, an article view that skips
headings and renders body text far too small) plus missing usability (no discoverable
mode switch, wasteful empty states, no folder or feed management, no outbox view, no
refresh, no mark-all-as-read). The root cause is a process failure this spec is designed
to correct: the UI-overhaul gates verified each behavior in isolation and passed, but
nothing ever checked whether the reader was *usable*. Reader v2 rebuilds the reader's
interaction model around a confirmed mental model (read = done; River auto-marks on
scroll, triage is manual; an explicit mode switch) and a Feedly-informed navigation
structure, with acceptance criteria written around usability and an **attended
walkthrough by Nick as a required, blocking gate on every phase**. All other Riverbed
work (UI-overhaul Phase 3 marketing, blog, showcase, deploy) is paused behind this spec;
the marketing page features the reader, so the reader must be right first.

Primary requirements source: Nick's raw walkthrough feedback (vault
`inbox/tmp riverbed feedback.md` + 7 annotated screenshots) and the model he confirmed
2026-07-19. This spec supersedes the *reader-feature* outcomes of
`riverbed-ui-overhaul.md` ACs 5 and 23–28 where they conflict (that spec's Phase 2 is
closed; its reader shipped and is what v2 reworks). The design system, tokens, and brand
from the overhaul's Phase 1 are unchanged inputs, not open questions.

### The confirmed model (contract for every AC below)

- **Read = done.** One state. "Dismissed" ceases to exist as a separate concept; marking
  read (manually, by River auto-read, or via any clearing gesture) is the single way an
  item leaves the unread view, and Recently Read is where it lands.
- **River vs triage is an explicit, global mode switch** in the reader chrome, not a
  property of the selected feed. River auto-marks read on scroll-past with a visible
  undo; triage never auto-marks.
- **One labeled toggle per item:** "Mark read" ⇄ "Mark unread". Same state everywhere
  (row, card, article view). No icon-only check/circle pair. The item is strictly
  two-state (read / unread); the keep-unread pin is removed entirely (decided 2026-07-19),
  so there is no third "pinned" state and no separate pin control anywhere. In River,
  Undo is the in-context recovery from an auto-read; the general Mark read/unread toggle
  still flips state everywhere (it is never suppressed on an auto-read row).
- **The whole card is clickable** and opens the article; opening an item shows the
  **full article**.
- **Saved-with-why lives in an outbox view** showing each save's why-line and its
  pending/synced status.

## User stories

- As **Nick the daily reader**, I want scanning and acting on items to be obvious and
  fast (whole-card click, one labeled read toggle, arrow-key navigation, dense rows), so
  that triaging ~40 feeds takes minutes and never leaves me guessing what a control
  does. Empty surfaces tell me the one action that fixes them, the grid layout is a
  real alternative presentation, and the chrome never distracts (sans inputs, no
  residual banners, no dead home button). → AC 2, 3, 4, 7, 8, 20, 22, 23, 25
- As **Nick the daily reader**, I want River mode to sweep items read as I scroll past
  (with undo) and triage mode to leave marking fully manual, with a switch I can find
  without being told, so that the two reading styles don't fight each other or me.
  → AC 5, 6
- As **Nick the daily reader**, I want opening an item to show the complete article with
  real reading typography (headings intact, comfortably sized body text, source link near
  the top), so that I almost never have to bounce out to the browser. → AC 9, 10
- As **Nick the feed organizer**, I want Feedly-style navigation and management (a
  sidebar built around Add Feed / Manage Feeds / Recently Read / Settings, inline feed
  adding, folders, per-feed management on hover, refresh, mark-all-as-read), so that a
  40-feed library stays organized without a separate page for every operation.
  → AC 12, 13, 14, 15, 16, 17, 18
- As **Nick the capturer**, I want an outbox view listing my saves with their why-lines
  and sync status, so that I can trust a capture reached the vault and see what hasn't
  yet. → AC 19
- As **Nick the phone reader**, I want the core flows to stay usable at a phone-sized
  viewport, so that the mobile-first PWA promise survives a desktop-led redesign.
  → AC 26
- As **Nick the operator**, I want every reader phase closed by an attended walkthrough
  I perform myself, so that green gates can never again declare an unusable reader
  done. → AC 11, 21, 28
- *(infrastructure)* → AC 1, 24, 27

## In scope

- The read-model merge (read = done) including data migration of existing `ItemStates`.
- Reader interaction core: labeled read toggle, whole-card click, keyboard nav
  (←/→ primary), explicit River/triage switch, River auto-read with undo.
- Full-article reading view with correct HTML rendering (headings) and reading-grade
  typography.
- Feedly-informed navigation: sidebar restructure, view controls rolled into the
  sidebar, inline add-feed, Manage Feeds, per-feed hover management, refresh,
  mark-all-as-read.
- **Folders, full depth:** folder CRUD, feed assignment (at add time and from Manage),
  sidebar grouping, per-folder reading views.
- Outbox view (saved-with-why + sync status).
- Empty-state redesign, list density, grid-view cards, chrome font fixes, collapse
  toggle placement, cursor affordances.
- The three platform bugs from the same walkthrough: refresh FOUC/layout shift
  (root-cause investigation), residual bar after dismissing the passkey warning, home
  button state on `/reader`.
- A mobile sanity pass on the core flows (desktop-first spec; see AC 26).
- Gate-suite updates so every changed behavior has a passing scripted gate **and** the
  walkthrough ACs, which gates can never substitute for.

## Out of scope

- **UI-overhaul Phase 3 (marketing), Phase 4 (blog), Phase 5 (showcase)** — paused;
  resume via `riverbed-ui-overhaul.md` after this spec ships (its Phase 3 plan file
  already exists, `status: approved`, WIP commit `5868ee2` held un-approved).
- **v1.5 Phase 5 (analytics + public ship) and v1 Phase 6 (deploy)** — unchanged
  downstream, still gated on production infra; run after this spec and the resumed
  overhaul work.
- **Full mobile parity** — deferred to a later pass/spec; v2 carries only the AC 26
  sanity floor.
- Feedly features not in Nick's feedback: Today view, AI feeds, boards, search across
  articles, read-later. Deferred indefinitely (a future spec if ever wanted).
- Feed discovery/search-by-topic, OPML *export*, capture-template or bridge-client work.
  (The keep-unread pin is NOT out of scope: it is removed outright, decided 2026-07-19 —
  see the read-model and AC 1. River's Undo replaces it as the only recovery from an
  auto-read.)
- Any change to the Phase 1 design foundation (tokens, logo, brand assets).

## Acceptance criteria

Grouped by delivery phase. Every phase ends with an attended walkthrough AC; **a
walkthrough AC can only be closed by Nick's recorded sign-off (date + verdict in the
phase file), never by scripted evidence alone.** Scripted gates live in
`scripts/gate-*.mjs` and run against dev (`docker compose -f docker-compose.dev.yml up
-d` + `pnpm dev`).

### Phase A — reading model and interaction core

1. *(infrastructure)* **Read-model migration:** `ItemStates` carries a single read
   state; both `dismissedAt` AND `pinned` are removed from the collection config (dismiss
   folds into read; the keep-unread pin is dropped, decided 2026-07-19). A migration
   script backfills every existing doc that had `dismissedAt` but no `readAt` with
   `readAt = dismissedAt`; the dropped `pinned` values become inert. Verify: migration
   runs idempotently against the dev DB; a gate asserts no API surface returns a distinct
   "dismissed" or "pinned" state and that a previously-dismissed fixture item appears in
   Recently Read (AC 8).
2. **One labeled toggle everywhere:** every item surface (list row, card, article view)
   shows a single text-labeled control reading "Mark read" when unread and
   "Mark unread" when read; activating it flips the state and the label immediately,
   and the state is consistent across row, card, and article view for the same item
   without a reload. The icon-only check/circle pair is gone. Verify: gate exercises
   the toggle from all three surfaces; walkthrough confirms it reads as one obvious
   toggle.
3. **Whole card clickable:** clicking anywhere on a list row or card (except on an
   explicit interactive control the row renders: the Mark read/unread toggle, save, or the
   source link — there is no pin control, per the read-model above) opens the article
   view, and rows/cards show `cursor: pointer`. The click model must stay accessible: the card exposes a single
   accessible activation, and nested controls remain independently keyboard-reachable
   and are never wrapped inside another link or button. Verify: gate clicks the card
   body (not the headline) and asserts the article opens; computed style check for the
   cursor; a11y gate asserts no nested-interactive violations on the row.
4. **Keyboard navigation actually works:** with the reader focused, `←`/`→` move to the
   previous/next item (moving the visible selection and, when the article view is open,
   changing the displayed article); the Phase 2 map (`j`/`k`/`o`/`Enter`/`Esc`/`m`/`s`)
   still works. Verify: gate dispatches real keydown events and asserts selection and
   article changes; walkthrough confirms the keys respond in normal use with no setup.
5. **Explicit mode switch:** a labeled River/triage switch sits in the reader chrome
   (sidebar or toolbar, per design), applies globally (never derived from the selected
   feed), persists across reloads, and is discoverable. Verify: gate flips the switch
   and asserts behavior changes feed-independently; at the walkthrough Nick finds and
   operates it unprompted.
6. **River auto-read with undo; triage manual:** in River mode, scrolling past an item
   marks it read and surfaces a visible undo affordance that restores unread; in triage
   mode nothing is ever auto-marked. Verify: gate scrolls a fixture list in each mode
   and asserts the difference, plus exercises undo.
7. **Unread behavior is coherent, per mode:** a River auto-read dims the item in place
   until the next load (matching River's current in-place behavior); a manual mark or
   a triage mark removes the item from the unread view immediately. Either way the
   item appears in Recently Read at once. No path leaves an item in limbo the way
   dismiss did. Verify: gate covers manual mark, River auto-mark, and mark-all
   (AC 17), asserting the mode-specific presentation and that all three land in
   Recently Read.
8. **Recently Read view:** a sidebar destination listing items marked read, newest
   first, each row offering "Mark unread" to send it back. Replaces the
   History/dismissed surface and its "Nothing dismissed yet" copy. Verify: gate marks
   items read and asserts order and un-read round trip.
9. **Full article, rendered correctly:** opening an item shows the full extracted
   article text (not a truncated summary); headings (`h1`–`h6`) from the source render
   as headings; when extraction fails or is partial, the view says so and offers the
   source link prominently. Precondition to confirm early in the phase: the stored
   extracted HTML actually retains heading markup — if the current extractor strips
   it, fixing extraction to preserve headings is in scope of this AC, not a separate
   decision. Verify: gate against a fixture article containing headings asserts they
   render end to end (extraction through display); a truncation fixture asserts the
   fallback notice.
10. **Reading typography:** article body text computes to ≥ 17px on desktop with the
    reading scale applied consistently; "Go to source" sits in the top region of the
    article view (visible without scrolling). Verify: computed-style gate + walkthrough
    judgment on comfort.
11. **Phase A attended walkthrough:** Nick drives the reader with real data (his OPML
    import) and signs off that the read/mark/navigate core is usable: the toggle is
    unambiguous, cards click, keys respond, the mode switch is findable, River sweep +
    undo feel right, the article view reads well. Any miss is a blocking finding on the
    phase. Verify: recorded sign-off in the phase file.

### Phase B — navigation, feeds, and folders

12. **Sidebar restructure (Feedly-informed):** the reader sidebar presents Add Feed,
    Manage Feeds, Recently Read, and Settings as primary navigation, plus the outbox
    destination (AC 19) and the feed/folder list (AC 15); the toolbar view icons
    (inbox/history/settings trio) are gone from the toolbar and their destinations
    reachable from the sidebar; the collapse toggle is repositioned so it no longer
    tucks under the logo, and collapsed-rail behavior still works. Verify: gate asserts
    the nav items exist and route; walkthrough judges the layout.
13. **Add feed inline:** adding a feed happens in a dialog/inline flow launched from
    the sidebar Add Feed control, including folder assignment (pick existing or create
    new) at add time; adding never requires navigating to a separate page. The old
    `/feeds` route's add-form role is absorbed (route redirects or becomes Manage
    Feeds). Verify: gate adds a feed end-to-end from `/reader` without leaving it.
14. **Folders exist as a real model:** users can create, rename, and delete folders;
    a feed belongs to at most one folder; deleting a folder never deletes its feeds
    (they return to ungrouped). Verify: gate exercises CRUD + reassignment through the
    API with `req`-scoped access control (a second user's folders are invisible).
15. **Folder navigation:** the sidebar groups feeds by folder (ungrouped feeds listed
    plainly); clicking a folder opens a reading view filtered to that folder's feeds;
    clicking a single feed still filters to that feed; unread counts show per feed and
    per folder. Verify: gate asserts filtered views and counts against fixtures.
16. **Per-feed and Manage Feeds management:** hovering a feed row in the sidebar
    reveals a management affordance (rename, move to folder, refresh this feed,
    unsubscribe); Manage Feeds opens a panel listing every feed with folder membership
    and the same operations, Feedly-Manage style. Verify: gate performs each operation
    from both entry points.
17. **Refresh and mark-all-as-read in the main feed:** the reader's main column offers
    a refresh control (triggers a fetch of the current scope and reflects completion)
    and a mark-all-as-read control scoped to the current view (all / folder / feed)
    with an undo or confirm step. Verify: gate refreshes and bulk-marks a fixture
    scope, asserts every item lands in Recently Read (AC 7), and exercises the
    undo/confirm.
18. **The reader is self-sufficient:** after Phase B, every feed-management operation a
    daily user needs (add, organize, refresh, clean up) is reachable from `/reader`
    without typing a URL. Verify: walkthrough (AC 21) performs a cold "organize my
    feeds" session without leaving the reader.
19. **Outbox view:** a sidebar destination lists saved-with-why items, newest first,
    each showing title, why-line, and sync status (pending vs acked/synced from the
    existing outbox API); pending items are visually distinct. Verify: gate saves an
    item with a why-line, asserts it lists as pending, acks it via the API, asserts the
    status flips; mirroring AC 14, the gate also asserts a second user cannot see
    another user's outbox entries (`req` + `overrideAccess: false`).
20. **List density:** default list rows drop the fixed 132px reservation and size to
    content (title + source + a capped summary), showing at least 8 rows at 1440×900 in
    the default density; the density tiers still work. Verify: gate counts visible rows
    at that viewport; final density judged at the walkthrough against Feedly.
    (Revised at Phase 3's live review, 2026-07-22: the honest visible count is **7**, not
    8. The original 8 only "fit" because the pre-lock reader list used
    `h-[calc(100vh-53px)]` and overflowed below the fold — the double-scroll bug Phase 3
    fixed by locking the shell to the viewport. Nick accepted 7; `gate-density`'s AC-20
    floor is 7.)
21. **Phase B attended walkthrough:** Nick organizes his real feed library (folders,
    renames, add, refresh, mark-all, outbox check) entirely inside the reader and signs
    off on the navigation structure. Recorded sign-off in the phase file.

### Phase C — polish, platform bugs, ship gate

22. **Empty states carry their weight:** every empty reader surface (no feeds, no
    unread, empty Recently Read, empty outbox) shows a large headline plus the one
    action that fixes it (e.g. "Add your first feed" with an add button) instead of a
    small gray sentence. Verify: gate snapshots each empty state and asserts the
    headline + action exist; walkthrough judges them.
23. **Grid view is real:** the grid layout renders items as actual cards (image/favicon,
    title, source, summary) rather than doing nothing; switching layouts visibly
    changes the presentation. Verify: gate toggles layouts and asserts distinct DOM;
    card design judged at the walkthrough.
24. *(infrastructure)* **FOUC root-caused:** the visible flash/layout shift on refresh
    is diagnosed (Payload adapter vs TanStack Start SSR vs app code, using the demo and
    decoupled reference repos as baselines per the known adapter gotchas). If the cause
    is in Riverbed's code, it is fixed and a reload shows no flash; if upstream, the
    diagnosis with minimal repro lands in `docs/payload-v4-feedback.md` plus a
    best-effort mitigation. Verify: before/after reload capture, or the written
    diagnosis entry.
25. **Chrome fixes:** no input anywhere in the app renders in the serif reading face
    (chrome is sans); dismissing the passkey warning leaves no residual colored bar;
    the home/logo control is disabled or inert on `/reader` (where home just redirects
    back). Verify: computed-style gate on inputs; gates for the banner dismissal and
    the home control state.
26. **Mobile sanity floor:** at a 375px viewport, the core flows work and nothing
    overlaps or overflows: browse list, open article, mark read/unread, save with why,
    switch mode, add a feed. Verify: gate at mobile viewport walks the six flows;
    included in the AC 28 walkthrough on a phone-sized window.
27. *(infrastructure)* **Regression:** the complete gate-script suite passes on the
    branch, including new/updated gates for every AC above; `node
    scripts/seed-marketing-copy.mjs` is re-run after any `gate-content.mjs` run so dev
    keeps the real marketing copy. Verify: suite output in the phase file.
28. **Ship walkthrough:** Nick uses the reader as his actual reader for a real session
    (his feeds, both modes, both themes, desktop plus a phone-sized window) and gives
    the explicit verdict that reader v2 is good enough to ship. This AC closes the
    spec; a "not yet" produces blocking findings, not a partial close. Recorded
    sign-off in the phase file.

## Client / external dependencies

- **Nick, attended, per phase:** three walkthroughs (AC 11, 21, 28), roughly 30–45
  minutes each, each blocking its phase's close. If a walkthrough is late, the phase
  stays open; no downstream phase starts on scripted evidence alone.
- **Nick's current Feedly OPML export** (fresh, with his folder structure) before the
  Phase A walkthrough, so walkthroughs and the folder work run against his real
  library. Late → walkthroughs run on fixture feeds and lose fidelity; AC 28
  specifically needs the real library.
- **Design judgment calls at walkthroughs** (mode-switch placement, grid card design,
  density feel, mark-all confirm vs undo) — resolved live by Nick, not invented.
- No new third-party services. Everything runs on the existing dev stack.

## Constraints

- Stack is fixed: Payload v4 internal build on TanStack Start, Mongo via
  `mongooseAdapter`. Known gotchas apply (`payload.config.ts` edits are NOT
  hot-reloaded — restart dev; adapter/SSR quirks documented in
  `docs/payload-v4-feedback.md`, which AC 24 must extend if the FOUC is upstream).
- Branch: `project/riverbed-reader-v2` off `project/riverbed-ui-overhaul`, continuing
  the existing stacked-branch approach (v1.5 ← overhaul ← reader-v2); per-phase
  review-code on commits as they land; the stack still ships to main as the rollup PR
  when the project ships. The stack lands bottom-up (v1, then v1.5, then overhaul,
  then reader-v2 as the rollup); since the base branches are unmerged, expect
  rebases/reconciliation against main to happen at ship time, not per phase. No
  direct commits to main.
- Every new/changed behavior gets a scripted gate, but **gates are necessary, never
  sufficient**: the walkthrough ACs are the usability gate and cannot be closed by
  scripts. This is the standing correction from the Phase 2 failure.
- Payload conventions: generated `src/payload-types.ts` types; `req` +
  `overrideAccess: false` on user-scoped Local API calls (folders and item states are
  user-scoped — AC 14's cross-user check is the proof); admin components referenced as
  strings.
- UI copy follows the voice rules: no em-dashes anywhere in interface strings;
  restructure the sentence instead.
- Monetization ledger discipline: when the folder and outbox design lands, append the dated
  entry to `docs/monetization.md` as part of that change.
- pnpm (`pnpm install --ignore-workspace`). Dev prereqs: `docker compose -f
  docker-compose.dev.yml up -d` (mongo :27019, Mailpit :8025) + `pnpm dev` on :3000.
- Schedule: the Fri Aug 1 land date for the overall project was already at risk at the
  pivot; create-plan re-dates the Asana phase subtasks honestly against this spec
  rather than inheriting Aug 1.
- Continuous/unattended mode is NOT authorized for this spec's phases: every phase ends
  at an attended gate by design. The loop may chain within a phase's mechanical steps,
  but a phase close always stops at Nick.

## Open questions

- **Exact keyboard map beyond ←/→** ("we can consider others, but those are the
  important ones") — owner: Nick, resolved at the Phase A walkthrough (AC 11); the spec
  requires ←/→ plus the surviving Phase 2 keys.
- **Mark-all-as-read: confirm dialog vs immediate-with-undo** — owner: Nick, resolved
  at the Phase B walkthrough (AC 21).
- **Fate of the `/feeds` route** (redirect vs become the Manage Feeds surface) —
  owner: create-plan proposes, Nick confirms at the Phase B walkthrough; either
  satisfies AC 13/16.
- **Grid card visual design** — owner: Nick at the Phase C walkthrough (AC 23/28);
  the AC only fixes that cards are real and distinct from list.

## Review log

- 2026-07-19 — changes requested — 1 blocking / 6 advisory (blocking: ACs 22/23/25/26
  orphaned from stories; fixed by extending the daily-reader story and adding a
  phone-reader story. All 6 advisories folded: pinning/dismiss interaction clarified,
  AC 9 extraction precondition, AC 3 a11y contract, AC 19 cross-user gate, AC 7
  mode-specific presentation, stacked-branch reconciliation note.)
- 2026-07-19 — approved — 0 blocking / 0 advisory (re-review confirmed all seven
  findings resolved; story↔AC trace complete, ACs 1–28 all owned).
- 2026-07-19 — amended (pin drop) — during Phase 1 review-plan, a conflict surfaced
  between the confirmed two-state toggle and the out-of-scope "pinning keeps current
  behavior" line. Nick decided (attended) to DROP the keep-unread pin entirely; River
  Undo is the only recovery. Updated the confirmed-model bullet, AC 1 (pinned removed +
  migrated inert), AC 3 (no pin affordance), and the out-of-scope line. Re-running
  review-spec on the delta before resuming Phase 1 review-plan.
- 2026-07-19 — approved (delta re-review) — 0 blocking / 3 advisory. Amendment internally
  consistent; the reviewer traced the code and confirmed an undone item is not re-auto-read
  until it re-enters the viewport (undo never depended on the pin). Advisories fold into the
  Phase 1 plan: soften "only recovery" (applied here), state the later-scroll-back re-auto-read
  behavior, and carry the full pin-removal touch-point list (mark.ts unread action /
  PATCH_BY_ACTION / StatePatch / ItemStateResult / create defaults; ItemStates field +
  comment + defaultColumns; reader.tsx:618 `!s?.pinned` clause).
