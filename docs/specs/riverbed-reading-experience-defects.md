# Reading experience defects found in 1.7

Epic: #66. Children: #80, #81, #82, #83, #90, #96, #97, #98.

Status: written 2026-09-11 from a grilling session with Nick. Every decision below was taken by
Nick in that session, or is a fact read out of the code at `b7a732f` and named as such.

## Problem Statement

The 1.7 reading experience is shipped and RVBD-2 is Done, and eight defects have been found in
real use since. They are not one defect with one cause, and grouping them as "the reader feels
wrong on a phone" hides that. They fall into four groups.

**The page moves while you read it.** In River mode, an item that disappears pushes the remaining
items up, and the line you were reading moves. This happens in two different ways that feel the
same and are not the same code. When the 30 second dwell retires an item that has scrolled above
the viewport, the reader already corrects the scroll position, and the result is still jittery
(#90). When you dismiss an item yourself, by swiping it, by pressing the Mark read button, by
pressing `m`, or by saving it, nothing corrects anything (#82). The viewport work that shipped in
1.7 exists to hold your reading position still, and both of these undo it.

**Content runs off the side of the screen on a phone.** An article whose body contains a YouTube
embed renders the player at its intrinsic width, past the right edge of the column, so the player
title and its controls are unreachable (#97). An article whose body contains a bare URL of about
eighty characters renders that URL on a line wider than every paragraph around it (#98). Either one
turns the whole article sheet into a page that pans sideways, which takes the sheet toolbar with it:
the Back button and the "N of M" counter slide off the left edge and cannot be reached (#96).

**A row in the list will not take a gesture.** When a list row holds a long URL, swiping it left or
right does nothing, so the one touch route to mark read and to save is gone for that row (#83).

**A row in the list hides its own text.** On a touch device the row action cluster is always
visible, and the fading wash behind it covers about 145px of a 390px row, so the end of the title
and the summary are painted over (#81).

A fifth item rides along because it is in the same code and cannot ship on its own: `relativeTime`
reads `Date.now()` during render, so an article row can fail hydration and React discards the server
HTML for that subtree (#80). Nothing is reported broken for a user today.

## Solution

Eight fixes, one project branch, one pull request. Each fix removes its own cause rather than its
symptom, and each one is proven by an assertion added to a gate that already runs.

**Hold the reading position when content leaves from above.** Removal moves things by definition:
when you dismiss a row in the middle of the screen, the rows below it move up, and that is correct.
The defect is only about content that leaves from ABOVE the viewport top, which moves the line you
are reading. The reader already has the correct mechanism for this, in the retirement path: remove
inside a `flushSync`, sum the removed heights out of the virtualizer's measurement cache, and write
the scroll position back in the same frame. Today only two of the eight removal sites do that. One
shared removal helper makes it structural, so a site added later cannot forget it.

**Contain the content that overflows, then stop the container from panning.** Give the prose class
containment rules for `iframe`, `video`, `embed`, `object` and `svg`, with an aspect ratio rule so a
width cap does not squash a player into a letterbox. Diagnose why the existing `break-words` does
not take effect on a bare URL and fix that cause. Then make the article sheet scroll on one axis
only, so a future oversized child is clipped rather than turned into a page wide pan.

**Make the row text break, so the row stops being a scroll container.** The row's swipe handler has
no ancestor check and rejects nothing. The row's text uses `line-clamp` and `truncate`, both of
which compile to `overflow: hidden`, and an `overflow: hidden` box whose content is wider than it is
scrolls horizontally. Making an unbreakable URL break removes the scroll container, and the gesture
reaches the row's handler again.

**Take the action cluster off the list row on a touch device.** The cluster is gated on
`pointer-coarse`, which is the input device and not the screen width. On a mouse it is hidden until
hover and covers nothing. On touch it is always visible and covers the text. Swipe left already
marks read and unread, and swipe right already saves, so a touch user loses no action.

**Accept the timestamp hydration mismatch, deliberately.** Suppress the hydration warning on the
time element, and sweep for the rest of the class so the decision covers more than one call site.

## User Stories

1. As a River mode reader on a phone, I want the line I am reading to stay where it is when an item
   above it disappears, so that I do not lose my place.
2. As a River mode reader, I want the 30 second auto dismissal to keep running, so that items I have
   already read clear themselves without my attention.
3. As a River mode reader, I want the 30 second auto dismissal to be visually calm, so that the page
   does not jump while my eyes are on it.
4. As a reader who swipes a row away, I want the content above the viewport to hold still, so that
   the swipe costs me no reading position.
5. As a reader who presses the Mark read button, I want the same stability as the swipe, so that the
   action I choose does not change how the page behaves.
6. As a reader who presses `m`, I want the same stability again, so that the keyboard route is not a
   second class route.
7. As a reader who saves an item from the list, I want the same stability, so that saving does not
   move the page.
8. As a reader closing an article sheet that queued removals, I want the same stability, so that the
   deferred sweep does not move the page either.
9. As a reader watching a row slide out after a swipe, I want the row to keep its space for the whole
   slide, so that the animation does not fight the correction.
10. As a reader dismissing an item that is on screen, I want the rows below it to move up normally,
    so that the list does not leave a hole where the item was.
11. As a phone reader opening an article with a YouTube embed, I want the player to fit the column,
    so that I can read its title and reach its controls.
12. As a phone reader opening an article with a YouTube embed, I want the player to keep its aspect
    ratio, so that it is not squashed into a letterbox by the width cap.
13. As a phone reader opening an article containing a `video`, `embed`, `object` or `svg`, I want the
    same containment, so that the next oversized element type is not the next bug report.
14. As a phone reader opening a Reddit self post containing a bare URL, I want the URL to break
    mid token and stay inside the column, so that the article does not overflow.
15. As a phone reader, I want ordinary prose to keep wrapping the way it does today, so that the URL
    fix does not make normal paragraphs break mid word.
16. As a phone reader opening an article whose headline is a bare URL, I want the headline to break
    too, so that the title path is fixed alongside the body path.
17. As a phone reader with an article open, I want the sheet never to scroll sideways, so that the
    toolbar stays where I can reach it.
18. As a phone reader with an article open, I want the Back button and the "N of M" counter to stay
    at the sheet's left edge at every scroll position, so that I can always leave the article.
19. As a phone reader of an article containing a wide code block or a wide table, I want that element
    to keep scrolling sideways inside its own box, so that the sheet level fix does not take away a
    control I use.
20. As a reader of a list row that holds a long URL, I want the swipe to work, so that the row is not
    the one row I cannot action by gesture.
21. As a reader of any list row, I want swipe left to mark read and unread, so that the gesture means
    one thing on every row.
22. As a reader of any list row, I want swipe right to save, so that the gesture means one thing on
    every row.
23. As a reader of the list on a touch device, I want the full width of the row for the title and the
    summary, so that no part of the text is painted over.
24. As a reader of the list on a touch device, I want the action cluster gone, so that the fading
    wash that hid the text goes with it.
25. As a reader of the list with a mouse, I want the hover action cluster to stay, so that I keep a
    pointer route to Mark read and to Save where there is no swipe.
26. As a reader of the list with a mouse, I want the cluster to stay hidden until I hover, so that
    nothing covers the text while I read.
27. As a reader whose row was auto read in River mode, I want the inline Undo control to keep
    working, so that the #81 change does not take away the recovery route.
28. As a reader on a slow connection, I want an article row not to flash or re-render on hydration,
    so that the first paint is the paint I keep.
29. As a maintainer, I want compensation to be structural rather than opt in, so that the next
    removal site added to the reader cannot reintroduce this defect.
30. As a maintainer, I want each fix proven by an assertion that fails when the fix is reverted, so
    that no fix in this epic is unwitnessed.
31. As a maintainer, I want the number of browser gate runs to stay flat, so that fixing eight
    defects does not make every future change slower to prove.
32. As Nick, I want to check the finished branch on my own phone before it merges, so that a defect I
    found by using the product is accepted the same way.

## Implementation Decisions

### Groups and their order

The eight defects are not independent. #98 (the URL does not break) is a cause that #83 and #96 both
express, so it is fixed first. Phase planning happens after this spec is approved, and the order is
decided there; this spec records only the dependency.

### #82: one shared removal helper

There are eight sites in the reader route that remove items from the rendered list. Two of them, the
list retirement pass and the grid retirement pass, compensate the scroll position. Six do not: the
manual Mark read, the swipe exit, the save (which is terminal), the deferred sweep when the sheet
closes, the scope sweep, and the outbox driven removal.

Decision: extract ONE removal helper that every one of the eight sites calls. Compensation becomes
the default behaviour of removing an item, not something a call site opts into. Nick chose this over
patching only the sites the defect names, on the ground that the defect IS that compensation is opt
in.

Decision: the helper compensates ONLY for removed items whose box sits entirely above the viewport
top. An on screen removal lets the rows below move up, because that is what removal means to a
reader, and holding the position there would leave a visible hole.

Decision: the mechanism is the one the retirement path already uses and a gate already proves. Remove
inside `flushSync`, sum the removed heights from the virtualizer's measurement cache, and write the
scroll position back in the same frame. CSS scroll anchoring was considered and rejected: the grid
container deliberately sets `overflow-anchor: none` so that its gate measures the application's
compensation rather than the browser's, and adopting anchoring would put two mechanisms in the same
codebase.

Constraint: the swipe exit path must keep its existing contract. A swipe committed row leaves the
list only when the slide has FINISHED and the mutation has SETTLED OK, both and never either alone.
The helper is called at the removal moment, which is after the slide, so the row keeps its slot for
the whole animation and the compensation happens once.

### #90: diagnosis is the deliverable

The 30 second retirement path already compensates, and a gate already asserts that it does. So the
reported jitter is not explained by the absence of compensation, and this issue cannot be given
acceptance criteria before it is diagnosed. Nick chose to keep #90 inside the epic with its
acceptance criteria written as the diagnosis output, rather than deferring it to a follow up issue.

Decision: keep the 30 second dwell. The timer is the product idea of River mode, and the jitter is
explained by the shift, not by the existence of the timer.

**Reversed 2026-12-30 (riverbed#87).** The timer is gone: iOS 27 can throw the scroll correction away
while the list is gliding. Read articles stay until a refresh. See section 8 of
`docs/diagnoses/riverbed-90-jitter.md`.

Standing hypothesis, to be proved or discarded by the diagnosis, not assumed: the list scroll
container leaves `overflow-anchor` at its default `auto` while the application writes the scroll
position in the same frame, so the browser's own scroll anchoring and the application's correction
both act on one scroll position. The grid container already sets `overflow-anchor: none` for exactly
this reason, and the list container sets nothing. A second candidate is the coarse re tick, which
re runs the retirement pass on a fixed interval independent of the dwell.

The diagnosis must reproduce the jitter before any fix is written. A fix with no reproduction gives
a gate that passes without proving the jitter is gone.

### #83: fix the cause, not the gesture

Fact, read at `b7a732f`: the row's touch handlers reject nothing. They test only horizontal against
vertical displacement and a threshold. There is no ancestor chain check on the row at all. The
similar check that exists on the article sheet walks ancestors and bails when it finds a box wider
than its client box.

Decision: do NOT copy that guard onto the row. The row wrapper itself sets `overflow-hidden`, so it
reports a scroll width greater than its client width whenever any descendant overflows, and the
guard would bail on every row that has the defect.

Decision: make the row's text break. The row's summary uses `line-clamp` and its condensed title and
feed title use `truncate`; both compile to `overflow: hidden`, which makes those boxes horizontally
scrollable when an unbreakable URL is wider than the column. No word breaking rule exists anywhere in
the row subtree today; the only word breaking in the reader is on the article sheet's title and prose
classes. Adding the rule removes the scroll container, and the gesture reaches the handler.

The `truncate` case needs its own treatment, because `white-space: nowrap` means a word break rule
alone does not apply to it.

### #81: the gate is the pointer type, not the screen width

Fact, read at `b7a732f`: the list row's action cluster is hidden by default and revealed by
`group-hover`, `focus-within`, `pointer-coarse`, or by the row being in the just marked set. Nothing
about it consults a breakpoint, a window width, or a mobile flag. The wash behind it is an inline
`linear-gradient` on the same element, and the element's own comment records it measuring 145px of a
390px row. The density gate that used to restrict `pointer-coarse` to the condensed density was
removed on 2026-08-23 by the commit that made the row buttons tappable.

Decision: remove the cluster from the LIST layout on a coarse pointer only. The hover cluster on a
fine pointer stays, because it is hidden until hover and covers no text.

Consequence, checked: a touch user loses nothing. Swipe left maps to read or unread depending on the
row's current state, and swipe right maps to save. That mapping is a single pure function and is the
one source of truth for what a row swipe does.

Constraint: the just marked branch must keep working. In River mode an auto read row stays in the
list, dimmed, with an inline Undo, and that Undo is the recovery route for an automatic action. The
#81 change must not take it away.

The GRID layout is untouched. Its card lays the actions out inline with no opacity gate and no wash,
so it has neither half of this defect.

### #97: containment for the element types that have none

The prose class already contains three offenders: images get a max width and an automatic height,
`pre` gets a max width and its own horizontal scroll, and `table` becomes a block with its own
horizontal scroll. There is no rule for `iframe`, and none for `video`, `embed`, `object` or `svg`,
all of which have the same failure mode.

Decision: add all five in the same block, with an aspect ratio rule on `iframe` so that capping the
width does not squash a 16:9 player.

### #98: diagnose before adding a class

The prose class already sets `break-words`, which is `overflow-wrap: break-word`. The reported
screenshot proves that rule is not taking effect, so adding another class is not a fix.

Two known reasons the rule fails while looking correct in source. First, `overflow-wrap: break-word`
does not reduce an element's minimum content width, so if an ancestor sizes to its content instead of
to the column, the box widens and no break is ever needed; the candidate ancestors are the article
view wrapper and the flex children of the sheet content, none of which set a minimum width of zero.
Second, `overflow-wrap: anywhere` DOES reduce the minimum content width, and is the usual correct
value for feed HTML.

Decision: find which of the two applies, fix that, and cover the article title path in the same
change. The title class carries the same value and the same exposure, and its own docblock records a
real 469px overflow from a bare URL title.

### #96: one scroll axis at the sheet, without breaking the child guard

Decision: the sheet scrolls on the vertical axis only, and its flex children get a minimum width of
zero so that a wide child cannot widen the column.

Constraint: the sheet's existing touch end handler walks the ancestor chain and bails out when it
finds a box that genuinely scrolls sideways, so that a wide code block or a wide table keeps working.
Removing horizontal scroll at the sheet level must not make that check unreachable or always false.

### #80: accept the mismatch on the time element

Fact: `relativeTime` computes minutes from `Date.now()` and the list layout branch of the article
card body calls it during render. This is verbatim the case React's own hydration mismatch message
names. Two real occurrences were observed in a dev server log, mismatching "now" against "10m", on a
row carrying a gate fixture that deliberately skews the browser clock ten minutes.

Decision: suppress the hydration warning on the time element. React's own documentation names a
timestamp as the legitimate case for it. The alternatives each buy a new defect: computing on the
server and passing the string down makes the value stale until the next render, and filling it in
after mount costs a visible swap on first paint, which is the exact class of flash the 1.7 work spent
effort removing.

Decision: sweep for `Date.now()`, `new Date()` and `performance.now()` read inside a component body,
so the decision covers the class rather than one call site. Any other site found is reported, and is
fixed under this decision only if it is also a timestamp.

## Testing Decisions

### What makes a good test here

A test asserts what a reader can observe, and it fails when the fix is reverted. Two rules follow
from defects this repository has already shipped.

An assertion that passes while the product is broken is this project's top priority defect class.
Every assertion added under this spec is mutation tested before it is trusted: revert the fix, run
the gate, and confirm the new assertion is the one that fails.

An assertion must measure the element that is actually wrong. A previous all clear on a real
overflow came from measuring `document.body` instead of the overflowing element, so overflow
assertions name their element.

### Seams

Six seams, five of which already exist. Nick approved this set on 2026-09-11.

1. The phone width browser gate. It already drives a 390px viewport, already asserts the document
   does not scroll sideways after six flows, and already measures per element overflow on the
   article sheet's headline, body, code block and table. It takes #83, #96, #97 and #98.
2. The coarse pointer touch gate. It already drives a coarse pointer, already asserts the action
   cluster's computed opacity at three densities, and already runs a real hit test at a button's
   centre. It takes #81.
3. The mode contract gate. It already asserts that River auto read leaves the row in the list dimmed,
   that Undo restores it, and that a manual Mark read removes the row immediately. It takes #82: the
   scroll stability assertion attaches to a step that already performs the removal.
4. The retirement gate. It already owns the 30 second path, the dwell constant, the settle clocked
   dwell, the grid anchor, and the `overflow-anchor: none` precondition. It takes #90.
5. The existing unit test environment. It takes #80's sweep and the pure parts of the other fixes.
6. ONE new seam: the shared removal helper of #82 is a pure module with its own unit test, in the
   same form as the existing pure decision modules for retirement and for swipe exit. It is the only
   new seam, and it is pure, so the removal rule gets an oracle without a browser.

### The cost rule

Zero new gate files. Nick's constraint is that fixing eight defects must not slow down every future
change, so each fix extends a gate that already runs rather than adding a browser launch. New
fixtures are added inside the existing gates: an article containing a 560x315 iframe, an article
whose body is a single ninety character URL, and an article whose headline is a bare URL.

### The full suite runs once

The reader suite does NOT run per phase. It runs once, on the finished branch, before the pull
request merges. Per phase, a phase runs its own gate and the unit tests. The suite exists to catch
cross fix regression, and one run at the end catches that as well as seven runs do.

### Existing assertions this work falsifies

The #81 fix makes existing assertions fail, and that is expected rather than a problem to route
around. The coarse pointer gate asserts the cluster's computed opacity is 1 at all three densities.
The swipe feedback gate asserts cluster opacity per density, and its own header already records that
two of those assertions were reversed on 2026-08-23 and now assert the opposite of their original
intent.

Decision: invert them to the new intent, and record the reason in each gate's header beside the
existing note. An assertion that the cluster is ABSENT on a coarse pointer is the proof that #81
stays fixed.

### Browser and acceptance

Chromium at a 390px viewport is accepted as proof. All of the overflow defects were observed on iOS
Safari, and all of them reproduce from the viewport rather than from the engine, so a WebKit gate is
not bought here. Nick's own check on his phone is the final acceptance for the branch, and the gates
are what stop the regression.

### Per issue acceptance

- #81: on a coarse pointer, the list row renders no action cluster and no wash, at every density.
  The row's full width is available to its text. On a fine pointer, the cluster is still absent until
  hover and present on hover. The River auto read row still offers its inline Undo. Swipe left still
  marks read and unread, and swipe right still saves.
- #82: with content scrolled so that a row sits entirely above the viewport top, removing that row by
  each of the six previously uncompensated routes leaves the scroll position of the first visible row
  unchanged. Removing an on screen row still moves the rows below it up. Reverting the helper on any
  one route fails the assertion for that route.
- #83: a list row whose title or summary contains a ninety character URL has a scroll width equal to
  its client width, and a swipe on that row commits the same action it commits on a plain row.
- #90: acceptance is written from the diagnosis. The diagnosis output names the cause, states the
  evidence that proves it, and states the observable the fix will change. Nothing is fixed before
  that document exists.
- #96: the article sheet's scroll width equals its client width at 390px with both a wide embed and a
  long bare URL in the body. The toolbar's Back control and counter remain inside the viewport at
  every scroll position. A wide code block still scrolls sideways inside its own box.
- #97: a rendered `iframe` in a fixture article is no wider than the article content box at 390px,
  and its rendered aspect ratio is within tolerance of its source ratio. The assertion is on the
  iframe element, not on the sheet and not on the body.
- #98: an article whose body is a single ninety character URL has an article content box whose scroll
  width equals its client width at 390px. A second case does the same for a bare URL title against
  the article view wrapper. Ordinary prose still wraps at word boundaries.
- #80: a unit test covers the sweep's outcome, and the suppression is verified by the absence of the
  hydration error in the gate run that previously produced it.

## Out of Scope

- **#95, the React render test harness.** It buys tooling rather than fixing a defect, and Nick's
  standing decision is that a test framework earns its cost across many tests, not one. The eight
  defects here are layout, overflow and scroll defects, which a browser gate witnesses better than a
  render test would.
- **#99, the stale acceptance criteria in the 1.7 spec.** It stays outside the epic. It may ride this
  epic's pull request opportunistically, because the repository forbids a documentation only pull
  request and this branch carries code, but it is not a deliverable of this epic and no phase depends
  on it.
- **Removing the 30 second auto dismissal.** Nick's decision is to keep the timer and fix the shift.
- **Adopting CSS scroll anchoring as the compensation mechanism.** Rejected in favour of the
  application's existing mechanism, to keep one mechanism rather than two.
- **A WebKit browser target in the gates.** Chromium at 390px is accepted.
- **Any change to the grid layout's action buttons.** The grid card has neither the opacity gate nor
  the wash, so it does not carry #81.
- **New gate files.** The cost rule is explicit.
- **Reopening RVBD-2.** The 1.7 reading experience epic is Done, and these are regressions found
  after it shipped, which is why they have their own epic.

## Further Notes

**No build log capture.** Epic #66 carries no project label, by Nick's call on 2026-08-28, so this
epic produces no build log entry.

**Delivery shape.** One long lived project branch for the epic, one pull request to main at the end,
phases inside it. The worktree is bootstrapped after this spec is approved, not before, because a
spec carries no code and an idle lane holds two Mailpit ports another lane may want.

**#82 and #90 are two tickets on purpose.** They describe the same felt experience and they are two
different code paths. Merging them would let #90 ride along unfixed under #82's green gate, which is
the failure mode this repository has already paid for elsewhere.

**Facts in this spec are pinned to `b7a732f`.** Every claim above that describes what the code does
today was read at that commit. If a claim is falsified during implementation, the finding is recorded
rather than worked around silently.

**No CONTEXT.md and no ADRs exist in this repository.** There was no domain glossary to draw
vocabulary from and no architecture decision record to respect or contradict. This spec uses the
code's own names: `layout` is `list` or `grid`, and `mode` is the separate axis that River belongs
to. River is a MODE, not a layout, and the spec keeps that distinction because mixing them has
already caused confusion in the issue bodies.
