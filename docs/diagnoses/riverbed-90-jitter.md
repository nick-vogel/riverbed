# riverbed#90: the 30 second retirement and the jitter

Diagnosis written 2026-09-11 against `d9a6d2b` (after #124's extraction and #82's routing, which both
changed this path the same day). Lane: `riverbed-66-removal`, app on `http://localhost:3020`,
database `riverbed-66-removal`.

The ticket asked for a diagnosis and nothing else. No application source file was changed.

**Headline: the reported shift was NOT reproduced ON A DESKTOP ENGINE. The compensation is exact to
the pixel in every scenario measured, in two engines. The standing hypothesis is DISCARDED by a
direct control. What IS reproducible on this path is frame cost.**

**AMENDED 2026-09-11, SAME DAY, BY THE REPORTER. Read section 7 before acting on anything above.**
Sections 1 to 6 stand as written and every measurement in them holds. What changed is the
CONCLUSION. Nick reported, after reading this, that the items DID visibly move up, and that it
happened ON HIS PHONE AS HE SCROLLED. That is primary evidence, it is not contradicted by anything
measured here, and it lands precisely in the one gap section 6 named as undetermined. The defect is
real, it is a DISPLACEMENT, and it is specific to a real device under momentum scrolling.

**CLOSED 2026-12-30 by riverbed#87.** Section 8 has the measurement on iOS. The timed removal that this
whole document is about is gone.

The frame-cost finding survives as a SEPARATE defect on the same path. It is no longer offered as an
explanation of what the reporter saw.

---

## 1. The reproduction

### The script

`scripts/probe90.mjs`, a temporary Playwright probe, deleted after the run. Its source is preserved
at `/tmp/claude-502/probe90.mjs` and its complete output at `/tmp/claude-502/probe90-trace.txt`.

It is not a gate. It sets no lane variables, so `scripts/lib/lane.mjs` derives the server, the
mailbox and the database from the script's own location. It declares `requireLane({ server: true,
mail: true })`, so both proofs run before it measures anything. It seeds its own feed and its own
user per leg, and it cleans them up through `_fixture-cleanup.mjs`.

### What it does per leg

1. Logs in over OTP as a fresh user, subscribes that user to one fresh feed of 40 items (200 for the
   fling legs), and pins River, list and comfortable.
2. Scrolls six rows fully past the visible top in 110px steps, so the auto read observer sees each
   row intersect and then exit, which is the only way an `'auto'` mark is issued.
3. Wraps `scrollTop` on the list container instance, using the `Element.prototype` descriptor. Every
   application write is then timestamped, valued and given a stack, so a write can be attributed to
   `removeWithCompensation` rather than inferred.
4. Samples every animation frame for 45 to 60 seconds across the real 30 second dwell.
   `READ_RETIRE_DWELL_MS` was not lowered.

### What it samples per frame

- `scrollTop`.
- The rendered row count.
- The top edge of every rendered row, relative to the list container's own top edge.
- **`disp`, the visible displacement**: the median of `top_now - top_previous` over the rows present
  in BOTH frames. This is the reader's complaint measured directly. It is how far the content on
  screen moved this frame, and it is independent of the scroll offset arithmetic, of the row count,
  and of the compensation's own numbers.
- The id of the row occupying a fixed viewport point, re-resolved every frame.

### The eight legs

| Leg | Engine | Scenario |
|---|---|---|
| `as-shipped` | Chromium | six rows past the top, list held still across the dwell |
| `anchor-off` | Chromium | same, with `overflow-anchor: none` forced onto the list from a stylesheet |
| `reading` | Chromium | continuous wheel scrolling for 55 seconds across the dwell |
| `mobile` | Chromium | 390x844, touch, repeated real flings through `Input.synthesizeScrollGesture` |
| `mobile-anchor-off` | Chromium | same, with `overflow-anchor: none` forced |
| `sheet` | Chromium | article opened, held 40 seconds past the dwell, then closed |
| `as-shipped`, `reading` | WebKit | the same two, in the engine that implements no scroll anchoring at all |
| `no-comp-auto`, `no-comp-none` | Chromium | the control: the application's own compensation write suppressed from the page |

### The raw trace of the defect as reported

Here is the retirement firing, list held still, exactly as the ticket describes the moment:

```
--- VISIBLE DISPLACEMENT NOT EXPLAINED BY THE SCROLL OFFSET (|residual| >= 1px): 2 frame(s)
  t=35879ms residual=-520px  content moved 0px  scrollTop 660 -> 140 (d=-520)  rows 14 (d=-5)  appWrites=660->140
  t=40861ms residual=-104px  content moved 0px  scrollTop 140 -> 36 (d=-104)  rows 13 (d=-1)  appWrites=140->36
```

Read `content moved 0px`. Five rows left the list, the scroll offset moved 520px, and **not one pixel
of content moved on screen**. The row at the fixed viewport point did not change, in any leg, at any
point, except when the reader's own scrolling moved it there.

The same shape holds under a fling on a phone viewport, where the scroll is compositor driven and a
main thread offset write could have fought it:

```
  write t=43274ms 12481 -> 12377: offset travelled 10 frames BEFORE=41px, 10 frames AFTER=43px; content moved BEFORE=41px, AFTER=43px
```

The scroll velocity before the write and after it are the same. The fling was not cancelled, not
stalled and not deflected.

**So the reproduction failed on its own terms. There is no shift to diagnose in this code.**

---

## 2. The measurement

### 2a. Visible displacement: zero, everywhere

Across the eight legs, over roughly 45,000 sampled frames in two engines, the number of frames on
which the content moved by an amount the reader's own scrolling does not account for is **zero**.

On every frame carrying a retirement write, `disp` is 0 while `scrollTop` changes by exactly the
removed rows' height. That is the signature of a compensation that is exactly right: the content
above the viewport shrank by N, the offset fell by N, and the pixels under the reader's eyes did not
move.

### 2b. The compensation is exact, and it is the only thing holding the list

The control leg suppresses the application's own write, and only that write, by matching
`removeWithCompensation` in the setter's stack. Nothing else is touched.

```
RUN no-comp-auto (list overflow-anchor: auto)
  t=35845ms residual=-520px  content moved -520px  scrollTop 660 -> 660 (d=0)  rows 19 (d=0)  appWrites=660->140 [SUPPRESSED]

RUN no-comp-none (list overflow-anchor: none)
  t=35764ms residual=-416px  content moved -416px  scrollTop 660 -> 660 (d=0)  rows 19 (d=0)  appWrites=660->244 [SUPPRESSED]
```

With the application's write suppressed, the content jumps up by the full removed height, in ONE
frame, and the two `overflow-anchor` values behave identically. Compare the same measurement with the
write allowed through: `content moved 0px`.

### 2c. The frame cost, which is the one thing that is measurably wrong

Every frame that carries a retirement write costs several times a normal frame.

| Leg | median frame gap | gap on the frames the writes landed on |
|---|---|---|
| `as-shipped`, still | 8ms (p95 10ms) | 78ms, 55ms |
| `anchor-off`, still | 8ms (p95 10ms) | 75ms, 62ms, 62ms |
| `mobile`, flinging | 8ms (p95 14ms) | 12 to 52ms, median about 17ms, 72 writes |

In the fling leg the writes arrive **every 200ms for 20 seconds and more**, 72 of them, each removing
exactly one row:

```
  gaps between consecutive writes (ms): 239, 207, 179, 2166, 180, 211, 240, 199, 179, 203, 210, 237,
  206, 179, 209, 206, 237, 1091, 198, 193, 205, 213, 226, 196, 194, 210, 206, 227, ...
```

That is about five long frames per second, sustained, while the reader is flinging.

### 2d. One dwell is answered by more than one pass

The coarse tick's real consequence, measured rather than assumed. One batch of six rows whose dwells
expired together was answered by:

- two passes 5 seconds apart in `as-shipped` (five rows, then one);
- three passes in `anchor-off`, two of them 64ms apart (four rows, then one, then one);
- one single pass in WebKit (all six at once);
- seven separate passes, one row each, in the Chromium `reading` leg;
- 72 separate passes, one row each, in the fling leg.

`decideListRetirement` retires every eligible candidate it is given, so this is not a prefix rule. It
is the pass firing far more often than rows become due: trigger 1 is the virtualizer's visible range
change, which fires on scrolling, and the pass's own `scrollTop` write changes that range. So during
continuous reading each row gets its own `flushSync` commit, its own forced layout and its own scroll
write, rather than being batched.

---

## 3. The cause

### What is NOT the cause, proved

**The content does not move.** Eight legs, two engines, 45,000 frames, zero frames of unexplained
displacement. Anything that claims the reader sees items shift up under the 30 second retirement in
THIS code contradicts a direct measurement of the rows' own screen positions.

**The reported shift is therefore not present in the current code.** #124 and #82 landed the same day
this ticket was worked, and `removeWithCompensation` is now the single remover. The most economical
reading of the evidence is that the ticket describes code that has since been replaced, and that its
shift is already closed by the work it was blocked on.

### What IS the cause of a jittery feel on this path, with the evidence

**The retirement pass performs a synchronous React commit, a forced layout and a scroll write once
per retiring row, on the animation frame, at a cadence set by the reader's scrolling rather than by
the dwell.** Each one costs a frame of 12 to 78ms against a median of 8ms, and during a drain they
arrive about five times a second.

The evidence is 2c and 2d together:

1. Every write lands on a frame several times the median (2c). The effect is the same under both
   `overflow-anchor` values and in both engines, so it is the work, not the scroll mechanism.
2. The writes are one per row, not one per batch, and they arrive every 200ms (2d). A reader flinging
   through a river that is draining therefore loses frames continuously, which is what "very jittery"
   describes when nothing is moving that should not.

A dropped frame during a fling and a shift of the reading position feel alike to a reader and are not
alike in the code. This diagnosis says the second one is gone and the first one is real.

### The rivals, and what rules each one out

**Rival 1, the standing hypothesis (two mechanisms on one scroll position).** Ruled out by 2b. See
section 4.

**Rival 2, the coarse re-tick `RETIREMENT_TICK_MS`.** Ruled out as a cause of MOVEMENT: in the still
legs the tick's passes moved the content 0px, and the second pass 5 seconds after the first was as
clean as the first. It is NOT ruled out as a contributor to the frame cost, and 2d shows it is not
even the dominant trigger during reading: the range change fires the pass every 200ms, forty times
faster than the 5 second tick.

**Rival 3, the browser cancelling a fling when the application writes the offset.** Ruled out by the
velocity measurement in 2c and section 1: the offset travelled in the ten frames before each write
and the ten frames after are equal, 72 times over.

**Rival 4, the article sheet's scroll restore racing the deferred retirement sweep.** Ruled out by
the `sheet` leg. The close produces two `restore` writes of 660 to 660 (no-ops) and then one
retirement write of 660 to 36, all within 74ms, and `disp` is 0 on every frame of it.

**Rival 5, the browser clamping the offset at the bottom of a shrinking list.** Observed, and benign.
In the 40 item fling leg every application write was a no-op (`was` already equalled the value to be
written) because the reader had reached the end of a list that kept shrinking, and the clamp had
already moved the offset by exactly the removed height. `disp` was 0 there too. The 200 item fixture
was added so the fling legs never reach the bottom, and the finding is unchanged without the clamp.

---

## 4. The standing hypothesis: DISCARDED

> The LIST scroll container leaves `overflow-anchor` at its default `auto` while the application
> writes `scrollTop` in the same frame, so the browser's own scroll anchoring and the application's
> correction may both act on one scroll position.

**DISCARDED.** The hypothesis has no premise: Chromium's scroll anchoring does not act on this
container at all, so there is only ever one mechanism on the list's scroll position.

The line of evidence that decides it is the control in 2b. With the application's own compensation
suppressed and `overflow-anchor` left at `auto`, the content jumped up by the full 520px of removed
rows and `scrollTop` did not move by one pixel. Scroll anchoring had every opportunity and did
nothing. Forcing `overflow-anchor: none` produced the same jump. Two further lines agree:

- Forcing `overflow-anchor: none` onto the list changed no measurement in any unsuppressed leg. Same
  zero displacement, same exactness, in the still legs and under a fling.
- The `scrollTop CHANGED WITH NO APPLICATION WRITE ON THAT FRAME` count is 0 in every still leg and
  every sheet leg. There is no unattributed adjustment to find.
- WebKit, which implements no scroll anchoring at all, behaves identically to Chromium, including
  `content moved 0px` on every write frame.

**Why the grid differs, and why this does not contradict the grid's recorded measurement.** The grid
renders cards in normal flow, so removing a grid row is an in-flow layout change and Chromium's
anchoring acts on it, exactly as the comment in `ReaderItemList.tsx` measured (400 to 244 with no
script writing it). The list does not render in flow: the virtualizer renders one spacer of the total
height with every row absolutely positioned and moved by `transform`. Removing rows changes the
spacer's height and the surviving rows' transforms, and a transform is not a layout change that
scroll anchoring tracks. The grid's opt out is right and the list needs no equivalent.

**The practical consequence for the fix.** Adding `overflow-anchor: none` to the list container would
change no observable behaviour, and a gate assertion written against it would pass without proving
anything. That is the outcome the ticket set out to avoid, and the diagnosis is what avoids it.

---

## 5. The observable a fix would change

The compensation is correct, so a fix must not touch it. What a fix would change is the NUMBER OF
SYNCHRONOUS COMMITS the retirement path performs, and therefore the number of long frames.

Two observables, each directly assertable from `scripts/gate-retirement.mjs`:

**Observable A, the one to assert: the number of `removeWithCompensation` calls that answer one
batch of expired dwells.** Today it is between 1 and 72 depending on how the reader scrolls, because
the pass is triggered by the scroll rather than by the dwell. A gate wraps `scrollTop` on the list
container instance exactly as the probe does, counts the writes whose stack names
`removeWithCompensation`, and asserts that N rows whose dwells expired inside one window are answered
by ONE write, not by N. Mutation test: revert the fix and the count returns to N.

Today's measured value for block A's own fixture, six rows scrolled past together:

- Chromium as shipped: 2 writes (five rows, then one), 5 seconds apart.
- Chromium with anchoring off: 3 writes, two of them 64ms apart.
- WebKit: 1 write.

The gate already stands exactly where this is measurable: block A already samples before and after
one dwell over six rows, and already knows which rows must retire.

**Observable B, the cost itself, if a number rather than a count is wanted:** the duration of the
animation frame on which a retirement write lands, against the median frame duration in the same run.
Today: 78ms and 55ms against 8ms in the still leg, 12 to 52ms against 8ms under a fling. This is the
observable closest to the reader's experience, and it is the noisier of the two. Prefer A, and treat
B as the reason A matters.

**What a fix must NOT change, and what already asserts it:** `gate-retirement.mjs`'s existing AC 20
assertions. The anchor at a fixed viewport point stays the same item, and the offset moves by exactly
the retired rows' height. Both hold today and both must keep holding.

---

## 6. What could not be determined

**Whether the reporter's jitter was displacement or dropped frames.** The ticket says "shifts items
up", which is displacement, and displacement is measurably absent. Either the reporter's description
is of code that #124 and #82 have since replaced, or the felt jitter was always the frame cost and
the description was an inference about its cause. Nothing in the repository decides this. **Nick is
the only source for it: a reproduction in his own session, on his own device, against a build of
`d9a6d2b`, would settle it in one sitting.**

**iOS Safari itself.** The WebKit leg ran Playwright's WebKit, which is the engine but not the phone.
It shares the property that matters here (no scroll anchoring, so the application's write is the only
mechanism) and it behaved identically to Chromium. What it cannot exercise is iOS's own momentum
scrolling, where a main thread `scrollTop` write during a rubber band or a momentum phase is known to
behave differently from any desktop engine. If Nick reads on an iPhone and still sees a shift, that
is the first place to look, and it needs a real device.

**The absolute frame numbers.** Every leg ran against the Vite dev server with React's development
build (`runWithFiberInDEV` appears in the captured stacks). A production build commits faster, so 78ms
is an upper bound rather than the shipped cost. The RATIO is the finding, not the millisecond: a
retirement frame costs several times a normal frame, and it does so consistently, in both engines and
at both `overflow-anchor` values. Observable A is preferred over B for exactly this reason: a count is
build independent and a duration is not.

**The grid.** This diagnosis is about the list, which is what the hypothesis named. The grid's
compensation is measured rather than computed and has a stated tolerance of about 2px per pass. It was
not probed, and #90's fix should not assume it behaves the same way.

---

## 7. Amendment: the reporter's own reproduction

Added 2026-09-11, after sections 1 to 6 were written and committed at `f299fa4`.

### What the reporter said

Asked the one question sections 3 and 6 said only he could answer, whether the items visibly moved or
the scrolling stuttered while the content stayed put, Nick answered: **the items visibly moved up**,
**on mobile, as he scrolled**.

Both halves matter and they are separable.

- "Visibly moved up" makes this a DISPLACEMENT. The frame-cost defect in section 3 does not move
  anything, so it is not what he saw.
- "On mobile, as I scrolled" places it in the momentum phase of a real device's scrolling, which is
  the single scenario section 6 recorded as untestable here.

### Why the desktop measurement did not catch it, and why that is not a contradiction

The `mobile` leg ran Playwright's CHROMIUM at 390x844 with `Input.synthesizeScrollGesture`. That is a
phone-shaped viewport driven by synthesised touch, and its scrolling is not iOS's scrolling. The
`WebKit` legs ran desktop WebKit, which is the ENGINE but not the platform's scroller.

So the probe covered every combination except the one that matters: a compositor-driven momentum
scroll on a real device. Section 6 said so before the reporter's answer arrived, which is what makes
this an amendment rather than a correction.

### The leading mechanism, INFERRED AND NOT YET MEASURED

Stated as a hypothesis, with the same discipline section 4 applied to the last one. It must be proved
or discarded on a real device, and it must not be assumed.

On iOS, a scroll in its momentum phase is driven off the main thread. `removeWithCompensation`
writes `list.scrollTop` from the main thread, inside a `flushSync`, on an animation frame. A
main-thread write during a compositor-owned scroll is not reliably honoured: it can be overwritten by
the momentum still in flight, or it can cancel the momentum outright. Either way the removal commits
and the compensation does not stick, so the content moves up by exactly the removed height, which is
what the reporter describes.

Section 2d makes this compounding rather than occasional. Under a fling the pass fires at the
virtualizer's range-change cadence, not the dwell's, so 72 writes arrived roughly every 200ms over 20
seconds. Every one of those is a main-thread scroll write attempted during momentum. A defect that
needs a write to land mid-momentum gets 72 chances per fling.

### What would prove or discard it

**One observation, on the reporter's own device, and nobody else can make it.** Read in River on an
iPhone against a build of `0142bb7` or later, scroll so that read rows retire, and watch whether the
content jumps.

- If it still jumps, the mechanism above is live and the fix belongs in how the compensation is
  applied on a compositor-driven scroll, not in the arithmetic, which is exact.
- If it does NOT jump, the shift he remembers was one of the six routes that compensated nothing
  until #82, and #82 closed it. The 30 second dwell is the memorable thing about River, so
  attributing an uncompensated save or mark-read to it is the natural misreading.

That second outcome is a live possibility and must not be dismissed. #82 landed the same day this
ticket was worked, and it changed six removal routes that a reader on a phone would hit constantly.

### What this does NOT change

Section 4 stands. The standing hypothesis remains DISCARDED, and it is discarded for a reason that is
independent of the platform: Chromium's scroll anchoring is inert on this container because the
virtualizer's rows are absolutely positioned and moved by `transform`. WebKit implements no anchoring
at all, so on iOS there is likewise only ever one mechanism on this scroll position. Adding
`overflow-anchor: none` to the list would still change nothing, on any platform.

Section 5's Observable A also stands, but it is now the observable for the FRAME-COST defect, not for
this one. A fix for the displacement needs its own observable, and that observable cannot be measured
in this repository's gate suite, because the suite has no real device. Chromium at 390px is the
epic's accepted proof and Nick's phone check is final acceptance; for THIS defect the order is
reversed, and the phone is the only proof.

### The recommended split

Two defects, one path, and they want different fixes:

1. **The displacement on a real device under momentum.** This is #90 as the reporter meant it. Its
   fix criteria cannot be written until the observation above is made.
2. **The frame cost: one synchronous commit, forced layout and scroll write per retiring row, at the
   reader's scrolling cadence rather than the dwell's.** Measured, reproducible, desktop-visible, and
   with a build-independent observable already stated in section 5. It is a separate ticket under
   epic 66, not part of #90, and it should be opened deliberately rather than ride inside #90.

---

## 8. What iOS does with the correction (2026-12-30, riverbed#87)

Section 7 could not measure the phone. This does, on a **simulated iPhone 18 Pro with iOS 27.2, in
Safari, with a small standalone page** that lays its rows out as the reader's list does (104 px rows,
positioned by `transform`), removes 10 rows above the screen (1,040 px) and writes the corrected
`scrollTop` in the same task. It is not the reader itself, and it is not a real phone.

| What the page did | Rows removed | Jumps |
|---|---|---|
| One removal during a glide, 150 ms and 600 ms after the finger lifted (one run each) | once in each run | 1 in each run, of 1,110 and 1,060 px in one frame |
| Removals all through a session of flicks, with no wait (one run) | 20 times | 19, of 1,043 to 1,105 px |
| Removals after 150 ms without a scroll event (two runs) | 1 and 4 times | 1 (1,045 px), then 0 |
| Removals after one second without a scroll event (two runs) | 6 and 6 times | 0 and 0 |
| The same, with a finger resting on the list (two runs) | 5 and 5 times | 1 in each run, of 2,080 px |
| Rows removed, their space left empty, no scroll write (one run) | 20 times | 0 |

A jump's size includes the glide's own movement in that frame.

- **The write reads back correct and is lost later.** It was right on the next frame and gone about
  50 ms after the write. The reader's own trace looked one frame after the write, so it reported no
  error for a list that then jumped. The trace is deleted.
- **A finger on a gliding list is invisible to the page.** Six flicks in a row sent one `touchstart`.
  The touch pause of #128 waited for an event that does not come.
- **Waiting for the list to stop is not enough**, as the fifth row shows.
- Safari 27's own scroll anchoring did not help, with positioned rows or with rows in normal flow.

WebKit changed how a scroll write acts during a glide in https://bugs.webkit.org/show_bug.cgi?id=187449.
That this change is what undid the earlier fix is likely, not proved.

**What was decided.** Nothing removes rows above the screen while somebody reads. Articles read by
scrolling stay, dimmed, until the reader refreshes, picks another feed or folder, or opens the reader
again (AC 20 in `docs/specs/riverbed-reading-experience.md`). That also ends the frame cost of
section 2c.

**What is left.** A removal by hand still corrects the position, and so does a list that changed above
the screen after an add or an import. Each of those is one write that follows something the reader did.
If it lands during a glide on iOS 27, the page measured here says the list can jump by the height that
changed. That was not measured in the reader.
