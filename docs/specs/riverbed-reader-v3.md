---
title: Riverbed Reader v3
status: approved
asana: 1216805365432331
created: 2026-07-22
updated: 2026-07-22
---

# Riverbed Reader v3

## Problem / Goal

Reader v2 shipped (AC 28 sign-off 2026-07-22) with a deliberate leftover: six net-new
usability items surfaced during its live reviews that were outside AC 1–28 and were
ticketed into Asana (Personal) instead of scope-creeping v2. They are all small, but
three are daily-use irritants (refresh drops the selected folder back to All; Recently
Read grows unbounded and its article sheet pages when it shouldn't; folders can't be
created empty or seen when empty) and three round out the article sheet (discoverable
shortcuts, swipe paging on mobile, read-time + a designed loading state). Reader v3
closes exactly this backlog — a short UX-polish spec, decided 2026-07-22 to run BEFORE
resuming the paused UI-overhaul back half (Phases 3–5). The refresh background-poll
model and production upload storage stay on the deploy track, not here.

Requirements source: the six Asana tasks created 2026-07-22 (gids under each phase
below) plus `docs/article-sheet-enhancements.md`. The reader-v2 process lesson carries
forward unchanged: scripted gates are necessary but never sufficient — every phase ends
on an attended walkthrough by Nick, and UI steps get rendered checkpoints before he sees
them live.

## User stories

- As **Nick the daily reader**, I want the selected folder/feed scope to survive a
  refresh (Cmd+R keeps me where I was, with no flash of All), so that reloading the
  reader never costs me my place. → AC 1, 2, 3, 4
- As **Nick the daily reader**, I want Recently Read to behave like a bounded history
  (capped at the last 100, no prev/next paging inside its article sheet), so that it
  stays a quick "what did I just read" surface instead of a second reading queue.
  → AC 5, 6
- As **Nick the feed organizer**, I want to create a folder before it has feeds, see
  empty folders in the sidebar, and move feeds into them, so that reorganizing a
  40-feed library doesn't require routing every change through the add-feed flow.
  → AC 9, 10, 11, 12
- As **Nick the reader in the sheet**, I want the existing shortcuts surfaced where I
  read (← → / s / m), a real read-time estimate, and a designed loading state, so that
  the sheet teaches its own controls and never shows a blank or misleading interim.
  → AC 15, 17, 18, 19
- As **Nick the phone reader**, I want to swipe left/right to page articles in the
  sheet, so that mobile paging doesn't depend on small buttons. → AC 16
- As **Nick the operator**, I want every phase closed by an attended walkthrough I
  perform myself, so that green gates can never declare unusable work done (the
  reader-v2 lesson, kept as a blocking gate). → AC 8, 14, 21
- *(infrastructure)* → AC 7, 13, 20

## In scope

- **Scope persistence:** folder/feed scope in the URL, SSR-seeded so the scoped list is
  the first paint (no All-flash, no reflow regression). Asana `1216802822588215`.
- **Recently Read:** cap the view at the 100 most recently read items; suppress the
  article-sheet prev/next pager when an item is opened from Recently Read. Asana
  `1216802920954979`.
- **Folder management delta:** surface ALL folders (including empty) in the sidebar,
  add a standalone create-folder affordance, and make the existing move-feed flows work
  against empty folders — which makes the currently unreachable folder-detail zero-feed
  empty state real and live-gated. Asana `1216802822556129`. (Move-feed itself shipped
  in v2: `ManageFeedsPanel`'s move-folder select and `AddFeedDialog`'s inline folder
  create already exist; v3 does not rebuild them.)
- **Article sheet:** keyboard-hint legend (← → / s / m; `m` stays the toggle, no new
  `r` shortcut) `1216804563569479`; swipe-to-page on touch `1216804398844557`;
  read-time estimate + designed loading state `1216804532972407`
  (`docs/article-sheet-enhancements.md`).
- Gate-suite updates so every changed behavior has a passing scripted gate, plus the
  three attended walkthrough ACs gates can never substitute for.

## Out of scope

- **Refresh as a background-poll model** — deploy track, Asana `1216787680399129`
  (intersects monetization; decided 2026-07-22 to keep out of v3).
- **Production upload storage** — deploy blocker, Asana `1216787781831693`.
- **UI-overhaul Phases 3–5 (marketing, blog, showcase)** — resume via
  `riverbed-ui-overhaul.md` after v3 ships.
- **Manage Feeds "refresh all" / bulk multi-select** — deliberately left out of v2's
  AC 16; still out. Revisit only if Nick asks (not ticketed).
- **An `r` read-toggle shortcut** — considered and dropped 2026-07-22; `m` is the
  toggle. The hint AC exposes existing shortcuts only.
- **Browser back/forward as scope history** — the URL exists for refresh persistence;
  scope changes use `history.replaceState`, and back/forward stepping through past
  scopes is explicitly not required (a future pass if ever wanted).
- **Article-sheet open state in the URL** — only the reading SCOPE (feed/folder) goes
  in the URL (AC 1-4); opening/paging an article does NOT touch the URL, and a refresh
  with a sheet open restores the scope but not the open sheet. Out of scope for v3.
- **Read-time on GridCard / list rows** — there is no article-length data at list
  time; a list-time estimate would be a plausible-wrong number (the failure mode this
  project guards against). Sheet-only, enforced by AC 18.
- **Full mobile parity** — unchanged; v3 adds only the swipe gesture (AC 16) on top of
  v2's AC 26 sanity floor.
- **Non-Obsidian/no-vault user experience** (the 2026-07-22 inbox captures about wiki
  users) — product-strategy question for a future spec, not reader polish.

## Acceptance criteria

### Phase 1 — scope persistence + Recently Read

1. Selecting a feed updates the URL to `/reader?feed=<id>` (via `replaceState`, no
   history spam); loading that URL directly (or Cmd+R) restores the same feed scope —
   scope label, item list, and sidebar selection all match the pre-refresh state.
   Check: `gate-scope-persist.mjs` selects a feed, reloads, asserts scope label +
   scoped items + active sidebar state.
2. Same for folders: `/reader?folder=<id>` round-trips a folder scope through refresh.
   Same gate.
3. The scoped first paint is SSR-seeded: on a reload of a scoped URL, the scoped list
   is the SSR-rendered list, with no intermediate All render. **Mechanism (not a
   re-architecture): the reader route already SSR-seeds the first paint via the
   `getReaderBootstrapFn` server loader (`src/functions/readerBootstrap.functions.ts`)
   — the same seed that killed the refresh FOUC in v2 (AC 24) — and
   `computeUnreadSummary` already accepts `scopeFeed`/`scopeFolder` and returns a
   `{ scoped: true; items }` branch. This AC extends the loader to read the
   `?feed`/`?folder` search params (TanStack `validateSearch` + `loaderDeps`) and pass
   the scope through to the bootstrap fn, so the SEEDED items are the scoped items. No
   new data-loading layer.** Check: assert against the raw SSR HTML response body
   (deterministic, not a timing-sensitive client frame) that (a) the scope label reads
   the feed/folder name, not "All", and (b) a seeded control item that provably appears
   in the All-scoped SSR seed (recent enough to be in All's first paint) but belongs to
   a DIFFERENT feed is absent from the scoped HTML — so the negative assertion can't
   pass vacuously. The existing FOUC gate (v2 AC 24) stays green.
4. Unscoped `/reader` still SSR-loads All, at most its first 100 articles (riverbed#125); an invalid/stale
   `?feed`/`?folder` id (nonexistent, or not owned by the user) falls back to All
   without an error surface. Check: gate case (bad id → All label, no error) +
   full-suite regression.
5. Recently Read shows at most the 100 most recently read items, ordered by `readAt`
   descending and then by item id descending: sorted by item id, newest id first. So
   articles marked read at the same moment show the newest articles first, and a bulk
   mark-read of more than 100 keeps its newest 100 (riverbed#136; the tiebreak was the
   id of the read state before 2026-12-30). That order is the `user, readAt, item` index
   read backwards, so the read does not grow with the history.
   Nothing is deleted: `ItemStates` keep `readAt`; the cap is a query limit. Check:
   `gate-recently-read.mjs` seeds >100 read items with DISTINCT `readAt` timestamps,
   asserts the view count is 100 and that the oldest (aged-out) item is absent from the
   view but still returns read-state from the API. The same gate seeds a batch of more
   than 100 with ONE `readAt` and asserts its 100 newest articles, newest id first.
6. Opening an item from Recently Read shows NO prev/next pager: the top pager buttons
   and the bottom Previous/Next are NOT RENDERED (node absent, not merely disabled),
   and ArrowLeft/Right do not navigate. Opening from any unread scope still pages
   exactly as in v2. Check: same gate asserts pager-node absence + arrow no-op from
   Recently Read, and pager presence + working arrows from an unread scope.
7. Typecheck, unit tests, and the full gate suite pass (new gates included; the v2
   carve-out `gate-pwa-shell` unchanged). Check: `pnpm typecheck && pnpm test` + gate
   run log in the phase file. *(infrastructure)*
8. Attended walkthrough: Nick refreshes scoped views and works Recently Read on the
   running app and signs off. Blocking; closes the phase.

### Phase 2 — folder management

9. The sidebar folder list renders from the full folder set (`allFolders`), not just
   the unread summary: a folder with zero feeds (or zero unread) appears with a zero
   count. All folder reads/writes in this phase stay user-scoped (`req` +
   `overrideAccess: false`, per repo rule), inherited from the existing `folders`-
   collection access already used by `getReaderBootstrapFn` and `/api/folders`. Check:
   `gate-folders-empty.mjs` creates an empty folder via API, asserts it renders in the
   sidebar, AND asserts a second user's folder is NOT visible (scoping is live, not
   assumed).
10. A standalone create-folder affordance exists in the reader (placement decided at
    the rendered checkpoint — sidebar or Manage Feeds, not only inside the add-feed
    flow); creating a folder shows it in the sidebar immediately, no reload. A
    duplicate name silently resolves to the EXISTING folder (case-insensitive) with no
    new folder created and no error surface — exactly `findOrCreateFolder`'s current
    behavior (`src/lib/addFeedActions.ts`), reused, not reimplemented. Check: gate
    drives the affordance, asserts the sidebar updates on create, and asserts a
    duplicate create in DIFFERENT CASE (to exercise the case-insensitive match)
    returns the existing folder id and adds no second row.
11. The existing move-feed flows accept empty folders as targets: moving a feed into a
    just-created folder via Manage Feeds regroups the sidebar and the folder's detail
    view lists the feed. Check: gate moves a feed in and back out, asserting counts
    and grouping both ways.
12. The folder-detail zero-feed empty state (v2's documented-unreachable defensive
    branch) is now reachable and live-gated: opening an empty folder shows that empty
    state with its action, and the v2 promotion note is replaced by a real gate
    assertion. Check: `gate-empty-states.mjs` extended to drive it live.
13. Typecheck, unit tests, and the full gate suite pass. *(infrastructure)*
14. Attended walkthrough: Nick creates a folder, moves feeds in and out, and signs
    off. Blocking; closes the phase.

### Phase 3 — article sheet

15. The article sheet surfaces a keyboard hint listing exactly `← →` (previous/next),
    `s` (save), `m` (mark read/unread) — discoverable without instruction (persistent
    footer strip or a `?` affordance; form decided at the rendered checkpoint). No new
    shortcuts are added; `m` remains the toggle. In Recently Read (pager suppressed,
    AC 6) the hint omits `← →`. Check: `gate-sheet-hint.mjs` asserts the hint's
    presence, its exact key set per entry path, and axe passes in both themes.
16. On a touch viewport, a horizontal swipe past a threshold (implementer's choice of
    px/velocity, documented in the phase file — the gate only needs to exceed it) on
    the sheet pages next/previous (`navigateSheet`), respecting `atStart`; a
    vertical or sub-threshold gesture scrolls the article normally (no scroll hijack).
    In Recently Read the swipe pages the history list (see the reader-v4 note below).
    Check: `gate-sheet-swipe.mjs` with CDP touch emulation at 375px — swipe pages,
    vertical scroll still works, atEnd swipe closes the sheet, atStart swipe does not,
    and a swipe from Recently Read pages to the next history item.

    **REVISED 2026-07-27 (Nick).** Originally: "respecting `atStart`/`atEnd`" and
    "atEnd swipe is a no-op". In use the at-end no-op read as a broken swipe — the
    gesture that carried you through the whole river simply stopped responding, and
    the only way out was to find the close button. A forward swipe past the LAST
    article of the UNREAD list now closes the sheet back to the feed, and in River
    marks that last article read (a full pass previously never did). Three
    boundaries deliberately unchanged: backwards past the first is still a no-op,
    because nothing is behind it and closing there would collide with the left-edge
    back gesture; the ARROW KEYS and prev/next pills stay inert at both ends, because
    the Next pill is visibly `disabled={atEnd}` and a key that silently closed the
    sheet would contradict the affordance beside it; and **Recently Read is NOT
    covered** — its history branch returns before the close check, so the end of the
    history list is still a dead forward swipe. That is a known gap, not a claim.

    *Correction, same date:* this AC previously read "Suppressed in Recently Read
    like the rest of the pager" and "a swipe from Recently Read is a no-op". Both
    have been false since reader-v4 item 4 made Recently Read pageable, and
    `gate-sheet-swipe.mjs` has asserted the opposite since. Fixed above.
17. Once the article is extracted, the sheet's top region (near date/source) shows a
    read-time estimate computed from the extracted plaintext word count (tokens matched
    by `/\S+/g` on the text-only content, markup stripped) at 225 wpm, rounded to the
    nearest minute with a 1-minute floor ("~4 min read"). It appears only post-
    extraction (there is no word count during the AC 19 loading state) and renders
    inside the reserved content box so its appearance causes no layout jump. Check:
    `gate-sheet-readtime.mjs` opens a fixture article of known word count and asserts
    the exact rendered estimate.
18. No read-time appears on GridCard or list rows (no article-length data exists at
    list time; a list-side number would be plausible-but-wrong). Check: same gate
    asserts its absence in both densities and grid.
19. Between opening the sheet and the article HTML rendering, the sheet shows the
    designed loading state (Nick's existing design — located per Dependencies below),
    replacing the current interim entirely. The loading container reserves the final
    content box so the loading→loaded swap (and the post-extraction read-time from
    AC 17) does not shift already-painted layout. Check: `gate-sheet-loading.mjs`
    throttles/delays the article response and asserts (a) the loading state is present
    during the delay, (b) it swaps to the article on resolve, and (c) no cumulative
    layout shift above 0.1 across the swap. Visual conformance to the design is checked
    at the rendered checkpoint and walkthrough, not by the gate.
20. Typecheck, unit tests, and the full gate suite pass — the whole-spec regression.
    *(infrastructure)*
21. Attended ship walkthrough: Nick works all three phases' behaviors end to end on
    the running app (including on his phone for AC 16) and signs off. Blocking; closes
    the spec.

## Client / external dependencies

- **ArticleSheet loading-state design (blocks AC 19 build start).** Nick has it; its
  location is TBD — check the Riverbed Claude Design project (revised `ArticleSheet`
  component / `uploads/`) first, then the vault inbox. Owner: Nick (with a locate pass
  at the start of Phase 3). If it can't be found, AC 19 is BLOCKED until Nick either
  produces the asset or explicitly authorizes a one-off design pass for this single
  state as a budgeted exception to the lightweight-design constraint (the constraint
  bars a full Claude Design system pass, not a single approved screen). AC 19 does not
  proceed on an improvised interim under either path.
- **Attended walkthroughs (AC 8, 14, 21).** Nick, at each phase close. If a
  walkthrough finds problems, the phase reopens — a late walkthrough delays the phase,
  never gets skipped.
- No other external dependencies: all six items build on existing endpoints and
  surfaces; no new services, no client/third-party input.

## Constraints

- **Branch:** `project/riverbed-reader-v3` off `project/riverbed-reader-v2` (decided
  2026-07-22) — the stack deepens to v1.5 ← ui-overhaul ← reader-v2 ← reader-v3 and
  still ships to main as the ONE rollup PR at the end; per-phase review-code passes on
  commits are the real review. Do not open a PR mid-project.
- **Design checkpoint — lightweight (decided 2026-07-22):** no new Claude Design pass.
  Locate and implement to the existing loading-state design; every UI step presents
  rendered screenshots at natural checkpoints before Nick sees it live (per the
  reader-v2 lesson: gates green ≠ usable).
- **Continuous mode — AUTHORIZED for v3 only (Nick, 2026-07-22).** Overrides the
  default attended-per-phase stance for this spec because the scope is small and the
  designs already exist in Claude Design. The pipeline runs autonomously through all
  three phases (per phase: review-plan → implement-plan → commit → review-code) without
  stopping for a live walkthrough. The attended-walkthrough gates (AC 8, 14, 21) are
  satisfied for this run by a **rendered-screenshot checkpoint + the phase's automated
  gates**, with Nick's review at the END of the whole run rather than per phase. TWO
  hard stops remain: (1) **any BLOCKING review finding** (review-plan or review-code)
  pauses the loop for Nick's call, even a mechanical one; (2) a genuine external
  dependency (e.g. the AC 19 loading-state design if it can't be located — but Nick has
  confirmed it exists in Claude Design). This authorization is v3-scoped; it does not
  change the default for any other Riverbed spec.
- Stack as in repo CLAUDE.md: Payload v4 internal build on TanStack Start; restart
  `pnpm dev` after any `payload.config.ts`/collection change (not hot-reloaded); Mongo
  via `docker compose -f docker-compose.dev.yml up -d` (:27019); gates are standalone
  `node scripts/gate-*.mjs` honoring `BASE_URL`; `pnpm install --ignore-workspace`.
- Scope-in-URL (AC 1–3) must not regress v2's FOUC/no-reflow work (AC 24 there): the
  SSR seed is the mechanism precisely because a client-side restore would flash All.
- The grid renders all visible items un-virtualized (≤500 by design); the Recently
  Read cap (AC 5) keeps that surface within the same bound.
- Reader shortcuts live in `reader.tsx` (~1469–1514) and `navigateSheet` wiring
  (~3004/3014, 3131/3146) — AC 15/16 extend these, never fork a second shortcut map.
- Payload v4 feedback discipline continues: any new friction found goes into
  `docs/payload-v4-feedback.md` immediately.
- Asana: project `Personal`; the six backlog tasks above are the requirements source.

## Open questions

- **Loading-state design location** — owner: Nick (see Dependencies). Find before
  Phase 3 planning is reviewed.
- **Placement calls deferred to rendered checkpoints** (create-folder affordance
  position, AC 10; keyboard-hint form footer-vs-`?`, AC 15) — owner: Nick at each
  checkpoint. The ACs bind behavior; placement is a checkpoint decision by design.
- **Asana dedup at create-plan** — create-plan will mirror this spec as one parent +
  three phase subtasks; the six existing backlog tasks (gids above) then double-track
  the same work. Owner: the create-plan session — link the six into the parent (or
  close them as folded-in) so My Tasks doesn't carry both. Flag to Nick either way.

## Review log

- 2026-07-22 — changes requested — 2 blocking / 11 advisory. Both blockers resolved
  from verified source (not judgment calls): AC 3 now states the SSR-seed mechanism
  (`getReaderBootstrapFn` loader already exists; `computeUnreadSummary` already takes a
  scope) so it is a bounded extension, not a re-architecture; AC 10 pins duplicate-name
  behavior to `findOrCreateFolder`'s actual silent-resolve. Folded advisories: AC 3
  check rewritten to label + control-item against SSR HTML; AC 4 bad-id scoping; AC 5
  id tiebreak + distinct timestamps; AC 6 pinned to node-absence; AC 16 threshold left
  to implementer (documented); AC 17 tokenization (`/\S+/g`) + post-extraction
  sequencing; AC 19 CLS < 0.1 measure + reserved box; AC 9 user-scoping assertion;
  AC 19 design fallback reconciled with the lightweight constraint; sheet-open-in-URL
  marked out of scope. Re-review below.
- 2026-07-22 — approved — 0 blocking / 2 advisory. Re-review confirmed both prior
  blockers resolved and found no new blocker. The two advisories (AC 3 control item
  must provably appear under All scope so the negative assertion isn't vacuous; AC 10
  gate should exercise a different-case duplicate) were folded into the AC text.