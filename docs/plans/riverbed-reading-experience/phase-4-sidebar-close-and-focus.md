---
title: Phase 4 — sidebar drawer close and focus restore (RVBD-15, RVBD-14)
status: approved
jira: RVBD-85
spec: ../../specs/riverbed-reading-experience.md
phase: 4
created: 2026-08-21
updated: 2026-08-26
---

# Phase 4 — sidebar drawer close and focus restore (RVBD-15, RVBD-14)

Two sidebar defects that share one gate and one file pair. On mobile the drawer stays open after a
selection, hiding the list the selection just asked for. And when a viewport widen past the md
breakpoint unmounts the drawer, focus lands on the sidebar toggle rather than back where the reader
was reading.

**The two are coupled through focus and that coupling is the whole design problem.** Both are closes
of the same drawer, and each wants focus somewhere different. The spec resolves it by intent: a
selection-driven close moves focus INTO the newly scoped list, because the selection expresses "take
me there"; every other close (md widen, Esc, the scrim) restores the captured opener. The selection
path must suppress the opener restore so the two never fight over one close.

**This file is deliberately coarser than phases 1 and 2** and gets its own just-in-time `review-plan`
pass immediately before implementation.

Closes child issues: **RVBD-15**, **RVBD-14**.

## AC ledger

**Closes in this phase:** AC 17, AC 18, AC 19.

**Closed already:** AC 1, 2, 3, 27 (pre-deploy half), 29 (phase 1); AC 5, 6, 7, 8, 9, 26 (phase 2);
AC 10, 11, 12 (phase 3).

**Open for later phases:** AC 13, 14, 15, 16 (phase 5); AC 20, 21, 22, 28 (phase 6); AC 23, 24, 25
(phase 7).

## Steps

### Step 1 — Read the two existing widen-focus assertions before changing anything

`scripts/gate-sidebar.mjs` carries **two** assertions about focus after a widen past md, not one, and
AC 18 names only the second:

- one asserting `after.onTrigger && !after.onBody` with the message
  `'growing past the css md returns focus to the toggle, not body …'`;
- the AC 18 one, asserting `rested.onTrigger && !rested.onBody` with the message
  `'widening past md after a keyboard open lands focus on the toggle, not body (trigger …, body …, pre-open element …)'`,
  whose comment records the pre-open element being discarded as a real, unfixed gap and which reports
  `onProbe` without asserting it.

**Confirm and record** what opened the drawer in the first case, by reading the md-crossing block in
`scripts/gate-sidebar.mjs`. The expected reading, stated so the step is a check and not an open
question: that block opens the drawer by clicking `[data-testid="sidebar-toggle"]` with a real mouse
click, and Chromium focuses a `<button>` on mousedown, so the opener `onOpenAutoFocus` captures is the
toggle itself. The `bigPage.focus('[data-testid="add-feed-button"]')` that follows moves focus INSIDE
the already-open drawer and cannot change a capture that has already happened. On that reading AC 17's
opener restore returns focus to the toggle, and `'growing past the css md returns focus to the toggle,
not body …'` keeps passing unchanged.

Check that against the file, not against this paragraph. If the opener is anything else, that
assertion inverts too and this phase owns that rewrite as well.

**This step writes nothing.** Its output is a written finding in the execution log naming which of the
two assertions change and why, before any code moves. Getting this wrong is how a "documented gap"
assertion gets silently reverted instead of deliberately rewritten.

**Files touched:** none

### Step 2 — Capture the opener and restore it on a non-selection close (AC 17)

The mobile `SheetContent` in `src/components/ui/sidebar.tsx` has no `onOpenAutoFocus` and no
`onCloseAutoFocus` at the phase's starting point (`grep -rn "onCloseAutoFocus"
src/components/ui/sidebar.tsx` returned nothing on 2026-08-21, and returns hits once step 2 lands).
It gains both:

- **`onOpenAutoFocus`** captures `document.activeElement` as the opener. It fires BEFORE focus moves,
  so the opener is still current there. An effect will not do: child effects run first and focus has
  already moved by then. `document.body` counts as "no opener".
- **`onCloseAutoFocus`** prevents Radix's default and then walks a fixed chain. The chain is spelled
  out below rather than left as "the first VISIBLE candidate", because two materially different
  implementations satisfy that phrase and one of them reintroduces the `<body>` drop this phase
  exists to close.

**The chain, in order** (Nick's decision, 2026-08-26):

1. **The captured opener**, when it is still connected to the document (`isConnected`) and visible.
2. **Otherwise the sidebar trigger.**
3. **Otherwise nothing.** Focus no element and let Radix's suppressed default stand. There is no
   fourth link, and in particular no walk over the drawer's own contents.

Link 2 uses the mechanism the md-widen effect in `src/components/ui/sidebar.tsx` already uses, not a
second one written beside it. **Two properties of that query are load-bearing and both must be
carried over: it reads `[data-sidebar="trigger"]` through `wrapperRef`, this provider's own wrapper,
rather than through `document`, and it accepts the result only when `offsetParent !== null`.** The
scoping is not defensive habit: that effect's own comment already records the reason, that a
document-wide query takes the first trigger anywhere in the page, so a second mounted provider sends
focus to the wrong shell. This chain reuses that finding as settled precedent; do not re-derive it and
do not narrow it to `document.querySelector`.

The visibility test is what links 1 and 2 share, and it is load-bearing on both: `.focus()` on a
`display: none` element is a silent no-op, so an invisible opener or an invisible trigger would drop
focus to `<body>` with nothing thrown and nothing logged.

**Link 2 is the trigger and NOT the scoped list, deliberately.** A non-selection close must not behave
like a selection close. AC 19 separates the two by intent, and a fallback that landed in the scoped
list would announce "take me there" on an Esc, a scrim tap or a viewport widen, which is the one
separation this phase is being built to hold.

**A `DialogTrigger` is explicitly not the fix.** It returns focus to the trigger, which is the
behaviour being replaced.

**The md-widen effect stays, and its comment is corrected** (Nick's decision, 2026-08-26). This is a
sub-task of this step, not a follow-up:

- **The effect and its `restoreFrame` frame both stay.** Deleting either is wrong for a reason
  unrelated to focus: the same effect clears the stale flag with `setOpenMobile(false)`, a separate
  job, and that clearing is what stops the drawer re-opening unbidden on the way back down the
  breakpoint.
- **Its comment becomes false the moment `onCloseAutoFocus` lands, in the same commit.** The frame
  today asserts `NOTHING ELSE RESTORES FOCUS HERE`, tells the next reader not to delete it as
  redundant, and later says
  `Delete this effect and focus lands on <body> on BOTH the keyboard and pointer paths`. Something
  else now does restore focus on that path. **Rewrite the comment to record the division of labour as
  an ORDERING, not as a conditional.** The frame runs first and on every md-widen close, and it
  focuses the trigger whenever it finds focus on `<body>`, which on that path it does. Radix's later
  `setTimeout(0)` then runs `onCloseAutoFocus`, which moves focus on to the opener, and that is why the
  opener wins. The frame's own `!== document.body` guard does not make it a conditional fallback: at
  the frame's earlier moment nothing has restored focus yet, so the new handler cannot be what
  satisfies that guard. Write it that way and the next reader can predict the transient the Risks
  section names. **The rewritten comment must not carry the "nothing else restores focus here" claim
  in any wording.** Its other claims stay, because they are still true: the cancel-on-unmount-only
  reasoning, and why a `DialogTrigger` does not close the gap.

**Verification:** open the drawer from an in-article element, widen past md, and
`document.activeElement` is that element again; and
`grep -c "NOTHING ELSE RESTORES FOCUS HERE" src/components/ui/sidebar.tsx` returns `0`
(today `1`, checked 2026-08-26).

**Files touched:** `src/components/ui/sidebar.tsx`

### Step 3 — Close the drawer on a selection, and land focus in the scoped list (AC 19)

At the phase's starting point (2026-08-21, before any step here landed)
`src/app/_frontend/reader/ReaderSidebar.tsx` referenced neither `useSidebar` nor `setOpenMobile`. It
gains the `useSidebar` context from `src/components/ui/sidebar.tsx` and closes the drawer from every
SELECTION target, and from those only. **The close and the focus move go through ONE call**, which the
implementation named `closeDrawerInto(view)`; the two are not separate calls at a call site, and step
5's mutation 4 is written against that single call.

**Closes the drawer, SIX call sites:** `data-testid="feed-row"`, `data-testid="folder-row"`,
`data-testid="feed-row-all"`, the Recently read nav item, `data-testid="nav-outbox"`, and
`data-testid="open-feed"`.

**Does NOT close the drawer:** both kebab TRIGGERS (`data-testid="folder-row-menu-trigger"`,
`data-testid="feed-row-menu-trigger"`), every kebab item EXCEPT `open-feed`, rename fields, folder
collapse toggles, Manage feeds and the other `HostNavItem` rows.

**The sixth target is a kebab ITEM, and the test that puts it there is arrival.** `open-feed` sits in
the feed kebab, calls `onSelectScope` and closes into the unread list, because "Open feed" promises
arrival at that feed's river, and on a phone that river is underneath the drawer. Leaving the drawer
up would scope a surface behind a scrim nobody asked to keep, which is the state AC 19 exists to
prevent. **The one-sentence test: an affordance closes the drawer when it promises ARRIVAL somewhere
else, and leaves it open when it acts on the tree in place, because the tree is what the drawer is
already showing.** By that test `rename-feed`, `rename-folder`, `delete-folder`, `move-folder-*`,
`copy-feed-url`, `refresh-feed-row`, `unsubscribe-feed`, `folder-toggle`, `new-folder-button` and
every rename or new-folder input stay open: each one changes the tree, and the reader sees the change
where they already are. Both menu triggers stay open for their own reason, which is not the same one:
**opening a menu is not arriving anywhere.**

Decide any FUTURE call site by that test and by what the affordance means, not by which handler it
uses. `onSelectScope` is not the discriminator: `open-feed` and a plain scope row both call it.

At or above the md breakpoint, a selection changes nothing about sidebar visibility. That falls out of
`setOpenMobile` being inert on the desktop branch rather than out of any guard, which is why step 4
gates it and step 5's mutation 4 has to reach for a close that IS observable above md.

**Focus on a selection-driven close** (Nick's decision, 2026-08-21) moves INTO the newly scoped list,
not to the opener and not to the toggle:

- Scope selections land on `data-testid="unread-list"` in `ReaderItemList.tsx`, which already carries
  `tabIndex={0}` and is already focusable. **Its `tabIndex` is NOT changed.** `-1` would drop the
  reading list from the Tab order and regress a keyboard contract an earlier spec pinned.
- `data-testid="history-list"` (`ReaderHistoryView.tsx`) and `data-testid="outbox-list"`
  (`ReaderOutboxView.tsx`) carry no `tabIndex` today, so both gain `tabIndex={-1}`: programmatically
  focusable without joining the Tab order.

**The selection path suppresses AC 17's opener restore**, so one close never triggers both
destinations. Whatever marks the close as selection-driven must be cleared, or the next
non-selection close inherits the suppression.

**`ReaderSidebar` has TWO callers, so this step changes `/demo` as well as `/reader`.**
`src/app/_frontend/reader.tsx` and `src/app/_frontend/demo.tsx` both render it, and the behaviour
lands on both routes from this one edit. **No `demo.tsx` edit is needed**, and the reason is worth
stating rather than assuming: both callers render `ReaderSidebar` inside `ReaderShell`, which is what
renders the `SidebarProvider`, so `useSidebar` resolves on both routes. That resolution is a runtime
fact and not a compile-time one. `useSidebar` THROWS when there is no provider above it, so a future
caller added outside `ReaderShell` would break on the route with a perfectly green typecheck. Step 5's
gate list is extended for the same reason, and the radius was measured by command rather than reasoned
about.

**Verification:** on a mobile viewport, activating each of the six targets closes the drawer, and
`document.activeElement` is the scoped list region; activating `rename-feed`, a sibling item in the
same kebab as `open-feed`, does not close it; at md and above nothing about sidebar visibility
changes.

**Files touched:** `src/app/_frontend/reader/ReaderSidebar.tsx`,
`src/components/ui/sidebar.tsx`, `src/app/_frontend/reader/ReaderHistoryView.tsx`,
`src/app/_frontend/reader/ReaderOutboxView.tsx`

### Step 4 — Rewrite the `gate-sidebar.mjs` assertions, deliberately (AC 18) and add the new ones (AC 19)

The AC 18 assertion is rewritten to require `rested.onProbe` (the pre-open probe) to hold focus rather
than `rested.onTrigger`. Its attribution comment, which today records the discarded pre-open element
as a real unfixed gap and explains why `onProbe` is reported but not asserted, is replaced by one
recording the fix. Apply the same treatment to the first assertion if step 1 found it inverts.

New assertions at the gate's mobile viewport, per AC 19: one close assertion per selection target, six
of them, one named `'selecting a feed on mobile moves focus into the scoped list'`, and the negative
pair below. That viewport is the big-font block's context, the 1000x840 one launched with
`--blink-settings=defaultFontSize=24`, which is below the css md only because `48rem` resolves against
the browser's default font size.

**The negative's subject is `data-testid="rename-feed"`, and it must be a kebab ITEM.** A negative
written against a kebab TRIGGER proves much less than it looks like it does, because a trigger opening
a menu is a different mechanism from an item running a handler: it would discriminate between a menu
and a row, when the behaviour that now needs proving is per item. `rename-feed` sits in the SAME feed
kebab as `open-feed`, so the two together discriminate between two items in one menu, which is the
real claim. It is chosen over `unsubscribe-feed`, the other candidate, for two reasons: `unsubscribe`
runs immediately with no confirmation and would delete the very feed the positive assertion needs, and
`rename-feed` leaves visible evidence in place (it opens the inline rename input in the row), which
the assertion can require.

Assert the pair, and require both halves:

- the positive, that activating `open-feed` closes the drawer and lands focus in the unread list;
- the negative, that activating `rename-feed` leaves the drawer open AND that the item actually ran,
  proved by the inline rename input appearing. **A bare "the drawer is still open" negative also
  passes when the click never landed at all**, which on a menu item behind a trigger is a live way to
  assert nothing.

**The negative must WAIT for a close that never comes, not sample once.** This is written from a
measured failure, not from caution. The first version waited only for `rename-input` to render and
then read the drawer state immediately, which sampled inside the Sheet's exit animation: on a build
that genuinely closed the drawer it still read "open" and passed. Mutation 6 caught it. The negative
is therefore an INVERTED wait that must time out before it can pass, and both halves of the pair take
their timeout from one `SELECTION_CLOSE_WINDOW_MS` constant in `scripts/gate-sidebar.mjs`, so the
positive's patience and the negative's proof-of-absence can never drift apart. **Do not shorten that
window and do not simplify the inverted wait back into a snapshot read.** The honest cost: a clean run
always spends the full window on this leg, because proving a close did not happen means outlasting the
close that would have.

**AC 19's md-and-above clause gets its own committed assertion**, because at the phase's starting
point nothing in the repo proved it: `grep -n "md and above\|above md" scripts/gate-sidebar.mjs`
returned nothing about a selection on 2026-08-21, before this step's gate edits. The assertion is

```
'selecting a feed at or above md leaves the sidebar visible at an unchanged width'
```

**No new viewport mechanism is needed, and none may be invented.** The gate's main context is already
above md: `browser.newContext({ viewport: { width: 1280, height: 900 } })` at the top of the file runs
at the browser's default font size, where `48rem` is 768px, so 1280 clears the breakpoint by a wide
margin. That context already drives the sidebar (it clicks `[data-testid="feed-row-all"]` and
`[data-testid="nav-outbox"]`) and it already has one subscribed feed, so `[data-testid="feed-row"]` is
present there. The assertion samples the existing `navWidth` helper and the sidebar's visibility
before and after clicking a `[data-testid="feed-row"]`, and requires both unchanged. The `bigPage`
`setViewportSize` calls stay where they are; they belong to the md-crossing legs and are not the
mechanism here.

**Two placement requirements, and they are requirements rather than suggestions**, because step 5's
mutation 4 is only isolated where they hold:

- **The subject is `[data-testid="feed-row"]`, not `feed-row-all`.** **No PRE-EXISTING click in
  `scripts/gate-sidebar.mjs` targets `feed-row`**, which is what lets mutation 4 mutate one call site
  and disturb nothing that was already there. This phase adds exactly two clicks on it, the
  md-and-above block and the mobile `selectionCloses` leg, and both are its own.
  **Do not check that with an anchored grep.** Measured on commit `dc941e3`,
  `grep -c 'feed-row"' scripts/gate-sidebar.mjs` returned `1` while
  `grep -c "feed-row" scripts/gate-sidebar.mjs` returned `11`, because the mobile leg reaches
  the row through `tapInDrawer('feed-row')`, which interpolates the testid instead of quoting it
  inline. A pattern anchored to one syntax cannot see the other, and this lane has now been bitten by
  that twice.
- **The assertion goes AFTER the expand block**, the one ending in
  `'expand: toggle aria-pressed=false'`, so no later assertion in that context reads the desktop
  `open` state that the mutated click would flip.

Assert the subject is really there before clicking it: a `feed-row` sitting inside a collapsed folder
group is present in the DOM and not clickable, and a `count() === 1` precondition would pass straight
through that. Take the precondition as visibility, and expand the containing folder first if the
fixture needs it.

**The AC 17 fallback leg is gated too**, and at the mobile viewport rather than on the md-widen path,
for a reason worth stating: on the md-widen path the restore frame also focuses the trigger, so a
fallback assertion there would pass with the fallback deleted. An Esc close below md does not run that
effect at all (it returns early on `isMobile`), so the handler is the only thing that can restore
focus. The leg parks focus on the main-pane probe, opens with the keyboard shortcut, removes the probe
from the document while the drawer is open, presses Escape, and asserts

```
'a non-selection close whose opener is gone falls back to the sidebar trigger, not body'
```

**Verification:** the gate prints `all assertions passed`:

```
BASE_URL=http://localhost:3000 ALLOW_LOOPBACK_FETCH=1 \
  CRON_SECRET=devlocalsecret MAILPIT_URL=http://localhost:8025 \
  node scripts/gate-sidebar.mjs
```

`MONGODB_URL` is deliberately absent. `scripts/lib/mongo-url.mjs` derives the database from the
script's own location on disk, which is right by construction in every worktree, and an explicit value
can only get it wrong.

Capture the exit code directly, never through a pipe.

**One comment in another gate goes stale on this phase, and this step reconciles it.**
`scripts/gate-demo-swipe.mjs` clicks `[data-testid="nav-recently-read"]` at a 390x844 viewport and
carries a comment reading "⚠ RELOAD RATHER THAN CLOSING THE DRAWER. The drawer's own scrim intercepts
a second click on the trigger, so toggling it shut from here times out." After step 3 that click
closes the drawer by itself, so the stated reason no longer holds. **Reconcile the COMMENT, not the
mechanism.** Leave the reload in place: it works, the gate is green on it, and deleting a working step
from a passing gate for tidiness is how a gate breaks for no gain. The comment must end up describing
what is true after this phase, which is that the drawer now closes on the selection (AC 19) and the
reload is retained as the simpler settle rather than as a workaround for the scrim. If the run shows
the reload is still doing real work, say what work, in that same comment. Either way the file is
edited, which is why it is declared below.

**Files touched:** `scripts/gate-sidebar.mjs`, `scripts/gate-demo-swipe.mjs`

### Step 5 — Mutation tests and phase close

| # | Mutation | Assertion that MUST go red |
|---|---|---|
| 1 | Remove the `onCloseAutoFocus` handler | the rewritten AC 18 pre-open-probe assertion |
| 2 | Remove the close call on ONE target (the folder row) | that target's close assertion, and only that one |
| 3 | Keep the close but remove the focus move | `'selecting a feed on mobile moves focus into the scoped list'` |
| 4 | At the `feed-row` call site ONLY, swap `closeDrawerInto('unread')` for the context's `toggleSidebar()` | Both of this phase's own legs on that call site: `'selecting a feed at or above md leaves the sidebar visible at an unchanged width'` and `'selecting a feed on mobile moves focus into the scoped list'`. The BAR is that no PRE-EXISTING assertion reds, and specifically not `'collapse: toggle aria-pressed=true'` |
| 5 | Delete the trigger link from `onCloseAutoFocus`, leaving opener-or-nothing | `'a non-selection close whose opener is gone falls back to the sidebar trigger, not body'` |
| 6 | Move the `closeDrawerInto('unread')` call from `open-feed` onto its sibling `rename-feed` | BOTH halves of step 4's pair: the `open-feed` positive and the `rename-feed` negative, and nothing else |

**Read the right-hand column as the MINIMUM that must go red, not as the complete set**, except where
a row states an exact count or says "and only that one" or "and nothing else". Those rows are exact
claims and a run is checked against them exactly; the rest permit collateral reds, and a wider blast
radius there is information rather than a failure. Rows 2, 5 and 6 are exact. Rows 1 and 3 are
minimums, and both do red more than they name: row 1 also reds the six mobile closes and the fallback
leg, and row 3 reds all six mobile closes rather than only the feed one. Neither is annotated in the
table, because naming every collateral red would turn a mutation table into a second copy of the gate
output and would rot the moment an assertion is added. **Row 4 is neither**: it states a PROPERTY, that
no pre-existing assertion reds, and the assertions it names are the consequence of that property
rather than the bar. A count is the wrong shape there, because adding another leg on the same call
site would change the count without changing what the mutation proves.

Mutation 2's "and only that one" is what proves the per-target assertions are not one assertion
wearing six names.

**Mutation 6 exists because mutation 2 does not reach the per-item behaviour, and saying so is the
point.** Mutation 2 removes the close on the folder ROW, a row and not a menu item, so it leaves
`open-feed` and every one of its siblings untouched and cannot tell a per-item close from a per-menu
one. Mutation 6 moves the close WITHIN one menu rather than deleting it, which is what makes it a
discriminator: both halves of the pair must red, because the positive loses a close it should have and
the negative gains one it should not. **A run where only one half reds is a finding, not a pass.** It
means the two assertions are keyed to the menu rather than to the item, and the pair proves less than
step 4 claims for it.

**That finding was collected, not hypothesised.** Mutation 6's first run redded the positive alone, and
the cause was in the gate rather than in the product: the negative sampled the drawer state inside the
Sheet's exit animation and read "open" on a build that closed it. The fix is the inverted wait and the
shared `SELECTION_CLOSE_WINDOW_MS` constant that step 4 now specifies. Both halves redded on the rerun.
The lesson generalises past this row: a negative that reads a state which is still animating is a
negative that passes for the wrong reason, and only a mutation finds it.

**Mutation 4 is `toggleSidebar()` and not "remove the mobile guard", and the difference matters.**
Removing a guard reds nothing, because `setOpenMobile` is inert at or above md by construction: the
desktop branch of `Sidebar` reads only `state` and `open` and never `openMobile`, so calling it there
changes no pixel and the md-and-above assertion stays green against a genuinely over-broad
implementation. `toggleSidebar()` is the over-broad implementation that IS observable, since it routes
to `setOpen` above md and collapses the rail.

**It reds a second assertion below md, for TWO reasons, and both are needed to explain the result.**
An earlier version of this paragraph predicted the six mobile close assertions would all stay green,
on the reasoning that `toggleSidebar()` routes to `setOpenMobile((open) => !open)` on mobile and the
drawer is open when a selection fires, so the close still happens. The close does still happen. The
measured run, exit code 1, reads `(255px -> 47px, on screen true)` on the md assertion and
`focused false, body false, resting on sidebar-toggle` on the mobile one. **The drawer still closed in
all six legs**, including that one: its red is the focus half of the predicate, not the close half.

1. **Two of this phase's own legs click the same mutated call site.** The md-and-above block clicks
   `feed-row`, and so does the mobile leg, through `tapInDrawer('feed-row')`. Mutating that one call
   site therefore lands in both legs by construction.
2. **Step 3 coupled the close to the focus move, deliberately.** Every selection target calls one
   function, `closeDrawerInto(view)`, which stores the focus resolver AND closes the drawer, so a
   mutant that replaces that call removes the focus move as well as changing the close. That is the
   more interesting half, and it is why the mobile red reads as a focus failure rather than as a
   missing close.

**The two are not independent reasons, and reading them as independent is how this got stated wrong
once already. Cause 1 supplies REACH, cause 2 supplies the RED.** Two legs on one call site is only why
the mutant touches the mobile assertion at all; on its own it is necessary and not sufficient. Trace
the mutant against a separable implementation to see it: the call site would read `setOpenMobile(false)`
beside a separate focus-marker call, mutation 4 swaps only the first, `toggleSidebar()` on mobile runs
`setOpenMobile((open) => !open)` on an open drawer so the drawer still closes, and the untouched marker
still lands focus on `unread-list`. Every term of the mobile leg's predicate
(`after.drawerGone && after.regionPresent && after.onRegion && !after.onBody`) holds, so that assertion
would be GREEN. The coupling is what turns reach into a red.

**The wider blast radius is a consequence of a good design choice, not a defect in the mutation or in
the implementation:** the coupling is what makes the selection marker impossible to leak, which was
this phase's named risk, and a mutation that cannot separate them is telling the truth about the code.
The first cause was missed when this paragraph was first written, and the reason it was missed is
recorded with step 4's placement requirement: an anchored grep could not see the interpolated call
site.

**Mutation 4 is scoped to ONE call site because the whole-file version cascades.** Mutating every
selection target makes three pre-existing main-context clicks toggle the desktop `open` state
(`nav-recently-read`, `nav-outbox`, `feed-row-all`, all before the collapse block), the collapse
block's own click then lands on the opposite parity, and the pre-existing assertion
`'collapse: toggle aria-pressed=true'` goes red beside the new one. No pre-existing click in that gate
targets `feed-row`, so a mutation at that call site alone reaches only this phase's own legs, and
step 4's
placement requirement keeps the single desktop flip downstream of every desktop assertion in that
context.

**So row 4's acceptance property is "no PRE-EXISTING assertion reds", and specifically not
`'collapse: toggle aria-pressed=true'`.** That is what the scoping was built to protect, and it is a
different and stronger bar than counting reds: an assertion this phase writes going red under this
phase's own mutant is evidence, while a pre-existing assertion going red means the mutant has escaped
its call site and the run proves nothing about isolation. **The two reds are not the bar, they are a
consequence**: both belong to legs this phase added on the one mutated call site, and a third leg
added later on the same site would make it three without weakening anything. **Measured on 2026-08-26
and the property held**, with the collapse assertion green through the mutated run.

**Two downstream checks were run against the file before choosing this, and both cleared** (2026-08-26,
by reading; the values are stated so a later reader can recheck them rather than retake the decision):

- **The big-font block is insensitive to the desktop `open` state.** Its state does carry over:
  `ctx.storageState()` is captured after the main context's assertions and restored into the big-font
  context, and it carries localStorage as well as cookies, which matters because `/reader` runs a
  CONTROLLED `SidebarProvider` and persists to the `riverbed-sidebar-collapsed` localStorage key
  rather than to `SIDEBAR_COOKIE_NAME`. Nothing in the block reads it, though. Every assertion there
  runs either on the mobile branch, where the desktop rail is not rendered at all, or against
  selectors the rail's width cannot move: `[data-mobile="true"]`-scoped Sheet checks, the toolbar
  trigger, and `document.activeElement`. The two `setViewportSize({ width: 1200 })` legs cross above
  md, and above md a collapsed rail only narrows the desktop wrapper, which no assertion in the block
  measures.
- **The logout leg at the end of the main context still runs with the rail collapsed.**
  `data-testid="logout"` sits on a `SidebarMenuButton`, which under `group-data-[collapsible=icon]` is
  `!size-8 !p-2`, so it stays visible and clickable rather than being hidden with the labels.

Because both checks cleared, mutation 4 keeps its **"and that one alone"** claim. If a run reds
anything else, the scoping or the placement has drifted; treat that as the finding and fix the
placement, not as acceptable collateral.

**Mutation 1 carries a required decision point, not a note.** It removes the `onCloseAutoFocus`
handler and the rewritten AC 18 pre-open-probe assertion must go red. **If that assertion stays GREEN
with the handler removed, stop and deal with it before shipping.** Green there means the md-widen
restore frame is masking the new handler: the assertion is then proving the frame's behaviour rather
than AC 17's, and the phase would ship two restorers with only one of them covered. The options at
that point are to move the AC 18 assertion onto a path the frame does not run on, or to retire the
frame, and both are decisions for that moment. Shipping both restorers with a green unmutated
assertion is not one of the options.

Copy the file aside before each negative control; never revert with `git checkout`.

**Verification:** six recorded red runs; then `pnpm test`, `pnpm typecheck`, and
`gate-sidebar.mjs`, `gate-mobile.mjs`, `gate-folder-nav.mjs`, `gate-a11y.mjs`,
`gate-outbox-view.mjs`, `gate-demo-swipe.mjs`, `gate-pwa-touch.mjs` all green.

`gate-a11y.mjs` is on the list because two elements gain a `tabIndex` and one deliberately does not.

**`gate-demo-swipe.mjs` and `gate-pwa-touch.mjs` are on the list because `ReaderSidebar` has two
callers**, `reader.tsx` and `demo.tsx`, so step 3's close reaches `/demo` too, and both of those gates
activate a selection target below the css md. `gate-demo-swipe.mjs` runs at 390x844 and clicks
`[data-testid="nav-recently-read"]`. `gate-pwa-touch.mjs` runs its mobile context at 390x844 with
`isMobile` and `hasTouch`, and reaches `[data-testid="nav-outbox"]` through a synthetic
`element.click()`, which still fires the React handler, so the drawer closes and focus moves there as
well. The sixth target, `open-feed`, does not widen this list: on commit `dc941e3`,
`grep -rln "open-feed" scripts/` returned `scripts/gate-sidebar.mjs` and nothing else, and that is this
phase's own gate, so no OTHER gate activates it. The radius was
measured by grepping `scripts/` for the selection target testids and cross-referencing
the viewport each gate sets, not by reasoning about which gates care: this lane has a recorded case
where that reasoning missed three gates on another route. `scripts/gate-sheet.mjs` was checked and
ruled OUT, so do not re-add it: its `[data-testid="feed-row-all"]` click happens at 1280x800, and its
later `setViewportSize({ width: 390, height: 800 })` has no sidebar-row click after it.

**Files touched:** none

## Traceability

| AC | Step whose gate proves it |
|---|---|
| 17 | Step 4's rewritten assertion (step 2 builds it), with mutation 1 in step 5; the fallback leg by `'a non-selection close whose opener is gone falls back to the sidebar trigger, not body'`, with mutation 5 |
| 18 | Step 4, with mutation 1 in step 5, including its decision point |
| 19 | Below md, step 4's six close assertions and its focus assertion (step 3 builds them), with mutations 2 and 3 in step 5. Per item rather than per menu, step 4's `open-feed` positive paired with its `rename-feed` negative, with mutation 6. At or above md, `'selecting a feed at or above md leaves the sidebar visible at an unchanged width'` on the gate's main 1280x900 context, with mutation 4 |

## Risks

**Two close paths fighting over one close.** The opener restore and the scoped-list focus move both
run on `onCloseAutoFocus`. If the selection marker is not cleared, or is read after Radix has already
moved focus, the drawer close lands focus in the wrong place intermittently, which reads as flake
rather than as a bug. Step 3 makes the suppression and its clearing explicit; step 5's mutation 3
pins the focus move independently of the close.

**`.focus()` on a hidden element is a silent no-op.** Both halves of this phase can fail this way and
neither throws. The visible-candidate fallback in step 2 and the explicit `document.activeElement`
assertions in step 4 are the mitigation; do not assert "the drawer closed" and infer focus from it.

**A gate-sidebar assertion that keeps passing while its referent moves** is the failure mode AC 18
exists to correct, and step 1 exists to stop this phase repeating it on the other assertion. If step 1
finds the first assertion also inverts and it is left alone, it will pass for a new reason and record
a claim nobody made.

**Focus lands on the toggle for one frame before it reaches the opener, on the md-widen path.** The
ordering is recorded in the md-widen effect's own comment and this phase does not change it: the
restore frame runs BEFORE Radix's `setTimeout(0)`, and Radix calls `preventDefault()` on the
close-autofocus event unconditionally and then focuses `triggerRef.current`, which is null because the
`Sheet` renders with no `DialogTrigger`. So on that path the frame sees `<body>` and focuses the
trigger, and the new `onCloseAutoFocus` then moves focus on to the opener. **This is accepted under the
2026-08-26 decision to keep the frame**, and its cost is real but small: a transient focus can fire a
focus handler on the toggle and can scroll the toolbar into view. It becomes unacceptable the moment
either is observable to the reader, which means a visible scroll jump on the widen, or any behaviour
attached to the toggle's focus that is not idempotent. Either one turns this into a reason to retire
the frame, which is the same call step 5's mutation 1 decision point can force from the other
direction.

**A shared reader component with a second route's gates off the list.** `ReaderSidebar` is rendered by
`reader.tsx` AND by `demo.tsx`, so a change made for `/reader` ships to `/demo` in the same commit,
and `/demo`'s gates are not on a sidebar phase's verification list by default. Nothing warns: the
component compiles, `useSidebar` resolves under `ReaderShell` on both routes, and the second route
only diverges at runtime on a viewport the phase was not thinking about. The mitigation is the
measurement, not the recollection. Grep `scripts/` for the affected testids and cross-reference each
gate's viewport before trusting a gate list, which is how `gate-demo-swipe.mjs` and
`gate-pwa-touch.mjs` reached step 5. Any later step that touches a file under
`src/app/_frontend/reader/` owes the same sweep.

**A second worktree's server on port 3000.** Before running the gates, prove the listener is this
worktree's detached server by walking the parent chain, not by seeing a 200 on `/reader`. A green run
against a neighbouring lane's app looks exactly like a correct one.

## Verification checklist

- [x] The step 1 finding is recorded: which of the two widen-focus assertions change, and why
- [x] Opening the drawer from an in-article element and widening past md returns focus to that element
- [x] Each of the six selection targets closes the mobile drawer, `open-feed` included
- [x] Both kebab triggers, every kebab item except `open-feed`, rename fields, folder collapse and Manage feeds do NOT close it
- [x] `document.activeElement` lands on the scoped list region after a selection-driven close
- [x] `unread-list` still carries `tabIndex={0}`; `history-list` and `outbox-list` carry `tabIndex={-1}`
- [x] `'selecting a feed at or above md leaves the sidebar visible at an unchanged width'` passes on the gate's main 1280x900 context
- [x] `'a non-selection close whose opener is gone falls back to the sidebar trigger, not body'` passes at the mobile viewport
- [x] `grep -c "NOTHING ELSE RESTORES FOCUS HERE" src/components/ui/sidebar.tsx` returns `0`
- [x] `gate-sidebar.mjs` prints `all assertions passed`, run with no `MONGODB_URL` and with the exit code captured directly
- [x] `gate-mobile.mjs`, `gate-folder-nav.mjs`, `gate-a11y.mjs`, `gate-outbox-view.mjs` green
- [x] `gate-demo-swipe.mjs` and `gate-pwa-touch.mjs` green, the two `/demo` and mobile gates that activate a selection target below md
- [x] `gate-demo-swipe.mjs`'s reload comment reconciled, so it no longer explains itself by the scrim intercepting the second trigger click
- [x] The `open-feed` positive and the `rename-feed` negative both pass, the negative proving the item ran by the inline rename input appearing
- [x] All six mutation tests performed, each with its red run recorded in the execution log
- [x] Mutation 1's decision point answered in writing: the AC 18 assertion went red, or the masking was dealt with
- [x] Every commit subject on this phase opens with an RVBD key and mentions no assistant

## Clarifications

### Session 2026-08-26

**1. What the `onCloseAutoFocus` fallback falls back TO.** Raised because step 2 said "falling back to
the first VISIBLE candidate" and named no candidate set, in this file or in the spec. Two
implementations satisfy that sentence and they differ in kind: one lands on the trigger, the other
walks the drawer or the scoped list, and a third does nothing and drops the reader on `<body>`, which
is the defect this phase exists to close. **Decision: opener, then the trigger, then nothing.** The
trigger is the right second link because the reader can see it and act from it, and because a
non-selection close must not imitate a selection close, which is the separation AC 19 asks for. The
trigger is found with the md-widen effect's existing query, scoped to `wrapperRef` and tested with
`offsetParent !== null`, so the phase inherits that effect's reasoning instead of writing a second
mechanism beside it. Applied to: step 2's chain and its `Link 2 is the trigger` paragraph, step 4's
fallback assertion, step 5's mutation 5, and the AC 17 traceability row.

**2. Whether the md-widen restore frame survives `onCloseAutoFocus`.** Raised because the frame's
comment asserts `NOTHING ELSE RESTORES FOCUS HERE`, and step 2 lands something else that restores
focus on that same path, in the same commit. **Decision: keep the frame, and fix its comment.** The
frame is not only a focus restore: the effect around it clears the stale `openMobile` flag, which is
what stops the drawer re-opening unbidden below the breakpoint, so deleting the effect costs a
behaviour nothing else provides. Keeping it has one accepted cost, a transient focus on the toggle
before the handler moves focus to the opener, and one live hazard, that the frame can mask the new
handler and leave the AC 18 assertion green for the wrong reason. Applied to: step 2's md-widen
sub-task, step 5's mutation 1 decision point, the new ordering risk, and two verification checklist
lines.

## Execution log

### Step 1 — 2026-08-26 — DONE (pin: opus, read-only)

Write scope `none` verified: the working tree changed nowhere, and this file's checksum was unchanged
after the step returned.

**Mechanism established first, because it decides both cases.** `FocusScope` in
`@radix-ui/react-focus-scope@1.1.12` reads `const previouslyFocusedElement = document.activeElement`
and dispatches `AUTOFOCUS_ON_MOUNT` only when `container.contains(previouslyFocusedElement)` is false.
`DialogContentImpl` maps `onOpenAutoFocus` onto that event, so at handler time `document.activeElement`
is still the pre-open element, and Radix's autofocus into the drawer runs afterwards and only when the
handler does not call `preventDefault()`. `[data-testid="sidebar-toggle"]` and `[data-sidebar="trigger"]`
are the SAME DOM node: `SidebarTrigger` sets `data-sidebar="trigger"` on a `Button`, and `ReaderToolbar`
is its only caller in `src/`, passing the testid.

**Assertion 1, `'growing past the css md returns focus to the toggle, not body …'`: UNCHANGED.** The
md-crossing block opens the drawer with `await trigger.click()` on `[data-testid="sidebar-toggle"]`, a
real mouse click, so the captured opener is the toggle. The `bigPage.focus('[data-testid="add-feed-button"]')`
that follows sits after the open and targets a sidebar row declared in `hostNavItems`, so it is INSIDE
the drawer and cannot change a capture that already happened. The assertion keeps passing verbatim.

**Assertion 2, the AC 18 one: INVERTS, as the plan committed.** That block parks focus first, on the
first `a[href]` or `button` in document order that satisfies `!n.closest('[data-sidebar]')` and has
non-zero width, tagging it `data-focus-probe="1"`, then opens with `Control+b`. A keydown moves no
focus and the `Control+b` handler only calls `preventDefault()` and `toggleSidebar()`, so the captured
opener is the probe. `rested.onProbe` becomes true and `rested.onTrigger` becomes false. The comment
above it must be rewritten in the same edit, since it currently documents the discarded pre-open
element as an unfixed gap; flipping the assertion and leaving the comment is the silent revert this
step exists to prevent.

**Verdict: this phase changes assertion 2 only.**

**Three constraints this step produced, carried into steps 2 and 4 as packaged inputs:**

1. **The visibility test must reject `document.body`, not merely test `isConnected`.** Assertion 1 is
   robust to the Chromium focus-on-mousedown question ONLY because a `document.body` opener has a null
   `offsetParent` and so falls through to the trigger link, which is the same element. An
   `isConnected`-only test would restore focus to `<body>` and invert assertion 1 too.
2. **`onOpenAutoFocus` must NOT call `preventDefault()`.** `FocusScope` skips its `focusFirst(...)`
   when the mount event is defaultPrevented, so preventing it would leave focus outside the drawer on
   open and silently regress the pointer path. Capture only.
3. **The rewritten AC 18 assertion should report the probe's identity and carry a post-resize
   precondition** that the probe is still `isConnected` with `offsetParent !== null`, so a failure
   separates "the restore is wrong" from "the probe vanished for an unrelated reason".

**Not settled by reading, and it does not need to be:** whether Chromium focuses the toggle on
`trigger.click()` in this exact run. Assertion 1 holds either way under constraint 1. A direct answer
would come from `bigPage.evaluate(() => document.activeElement?.getAttribute('data-testid'))`
immediately after the click.

### Step 2 — 2026-08-26 — DONE (pin: opus)

Write scope `src/components/ui/sidebar.tsx` verified: `git diff --stat src/` lists that file and no
other, at 141 insertions and 20 deletions. No em-dash on any added line.

**What landed, by symbol.** `isFocusRestorable`, a new module-level predicate beside
`SIDEBAR_RAIL_FRAME_CLASS`, testing `instanceof HTMLElement`, then `isConnected`, then
`offsetParent !== null`. `SidebarContextProps` gained `wrapperRef`, because the mobile `SheetContent`
renders in `Sidebar` and not in `SidebarProvider`, so link 2 could not otherwise read
`[data-sidebar="trigger"]` through this provider's wrapper rather than through `document`. `Sidebar`
gained `openerRef` and the two handlers.

**The chain reads as specified**, confirmed by reading `Sidebar`'s `onCloseAutoFocus`: `preventDefault()`,
consume `openerRef` to a local and null the ref, then `if (isFocusRestorable(opener)) { opener.focus(); return }`,
then `wrapperRef.current?.querySelector<HTMLElement>('[data-sidebar="trigger"]')` gated by the same
predicate, then nothing. `onOpenAutoFocus` captures only and never calls `preventDefault()`, which is
step 1's constraint 2. Step 1's constraint 1 is satisfied by `isFocusRestorable` gating link 1 as well
as link 2, so a `document.body` opener is rejected and falls through to the trigger.

**The md-widen effect is functionally untouched.** `setOpenMobile(false)`, `restoreFrame`, the
`requestAnimationFrame`, the `!== document.body` guard, the scoped query and the `offsetParent` check
are unchanged; only the comment inside the frame is rewritten, as an ordering.

**Verification, run by the session, exit codes captured directly and never through a pipe:**

```
grep -c "NOTHING ELSE RESTORES FOCUS HERE" src/components/ui/sidebar.tsx   → 0   (was 1)
pnpm typecheck                                                            → TYPECHECK_EXIT=0
pnpm test                                                                 → TEST_EXIT=0
                                                                             Test Files 69 passed (69)
                                                                             Tests 1098 passed (1098)
```

**The focus behaviour itself is NOT proved here**, and the plan does not put it here: the Traceability
table proves AC 17 with step 4's rewritten assertion and step 5's mutation 1. Step 2's own recorded
evidence is the grep, the typecheck and the suite. Nothing above should be read as a measured focus
result.

**Radix confirmed against the installed sources, not assumed.** `@radix-ui/react-dialog` maps
`onCloseAutoFocus` onto `onUnmountAutoFocus` and composes its internal
`preventDefault(); triggerRef.current?.focus()` after the consumer handler with
`checkForDefaultPrevented`, so the `preventDefault()` above suppresses both that and `FocusScope`'s own
`focus(previouslyFocusedElement ?? document.body)`. `FocusScope`'s unmount branch runs inside a
`setTimeout`, which is what makes the rAF-frame-first ordering in the rewritten comment correct.

**Step 3's hook** sits inside `Sidebar`'s `onCloseAutoFocus`, after the `openerRef` consume and before
the link-1 branch, marked by comment. No marker API was invented and no dead code was added.

### Plan defect found between steps 2 and 3 — 2026-08-26 — AMENDED

Found by the session before step 3 ran, and amended by the plan's pinned author (re-spawned at
`model: "opus"`, because the original author's agent id did not survive the session that wrote this
file). The session wrote none of the plan body.

**The defect.** Step 5's verification gate list named five gates and did not cover step 3's blast
radius. Step 3 edits `src/app/_frontend/reader/ReaderSidebar.tsx`, which has TWO callers,
`src/app/_frontend/reader.tsx` and `src/app/_frontend/demo.tsx`, so its behaviour change reaches
`/demo` as well as `/reader`, and the plan did not say so.

**Measured by command, not by reasoning about which gates care**, because this lane has a recorded
case where reasoning missed three gates on another route. The measurement enumerated every gate in
`scripts/` referencing `feed-row`, `folder-row`, `nav-outbox` or `nav-recently-read`, cross-referenced
each against the viewport widths it sets, then kept only those clicking one of those targets below the
768px css md:

```
scripts/gate-demo-swipe.mjs :: 390        clicks nav-recently-read
scripts/gate-pwa-touch.mjs  :: 390 1280   clicks nav-outbox in the 390 mobile context
scripts/gate-sheet.mjs      :: 390 1280   RULED OUT, see below
scripts/gate-mobile.mjs     :: 375        already on the list
scripts/gate-mode.mjs       :: 800        above md, desktop branch, not affected
scripts/gate-card-click.mjs :: 900        above md, not affected
scripts/gate-toggle.mjs     :: 900        above md, not affected
```

`gate-sheet.mjs` was ruled out on evidence rather than left ambiguous: its
`page.click('[data-testid="feed-row-all"]')` runs while the context is still `1280x800`, and its later
`setViewportSize({ width: 390, height: 800 })` has no sidebar-row click after it.

**The amendment.** Step 5's list gained `gate-demo-swipe.mjs` and `gate-pwa-touch.mjs`. Step 3 gained a
paragraph recording the two callers and why no `demo.tsx` edit is needed: both render `ReaderSidebar`
inside `ReaderShell`, which renders the `SidebarProvider`. That is worth stating because `useSidebar`
THROWS without a provider rather than failing at build time, so a future caller added outside
`ReaderShell` would break at runtime with a green typecheck. Step 4 gained
`scripts/gate-demo-swipe.mjs` in its `Files touched:` and a requirement to reconcile that gate's stale
comment, which today reads "⚠ RELOAD RATHER THAN CLOSING THE DRAWER. The drawer's own scrim intercepts
a second click on the trigger, so toggling it shut from here times out." After step 3 the drawer closes
itself on that click, so the stated reason no longer holds. **The requirement is scoped to the comment
and not the mechanism**: the reload stays, because it works and the gate is green on it, and deleting a
working step from a passing gate for tidiness is how a gate breaks for no gain.

### Step 3 — 2026-08-26 — DONE (pin: opus)

Write scope verified: `git diff --stat src/` lists exactly the four declared files and no other.
`src/app/_frontend/reader.tsx`, `src/app/_frontend/demo.tsx`, `scripts/` and `ReaderItemList.tsx` are
untouched, and `ReaderItemList.tsx` still carries `tabIndex={0}` on `unread-list` as the plan requires.
No em-dash on any added line across the four files.

**The mechanism chosen for carrying the focus target**, which the review flagged as unspecified: a
CALLBACK through the sidebar context, carrying an opaque element RESOLVER. `SelectionFocusResolver` is
`() => HTMLElement | null | undefined`. `ReaderSidebar` calls
`closeMobileForSelection(() => wrapperRef.current?.querySelector('[data-testid="…"]'))`, and the generic
primitive stores the function and later focuses whatever it returns, so `ui/sidebar.tsx` never learns a
reader testid.

**It is a resolver and not an element for a timing reason, not only a tidiness one.** Recently read and
Outbox switch the view and close the drawer in the same handler, so the target region does not exist at
click time. The resolver runs inside `onCloseAutoFocus`, which Radix dispatches from a `setTimeout(0)`
at unmount, after React has flushed the view switch. The data-attribute alternative is named and
rejected in the file's own comment.

**The marker cannot leak, and it is stopped at the source rather than at the consumer.**
`consumeSelectionFocus()` reads the ref and nulls it in one call and is the only reader, and
`onCloseAutoFocus` calls it unconditionally before either branch. `closeMobileForSelection` returns
early on `if (!isMobile || !openMobile)` and never writes the ref, which closes the desktop leak: above
md no drawer is mounted, so a value written there would sit until the reader narrowed the window,
opened the drawer and pressed Escape, and that Escape would then behave like a selection.

**The absent-region case has a defined outcome rather than a silent no-op.** If the resolver returns
nothing the close falls to link 2, the trigger, and explicitly NOT to the opener, because a selection
close must never also restore the opener. This is reachable rather than theoretical: scoping to a
folder whose feeds are all read renders `folder-detail`, so `unread-list` is genuinely absent.

**SIX call sites close the drawer, not five.** The five the plan names, plus
`data-testid="open-feed"`, the feed kebab item that calls `onSelectScope`. The plan directs this call
to be made per call site by what the affordance MEANS rather than by which handler it uses, and "Open
feed" with a `BookOpen` icon promises arrival at that feed's river, which on a phone sits underneath
the drawer. **This contradicts the plan's own non-closing list**, which reads "kebab menus … and their
items", and that contradiction is being resolved by the plan's author before step 4 writes the gate;
see the entry below.

**Verification, run by the session, exit codes captured directly:**

```
pnpm typecheck   → TYPECHECK_EXIT=0
pnpm test        → TEST_EXIT=0, Test Files 69 passed (69), Tests 1098 passed (1098)
```

The focus and close behaviour is not proved here. Its oracle is step 4's gate, per Traceability.

### Plan contradiction found at step 3's return — 2026-08-26 — AMENDED

Found by the session, amended by the plan's pinned author. Step 3's prose delegated the kebab-item
call ("decide per call site by what the affordance MEANS, not by which handler it uses") while its
non-closing list foreclosed it ("kebab menus … and their items"). The implementer exercised the
delegation and found exactly the item the instruction anticipated. **The decision was not reopened**:
the approved plan delegated it and Nick approved that plan, so the amendment makes the text match the
delegation rather than re-deciding it.

**The corrected test, as the author wrote it:** an affordance closes the drawer when it promises
ARRIVAL somewhere else, and leaves it open when it acts on the tree in place, because the tree is what
the drawer is already showing. `onSelectScope` is explicitly NOT the discriminator, since `open-feed`
and a plain scope row both call it.

**Step 4's negative assertion was the live hazard and is now pinned to `data-testid="rename-feed"`.**
Written against `open-feed` it would fail; written against a kebab TRIGGER it would prove less than it
looks like it does, because a trigger opening a menu is a different mechanism from an item running a
handler. `rename-feed` sits in the SAME feed kebab as `open-feed`, so the pair discriminates between
two items in one menu rather than between a menu and a row. `unsubscribe-feed` was rejected on two
verified grounds: its `onSelect` runs `unsubscribe(...)` immediately with no confirmation and would
delete the feed the positive assertion needs, and `rename-feed` leaves visible in-place evidence via
`setRenamingSubId`. **Step 4 now requires the negative to prove the item actually RAN**, because a bare
"the drawer is still open" negative also passes when the click never landed, which on a menu item
behind a trigger is a live way to assert nothing.

**Mutation 6 was added, and mutation 2's non-coverage is recorded rather than assumed.** Mutation 2
removes the close on the folder ROW, not a menu item, so it cannot tell a per-item close from a
per-menu one. Mutation 6 MOVES `closeDrawerInto('unread')` from `open-feed` onto `rename-feed` rather
than deleting it, so both halves must red. A run where only one half reds is a finding, not a pass: it
means the assertions are keyed to the menu rather than to the item.

**The sixth target adds no gate**, verified: `grep -rln "open-feed" scripts/` returns nothing.
**SUPERSEDED, marked 2026-08-26.** That reading was correct when taken, BEFORE step 4 landed. The
command now returns `scripts/gate-sidebar.mjs`, this phase's own gate, so the claim a reader wants is
that no OTHER gate activates the sixth target. Marked rather than rewritten, per the append-only
convention and phase 3's rule that a value discussed under its old reading is marked superseded at the
quote rather than left looking current.

### Step 4 — 2026-08-26 — DONE (pin: opus)

Write scope verified: `git diff --stat scripts/` lists exactly `gate-sidebar.mjs` (422 changed) and
`gate-demo-swipe.mjs` (18 changed), and no other script. No em-dash on any added line.

**Assertion count.** Call sites went from **54 to 67**, read by
`grep -cE '(^|[^a-zA-Z])assert\(' scripts/gate-sidebar.mjs` against the working tree and against
`git show HEAD:scripts/gate-sidebar.mjs`. Runtime assertions went from 54 to **77**, because the two
call sites inside the new `selectionCloses` helper run six times each.

**AC 18 rewritten, and assertion 1 left verbatim per step 1's verdict.** The message is now
`'widening past md after a keyboard open returns focus to the pre-open element, not the toggle and not body (probe …, trigger …, body …, resting on …)'`
with the predicate on `rested.onProbe`. Its attribution comment no longer records the discarded
pre-open element as an unfixed gap. Step 1's two asks were honoured: the probe's identity is reported
in the message, and a paired precondition,
`'precondition: the pre-open element outlived the resize still focusable (…, connected …, visible …)'`,
separates "the restore is wrong" from "the probe vanished".

**Every close assertion is a transition and carries the lane's rule.** Each has a named start-state
precondition, `'precondition: the drawer is open and focus is not already on <region> (open …, on region …)'`,
and a predicate that rejects the null end state: `drawerGone && regionPresent && onRegion && !onBody`.
The `regionPresent` term is load-bearing rather than decorative, because step 3 made an absent region a
DEFINED outcome that falls to the trigger, so a predicate without it would pass on the fallback path.

**The negative pair proves discrimination per ITEM, not per menu.** The negative is
`'a kebab item that acts on the tree leaves the drawer open, and it really ran (open …, rename field …)'`,
requiring both the drawer still open AND exactly one `rename-input` inside the drawer. That second half
exists because a bare "still open" negative also passes when the click never landed. The `rename-input`
locator is scoped to the drawer, because `ManageFeedsPanel` renders one too.

**Placement requirements both hold.** The md-and-above assertion sits in the main 1280x900 context
immediately after the expand block's last line, and `grep -n 'feed-row"' scripts/gate-sidebar.mjs`
returns one hit, the new locator, so no pre-existing click on that testid exists for mutation 4 to
disturb. **The grep reading above is SUPERSEDED, marked 2026-08-26**, twice over, and the conclusion
survives both times. It missed `tapInDrawer('feed-row')`, which interpolates the testid and so escapes
a pattern anchored to `feed-row"`, and the command now returns two hits anyway because review round 2's
own fix added a comment quoting that pattern. The claim that holds is the one the plan now states: no
PRE-EXISTING click targets `feed-row`. Marked rather than rewritten, per phase 3's convention.
The only later assertions in that context are the two logout ones, neither of which reads the
desktop `open` state. Its precondition is visibility with a `folder-toggle` expand fallback, not a
`count()`. No new viewport mechanism was introduced.

**Every element read is bounded** at 3000 to 5000ms with a `.catch`, so a missing element reds by name
rather than throwing an uncaught `TimeoutError` at the 30 second default and losing the failure summary.
That closes, for this file, the crash-instead-of-report shape logged three times across phases 2 and 3.

**`gate-demo-swipe.mjs`: the comment was reconciled and the mechanism was left alone, and the reload
turned out to still be doing real work for a DIFFERENT reason than its comment claimed.** Measured with
a throwaway Playwright probe at 390x844 on `/demo`: clicking `nav-recently-read` now gives
`drawer:false, history:true, unread:false, unreadItems:0, active:"history-list"`, and after the reload
`drawer:false, history:false, unread:true, unreadItems:6`. So the old scrim reason is dead, but the
reload is what returns to the unread view and restores the fixture from 5 rows to 6 for AC 16. The new
comment records both, with the measurement and its date. **This is why the plan required reconciling the
comment rather than deleting the reload.**

**Verification, run by the session, exit codes captured directly and never through a pipe:**

```
BASE_URL=http://localhost:3000 ALLOW_LOOPBACK_FETCH=1 \
  CRON_SECRET=devlocalsecret MAILPIT_URL=http://localhost:8025 \
  node scripts/gate-sidebar.mjs        → GATE_SIDEBAR_EXIT=0
                                          77 "ok:" lines, 0 "FAIL"
                                          gate-sidebar: all assertions passed

  … same env, node scripts/gate-demo-swipe.mjs
                                       → GATE_DEMO_SWIPE_EXIT=0
                                          gate-demo-swipe: all assertions passed
```

`MONGODB_URL` was deliberately absent from both. Three green runs of `gate-sidebar.mjs` total across
the step, two by the implementer and one by the session, which is the warm-server determinism check
this lane asks for before trusting a new gate.

### Step 5 — 2026-08-26 — DONE (session duty, no pin)

Mutation testing is a gate and gates are the session's, so the session ran all six. **Every negative
control was restored by `cp` from an aside copy in the session scratchpad and `md5 -q` verified, never
by `git checkout`**, because the working tree carried four steps of uncommitted work that a checkout
would have taken with it. Aside copies: `sidebar.tsx.orig` at `c2a1c417a58375f8e3822f37185dde67`,
`ReaderSidebar.tsx.orig` at `2165aef2f6670c45e14c81bb6412deeb`. Both verified byte-identical after the
last restore.

| # | Mutation | Result | Assertions that redded |
|---|---|---|---|
| 1 | Removed the `onCloseAutoFocus` handler | RED, exit 1 | the AC 18 probe assertion, plus the six mobile closes and the fallback leg |
| 2 | Removed `closeDrawerInto('unread')` from the folder row | RED, exit 1 | the folder-row close, **and only that one** |
| 3 | Kept the close, removed the focus move (`selectionFocusRef.current = resolveFocusTarget`) | RED, exit 1 | all six mobile closes, every one reporting `drawer gone true` |
| 4 | At the `feed-row` call site only, `closeDrawerInto('unread')` to `toggleSidebar()` | RED, exit 1 | the md-and-above assertion, **plus one more, see below** |
| 5 | Deleted the trigger link from `onCloseAutoFocus` | RED, exit 1 | the fallback-leg assertion, **and only that one** |
| 6 | Moved the close from `open-feed` onto its sibling `rename-feed` | RED after a fix, exit 1 | both halves of the kebab pair, and nothing else |

**Mutation 1 resolved the plan's decision point in the safe direction.** The AC 18 assertion went RED
with the handler removed, so the md-widen restore frame is NOT masking the new handler. Its failure
message is itself the evidence for the ordering the rewritten comment describes:
`probe false, trigger true, body false, resting on sidebar-toggle`. With the handler gone the frame
still focuses the trigger, which is exactly what the comment now claims and what makes the transient in
Risks predictable rather than surprising.

**Mutation 3 is clean isolation.** Every one of its six failure messages reads `drawer gone true`, so
the close still happened and only the focus move was removed, which is precisely what that row exists
to separate.

**Mutation 4's "and that one alone" did not hold, and the plan's claim is being corrected rather than
the result excused.** It reds the md-and-above assertion (`255px -> 47px, on screen true`) AND
`'selecting a feed on mobile moves focus into the scoped list'`. The reason is that the claim predates
step 3's implementation: the plan assumed the close and the focus move were separable at the call site,
and step 3 deliberately coupled them into one `closeDrawerInto` call, which is what makes the marker
impossible to leak. Swapping in `toggleSidebar()` therefore removes the focus move too. **The property
the scoping was actually designed to protect DOES hold**: the pre-existing
`'collapse: toggle aria-pressed=true'` assertion stayed green, which was the entire point of scoping
mutation 4 to one call site after review round 2 found the whole-file version cascading into it.

**Mutation 6 found a real defect, which is what it was added for.** On its first run only the positive
half redded. The plan states that a run where only one half reds is a finding rather than a pass, and
it was. Traced by reading: `selectionCloses` activates and then waits on
`bigPage.waitForFunction(...)` for the drawer to be gone before reading, while the negative waited only
for `rename-input` to become visible, which renders synchronously, and then read `drawerOpen`
immediately. So the negative sampled inside the Sheet's exit animation and reported `open true` on a
build where `rename-feed` demonstrably closed the drawer. **Its message claimed "leaves the drawer
open" while its predicate could not reject a close in flight, so it certified the exact defect it was
written to catch.** Fixed by the step 4 implementer, resumed at its recorded agent id: the negative now
waits FOR the drawer to disappear and requires that wait to time out, and both waits route through one
new `SELECTION_CLOSE_WINDOW_MS` constant so the negative can never be weaker than the positive's window
by accident. Re-verified by the session: clean run
`closed within 5000ms false, open true, rename field 1`, and under mutation 6 both halves red with
`closed within 5000ms true, open false, rename field 0`.

**Verification, run by the session, every exit code captured directly and never through a pipe:**

```
gate-sidebar.mjs      EXIT=0   ok=77   fail=0
gate-mobile.mjs       EXIT=0   ok=24   fail=0
gate-folder-nav.mjs   EXIT=0   ok=25   fail=0
gate-a11y.mjs         EXIT=0   ok=8    fail=0
gate-outbox-view.mjs  EXIT=0   ok=38   fail=0
gate-demo-swipe.mjs   EXIT=0   ok=11   fail=0
gate-pwa-touch.mjs    EXIT=0   ok=45   fail=0
pnpm typecheck        TYPECHECK_EXIT=0
pnpm test             TEST_EXIT=0, Test Files 69 passed (69), Tests 1098 passed (1098)
```

`gate-pwa-touch.mjs` at 45 matches the count the lane handoff recorded at the end of phase 3, so the
blast-radius change introduced no regression there. `MONGODB_URL` was absent from every gate
invocation.

## Review log

- 2026-08-26 — review-plan round 1 — changes requested — 4 blocking / 5 advisory. Blocking: AC 19's
  md-and-above clause had no committed gate assertion; step 4's gate command set `MONGODB_URL`, which
  this lane forbids; the `onCloseAutoFocus` fallback named no candidate set; the md-widen frame's
  comment becomes false in the same commit and the plan had no stance. The last two were bucket B and
  Nick decided both on 2026-08-26; see Clarifications.
- 2026-08-26 — review-plan round 2 — changes requested — 1 blocking / 3 advisory. All four of round
  1's blocking findings closed, and closed for the right reason. The new finding was in round 1's own
  fix: mutation 4 mutated every selection call site, so three pre-existing main-context clicks toggled
  the desktop `open` state and reddened `'collapse: toggle aria-pressed=true'` beside the new
  assertion. Fixed by scoping the mutant to the `feed-row` call site, which the gate does not click
  today, and requiring the new assertion downstream of the expand block.
- 2026-08-26 — session verification — APPROVED — 0 blocking. The two-pass cap was spent, so the
  session verified round 2's fix directly rather than spending a third pass, as phase 3 did.
  Verified: `data-testid="feed-row"` appears 0 times in `scripts/gate-sidebar.mjs`; `ReaderShell` is
  the only `SidebarProvider` call site and always passes `open` and `onOpenChange`, so `setOpen` takes
  the `setOpenProp` branch and writes no cookie, with `/reader` persisting to the
  `riverbed-sidebar-collapsed` localStorage key instead; nothing after the expand block reads the
  sidebar's state except the logout leg, whose control renders through `SidebarMenuButton` and shrinks
  to `!size-8 !p-2` under `group-data-[collapsible=icon]` rather than hiding.
- 2026-08-26 — review-code round 1 — changes requested — 3 blocking / 7 advisory, on commit `dc941e3`.
  B1: the shipped sixth close target, the feed kebab's `open-feed`, contradicted the approved spec's
  AC 19, which forecloses kebab items in two places. Raised as a SCOPE question rather than a defect,
  so it went back through the spec: **Nick decided on 2026-08-26 to amend the spec and keep the
  behaviour.** B2 and B3 were documentation findings, both carrying C3 form (c) with both sides quoted,
  so neither demoted.
- 2026-08-26 — review-spec round 1 — changes requested — 1 blocking / 5 advisory (SCOPED to the AC 19
  amendment, not a re-review of the other 27 criteria). The amendment replaced a membership list with
  an arrival-versus-in-place rule and then used Manage feeds as its worked example of the in-place
  side, while `hostNavItems` gives it `setView('manage-feeds')`, which the rule classifies as arrival.
  Second-order: the earlier advisory about the three host nav rows was defended by "outside AC 19's
  enumerated list", and the amendment removed that list as the discriminator, so the spec had started
  asserting the rows were correct rather than naming a gap.
- 2026-08-26 — review-spec round 2 — APPROVED — 0 blocking / 2 advisory (scoped re-review).
- 2026-08-26 — review-code round 2 — **classified as a STALL, and the loop was stopped and gated**
  rather than run again. 3 blocking / 2 advisory, and all three blocking findings were inside round 1's
  own fix, which is shape (b) of the stall definition: the previous round's fix carrying the next
  defect in the same comment block and the same plan paragraph.

  **The repeating root cause, named rather than patched:** prose that states a live count or command
  result about the file it lives in. Round 1's B3 corrected a false grep claim; round 1's fix wrote two
  new counts that its own existence falsified, taking `grep -c 'feed-row"'` from 1 to 2 by quoting the
  pattern and `grep -c 'feed-row'` from 11 to 16 by adding lines. That is self-invalidating by
  construction, and pasting fresh numbers only resets the clock. **Nick's decision, 2026-08-26: fix the
  four named items and stop, without a third prose review.** The grounds: every finding after round 1's
  B1 and B2 was about engineering-record prose rather than product behaviour, and the product code was
  byte-identical on every non-comment line to `dc941e3` throughout, with all seven gates and 1098 tests
  green.

  The four fixes: the gate comment's counts are now PINNED to `dc941e3` and re-verified there (1 and
  11), and its closing rule was replaced, because "count an identifier by the identifier" yields 16
  here and silently counts `feed-row-all` and `feed-row-menu-trigger`; the plan's mutation 4 cause 1
  lost a false counterfactual; mutation table row 4 stopped naming `setOpenMobile(false)`, which
  `grep -c` shows 0 times in `ReaderSidebar.tsx`; and the two stale grep claims in this Execution log
  were marked SUPERSEDED at the quote, per phase 3's convention, by the session, since the Execution
  log is the session's own artifact.

  **The counterfactual was the session's error, not the plan author's.** Review round 1 asserted the
  mobile leg "would have redded even if close and focus were separable", the session passed that on
  verbatim, and it is false: against a separable implementation the mutant swaps only the close,
  `toggleSidebar()` still closes the drawer on mobile, the untouched marker still lands focus, and every
  term of the predicate holds. Two legs on one call site supply REACH; step 3's coupling supplies the
  RED.

  The plan author's own sweep then found three further unpinned counts and pinned them, and found that
  step 3's opening carried row 4's root cause a second time by prescribing a `setOpenMobile(false)` call
  site that the implementation never created.
