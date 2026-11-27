---
title: Phase 5 — selection advance on mark read (RVBD-76)
status: approved
jira: RVBD-86
spec: ../../specs/riverbed-reading-experience.md
phase: 5
created: 2026-08-21
updated: 2026-08-26
---

# Phase 5 — selection advance on mark read (RVBD-76)

Marking an article read from the LIST context drops the selection instead of advancing it: the
list-context `m` branch in `onKey` calls `mark(it.id, …)` and never moves `selectedId`, while the
manual-read branch of `mark`'s `apply` removes the row with `setItems((prev) => prev.filter(…))`. The
selection is then dangling on a removed id, and `j` restarts from index 0.

Three exclusions carry equal weight with the advance itself, and each is stated positively as its own
AC: a mark from inside the open sheet does not advance, River's `'auto'`-source mark does not advance,
and the auto-read row is not removed by the mark at all.

**This phase carries the epic's largest single gate rewrite**, and it happens once. See the finality
note below.

**This file is deliberately coarser than phases 1 and 2** and gets its own just-in-time `review-plan`
pass immediately before implementation.

Closes child issue: **RVBD-76**.

## AC ledger

**Closes in this phase:** AC 13, AC 14, AC 15, AC 16.

AC 16 lands with ACs 13 and 14 as the spec requires: it is the negative guard on the behaviour those
two write, and it cannot precede them.

**Closed already:** AC 1, 2, 3, 27 (pre-deploy half), 29 (phase 1); AC 5, 6, 7, 8, 9, 26 (phase 2);
AC 10, 11, 12 (phase 3); AC 17, 18, 19 (phase 4).

**Open for later phases:** AC 20, 21, 22, 28 (phase 6); AC 23, 24, 25 (phase 7).

## The eight index-keyed rewrites are FINAL

AC 13's advance shifts `gate-keyboard.mjs`'s whole downstream index chain by one. The gate presses `m`
on the first River row early in its run; today that mark leaves the selection dangling, so the first
`j` after it starts from index 0 (`onKey`'s `j` handler does `selectAt(cur < 0 ? 0 : cur + dir)`).
With the advance landed the selection starts one row further on.

Eight currently-green assertions are therefore rewritten, each verified against the file 2026-08-21:

1. `'j crosses the virtualizer window (selection at index 15)'`
2. `'k moves the selection back up (index 14)'`
3. `'ArrowRight moves the selection to the next item (index 15)'`
4. `'ArrowLeft moves the selection to the previous item (index 13)'`
5. `'the open sheet shows the selected article (index 13)'`
6. `'ArrowRight in the open sheet advances to the next article (index 14)'`
7. `'ArrowLeft in the open sheet goes back to the previous article (index 13)'`
8. `'closing the sheet leaves the selection where the arrows left it (index 13)'`

A ninth, `'the newly-selected off-window row is mounted (scrolled into the window)'`, keeps PASSING
while its stated referent moves. That is the worse case, because nothing signals it. Its referent is
corrected in the same rewrite.

**These rewrites happen ONCE, here, and are final.** Under AC 22 a manual mark removes its row
immediately in every mode, so phase 6's retirement shifts no index. **Phase 6 re-runs this gate and
requires it green; it does not re-write and does not re-revert these eight assertions.** A phase-6
diff touching these strings is a defect. This is also recorded in `_overview.md` → "Cross-phase
facts".

## Steps

### Step 1 — Advance the selection on a list-context manual mark (AC 13)

The list-context `m` branch of `onKey` in `src/app/_frontend/reader.tsx` marks the selected unread row
read AND lands the selection on the next item. The last item selects its predecessor; an emptied list
clears the selection.

**The advance is keyed on REMOVAL, not on marking.** A mark that leaves the row in the list moves
nothing. So the advance belongs wherever the row actually leaves `items`, and that is TWO different
places, on two different ticks, in two different functions.

Reuse `mark`'s **existing** caller discrimination rather than adding a parallel flag: its `source`
parameter (`'manual' | 'auto'`, defaulting to `'manual'`) plus the branches already inside `apply`. A
new flag would be a second source of truth for the same question and would drift from the branches
that already answer it. But those branches are **not interchangeable hook points**, and treating them
as one is the way this step fails silently:

- **`apply`'s `openItem?.id === itemId` branch (the open sheet).** Adds the id to
  `pendingSheetRemovalRef` and removes nothing now. No advance here, ever. AC 15 is exactly this
  branch, and step 3 asserts it.
- **`apply`'s final `else` branch (keyboard `m` and the `mark-read` button).** Calls
  `setItems((prev) => prev.filter((i) => i.id !== itemId))` inline. The row leaves `items` on this
  tick, so this is where the advance hooks for these two paths.
- **`apply`'s `exitingRef` branch (the committed swipe).** Calls **no `setItems` at all**. Its own
  comment states why: a swipe committed this read, so the row must stay rendered and keep sliding
  until BOTH halves are in, the slide finished and the mutation settled ok, and `finishExit` owns the
  removal from here. **The advance for the swipe path therefore does NOT hook in `apply`.** It hooks
  in `finishExit`, in the `decision === 'remove'` branch, beside the
  `setItems((prev) => prev.filter((i) => i.id !== itemId))` that actually drops the row.
  `decideExit`'s other two outcomes, `'wait'` and `'restore'`, remove nothing and must move nothing.

The failure this distinction prevents: the advance goes into `apply`'s final `else` only, which is the
obvious reading because that is literally where rows get filtered for the manual case. The keyboard
and button paths then work, and the swipe path silently does not, which is precisely what AC 14
requires to work.

**Consequence for the gate, and it applies to step 2's swipe assertion.** That assertion must wait for
`finishExit` to have RUN, not merely for the mutation to settle. `finishExit` acts only once both
writers have arrived, the slide finishing (`transitionend`, or the `SWIPE_SETTLE_MS` fallback timer)
and the mutation settling. An assertion sampled when the mark request resolves is asserting against a
row that is still on screen and a selection that has not moved yet, so it reds against a correct
implementation.

**The order inside this step is fixed**, because the measurement in point 2 is only valid while the
gate is unmodified:

1. Make the `src/app/_frontend/reader.tsx` change.
2. Run `gate-keyboard.mjs` **unmodified** and record the measurement below.
3. Only then add this step's new assertion to the gate.

**Measurement (the guard on step 5's rewrite).** Run the gate with step 1's code change in place and
the gate file untouched, using the command in step 5. Record in the Execution log the **name of every
assertion that reds**, not merely how many. This is the only point in the phase at which that answer
means what step 5 needs it to mean: steps 2, 3 and 4 each add assertions to this same gate, so a
measurement taken later reports four steps' cumulative effect instead of step 1's change in
isolation.

The expected result is exactly the eight assertions named above and nothing else. The ninth,
`'the newly-selected off-window row is mounted (scrolled into the window)'`, must stay GREEN; its
appearing in the red list is itself a mismatch. The run exits non-zero by design, which is not a
failure of this step.

**If the reddened set is not those eight, stop.** Do not rewrite any assertion and do not adjust a
number to make the count come out at eight. Re-derive the index chain by hand from the gate's `press`
sequence against the new behaviour, correct the list in the section above as a plan edit, and take the
corrected model back through review before step 5 runs. A larger set means an assertion outside the
eight now depends on the shift, which contradicts this phase's "these rewrites are final" claim and
`_overview.md`'s cross-phase fact. A smaller set means the advance is not firing on the path the gate
exercises, which is a defect in step 1's code rather than in the model.

**Verification:** a new named assertion in `scripts/gate-keyboard.mjs`,
`'m on the selected row advances the selection to the next item'`.

**Files touched:** `src/app/_frontend/reader.tsx`, `scripts/gate-keyboard.mjs`

### Step 2 — The button and swipe paths advance the same way (AC 14)

All list-context mark-read paths advance: the `data-testid="mark-read"` click and the swipe path
through `markReadWithUndo`. Same discrimination, same rule; three call sites reaching one rule, not
three rules. The two hook points are step 1's: the click removes the row in `apply`'s final `else`,
the swipe removes it in `finishExit`.

**The marked row and the SELECTED row can differ, and the advance still follows the REMOVED row.** For
the keyboard path the two coincide by construction, because `onKey`'s `m` branch always acts on the
selected row. The button click and the swipe do not set `selectedId` first, so clicking Mark read on a
row far from the keyboard cursor relocates the selection to follow the clicked row. The spec settles
this in its "Selection advance (RVBD-76)" bullet: `selectedId` moves to the item that followed the
removed row. **Do not invent a "only advance if the marked row was selected" guard.** The spec does not
ask for one, and adding it makes AC 14's two paths behave differently from AC 13's.

**Verification:** two new named assertions in `scripts/gate-keyboard.mjs` alongside the keyboard path,
one per remaining entry point:

- `'the Mark read button advances the selection to the next item'`
- `'a committed leftward swipe advances the selection to the next item'`

`gate-keyboard.mjs` builds its context as `newContext({ viewport: { width: 1280, height: 800 } })`,
with no `hasTouch`, so the swipe assertion needs its own touch-enabled context inside the gate rather
than the shared one. `gate-swipe-feedback.mjs`'s `swipeCommit` helper is the precedent: a separate
block that opens a phone-sized `hasTouch` context and drives `Input.dispatchTouchEvent` over CDP.
Re-pointing the existing context is not the alternative, because the eight index-keyed assertions run
in it and a changed viewport changes the virtualizer window they depend on.

**Files touched:** `src/app/_frontend/reader.tsx`, `scripts/gate-keyboard.mjs`

### Step 3 — A mark from inside the open sheet does NOT advance, stated positively (AC 15)

With the sheet open, marking read (the sheet's toggle, or `m` while `openItem` is set) leaves the open
article unchanged, the pager anchored, and the row deferred in place through
`pendingSheetRemovalRef`, exactly as today. This is a preservation, so it needs an assertion that
would notice if it stopped being true.

`scripts/gate-demo-reading.mjs` already asserts the substrate, verbatim:
`'AC 13: marking read from the sheet keeps the pager anchored'`. That assertion must still pass
unmodified, and a reader-side (non-demo) twin is added beside the AC 13 assertions in
`gate-keyboard.mjs`, named
`'a mark from inside the open sheet keeps the sheet on its article and does not move the selection'`.
It opens the sheet with `o`, marks read from inside it, and asserts both halves: the sheet's
`data-item-id` is unchanged, and `aria-activedescendant` on the list is unchanged. The demo assertion
alone is not enough: it proves the demo's copy, and the reader is what RVBD-76 changes.

**Files touched:** `scripts/gate-keyboard.mjs`

### Step 4 — River's auto-read moves nothing and removes nothing (AC 16)

An `'auto'`-source mark (`autoMarkRead` → `mark(itemId, 'read', 'auto')`) never moves the selection,
unconditionally, and leaves the row in place, dimmed via the `isRead ? 'opacity-60' : ''` surface in
`ReaderRow.tsx`, for at least the retirement dwell. **Its later disappearance is phase 6's retirement,
never the mark.** Within the dwell window the two contracts do not overlap, and that bound is what
makes this assertion stable across phase 6.

**Placement in the gate is load-bearing.** `gate-keyboard.mjs`'s river section deliberately avoids
this interaction; its comment reads, verbatim across two lines:

```
---- m toggles read/unread (RIVER): do this before any scroll so river
auto-mark can't move the count on its own ----
```

The clause names the COUNT as what a scroll disturbs, and the section's next assertion is
`` `m marks the selected river item read: unread ${beforeRiver} -> ${afterRiver}` `` (asserting
`afterRiver === beforeRiver - 1`). **The new scroll-past assertion goes AFTER that existing count
assertion, never before it.** A scroll placed before it auto-marks rows and reds a currently green
assertion.

The new assertion is named
`'river: scrolling past rows auto-marks them read but moves neither the selection nor the rows'`. It
scrolls past rows in River mode and asserts `selectedId` is unchanged and no row has left the list,
sampling within seconds and therefore well inside the 30-second dwell. It needs no rewrite when
retirement lands, and phase 6 re-verifies it green.

**Files touched:** `src/app/_frontend/reader.tsx`, `scripts/gate-keyboard.mjs`

### Step 5 — The eight deliberate index rewrites (AC 13)

Rewrite the eight assertions listed above, and correct the ninth's referent. Each rewrite is a
deliberate re-statement of what the new index chain is, not a search-and-replace of the numbers: the
message text names the index, so a number changed without its assertion re-derived is a message that
lies.

**The measurement that authorises this rewrite was taken in step 1**, against the unmodified gate,
and its reddened assertion names are in the Execution log. Read that record before touching a string
here. Do not re-measure at this point: steps 2, 3 and 4 have each added assertions to this same gate
since, so a count taken now describes their cumulative effect and cannot isolate step 1's change. If
step 1's record shows anything other than the eight named above, step 5 does not run at all until the
model is corrected and re-reviewed.

**Verification:** `gate-keyboard.mjs` prints `all assertions passed`:

```
BASE_URL=http://localhost:3000 ALLOW_LOOPBACK_FETCH=1 \
  CRON_SECRET=devlocalsecret MAILPIT_URL=http://localhost:8025 \
  node scripts/gate-keyboard.mjs
```

`MONGODB_URL` is deliberately absent. `scripts/lib/mongo-url.mjs` derives the database from the
script's own location on disk, which is right by construction in every worktree, and an explicit value
can only get it wrong.

Capture the exit code directly, never through a pipe.

**Files touched:** `scripts/gate-keyboard.mjs`

### Step 6 — Mutation tests and phase close

| # | Mutation | Assertion that MUST go red |
|---|---|---|
| 1 | Suppress the advance | `'m on the selected row advances the selection to the next item'` |
| 2 | Advance only the keyboard path | `'the Mark read button advances the selection to the next item'` |
| 2b | Advance in `apply` only, leaving `finishExit` alone | `'a committed leftward swipe advances the selection to the next item'` |
| 3 | Extend the advance to sheet-originated marks | `'a mark from inside the open sheet keeps the sheet on its article and does not move the selection'` |
| 4 | Extend the advance to `'auto'`-source marks | `'river: scrolling past rows auto-marks them read but moves neither the selection nor the rows'` |

Every target above lives in `scripts/gate-keyboard.mjs`, which drives `/reader`, and every mutation
edits `src/app/_frontend/reader.tsx`. That correspondence is the thing to check before writing a row,
not after running it.

**Row 3 names the reader-side twin only, and `'AC 13: marking read from the sheet keeps the pager
anchored'` is deliberately NOT in its target set.** That assertion lives in `gate-demo-reading.mjs`,
and it cannot red under any mutation to `reader.tsx`, for exactly the reason step 3 gives for adding a
twin in the first place: it proves the DEMO's copy. **Its role is a regression check, not a mutation
target, and the two are different instruments.** A regression check proves that a path this phase did
not touch stayed still, which is why step 3 requires the demo assertion to keep passing unmodified. A
mutation target proves that a path this phase DID touch is actually watched. Only the second kind can
red, and asking a regression check to red is asking it to stop being one.

Mutation 2b is the single most likely defect in this phase, because `apply`'s final `else` is where a
manual read visibly removes a row and the swipe's removal happens elsewhere entirely. A swipe assertion
that reds under 2b is also the proof that it waits for `finishExit` rather than for the mutation, since
an assertion sampled too early reds under BOTH the mutation and the correct implementation and
therefore proves nothing.

Mutations 3 and 4 mirror each other and are the two exclusions this phase is most likely to get wrong,
because both are "nothing happens" contracts that a wrong implementation satisfies by accident until
the exact path is exercised.

Copy the file aside before each negative control; never revert with `git checkout`.

**Verification:** five recorded red runs; then `pnpm test`, `pnpm typecheck`, and
`gate-keyboard.mjs`, `gate-demo-reading.mjs`, `gate-mode.mjs`, `gate-optimistic-mark.mjs`,
`gate-mark-all.mjs` all green.

**Files touched:** none

## Traceability

| AC | Step whose gate proves it |
|---|---|
| 13 | Steps 1 and 5, with mutation 1 in step 6 |
| 14 | Step 2, with mutations 2 and 2b in step 6 |
| 15 | Step 3, with mutation 3 in step 6 |
| 16 | Step 4, with mutation 4 in step 6 |

## Risks

**The index shift is not exactly one.** The whole eight-assertion rewrite rests on a model of how the
early `m` press changes the chain. Step 1 measures which assertions red, by name, immediately after
its code change and before the gate grows a single new assertion, so a wrong model surfaces as a
mismatch rather than as eight confidently wrong numbers. The measurement sits there rather than in
step 5 because steps 2, 3 and 4 all edit this same gate, and after them the reddened set no longer
isolates step 1.

**Undo.** Undo restores the row; the selection does not jump back. That is the spec's rule and it is
easy to implement the other way by symmetry. `gate-optimistic-mark.mjs` is in the close-out list
because it exercises the undo path.

**The leftward swipe on a READ row removes nothing** (it commits `'unread'`, a phase 2 behaviour), so
it must never move the selection. The advance is keyed on removal, not on marking, and an
implementation keyed on "a mark happened" gets this wrong silently.

**A demo-route gate can never be a mutation target for a reader-route change.** `/demo` carries its own
copy of the reader's mutation machinery: `src/app/_frontend/demo.tsx` defines its own `mark`, its own
`markReadWithUndo` and `markReadWithUndoInner`, and its own `pendingSheetRemovalRef`, and it imports
nothing from `./reader`. A mutation to `reader.tsx` therefore leaves every `gate-demo-*` assertion
green no matter how wrong the reader becomes. Such an assertion is still worth listing as a REGRESSION
check on the demo's own copy, which is a different claim and a useful one. Any phase writing a mutation
row must first name the file its mutation edits and confirm the route the target assertion drives loads
THAT file. This rule is written from a row that was wrong, plausible, and only caught by running it.

**Comment rot in `reader.tsx`.** `mark`'s existing comments describe the current no-advance behaviour
in several places. Sweep by symbol name (`selectedId`, `selectAt`, `pendingSheetRemovalRef`,
`exitingRef`) rather than trusting a diff-scoped read, because the prose that rots sits outside the
diff.

## Verification checklist

- [x] `m` on the selected unread row marks it read and advances the selection to the next item
- [x] The last item selects its predecessor; an emptied list clears the selection
- [x] The `mark-read` button click and the committed leftward swipe advance identically
- [x] The swipe path's advance hooks in `finishExit`, not in `apply`, and its assertion waits for `finishExit`
- [x] A marked row that was not the selected row still moves the selection to the item that followed it
- [x] A mark from inside the open sheet leaves the article and the pager anchored
- [x] River's auto-read moves neither the selection nor the rows, sampled inside the dwell
- [x] Undo restores the row and does not jump the selection back
- [x] All eight index-keyed assertions rewritten deliberately, and the ninth's referent corrected
- [x] The assertions that red against step 1's change were measured IN step 1, against the unmodified gate, and recorded by NAME in the Execution log
- [x] That reddened set was exactly the eight named assertions, with the ninth still green
- [x] `gate-keyboard.mjs` prints `all assertions passed`, exit code captured directly, and no gate command sets `MONGODB_URL`
- [x] `gate-demo-reading.mjs`, `gate-mode.mjs`, `gate-optimistic-mark.mjs`, `gate-mark-all.mjs` green
- [x] All five mutation tests performed, each with its red run recorded in the execution log
- [x] Every commit subject on this phase opens with an RVBD key and mentions no assistant

## Execution log

## Review log

- 2026-08-26 — review-plan round 1 — changes requested — 5 blocking / 3 advisory. B1: step 5's gate
  command set `MONGODB_URL`, the identical defect phase 4's review found in its own draft. B2: steps 1
  and 2 omitted `scripts/gate-keyboard.mjs` from `Files touched:` while their own verification required
  editing it. B3: steps 2 and 3 named no assertion string, which made step 6's mutation row 2
  uncheckable. B4: step 5's measurement could not isolate step 1, because steps 2, 3 and 4 each add
  assertions to the same gate first. B5: step 1 grouped `apply`'s three branches as interchangeable
  hook points, when the swipe branch calls no `setItems` at all and `finishExit` owns that removal on a
  later tick. **No bucket-B item: none of the five needed a decision from Nick.**
- 2026-08-26 — review-plan round 2 — APPROVED — 0 blocking / 2 advisory. All five closed and closed for
  the right reason, each verified against the repo rather than against the plan's claim about it. The
  author's own addition, mutation 2b ("Advance in `apply` only, leaving `finishExit` alone"), was
  judged sound: the two hook points are genuinely separate code paths, so the mutant reds the swipe
  assertion while the keyboard and button assertions stay green.

**The staleness risk this pass was run for did NOT materialise.** All nine assertion strings the plan
quotes still exist in `scripts/gate-keyboard.mjs` character for character, despite phases 2, 3 and 4
and the `origin/main` merge landing since the plan was written. The reviewer also hand-traced the
index chain against the live gate, a river feed of 20 items with `press('m')` on index 0 and a
`press('j', 15)` chain, and confirmed the plus-one shift model is arithmetically sound. The model was
right; only the timing of the check that guards it was wrong.

### Step 1 — 2026-08-26 — code change DONE, measurement RECORDED (pin: opus)

Write scope for this half was `src/app/_frontend/reader.tsx` alone, and it was honoured:
`git diff --name-only -- scripts/` is empty, so the gate was unmodified when the measurement ran,
which is the condition that makes the measurement mean anything. No em-dash on any added line.

**The mechanism, and the one call the plan did not specify.** A new `advanceSelectionPastRemoved(removedId)`
sits above `finishExit` and is the single rule with two callers. Hook point 1 is in `mark`'s `apply`,
in the final `else` of the `action === 'read' && source === 'manual'` block, above the existing
`setItems` filter, carrying keyboard `m` and the `mark-read` button. Hook point 2 is in `finishExit`,
INSIDE the `decision === 'remove'` branch, carrying the committed swipe, so `'wait'` and `'restore'`
move nothing. The `openItem?.id === itemId` branch and the `'auto'` branch got comments only.

**The advance searches `visibleItems`, not `items`**, through a new `visibleItemsRef` beside `itemsRef`.
`onKey` navigates `visibleItems` and never `items`, so an advance computed over the unscoped list could
land `selectedId` on a row the current feed or folder scope filters out, which reproduces the dangling
selection this phase exists to remove. It is a ref rather than a closure because `finishExit` is
reached from `ReaderRow`'s `transitionend` handler and its fallback timer, both of which captured
`finishExit` at gesture-commit time and are one or more renders stale by the time the slide ends.

**Timing resolved deliberately rather than by closure luck.** The helper reads
`visibleItemsRef.current`, the last RENDERED list. Both callers only QUEUE their filter, so the removed
row is still in that mirror either way, and the call sits above the filter in both places so it reads
in the order it happens. A read taken after React had flushed would find no successor to compute and
the advance would no-op silently.

**Edge cases:** last item uses `list[idx + 1] ?? list[idx - 1]`; the only item gives `list[-1]`, which
is `undefined`, so `setSelectedId(null)` clears it; a removed row absent from the list returns early on
`idx < 0`; and `selectedId` is never read by the helper, so a dangling selection is still `onKey`'s
`cur < 0` restart to own. There is deliberately no "only advance if it was selected" guard, because the
spec moves the selection to what followed THE REMOVED ROW.

**MEASUREMENT (the guard on step 5's rewrite), run by the session against the UNMODIFIED gate:**

```
BASE_URL=http://localhost:3000 ALLOW_LOOPBACK_FETCH=1 \
  CRON_SECRET=devlocalsecret MAILPIT_URL=http://localhost:8025 \
  node scripts/gate-keyboard.mjs          → MEASURE_EXIT=1 (non-zero by design)
                                             8 FAIL, 22 ok
```

The reddened set, by name, exactly the eight the plan lists and in that order:

```
FAIL: j crosses the virtualizer window (selection at index 15)
FAIL: k moves the selection back up (index 14)
FAIL: ArrowRight moves the selection to the next item (index 15)
FAIL: ArrowLeft moves the selection to the previous item (index 13)
FAIL: the open sheet shows the selected article (index 13)
FAIL: ArrowRight in the open sheet advances to the next article (index 14)
FAIL: ArrowLeft in the open sheet goes back to the previous article (index 13)
FAIL: closing the sheet leaves the selection where the arrows left it (index 13)
```

**The ninth stayed GREEN**, as required: `ok: the newly-selected off-window row is mounted (scrolled
into the window)`. Its appearing in the red list would itself have been a mismatch.

**So the plus-one shift model is confirmed and step 5's rewrite may proceed.** No assertion was
rewritten before this measurement, and step 5 is forbidden to re-measure.

**Also green here, and worth recording:** `pnpm typecheck` TYPECHECK_EXIT=0, `pnpm test` TEST_EXIT=0
with 1114 tests over 72 files.

**Two judgment calls the implementer resolved from the documents and flagged rather than buried.**
First, the advance is unconditional, so clicking `mark-read` while `selectedId` is `null` now CREATES a
selection; the spec sentence is unconditional and the plan forbids inventing guards. Second, `doSave`
also removes a row from `items` and does NOT advance; no AC, spec bullet or plan step names it, so it
was left alone. Both are logged as advisories.

### Steps 1 (second half) and 2 — 2026-08-26 — DONE (pin: opus)

Write scope `scripts/gate-keyboard.mjs` alone, verified. **`git diff -- scripts/gate-keyboard.mjs | grep -c '^-[^-]'` returns 0**, so the change is purely additive and no existing assertion string, index or message could have been altered. Step 2 needed no further production code, exactly as its body predicts, because step 1 built both hook points. No em-dash added.

**Three assertions, each a TRANSITION and each carrying the lane's rule.** Every one has a named
precondition for its START state and a predicate that rejects the null END state, in the form
`selAfter !== null && selAfter !== selBefore && selAfter === <the expected next id>`. A bare "the
selection changed" would pass when the selection is dropped entirely, which is the exact bug this
phase fixes.

- `'m on the selected row advances the selection to the next item'` sits at the EXISTING river `m`
  press, so it adds no keystroke and shifts no index. Its two preconditions pin the start state and,
  separately, that the marked row actually left the list, because the advance is keyed on removal
  rather than on marking.
- `'the Mark read button advances the selection to the next item'`.
- `'a committed leftward swipe advances the selection to the next item'`.

**A third fixture feed was added for the two step-2 legs, and that is why they are safe.** Both legs
mark rows read, and a read taken against the river or triage feed would move the index chain the
assertions between them are written against. A separate five-item feed, subscribed only at that point,
keeps them independent of the measurement.

**The swipe leg opens its OWN touch context** at 390x844 with `isMobile` and `hasTouch`, logs in a
second user by OTP, and subscribes that user to the same fixture feed, since read state is per user so
the rows are unread again there. It drives the gesture through `newCDPSession` with a local
`swipeCommit` copied in shape from `gate-swipe-feedback.mjs`. **The shared 1280x800 context was not
re-pointed**, which matters: the eight index-keyed assertions run in it and a changed viewport would
change the virtualizer window their indices depend on, corrupting the measurement above.

**It waits on the row DETACHING, not on the mark request.** `mark`'s `apply` touches no list at all for
a swipe-committed read, so the row leaving the DOM is the observable proof that `finishExit` ran with
`decision === 'remove'`, and that is the same tick the advance happens on. Waiting on the mutation
settling would sample a row still on screen and red against a correct implementation.

**One real defect found and fixed during the run.** The first attempt threw an uncaught `TimeoutError`
on the Mark read click: the row actions live in a `pointer-events-none` overlay until `group-hover`, so
a bare click hit-tested through to the summary paragraph underneath. Fixed as `gate-card-click.mjs` and
`gate-demo-reading.mjs` already do it, by hovering the row first, and the click is now bounded at
8000ms so it reds by name rather than throwing.

**Verification, run by the session, exit code captured directly:**

```
BASE_URL=http://localhost:3000 ALLOW_LOOPBACK_FETCH=1 \
  CRON_SECRET=devlocalsecret MAILPIT_URL=http://localhost:8025 \
  node scripts/gate-keyboard.mjs        → GATE_EXIT=1 (expected; step 5 has not run)
                                           38 ok, 8 FAIL
```

The FAIL list is still exactly the eight index-keyed assertions and nothing more, and all three new
assertions are green. The implementer ran the full gate twice after its fix with identical results, so
the new assertions are not order-dependent or warm-server-dependent.

**Recorded for step 6:** the swipe leg was confirmed to red under mutation 2b. With the advance in
`apply` only, the swipe path leaves `aria-activedescendant` on the removed row's id, so the
`selAfter !== selBefore` clause fails.

### Steps 3 and 4 — 2026-08-26 — DONE (pin: opus)

Write scope `scripts/gate-keyboard.mjs` alone. **Step 4 needed NO `reader.tsx` change**, and the
evidence is positive rather than an absence: `mark`'s `apply` has one `source === 'auto'` branch which
calls only `setJustMarked`, so it removes nothing and moves nothing, and
`advanceSelectionPastRemoved` has exactly two callers, both inside `source === 'manual'` paths, so the
auto path cannot reach it. `git diff --stat -- src/app/_frontend/reader.tsx` still reports the same 135
insertions and 3 deletions as after step 1. Step 4's `Files touched:` therefore over-declares, which is
the shape review round 2 logged as an advisory against step 2, now confirmed for step 4 as well.

**Both assertions are "nothing happens" contracts, which pass trivially if the action never fired.**
Each therefore proves the action LANDED before claiming nothing else moved. The plan names mutations 3
and 4 as the two this phase is most likely to get wrong for exactly this reason.

**AC 15**, `'a mark from inside the open sheet keeps the sheet on its article and does not move the
selection'`. Predicate asserts both halves: the sheet's `data-item-id` unchanged AND
`aria-activedescendant` unchanged. Four preconditions: `o` opened the sheet on the expected row; the
sheet and the selection both START on that row, pinned NON-NULL so an unchanged-comparison cannot pass
against a selection that was absent all along; the mark actually landed, requiring the server unread
count to drop by exactly one; and the marked row is deferred IN PLACE rather than removed, which is the
positive half of `pendingSheetRemovalRef` and precisely why nothing may move.

**AC 16**, `'river: scrolling past rows auto-marks them read but moves neither the selection nor the
rows'`. Predicate asserts the selection unchanged AND all three top river ids still rendered. Four
preconditions: the list scrolls far enough to carry two rows past the top edge, with the target
COMPUTED from the rendered row height rather than hard-coded, so a density change cannot silently
leave the scroll short; the selection starts on the first row about to be scrolled past, which is
itself auto-marked; the scroll DID auto-mark, observed as unread 23 to 21; and an auto-read row is
still rendered and reads as read, observed as 2 rows whose toggle flipped to `mark-unread`, which is
the dimmed-in-place half sampled seconds in and far inside the 30 second dwell.

**The list is returned to the top before sampling.** A row recycled out of the virtualizer's overscan
window reads as absent and would fake the removal this assertion exists to rule out.

**Placement honoured, and verified empirically.** The AC 16 block sits AFTER both the existing
`m marks the selected river item read` count assertion and step 1's advance assertion, which is the
plan's load-bearing requirement. The block scrolls back to `top: 0` before returning, so the
`press('j', 15)` chain below starts from the offset it always has. The FAIL list and the ninth
assertion are identical to the run before this block existed.

**One deviation, made deliberately and worth recording.** Step 3's assertion rides the AC 14 fixture
feed at the end of the file rather than sitting among the sheet assertions in the river section, where
the plan's wording put it. Placing it there would have inserted an `o`, an `m` and an `Escape` into the
middle of the index chain the eight assertions depend on, before step 5 rewrites them. On its own feed
the row set and the selection are known exactly and it cannot reach that chain. It is still inside the
same gate and still beside the AC 14 assertions.

**Verification, run by the session, exit codes captured directly:**

```
node scripts/gate-keyboard.mjs      → KEYBOARD_EXIT=1 (expected; step 5 has not run)
                                       48 ok, 8 FAIL, still exactly the eight
                                       both new assertions green
node scripts/gate-demo-reading.mjs  → DEMO_READING_EXIT=0, 84 ok, 0 FAIL
                                       'AC 13: marking read from the sheet keeps the pager
                                       anchored (2 of 6 -> 2 of 6)' passes UNMODIFIED
```

`git diff -- scripts/gate-keyboard.mjs | grep -c '^-[^-]'` still returns 0, so the whole phase's gate
work remains purely additive to this point and no existing assertion could have been altered.

### Step 5 — 2026-08-26 — DONE (pin: opus). Eight assertions, plus two corrections beside them.

**On the counting, because two numbers in this file measure different things and phase 6 depends on
the difference.** The plan's "The eight index-keyed rewrites are FINAL" section counts ASSERTIONS whose
message names an index, and that count is still eight and still final: **phase 6 must not re-write or
re-revert those eight.** This entry also records two corrections made beside them, the ninth's referent
and the capacity guard, which are not index-keyed assertions and carry no finality claim. Ten pieces of
work, eight protected assertions.

Write scope `scripts/gate-keyboard.mjs` alone. **The implementer was forbidden to re-measure** and was
given the session's recorded measurement instead, so every new index is a derivation checked against a
measurement taken before any assertion moved.

**The chain's origin, from which all eight follow.** The early `m` removes `riverIds[0]` and AC 13's
advance lands the selection on `riverIds[1]`, so the list is `riverIds[1..19]` and the selection sits
at visible index 0. Visible index `k` is `riverIds[k + 1]`. The AC 16 scroll auto-marks two rows and
removes nothing, so it moves neither the list nor the selection. **Every one of the eight is plus one
on BOTH the subscript and the stated number**, which is exactly the plan's model, and each went green
on the derived number with no adjustment afterwards.

**The ninth is the interesting one, and it behaved precisely as the plan predicted.** It asserted
`domHas(riverIds[15])` under the name "the newly-selected off-window row is mounted". After the advance
`riverIds[15]` is no longer the newly-selected row at all; it is merely the row one above the selection,
still mounted because it sits inside the virtualizer's window. **So it kept passing while proving
something weaker than its name**: that a NEIGHBOUR of the selection is mounted, not that the selection
itself is. Corrected to `riverIds[16]`, and its message now names the index, which is what couples it
to the subscript so the next shift reds it instead of silently redefining it. It was the only one of
the nine whose message named no index, which is exactly how its referent drifted without signalling.

**A TENTH rewrite, which this lane predicted and then forgot.** `assert(riverIds.length >= 16, …)` was
the block's capacity guard. The chain's top referent is now `riverIds[16]`, needing a length of 17, so
the guard no longer bounded what its block needs. It never redded, because the fixture seeds 20.
**`docs/review-findings.md` predicted this during the SPEC review**, naming the exact numbers and the
exact cause, and closing with "Worth adding the guard to AC 13's rewrite list as a tenth item." It was
never added. Step 5's implementer found it independently by reading, and it is now fixed as that tenth
item, with a comment deriving the bound from the top referent so the next shift updates it rather than
leaving it slack again. Its message prints the derivation:
`17 needed for the chain's top referent riverIds[16] (20)`.

**The other two capacity bounds were checked and deliberately left alone.** `advIds.length >= 3` and
`swipeIds.length >= 3` both guard blocks whose top referent is index 1, so each is STRICTER than its
need rather than slacker. A guard stricter than its block's need cannot let the block run
under-provisioned, which is the opposite of the defect class here. Every other id reference in the file
is an equality against one specific id, not a capacity bound, so none can drift slack the same way.

**One looseness deliberately NOT changed:** assertion 4's message says "the previous item" while the
press is `ArrowLeft, 2`. That predates this phase and this change does not make it false, so rewording
it sits outside the eight-plus-one scope.

**Verification, run by the session, exit code captured directly:**

```
BASE_URL=http://localhost:3000 ALLOW_LOOPBACK_FETCH=1 \
  CRON_SECRET=devlocalsecret MAILPIT_URL=http://localhost:8025 \
  node scripts/gate-keyboard.mjs        → EXIT=0, 56 ok, 0 FAIL
                                           gate-keyboard: all assertions passed
```

**This is the first time in the phase the gate exits 0.** The implementer ran it twice with identical
results, and the session ran it twice more across the guard fix, four green runs in total, which is the
warm-server determinism check this lane asks for before trusting a rewritten gate. All five assertions
this phase added are green and untouched by the rewrite.

### Step 6 — 2026-08-26 — Mutations DONE (session duty, no pin)

Mutation testing is a gate, so the session ran all five. **Every negative control was restored by `cp`
from an aside copy and `md5 -q` verified**, never by `git checkout`, because the working tree carries
five steps of uncommitted work. Aside copy `p5-reader.orig` at `b7ad5be799814eb1e97a07d33a0a26b6`,
re-verified after every single mutation and after the last.

| # | Mutation | Result | Assertions that redded |
|---|---|---|---|
| 1 | Suppress the advance at BOTH call sites | RED, exit 1, 40 ok / 16 FAIL | `'m on the selected row advances the selection to the next item'`, plus the whole downstream chain |
| 2 | Advance in `onKey` only, keyboard path only | RED, exit 1, 51 ok / 5 FAIL | `'the Mark read button advances the selection to the next item'`, plus the AC 15 cascade |
| 2b | Advance in `apply` only, leaving `finishExit` alone | RED, exit 1, **55 ok / 1 FAIL** | `'a committed leftward swipe advances the selection to the next item'`, **and that one alone** |
| 3 | Extend the advance to sheet-originated marks | RED, exit 1, **55 ok / 1 FAIL** | `'a mark from inside the open sheet keeps the sheet on its article and does not move the selection'` |
| 4 | Extend the advance to `'auto'`-source marks | RED, exit 1, 47 ok / 9 FAIL | `'river: scrolling past rows auto-marks them read but moves neither the selection nor the rows'`, plus the chain the moved selection shifts |

**Mutation 2b is the sharpest result in the phase and it justifies its own addition.** It reds exactly
one assertion out of 56. That is the direct proof that the swipe path's advance is a genuinely separate
hook point from the `apply` path's, which is the distinction review round 1's B5 was raised about and
the one this step was most likely to get wrong.

**A methodological error the session made and caught, recorded because a wrong negative control is
worse than none.** The first attempt at mutation 2b used the pattern `"      advanceSelectionPastRemoved(itemId)"`,
six spaces of indent, to target the `finishExit` call site. That string is a SUBSTRING of the twelve-space
`apply` call site, so `str.replace` matched the `apply` one instead and the run silently tested the
INVERSE mutant. It looked plausible: 41 ok, 15 FAIL, with the swipe assertion green. Re-run against an
unambiguous multi-line anchor including the two comment lines above the call, it gave 55 ok and 1 FAIL.
**Anchor a mutation to a unique multi-line context, never to an indented line that another line contains.**

**Mutation 3's stated target is half unreachable, and this is a PLAN DEFECT rather than a bad run.**
Step 6's table requires it to red BOTH `'AC 13: marking read from the sheet keeps the pager anchored'`
in `gate-demo-reading.mjs` AND the reader-side twin. The twin redded. The demo assertion did NOT:
`gate-demo-reading.mjs` came back exit 0 with 84 ok. The cause is structural and the plan states it
elsewhere in its own step 3: "The demo assertion alone is not enough: it proves the demo's copy, and
the reader is what RVBD-76 changes." Verified directly: `src/app/_frontend/demo.tsx` carries its OWN
`mark`, its own `markReadWithUndo` and `markReadWithUndoInner`, and eight of its own references to the
advance and sheet-defer symbols. **A mutation to `reader.tsx` cannot reach it.** So step 3's reasoning
for adding the twin is exactly right, and step 6's table asks for something that cannot happen. The
table is the half that is wrong.

**Every run completed.** Zero `TimeoutError` occurrences across all five, and `ok + FAIL` equals 56 in
every single run. That is the direct result of the crash fix below, and it is why these results can be
trusted at all.

**The crash fix that made step 6 possible, found BY the mutations.** The first attempts at mutations 1
and 2 died with an uncaught `TimeoutError` at the AC 15 block, at 35 ok / 12 FAIL and 45 ok / 2 FAIL,
with the swipe leg never reached and no summary printed. The AC 15 leg bounded its `waitForSelector`
correctly and then read the SAME missing element unbounded on the next line with `getAttribute`, which
waits Playwright's 30 second default and throws. **Bounding the WAIT is not enough when the READ that
follows is unbounded**: the assertion that was supposed to report the problem never reaches the summary.
This is the fourth appearance of the crash-instead-of-report shape logged in this epic.

**And the fix exposed a false pass underneath it.** With the sheet never opening, `sheetIdBefore` and
`sheetIdAfter` are both `null`, and the predicate `sheetIdAfter === sheetIdBefore` is satisfied by
`null === null`. The selection halves are equal to each other for the same reason. **Without an explicit
null rejection the AC 15 assertion would have PASSED on a build where the sheet never opened at all.**
It now requires `sheetIdAfter !== null && selAfterSheetMark !== null` before comparing, and it appears
in mutation 2's FAIL list, which is where it belongs. Reasoning did not find this; running the mutant did.

**Three further unbounded reads in this phase's own new blocks were then bounded** for consistency, on
the session's authorisation: the AC 14 button leg's `hover()` and its `unread-list` `focus()`, the
swipe leg's `boundingBox()` inside `swipeCommit`, and the AC 16 block's `evaluate` and `boundingBox`
reads. The assertion count held at 56 throughout, which is the check that only reads changed. **The
pre-existing sheet block's eighteen unbounded reads were deliberately NOT touched**, being outside this
phase, and are logged as an advisory.

### review-code round 1 — 2026-08-26 — 3 blocking / 8 advisory, all closed

Fixes authored by resuming the step implementer at its recorded agent id. Gate went 56 to **71
assertions**, exit 0.

**B1: AC 13's last-item and emptied-list clauses had ZERO coverage, and that one was the session's
error.** Every leg removed index 0 of a list with rows to spare, so `?? list[idx - 1]` and the `: null`
branch never executed. Deleting the fallback left **all 56 assertions green** while the last-item case
regressed to the dangling selection this phase exists to remove. **The session ticked that checklist
item on the strength of the implementer's code reading**, which is the author asserting the code says
what it says, and this lane's own rule is to mutation-test before trusting. Now covered on a fourth
fixture feed of exactly five rows, which the block EXHAUSTS, because exhaustion is the only way those
two branches execute.

**B2: no leg marked a row that was not the selected row, so the phase's central design decision was
unasserted.** The spec moves the selection to the successor of the REMOVED row, and every leg selected
the row it then marked, so a helper keyed on `selectedId` would have passed all 56. **The gate said so
out loud in the wrong direction**: the swipe block's comment read "The swipe does NOT select first, and
that is the point", two lines above a `press('j')` that selected exactly the row it swiped. That is the
message-overstates-predicate defect at block-comment scale, and the worst kind, because it tells the
next reader the claim is already covered. Comment rewritten to state what the block actually proves,
which is narrower and still worth having: that the swipe path advances at all, and from `finishExit`
rather than from `apply`.

**B3: the helper's JSDoc claimed an exhaustiveness this same commit's own findings log denied.** It
said there are "exactly two places a row actually leaves `items`". There are at least five writers:
`doSave`'s `apply`, the `pendingSheetRemovalRef` drain, and `markAllInScope` besides the two. The
advance was correctly NOT added to any of them; the defect was prose telling the next reader those call
sites cannot exist. Rewritten to scope the count to MARK paths and to name all three known
non-advancing removers with the reason each does not advance.

**A1, treated as blocking rather than logged, because it is a regression this diff introduced.**
`selectedId` is one piece of state for two lists, and `visibleItems` does not depend on `view`. Swipe a
row, then open Recently Read before the mark settles, a real window because `decideExit` returns
`'wait'` until the mutation lands. `finishExit` then set `selectedId` to an UNREAD id while the history
list was on screen, so the highlight vanished and `j` restarted at history index 0. Before this commit
`finishExit` never touched `selectedId`. Fixed with a `viewRef` guard inside the helper, so one guard
covers both call sites.

**A2, same treatment.** `visibleItemsRef.current` is assigned during render, so two removals in one
flush both read the same stale list: B's `finishExit` selects C, then A's still sees `[A,B,C]` and
selects B, which the queued update removes. Fixed with a `pendingAdvanceRemovalsRef` set, cleared on
every render, with both the forward and backward searches skipping ids already removed in the batch.
The predecessor fallback became a backward LOOP for the same reason, since `list[idx - 1]` can itself
be mid-removal.

**One mechanism worth recording, found while covering the emptied-list case.** `unread-list` UNMOUNTS
on an empty scope, because `reader.tsx` renders an `EmptyState` instead, so a cleared selection cannot
be read where it happens. The assertion re-scopes to the river feed and reads it there. That is
falsifiable rather than a restatement of the list being gone: nothing resets `selectedId` on a scope
change, and `aria-activedescendant` renders from `selectedId` WITHOUT checking the id is still in the
list, so a stale selection paints the removed id onto the river list. It uses a distinguishable
`'unread-list-missing'` sentinel rather than a null, because null is the answer under test.

**Three mutations, one per blocking coverage gap:**

| Mutation | Result |
|---|---|
| A: drop the `?? list[idx - 1]` fallback | exit 1, 68 ok, 3 FAIL, led by `'the new last item selects its predecessor'` |
| B: empty case keeps the stale id | exit 1, 70 ok, **1 FAIL**, and its message prints the stale id it kept |
| C: key the helper on the selection | exit 1, 67 ok, 4 FAIL, led by `'a mark on a row that is NOT selected moves the selection to the REMOVED row's successor'` |

**Mutation C is the direct confirmation of B2, and the session re-ran it independently.** All four
failures come from the new edge block. **Not one of the original 56 assertions noticed.**

**Verification, run by the session, exit codes captured directly:**

```
pnpm typecheck                  → TYPECHECK_EXIT=0
pnpm test                       → TEST_EXIT=0, 1114 tests over 72 files
node scripts/gate-keyboard.mjs  → GATE_EXIT=0, 71 ok, 0 FAIL
```

`reader.tsx` restored by `cp` from an aside copy after the session's own mutation and verified at
`46b32bce0d73aec889581c62335f1aa5`. `git checkout` was never used.

### review-code round 2 — 2026-08-26 — 2 blocking / 4 advisory, all closed. Classified SLOW PROGRESS.

All five of round 1's findings closed and closed for the RIGHT reason. The reviewer independently
reconstructed mutations A and C from the source and reproduced both counts exactly, and verified all
three claims behind the emptied-list detour, confirming that assertion is falsifiable rather than
circular.

**Round 2's two findings were the same shape as round 1's, one level up: the FIXES were untested.**
Deleting the `viewRef` guard left all 71 assertions green. Deleting the `pendingAdvanceRemovalsRef`
batch skip left all 71 green. Round 1 found two branches nothing executed; round 2 found two fixes
nothing executes.

**Classified as SLOW PROGRESS rather than a stall, and the reasoning is recorded because the call was
close.** It is shape (b), a fix carrying the next defect, but it had occurred once rather than twice
running, and the reviewer named a concrete discharge that already existed in the repo rather than
leaving it open. **The session changed the rule for the round instead of firing another identical
one: the mutation became the deliverable, delivered WITH the code, not an argument that the code
works.** The stated escalation was that a third uncovered fix would be a stall and would go to Nick.

**N1 discharged with the browser harness**, which `scripts/gate-optimistic-mark.mjs` already owns: hold
the mark request, click through to Recently Read, establish a history selection, release, then assert.
Two assertions, the second stronger: it navigates back to All and reads `aria-activedescendant`, which
renders `selectedId` RAW without checking list membership, so it can reject the unread id BY NAME.

**N2 discharged by extraction to a pure module** rather than by the two-swipe browser route, and the
implementer's reasoning for refusing the browser route is the sharpest call in the phase: **that route
cannot PROVE the two `finishExit` calls landed in one React flush.** If they happened not to batch, the
mutant would stay green and the assertion would prove nothing, which is indistinguishable from the
untested state round 2 had just caught. A test that cannot tell those apart is worse than no test.
`src/app/_frontend/reader/swipeExit.ts` is the in-feature precedent, and its own header says it is kept
free of React and the DOM "so it has an oracle".

**The extraction paid for itself immediately: the first draft of its tests was WRONG and the oracle
caught it.** It asserted that removing `a` from `[a,b,c]` with `b` also going should answer `c` at
once. It should not: when `a` goes first, nothing yet knows `b` is leaving, so `b` is correct at that
instant and the next call corrects it. **Only the END state is a contract.** The tests now model the
whole flush through a `playBatch` helper.

**Both mutations, and the session re-ran N1 independently:**

| Mutation | Result |
|---|---|
| Delete `if (viewRef.current === 'history') return` | exit 1, 78 ok, **2 FAIL**, exactly the two new assertions. The first prints `null`, the user-visible symptom of the vanished highlight; the second prints the unread id that got written in. |
| Delete the batch skip from both searches | `pnpm test` exit 1, **5 failed of 1127** |

**One of the five vitest failures did NOT red, and that is itself informative.** `ends on c … a first`
stayed green, confirming the analysis in its own comment: the scenario is order dependent, and only the
`b`-first ordering catches a missing skip.

**A repo-wide trap found while building the N1 leg, and it cost a run.** The reader's pass-through
SERVICE WORKER re-issues POSTs from its own thread and **defeats `page.route` entirely.** The first
attempt held nothing, the mark went straight through, `finishExit` removed the row before the leg
reached Recently Read, and four assertions redded against correct code. `serviceWorkers: 'block'` on
the context fixes it, and the block now carries a comment saying that option is load-bearing rather
than hygiene. A "Recently Read holds ONLY the seeded row" precondition was added so that a silently
broken hold reds by name instead of quietly changing what `j` selects.

**Verification, run by the session, exit codes captured directly:**

```
pnpm typecheck                  → TYPECHECK_EXIT=0
pnpm test                       → TEST_EXIT=0, 1127 tests over 73 files (from 1114 over 72)
node scripts/gate-keyboard.mjs  → GATE_EXIT=0, 80 ok, 0 FAIL (from 71)
```

`reader.tsx` restored by `cp` and verified at `23a5749a6d2ef573cd10a50e12ea063a` after the session's own
mutation. `git checkout` was never used.

### review-code rounds 3 and 4 — 2026-08-26 — CONVERGED at 0 blocking

**Round 3: 1 blocking, 2 advisory.** Both round-2 findings closed. The reviewer confirmed the
extraction had NOT drifted from its caller, that the first-draft test correction was right rather than
a rationalisation (it played both removal orders through the live caller and got the same end states
`playBatch` models), and that the known-removers list is complete against all eight `setItems` sites.

**Round 3's finding was the phase's own rule turned back on it.** The new N1 leg was two PRESERVATION
assertions with the action unpinned, the only such block this phase added without one. AC 15 pins its
action twice, AC 16 pins its action twice, and the swipe leg pins its own with the reasoning verbatim.
The timing argument was the weaker half. **The sharp one: the leg rests on the exit record surviving
`ReaderRow`'s unmount when the view switches, which holds only because `exitingRef` is a Map on the
parent and `ReaderRow` registers no cleanup. Add such a cleanup later and BOTH assertions go
permanently vacuous while staying green**, leaving the guard as untested as before with nothing saying
so. Discharged with one `count() === 0` on the swiped row after the All click, which proves
`finishExit` reached its `'remove'` branch, since `mark`'s `apply` touches no list for a
swipe-committed read. The fixed `sleep(1200)` also became a `waitForResponse` created BEFORE
`releaseMarks()`, so the listener cannot miss the response it waits for.

**The pin is GREEN under the guard mutant, and that is the correct shape.** The removal is independent
of the advance, so a pin that redded alongside the two assertions would have been measuring the
selection rather than the action, which is the thing it exists not to do. Green pin plus two red
assertions is the signature of a correctly orthogonal pin.

**A pre-existing hazard fired for real during the mutation testing, and this phase closed it.**
`otpLogin` polls Mailpit for 4 seconds and then called `page.fill(..., null)` unbounded, waiting
Playwright's 30 second default and throwing. A mutant run died at 52 assertions with no summary. It
predates the phase, but **this phase took the gate from one OTP login per run to three, tripling the
exposure**, so it was taken in scope on the same test applied to phase 4's `AccountPanel` residue. It
now returns a boolean, never throws, names four distinct failures instead of one misleading locator
timeout, and bails through a single `endRun()` that prints the summary. **The 4 second budget was kept
deliberately**, with the reasoning recorded.

**This was the FIFTH appearance of the crash-instead-of-report shape in this epic, and the first to
fire during a real run rather than being caught by reading.** It stayed invisible for three rounds
because it lives in a helper every gate shares and every gate had gotten away with. What surfaced it
was tripling how often it ran, not looking harder at it.

**Round 4: 0 BLOCKING, 3 advisory. The loop converged.** Two of the three were false or misleading
statements in comments this phase wrote and were corrected rather than logged as known-wrong: the pin's
message said "below" while one assertion it vouches for sits above it, and the recorded reason for
keeping the 4 second budget claimed a longer window would slow every clean run. **The loop exits on the
first poll that finds the code and sleeps only when it does not**, so a clean run pays at most one
interval whatever the budget is, and a longer window is paid only on the failure path. The conclusion
still stands on its sound leg and 4 seconds was kept.

**Why the loop converged rather than stalled, recorded because the call was taken deliberately at
round 2.** Each round found a genuinely NEW axis rather than the same one returning: round 1 found two
branches nothing executed, round 2 found two fixes nothing executes, round 3 found a preservation
assertion with no action pinned, round 4 found only wording. **The rule that broke the round 1 to
round 2 pattern was making the mutation the DELIVERABLE, delivered with the code, rather than the
follow-up.** Coverage did not lag the code by accident; it lagged because each fix was small enough to
feel self-evident.

**Final verification, run by the session, exit codes captured directly:**

```
pnpm typecheck              → TYPECHECK_EXIT=0
pnpm test                   → TEST_EXIT=0, 1127 tests over 73 files
gate-keyboard.mjs           → EXIT=0, 83 ok, 0 FAIL   (from 47 at phase start)
gate-demo-reading.mjs       → EXIT=0, 84 ok
gate-mode.mjs               → EXIT=0, 19 ok
gate-optimistic-mark.mjs    → EXIT=0, 37 ok
gate-mark-all.mjs           → EXIT=0, 17 ok
```

### CI failure after the push — 2026-08-26 — the extraction violated a directory contract

**The phase's five close-out gates are NOT the same list as CI's gates, and the session verified against
the wrong one.** `pnpm typecheck`, 1127 tests and five Playwright gates were all green when phase 5
pushed. CI still failed, on `gate-module-boundary.mjs`, which the plan's close-out list never named and
which the session never ran.

```
FAIL: AC 1(b): 1 file(s) under src/app/_frontend/reader/ are NOT in the manifest:
      src/app/_frontend/reader/selectionAdvance.ts
```

**Registering it in the manifest satisfied that clause and broke another, and no manifest edit could
satisfy both.** AC 1(b) requires an entry for every non-test file under `reader/`; AC 26(a) requires
every manifest module to be reachable from `demo.tsx`. The module is imported only by `reader.tsx`.

**The root cause was a directory CONTRACT the session did not know existed**, stated in `demo.tsx`'s own
header: "**Everything under `reader/` is shared by both routes**". Round 2's N2 discharge put a
reader-only module beside `swipeExit.ts` on the strength of both being pure, and that precedent holds
for the KIND of module but not for the SHARING. `swipeExit` is genuinely shared and `demo.tsx` imports
it by hand; the selection advance is RVBD-76, which `/demo` does not implement.

**Nick's decision, 2026-08-26: move it out rather than make `/demo` import it.** Making the demo import
a rule it does not implement, purely to satisfy a filing decision, would be inventing parity work to
justify a location. Moving it states the truth, that this is a reader-only rule.

**The destination was documented rather than chosen.** `src/app/_frontend/` already holds reader-only
helpers with their tests as siblings (`readerServerAdapter.ts`, `readerRoutePaths.ts`,
`readerFixtureAdapter.ts`, `kickWarning.ts`, `useNewItemsProbe.ts`), and `reader.tsx` already says of
one of them: "which is deliberately not a manifest module". So `readerSelectionAdvance.ts` sits where
the repo already puts exactly this kind of module, under the naming its neighbours use.

**The module carries a header saying it lives outside `reader/` DELIBERATELY**, naming the contract,
both clauses by number, the decision and its date, and that the failure is not hypothetical. Without it
the next reader sees a pure rule filed away from `swipeExit.ts`, assumes an oversight, moves it back,
and reintroduces this exact CI failure. A pointer sits at the import site too.

**Verification after the move, run by the session:**

```
node scripts/gate-module-boundary.mjs   → EXIT=0
                                          ok: AC 1(b): every file under reader/ has a manifest entry
                                          ok: AC 26(a): demo.tsx reaches all 22 manifest modules
                                          ok: AC 27: reader.tsx reaches all 22 manifest modules
pnpm typecheck                          → TYPECHECK_EXIT=0
pnpm test                               → TEST_EXIT=0, 1127 tests over 73 files
node scripts/gate-keyboard.mjs          → EXIT=0, 83 ok
```

The two clauses that could not both hold are now green in the same run, and `reader-modules.json` is
byte-identical to its committed state, which is the correct end state: the manifest should not list a
file that no longer lives in that directory.

**The lesson for phase 6 and 7, and it belongs in the handoff.** A phase's close-out gate list is
written from the phase's own ACs. CI runs a different, shorter list that the plan never mentions, and
`gate-module-boundary.mjs` is the one that catches a NEW FILE. **Any phase that adds a file under
`src/app/_frontend/` must run it before pushing.** `gate-analytics-inlined.mjs`, the other CI gate,
cannot be run locally: it needs `VITE_OPENPANEL_CLIENT_ID`, which is a repository variable set only in
CI, and it says so in its own failure message.
