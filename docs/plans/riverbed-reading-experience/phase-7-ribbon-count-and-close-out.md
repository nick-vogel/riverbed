---
title: 'Phase 7: ribbon unread count, host nav drawer close, and suite close-out (RVBD-66, RVBD-91)'
status: approved
jira: RVBD-88
spec: ../../specs/riverbed-reading-experience.md
phase: 7
created: 2026-08-21
updated: 2026-08-27
---

# Phase 7: ribbon unread count, host nav drawer close, and suite close-out (RVBD-66, RVBD-91)

The scope strip names where you are and never says how much is waiting, so the unread count is
invisible without opening the sidebar. This phase puts it in the ribbon, from the same source of truth
the sidebar badges use, and then closes the epic.

It is last because AC 25 is the rollup: the full suite green, timings entries for every gate this epic
added or rewrote, and every mutation test named across seven phases performed with its red run
recorded in its OWN phase's execution log. That cannot happen until the other six phases have landed.

The ribbon work itself is small and isolated, which is why it shares this phase with the close-out
rather than adding a review cycle for a timings file.

**This phase also carries AC 30, which is NOT ribbon work.** On 2026-08-27 Nick pulled RVBD-91 into
this epic (https://nlvogel.atlassian.net/browse/RVBD-91), and the spec gained AC 30 beside AC 19. The
three host nav rows (Manage feeds, Settings, Account) replace the reader's main pane on a phone and
leave the drawer open over the panel they just opened. Phase 4 recorded that as a known gap and
excluded it; AC 30 closes it. It lands here because phase 4 had already closed when it arrived, and it
lands BEFORE the close-out steps because it edits `scripts/gate-sidebar.mjs`, whose new legs must be
green and timed in the same full-suite run AC 25 rolls up.

**This file is deliberately coarser than phases 1 and 2** and gets its own just-in-time `review-plan`
pass immediately before implementation.

Closes child issues: **RVBD-66**, **RVBD-91**.

## AC ledger

**Closes in this phase:** AC 23, AC 24, AC 25, AC 30.

**Closed already:** AC 1, 2, 3, 27 (pre-deploy half), 29 (phase 1); AC 5, 6, 7, 8, 9, 26 (phase 2);
AC 10, 11, 12 (phase 3); AC 17, 18, 19 (phase 4); AC 13, 14, 15, 16 (phase 5); AC 20, 21, 22, 28
(phase 6).

**Open after this phase: NONE, and that is re-confirmed against the AMENDED spec.** The spec's
numbering is 1-3, 5-29 and 30 (AC 4 was deliberately deleted; AC 30 was added 2026-08-27). Every one of
those numbers appears either in the "Closed already" list above or in "Closes in this phase", and none
appears in both. AC 30 is the only criterion added since this file was written, and it is closed here
rather than left open, so the claim survives the amendment. Cross-check the ownership against
`_overview.md`'s AC rollup, which is the cross-file copy of the same claim.

AC 27's post-deploy half is not an open AC: it gates the RELEASE, not any phase, and its record is a
Jira comment on `https://nlvogel.atlassian.net/browse/RVBD-2`. See `_overview.md` → "Cross-phase
facts".

## Steps

### Step 1 — Render the scope's unread count as a sibling element (AC 23)

`ReaderScopeStrip` (`src/app/_frontend/reader/ReaderScopeStrip.tsx`) renders the current scope's
unread count from `scopeUnread` in `reader.tsx`, the same state the sidebar badges draw from
(`totalUnread` for All, per-feed `unreadCount`, per-folder `folderUnread`). **Never a second count.**
The ribbon and the sidebar badges cannot disagree if there is only one number.

Rendered as `All (n)` for the All scope and `<name> (n)` for a feed or folder scope. At zero the
suffix is omitted, matching the sidebar badge's `totalUnread > 0 &&` render guard in
`ReaderSidebar.tsx`.

**The count lives in a SIBLING element, `data-testid="scope-strip-count"`, NOT inside
`scope-strip-label`.** `scripts/gate-feed-health.mjs` asserts the label exactly, verbatim today:
`(await stripLabel.innerText()).trim() === 'All'`, and **that assertion must keep passing
unmodified**. Element order in the strip: label, count, failing mark.

The component takes the count as a prop; `reader.tsx` owns the decision, as it already owns whether
the strip renders at all.

**Verification:** a check in `scripts/gate-ribbon.mjs` under the name
`'the scope strip count equals the sidebar's count for the current scope'`.

**The fixture must seed MORE UNREAD ITEMS THAN THE RIVER'S CAP, and that is the whole discriminating
power of this gate.** `computeUnreadSummary` in `src/lib/unreadSummary.ts` excludes a read item from
the LIST and from the COUNT alike: `actedItemIds` is built from every `item-states` doc with `readAt`
set, and the same `id: { not_in: actedItemIds }` clause appears in the list `payload.find` and in the
per-feed `payload.count`. So marking items read moves both numbers together, and below the cap the
list length equals the unread count however many items are read. **A fixture that only mixes read and
unread items cannot separate them.**

What separates them is `listLimit` in that same function, which caps the list query alone (it takes
`RIVER_LIMIT` unscoped and `SCOPE_LIMIT` scoped) while the unread figures come from uncapped
`payload.count` queries. Seed past the cap and the list carries the cap's worth of items while the
count keeps rising, so a ribbon wired to the visible rows renders a visibly smaller number.

**Take the cap's value from the source, never transcribe it.** The gate parses `RIVER_LIMIT` out of
`src/lib/unreadSummary.ts` and asserts the parse succeeded, so a rename or a raise fails the gate
loudly instead of leaving it silently measuring nothing. The overshoot above the cap is a named
constant in the gate, wide enough that no off-by-one can close the gap.

**The precondition is MEASURED, not assumed.** The gate observes the real `/app-reader/unread`
response, takes the size of the list it carried, and asserts that size is strictly smaller than the
unread count on screen before the AC 23 assertion runs. Without that, a later change to the cap would
leave the assertion vacuous and still passing.

**The fixture ALSO holds read items, and they are not decoration**, but they do a DIFFERENT job:
they make a feed's total item count (read plus unread) differ from its unread count, so a ribbon
wired to "how many items this feed has" is red here too. That is a second and independent separation,
and it is not the one mutation 1 turns on.

**Files touched:** `src/app/_frontend/reader/ReaderScopeStrip.tsx`, `src/app/_frontend/reader.tsx`,
`scripts/gate-ribbon.mjs`

### Step 2 — The count is live, not load-time (AC 24)

Marking a row read decrements the ribbon count optimistically, in the same client patch that moves the
sidebar badge (`adjustUnreadCount` / `setTotalUnread` in `reader.tsx`), with no reload. Undo restores
it.

**THIS STEP VERIFIES; IT DOES NOT BUILD.** No product code changes here, and that is the outcome
rather than an omission. Step 1 wires the strip to `scopeUnread()`, and `adjustUnreadCount` in
`reader.tsx` already writes both halves that expression reads: `setFolders` for the per-feed and
per-folder counts, `setTotalUnread` for All. So the ribbon follows the badge with no second patch, and
adding one would alter nothing observable. Write both gate legs first, run them against the unchanged
build, and record that they passed. **A later reader comparing this plan to the diff must not go
looking for a `reader.tsx` change that does not exist and conclude the step was skipped:**
`reader.tsx` carries its step 1 diff and nothing more.

**Verification:** the named assertions below, in `scripts/gate-ribbon.mjs`. Two legs.

**Leg 1, a MANUAL mark, held open.** It uses the row's own `mark-read` control, and it hovers the row
first, because the summary paragraph intercepts the click otherwise. A manual mark removes the row
under AC 22 and runs phase 5's selection advance; neither is what this leg measures, because it reads
only the strip's text and the sidebar badge's text.

```
AC 24 precondition: the mark POST was intercepted and is being HELD open (saw n)
AC 24: marking a row read decrements the ribbon count while the mark request is still open (n -> n-1)
AC 24: the sidebar badge moves with the ribbon, so the two are still ONE number (badge …, ribbon …)
AC 24: the held mark request then COMPLETED, so the decrement above was not measured against a mark that never landed
AC 24: no document reload happened across the mark (the in-page sentinel survived)
AC 24: no navigation happened across the mark (n main-frame navigations, url unchanged)
AC 24: the decrement HOLDS once the mark settles (n)
```

**Leg 2, an AUTO mark and its Undo.** Reached by opening the first row and clicking `next-article`.
The sheet advance auto-marks the article being left, exactly one row, deterministically. An auto-read
row STAYS in the list and carries `data-testid="undo"`, which is the only literal Undo a single row
has.

```
AC 24 precondition: the row to be auto-read has an id to find it by again
AC 24 precondition: an auto-read row STAYS in the list, which is what leaves an Undo to press
AC 24: an auto mark decrements the ribbon count as well (n -> n-1)
AC 24: Undo restores the ribbon count, and the count really moved first (n -> n-1 -> n)
AC 24: the sidebar badge is restored with it (badge …, ribbon …)
AC 24: the whole mark-and-undo sequence ran with no reload and no navigation
```

The parenthetical values are runtime interpolations. **The NAMES are the contract, not the numbers.**

**THE SWIPE'S UNDO IS DELIBERATELY NOT USED, and this is the load-bearing choice.** Its handler calls
`loadUnread()`, and a refetch restores the count whether or not anything optimistic ever happened, so
an assertion built on it cannot prove this criterion at all. Swapping to it for convenience would make
the leg vacuous while leaving it green. Use the auto-read row's own `undo` control.

**Two mechanisms the legs REQUIRE, not conveniences:**

- **`serviceWorkers: 'block'` on the browser context.** Leg 1 holds the mark POST open with
  `page.route`, and the reader's pass-through service worker defeats that by re-issuing the request
  from its own thread.
- **Completion watched on a SEPARATE axis from the hold.** `route.continue()` only says a request was
  MADE. A `requestfinished` listener filtered on the mark path is what resolves the "it landed"
  assertion. The hold plus that listener are together what make "optimistically" a measured word
  rather than a claimed one.

**"No reload" needs three terms, not one**: an in-page sentinel that a document reload would wipe, a
main-frame navigation counter, and a URL comparison. A reload landing on the same URL with the same
counts is otherwise indistinguishable from no reload at all.

**Phase 6 retirement is deliberately NOT measured here.** It needs a 30 second dwell and the row's
bottom edge above the viewport top, neither of which either leg reaches, and it moves no count in any
case.

**Files touched:** `scripts/gate-ribbon.mjs`. `src/app/_frontend/reader.tsx` is NOT edited by this
step, per the paragraph above.

### Step 3 — Mutation tests for the ribbon

| # | Mutation | Assertion that MUST go red |
|---|---|---|
| 1 | Derive the rendered count from a different source (the visible items' length instead of `scopeUnread`) | `'the scope strip count equals the sidebar's count for the current scope'`, under the over-cap fixture step 1 specifies |
| 2 | Render the count from the initial bootstrap value only | step 2's decrement assertions, `'AC 24: marking a row read decrements the ribbon count while the mark request is still open'` and its auto-mark twin |

**Mutation 1 is the reason the fixture must exceed the river's cap.** It turns on the ONE property
that separates the list from the count: `listLimit` in `computeUnreadSummary` caps the list query and
the unread figures are uncapped `payload.count` queries beside it. The read items in the fixture do
not supply that separation and cannot, because `computeUnreadSummary` excludes a read item from the
list and from the count through the same `id: { not_in: actedItemIds }` clause. Under a fixture that
stays below the cap, the visible rows and `scopeUnread` are equal by construction however many items
are read, and mutation 1 PASSES. The read items are still doing work, on the other wrong source: they
make a feed's total item count differ from its unread count.

Both assertions live in `scripts/gate-ribbon.mjs`.

**Mutation 1 was already run once, in advance, while step 1 was building that gate.** It went red on
`'the scope strip count equals the sidebar's count for the current scope'`, reporting a strip value
short of the sidebar value by the gate's overshoot constant, which is the margin the fixture exists
to create. **That advance run does not discharge this step.** Perform mutation 1 again here and record
its own red run in the execution log, and mark the earlier one as the advance run, so a later reader
counts two runs of one mutation rather than reading one run twice.

**⚠ AN UNDO OR RESTORE ASSERTION IS STRUCTURALLY PRONE TO PROVING NOTHING, AND MUTATION 2 FOUND
EXACTLY THAT HERE.** The first version of leg 2's Undo assertion required only that the count after
Undo equalled the count before the mark. That is trivially true of a count that never moves, so it
stayed GREEN under a mutation that froze the count, which is the one thing it existed to catch. The
assertion now requires the ROUND TRIP, the count down and then back up, and the same mutation reds it.

**Read that as a shape, not as an anecdote.** Any assertion whose predicate compares a final state to
an initial state is satisfied by a system that did nothing at all. The fix is always the same: require
the intermediate state as well, so the assertion can only pass on a system that actually moved. This
epic keeps finding this shape, and a restore assertion is where it hides best. **A later editor who
simplifies that predicate back to a before-and-after comparison reintroduces the defect and the gate
stays green.**

Copy the file aside before each negative control; never revert with `git checkout`.

**Files touched:** none

### Step 4: carry the arrival region on the host nav item, and close from `HostNavRow` (AC 30)

**Placement.** Steps 4 to 7 are AC 30 and they sit AFTER the ribbon and BEFORE the close-out, for one
reason: step 8 takes timings from a full-suite run and step 9 requires that suite green, so every gate
edit this phase makes has to exist before either runs. Within AC 30 the order is wiring, then the focus
targets, then the gate, because the gate legs assert both halves at once and cannot be written first.

**The mechanism is phase 4's and this step adds no second one.** `closeMobileForSelection(resolver)`
lives on the `useSidebar` context in `src/components/ui/sidebar.tsx`; its stored resolver is consumed
by `consumeSelectionFocus` inside `Sidebar`'s `onCloseAutoFocus`, which is exclusive with the opener
restore, so AC 17's non-selection closes are untouched. **`src/components/ui/sidebar.tsx` is NOT
edited by this phase.**

**Why `closeDrawerInto` cannot be reused as it stands.** `ReaderSidebar.tsx` wraps
`closeMobileForSelection` as `closeDrawerInto(view)`, which resolves its target through
`SELECTION_TARGET_TESTID`, a `Record<SharedView, string>`. `SharedView` in
`src/app/_frontend/reader/adapter.ts` is `'unread' | 'history' | 'outbox'`, and the three host views
are not members of it. **Do not widen `SharedView` and do not add host keys to
`SELECTION_TARGET_TESTID`.** Both are the shared-view vocabulary the reader and the fixture adapter
agree on, and a host view is not a shared view.

**What changes.** `HostNavItem` in `src/app/_frontend/reader/adapter.ts` gains ONE optional member
naming the arrival region's testid:

```
/** The testid of the region this row arrives at, when it arrives anywhere. */
arrivesAt?: string
```

`HostNavRow` in `src/app/_frontend/reader/ReaderSidebar.tsx` today renders `item.onClick` straight
onto `SidebarMenuButton` and references neither `closeDrawerInto` nor `closeMobileForSelection`
(verified 2026-08-27). It gains an `onClick` that calls the host's `onClick` and then, ONLY when
`item.arrivesAt` is set, calls `closeMobileForSelection` with a resolver querying `wrapperRef` for
`[data-testid="${item.arrivesAt}"]`.

**The query is scoped to `wrapperRef` and not to `document`, and that is load-bearing rather than
tidy.** It is the identical lookup `closeDrawerInto` performs, and phase 4 recorded the reason in the
file's own comment: a document-wide query takes the first match in the page, so a second mounted shell
receives the focus. Do not narrow it to `document.querySelector`.

**The discrimination is CARRIED BY THE ITEM and must not become a key-name switch inside
`HostNavRow`.** That component renders host rows without interpreting them, which is the same property
that keeps `SELECTION_TARGET_TESTID` keyed by `SharedView`. A fourth host row is then classified by the
arrival rule where the row is declared, in `reader.tsx`, rather than by editing a list in the sidebar.

**`reader.tsx` sets `arrivesAt` on exactly three entries in `hostNavItems`**, identified by key and by
testid (all six entries read 2026-08-27):

| `hostNavItems` key | `testId` | `arrivesAt` |
|---|---|---|
| `manage-feeds` | `manage-feeds-link` | `manage-feeds-panel` |
| `settings` | `nav-settings` | `settings-panel` |
| `account` | `nav-account` | `account-panel` |
| `add-feed` | `add-feed-button` | none: it opens `add-feed-dialog` OVER the shell and acts in place |
| `reload-app` | `reload-app` | none: `window.location.reload()` discards the document |
| `logout` | `logout` | none: `signOut()` leaves the app |

The bottom three rows are not omissions and their reasons are the arrival rule, not convenience. A
diff that sets `arrivesAt` on any of them is a defect.

**`/demo` is unaffected and needs no edit.** The fixture adapter supplies no host nav items, which
`reader.tsx` records at the `HostNavItem` declaration, so no host row renders on that route.

**Verification:** `pnpm typecheck` and `pnpm test` clean. The behaviour itself is not proved here; its
oracle is step 6's gate, per Traceability. Also
`grep -c "closeMobileForSelection" src/app/_frontend/reader/ReaderSidebar.tsx` rises, and
`grep -n "arrivesAt" src/app/_frontend/reader.tsx` lists exactly the three entries above.

**Files touched:** `src/app/_frontend/reader/adapter.ts`,
`src/app/_frontend/reader/ReaderSidebar.tsx`, `src/app/_frontend/reader.tsx`

### Step 5: the three panel containers become programmatically focusable (AC 30)

Each of the three arrival regions gains `tabIndex={-1}`, which is exactly what phase 4 gave
`history-list` and `outbox-list`. `.focus()` on a container with no `tabIndex` is a silent no-op, so
without this the drawer would close and focus would fall through to the trigger with nothing thrown.

**`-1` and not `0`.** `-1` makes a container programmatically focusable without joining the Tab order.
`0` would add three new Tab stops to a keyboard contract an earlier spec pinned. `unread-list` keeps
`tabIndex={0}` only because it was already a Tab stop.

**TWO of the three testids appear TWICE in their file, and wiring the wrong occurrence is the
available mistake.** The target is always the EMBEDDED reader-view form, verified by reading each file
on 2026-08-27:

| Testid | Target | NOT the target |
|---|---|---|
| `manage-feeds-panel` | the `<div>` returned from the `if (embedded)` branch of `ManageFeedsPanel` | the `<main>` returned after that branch, for the standalone `/feeds` route |
| `account-panel` | the `<div>` returned from the `if (embedded)` branch of `AccountPanel` | the `<main>` returned after that branch, for the standalone `/account` route |
| `settings-panel` | the `<div>` in `reader.tsx`'s `view === 'settings'` branch | occurs once, so there is nothing to confuse it with |

**The two standalone `<main>` forms gain nothing.** No drawer exists on those routes, so a `tabIndex`
there would be a Tab-order change with no behaviour behind it.

**⚠ THE SETTINGS PANEL'S `tabIndex={-1}` LOOKS REDUNDANT AND IS NOT. DO NOT DELETE IT.** Its container
is the one of the three carrying `overflow-auto` on the container ITSELF, so Chrome already makes it
keyboard-focusable as a scroll container with no `tabindex` at all. The other two put their
`overflow-auto` on an inner div and their containers carry only `flex min-h-0 flex-1 flex-col`
(verified 2026-08-27). Step 7's mutation (b) was run against the settings panel and came back INERT
for exactly this reason, and the tempting wrong conclusion from an inert mutant is "the attribute does
nothing, delete it".

**The browser's focusability is CONTINGENT and the attribute is not.** An isolated probe measured
three properties of it: an `overflow:auto` container is focusable only while its content actually
OVERFLOWS, an `overflow:visible` container is not focusable however tall its content, and a container
carrying `tabindex="-1"` is focusable either way. So the settings panel's free focusability depends on
its content exceeding the viewport at that moment, and it belongs to one engine's behaviour rather
than to any specification this repo can rely on. The attribute makes the panel a focus destination
independently of content length, of viewport, and of browser. Removing it would leave a panel that
works until someone shortens the settings page or a reader opens it on a taller screen, and the gate
would not notice.

**Verification:** in each of the two panel files, the `tabIndex={-1}` sits on the element inside the
`if (embedded)` branch; all three containers carry it, the settings one included; `pnpm typecheck` and
`pnpm test` clean; `gate-a11y.mjs` green, on the list for the same reason phase 4 put it there, which
is that elements gained a `tabIndex` and others deliberately did not.

**Files touched:** `src/app/_frontend/ManageFeedsPanel.tsx`, `src/app/_frontend/AccountPanel.tsx`,
`src/app/_frontend/reader.tsx`

### Step 6: gate legs in `gate-sidebar.mjs`, added beside phase 4's and modifying none of them (AC 30)

**Read `_overview.md` → "Cross-phase facts" → item 3 before editing this file.** Phase 4's selection
legs are FINAL. This step APPENDS; a diff that modifies a phase 4 assertion string is a defect, not a
correction.

The new legs go in phase 4's mobile-viewport block, the big-font one launched with
`--blink-settings=defaultFontSize=24`, and reuse its existing helpers rather than adding new ones:
`selectionCloses(message, region, activate)` and `tapInDrawer(testid)`.

**Three positives**, each named exactly:

```
'selecting Manage feeds on mobile closes the drawer and moves focus into the manage feeds panel'
    region 'manage-feeds-panel', activated by tapInDrawer('manage-feeds-link')

'selecting Settings on mobile closes the drawer and moves focus into the settings panel'
    region 'settings-panel', activated by tapInDrawer('nav-settings')

'selecting Account on mobile closes the drawer and moves focus into the account panel'
    region 'account-panel', activated by tapInDrawer('nav-account')
```

`selectionCloses` already carries the precondition and the four-term end predicate
(`drawerGone`, `regionPresent`, `onRegion`, `!onBody`), so these three need nothing written around
them.

**One negative**, and it must be built the way the `rename-feed` negative is built:

```
'Add feed opens its dialog and leaves the drawer open, and it really ran'
```

- **The wait is INVERTED and it must TIME OUT.** Wait FOR the drawer to go, for the full
  `SELECTION_CLOSE_WINDOW_MS` already defined in the file, and require that wait to fail. Phase 4
  measured why: a snapshot read taken during the Sheet's exit animation cannot tell open from closing,
  and it certified the exact defect it existed to catch. **Do not simplify it into a read and do not
  shorten the window.** Reuse the constant; do not introduce a second literal.
- **It must prove the row RAN.** Require `data-testid="add-feed-dialog"` present. A bare "the drawer is
  still open" negative also passes when the click never landed.
- **Dismiss the dialog before the block continues.** The AC 17 fallback leg runs LAST in that block and
  it removes a node from the document on purpose; it must open an ordinary page, not one with a modal
  over it. This mirrors phase 4's `cancel-rename` and Escape cleanup after its own negative.

**`reload-app` and `logout` get NO leg, and this plan claims none.** Activating either destroys the
page under test: one reloads the document, the other signs out. They are classified by the arrival rule
and by step 7's mutation (c), and that is the whole of their coverage. Do not add a leg for them, and
do not read the absence as an oversight.

**One comment in `ReaderSidebar.tsx` is rewritten in this same change.** The block above the Recently
read row opens `⚠ THE HOST ROWS ARE A KNOWN GAP, NOT AN ILLUSTRATION OF THE RULE` and tells the next
reader that the three host rows do not close the drawer. That becomes false the moment step 4 lands.
Rewrite it to record that the three rows now close, carrying their arrival region on the
`hostNavItems` entry, and that a NEW row is still classified by the arrival rule rather than by
copying what those three do. Check: `grep -c "THE HOST ROWS ARE A KNOWN GAP"
src/app/_frontend/reader/ReaderSidebar.tsx` returns `0` (dry run 2026-08-27: today `1`).

**Verification:** the gate prints `all assertions passed`:

```
BASE_URL=http://localhost:3000 ALLOW_LOOPBACK_FETCH=1 \
  CRON_SECRET=devlocalsecret MAILPIT_URL=http://localhost:8025 \
  node scripts/gate-sidebar.mjs
```

`MONGODB_URL` is deliberately absent, for phase 4's reason: `scripts/lib/mongo-url.mjs` derives the
database from the script's own location on disk, which is right by construction in every worktree, and
an explicit value can only get it wrong. Capture the exit code directly, never through a pipe.

`git diff scripts/gate-sidebar.mjs` must show additions and the negative's own cleanup only, with no
change to any phase 4 assertion string.

`gate-a11y.mjs` and `gate-demo-shell.mjs` green as well. The first because three containers gain a
`tabIndex` and the two standalone `<main>` forms deliberately do not; the second because `adapter.ts`
changed and that gate is what pins `/demo` supplying no host nav items. The Risks section records the
sweep that produced this list, and why no other gate is on it.

**Files touched:** `scripts/gate-sidebar.mjs`, `src/app/_frontend/reader/ReaderSidebar.tsx`

### Step 7: mutation tests for the host nav close (AC 30)

| # | Mutation | Assertion that MUST go red |
|---|---|---|
| a | Drop `arrivesAt` from the `settings` entry in `hostNavItems` | `'selecting Settings on mobile closes the drawer and moves focus into the settings panel'` |
| b | Keep the close and delete `tabIndex={-1}` from the ACCOUNT panel container in `AccountPanel.tsx`, the `<div>` in its `if (embedded)` branch | `'selecting Account on mobile closes the drawer and moves focus into the account panel'`, on its focus half. **NOT the settings panel; see below** |
| c | Move `arrivesAt: 'manage-feeds-panel'` off the `manage-feeds` entry and onto the `add-feed` entry | BOTH halves of the pair: `'selecting Manage feeds on mobile closes the drawer and moves focus into the manage feeds panel'` AND `'Add feed opens its dialog and leaves the drawer open, and it really ran'` |

**(a) and (b) are separable on purpose, and the measured runs CONFIRM it on different terms of the
same predicate.** (a) removes the close, so the drawer stays and the leg reds on `drawerGone`. (b)
leaves the close in place and removes only the focusability: the drawer GOES, `.focus()` on a
non-focusable container is a silent no-op, and the leg reds on `onRegion` with `onBody` true. Two
mutants redding two different terms is what proves the assertion is not one claim wearing two names.
`selectionCloses` reports every term in its failure message, so reading the message tells them apart.

**⚠ (b) TARGETS THE ACCOUNT PANEL BECAUSE THE SETTINGS PANEL CANNOT SERVE, AND SWITCHING IT BACK
SILENTLY DISARMS THE CHECK.** (b) was first written against the settings panel and was RUN there. It
came back INERT: the gate stayed green and the Settings leg reported focus resting on `settings-panel`,
identical to the clean run. The cause is not the plan's logic and not the product. Chrome makes a
SCROLL CONTAINER keyboard-focusable with no `tabindex` at all, and of the three arrival regions the
settings panel is the only one carrying `overflow-auto` on the container ITSELF. `manage-feeds-panel`
and `account-panel` carry `flex min-h-0 flex-1 flex-col` and put the scroll on an inner div (all three
verified 2026-08-27). So deleting the attribute there removes nothing the browser was not already
supplying, and the mutant tests the browser rather than the product.

The same mutation on `account-panel`, a non-scroller, reds correctly, on the `onRegion` term with
`onBody` true and the drawer gone. **Nick's decision, 2026-08-27: (b) names the account panel and that
run is its evidence. No rerun.** A later editor who finds "mutation (b), the settings panel" in an
older document and switches it back will get a green run that proves nothing.

**WHAT (b) NOW COVERS, AND WHAT IT DOES NOT.** It proves the focus half of the assertion is
load-bearing, on a container where nothing but the attribute can supply focusability. It does NOT
prove the settings panel's own `tabIndex={-1}` does work today, because the browser masks it there.
That attribute stays regardless, and step 5 carries the argument: an `overflow:auto` container is
focusable only while its content overflows, so the free behaviour is contingent on content length,
viewport and engine, while the attribute is not. **The inert run is not a reason to delete it.**

**THE GENERAL SHAPE, worth one paragraph because this epic keeps meeting it.** A mutation that DELETES
an attribute is inert wherever the platform supplies the same behaviour by another route. So a
deletion mutation has to be applied at a site where nothing else can provide the effect, and choosing
the site is part of designing the mutation rather than a detail of running it. This is a sibling of
phase 6's finding that a rule enforced at both a pure module and its call site needs the mutation at
both: in each case the mutant was reaching a redundant path, and the green run was a diagnosis rather
than a result.

**(c) is the per-item discriminator, modelled on AC 19's third mutation.** It MOVES the wiring within
`hostNavItems` rather than deleting it, so the positive loses a close it promises and the negative
gains one it must not have. **A run where only one half reds is a finding, not a pass.** Phase 4 hit
exactly that: its negative sampled the drawer inside the exit animation and stayed green on a build
that closed the drawer. If (c) reds only the Manage feeds half here, the Add feed negative is sampling
rather than waiting out the window, and step 6's inverted wait has been weakened.

**Three mutations, and there is no fourth.** AC 30 names these and no more. In particular there is no
mutation against `reload-app` or `logout`, for step 6's stated reason.

Copy the file aside before each negative control; never revert with `git checkout`.

**Verification:** three recorded red runs in this file's execution log, then `gate-sidebar.mjs` green
again on the unmutated tree.

**Files touched:** none

### Step 8 — Timings entries from a full-suite run (AC 25)

`pnpm gate:reader` runs the full suite; `scripts/gate-reader-suite.mjs` discovers members by reading
`scripts/`, so the gates this epic added need no registration. Each gate this epic **added or
rewrote** gets an entry in `scripts/gate-reader-timings.json` from a full-suite run. A missing entry
only costs `--fast` time, never coverage, but the entries are part of the AC.

The gates in scope for a timings entry: `gate-swipe-feedback.mjs`, `gate-pwa-touch.mjs`,
`gate-sheet-swipe.mjs`, `gate-sidebar.mjs`, `gate-keyboard.mjs`, the retirement gate, and
`gate-ribbon.mjs`. The retirement gate's entry must reflect its two real 30-second dwells; that is the
honest number and shortening it would misbudget the suite.

**`gate-sidebar.mjs` is on that list twice over now.** Phase 4 rewrote it and this phase adds AC 30's
legs, and its runtime GROWS here rather than staying put: the Add feed negative spends a full
`SELECTION_CLOSE_WINDOW_MS` on every clean run, by construction, exactly as the `rename-feed` negative
does. Take its entry from the full-suite run performed after step 6 lands, never from an earlier one.

**Verification:** `scripts/gate-reader-timings.json` holds an entry for each of those, and the entries
came from a full-suite run rather than from single-gate runs.

**Files touched:** `scripts/gate-reader-timings.json`

### Step 9 — Epic close-out (AC 25)

The rollup. All of it, in one pass, on the final state of the branch:

- [ ] `pnpm gate:reader` passes
- [ ] `pnpm test` passes
- [ ] `pnpm typecheck` passes
- [ ] Every mutation test named in ACs 7, 9, 11, 12, 13, 14, 15, 16, 18, 19, 20, 21, 22, 23, 24, 26, 28
      and 30 was performed once, with its red run recorded in **its own phase's** execution log. Verify
      by reading the six earlier phase files and this one, not by remembering. A missing record is a
      missing mutation test. AC 30's three belong to THIS phase, in step 7, so this file is one of the
      files that has to be read.
- [ ] Open question 1 from the spec, the production count of `users.layout: 'article'` holders, is
      worth one query for the record before the PR merges. It blocks nothing (the migration is correct
      at any count) and it is Nick's to run.

**Files touched:** none

### Step 10 — Release half of AC 27 (NOT part of this phase's close)

Recorded here so it is not lost, and explicitly excluded from this phase's completion.

After the epic's PR merges AND the release deploys (a merge deploys nothing on this repo; a release
needs a dispatched CI run and a tag),
`mongosh "$(cat ~/.config/riverbed/prod-mongo-url)" --quiet --eval 'db.users.countDocuments({ layout: "article" })'`
must return `0`, re-running `scripts/migrate-layout-article.mjs` and re-checking if it does not. The
result is recorded as a comment on `https://nlvogel.atlassian.net/browse/RVBD-2`, not in this repo,
because the deploy is post-merge and doc-only PRs are forbidden here.

**Do not hold phase 7 open for this.** It gates the release, not the phase.

**Files touched:** none

## Traceability

| AC | Step whose gate proves it |
|---|---|
| 23 | Step 1, with mutation 1 in step 3 |
| 24 | Step 2, with mutation 2 in step 3 |
| 25 | Steps 8 and 9 |
| 30 | Step 6's three positive legs (steps 4 and 5 build them), with mutations (a) and (b) in step 7. Per item rather than per row list, step 6's Manage feeds positive paired with its Add feed negative, with mutation (c). `reload-app` and `logout` are covered by the arrival rule and by mutation (c) only, and step 6 states that limit rather than claiming a leg |

## Risks

**Open question 2 in the spec is still open, and it is one expression wide.** The spec commits to the
CURRENT scope's count (`scopeUnread`), on the reasoning that the strip names the scope and the number
should describe what it names. Nick's original capture read "All (n)", which could also be read as
"always the All total". Owner: Nick, revisitable at review or after living with it. The change would
be `scopeUnread` vs `totalUnread` plus the gate assertion, so it is cheap to reverse; **do not
pre-emptively build both.**

**`gate-feed-health.mjs` asserts the strip label exactly.** Putting the count inside
`scope-strip-label` would red it, and the temptation is to "just update" that assertion. It must pass
UNMODIFIED. If it reds, the count went in the wrong element.

**A full-suite run against the wrong database or the wrong port.** Set `MONGODB_URL` explicitly on
every run, use `localhost` rather than `127.0.0.1` (the dev server binds IPv6-only), and prove the
port-3000 listener is this worktree's detached server by walking the parent chain. A green suite on
the wrong port and database looks exactly like a correct one.

**AC 25's mutation-test rollup is a documentation check, not a code check.** It is the one item here
that no command can prove, and the failure mode is a phase that ran its mutations and never wrote them
down. Read all six earlier execution logs, and this file's own, since AC 30's three mutations are
recorded here.

**`scripts/gate-sidebar.mjs` is an EXISTING gate carrying committed phase 4 assertions, and this phase
must add to it without touching them.** Phase 4's five `selectionCloses` legs are final:

```
'selecting Recently read on mobile closes the drawer and moves focus into the history list'
'selecting Outbox on mobile closes the drawer and moves focus into the outbox list'
'selecting All on mobile closes the drawer and moves focus into the unread list'
'selecting a folder on mobile closes the drawer and moves focus into the scoped list'
'selecting a feed on mobile moves focus into the scoped list'
```

So are the `open-feed` positive
(`'choosing Open feed in the feed kebab closes the drawer and moves focus into the unread list'`), the
`rename-feed` negative that pairs with it, and the AC 17 fallback leg. **A phase 7 diff that modifies
any of them is a defect, not a correction**, and the temptation is real, because the new legs sit in
the same block and share the same helpers. The mitigation is the diff review named in step 6, not
recollection. `_overview.md` → "Cross-phase facts" → item 3 carries the same rule from outside this
file.

**The two footer host rows get no gate leg at all, and that is the honest limit.** `reload-app`
replaces the document and `logout` signs out, so activating either destroys the page under test and
takes the rest of the block with it. AC 30 states this and claims no coverage for them; **this plan
must not promise any either.** Their classification rests on the arrival rule and on step 7's mutation
(c), which proves the wiring is per item. Adding a leg for them is not the fix; it would end the block
early and silently drop the assertions after it.

**`manage-feeds-panel` and `account-panel` each appear TWICE in their own file, and wiring the wrong
occurrence is the available mistake.** `ManageFeedsPanel.tsx` returns a `<div>` from its
`if (embedded)` branch and a `<main>` after it, both carrying `data-testid="manage-feeds-panel"`;
`AccountPanel.tsx` has the same shape for `account-panel` (both verified 2026-08-27). The target is the
EMBEDDED `<div>` in each case, because that is what fills the reader's main pane behind the drawer. The
`<main>` forms serve `/feeds` and `/account`, where no drawer exists. **The failure is silent**: a
`tabIndex={-1}` on the wrong one typechecks, ships, and leaves the gate leg reding on its focus term
with no hint of the cause. `settings-panel` occurs once and carries no such hazard.

**`ReaderSidebar.tsx` and `adapter.ts` are shared, so the blast radius is measured rather than
reasoned about.** Phase 4 was bitten here: a change made for `/reader` shipped to `/demo` in the same
commit, nothing warned, and two gates were missing from the verification list. The sweep was redone for
this phase at commit `39fb36b`, by enumerating every gate in `scripts/` that references one of the
three closer testids or `add-feed-button` and cross-referencing the viewport widths each one sets:

```
gate-demo-shell.mjs        1440   asserts the ABSENCE of all six host testids on /demo
gate-mobile.mjs             375   add-feed-button only, which is not a closer
gate-capture-migration.mjs 1280   nav-settings, above the css md
gate-feed-health.mjs       1280   manage-feeds-link, above the css md
gate-manage-feeds.mjs      1280   manage-feeds-link, above the css md
gate-reddit-add-notice.mjs 1280   add-feed-button, above the css md
gate-reddit-manage-state.mjs 1280 manage-feeds-link, above the css md
gate-reddit-refresh-notice.mjs 1280 manage-feeds-link, above the css md
gate-account-prefs.mjs      default   nav-account, Playwright default width, above the css md
gate-analytics.mjs          default   add-feed-button, above the css md
gate-feeds-add.mjs          default   manage-feeds-link and add-feed-button, above the css md
gate-token-ux.mjs           default   nav-settings, above the css md
```

**No gate outside `gate-sidebar.mjs` activates a closer below the css md**, so this phase's own gate is
the only one that can observe the new close. `gate-demo-shell.mjs` is on the verification list anyway,
because it is the gate that pins `/demo` supplying no host nav items, and `adapter.ts` is the shared
module both routes read. **Redo this sweep, do not trust the block above, if the implementation adds a
fourth closer or moves a testid.** Its value is the method and the ruled-out entries, not the list.

## Verification checklist

- [ ] `All (n)` renders in the scope strip, and `<name> (n)` under a feed or folder scope
- [ ] At zero unread the suffix is omitted
- [ ] The count is in `data-testid="scope-strip-count"`, a sibling of `scope-strip-label`
- [ ] `gate-feed-health.mjs` passes UNMODIFIED (`git diff --stat scripts/gate-feed-health.mjs` is empty)
- [ ] The ribbon count equals the sidebar's count for the current scope, under a fixture seeding more unread items than the river's cap
- [ ] `scripts/gate-ribbon.mjs` parses `RIVER_LIMIT` out of `src/lib/unreadSummary.ts` rather than transcribing it, and asserts the parse
- [ ] The gate measures the real `/app-reader/unread` list size and asserts it is strictly smaller than the unread count on screen, before the AC 23 assertion runs
- [ ] Marking a row read decrements the ribbon count WHILE the mark POST is still held open, and the held request then completes
- [ ] The sidebar badge moves with the ribbon on both the mark and the Undo, so the two are still one number
- [ ] The Undo assertion requires the ROUND TRIP, down and then back up, not a before-and-after comparison
- [ ] Leg 2's Undo is the auto-read row's own `undo` control, never the swipe's, whose handler refetches through `loadUnread()`
- [ ] The context sets `serviceWorkers: 'block'`, and completion is watched by a `requestfinished` listener rather than by `route.continue()`
- [ ] No reload and no navigation across either leg, proved by the in-page sentinel, the main-frame navigation counter and the URL comparison
- [ ] Step 2 changed no product code, and that is recorded rather than read as a skipped step
- [ ] Both ribbon mutation tests performed, each with its red run recorded in the execution log
- [ ] Manage feeds, Settings and Account each close the mobile drawer, and `document.activeElement` lands on `manage-feeds-panel`, `settings-panel` and `account-panel` respectively
- [ ] Add feed leaves the drawer open for the full `SELECTION_CLOSE_WINDOW_MS`, and `add-feed-dialog` is present, proving the row ran
- [ ] The Add feed negative dismisses its dialog, so the AC 17 fallback leg still runs last against an ordinary page
- [ ] `arrivesAt` is set on exactly the `manage-feeds`, `settings` and `account` entries of `hostNavItems`, and on none of `add-feed`, `reload-app`, `logout`
- [ ] `HostNavRow` reads `item.arrivesAt` and switches on no key name
- [ ] The resolver queries `wrapperRef`, never `document`
- [ ] `SharedView` and `SELECTION_TARGET_TESTID` are unchanged, and `src/components/ui/sidebar.tsx` is untouched by this phase
- [ ] `tabIndex={-1}` sits on the EMBEDDED `<div>` in `ManageFeedsPanel.tsx` and `AccountPanel.tsx`, not on the standalone `<main>` in either
- [ ] `tabIndex={-1}` sits on the `settings-panel` `<div>` in `reader.tsx`, and it STAYS there even though the mutation against it is inert, because Chrome's free focusability for that container is contingent on its content overflowing
- [ ] `git diff scripts/gate-sidebar.mjs` modifies no phase 4 assertion string; the new legs are additions
- [ ] `grep -c "THE HOST ROWS ARE A KNOWN GAP" src/app/_frontend/reader/ReaderSidebar.tsx` returns `0`
- [ ] `gate-sidebar.mjs` prints `all assertions passed`, run with no `MONGODB_URL` and with the exit code captured directly
- [ ] `gate-a11y.mjs` and `gate-demo-shell.mjs` green, the a11y one because three elements gain a `tabIndex` and two deliberately do not, the demo one because `adapter.ts` changed and it pins the absence of host nav rows on `/demo`
- [ ] All three AC 30 mutation tests performed, each with its red run recorded in the execution log, and mutation (c) redded BOTH halves of its pair
- [ ] Mutation (b) was applied to the ACCOUNT panel container, not the settings one, and redded on the `onRegion` term with `onBody` true while the drawer went
- [ ] `scripts/gate-reader-timings.json` holds an entry for every gate this epic added or rewrote, from a full-suite run
- [ ] `pnpm gate:reader`, `pnpm test`, `pnpm typecheck` all pass
- [ ] Every mutation test named across ACs 7, 9, 11, 12, 13, 14, 15, 16, 18, 19, 20, 21, 22, 23, 24, 26, 28 and 30 has a recorded red run in its own phase's execution log
- [ ] No spec acceptance criterion is left open by this phase
- [ ] Every commit subject on this phase opens with an RVBD key and mentions no assistant

## Execution log

### 2026-08-27 — Step 1, the scope strip count (AC 23)

`ReaderScopeStrip` gained an optional `unread` prop defaulted to zero, rendered as a sibling
`data-testid="scope-strip-count"` between `scope-strip-label` and the failing mark. `reader.tsx` passes
`scopeUnread()` at the single call site. The prop is OPTIONAL rather than required because `demo.tsx` is
a second call site outside this step's write scope, and a required prop would fail the typecheck there.

`scripts/gate-ribbon.mjs` is new. `scripts/gate-reader-suite.mjs` discovers members by reading
`scripts/`, confirmed by `node scripts/gate-reader-suite.mjs --list`, so it needed no registration.

**PLAN DRIFT, found before the gate was written, escalated, and corrected on Nick's decision.** Step 1
originally required a fixture holding read and unread items "so the unread count and the item count
differ". That reason is false: `computeUnreadSummary` excludes a read item from the LIST as well as
from the count, through an `id: { not_in: actedItemIds }` clause that appears in both the list `find`
and the per-feed `count`, so below the cap the two numbers are equal by construction and mutation 1
would have passed. The separating mechanism is `listLimit`, which bounds the list query while the
count queries carry no limit. The gate therefore parses the cap out of `src/lib/unreadSummary.ts` with
an asserted regex, seeds an over-cap fixture, and MEASURES the real `/app-reader/unread` response size
so its precondition is proved rather than assumed. AC 23 and steps 1 and 3 were corrected to say this,
and the correction was reviewed and approved.

Evidence: `pnpm typecheck` exit 0; `pnpm test` exit 0; `node scripts/gate-ribbon.mjs` exit 0, all
assertions passed, including `'the scope strip count equals the sidebar's count for the current
scope'` verbatim. `git diff --stat scripts/gate-feed-health.mjs` empty and
`node scripts/gate-feed-health.mjs` exit 0, so the label assertion this step was warned about still
passes UNMODIFIED.

### 2026-08-27 — Step 2, the count is live (AC 24)

**This step verified and built nothing, and that is the result rather than a skip.** Both gate legs
were written first and run against the unchanged build, and every AC 24 assertion passed on that first
run. Step 1 wired the strip to `scopeUnread()`, and `adjustUnreadCount` already writes both halves
that expression reads, `setFolders` for the per-feed and per-folder counts and `setTotalUnread` for
All, so the ribbon follows the badge with no second patch. `src/app/_frontend/reader.tsx` carries only
its step 1 diff, verified by `git diff --stat`.

**A vacuous assertion was found in this step's own leg and made a test case.** Under mutation 2 the
leg `'AC 24: Undo restores the ribbon count'` stayed GREEN, because "the count after Undo equals the
count before the mark" is trivially true of a count that never moves. Requiring the round trip, down
and then back up, turned the same mutation from six red assertions to seven.

Evidence: `pnpm typecheck` exit 0; `pnpm test` exit 0; `node scripts/gate-ribbon.mjs` exit 0 on the
restored tree. Fixture residue after the final run: zero items, zero users, zero feeds. Cleanup moved
into a `finally` after an observation run piped into `head` was killed by SIGPIPE before its cleanup
and left rows behind.

### 2026-08-27 — Step 3, the ribbon mutation tests (`Files touched: none`)

Both mutations were run FRESH against the current tree, one at a time in the foreground, sharing a
two-line anchor whose helper refused to apply unless the occurrence count was exactly one. Each anchor
was dry-run first and each file was restored from a copy taken aside, never with `git checkout`, with
`md5 -q` confirming the file returned to its pristine checksum after every application. The gate's own
checksum was identical before and after, so both mutations ran against one unchanged gate.

**Mutation 1**, rendering the visible items' length instead of `scopeUnread`: exit 1, seven assertions
red, including `'the scope strip count equals the sidebar's count for the current scope'`, which is
the assertion this mutation is assigned. It redded by the gate's overshoot constant, which is the
margin the over-cap fixture exists to create.

**Mutation 2**, rendering the count from the initial bootstrap value only: exit 1, seven assertions
red, including `'AC 24: marking a row read decrements the ribbon count while the mark request is still
open'`, which is the assertion this mutation is assigned. The AC 23 leg correctly PASSED here, because
a bootstrap value is the right number at load and only goes wrong once something moves.

**One limit recorded rather than left to be rediscovered.** Under mutation 1 the manual-mark decrement
leg still passed, because a manual mark removes the row so the visible items' length falls by one too,
and that leg cannot tell the two sources apart on its own. The AC 23 leg is what separates them, which
is why the plan assigns mutation 1 to that assertion and not to a step 2 one.

Final clean run: `node scripts/gate-ribbon.mjs` exit 0, zero failures. `git status --porcelain`
confirmed nothing was left modified.

### 2026-08-27 — Step 4, the arrival region on the host nav item (AC 30)

`HostNavItem` in `adapter.ts` gained `arrivesAt?: string`. `HostNavRow` in `ReaderSidebar.tsx` now takes
`wrapperRef` and `closeMobileForSelection` from `useSidebar()` and renders an `onClick` that calls the
host's `onClick`, returns early unless `arrivesAt` is set, then calls `closeMobileForSelection` with a
resolver querying `wrapperRef.current`. `SharedView`, `SELECTION_TARGET_TESTID`, `closeDrawerInto` and
`src/components/ui/sidebar.tsx` are all unchanged.

The context is read inside `HostNavRow` rather than threaded down as a prop from `ReaderSidebar`. The
plan left the shape open; this one keeps the component self-contained and adds no member to
`ReaderSidebarProps`.

Evidence: `pnpm typecheck` exit 0; `pnpm test` exit 0, 1195 tests; `closeMobileForSelection` in
`ReaderSidebar.tsx` rose from 3 occurrences to 7; `grep -n "arrivesAt" src/app/_frontend/reader.tsx`
lists exactly three entries and no others; `grep -c "THE HOST ROWS ARE A KNOWN GAP"` returns 0, was 1;
`git diff --stat src/components/ui/sidebar.tsx` empty; `node scripts/gate-module-boundary.mjs` exit 0
with all 22 modules measured; `pnpm build` exit 0.

`/demo` needs no edit, confirmed rather than assumed: `readerFixtureAdapter.ts` sets `hostNavItems: []`
and `readerFixtureAdapter.test.ts` asserts it, so `HostNavRow` never executes on that route.

### 2026-08-27 — Step 5, the three panel containers become focusable (AC 30)

`tabIndex={-1}` added to the embedded `<div>` in `ManageFeedsPanel`, the embedded `<div>` in
`AccountPanel`, and the `view === 'settings'` `<div>` in `reader.tsx`.

**The double-testid hazard was resolved by reading, not by reasoning, with two independent
discriminators per file.** In each panel file the target sits INSIDE the `if (embedded)` block AND is a
`<div>` rather than the `<main>` that follows it. Both standalone `<main>` forms were confirmed still
bare afterwards.

Evidence: `pnpm typecheck` exit 0; `pnpm test` exit 0; `node scripts/gate-a11y.mjs` exit 0;
`grep -n tabIndex` returns exactly one hit per panel file, on the embedded form;
`node scripts/gate-module-boundary.mjs` exit 0; `pnpm build` exit 0.

**`gate-a11y.mjs` green is a REGRESSION CHECK here and not proof of this step.** It visits `/reader`,
`/feeds`, `/account` and `/login` at their default states and never switches `reader.tsx`'s internal
`view`, so none of the three embedded panels rendered during its run. Step 6's focus assertions are the
real oracle. This was raised as an advisory during review-plan and is recorded in
`docs/review-findings.md`.

The panel comments were reworded after a first pass so that the token `tabIndex` appears only on the
attribute line. The literal `grep -n tabIndex` check otherwise returned four lines per file and could
no longer be read at a glance. A verification check a reader has to parse comments to interpret is a
check that stops being run.

### 2026-08-27 — Step 6, the gate legs (AC 30)

`scripts/gate-sidebar.mjs`: **+114 lines, minus 0**. One insertion point, between the `rename-feed`
negative's closing brace and the AC 17 fallback comment, exactly where `_overview.md`'s cross-phase
fact 3 places phase 7's legs.

**Phase 4's legs are provably untouched, and the proof is stronger than reading assertion strings.**
Filtering the diff to changed lines and selecting removals returns NOTHING: 0 removed, 114 added. No
phase 4 line was removed or modified, so none could have changed. `scripts/gate-keyboard.mjs` does not
appear in `git status` at all.

Assertion counts: `assert(` call sites 67 to 70; runtime assertions in a full run 77 to 86. The nine new
runtime assertions were verified by grepping the run log for their exact messages, so the arithmetic is
measured rather than inferred.

**A cross-leg coupling was found that the plan did not name.** The three positives leave the reader on
the Account panel, where phase 4 left it on the unread river, and the AC 17 fallback leg that runs last
parks focus on "the first visible main-pane control it finds". Handing it a different pane would have
changed what that leg measures without touching a line of it. The negative's cleanup therefore also
restores the unread view and asserts the state it hands onward, under the name
`'cleanup: the AC 30 block hands the fallback leg an ordinary closed-drawer reader'`. The fallback leg
then passed with its expected value, `resting on sidebar-toggle`.

Evidence: `node scripts/gate-sidebar.mjs` exit 0, 86 ok, 0 FAIL, run TWICE. A single green run cannot
distinguish a correct gate from warm-server luck, and this is the phase's only oracle. Also
`node scripts/gate-demo-shell.mjs` exit 0, `node scripts/gate-a11y.mjs` exit 0, `pnpm typecheck` exit 0,
`pnpm test` exit 0. `MONGODB_URL` absent on every gate run.

### 2026-08-27 — Step 7, the AC 30 mutation tests (`Files touched: none`)

Every mutation started from a pristine copy rather than from the current file, so none could stack on
another. Every restore came from that copy, never `git checkout`, and every restore was verified with
`md5 -q`. All runs were foreground, one at a time, `MONGODB_URL` absent, exit codes captured directly.
No run showed the many-timed-out-clicks signature of a dev-server overlay.

**Mutation (a)**, dropping `arrivesAt` from the `settings` entry: exit 1, 85 ok, **1 FAIL**, and it is
the named assertion. It redded on the **`drawerGone`** term, with the view still switched and focus
still on the tapped row. No collateral.

**Mutation (b) AS ORIGINALLY WRITTEN WAS INERT, and that is this phase's most valuable finding.**
Deleting `tabIndex={-1}` from the SETTINGS panel left the gate green at exit 0, 86 ok, 0 FAIL, with the
Settings leg reporting focus resting on `settings-panel` exactly as on a clean run. **Chrome makes a
scroll container keyboard-focusable with no `tabindex`**, and `settings-panel` is the only one of the
three arrival regions whose `overflow-auto` sits on the container the gate focuses. This was not
reasoned: an isolated probe in the same Chromium, outside the reader entirely, measured that an
`overflow:auto` container with overflowing content is focusable without the attribute, an
`overflow:visible` container is not however tall its content, an `overflow:auto` container whose content
FITS is not, and a `tabindex="-1"` container is focusable either way.

The same mutation on `account-panel`, a non-scroller, redded correctly: exit 1, 85 ok, 1 FAIL, on the
**`onRegion`** term with `onBody` true and the drawer GONE. That is a different term from mutation (a)'s,
which is what proves the close half and the focus half are genuinely separable rather than one claim
wearing two names. **Nick's decision, 2026-08-27: mutation (b) targets the account panel and that run is
its evidence, with no rerun.** AC 30 and step 7 were corrected accordingly.

**The attribute STAYS on the settings panel.** The probe's third row is the argument: the free
focusability is contingent on the content overflowing at that viewport and on the engine, while the
attribute is not. Deleting it would plant a latent defect the gate cannot see.

**Mutation (c)**, moving `arrivesAt` off `manage-feeds` onto `add-feed`: exit 1, 84 ok, **2 FAIL**, BOTH
halves of the pair, with no collateral. The diff and a key grep confirm the wiring MOVED rather than
being deleted.

**(c) settled the open question step 6 refused to claim.** The negative redded reporting
`closed within 5000ms true`, which means the inverted wait OBSERVED the close rather than sampling
before it arrived. The Add feed negative waits out the full window and does not repeat phase 4's defect,
where a negative sampled inside the Sheet's exit animation and stayed green on a build that closed the
drawer. Its `dialog 1` term held at the same time, so it still proves the row ran.

Final clean run: `node scripts/gate-sidebar.mjs` exit 0, 86 ok, 0 FAIL. Both mutated files restored to
their original checksums, verified by `md5 -q` and by `diff` against the pristine copies.

### 2026-08-27 — A CORRECTION TO PHASES 5 AND 6, found by this phase's close-out run

**`gate-optimistic-sources.mjs` had been RED on this branch since phase 5, and nothing caught it for two
phases.** `origin/main` was clean. Phase 5's `b4544e0` produced two offenders, `e61c296` a third, and
phase 6's `034f761` took it to six. It survived the merge with main. AC 25's close-out suite run is what
found it, which is the last possible moment.

**No correctness bug.** The invariant was never violated. `listGenRef` marks FOREIGN writers, and
`restoreRemovedRow` returns the list unchanged when `listReplaced` is true, so a mutation that bumped
the generation on its own removal would make its own rollback decline and the row would never come
back. Phase 5 inserted `advanceSelectionPastRemoved(itemId)` and its comment BETWEEN each marker and its
`setItems`, pushing the marker outside the gate's deliberate two-line adjacency window. The two
retirement writers are genuinely exempt, because `isRetirable` refuses any candidate whose `settledAt`
is null, so a retirement pass cannot race a live mutation. One reported offender was a JSDoc line
containing the text `setItems(`, which is a defect in the gate's matcher.

**The cheap fix was rejected.** Adding `advanceSelectionPastRemoved(itemId)` as an exemption marker
would have gone green, but that string means "a mark removed a row" rather than "the generation was
captured", so a future removal path calling it without capturing the generation would have been
silently excused and the gate would then have hidden a real bug. Widening the adjacency window was
rejected for the same reason, since it weakens every site at once. **Adjacency was restored by moving
product statements instead**, and at two of the three sites only a comment moved, so behaviour
preservation is not an argument but the absence of a change.

Evidence: `node scripts/gate-optimistic-sources.mjs` exit 0, was exit 1. Three mutation controls all
went red: deleting a real bump from a non-exempt writer, adding a new unmarked writer, and a real writer
on a line containing an asterisk elsewhere (proving the new comment exclusion does not swallow it).
`pnpm typecheck`, `pnpm test`, `pnpm build`, `gate-module-boundary.mjs`, `gate-retirement.mjs`,
`gate-keyboard.mjs` and `gate-sidebar.mjs` all exit 0 afterwards, which is what proves the reorderings
changed no behaviour. `git diff --stat scripts/gate-keyboard.mjs` empty.

**The root cause was closed too: that gate now runs in CI.** It needed TWO changes, because
`fetch-depth: 0` alone is not enough. `actions/checkout@v4`'s refspec writes only remote-tracking refs
and creates a local branch for the checked-out ref alone, so `refs/heads/main` never exists in CI and a
bare `main` fails to resolve even at full depth. Measured in a faithful checkout simulation:
`merge-base main` exit 128, `merge-base origin/main` exit 0. The gate now resolves its base from `main`
or `origin/main`, whichever exists, and **fails loudly when neither does**, proved by a negative control
in a clone with both refs deleted. `.github/workflows/ci.yml` gains `fetch-depth: 0` and the gate step,
21 additions and 0 removals, YAML validated by a parser rather than by eye.

### 2026-08-27 — Step 8, timings from a full-suite run (AC 25)

**Three suite runs were needed and the reasons are worth keeping.**

**Run 1: exit 1, 71 of 74.** Three failures. `gate-analytics.mjs` and `gate-optimistic-save.mjs` both
failed because this lane's database had never been seeded with blog posts or marketing pages, and
because the worktree has no `.env`, so `disabled: !clientId` in `src/lib/op.ts` held every beacon.
`gate-optimistic-sources.mjs` was the two-phase-old regression recorded above.

**A safety finding stopped the obvious fix.** Setting `VITE_OPENPANEL_CLIENT_ID` with the real API URL
would have armed beacons app-wide, and only 2 of the 74 members intercept the `/track` route, so the
other 72 would have posted test traffic into the production OpenPanel instance for the length of the
run. `gate-demo.mjs`'s own comment records that happening before. **The destination was neutralised
instead of trusting every caller:** `VITE_OPENPANEL_API_URL` points at `http://127.0.0.1:9/api`, a
discard port. Every assertion stays meaningful because the gate's origin check is self-consistent
against whatever the variable holds, and no gate asserts the literal host. Beacons were observed landing
on `127.0.0.1:9`, so they fire and nothing leaves the machine.

**Run 2: exit 1, 73 of 74.** Every run 1 failure was fixed. The single failure was
`gate-manage-feeds.mjs` on a `vite-error-overlay` intercepting pointer events, confirmed as a transient
rather than assumed: the gate passed 5 of 5 standalone with zero overlays. **The suite is right to fail
on a flake**, because a flaky run's durations are not the gates' real cost.

**Run 3: exit 0, 74 of 74, 53.4 min, and the suite wrote the timings itself.** Its only variable was
time; nothing was restarted, reseeded or edited between runs 2 and 3.

**The timings, written by the suite and hand-edited in no respect.** All seven target gates land inside
the spread of the two earlier runs, so no value is anomalous. `gate-sidebar.mjs` more than doubled from
its previous recorded value, exactly as the plan predicted, because the Add feed negative spends a full
`SELECTION_CLOSE_WINDOW_MS` on every clean run and this phase added three legs plus three presence
assertions. `gate-retirement.mjs` carries its two real 30-second dwells, which the plan requires and
which shortening would misbudget the suite. The file's hand-authored keys survived, and
`gate-demo-shell.mjs` gained a measured entry where its provenance note said it had never been measured.

**The RVBD-99 presence assertion landed here** (Nick, 2026-08-27, folded in rather than left in the
backlog). `gate-sidebar.mjs` now asserts all three arrival regions declare `tabindex="-1"`. Its mutation
contrast is the point: deleting the attribute from the settings panel reds the NEW assertion while the
behavioural focus leg stays GREEN, demonstrating it covers what the focus legs provably cannot on that
one scroll container. Baseline 89 ok, mutated 88 ok with exactly one failure. Filtered diff on
`gate-sidebar.mjs`: 0 removals, so phase 4's legs remain untouched.

**Method note worth more than the result.** `curl | grep` reported zero blog links after the seed, which
would have meant the seed failed. A real browser check found seven hits from the same regex on the same
raw HTML. The tool lied, not the seed, and the standing rule about verifying a rendered page in a real
browser caught a false NEGATIVE this time rather than a false positive.

### 2026-08-27 — Step 9, the epic close-out rollup (AC 25)

**`pnpm gate:reader`** exit 0, 74 of 74, 53.4 min, recorded above under step 8.

**`pnpm typecheck`** exit 0. **`pnpm test`** exit 0, 81 files, 1195 tests.

**The mutation rollup, audited by reading all seven phase files rather than by remembering**, which is what
the criterion demands. **The spec names 24 mutation tests across AC 25's list, and 23 have a recorded red
run** with a named failing assertion and a captured exit code, in the execution log of the phase that
owns them. AC 17 correctly names none, so its absence from the rollup list is right rather than a gap;
its coverage is AC 18's mutation. AC 29 states no mutation exists and phase 1 recorded that as a stated
decision rather than an omission.

**One item did not hold, and it was documentary rather than engineering.** AC 26 named a mutation that
CANNOT RED ANYTHING: skipping the `existingSave` lookup sends every save down `create`, the unique
`(user, item)` index rejects the second one, and the route's own `catch` re-finds and updates with
`keepFilename` closing over the current request's `why`, so both the count-one and second-why-line
assertions stay green. Phase 2 discovered this during implementation, ran a working substitute (freezing
`why` and `renderedMarkdown` in `keepFilename`, which redded `AC 26 second-why-line`), and recorded the
supersession **only in its own plan**. The spec was never amended. **This is the mirror of the failure AC
25 exists to catch: not a missing run, but a run that outran its criterion.** AC 26 was corrected to name
the substitute, and nothing was re-executed.

**A second ambiguity was settled rather than left.** AC 15 cited a `/demo` assertion and then required
"the anchored assertion" to red, while its own body required that same demo assertion to keep passing. A
single sentence cannot require one assertion both to pass and to red, and `demo.tsx` imports nothing from
`./reader`, so a `reader.tsx` mutation can never reach a demo assertion at all. AC 15 now names the
reader-side twin in `gate-keyboard.mjs` as the mutation target and the demo assertion as a regression
check. **The general rule is now stated in the criterion**, because this was the second occurrence in this
epic: a `/demo` assertion is available as a regression check and never as a mutation target for
`reader.tsx`.

**Thirteen recorded mutations are not named by any criterion.** They are extra coverage rather than a
defect, and reflecting them back into criteria is a separate decision that was deliberately not taken
here. Phase 6's mutations 9a and 9b are the notable pair: they cover a two-site rule no AC names, and a
review round forced the second site.

**Open question 1 is ANSWERED.** Production, read directly over Tailscale on 2026-08-27: 1 user in total,
**0 holding `layout: "article"`**. The record lives in AC 27, which owns the production procedure. A zero
count makes AC 27's pre-deploy migration run a confirmation rather than a repair, and it changes nothing
about the procedure, since the script is idempotent and the release-half query is unchanged.

**A navigation hazard, recorded for anyone repeating this audit.** The spec's phase headings and the plan
file numbers DIVERGE from phase 4 onward. The spec's "Phase 4" section holds ACs 13 to 19 and 30, split
across plan files phase 4 (17, 18, 19), phase 5 (13 to 16) and phase 7 (30); its "Phase 5" section holds
ACs 20 to 25 and 28, split across phase 6 and phase 7. An AC's record is NOT in the plan file whose
number matches its spec section.

## Review log

2026-08-27 — approved — 0 blocking / 1 advisory (just-in-time review immediately before implementation, round 1)
2026-08-27 — approved — 0 blocking / 2 advisory (review-code over the phase 7 range, 2 rounds)
