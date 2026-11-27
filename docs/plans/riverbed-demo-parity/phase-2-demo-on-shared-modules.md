---
title: Demo parity — Phase 2, /demo rendered on the shared modules
status: approved
spec: ../../specs/riverbed-demo-parity.md
phase: 2
asana: 1217208920233395
created: 2026-08-08
updated: 2026-08-10
---

# Phase 2 — /demo on the shared modules

Replaces the hand-built body of `demo.tsx` with the real reader running against an in-memory fixture
adapter. The chrome, the theme follow and the mobile frame are Phase 3; this phase is the reading
surface itself.

**Coarser than Phase 1 on purpose.** Its `/eng:review-plan` pass runs immediately before
implementation, not now, and will demand detail informed by what Phase 1 actually shipped. The
extraction changes what these steps can assume.

## AC ledger

| Closes | Open after this phase |
|---|---|
| AC 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, **26(a)**, **28** | AC 18–25, 27 (Phase 3) |

**AC 26(a) MOVED INTO THIS PHASE ON 2026-08-10, by Nick's decision, and the ledger above says so.**
It was written as "first demonstrable here, owned and closed by Phase 3". The second review stall
made the remedy phase 3 was holding — driving `/demo` through the shared optimistic core — the
cheapest way out of a defect class that had failed three rounds, so it landed here instead.
`gate-module-boundary.mjs` now passes WITHOUT `--ac27-only`, and `measure-module-graph.mjs` reports
`demo.tsx reaches 22/22`. **Phase 3's own ledger must drop AC 26(a) to match**, and the spec's AC 26
entry now describes work already done. See "The second stall, and the port that ended it".

**AC 18's theme-control clause is the same shape, and it is a DEPENDENCY rather than a courtesy.**
AC 18 (Phase 3) is where the spec says the reader toolbar's own theme control is suppressed on
`/demo`. But `themeControl` defaults to `true`, so leaving it until Phase 3 would let the control
render on `/demo` and write `payload-theme`, which fails AC 16 in THIS phase. Step 2 therefore sets
`themeControl: false` now. AC 18 stays owned by Phase 3; record the partial demonstration here.

## Steps

Each ends in one verifiable output.

1. **EXTEND the fixture adapter.** `src/app/_frontend/readerFixtureAdapter.ts` **already exists**:
   Phase 1 Step 6 creates it with the theme read and subscription. This phase adds the reads, the item
   actions, the outbox actions and the preference read, plus the fixture data. **NOT folder-rename**,
   which this step used to name: `ReaderAdapter` has no such member, renaming is a HOST-route mutation
   `reader.tsx` performs directly, and `/demo` turns the whole tree-mutation surface off through
   `capabilities.folderEditing` instead *(corrected 2026-08-10 during implementation; see the
   Execution log)*. It stays outside `reader/` and is
   never a manifest module — manifesting it would make AC 27 require `/reader` to import the demo's
   fixture adapter. Held in a **lazy `useState` initializer, not `useMemo`**: it holds the demo's data state,
   and `useMemo` is a hint React may discard, which would reset a visitor's session. Feed favicons are
   `data:` URIs built in the fixture, never remote URLs. Data still comes from `src/fixtures/demoData.ts`.
   *Gate:* unit tests covering every seam operation, plus the theme subscription Phase 1 built.
2. **`/demo` renders the shell.** Route-level plumbing (virtualizer, swipe refs, IntersectionObserver,
   keyboard) stays in the route, as it does on `/reader`. Absent surfaces come from **capabilities and
   absent nav items**, never from feeding a shared module a false data value: the folder-detail surface
   is off via a `folderDetail` capability, and Add feed, Manage feeds, Settings, Account, Log out and
   Reload app are absent because the fixture adapter supplies no nav item for them.

   **This step OWNS `/demo`'s capability object, and it must be written out member by member.** Every
   boolean in `READER_CAPABILITY_DEFAULTS` is `true` (`themeControl`, `refresh`, `outboxStallMarker`,
   `folderEditing`, `folderDetail`), so a member left unstated is a member left ON. Two of them are
   load-bearing for ACs this phase closes rather than cosmetic:

   - **`themeControl: false`.** Without it the toolbar's theme control renders on `/demo`'s unread
     view and writes the `payload-theme` `localStorage` key on click, which fails AC 16 in Step 6.
     **The spec names this suppression under AC 18, which Phase 3 owns**, so Phase 2 sets the flag to
     keep AC 16 true and records the partial demonstration here. AC 18 is verified and closed in
     Phase 3, exactly as AC 26's `demo.tsx` half already is.
   - **`outboxStallMarker: false`**, per AC 14, since a demo capture is never drained. Step 4's gate
     advances the clock past `OUTBOX_STALLED_AFTER_MS` and asserts `outbox-stalled` still does NOT
     render, so this flag is what that assertion measures.

   *Gate:* `/demo` renders; `pnpm gate:reader` still green.
3. **Reading model (AC 7–13, 17).** Global River/Triage, six density and layout states, the product's
   read model with no Dismiss control, keyboard, swipe, the real sidebar, the article sheet.
   *Gate:* one gate per AC, each mutation-tested. AC 8's `104` check is scoped to manifest modules plus
   `demo.tsx`; it is unsatisfiable repo-wide. **Its exclusion list has a THIRD entry the spec does not
   name**, because that entry shipped with Phase 1 after the spec's scoping was written:
   `reader/ReaderSidebar.tsx` carries the substring `104` inside a comment about reserved digit widths
   ("10, 104, 436…"), unrelated to `ROW_HEIGHTS`. Write the exclusion list complete on first pass
   (`MarketingLayout.tsx`'s SVG path, `shared.test.ts`'s array, this comment) rather than discovering
   it as a failing run.
4. **Save, outbox and the two coupled gate rewrites (AC 14, 15).** The outbox starts empty and the
   visitor's own save populates it at status `pending`. **This phase owns the `gate-analytics.mjs` and
   `gate-capture-consumers.mjs` rewrites**, because both are AC 2 suite members and this phase is what
   breaks them; leaving them to Phase 3 would land this phase on a red suite.
   *Gate:* the stall-marker assertion uses `page.clock.setFixedTime` at `savedAt + threshold + ε`, then
   forces a re-render by leaving the Outbox view and returning. A bare `fastForward` fires roughly
   21,600 outbox-poll callbacks; a fixed clock alone fires no re-render and asserts nothing.
5. **The deliberate note in `reader.tsx` is re-pointed (AC 3).** It closes "see the matching note in
   demo.tsx", and this phase replaces that file's body. **This is not gated by any Verify clause
   anywhere**, which is exactly how a dangling reference survives, so it is a named step here rather
   than an assumption. *Gate:* `grep -n "demo.tsx" src/app/_frontend/reader.tsx` returns a note whose
   target exists in the rewritten `demo.tsx`.
6. **Statelessness (AC 16).** Zero POST/PATCH/DELETE to the app origin across a full scripted pass,
   and a reload restores the initial fixture. `/demo` writes no `localStorage` key and no cookie of its
   own, including the `sidebar_state` cookie written by `setOpen` in `src/components/ui/sidebar.tsx`.

   **The cookie is fixed by DELETING the write from the controlled path, not by a capability**
   (decided 2026-08-10, see Clarifications). Move the `document.cookie` assignment inside `setOpen`'s
   `else` branch, so it persists the UNCONTROLLED default only. `ReaderShell` is the sole
   `SidebarProvider` call site and always passes `open` and `onOpenChange`, so after this change
   NEITHER route writes it. That is safe because nothing in `src/` or `scripts/` ever reads
   `sidebar_state`, and `/reader` persists its own sidebar state in `riverbed-sidebar-collapsed`
   instead. Do not add a `ReaderCapabilities` member for this.

   **The four keys a naive port of the route plumbing WILL persist.** Step 2 keeps route-level
   plumbing in the route, and `reader.tsx`'s copy of that plumbing writes `localStorage` in four
   places, three of them wired straight into required props of manifest modules `/demo` must satisfy.
   Each one is a plain non-persisting `useState` on `/demo`:

   | Write in `reader.tsx` | Key | Reaches `/demo` through |
   |---|---|---|
   | `onSidebarOpenChange` | `riverbed-sidebar-collapsed` | `ReaderShell`'s required `onSidebarOpenChange` |
   | `dismissSheetHint` | `riverbed:sheetHintDismissed` | `ReaderArticleSheet`'s required `dismissSheetHint` |
   | the folder-collapse setter | `riverbed:collapsedFolders` | `ReaderSidebar`'s required `collapsedFolders` |
   | the view-persist effect | `riverbed:view` | route state, no module prop |

   **A FIFTH key, `payload-theme`, is not on that list, and the reason is a DEPENDENCY rather than an
   absence.** It is not gated by a nav item and it is not reached from Settings. `reader.tsx`'s
   `setTheme` is passed once, into `ReaderToolbar`'s `setTheme` prop, and `ReaderToolbar` renders that
   control behind `resolveCapabilities(capabilities).themeControl`. **Every boolean member of
   `READER_CAPABILITY_DEFAULTS` is `true`**, `themeControl` included, so the control renders on the
   unread view of any route that does not turn it off, and one click writes the key. `/demo` therefore
   depends on Step 2 passing `themeControl: false`; see Step 2, which now owns that requirement.
   `readerFixtureAdapter.ts` READS `payload-theme` and never writes it, so the adapter is not the
   hazard.

   **Mutation for the storage assertion: flip `themeControl` back to `true`, click the theme control,
   and require assertion (b) to fail.** That is the mutation that proves the storage half is real,
   because it is the one write a network filter provably cannot see.

   *Gate:* two assertions, both mutation-tested. (a) Network: POST/PATCH/DELETE count is zero with
   traffic filtered to the app origin, since an unscoped filter reads the three analytics beacons as
   app writes. (b) Storage: snapshot `document.cookie` and every `localStorage` key before the
   scripted pass and assert both are identical after it. The network filter cannot see a storage
   write, so (a) alone leaves half of AC 16 unproven.
7. **Optimistic behaviour on `/demo` (AC 28).** The property: **the gate must FAIL if the optimistic
   path is removed.** The fixture adapter resolves synchronously, so the deferral affordance is what
   makes the assertion non-vacuous, and it must cover **mark and save both**. Whatever exposes the
   in-flight state must be **push-based** — nothing on the mark success path writes React state, so a
   pull-based read never re-renders back to zero. `/reader` keeps its current DOM: the affordance is
   off by default and expressed through the capability object.
   *Gate:* demonstrate the gate failing against a deliberately non-optimistic build of the same route,
   once, and record it. Plus AC 16 re-run with the affordance active.

## Clarifications

### Session 2026-08-10

**The `sidebar_state` cookie: delete the write, do not add a capability.** The plan's original wording
("suppressing in the CONTROLLED path") read two ways, and the naive reading would have regressed
`/reader`. Three facts settle it, all verified against the current tree:

1. `setOpen` in `src/components/ui/sidebar.tsx` writes `document.cookie` unconditionally, outside the
   `if (setOpenProp)` branch, so the controlled path writes it too.
2. `SidebarProvider` has exactly ONE call site, `reader/ReaderShell.tsx`, and it always passes `open`
   and `onOpenChange`. Both routes therefore reach the same controlled path.
3. `sidebar_state` is written in that one place and **read nowhere** in `src/` or `scripts/`. There is
   no SSR read and no gate. `/reader` keeps its sidebar state in the `riverbed-sidebar-collapsed`
   `localStorage` key, which is separate and unaffected.

So the cookie is write-only dead state on both routes. **Decision: move the assignment into
`setOpen`'s `else` branch**, preserving upstream shadcn behaviour for an uncontrolled provider and
removing the write for both routes. The rejected alternative was a `ReaderCapabilities` member
threaded into `SidebarProvider`: more machinery, plus a row in the `Required<>` defaults table, for a
cookie nothing consumes. Applied in Step 6, and its gate asserts `/reader` writes no `sidebar_state`
cookie either, since no gate covers the cookie today.

**`themeControl` is a Phase 2 dependency on a Phase 3 AC, found by review pass 2.** Pass 1 flagged
that Step 6 named no storage assertion. The fix enumerated the four `localStorage` keys the route
plumbing writes and excluded `payload-theme` on the reasoning that its write sits behind a Settings
nav item `/demo` does not have. **That reasoning was wrong**, and pass 2 caught it: `setTheme` is
passed once into `ReaderToolbar`'s `setTheme` prop, on the unread view, gated only by
`capabilities.themeControl`, whose default is `true`. The conclusion survived but the reason did not,
which is the failure mode a second pass exists to catch. Recorded because the same trap applies to
every other capability: **a member left unstated is a member left ON**, and four of the five gate
surfaces `/demo` is supposed to lack. Step 2 now owns the whole object, and Step 6's mutation flips
`themeControl` back on to prove the storage assertion is not vacuous.

**Step 2 duplicates the plumbing rather than extracting it, decided with the cost measured.** Sizing
step 2 before writing it produced a number the plan did not have: `ReaderShell` is a layout frame
only, and the six shared surfaces the host fills need **137 props between them** (`ReaderSidebar` 52,
`ReaderItemList` 35, `ReaderArticleSheet` 28, `ReaderToolbar` 12, `ReaderActionBar` 8,
`ReaderScopeStrip` 2), every one backed by route-level state. So `/demo` reproduces roughly 1,500
lines of `reader.tsx`'s plumbing instead of sharing it, and the two routes' state logic can drift.

The alternative put to Nick was extracting a `useReadingSurface` hook under `reader/` that both routes
call. **Rejected 2026-08-10.** It reverses Phase 1's deliberate decision to keep state and hooks in
the route, and it would put a ~1,500-line `reader.tsx` refactor behind AC 2's "no visible `/reader`
change" bar in a phase that has not shipped a rendering `/demo` yet. The drift cost is real and is
accepted; it is a candidate for a later epic, not for this phase.

## Traceability

| Spec AC | Proven by |
|---|---|
| AC 7, 8 | Step 3 — mode toggle changes list behaviour; six states cycled |
| AC 9 | Step 3 — dismiss testid absent, **paired with the same testid asserted present on `/reader`** |
| AC 10, 11 | Step 3 — key events and touch emulation at phone width |
| AC 12 | Step 3 — each nav row's scope change and `aria-pressed`; absent rows by testid with positive controls; Recently read empty on arrival, two items after two auto-reads |
| AC 13 | Step 3 — sheet elements, Esc, and `/reader`'s sheet unchanged via the suite |
| AC 14 | Step 4 — outbox row, `pending` status, golden markdown, clock-advanced stall marker |
| AC 15 | Step 4 — rewritten `gate-analytics.mjs` asserts call sites and payloads; `save_created` never emitted |
| AC 16 | Step 6 — app-origin traffic and reload |
| AC 17 | Step 3 — order assertion in `gate-demo-fixture.mjs` by `id` |
| AC 28 | Step 7 — the deliberately non-optimistic build must fail the gate |

## Risks

| Risk | Fallback |
|---|---|
| Step 2 reproduces the route's whole plumbing and eats the phase | Phase 1's retrospective says split at module boundaries. Steps 3 to 7 are independently committable |
| The AC 28 affordance leaks into product behaviour | It changes **when** a resolve happens, never what it does, and AC 16 re-runs with it active to prove it |
| `gate-demo.mjs` goes red when step 2 deletes the hand-built `/demo` | Expected and correct. Its rewrite is AC 23 in Phase 3. It is not a suite member and nothing in the build runs it. Do NOT patch it here — that pulls AC 23 forward |

## Verification

- [x] `pnpm typecheck` and `pnpm test` pass locally (1066 tests, 67 files). **`pnpm build` is covered
      by CI rather than repeated here**: `.github/workflows/ci.yml` runs `typecheck`, `test` and
      `build` on every pushed commit, and every phase-2 commit was pushed as it landed. Verified in
      the workflow rather than assumed.
- [x] `pnpm gate:reader` green over every member the runner selects. **The count is DERIVED, never
      pinned** (AC 2 states the rule, not a number). **71 of 71**, first result, no runner retry.
      Anything in this project still saying 70 is pre-phase-2, and 65 is pre-merge.
- [x] Every new `/demo` gate mutation-tested against a broken product — 7 on the reading gate, 5 on
      the shell gate, 2 on the outbox gate, 2 on the swipe threshold, 2 on the stateless gate, 1 on
      the note pair, 1 on the fixture order. Every one killed.
- [x] AC 28's gate demonstrated failing against a non-optimistic build, both halves
- [x] `node scripts/gate-module-boundary.mjs` — `demo.tsx` reaches 21 of 22, missing
      `optimisticMutation.ts`. Recorded above; AC 26 closes it in Phase 3.
- [ ] **`/demo` walked by hand at desktop width — NICK'S, and the one item this phase cannot close
      itself.** http://localhost:3600/demo

## Execution log

### Step 1 — extend the fixture adapter — 2026-08-10 — DONE

`createFixtureAdapter()` in `readerFixtureAdapter.ts` now implements every member of `ReaderAdapter`
the fixture can honour, over the `demoData.ts` arrays, with `DEMO_CAPABILITIES` beside it.

**Two plan corrections, both recorded rather than silently applied.**

1. **Step 1's "folder-rename operation" does not exist on the seam and is not implemented.**
   `ReaderAdapter` has no folder-rename member: renaming is a HOST-route mutation, `reader.tsx` calls
   `sendFolderRename` directly, and the seam's own "what is deliberately NOT behind the seam" note
   says so. `/demo` turns the whole tree-mutation surface off through `capabilities.folderEditing`,
   which is precisely what that flag's docblock says a route with no server should do. The mention
   appears to be carried over from the superseded branch.
2. **`DEMO_CAPABILITIES` lives in `readerFixtureAdapter.ts`, not in `demo.tsx`**, because
   `ReaderAdapter.capabilities` is a member of the adapter. Step 2 still OWNS the decision list; this
   is only where the object is written. `layout` is deliberately absent from it and supplied by the
   ROUTE, since `portalContainer` is an element that does not exist until after mount and
   `sizing`/`containment` describe the frame Phase 3 builds.

Two members are deliberately ABSENT rather than stubbed, and the unit gate asserts the absence:
`kickRefresh` (no server to poll; `capabilities.refresh` is false) and `markDotsSeen` (no dot rule,
so no baseline to record). A stub that resolves reads as working, which is worse than a missing
member the type system already makes optional.

**Gate — unit tests over every seam operation, plus phase 1's theme subscription:**

```
pnpm vitest run src/app/_frontend/readerFixtureAdapter.test.ts
 Test Files  1 passed (1)
      Tests  37 passed (37)
```

**Mutation control — 14 mutants, 14 killed.** Every mutant breaks the PRODUCT and requires the test
file to fail; a survivor would mean the assertion covering it proves nothing. The harness copies the
source aside and restores from the copy, never with `git checkout`, which would take the rest of the
uncommitted work with it.

```
ok  themeControl left ON (the AC 16 dependency)
ok  save is not terminal (item stays in the unread list)
ok  removeSave strands the item (never returns it to the pool)
ok  a SCOPED read also returns folders and totalUnread
ok  favicons become remote URLs
ok  listOutbox hands back its own rows instead of copies
ok  recently read includes saved items
ok  recently read is oldest-first
ok  an unknown folder scope silently widens to every item
ok  markAllInScope reports already-read items as freshly marked
ok  undoMarkAll counts ids it never restored
ok  kickRefresh becomes a stub that resolves and lies
ok  mark treats undo as a no-op instead of returning the item
ok  the adapter pools its state at module level (survives a reload)

14/14 mutants killed
```

**Repo-wide checks:**

```
pnpm typecheck   → clean
pnpm test        → Test Files 67 passed (67), Tests 1066 passed (1066)
```

`demoData.ts` is untouched, which AC 17 requires, and one unit test asserts the adapter never mutates
those arrays.

### Step 2a — wire the capabilities the shared modules were ignoring — 2026-08-10 — DONE

**Discovered while sizing step 2, and the plan does not enumerate it: only THREE of the capabilities
were actually wired.** `refresh` reached `ReaderActionBar`, `themeControl` reached `ReaderToolbar`,
and `landmark` reached `ReaderShell`. `folderEditing` and `outboxStallMarker` were declared, defaulted
and compiler-checked for completeness, but **no module read them**, so `/demo` setting either to
`false` would have changed nothing at all.

That is precisely the failure `folderEditing`'s own docblock records from the superseded branch: the
flag existed, and the feed kebab and drag-to-move stayed live on a route that had turned it off. The
completeness table cannot catch it, because a member with a default is complete whether or not anyone
reads it.

- **`outboxStallMarker` → `ReaderOutboxView`.** New `capabilities` prop, one `resolveCapabilities`
  read, gating the `outbox-stalled` marker.
- **`folderEditing` → `ReaderSidebar`.** New `capabilities` prop, ONE `canEditTree` read, gating every
  affordance the flag's definition names: New folder, the folder kebab (rename, delete), the feed
  kebab (rename, move, unsubscribe, refresh feed), and `draggable` on feed rows. `hasFolderMenu` takes
  it too, since it drives the hover classes that reserve space for the kebab.
- **`folderDetail` needs no shared-module wiring.** The folder-detail surface is inline in
  `reader.tsx`, not in a manifest module, so `/demo` honours that flag by not rendering the block.

The tree-mutation props stay REQUIRED on `ReaderSidebar` rather than becoming optional. Optional props
would let a route omit the whole block and still compile with the flag left ON, which reintroduces the
same failure through the prop list instead of through a narrow definition.

**Gate — `/reader` unchanged, proven in BOTH directions.** `/reader` passes `{}` and takes the `true`
defaults, so the positive controls are the existing gates passing untouched:

```
node scripts/gate-folder-kebab.mjs    exit=0   all assertions passed
node scripts/gate-sidebar.mjs         exit=0   all assertions passed
node scripts/gate-outbox-view.mjs     exit=0   all assertions passed
node scripts/gate-manage-feeds.mjs    exit=0   all assertions passed
```

**Negative controls — flip the DEFAULT in `READER_CAPABILITY_DEFAULTS` and the same gates must fail.**
Without these, four passing gates prove only that nothing crashed:

```
outboxStallMarker: true -> false
  gate-outbox-view       exit=1  FAIL: a save pending past the threshold says it is still waiting to sync

folderEditing: true -> false
  gate-folder-kebab      exit=1  TimeoutError waiting for [data-testid="folder-row-menu-trigger"]
  gate-manage-feeds      exit=1  TimeoutError waiting for [data-testid="feed-row-menu-trigger"]
```

The folder kebab and the feed kebab are covered by DIFFERENT gates, so both were mutated rather than
one standing in for the other. `adapter.ts` was copied aside and restored from the copy, never with
`git checkout`. `pnpm typecheck` clean throughout.

### Step 2b — `/demo` renders the shared modules — 2026-08-10 — DONE

`demo.tsx`'s 408-line hand-built body is gone. The route now owns the plumbing and drives the Phase 1
modules through the fixture adapter: `ReaderShell`, `ReaderSidebar`, `ReaderToolbar`,
`ReaderScopeStrip`, `ReaderActionBar`, `ReaderItemList`, `ReaderHistoryView`, `ReaderOutboxView` and
`ReaderArticleSheet`.

`layout` is added to the capability object BY THE ROUTE rather than by the adapter, because
`portalContainer` resolves an element that does not exist until after mount. `sizing` and
`containment` stay for Phase 3; `ReaderShell` honours only `landmark` today and says so itself.

**A defect the gate found, in Phase 1's own landmark implementation.** `SidebarInset`
(`src/components/ui/sidebar.tsx`) hard-coded `<main>` and WRAPS the element `ReaderShell` renders for
`capabilities.layout.landmark`. That produced two wrong DOM shapes at once, and `/demo` is simply the
first route to ask for anything but the default:

- `/reader` asks for `main`, so the page carried **two nested `<main>` elements**. This is
  pre-existing and was not introduced here.
- `/demo` asks for a named `region` precisely so no second `main` sits beside `MarketingLayout`'s, and
  got a `<main>` anyway. **The capability was a no-op through its own wrapper.**

Fixed by giving `SidebarInset` an `as` prop that still defaults to `"main"`, so every other consumer
is untouched, and having `ReaderShell` pass `"div"`. Only a tag name changes: same element, same
classes, same children, so there is no layout delta to regress.

**Gate — `node scripts/gate-demo-shell.mjs`, 25 assertions, all passing.** Every absence assertion is
paired with a positive control, per the spec's AC 9 and AC 12 rule:

```
ok: ReaderSidebar / ReaderToolbar / ReaderScopeStrip / ReaderItemList render
ok: every fixture item renders as a reader row (6 rows)
ok: absent nav rows: add-feed-button, manage-feeds-link, nav-settings, nav-account, reload-app, logout
ok: positive control: Recently read IS present / Outbox IS present
ok: themeControl off: no toolbar theme control
ok: folderEditing off: no New folder / no feed kebab / no folder kebab / no draggable feed rows
ok: AC 9: no Dismiss control anywhere
ok: positive control: the product read toggle IS present
ok: the hand-built demo's inline capture is gone
ok: feed favicons are data: URIs, never remote (2 favicons)
ok: landmark: the surface is a region, not a second main (0 <main>)
ok: landmark: the region carries its accessible name
gate-demo-shell: all assertions passed
```

**The console assertion is SCOPED to the app origin, and had to be.** Unscoped it failed on this page
for a reason that is not a defect: `op()` fires the analytics beacons AC 15 requires, and with no
analytics key those 401 and log "Failed to load resource". A throwaway request probe confirmed `/demo`
issues **no non-GET and no failing app-origin request at all**. This is the same trap the spec already
records against AC 16's traffic filter. Uncaught exceptions stay unscoped, since a third party cannot
throw into this page's own handler.

**Mutation control — 5 mutants, 5 killed:**

```
ok  themeControl left ON                      KILLED: no toolbar theme control
ok  folderEditing left ON                     KILLED: no New folder | no feed kebab | no folder kebab
ok  SidebarInset back to a hard-coded <main>  KILLED: the surface is a region, not a second main
ok  the route stops passing its landmark      KILLED: region assertion + accessible-name assertion
ok  the adapter supplies host nav items       KILLED: absent nav row: nav-settings
```

**`/reader` unchanged, and `SidebarInset` is shared, so this is proven rather than assumed:**

```
node scripts/gate-a11y.mjs      exit=0   all surfaces pass, both themes
node scripts/gate-sidebar.mjs   exit=0   all assertions passed
pnpm typecheck                  clean
pnpm test                       1066 passed / 67 files
```

### Step 3 — the reading model (AC 7 to 13, AC 17) — 2026-08-10 — DONE

**Two gate files, not seven, and the deviation is deliberate.** The plan says "one gate per AC". AC 7,
8, 9, 10, 12 and 13 all drive the same page at the same width, so they share one browser in
`gate-demo-reading.mjs` with per-AC labels; seven scripts would be seven launches and seven
navigations for no extra coverage. AC 11 needs `isMobile`/`hasTouch`, which are CONTEXT options a page
cannot be switched into afterwards, so it is its own file. AC 17 is a source assertion and folds into
`gate-demo-fixture.mjs` exactly as the plan says.

```
node scripts/gate-demo-reading.mjs   exit=0   47 assertions
node scripts/gate-demo-swipe.mjs     exit=0    6 assertions
node scripts/gate-demo-fixture.mjs   exit=0   AC 17's four order assertions added
```

**THE DEFECT THIS STEP EXISTED TO FIND: the manual and the auto read are different behaviours, and
the first implementation collapsed them.** `reader.tsx`'s `mark` takes a third argument,
`source: 'manual' | 'auto'`, defaulting to `'manual'`. A MANUAL read (the row toggle, or keyboard `m`)
removes the item from the unread view immediately; an AUTO read (River scroll-past) leaves it in
place, DIMMED, because a river must not reflow under the reader mid-scroll. Both stamp `readAt`, so
both reach Recently read at once. `/demo` now mirrors that exactly, and the two gate assertions are
written so each would pass on a build that got the other wrong.

**A second defect, found by a SURVIVING mutant rather than by a failing gate.** Changing the fixture's
`getPrefs().mode` to Triage moved nothing on the page: the route hard-coded its initial mode, layout
and density, so `getPrefs()` was implemented, typed, unit-tested and **called by nobody**. The route
now reads it on mount. `theme` is deliberately still not taken from there, because the site nav can
change it at any moment and a one-shot read goes stale after the first toggle.

**Three gate defects the first run exposed, all recorded because each would have made an assertion
lie:**

1. **The list did not scroll, so AC 7 was vacuous in BOTH directions.** Six fixture rows at 104px are
   624px, which does not overflow a 900px viewport, so `scrollTo` was a no-op: River never auto-marked
   because nothing moved, and Triage "correctly" did not either. The gate now shrinks the viewport and
   asserts the overflow as a precondition before it asserts anything about mode.
2. **Auto-mark needs the observer's FIRST callback to have run.** A row is auto-marked only if it WAS
   intersecting and then exits upward. Scrolling straight after `waitForSelector` skips that, so
   `wasVisible` is never set and a working River reads as broken. The gate settles, scrolls to 0, then
   scrolls past, exactly as `gate-mode.mjs` does on `/reader`.
3. **The `104` comment exclusion was checked with a per-line `^\s*(//|\*)` test, which called a comment
   code.** The occurrence sits on a CONTINUATION line inside a JSX `{/* … */}` block, which starts with
   neither marker. The gate now strips comments and requires the number to be gone, so the exclusion
   cannot hide a real second declaration.

Row actions are hover-revealed, so every click on one hovers first; a bare click is intercepted by the
summary paragraph beneath it. `/reader`'s own gates do the same.

**Mutation control — 7 mutants on the reading gate, 7 killed:**

```
ok  mark ignores `source` and ALWAYS removes      KILLED: AC 7 auto-read row stays / River auto-marks
ok  mark ignores `source` and NEVER removes       KILLED: AC 9 manual removes / AC 10 m removes
ok  the observer stops checking the global mode   KILLED: AC 7 Triage does NOT auto-mark
ok  the demo starts in Triage instead of River    KILLED: AC 7 the demo starts in River
ok  the condensed row height drifts               KILLED: AC 8 list/condensed rows are 48px
ok  Recently read stops listing what was read     KILLED: AC 9 positive control
ok  a manifest module re-declares 104 in CODE     KILLED: AC 8 no module re-declares 104
```

**Mutation control — the swipe threshold, both directions:**

```
SWIPE_THRESHOLD_PX 60 -> 200   KILLED: a swipe past the threshold marks the row read and removes it
SWIPE_THRESHOLD_PX 60 -> 5     KILLED: a swipe SHORT of the threshold performs no action
```

**Mutation control — AC 17.** Swapping `DEMO_FEEDS[0]` and `[1]` fails both feed assertions. That is
the whole point of the AC: the arrays are not tuples, so a reorder is type-identical and `pnpm
typecheck` says nothing while the Remotion video silently changes content.

`/reader` is untouched by this step: the only product file it changed is `demo.tsx`. `pnpm typecheck`
clean, `pnpm test` 1066 passed, and `gate-demo-shell.mjs` re-run green as a regression check.

### Step 5 — the deliberate note is re-pointed (AC 3) — 2026-08-10 — DONE

`reader.tsx`'s `runSave` said "see the matching note in demo.tsx". This phase rewrote that file
around the note, so the reference resolved to a file that no longer contained what it described,
which is exactly the rot the plan predicted and the reason this was a named step rather than an
assumption.

Both halves now cite **file AND symbol** (`demo.tsx`'s `runSave` and `reader.tsx`'s `runSave`), so
the pair is two-way. A one-directional note reads as a local quirk rather than as the boundary it is,
and a bare file reference still resolves after the thing it described is gone.

**It is gated now, and it was not before.** Eight assertions in `gate-demo-reading.mjs`: each note
cites the other by symbol, each cited symbol still exists, neither route FIRES the other's analytics
event, and two positive controls that each route fires its own.

**The comment-versus-code trap bit again, and is recorded because it bit twice in one phase.** Each
note NAMES the other's event in order to forbid it ("`demo_save`, NEVER `save_created`"), so the raw
search found the string in both files and read the warning as the violation. The assertions strip
comments first, as the `104` exclusion does.

**Mutation control:** reducing `reader.tsx`'s citation back to a bare `demo.tsx` fails
"reader.tsx's note cites demo.tsx BY SYMBOL". The gate measures the citation's shape, not just its
presence.

### Step 4 — save, the outbox, and the two coupled gate rewrites (AC 14, 15) — 2026-08-10 — DONE

**Both suite-member gates went red exactly where the plan said they would, and both are repaired
here rather than left for Phase 3.** They are AC 2 suite members and this phase is what breaks them,
so deferring either would land Phase 2 on a red suite.

**`gate-capture-consumers.mjs` (AC 14's half).** It asserted `demo.tsx` contains `articleBodyMarkdown`,
satisfied before this phase only through that file's inline capture `<pre>`. Confirmed red first:

```
FAIL: src/app/_frontend/demo.tsx sources its article body from the pre-converted fixture field
```

The capture MOVED rather than disappeared, so the gate follows it: `readerFixtureAdapter.ts` is what
calls `renderBody` now, and the file list splits in two. Three files reach the browser bundle and are
all checked for converter purity; only the two that BUILD a capture must source the pre-converted
field. Re-pointing is the fix rather than deleting the assertion, because the property it protects is
unchanged and only its address moved. Two new assertions stop the old path being reintroduced beside
the new one (`demo.tsx` no longer calls `renderBody`, and no longer renders `demo-capture`), each with
a positive control that the capture path still exists in the adapter.

**`gate-analytics.mjs` (AC 15's half).** Its `/demo` block waited on `[data-testid="demo-capture"]`.
The save is terminal now, so the completion signal is the row's DISAPPEARANCE. `EXPECTED_CALL_SITES`
needed no change: `demo.tsx` still fires `demo_save` and is still the file that owns it. Green:

```
ok: arriving at /demo: exactly one demo_start (got 1)
ok: saving on /demo: exactly one demo_save (got 1)
ok: saving on /demo: zero save_created (got 0)
ok: saving in the reader: zero demo_save (got 0)
gate-analytics: PASS
```

**`gate-demo-outbox.mjs` is new — AC 14, 12 assertions.** The outbox starts empty with no sidebar
badge, the visitor's save is terminal and lands one `pending` row carrying the title and the why-line,
and the badge reports one waiting.

**The stall-marker assertion uses the mechanism the spec names, because both obvious spellings
fail.** The marker is computed at RENDER time from `Date.now() - savedAt`, so `clock.setFixedTime`
alone fires no re-render and the assertion would pass whether or not the capability exists; a bare
`fastForward('24:00:01')` fires every pending timer instead. So: install before navigation, **save
first**, fix the clock at `savedAt + threshold + ε` read from the row rather than assumed, then force
a render by leaving the Outbox view and returning. Two preconditions keep it honest: the save survived
the re-render, and the page's own clock is genuinely past the threshold (it reports `24h elapsed`).

**Mutation control — the two that matter:**

```
outboxStallMarker: false -> true   KILLED: the 24h stall marker stays suppressed past the threshold
save status 'pending' -> 'error'   KILLED: its status is pending
```

The first is the one that matters: without it, twelve passing assertions would prove only that a
marker nobody rendered did not appear.

`pnpm typecheck` clean, `pnpm test` 1066 passed.

### Step 6 — statelessness (AC 16) — 2026-08-10 — DONE

**Gate A's cookie decision is applied.** The `document.cookie` write in `setOpen`
(`src/components/ui/sidebar.tsx`) moved into the `else` branch, so only an UNCONTROLLED provider
persists it. `ReaderShell` is the only `SidebarProvider` call site and is always controlled, so
neither route writes it now, which is safe because nothing in `src/` or `scripts/` ever reads
`sidebar_state`.

**`gate-demo-stateless.mjs` is new — 12 assertions, and BOTH halves the plan review found missing.**
The scripted pass drives every surface that could write: mode, layout, density, the sidebar collapse
and folder collapse, scope changes, the sheet and its keyboard hint, the views, a save and a
mark-all. Then it asserts (a) zero POST/PATCH/DELETE to the app origin, and (b) `document.cookie` and
every `localStorage` key byte-identical before and after. The four keys the mirrored plumbing writes
on `/reader` are also named individually, since those are the ones a naive port persists.

**The plan's named mutation SURVIVED, and the reason is worth keeping.** Flipping `themeControl` back
to `true` did not fail the gate, because `/demo` also passes a no-op `setTheme`. The route is guarded
TWICE, and the capability is not load-bearing on its own here. The honest mutant is therefore the
combined one, which is also the real risk — someone wiring a working theme control into `/demo`:

```
themeControl -> true, ALONE                        SURVIVED (setTheme is a no-op)
setTheme -> a real localStorage writer, ALONE      SURVIVED (the control does not render)
BOTH together                                      KILLED: the pass wrote no localStorage key
                                                           (after {"payload-theme":"dark"})
```

The gate clicks the theme control **only if it exists**, and that conditional is the point rather
than defensiveness: without a click, the combined mutant would survive and assertion (b) would be
proving less than it looks.

**Mutation control — the cookie:**

```
the write moved back outside the `else`   KILLED: the pass wrote no cookie (after "sidebar_state=true")
                                          KILLED: /demo never writes the sidebar_state cookie
```

**`/reader` unchanged**, and `sidebar.tsx` is shared, so this is proven rather than assumed:
`gate-sidebar.mjs` and `gate-pwa-touch.mjs` both pass, the latter being the one that drives the
mobile drawer.

### Step 7 — optimistic behaviour on `/demo` (AC 28) — 2026-08-10 — DONE

**The deferral is the mechanism, and without it the AC is unprovable.** An in-memory adapter resolves
in the same tick as the call, so an optimistic build and a non-optimistic one produce identical DOM at
every observable moment. `FIXTURE_WRITE_SETTLE_MS` (WRITES only) opens the window the gate
samples inside. Most paths paint at call time and only the reconcile sits behind the window; the
exceptions are recorded on the constant's own docblock, which is the one place that list is kept.

**A sixth capability, `optimisticAffordance`, default `false`.** It is the only member defaulting off,
and that is still the defaults table's rule rather than an exception to it: `/reader` renders no
in-flight affordance today and AC 2 forbids this phase changing that DOM. `/demo` turns it on.

**The affordance is PUSH-BASED, held in React state rather than a ref.** Nothing on the mutation
success path writes React state on its own, so a ref read at render time would paint the count going
up and never re-render to paint it coming down. The count would stick at one, and the "returns to
zero" assertion is exactly what distinguishes the two.

**A real defect the gate found: the two applies were not symmetric.** The save removed its row before
the await while the manual mark removed its row AFTER, so the mark lingered for the settle delay. AC
28 requires the optimistic path to cover mark and save both, and the gate caught the asymmetry on its
first run. Both applies now sit ahead of the await, and both failure paths restore what they removed.

```
node scripts/gate-demo-optimistic.mjs   exit=0   9 assertions
```

**THE REQUIRED NEGATIVE CONTROL — the gate demonstrated FAILING against a deliberately non-optimistic
build of the same route.** Both applies moved to after the `await`, nothing else changed:

```
FAIL: AC 28: the mark paints BEFORE the adapter settles (row river-1)
FAIL: AC 28: the save paints BEFORE the adapter settles (row river-2)
gate-demo-optimistic: 2 failure(s)
```

Both halves fail, which is the property AC 28 actually states. The in-flight and settled assertions
still pass on that build, which is the point: they are necessary and nowhere near sufficient, and a
gate built only from them would have proven nothing.

**AC 16 re-run with the affordance ACTIVE**, as the plan requires, since a new render path is exactly
where a stray write would appear: `gate-demo-stateless.mjs` passes unchanged.

**Full `/demo` gate sweep after the change** — every gate this phase wrote, re-run green:

```
gate-demo-shell       exit=0
gate-demo-reading     exit=0
gate-demo-swipe       exit=0
gate-demo-outbox      exit=0
gate-demo-stateless   exit=0
gate-demo-optimistic  exit=0
```

`pnpm typecheck` clean. `pnpm test` 1066 passed — the fixture adapter's capability test caught the new
member and was updated, which is the exhaustive-object check doing its job.

### Phase close — the full suite — 2026-08-10 — GREEN

```
gate:reader — 106 gate scripts scanned, 71 members selected (floor 60)
gate:reader — 71 gates in 45.9 min
gate:reader: PASS
```

**71 of 71 on the FIRST result, with no runner retry fired.** Zero gates exited non-zero.

**Membership grew 70 → 71, and the new member is `gate-demo-reading.mjs`.** It is selected because it
NAMES `reader.tsx` as source, not because it navigates to `/reader`: its AC 3 block reads that file to
check the cross-route note pair. That is the derived rule working, not a change to it. The other five
`/demo` gates are correctly NOT members, since they only navigate to `/demo`. AC 2 states the rule
rather than a number, so the rule is unchanged and only the recorded figure moves. **Anywhere in this
project that still says 70 is pre-phase-2, and anywhere that says 65 is pre-merge.**

Run at the phase close rather than during the work, per Nick's rule of 2026-08-10: targeted gates
while building, the full suite at a merge or a phase close.

### Phase close — the module boundary, and the ONE named gap

```
node scripts/gate-module-boundary.mjs --ac27-only        exit=0  PASS
  ok: AC 4(a): no manifest module reaches fetch, useQuery, axios or a route-identity environment read
  ok: AC 27: reader.tsx reaches all 22 manifest modules
  ok: AC 1: every manifest entry was measured, so no check above skipped one
```

**Without the flag, AC 26(a) fails, and the failure is far more useful than "red by design":**

```
FAIL: AC 26(a): demo.tsx reaches 21 of 22 manifest modules.
      NOT reached: src/app/_frontend/reader/optimisticMutation.ts
```

**`/demo` reaches 21 of the 22 shared modules. The one it misses is the optimistic mutation core**,
because step 7 hand-rolled the apply-then-await pattern in `demo.tsx` instead of driving
`createMutator`, which `reader.tsx` uses. Everything AC 28 asks for is satisfied and gated — the paint
precedes the settle for mark and save both, the affordance is push-based, and the gate fails on a
non-optimistic build — but it is satisfied by a SECOND implementation of a pattern that already has a
shared home. That is the exact drift this project exists to remove, arriving through the one module
nobody wired.

**This is Phase 3's AC 26 to close, and it now has a name rather than a number.** Recorded here
because "21 of 22" is actionable and "AC 26 is red until Phase 3" is not. The likely fix is for
`demo.tsx`'s `mark` and `runSave` to go through `createMutator`, at which point AC 26(a) closes on its
own.

## The phase close — the full suite, GREEN at 72 of 72

```
gate:reader — 72 gates in 46.0 min
gate:reader: PASS
```

**2026-08-11, on `539af5f`, exit 0.** The first full suite since `aab863a`, which is to say the first
since any of the sixteen review rounds. It ran against a dev server restarted minutes earlier with
`ALLOW_LOOPBACK_FETCH=1`, detached from Nick's own shell, with no browser connected to it.

**Membership grew from 71 to 72, and this phase is what grew it.** `gate-demo-shell.mjs` began
loading `/reader` in round 1's fixes, when AC 12's positive control became the SAME testid asserted
present there rather than a different one. The runner's rule is derived rather than written down as a
number, so the rule is unchanged and only the figure moved. `scripts/gate-reader-timings.json` now
carries 72 keys and a `gate-demo-shell.mjs` entry, where round 10's provenance note recorded that it
had never been measured.

**Nothing else in the suite moved**, which is the result worth having: the reconcile refactor, the
port onto the shared optimistic core, the capability added to `ReaderOutboxView`, and the settle
constant all touch code `/reader` renders, and 70 gates that have nothing to do with `/demo` stayed
green through every one of them.

## Review log

- 2026-08-10 — review-plan pass 1 — 4 blocking / 1 advisory. Stale suite count (65, now 70); Step 6's
  gate named no storage assertion; four route-level `localStorage` keys unnamed; the `sidebar_state`
  instruction read two ways; a third `104` occurrence shipped with Phase 1. Four closed by edit, the
  cookie mechanism escalated.
- 2026-08-10 — Gate A — one decision. The `sidebar_state` cookie write moves into `setOpen`'s
  uncontrolled branch rather than becoming a capability member. See Clarifications.
- 2026-08-10 — review-plan pass 2 (fact-check of pass 1's edits) — 1 blocking / 0 advisory. Pass 1's
  own exclusion of `payload-theme` reached a right conclusion by a wrong reason. Closed by moving the
  requirement into Step 2 as an explicit `themeControl: false`, with a mutation in Step 6.
- 2026-08-10 — **APPROVED**. Two passes used of two. Slow progress rather than a stall: pass 2's
  finding was new, in a different AC, and was introduced by pass 1's fix rather than repeating it.
- 2026-08-10 — review-code round 1 over `aab863a..HEAD` (9 commits, 19 files) — **6 BLOCKING /
  5 ADVISORY. NOT CLEAN. No PR opened.** Findings below; every one is fixed before the phase closes.
- 2026-08-10 — review-code round 2 over `ce6f6d9` (round 1's fixes) — **4 BLOCKING / 8 ADVISORY. NOT
  CLEAN.** *Suite gates edited by this round's fixes:* `gate-demo-reading.mjs` (three assertion
  labels corrected from AC 17 to AC 12, because AC 17 is a source assertion this file does not make;
  the badge helper rescoped to read each badge inside its own feed row rather than by `.first()`
  across the tree, since `ReaderSidebar` guards the two badges differently) and `gate-demo-shell.mjs`
  (AC 12's positive control became the same testid asserted present on `/reader`). Both re-run green,
  and the `add-feed-button` rename mutation control is recorded above. The mark-all Undo reversed one of the three writes its apply makes; `gate-demo-shell.mjs`
  registered its fixture cleanup and never called it; AC 14's golden was a unit test where the AC asks
  for a gate; both Undo handlers captured a scope-pinned `loadUnread`. All twelve fixed in `15b50c4`.
- 2026-08-10 — review-code round 3 over `15b50c4` (round 2's fixes) — **5 BLOCKING / 7 ADVISORY. NOT
  CLEAN.** `runSave` never adjusted the counts at all; the mark-all Undo's new count restore was a
  blind whole-tree overwrite; `runSave`'s new deferral had no matching failure path; the capture block
  voided the two outbox row assertions above it; and the gate modifications were not recorded per
  AC 2. All twelve fixed.
- 2026-08-10 — review-code round 4 over `05b8e65` (the count reconcile) — **1 BLOCKING / 10 ADVISORY.
  NOT CLEAN.** The count design held: the reviewer confirmed every count-moving path reconciles and
  every new assertion can fail. The blocking finding was that round 3's new sheet-save block made the
  AC 13 Escape assertion vacuous, because a successful save closes the sheet by itself. The rest were
  stale premises the design change left behind, plus a dead helper and two gate races. All eleven
  fixed. **Slow progress, not a stall**: no finding repeated a root cause, and the blocking count fell
  from 5 to 1.
- 2026-08-10 — review-code round 5 over `f3cea35` (round 4's fixes) — **3 BLOCKING / 6 ADVISORY. NOT
  CLEAN.** *Suite gates edited by this round's fixes, with the re-derivations AC 2 requires rather
  than the new values alone:* `gate-demo-reading.mjs` — the geometric precondition went from
  `> 200` to `>= 240` because the block scrolls to `top: 240` and `scrollTo` clamps at
  `scrollHeight - clientHeight`, so an overflow between 208 and 240 leaves only ONE row past the top
  edge and the two-auto-read assertion fails on a CORRECT build; and `pagerNow` gained a 2s timeout
  with a catch, because `sheet.innerText()` auto-waits 30s and throws, turning a one-line assertion
  failure into an opaque `gate threw` half a minute later. Both re-run green. `/demo`'s save closed the article sheet where `/reader`'s leaves it open, and round 4's
  new assertion had certified that divergence as correct; the gate-modification table was not updated
  for round 4's own edits, which is round 2's finding returning; and three stale gate messages the
  round 4 COMMIT MESSAGE CLAIMED WERE FIXED were still on the branch. All nine fixed.
- 2026-08-10 — review-code round 6 over `2de2bcf` (round 5's fixes) — **4 BLOCKING / 4 ADVISORY. NOT
  CLEAN.** `runSave` never stamped the item read on any path, which round 5's removal of the
  success-path refetch exposed; a second save on one article was newly reachable and produced two
  outbox rows; no gate constrained whether a save marked anything read; and one stale comment in the
  block round 5 rewrote survived.
- 2026-08-10 — review-code round 7 over `499268a` (the shared-core port) — **2 BLOCKING / 6
  ADVISORY. NOT CLEAN.** The port's contract came back clean on every point the reviewer checked,
  including the `applied` pairing across coalescing, queueing, a throwing apply, a failed send, the
  timeout and unmount. The two blocking findings were both about EVIDENCE rather than product code:
  the new read-state assertion sampled after the settle, so it passed on a build with no optimistic
  stamp at all, and the gate-modification table had slipped a third time.
- 2026-08-10 — review-code round 8 over `977033c` — **2 BLOCKING / 5 ADVISORY. NOT CLEAN.** The
  reviewer independently re-ran all three of round 7's mutation controls and confirmed each one,
  which is the first round where the evidence held up under an outside check. The blocking findings
  were a failure baseline that only covered the idle path of the three the core has, and a new guard
  with no gate coverage — the same class this phase has now recorded four times. All seven fixed.
- 2026-08-10 — review-code round 9 over `9ec9b12` — **1 BLOCKING / 6 ADVISORY. NOT CLEAN.** Every
  finding was in code added by rounds 7 and 8 to satisfy the round before. The blocking one: round
  8's second no-chaining guard, in `runSave`, is unreachable, and the assertion written to cover it
  actually covers `doSave`'s older guard.
- 2026-08-10 — review-code round 10 over `c4280f4` — **0 BLOCKING / 1 ADVISORY.** The first round
  with no blocking finding. The reviewer independently re-ran the mutation control, walked every
  call site behind both deletion claims, and confirmed them. The advisory was a real timing margin:
  the chained-save block has to DRIVE two interactions inside the fixture's settle window, and that
  pair measured 71 to 81ms against a 140ms budget. Under 2x margin is a gate that goes red on a
  slower runner against a CORRECT build.
- 2026-08-10 — **`FIXTURE_WRITE_SETTLE_MS` RAISED FROM 140ms TO 300ms**, and the reason is worth
  keeping: the constant is a FLOOR set by the slowest thing a gate must do inside the window, not a
  simulation of any real latency. Sampling once needs almost nothing; typing a second why-line and
  clicking confirm needs 80ms of round trips. The margin is now roughly 3.7x. `gate-demo-outbox.mjs`
  was repeated FIVE times at the new value per the repeat-one-gate rule, green every time, and all
  seven demo gates plus the boundary gate pass.
- 2026-08-10 — review-code round 11 over `5035c52` — **0 BLOCKING / 3 ADVISORY.** The second round
  with no blocking finding, scoped deliberately to the blast radius of a timing constant. The
  reviewer measured the affected paths in-page rather than reasoning about them: a swiped row now
  detaches at 310ms, and `gate-demo-swipe.mjs`'s fixed 500ms wait had fallen to 1.6x margin, which is
  below the bar the previous round had just adopted. All three fixed.
- 2026-08-10 — review-code round 12 over `7d4c8e6` — **2 BLOCKING / 2 ADVISORY.** Both blocking
  findings came out of a COMMENT rather than code, which is the second time in this phase that
  writing down why something is true exposed that it was not. The docblock justified `/demo`'s
  300ms save-prompt hang as "what the real product does"; `reader.tsx`'s `doSave` in fact closes the
  prompt BEFORE awaiting the mutation, under `riverbed-optimistic-mutations.md`'s AC 11 (NOT this
  spec's AC 11, which is Swipe; both are cited in this phase, so every citation names its spec), so
  the hang was a divergence. `demo.tsx`'s
  `doSave` closes it there now.
- 2026-08-10 — review-code round 13 over `eec82dc` — **1 BLOCKING / 2 ADVISORY.** The blocking
  finding was one this phase file had already WRITTEN DOWN and not acted on: round 12's near-miss
  entry recorded that two gates passed over a save that never closed its prompt, "because neither
  asserts the prompt closes". That is not only a lesson about multi-part edits, it is an uncovered
  behaviour, and the repo rule is that a failure becomes a test case. The reviewer restored the old
  placement in full and both save-touching gates stayed green.
  **The assertion lives on the DEFERRED path only.** A list-row save removes the row and the row
  takes its prompt with it, so the same assertion there is vacuous; `/reader`'s
  `gate-optimistic-save.mjs` records the identical trap and places its copy the same way.
- 2026-08-10 — review-code round 14 over `d94d373` — **1 BLOCKING / 1 ADVISORY.** The new assertion
  itself verified clean under an independent mutation run: exactly one failure, no other assertion
  moved, and the timing margin measured at roughly 10x rather than the 2x that worried round 10.
  Both findings were about the RECORD: round 13's assertion landed in `gate-demo-reading.mjs` and
  the table wrote it on `gate-demo-outbox.mjs`'s row, and that gate's own header AC index did not
  gain the criterion it now covers.
- 2026-08-10 — review-code round 15 over `3061495` — **3 BLOCKING / 2 ADVISORY, EVERY ONE OF THEM IN
  THE GATE TABLE.** No finding in any product file and none in any gate assertion. The row round 14
  added *from* the new derivation command was itself written from memory, and it attributed two edits
  to this phase that predate the phase's own base commit.
- 2026-08-10 — review-code round 16 over `30fc361` — **2 BLOCKING / 1 ADVISORY, and both blocking
  findings were caused by the deletion itself.** The commit that removed the gate table also removed
  "The second stall, and the port that ended it", which the message never claimed and which carries
  Nick's reasoning for moving AC 26(a) into this phase; two `See "…"` pointers dangled, including the
  one the AC ledger gives phase 3. **The cause was a slice deletion between two headings that had a
  third section between them.** Restored verbatim from `3061495`. Heading count is back to 14, which
  is the check that would have caught it before the commit.
- 2026-08-10 — **AND THE DELETION'S OWN JUSTIFICATION WAS OVER-CLAIMED.** "Nothing is lost by
  deleting it" was wrong: the Review log was a HEADLINE log, so rounds 2 and 5 recorded their
  findings and not the gate edits their fixes made. `gate-demo-reading.mjs`'s `>= 240` precondition
  and its bounded `pagerNow` had no record anywhere once the table went, and AC 2 asks specifically
  for the RE-DERIVATION of a moved number rather than the new value. Both are written into those two
  round entries now, and the rule the Review log must keep is stated rather than assumed.
- 2026-08-10 — **THE GATE TABLE IS DELETED, NOT CORRECTED A SIXTH TIME.** It drifted at rounds 2, 5,
  7, 14 and 15, and by round 15 it was the only thing in the phase still producing findings. File
  memory already carries the rule this reaches: *a doc guard can cost more than the rot; when two
  rounds running find their defects in your own tooling rather than the product, delete the tool.*
  **AC 2 is satisfied without it and always was**, by the Execution log step that records each
  gate's original modification with its evidence and mutation control, plus the Review log entry for
  every later change a round caused. Both are written beside the change they describe. The table was
  a third copy assembled afterwards from memory, and a copy assembled from memory is what drifts.
  What replaces it is a derivation: two endpoint-diff commands, and a gate-to-step map that was
  derived rather than recalled, with the commands named as authoritative if the two ever disagree.
- 2026-08-10 — **THE GATE TABLE DRIFTED A FOURTH TIME, AND THE ANSWER IS TO DERIVE IT.** Rounds 2, 5
  and 7 each produced a stronger version of "remember to update the table", and round 14 shows why
  that class of instruction cannot work: the entry was not forgotten, it was written on the WRONG
  ROW. Re-reading prose does not catch a mistake that lives inside the prose being re-read. The note
  under the table now carries a git command that answers the question the table exists to answer,
  and the instruction is to run it every round rather than to try harder.
- 2026-08-10 — **AND THE FIX MADE A GATE BLOCK UNREACHABLE, WHICH IS THE RIGHT OUTCOME.** The
  chained-save block round 8 added could only reach a second confirm because the prompt stayed open
  for the settle window, which was the defect. With the prompt closing at confirm, the block cannot
  run, so it is deleted and replaced by a comment recording that the no-chaining guard is NOT gated
  on `/demo`: it is `/reader`'s rule, reachable there through a window measured in seconds because
  `/app-save` runs a live extraction, and reachable here only inside `FIXTURE_WRITE_SETTLE_MS`.
  **The comment also forbids the obvious wrong fix**, which is widening the constant again to reach
  a guard, because that is tuning the product to suit the test.
- 2026-08-10 — **A SELF-INFLICTED NEAR-MISS worth recording.** The edit script that was to move the
  prompt close into `doSave` aborted on a failed assertion before writing, while a second script
  removed the matching clears from `runSave` and did write. For about ten minutes the branch had a
  save that never closed its prompt at all. Two gates still passed, because neither asserts the
  prompt closes. **A multi-part edit is not verified by the part that ran.**
- 2026-08-10 — **THE RIGHT FIX FOR A NARROW TIMING MARGIN IS TO STOP TIMING.** Raising the constant
  bought the chained-save block its margin and spent the swipe gate's, which is what a shared timing
  budget does. The three assertions about a swiped row's absence now `waitForSelector(...,
  { state: 'detached' })` instead of sleeping and sampling, so they do not have a margin to lose. A
  fixed wait that must outlast a mutation is a false failure waiting for a slower machine; waiting
  for the thing itself has no such failure mode, and it is loud rather than silent when the product
  really is broken.
- 2026-08-10 — **THE THIRD PATTERN: THE LOOP STARTED FINDING DEFECTS IN CODE THAT ONLY EXISTS
  BECAUSE OF THE LOOP.** Unlike the two stalls, this one is not a function failing repeatedly. It is
  defensive code and explanatory prose added to answer a finding, each addition creating new surface
  for the next round. Round 9's blocking finding, two of its advisories and a third-revision-wrong
  comment were all of that kind.
  **The response was to DELETE rather than patch**, and it is the right default whenever a finding
  lands on something the review itself asked for:
  - the `runSave` guard is gone. It was unreachable by three separate mechanisms, no gate could
    reach it, and its error message had nowhere to render on the list-row path because `apply` has
    already removed the row that would show it.
  - `mark`'s failure `state` is gone. Two rounds were spent trying to name it correctly and both
    answers were wrong on at least one of the core's FOUR call paths, while nothing reads it: the
    shared modules type `mark` as returning `unknown` and the one consumer reads `ok`.
  - the fixture's defer/no-defer enumeration is gone, after being rewritten three times and wrong
    three times. It now points at `settle()`'s call sites instead of restating them.
  This is the same lesson file memory already carries as "a doc guard can cost more than the rot",
  reached from the other direction: **when a fix is itself the thing under review twice, remove it.**
- 2026-08-10 — **AND ONE MORE ASSERTION THAT NAMED WHAT IT DID NOT CONSTRAIN**, caught inside this
  round's own work rather than by the reviewer. The chained-save block first asserted a ROW COUNT,
  which cannot see a chained save at all: the fixture upserts by item, so a refused save and a
  queued-then-landed one both leave one row, and the assertion passed with the guard deleted. The
  surviving why-line is what differs. The block also typed ONE why-line for both confirms, so the
  core's own coalescing would have dropped the second whether or not a guard existed; two different
  why-lines are two intents, which is the chain the guard is actually for.
- 2026-08-10 — **A SECOND MUTATION CONTROL THAT PROVED LESS THAN IT CLAIMED**, and this one was
  reported in a commit message as proof. The control deleted the `setStateById` line from `runSave`'s
  apply but left `optimisticReadAt = new Date().toISOString()` standing, so the success-path
  reconcile's guard (`prev[itemId]?.readAt === optimisticReadAt`) did not match and declined to
  write. The assertion failed, and the control looked sound. Deleting the WHOLE stamp leaves
  `optimisticReadAt` null, the guard then matches, and the adapter's own answer lands after the
  settle — so the assertion passed on the build the assertion existed to catch. **A control that
  kills one SPELLING of a defect is not a control on the defect.** The fix was to sample inside the
  settle window, where an optimistic build and a late-stamping one actually differ.
- 2026-08-10 — **THE GATE-MODIFICATION TABLE SLIPPED FOR THE THIRD TIME** (rounds 2, 5 and 7). The
  note added in round 5 telling the next author to update it in the same commit did not work, because
  the person who needed to read it was the person who wrote it. **The rule is now: update the table
  BEFORE running the gate, not after.** A row edited while deciding what to change is a row that
  describes the change; a row edited after a green run is a row nobody needs any more.
- 2026-08-10 — **SECOND STALL DECLARED AND ESCALATED**, per PIPELINE.md's shape (b): rounds 5 and 6
  each found the previous round's fix in `runSave` carrying the next defect. **Nick's decision: port
  `/demo`'s mutations onto the shared optimistic core**, and accept AC 26(a) moving from phase 3 into
  phase 2. See "The second stall, and the port that ended it".
- 2026-08-10 — **A COMMIT MESSAGE THAT CLAIMED A FIX THE DIFF DID NOT CONTAIN.** Round 4's message
  said three stale messages in the mark-all block had been corrected. They had not: the intent was on
  the fix list and never became an edit, and the message was written from that list rather than from
  `git show`. A reviewer trusting the message would not have looked. **Read the diff, not the plan,
  when writing the message.**
- 2026-08-10 — **A MUTATION CONTROL THAT PROVED NOTHING, recorded because it nearly passed as
  evidence.** The first attempt to control the restored Escape assertion added
  `onEscapeKeyDown={(e) => e.preventDefault()}` to `ReaderArticleSheet`'s `DialogPrimitive.Content`.
  The gate stayed green, which read as "the assertion is still vacuous". It was not: that element
  already declares `onEscapeKeyDown` further down, and **a duplicate JSX prop silently keeps the LAST
  one**, so the mutation never applied. Mutating the real handler killed it immediately, failing both
  Escape assertions. A green run under a mutation is two claims, not one, and the second one is
  "the mutation reached the product".
- 2026-08-10 — **STALL DECLARED AND ESCALATED**, per PIPELINE.md's shape (b): rounds 2 and 3 each
  found that the previous round's fix in `markAllInScope` carried the next defect. Round 1 found the
  counts stale, round 2 found the Undo never reversed them, round 3 found the Undo reversing them
  destructively. **Nick's decision, 2026-08-10: one owner for the counts.** See "The count
  reconcile" below. The loop resumed after the design change rather than after another patch.

## Review-code round 1 — the findings, ALL FIXED 2026-08-10

**Every one of the eleven is closed.** The findings are left below verbatim rather than edited, because
the record of what a green suite missed is worth more than a tidy list. What each fix was, and what
proves it, is in "Round 1 — how each finding was closed" underneath them.

**The suite is NOT green.** The full 71-gate run is the phase close and has not been re-run since
these fixes landed. Nothing below claims it has.

**The phase was NOT done at the time of writing.** The suite was green at 71 of 71 and CI was green on all nine commits, and
that is precisely the point worth recording: **every one of these six blocking defects survived a
green 71-gate suite and six purpose-written `/demo` gates.** Four of them are places where `demo.tsx`
mirrors `reader.tsx`'s plumbing INCOMPLETELY, which is the exact cost the duplication decision
accepted on 2026-08-10, arriving one working day later than expected.

### BLOCKING

1. **The auto-mark observer dies on a view change.** `demo.tsx`'s IntersectionObserver effect lists
   `[mark, visibleItems.length, layout, density]`. `ReaderItemList` unmounts when `view` is
   `'history'` or `'outbox'`, so `scrollRef`'s node is detached and nothing re-creates the observer on
   the way back. `reader.tsx` lists `view`, `selectedFeed` and `loaded` for exactly this reason.
   Visit Recently read and return, and **River is silently dead for the rest of the session**.
   `gate-demo-reading.mjs` misses it because its AC 7 block runs on a fresh navigation.
2. **Marking read from the OPEN SHEET breaks the pager.** `mark` filters the row out unconditionally
   on the manual path. `reader.tsx` defers that removal while `openItem?.id === itemId`, "so
   navigation stays anchored". Without it `sheetIdx` becomes `-1`, the "N of total" counter
   disappears, both pager buttons disable, and the arrow keys do nothing. AC 13 requires that pager.
3. **The swipe-exit machinery is three-quarters ported.** `mark` never reads `exitingRef`, so it
   removes the row at commit and defeats the slide-out; nothing ever writes `record.outcome`, so
   `decideExit` can only return `'wait'` and the record is never deleted; and `isMidExit` is the bare
   `has()` that `reader.tsx` documents as wrong for a virtualized list. A swiped row's record leaks
   for the life of the mount, and if that row ever returns to the list it **silently swallows every
   tap and swipe forever**. `gate-demo-swipe.mjs` cannot see it: it asserts only that the row went.
4. **A SCOPED mark-all leaves every sidebar count stale.** `markAllInScope` refetches, but
   `listUnread` deliberately omits `folders` and `totalUnread` on a scoped read, and nothing adjusts
   locally. `reader.tsx` zeroes each in-scope feed for this reason. No gate covers it, because
   `gate-demo-stateless.mjs` only ever marks all at All scope.
5. **AC 9's undo toasts do not exist.** `demo.tsx` contains no `toast` call at all. `/reader` raises
   one from the swipe confirmation and one from mark-all. So `adapter.undoMarkAll` is implemented,
   typed, unit-tested and **called by nobody** — the same defect class this phase already recorded
   for `getPrefs()`, found again, in the same phase, by a different instrument. AC 9 is unmet.
6. **AC 12's positive control is the wrong control.** The AC states it precisely: each absent testid
   must be "paired with the same testid asserted PRESENT on `/reader` in the same run".
   `gate-demo-shell.mjs` pairs them with `nav-recently-read` and `nav-outbox`, which are DIFFERENT
   testids and prove only that the sidebar rendered. Rename `add-feed-button` in `reader.tsx` and the
   gate still reports green — verbatim the escape hatch that clause was added to close.

### ADVISORY

7. **`inFlight` collapses two mutations on one item.** It is a `Set` keyed `mark:${itemId}`, so a
   rapid double-mark registers once and the first resolve clears it. `/reader`'s equivalent is a
   per-key counter.
8. **Two gate assertions name properties they do not constrain.** "The pager advances without closing
   the sheet" asserts only that the sheet is visible, which is true on a build where `navigateSheet`
   returns early — that is finding 2's exact state. And AC 12's "two auto-reads" block drives manual
   clicks while its message says auto-read.
9. **`rowRef` never unobserves.** `reader.tsx`'s returns a cleanup. Every recycled row leaves a
   detached node observed for the life of the observer.
10. **The rollback does not reverse `justMarked`.** A failed mark leaves the row unread but still
    badged, showing an in-row Undo for a read that never happened.
11. **The capture markdown is asserted with `toContain`, not against a golden.** AC 14 asks for a
    golden comparison. `getCapture` and `getArticleBody` are declared on `FixtureAdapter` and called
    by nothing outside the unit test.

**What the reviewer checked and cleared**, recorded so a later round does not re-litigate it: the
`sidebar_state` cookie is genuinely read nowhere in the repo, `SidebarInset as="div"` changes only a
tag name on `/reader`, `/reader`'s empty capability object keeps every shared-module gate inert, and
there is no path by which `/demo` reaches authenticated data or issues a request.

## Round 1 — how each finding was closed

**Nine of the eleven have a NEW assertion whose mutation control was run.** The two that do not are
named as such below, with the reason, rather than left to look covered.

| # | The fix | What proves it |
|---|---|---|
| 1 | The auto-mark effect now depends on `view`, `selectedFeed`, `selectedFolder` and `loaded`, and clears `wasVisibleRef` when it re-creates, exactly as `reader.tsx` does | `gate-demo-reading.mjs`, AC 12: the two auto-reads now happen AFTER a Recently read round trip. **Mutant killed** — restoring the old dependency list gives `0 rows` |
| 2 | `mark` defers the removal while `openItemRef.current?.id === itemId`, and a new effect flushes `pendingSheetRemovalRef` when the sheet moves on | `gate-demo-reading.mjs`, AC 13: the pager stays anchored, `next-article` stays enabled and still advances. **Mutant killed** — 3 assertions fail when the deferral is removed |
| 3 | `mark` skips the removal when `exitingRef` holds the id; `markReadWithUndo` splits into a guarded outer and an inner that writes `record.outcome`; `isMidExit` tests `record.surface.isConnected`; an unmount effect clears stranded timers | `gate-demo-swipe.mjs`: swipe, Undo, then swipe the SAME row again. **Mutant killed** — removing the `outcome` write fails 3 assertions across the gate, 2 of them in the new block. The other two of the new block still pass, because the toast is raised before the await and a row that never left is trivially present after the Undo |
| 4 | **Superseded by the count reconcile above.** Round 1's fix wrote the counts by hand here; rounds 2 and 3 found its inverse wrong twice, and `reconcileCounts` now owns them | `gate-demo-reading.mjs`, AC 12: mark-all at FEED scope. **Mutant killed** — both count assertions fail when `reconcileCounts` is removed from this function |
| 5 | The swipe confirmation and the mark-all confirmation both raise a toast with a working Undo; the mark-all Undo calls `adapter.undoMarkAll`, so the member has a caller | `gate-demo-swipe.mjs` and `gate-demo-reading.mjs` both click the Undo and assert the rows return |
| 6 | `gate-demo-shell.mjs` signs in, loads `/reader` in its own context and asserts each of the SIX absent testids present there, from ONE shared list | **Mutant killed** — renaming `add-feed-button` in `reader.tsx` fails exactly that one pairing |
| 7 | `inFlight` is a per-key counter, and the affordance reports the SUM | `gate-demo-optimistic.mjs`: two overlapping marks on one item, through the sheet toggle. **Mutant killed** — collapsing the counter gives `peak 1` |
| 8 | "The pager advances" now asserts the article and the counter both changed; AC 12's "two auto-reads" block now performs a real River scroll instead of two manual clicks | Both are the assertions findings 1 and 2's mutants fail on, so the repair is what makes those controls possible at all |
| 9 | `rowRef` returns an `unobserve` cleanup | `gate-demo-reading.mjs`'s AC 3 block, as a SOURCE assertion over both routes. No browser assertion can see a leaked observer entry, but this file already checks cross-route parity by reading both files, and a leak is that kind of claim |
| 10 | The rollback reverses `justMarked` and reconciles `stateById` before restoring it | **NOT independently gated**, and the reason is narrower than "the fixture cannot fail": `readerFixtureAdapter.ts`'s `mark` DOES answer `ok: false` for an unknown item id, so the path exists. It is unreachable from a BROWSER gate, because every id a gate can click is a real one, and the repo has no component-test harness. Adding a failure switch would put test-only identity in the route, which AC 4 forbids |
| 11 | The capture renders in its own outbox row behind the new `capturePreview` capability, and `gate-demo-outbox.mjs` diffs it against a hand-authored literal golden. The unit test compares the same golden | `gate-demo-outbox.mjs` in the browser, plus `readerFixtureAdapter.test.ts`. This is also what gives `getCapture` a caller in the product |


**Rounds 2 and 3 raised twenty-four more between them, nine of them blocking, and every one is
fixed.** Each round's headline findings are in the Review log rather than transcribed here, because
unlike round 1's they did not survive a green suite: they were found on diffs that had not been
reviewed yet, which is the review working.

## The count reconcile — the stall, and the decision that ended it

**The same function failed three rounds running, and that is a stall by PIPELINE.md's shape (b)**, so
the loop stopped rather than firing a fourth round at it:

| Round | What it found in `markAllInScope` |
|---|---|
| 1 | A scoped mark-all left every sidebar count stale, because `listUnread` omits `folders` and `totalUnread` on a scoped read |
| 2 | Round 1's fix wrote those counts by hand, and the Undo never reversed that write |
| 3 | Round 2's Undo reversed it by restoring a whole-tree snapshot, discarding every count another mutation wrote inside the six-second window |

**The root cause is not any of the three fixes. It is that four separate paths wrote the counts by
hand**, each needing its own inverse on its own failure path and its own Undo: `mark`,
`markAllInScope`, that function's Undo, and `runSave` (which round 3 found had no count path at all).
A hand-written inverse is a second implementation of the arithmetic, and two implementations drift.

**Nick's decision, 2026-08-10: `reconcileCounts` is the ONE writer of `folders` and `totalUnread`
after a mutation.** Every count-moving path ends by asking the adapter what is unread now, over an
unscoped read that applies the counts only and never `items`. The route does no count arithmetic at
all any more, so `markCountDelta` left `demo.tsx` entirely and no path has an inverse to get wrong.

The alternative considered and rejected: make the fixture's `listUnread` return the counts on a scoped
read too. It removes the same arithmetic, but it stops `/demo` exercising the local-adjustment path
`/reader` takes against the real server, which was a deliberate phase 2 decision.

**What it cost:** one extra in-memory read per mark, save, mark-all and outbox remove. Reads are not
deferred by `FIXTURE_WRITE_SETTLE_MS`, so no window a visitor can see gets longer.

## Where AC 2's diff evidence lives, and why there is no table of it any more

**A per-gate rollup table stood here from round 2 until round 15, and it was deleted rather than
corrected a sixth time.** It drifted at rounds 2, 5, 7, 14 and 15, and by the end it was the single
largest source of findings in this phase: round 15 found no defect in any product file or any gate
assertion, and five findings inside that table. The last of them is the one that settled it. Round 14
added a derivation command to stop the drift, and the row round 14 added *from* that derivation was
itself written from memory, attributing two edits to this phase that predate its own base commit.

This is file memory's "a doc guard can cost more than the rot", reached the same way it was the first
time: **when two rounds running find their defects in your own record-keeping rather than in the
product, the record-keeping is the defect.**

**AC 2's property is satisfied without it, and was throughout.** The criterion asks that a modified
suite gate have its modification, its reason and its green re-run recorded. Every gate this phase
touched already has that in two places written at the moment of the change:

- **its Execution log step**, for the original modification, with the evidence block and the
  mutation control; and
- **the Review log**, for every later change a review round caused, in the round's own entry.

The table was a third copy, assembled afterwards from memory, and a copy assembled from memory is
what drifts. Each of the two live copies is written beside the change it describes, so neither can
disagree with the code.

**⚠ THE DELETION WAS NOT FREE, AND ROUND 16 PROVED IT.** The claim above began as "nothing is lost",
and that was wrong twice. The Review log was a HEADLINE log: rounds 2 and 5 named their findings and
not the gate edits their fixes made, so `gate-demo-reading.mjs`'s `>= 240` precondition and its
bounded `pagerNow` had no record anywhere once the table went. AC 2's second duty is explicit that a
derived number gets its RE-DERIVATION recorded, not the new value alone. Both are written into those
two round entries now.

**So the rule the Review log has to keep is stated rather than assumed: a round entry names the
gates its fixes edited, and gives the re-derivation for any number that moved.** That is one copy,
written in the round that caused the change, which is the property the table never had.

**To enumerate the gates rather than remember them**, compare the phase's base against HEAD by
ENDPOINT. A log walk reports a gate this phase created and later edited as though it were a
pre-existing gate this phase modified, and those are different claims under AC 2:

```
git diff --diff-filter=M --name-only aab863a HEAD -- scripts/ | grep 'gate-.*\.mjs'   # modified
git diff --diff-filter=A --name-only aab863a HEAD -- scripts/ | grep 'gate-.*\.mjs'   # created here
```

`aab863a` is phase 2's base, the parent of its first commit `3c4bc4d`. As of round 15 those commands
print three modified and six created, and each one's home is:

| Gate | Created or modified here | Recorded in |
|---|---|---|
| `gate-analytics.mjs` | modified | Step 4 |
| `gate-capture-consumers.mjs` | modified | Step 4 |
| `gate-demo-fixture.mjs` | modified | Step 3 |
| `gate-demo-optimistic.mjs` | created | Step 7 |
| `gate-demo-outbox.mjs` | created | Step 4 |
| `gate-demo-reading.mjs` | created | Step 3, extended in Step 5 |
| `gate-demo-shell.mjs` | created | Step 2b |
| `gate-demo-stateless.mjs` | created | Step 6 |
| `gate-demo-swipe.mjs` | created | Step 3 |

**Each cell names the step that MODIFIED the gate, not a step that merely re-ran it.** Several steps
sweep every demo gate as a regression check, and round 16 caught three cells pointing at a sweep
rather than at a change, which leaves a reader unable to tell a missing record from a re-run.

**That map is derivable and was derived, not recalled.** If it ever disagrees with the two commands
above, the commands are right. **Two of the created gates are AC 2 suite members**,
`gate-demo-reading.mjs` because it names `reader.tsx` as source and `gate-demo-shell.mjs` because it
navigates to `/reader`; the rest are `/demo`-only. `gate-demo.mjs` stays red by design, and AC 23
rewrites it in phase 3.

## The second stall, and the port that ended it

**`runSave` failed three review rounds running**, the same shape that stopped the loop over
`markAllInScope`:

| Round | What it found in `runSave` |
|---|---|
| 4 | It removed the open article's row unconditionally, so a save from the sheet unanchored the pager |
| 5 | Round 4's deferral had no matching failure path, and the route closed the sheet where `/reader` does not |
| 6 | The function never stamped the item read AT ALL, on any path. Round 5's removal of the success-path refetch is what finally made it visible |

**Nick's decision, 2026-08-10: drive `/demo`'s mutations through the shared core.** `mark` and
`runSave` now call `reader/optimisticMutation.ts`'s `createMutator`, the same core `reader.tsx`
drives, instead of hand-rolling apply-then-await.

The argument is the failure record. A hand-written optimistic mutation has four things to get right,
which are stamping the read state, moving the row, holding the in-flight affordance, and reversing
all three on failure. Three functions each omitted a different one, and `runSave` omitted the read
stamp for six rounds while every gate passed, because a list refetch replaced `items` before anything
looked. The core decides coalescing, serialization, rollback precedence and the failure signal once,
and it is unit-tested.

**This closes AC 26(a) EARLY, and that is a scope move Nick approved rather than a side effect.** The
manifest recorded `optimisticMutation.ts` as the one shared module `/demo` did not reach, with phase
3 owning the remedy. `scripts/measure-module-graph.mjs` now reports `demo.tsx reaches 22/22`, and
`gate-module-boundary.mjs` passes WITHOUT `--ac27-only` for the first time. Phase 3 would otherwise
have deleted code this phase reviewed six times.

**Two things the port had to keep, because the core does not own them:**

- **The AC 28 affordance stays push-based React state**, paired by an `applied` flag set inside
  `apply`. A COALESCED duplicate never runs its own `apply` but still awaits and resolves, so
  decrementing after the await unconditionally would clear an affordance that call never raised.
- **The fixture's `performSave` now upserts by item.** The server's `/app-save` upserts by
  (user, item), and `reader.tsx` leans on that. Removing the sheet close made a second save on one
  article reachable, and an appending fixture let one article hold two outbox rows; removing one of
  them returned the article to the unread pool while the other still read as pending.

## The route divergence rounds 1 to 4 did not see, and round 5 nearly gated in

**`/demo`'s save closed the article sheet, and `/reader`'s does not.** `reader.tsx`'s `runSave`
defers the row out of the list "so prev/next stays anchored" and leaves the sheet on the article just
saved; the reader pages on or presses Esc. `demo.tsx` called `setOpenItem(null)` instead, which
ejected the visitor to the list mid-read and made its own deferral pointless, because the flush
effect fired at once.

No AC asked for the close. It arrived with the first rebuild in `8b8c118` and survived four review
rounds. Round 4's fix then wrote a gate assertion certifying it (`a save from the sheet closes the
sheet on its own`), which would have made correcting the product a gate failure. Round 5 caught both.
The close is removed and the assertion now states `/reader`'s behaviour instead.

**The lesson is about the direction of a fix.** A gate written to match the code makes the code the
specification. When an assertion is added to explain behaviour that surprised you, check the behaviour
against the route this phase exists to reproduce before writing it down as correct.

**One consequence worth carrying forward: `gate-demo-shell.mjs` is now a suite member.** It navigates
to `/reader`, so the runner's derived rule selects it, and membership goes from 71 to 72. AC 2 states
the rule rather than a number, so the rule is unchanged and the recorded figure is not. It also now
needs Mailpit and a writable Mongo, where before it needed only `BASE_URL`.

**`gate-demo.mjs` is still red, and that is still correct.** It drives the hand-built demo's
`demo-banner`, AC 23 rewrites it in Phase 3, and this phase's clarifications say not to patch it here.
