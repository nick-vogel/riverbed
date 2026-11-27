---
title: Phase 1b — the mark-read swipe slides out
status: approved
spec: ../../specs/riverbed-optimistic-mutations.md
phase: 1.5
asana: 1217208920143893
created: 2026-08-05
updated: 2026-08-06
---

# Phase 1b — the mark-read swipe slides out

**Why this phase exists at all.** AC 5 and AC 6 were in phase 1 and were taken out of it on
2026-08-05, after four review-plan rounds each found a defect in the same mechanism and three of
them found it inside the previous round's fix. The decision was to plan this against real code
rather than against projections, because every one of those defects surfaced only on contact with
`reader.tsx`'s existing machinery. That code now exists. **Read "What phase 1 already settled"
before anything else** — it is the difference between planning this once and planning it a fifth
time.

`phase: 1.5` in the frontmatter, deliberately: it sorts between 1 and 2 for any tool that picks
"the lowest-numbered draft", which "1b" would not.

## AC ledger

- **Closes:** AC 5, AC 6
- **Open after this phase:** AC 11–17 (phase 2, save), AC 18–22 (phase 3, settings, feed and folder
  management, close-out)
- **Already closed by phase 1:** AC 1, 2, 3, 4, 7, 9, 10. **AC 8 remains open and is NOT this
  phase's** — it is a production reading only Nick can take.

> **The spec's own phase grouping is stale and this phase must fix it.** Under "Acceptance
> criteria", AC 5 and AC 6 still sit in the "Phase 1 — helper + mark read/unread" block. Move them
> into their own "Phase 1b" heading in Step 5, in the same commit as the code. Until that lands, the
> spec and the ledgers disagree, and the ledger check that review-plan runs is comparing against a
> document that says something else.

## Lane isolation — applies to every command in this file

Same worktree and lane as phase 1: `~/Desktop/JavaScript/riverbed-optimistic`, dev server
on **3100**, database `riverbed-optimistic`.

    ALLOW_LOOPBACK_FETCH=1 MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic \
      pnpm dev --port 3100

    BASE_URL=http://localhost:3100 \
      MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic \
      MAILPIT_URL=http://localhost:8025 \
      node scripts/<gate>.mjs

**Gate defaults are not uniform** (most default to `localhost:3000`, at least one to `3200`), so a
gate run without those variables drives the other checkout and reports about the wrong tree.

## What phase 1 already settled — do not re-decide any of this

**The behaviour, decided by Nick on 2026-08-05:** the row leaves the unread list when the slide has
finished **AND** the mutation has settled ok. Both, never either alone. On failure it never leaves.

**Two mechanisms were tried and rejected, and both are plausible enough to be reinvented:**

1. **"`apply` filters the row out and a set keeps it rendered."** Impossible. `visibleItems`
   (`reader.tsx:2664`) is a `.filter()` over `items` in every branch, so once the item is out
   of `items` no predicate can select it back. **The row survives because it was never removed yet,
   not because a second collection re-adds it.** `visibleItems` needs NO change.
2. **"Defer the filter, then run it when the slide ends."** This removes the row on a fixed ~180ms (240ms since 2026-08-06)
   animation clock with no coupling to the mutation's outcome. Any mark slower than the slide —
   which is this epic's whole premise — removes the row before the outcome is known, so a failure
   can no longer restore it. That is an AC 3 violation on exactly this path.

**Two defects were then found in the conjunction mechanism itself, and this phase must solve both:**

- **The success path must re-check current state before filtering.** During the exit window the row
  is still in `visibleItems` by design, so it stays reachable by keyboard `m` and by its own
  `readToggle`. A superseding `unread` applies immediately (AC 9's eager-apply rule), and a success
  branch that filters unconditionally then silently reverts the user's later action, with no refetch
  to heal it.
- **`settleRowSwipe()` cannot serve an arbitrary-later async callback.** Verified again against the
  current tree at `reader.tsx:833`-`845` (`settleRowSwipe`): it reads the single shared `rowTouchRef`, nulls it, and
  returns early when null. `onTouchStart` calls it and then overwrites that ref on **every** touch
  of **any** row (`:4749`). By the time a slow mark settles, the ref is someone else's or
  null, so the call either no-ops — leaving the failed row translated off-screen but still listed,
  invisible-but-present, worse than the bug it replaces — or rewrites an unrelated row's styles.

**The root cause to design against, so it is not rediscovered:** AC 5 needs a row's DOM and its
animation to outlive the gesture, but the swipe machinery is built on ONE shared ref explicitly
scoped to the currently active gesture (its own comment above `settleRowSwipe` says so). The gesture
lifetime, the animation lifetime and the mutation lifetime are three different things, and the code
has a concept of only one of them.

## What CHANGED since that was written — this is why the phase was deferred

Four things now exist that did not when the mechanism was first planned, and each removes work or a
risk. Plan against these, not against phase 1's drafts.

| What exists now | What it means here |
|---|---|
| **`mark` returns `Promise<MutationOutcome>`** (`reader.tsx:2206` declared, `:2228` returns the outcome — added during phase 1's review). `markReadWithUndo` already awaits it (`:2417`). | The "mutation settled ok" half needs **no new plumbing at all**. The swipe path already has the answer in hand. This deletes the whole `exitingRef`-as-a-map-of-outcomes design; the map only needs to carry the animation half. |
| **`listGenRef`** (`:2824`) and the gate that asserts every `setItems` bumps it (`gate-optimistic-sources.mjs`, the "list generation" check). | The deferred filter is a NEW `setItems` call site. It is `mark`'s own removal, just later, so it must be **exempt** — and the gate's exemption list is matched on content, so it must be extended **in the same commit** or the gate goes red. Its header says exactly this. |
| **`restoreRemovedRow` + `compareUnreadOrder`** (`mutationTransports.ts`, `src/lib/unreadOrder.ts`). | If a slid-out row has to come back, the restore is already correct, order-preserving and unit-tested across 614k orderings. **Do not write new restore logic.** |
| **`onTouchEnd` captures the surface element before settling** — `start.surface` is live from `:4801`, read off `rowTouchRef` *before* `settleRowSwipe()` nulls it at `:4837`. | This is the answer to the second defect. The exit record captures **the element**, so nothing later has to reach back through the shared gesture ref. `settleRowSwipe()` is never called from an async callback. |

## Steps

### Step 1 — the exit record, and a pure decision function

**Output:** `pnpm vitest run src/app/_frontend/reader/swipeExit.test.ts` green, with a mutation
check per clause.

Create `src/app/_frontend/reader/swipeExit.ts` holding the DECISION, not the React. Same split that
made phase 1's helper testable: the part with an oracle goes in a pure function, the part that
touches the DOM stays at the call site.

```ts
export type ExitState = { slideDone: boolean; outcome: 'pending' | 'ok' | 'failed' }

// Returns what to DO, never doing it. 'remove' only when both halves are in.
export type ExitDecision = 'wait' | 'remove' | 'restore'
export function decideExit(state: ExitState, stillRead: boolean): ExitDecision
```

Clauses, one test each:

1. `{ slideDone: false, outcome: 'pending' }` → `wait`.
2. `{ slideDone: true, outcome: 'pending' }` → `wait`. **The animation alone never removes** — this
   is rejected mechanism 2, and this test is what stops it coming back.
3. `{ slideDone: false, outcome: 'ok' }` → `wait`.
4. `{ slideDone: true, outcome: 'ok' }`, `stillRead: true` → `remove`.
5. **`{ slideDone: true, outcome: 'ok' }`, `stillRead: false` → `restore`.** The supersede case: the
   user un-read the row during the exit window, so the mark that succeeded is no longer what the UI
   should show. Removing it here is the silent revert that killed the last design.
6. `outcome: 'failed'` → `restore`, at every `slideDone` and both `stillRead` values (4 cases). A
   failure never removes, and it does not wait for the animation either.

**Verify:** `pnpm vitest run src/app/_frontend/reader/swipeExit.test.ts` all green. Then break each
clause in turn, re-run, record which test failed, revert **from a file copy** (never
`git checkout --`, which stages the old blob), and confirm the restore with `diff -q`.

### Step 2 — wire the exit record into the swipe commit

**Output:** `pnpm typecheck` clean, `pnpm test` green, and `node scripts/gate-optimistic-sources.mjs`
PASS **including its list-generation check**.

Three edits, all in `reader.tsx`.

**2a. The exit record.** `const exitingRef = useRef<Map<string, ExitState & { surface: HTMLElement | null; reveal: HTMLElement | null; timer: ReturnType<typeof setTimeout> | null }>>(new Map())`. A **ref**, not state: nothing here needs to trigger a render, and `mark`'s `apply` must read it synchronously at call time, where a queued state update is not yet visible.

**`reveal` is in the record for a reason, and it is not symmetry.** `settleRowSwipe()` performs TWO
cleanups, not one: the surface transform at `:837`-`:840` **and** the reveal's opacity back to `'0'`
at `:841`-`:844`. Every branch below that stops calling `settleRowSwipe()` inherits responsibility
for both. The comment above that function (`:828`-`:832`) records what happens when only one row's
cleanup runs: the row sits "parked mid-swipe with an inline transform and a fully-lit action label"
until it scrolls out of the virtual window, because React does not own the surface's style and never
clears it. A committed swipe means the drag passed `SWIPE_THRESHOLD_PX`, so the reveal's opacity is
already at or near 1 (`:4795`-`:4797`); left uncleared it stays there indefinitely. It is also not
hidden by the surface above it, because an optimistically-read row re-renders with `opacity-60` on
that surface.

**2b. `apply` skips the filter for a swipe-committed read.** In `mark` (declared `:2206`), the branch that
currently runs `setItems((prev) => prev.filter(...))` checks `exitingRef.current.has(itemId)` first
and skips the filter when present. Everything else in `apply` — the count, `stateById`, the
`justMarked` deletion — runs unchanged. **Do not touch `visibleItems`.**

**2c. `onTouchEnd` seeds the record BEFORE committing.** At `:4836`-`:4838`, on `action === 'read'` only,
and using `start.surface` and `start.reveal`, both still live at that point:

```
exitingRef.current.set(item.id, {
  slideDone: false, outcome: 'pending',
  surface: start.surface, reveal: start.reveal, timer: null,
})
```

then commit as today. Seeding before `markReadWithUndo` is what lets `apply` recognise the swipe
without `mark` growing a parameter.

**The list-generation gate will go red the moment 2b's sibling deferred filter lands in Step 3**, so
extend `gate-optimistic-sources.mjs`'s `EXEMPT` list in the SAME commit as that filter. The gate's
own header states this rule; its exemptions are matched on content, and its anti-vacuity half
asserts the expected exemption count, so a new exempt writer must be added there or the count check
fails.

**Verify:** `pnpm typecheck`; `pnpm test`; `node scripts/gate-optimistic-sources.mjs` PASS. At this
point the swipe row simply never leaves the list — that is expected and is what Step 3 completes.

### Step 3 — the slide, the deferred removal, and the failure path

**Output:** `node scripts/gate-swipe-feedback.mjs` PASS with its existing cases plus AC 5's, and
`node scripts/gate-optimistic-mark.mjs` PASS unchanged.

**3a. Slide instead of settle, for a committed `read` only.** Today `onTouchEnd` calls
`settleRowSwipe()` for every outcome (`:4837`), which springs the surface back through its resting
position over `SWIPE_SETTLE_MS` (180ms at the time of writing, **240ms since 2026-08-06**;
now `reader.tsx:280`) before the row vanishes. For `action === 'read'`,
replace that call with a slide on the CAPTURED surface: continue the transform in the gesture
direction past the row's own width. `unread` and `save` commits, every under-threshold gesture and
every `rowSwipeAction` → `null` no-op keep `settleRowSwipe()` exactly as today
(`reader/shared.ts:128` returns `read` only for left-on-unread).

**⚠ The read branch MUST still null `rowTouchRef.current` itself.** This is not optional bookkeeping,
it is the whole reason the branch is safe. `settleRowSwipe()` nulls that ref as its second statement
(`:834`-`:835`) on **every** completed gesture today, and `onTouchStart` calls `settleRowSwipe()` as
its **first** statement for **any** row (`:4736`), before it looks at which row was touched. So a
read branch that merely skips the call leaves the ref pointing at the exiting row for the whole exit
window, which this epic's premise makes seconds rather than the settle. The next touch on any other row
then settles the EXITING row: `held.surface.style.transform = ''` (`:838`-`:839`) snaps it back
through its resting position, which is the exact motion AC 5 forbids. Null the ref in the read
branch, next to the `exitingRef` seed, so that later `settleRowSwipe()` finds `held === null` and
no-ops.

**And it must fade the reveal out**, exactly as `:841`-`:844` does, since that cleanup is the other
half of the call it is replacing (see 2a). The surface slides instead of settling; the reveal still
goes to `'0'` over `SWIPE_SETTLE_MS`. Write it on `start.reveal`, not through the shared ref.

**Slide duration: reuse `SWIPE_SETTLE_MS`** (180ms at the time of writing, **240ms since
2026-08-06**; now `reader.tsx:280`) with the same `ease-out`, so the slide
and the settle-back share one constant. Stated so the walkthrough tunes against a known baseline
rather than an unstated one. The AC 5 predicate in Step 4 tolerates any reasonable duration, so this
is a feel default, not a gate requirement, and the walkthrough may change it.

**3b. Two writers, one decision point.** The slide finishing sets `slideDone`; the awaited
`mark(...)` outcome sets `outcome`. After either, call one `finishExit(itemId)` that reads the
record, calls `decideExit`, and acts:

- `wait` → nothing.
- `remove` → `setItems((prev) => prev.filter((i) => i.id !== itemId))`, delete the record. **This is
  the new exempt `setItems` writer** (Step 2's note).
- `restore` → return the surface to rest **using the captured element**, and clear `record.reveal`'s
  opacity to `'0'` the same way (it may already be there from the slide start, in which case this is
  a no-op, and that is fine: a restore must not depend on which path got there). Delete the record.

**Never call `settleRowSwipe()` from `finishExit`.** It reads the shared gesture ref, which by then
belongs to another row or is null; that is the second defect above. Write the transform on
`record.surface` directly.

`slideDone` comes from the surface's `transitionend`, with a `SWIPE_SETTLE_MS` timer as a backstop
because `transitionend` never fires if the node unmounts first. **Exactly one may win per id** —
guard on the record still being present. Clear the timer at THREE points: the moment `transitionend`
fires and wins, when the record is deleted, and on unmount. The first is the one that is easy to
omit, because deletion happens only inside `finishExit`'s `remove` and `restore` branches, so a
`wait` decision otherwise leaves the backstop running with nothing left to back up.

**3c. `stillRead` comes from the live mirror.** `decideExit`'s second argument is
`Boolean(stateByIdRef.current[itemId]?.readAt)` read at decision time, not captured earlier. That is
what makes clause 5 real rather than theoretical.

**Update the existing AC 10 assertion in the same commit.** `gate-swipe-feedback.mjs` currently
asserts `'AC 10 precondition: the swiped row did leave the list'` immediately after a successful
swipe. With the slide, that is now true only after the exit completes, so it needs to wait for it.
**A gate assertion that changes meaning must be re-read, not just re-timed** — if it can no longer
fail against a build where the row never leaves, it needs strengthening rather than a sleep.

**Verify:**

    BASE_URL=http://localhost:3100 MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic \
      node scripts/gate-swipe-feedback.mjs
    BASE_URL=http://localhost:3100 MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic \
      node scripts/gate-optimistic-mark.mjs

### Step 4 — the AC 5 and AC 6 gate cases

**Output:** `node scripts/gate-swipe-feedback.mjs` PASS with AC 5's **unwaivable** mutation check
and AC 6's case recorded.

**The AC 5 oracle, and the predicate IS the gate.** Extend `scripts/gate-swipe-feedback.mjs` — the
row-swipe gate, *not* `gate-sheet-swipe.mjs`, which covers the article sheet's pager. Before
dispatching the committing `touchend`, install an in-page `requestAnimationFrame` recorder on the
row's `[data-swipe-surface]`.

**⚠ Scope the selector to the row under test.** The list renders one `[data-swipe-surface]` per
visible row, so a bare `document.querySelector('[data-swipe-surface]')` samples whichever row is
first in DOM order, not the one being swiped. This gate file already has the right idiom at
`gate-swipe-feedback.mjs:172`: `` `[data-item-id="${id}"] [data-swipe-surface]` ``. It matters most
for the negatives below, which need an already-read row, and this same file's line 416 proves read
rows are not first in the list. Sampling an untouched neighbour gives a flat |dx| that passes
"not increasing" no matter what the swiped row does, so the negative case could never fail. Capture
`targetId` before dispatching the touch and pass it in:

```js
await page.evaluate((targetId) => {
  const s = document.querySelector(`[data-item-id="${targetId}"] [data-swipe-surface]`)
  window.__dx = []
  const tick = () => {
    window.__dx.push(new DOMMatrix(getComputedStyle(s).transform).m41)
    if (window.__dx.length < 12) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}, targetId)
```

12 samples at frame rate spans roughly 200ms. The samples are captured while the node is mounted, so
reading `window.__dx` afterwards is safe even if the row later unmounts — which is the exact trap
written up at `scripts/gate-swipe-feedback.mjs:18`.

**"The transform is non-zero" is NOT an acceptable oracle.** A settle-back is also non-zero
mid-animation, decaying from the gesture offset toward 0. Assert **|dx| strictly increasing across
the sampled frames, OR final |dx| exceeding the row's own `offsetWidth`** (read the width before the
gesture). A settle-back fails both halves; a slide-out passes both.

Also add:

- **AC 5 negatives:** a committed `unread` swipe and a committed `save` swipe each show
  **decreasing** |dx| — today's settle-back, unchanged — plus an under-threshold gesture.
- **AC 6:** the post-swipe Undo toast restores the row to the list, **including when the exit has
  already completed**. `markReadWithUndo`'s Undo calls `mark(item.id, 'undo')` then `loadUnread()`
  (`:2407`-`:2408`), and `loadUnread` bumps `listGenRef`, so the restore comes from the refetch
  rather than from `restoreRemovedRow`. Assert the row is back on screen after Undo. Drive it BOTH
  before and after the exit completes — the two take different paths and only one of them was ever
  exercised before.
- **Row A exiting, row B touched. A STANDING case, not only a mutant.** Swipe row A to a committed
  read with its response held open, then touch row B during that window, and assert row A's |dx|
  never returns toward 0 for the rest of the wait. This is the standing assertion for Step 3a's
  `rowTouchRef` nulling. Mutation check 4 below drives the same combination, but only against a
  deliberately broken build, so it never runs against the correct one. The two are different jobs:
  the mutant proves the assertion has teeth, this case proves the shipped behaviour.

- **The reveal is not left lit.** After a committed read swipe, assert the row's
  `[data-swipe-reveal]` (scoped by `data-item-id`, as above) reaches opacity 0, on BOTH paths: the
  success path where the row leaves, and the held-open-500 failure path where it comes back. Without
  this the Step 2a reveal fix has no oracle at all. Check the existing reveal assertions in
  `gate-swipe-feedback.mjs` first and extend one rather than adding a parallel case, and confirm the
  attribute name against the real markup before writing the selector.

- **The supersede case (Step 1 clause 5), in the browser.** Swipe to commit a read, then press `m`
  on that row while it is still exiting, with the mark held open. Assert the row is STILL LISTED
  after the exit window elapses. This is the defect that killed the previous design and it has no
  other oracle.
- **The failure case, response held open ≥2s.** Force a delayed 500 on a swipe-committed mark.
  Assert the row is still present while the request is open AND after `SWIPE_SETTLE_MS` has
  elapsed, then that it is back at rest and undimmed once the 500 lands. **The delay is not
  optional:** `route.fulfill` resolves well inside the slide, so a fast failure cannot
  distinguish "slide AND outcome" from "slide alone" and both builds pass. Phase 1's review caught
  exactly this.

**Mutation checks, all recorded:**

1. **AC 5's, mandated and NOT waivable** — revert 3a so a committed `read` swipe settles back; the
   |dx| predicate must fail; revert the revert.
2. **The conjunction** — make `finishExit` ignore `outcome` and remove on `slideDone` alone. The
   held-open failure case must fail. If this mutant survives, the ≥2s delay is not actually holding
   and that case is vacuous.
3. **The supersede re-check** — make `decideExit` return `remove` regardless of `stillRead`. The
   supersede case must fail.
4. **The captured surface** — point `finishExit`'s restore at `settleRowSwipe()` instead of the
   captured element, and drive a second row's touch during the window. The failure case must fail.
5. **The `rowTouchRef` nulling** — remove the `rowTouchRef.current = null` from Step 3a's read
   branch. The new row-A-then-row-B case must fail. If it survives, the second touch is not actually
   landing while row A's record is still open, and that case is vacuous.
6. **The reveal fade** — remove the reveal reset from Step 3a's read branch. The reveal case must
   fail on both paths.

### Step 5 — close-out

**Output:** the full mark-adjacent suite green, the spec's phase grouping corrected, and the lane
brief retired.

1. Run the whole suite the phase touches: `gate-swipe-feedback`, `gate-optimistic-mark`,
   `gate-optimistic-sources`, `gate-toggle`, `gate-reader-unread`, `gate-recently-read`,
   `gate-keyboard`, `gate-sheet`, `gate-mark-all`, `gate-sheet-swipe`, `gate-dot`. **Re-run the
   gates you TOUCHED, not the gates you WROTE** — this phase changes the removal timing of a path
   several of them drive.
2. **Correct the spec's phase grouping** so AC 5 and AC 6 sit under a "Phase 1b" heading rather than
   phase 1's. Same commit as the code.
3. **Retire `docs/lanes/optimistic-mutations.md`** if this is the last phase in the lane — but only
   once its durable findings live in the PR body, the project hub, or file memory. A lane brief
   holds what a diff does not: what was reproduced before any code changed, what was NOT reproduced,
   and the per-round review log.
4. The subjective feel of the slide closes on the **attended walkthrough with Nick**, not on any
   gate here.

## Traceability

| Spec AC | Proven by |
|---|---|
| 5 — mark-read swipe slides out, never through its resting position | Step 4, the rAF |dx| predicate + the unwaivable mutation check; Step 3a for the behaviour; Step 1 clause 2 stops the animation alone removing the row |
| 6 — post-swipe Undo restores the row | Step 4's AC 6 case, driven both before and after the exit completes |

## Risks

| Risk | Fallback |
|---|---|
| **The row unmounts mid-slide when the user scrolls**, pushing it outside the virtualizer's `overscan: 6`. The transform is an imperative style write with no React state behind it, so a remount starts at rest. | Accepted, not mitigated. The row is keyed `item.id`, never `row.index`, so a recycled node can never show a DIFFERENT item's content mid-slide — the failure mode is a cut-short animation, not corrupted content. Removal is driven by `finishExit`, not by the animation, so a cut-short slide still leaves the list correctly once its mutation settles. Do NOT add a scroll lock. |
| **A stranded exit record** leaves one row that never leaves the list again — invisible, one row wide, surviving until reload. | Delete the record in the same place the timer is cleared, key it by item id so a repeat swipe replaces rather than stacks, and guard both writers on the record still being present. Detector: Step 4's failure case asserts the row is still present long past `SWIPE_SETTLE_MS`, and its success case asserts the row DOES leave once the response lands. **The two together are what pin it; neither alone does.** |
| **The exit window is now the slide OR the round trip, whichever is longer**, so a slow mark holds the row in place after the slide has visibly finished. | Intended, and it is what AC 3 buys. If it reads as a stuck row in the walkthrough, the answer is a spec conversation about what to show during the wait, not a quiet return to the animation clock. |
| The rAF recorder yields fewer than 12 usable samples on a throttled headless run, making "strictly increasing" flaky. | Fall back to the second half of the predicate — final \|dx\| > `offsetWidth` — which needs one sample, not a monotone series. Keep both halves; either passing is a pass. **Never loosen to "non-zero".** |
| **The list-generation gate goes red** when Step 3's deferred filter lands without an exemption. | Expected, not a surprise: extend `EXEMPT` in the same commit, and remember its anti-vacuity half asserts the exemption COUNT, so both halves need updating together. |

## Verification

Run before calling phase 1b done, in this order:

1. `pnpm typecheck`
2. `pnpm test` (including the new `swipeExit.test.ts`)
3. `node scripts/gate-optimistic-sources.mjs` — AC 7 **and** the list-generation check
4. `node scripts/gate-swipe-feedback.mjs` — AC 5, AC 6, AC 10, and the existing motion cases
5. `node scripts/gate-optimistic-mark.mjs` — AC 2, AC 3, unchanged
6. The rest of the mark-adjacent suite: `gate-toggle`, `gate-reader-unread`, `gate-recently-read`,
   `gate-keyboard`, `gate-sheet`, `gate-mark-all`, `gate-sheet-swipe`, `gate-dot`
7. Every mutation check from Steps 1, 3 and 4 recorded in the Execution log, **including AC 5's
   unwaivable one**
8. The spec's phase grouping corrected (Step 5.2)
9. The attended walkthrough with Nick on a real phone — the slide's feel is not a gate

Gates 3–6 all take `BASE_URL=http://localhost:3100` and
`MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic` explicitly.

## Clarifications

### Session 2026-08-05

Round 1 of the just-in-time review-plan pass returned 2 blocking and 3 advisory findings. All five
had an oracle in the repo, so all five were closed from the codebase with no decision needed from
Nick. Each is applied into the step it touches, not only recorded here.

1. **Step 3a must null `rowTouchRef.current` itself** (blocking). Skipping `settleRowSwipe()` for a
   committed read also skips the ref nulling it does at `:834`-`:835`, and `onTouchStart` settles
   unconditionally for any row at `:4736`. The next touch on any row would therefore snap the
   exiting row back through its resting position, violating AC 5 through ordinary use. Applied in
   Step 3a, with a standing gate case in Step 4 and mutation check 5.
2. **Step 4's rAF recorder must scope by `data-item-id`** (blocking). The bare selector samples the
   first row in DOM order, and the negatives need an already-read row, which this gate file's own
   line 416 shows is not first. An untouched neighbour reads flat, so the negative could never fail.
   Applied in Step 4, matching the file's existing idiom at `gate-swipe-feedback.mjs:172`.
3. **`settleRowSwipe` is `reader.tsx:833`-`845`**, not `-846`. Line 846 starts the next comment
   block. Citation corrected.
4. **The slide reuses `SWIPE_SETTLE_MS` and `ease-out`.** The duration was unstated. This is a feel
   default so the walkthrough tunes against a known baseline, not a gate requirement. The AC 5
   predicate tolerates any reasonable duration.
5. **The backstop timer clears on the `transitionend` win too**, not only on record deletion and
   unmount. A `wait` decision does not delete the record, so the timer would otherwise keep running
   with nothing left to back up.

Round 2 fact-checked those edits and found one more, also code-discoverable:

6. **The exit record must carry `reveal`, and the read branch must fade it** (blocking). Round 2
   caught that fix 1 was right about the ref and incomplete about the rest: `settleRowSwipe()` does
   two cleanups (`:837`-`:840` surface, `:841`-`:844` reveal), and skipping the call skips both. A
   committed swipe leaves the reveal at opacity ~1, which the comment at `:828`-`:832` records as a
   real observed failure, and the surface above it is `opacity-60` once the row reads as read, so it
   does not hide it. Applied in Steps 2a, 2c, 3a and 3b's `restore`.

**Review-plan is capped at 2 passes and both are used.** Round 2's finding was the "previous round's
fix carried the next defect" shape, which PIPELINE.md flags as a stall only when it happens twice
running. This is the first occurrence in this file, so it is slow progress, and the cap ends the
loop rather than a verdict that the plan is unsound. Anything left is review-code's job, and that
loop has a real oracle.

## Execution log

### Step 1 — the exit record, and a pure decision function (2026-08-05)

Created `src/app/_frontend/reader/swipeExit.ts` (`ExitState`, `ExitOutcome`, `ExitDecision`,
`decideExit`) and `swipeExit.test.ts`.

    pnpm vitest run src/app/_frontend/reader/swipeExit.test.ts
    Test Files  1 passed (1)
    Tests  10 passed (10)

10 rather than the plan's 9, because clause 6's four cases are one `it.each` plus one extra test
pinning the pending/failed asymmetry before the slide ends.

**Mutation checks — enumerated over every line of `decideExit`, not hand-picked. 5 of 5 killed.**
Each mutant was applied with `perl -0pi`, verified to have actually changed the file with `diff -q`
BEFORE the run (an inert mutant reads exactly like a surviving one), then restored from a file copy
and re-diffed. `git checkout --` was not used.

| Mutant | Result | Killed by |
|---|---|---|
| M1 drop the `failed → restore` early return | KILLED | the 3 failure cases that change answer, + the asymmetry test |
| M2 drop the `!slideDone → wait` guard | KILLED | "does not remove on the outcome alone" |
| M3 drop the `pending → wait` guard | KILLED | "does NOT remove on the slide alone" (clause 2, the rejected animation-clock design) |
| M4 ignore `stillRead`, always remove | KILLED | "restores when the mark landed but the user has since un-read the row" (clause 5, the supersede case) |
| M5 invert the `slideDone` guard | KILLED | 3 tests |

**One honest note on M1.** Of clause 6's four failure cases, only three fail under M1. The fourth
(`slideDone: true, outcome: 'failed', stillRead: false`) falls through the remaining branches to
`restore` anyway, so it returns the right answer for the wrong reason and cannot distinguish that
mutant. It is kept, because it still pins the contract, but it is not what kills M1.

Source confirmed byte-identical to the original after the run, and the suite re-run green.

### Step 2 — wire the exit record into the swipe commit (2026-08-05)

`reader.tsx`: `exitingRef` declared beside `rowTouchRef` (carrying `surface`, `reveal` and `timer`);
`apply`'s manual-read branch gained an `exitingRef.current.has(itemId)` arm that skips the filter but
still captures `removedFrom`/`genAtApply`; `onTouchEnd` seeds the record on `action === 'read'`
before committing, clearing any prior timer so a repeat swipe replaces rather than stacks.

    pnpm typecheck                                  clean, no output
    pnpm test                                       44 files, 684 passed
    node scripts/gate-optimistic-sources.mjs        PASS

    ok: AC 7: '/app-items/mark' occurs nowhere under src/app/_frontend/ outside .../mutationTransports.ts
    ok: list generation: every setItems in reader.tsx bumps listGenRef, except mark's own two
    ok: list generation: both of mark's exempt writers still present (2)

684 tests against phase 1's 674: the 10 new `swipeExit` cases, and 44 files against 43.

As the plan predicted, the swiped row now simply never leaves the list. That is Step 2's expected
end state, not a defect. The exemption count above still reads 2; Step 3's `finishExit` is the third
writer and must extend `EXEMPT` in the same commit.

### Step 3 — the slide, the deferred removal, and the failure path (2026-08-05)

`finishExit` added beside the other live mirrors, calling `decideExit` with
`Boolean(stateByIdRef.current[itemId]?.readAt)` read at decision time. `markReadWithUndo` now keeps
`mark`'s outcome and drives the second writer. `onTouchEnd`'s read branch nulls `rowTouchRef.current`
itself, slides the captured surface by `offsetWidth + SWIPE_MAX_TRAVEL_PX` in the gesture direction,
fades the captured reveal, and arms `transitionend` (filtered to `propertyName === 'transform'`) with
a `SWIPE_SETTLE_MS + 60` backstop. An unmount effect clears every outstanding timer.

`gate-optimistic-sources.mjs`'s `EXEMPT` extended to three in the same change as the deferred filter,
both halves updated together.

    pnpm typecheck                                  clean
    node scripts/gate-optimistic-sources.mjs        PASS
    ok: list generation: every setItems in reader.tsx bumps listGenRef, except mark's own three
    ok: list generation: all of mark's exempt writers still present (3)

    node scripts/gate-optimistic-mark.mjs           all assertions passed (AC 2, AC 3 500/abort/auto)
    node scripts/gate-swipe-feedback.mjs            all assertions passed

**The AC 10 assertion was RE-READ, not re-timed, and it needed no change.** It sits behind an
`await sleep(1200)` that already existed (`gate-swipe-feedback.mjs:702`), which is far past
`SWIPE_SETTLE_MS` plus a local round trip, so it still fails against a build where the row never
leaves — Step 2's intermediate state is exactly that build, and it is not vacuous. What it CANNOT do
is distinguish "removes on the slide alone" from "removes on slide AND outcome", because at 1200ms
both are finished. That distinction is why Step 4's held-open-500 case is mandatory rather than
nice-to-have, and it is checked by mutation check 2.

### Step 4 — the AC 5 and AC 6 gate cases (2026-08-05)

`gate-swipe-feedback.mjs` gained an AC 5 + AC 6 block in its own context
(`serviceWorkers: 'block'`, so `page.route` is not defeated by the pass-through worker). The route
handler parks requests until released, which is what makes "slide AND outcome" separable from "slide
alone".

    node scripts/gate-swipe-feedback.mjs     exit 0, 79 assertions, all passed
    pnpm typecheck                           clean
    pnpm test                                44 files, 684 passed

Cases added: the AC 5 positive (|dx| 104 → 358.79 against a 390px row, growing); three negatives
(under-threshold, committed `save`, committed `unread` on a River-auto-read row, the last two
decaying 104 → ~43 exactly as before); the held-open-500 failure; the mid-exit reveal check; the
supersede case; the cross-row case; and AC 6 driven both before and after the exit completes.

**Two plan deviations, both forced by contact with the real app.**

1. **The supersede case is driven by keyboard `m`, not by the row's own toggle.** Mid-exit the row is
   translated past the viewport edge, so Playwright refuses the click as out of view — and so would a
   real finger. `m` is the path a user actually has, and it is what the plan named first. It needs a
   selection, so `j` picks row 0 first. Two preconditions were added so the case cannot pass
   vacuously: the row is still listed mid-exit, and `m` really did flip it to unread.
2. **The reveal assertion moved to MID-EXIT.** As first written it sat on the failure path after the
   500 landed, where `finishExit`'s restore also clears the reveal — so it could not have killed the
   mutant for the read branch's own fade. Mid-exit is the only window where neither `finishExit`
   branch has run, so the read branch's fade is the only thing that can have cleared it. Confirmed by
   m6 below, which fails exactly there with `reveal opacity 1`. **This is the "a gate can report a
   product defect that is really a gate defect" lesson in its inverse form: a passing assertion that
   was not testing what its name claimed.**

**Mutation checks — 6 of 6 killed, including AC 5's unwaivable one.** Applied by exact string match
through a harness that refuses to run unless the match applied exactly once, then restored from file
copies and re-diffed. `git checkout --` was not used at any point.

| Mutant | Result | Killed by |
|---|---|---|
| m1 **AC 5's own, unwaivable** — a committed read swipe settles back instead of sliding | KILLED (4) | the |dx| predicate: last 42.64px against a 390px row |
| m2 the conjunction — `finishExit` removes on `slideDone` alone | KILLED (12) | the held-open-500 case: the row leaves while the request is open |
| m3 the supersede re-check — `decideExit` removes regardless of `stillRead` | KILLED (4) | the supersede case, and AC 6 before-completion |
| m4 the captured surface — the restore calls `settleRowSwipe()` instead | KILLED (3) | the row strands at |dx| 494px, listed but off-screen — the exact "invisible-but-present" failure the plan predicted |
| m5 the `rowTouchRef` nulling removed | KILLED (4) | the AC 5 positive AND the cross-row case |
| m6 the read branch's reveal fade removed | KILLED (1) | the mid-exit reveal check, at `opacity 1` |

**One honest note on m5.** It is killed by the AC 5 positive as well as by the cross-row case, and
more immediately: `settleRowSwipe()` runs unconditionally right after the read branch, so a
populated ref undoes the slide at once rather than seconds later. The cross-row case is kept because
it pins the distinct scenario (another row touched during the window), but it is not the only thing
standing between this defect and the user.

### Step 5 — close-out (2026-08-05)

**5.1 — the full mark-adjacent suite, re-running the gates this phase TOUCHED, not only the ones it
wrote.** All eleven exit 0 with zero failures, every one with `BASE_URL=http://localhost:3100` and
`MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic` set explicitly.

| Gate | exit | ok | FAIL |
|---|---|---|---|
| gate-swipe-feedback | 0 | 79 | 0 |
| gate-optimistic-mark | 0 | 37 | 0 |
| gate-optimistic-sources | 0 | 5 | 0 |
| gate-toggle | 0 | 14 | 0 |
| gate-reader-unread | 0 | 22 | 0 |
| gate-recently-read | 0 | 16 | 0 |
| gate-keyboard | 0 | 30 | 0 |
| gate-sheet | 0 | 15 | 0 |
| gate-mark-all | 0 | 17 | 0 |
| gate-sheet-swipe | 0 | 10 | 0 |
| gate-dot | 0 | 49 | 0 |

**5.2 — the spec's phase grouping corrected.** AC 5 and AC 6 now sit under their own
`### Phase 1b — the mark-read swipe slides out` heading in
`docs/specs/riverbed-optimistic-mutations.md`, with AC 7 onward resuming under
`### Phase 1 — helper + mark read/unread, continued`. The spec and the four phase ledgers now agree.
AC 6 also gained the "driven both before and after the exit completes" requirement the gate
implements.

**5.3 — the lane brief is NOT retired.** `docs/lanes/optimistic-mutations.md` stays: phases 2 and 3
of this epic are still unstarted, so this is not the last phase in the lane, and PIPELINE.md's
precondition (durable findings must live somewhere queryable first) has not been met either.

### Review-code round 1 fixes (2026-08-05)

3 blocking, 3 advisory. All six resolved by fixing; nothing waived.

**B1 — the outcome writer looked the record up by ID after its await.** Now captured by reference
before the await, with `exitingRef.current.get(item.id) !== seeded` rejecting a stale writer, the
same guard `onSlideEnd` already carried. **See the m9 note below: this turned out to be defensive
rather than load-bearing, and that is recorded rather than dressed up.**

**B2 — a tap on the exiting row settled it back through its resting position.** The surface has slid
away but the row still holds its slot, so the gap was a live touch target: `onTouchStart` re-armed
the gesture ref with the exiting row's own surface and wrote `transition: none` (snapping the slide
to its end value), then the under-threshold branch settled it — sliding the row back INTO view
through rest, the exact motion AC 5 forbids, reachable with one tap. Past `SWIPE_CLICK_SUPPRESS_MS`
the same tap also opened the article just swiped away. A row inside its exit window is now inert:
`onTouchStart` returns before arming the ref, and `onClick` suppresses for the window's duration.

**B3 — the spec still said "the row unmounts when the slide ends".** The shipped rule is slide AND
outcome, and the new gate asserts the opposite of the AC's literal text. Amended in the spec, not
narrowed by a comment, which is the move this project has already refused once.

**A1 to A3 — three gate-robustness advisories, all fixed.** The AC 5 positive now samples with the
mark held, because a detached node's transform reads 0 and one trailing frame after unmount would
fail the strictly-increasing half against CORRECT code (the baseline run cleared it by two frames,
by luck). The under-threshold negative gained the displacement precondition its two siblings already
had. The committed-`unread` negative now asserts the River control exists instead of silently
deleting itself.

**Regression cases added: the tap case and the re-swipe case.** Gate now at 88 assertions.

**Mutation checks for the fixes — 2 killed, 1 SURVIVED and the survival is the finding.**

| Mutant | Result | Killed by |
|---|---|---|
| m7 the `onTouchStart` inertness guard removed | KILLED (2) | the tap case (|dx| 494 → 0) and the re-swipe case |
| m8 the `onClick` exit-window suppression removed | KILLED (1) | "it does not open the article the user just swiped away" |
| m9 the outcome writer reverted to the by-id lookup | **SURVIVED** | nothing — see below |

**m9 survived, the mutant was confirmed applied, and the reason is worth more than the fix.** B1's
scenario needs a SECOND swipe of the row inside the first swipe's exit window. B2's fix makes that
structurally impossible: the row is inert, so `onTouchStart` returns before arming the ref and the
second gesture never commits. Two fixes from the same round, and one deleted the other's failure
mode. The by-reference capture is kept because it is strictly correct and costs nothing, but it is
**defensive, not load-bearing**, and no assertion here can kill a mutant of it.

An earlier version of the re-swipe assertion accepted "gone OR at rest" and m9 survived THAT too —
for the different and worse reason that the assertion was too lenient to distinguish the outcomes.
The case was rewritten to assert what the sequence really does: the second gesture is swallowed, and
the first mark's failure decides the row. m7 kills it.

### Review-code round 2 (2026-08-05)

**0 blocking, 4 advisory. The loop converged.** Round 2 was scoped to fact-checking round 1's fixes,
which is where this repo's history says the next defect lives. All four advisories were resolved by
fixing; nothing waived.

The reviewer also independently verified the m9 claim rather than taking it on trust, by enumerating
every `.set`, `.delete` and `.clear` on `exitingRef` and confirming a second record for one id needs
a committing `onTouchEnd`, which needs an armed gesture ref, which the inertness guard now refuses.
The plan's record of B1 as defensive is accurate.

**A4 — the re-swipe assertion could not tell "swallowed" from "re-driven".** It sampled once, 400ms
after the gesture, by which time a re-driven surface has already committed a NEW slide and reads the
same ~494px. It was killing m7 only via a later assertion, while its message claimed otherwise. Now
recorded across the gesture with `record(reId, 20)` and asserted on the MINIMUM: a swallowed gesture
never moves the surface, a re-driven one dips to `SWIPE_MAX_TRAVEL_PX`. Confirmed by re-running m7,
which now fails it at `min |dx| 35px` against a 390px row. **This is the second assertion this phase
that passed without testing what its name claimed** — the first was the reveal check in Step 4. Both
were caught by mutation-checking, not by reading.

**A5 — the outcome writer's comment contradicted the plan and misstated the call graph.** It claimed
"the keyboard and the button paths land here too"; `markReadWithUndo` has exactly one caller, the
swipe branch. It also presented the by-reference capture as what prevents a stale writer, which the
m9 result had already disproved. A future author reading only the comment could have deleted the
inertness guard as redundant and reintroduced both round-1 blockers at once. Rewritten to say it is
defensive, and to NAME the guard that actually holds the line.

**A6 — a stranded record was now worse than before.** The record is deleted in one place, reachable
only once `outcome` leaves `'pending'`, which only `markReadWithUndo` sets. Anything throwing between
the seed and the await (the title slice, `decodeEntities`, the toast) left it pending forever — and
since the row is also inert while a record exists, that is no longer "the row never leaves" but an
ordinary-looking row that silently ignores every tap until the reader remounts. A `loadUnread()`
refetch does not heal it, because the record is keyed by id and survives the list replacement. The
body is now split into a guarded outer function that resolves the record as `failed` on a throw.

**A7 — the remount case. NICK'S DECISION, taken 2026-08-05: make the remounted row usable again.**
Scrolling a mid-exit row out of the virtualizer's `overscan: 6` window and back gives a fresh node
with no inline transform, so it renders at rest, dimmed, looking like an ordinary read row — while
the record still makes it inert. Inertness is justified by the slot a slid-away surface occupies, and
that justification does not describe this state. `isMidExit()` now tests the CAPTURED element's
`isConnected`: the record holds the node the gesture moved, and the virtualizer detaches exactly that
node when it recycles the row. The alternative considered and rejected was re-applying the transform
on remount, which would have made the virtualizer's recycling part of the animation's correctness.
The plan's Risks table already accepted a cut-short animation on remount; this keeps that and drops
the dead-row consequence.

**Mutation checks for round 2 — 3 of 3 killed.** Both earlier guards were re-checked because the
guard changed shape from `.has()` to `isMidExit()`, so the old mutants no longer matched.

| Mutant | Result | Killed by |
|---|---|---|
| m10 the `isConnected` scoping removed (`isMidExit` degrades to a bare `.has()`) | KILLED (1) | the remount case |
| m7b the `onTouchStart` inertness guard removed | KILLED (3) | the tap case and both re-swipe assertions |
| m8b the `onClick` suppression removed | KILLED (1) | "it does not open the article the user just swiped away" |

**Final verification (2026-08-05).** Gate at 92 assertions.

    pnpm typecheck                           clean
    pnpm test                                44 files, 684 passed
    gate-swipe-feedback   exit 0   92 ok   0 FAIL
    gate-optimistic-mark  exit 0   37 ok   0 FAIL
    gate-optimistic-sources exit 0  5 ok   0 FAIL
    gate-toggle 14 · gate-reader-unread 22 · gate-recently-read 16 · gate-keyboard 30
    gate-sheet 15 · gate-mark-all 17 · gate-sheet-swipe 10 · gate-dot 49      all exit 0, 0 FAIL

**One flake worth recording.** On the batch run of ten browser gates back to back, `gate-dot` aborted
with `locator.isVisible: Target page, context or browser has been closed` inside its 140s
"real steady cadence" wait, reporting 11 assertions and 0 failures. Re-run on its own it passes with
49 assertions and exit 0. Nothing in this phase touches the new-items probe. Treated as
resource pressure from the batch, not a product defect — but recorded rather than re-run until green
and forgotten.

**5.4 — the attended walkthrough with Nick is still open.** The slide's subjective feel is not a
gate. The slide currently reuses `SWIPE_SETTLE_MS` (180ms) and `ease-out`; the walkthrough may
change that, and the AC 5 predicate tolerates any reasonable duration.

### The attended walkthrough — 2026-08-06 — DONE, and it changed two things

Run by Nick on a real iPhone against the lane dev server over the LAN, not against production:
the slide-out exists only on this branch, and `riverbedfeed.com` runs v1.5.0. Item 5.4 above is
closed by this entry.

**Getting a phone onto the lane at all needed two things, both worth recording.** The dev server
binds IPv6 loopback by default, so `pnpm dev --host 0.0.0.0 --port 3100` is required before a phone
can reach it. And Better Auth rejects the LAN origin with `403 INVALID_ORIGIN`, which surfaces as
"invalid origin" when requesting a code. `src/lib/devTrustedOrigins.ts` already exists for exactly
this; it needs `DEV_TRUSTED_ORIGINS` set to the full LAN origin INCLUDING the lane port. Verified
with a cookie on both requests, per that file's own warning that the check does not fire without
one: the allowlisted origin returned 200 and a bogus origin returned 403.

**Verdict 1 — the slide read as "a little fast". `SWIPE_SETTLE_MS` 180ms to 240ms.**

⚠ **A first attempt at this change also raised the AC 5 recorder from 12 frames to 16, on the
grounds that 12 frames "no longer spans a 240ms slide". THAT REASONING WAS FALSE and review round 1
caught it by measurement.** Recorded because it is exactly the kind of invented invariant a future
maintainer would obey:

- `slidOut()` passes on a **strictly-increasing** |dx|. It needs two frames of MOTION, not a
  sampling window that outlasts the settle. The coupling never existed.
- The 16.7ms-per-frame arithmetic behind it does not hold in the environment the gate runs in.
  **Measured: headless Chromium ticks rAF at ~8.3ms**, so 12 frames is ~100ms and 16 is ~133ms.
  Neither has ever spanned even a 180ms settle, and the gate has been green throughout.
- Falsified directly: **12 frames against a 240ms settle passes**, with the series ending at |dx|
  ~350px of a 494px slide, still climbing.

The frame count is therefore back at **12**, and that is the whole of it: 12 works, 16 works, and
the choice is arbitrary.

⚠ **A first version of this paragraph justified 12 by claiming a longer window "is the riskier
direction" because it reaches toward the trailing detached-node frame, citing the trap at the top of
`gate-swipe-feedback.mjs`. BOTH HALVES WERE WRONG and review round 3 found this copy still standing
after the same sentence had been removed from `reader.tsx` and the gate.** No `record()` call site
can reach a detached node, because the AC 5 positive holds the mark open and the other cases commit
nothing that removes the row; and the detached-node trap is documented at the AC 5 positive, not at
the top of the file, where the trap is about mid-gesture sampling. What protects that boundary is
HOLDING the mark, which the case already does.

A knock-on: `slidOut`'s "past the row width" branch never fires here, so AC 5 rests entirely on the
strictly-increasing branch. That still satisfies AC 5's direction-and-magnitude mandate and it
predates this change, but the comment block had been treating the width branch as live.

**The 240ms value itself still has no oracle, deliberately.** Reverting it to 180ms passes every
gate. That matches 5.4's original position that the predicate tolerates any reasonable duration, and
it is stated here so nobody later reads the passing gate as protection for the number.

**Verdict 2 — the reveal gained a fill, which it did not have before.** It was transparent with
coloured text. Now, per `docs/design/brief.md`:

| Action | Fill | Label |
|---|---|---|
| `read` | `--primary` (river) | `--primary-foreground` |
| `unread` | `--primary` (river) | `--primary-foreground` |
| `save` | `--ember-strong` | `--ember-foreground` |

Read and unread share one fill because they are one axis. **Nick's decision, 2026-08-06**, over the
alternative of a neutral fill for unread.

⚠ **`--ember-strong`, never `--ember`.** White on `--ember` fails AA in BOTH themes: 3.23:1 light (#D5772C) and 2.60:1 dark (#E68A45). The
brief settled this on 2026-07-18 for the Save button and the same constraint binds a filled reveal.
The gate now fails if the two are swapped.

**Both label colours are set from the reveal PARENT, not from the spans.** The left span serves two
actions on two different fills (Save on ember, Unread on blue) and only the parent knows which is
live.

**Gate cases added, because the colour carries the meaning and had no oracle at all.** The change
adds **SIX** class rules: three fills and three label colours. `gate-swipe-feedback.mjs` grades all
six. Tokens are resolved at runtime off a probe element rather than hard-coded hex: `--primary` is
`#0E4D6E` light and `#58A6C9` dark, so a literal would pin the gate to one theme. A deliberate
palette change updates the expectation with the palette; swapping which TOKEN the reveal uses still
fails.

⚠ **Review round 1 found the UNREAD label colour ungraded** while read and save both were, and the
first version of this entry miscounted the rules as four. That gap mattered more than the others:
without its rule the Unread label falls back to inherited `--foreground` on a `--primary` fill,
**1.77:1 in light and 2.32:1 in dark** — effectively invisible — and `gate-swipe-feedback`,
`gate-pwa-touch`, `pnpm test` and `pnpm build` all stayed green through it. Now asserted.

**A precondition that was described wrongly, also from round 1.** The unset-token check is a sanity
check on the probe helper, NOT the anti-vacuity control this entry first called it. What actually
stops the fill checks being vacuous is the SAVE assertion: an always-blue element fails
`bg === EMBER_STRONG`. The check is fine; its justification was not.

**Mutation checks — 6 of 6 killed**, enumerated over all six class rules rather than the four the
first pass picked. Restored from a pristine FILE COPY, verified identical by `diff` after.

| # | Mutant | Result |
|---|---|---|
| 1 | save fill `bg-ember-strong` to `bg-ember` | KILLED (`rgb(213, 119, 44)` vs `rgb(168, 85, 23)`) |
| 2 | read fill rule deleted | KILLED (`rgba(0, 0, 0, 0)` vs `rgb(14, 77, 110)`) |
| 3 | unread fill swapped to ember | KILLED, by both unread assertions |
| 4 | read label colour rule deleted | KILLED (`rgb(20, 35, 43)` vs `rgb(255, 255, 255)`) |
| 5 | unread label colour rule deleted | KILLED: `FAIL: unread label is --primary-foreground, readable on the river fill (rgb(20, 35, 43) vs rgb(255, 255, 255))` |
| 6 | save label colour rule deleted | KILLED: `FAIL: item A: the Save label is --ember-foreground, readable on ember (rgb(20, 35, 43) vs rgb(255, 255, 255))` |
| 7 | read-row dim deleted from the gridcell | KILLED: `FAIL: AC 2: the row is dimmed BEFORE the response (content opacity 1, expected 0.6)` |
| 8 | dim weakened to `opacity-95` | KILLED: `FAIL: AC 2: ... (content opacity 0.95, expected 0.6)` |

Rows 5 and 6 first said "see below" with no below anywhere in the file. Round 2 flagged that as an
unsupported claim about the exact rule round 1 had found unguarded, which is the worst place to have
one. The real output is above.

Rows 7 and 8 were added in round 2: the rewritten dim assertions in `gate-optimistic-mark.mjs` and
`gate-optimistic-save.mjs` had not been mutation-checked at all. Mutant 8 also justifies pinning the
assertion to `=== 0.6` rather than `< 1`. The class check it replaced pinned `opacity-60` exactly, so
a bare `< 1` would have quietly accepted `opacity-95` as "dimmed" and lost strictness in a rewrite
that was supposed to be neutral.

### ⚠ THREE mutation RUNNERS in this phase reported a no-op as "applied". The runner is a claim too.

Not one bug three times, three different bugs, and each would have published a false SURVIVED or a
false KILLED:

1. **`grep` on a pattern containing `[`** — a character class, so the literal never matched and two
   mutants read as "not applied" when they had in fact applied.
2. **`grep -q ""`** — the empty replacement made the applied-check match everything, so two mutants
   read as applied without any evidence that they were.
3. **`perl -e "s/\Q$from\E//"` where `$from` contained `${isRead ? ... }`** — perl INTERPOLATES
   variables inside a regex even under `\Q`, so the pattern collapsed to a single space, one space
   was deleted somewhere harmless, and the mutant reported **SURVIVED**. That is the dangerous
   direction: it looks like a coverage gap in the code under test, and the temptation is to go add
   an assertion that was already there.

The applied-check is now "**the file changed**", verified by `diff` against the pristine copy, which
none of the three could have fooled. Where a pattern contains `$` or `[`, the edit is done in Python
against an exact line rather than through a shell-interpolated regex. A separate trap found the same
day: the needle ` ${isRead ? 'opacity-60' : ''}` occurs TWICE in `reader.tsx` (the list row and the
grid card), so a whole-file replace mutates two call sites and tests neither cleanly.

**A discarded check, recorded because it looked green.** The first attempt at the unread case found
its row by filtering `unread-item` for a `mark-unread` button. That row was not read: the swipe
reported action `save` and a stale opacity, so the case asserted against the wrong state while
passing its label-colour assertion vacuously (white is BOTH labels' colour). The committed version
asserts the action really is `unread` before grading its fill.

### The fill broke the surface's opaque-background invariant, two lines from the comment stating it

Found in review round 1, and it is the most interesting defect of this change because the code that
warns about it sits directly above the code that caused it.

`[data-swipe-surface]` carries a comment saying an opaque background is load-bearing: "a transparent
surface would let the reveal show through the whole row instead of only the part the swipe
uncovers." The surface also carried `opacity-60` on READ rows. Element opacity composites the whole
subtree, so once the reveal had a fill, swiping a read row tinted the ENTIRE row blue rather than
only the uncovered strip. Measured on the lane: row body `rgb(156, 182, 196)` instead of
`rgb(251, 252, 253)`.

**Why the walkthrough could not have caught it:** read rows are only reachable through River's
auto-read, and the walkthrough account started from two freshly added feeds with nothing read.

Fixed by moving the dim from the surface to its content wrapper, so the surface stays opaque.

⚠ **That is NOT appearance-neutral, and review round 2 caught this entry claiming it was.** The
gridcell does not own `border-b`, the selection fills, the selection marker or the save prompt, so
none of those is dimmed on a read row any more. Measured by pixel diff on the lane rather than
estimated:

| Row state | Pixels differing | Max delta | Where |
|---|---|---|---|
| plain read | 1560 / 162240 (0.96%) | 12 | the `border-b`: full `--border` rather than its 60% blend |
| soft-selected read | 162240 / 162240 (100%) | 94 | the marker: `rgb(14,77,110)` rather than `rgb(108,147,167)` |

A selected read row now carries the same selection strength as a selected unread one, so selection
no longer conveys read state on its own.

**RESOLVED by Nick on 2026-08-06: keep the new behaviour.** He was shown a before/after of the same
row at the same moment, with only the dim's owner changed, and chose the new one. So the selection
marker staying at full strength on a read row is now intended, not a side effect, and the read state
is carried by the text dimming alone. Do not "restore" the old arrangement as a bug fix.

Not an a11y regression either way (title contrast actually rose, 4.28 to 6.17 light).

**That move broke a class-string assertion in two other gates, which is the second lesson.**
`gate-optimistic-mark.mjs` (AC 2, AC 3) and `gate-optimistic-save.mjs` (AC 11) asserted
`surfaceClass.includes('opacity-60')`. Both now read **computed opacity** off the content element
instead. A class-string check would have gone green-then-wrong here, and the repo already prefers
computed style for exactly this reason (`gate-swipe-feedback.mjs` header).

**Verification run for this entry (lane, `BASE_URL=http://localhost:3100`), AFTER review round 1:**

    pnpm typecheck                        clean
    pnpm test                             45 files, 714 passed
    gate-swipe-feedback                   all assertions passed
    gate-optimistic-sources               PASS (AC 21 ten functions, AC 22 over 607 added literals)
    gate-optimistic-mark                  all assertions passed  (dim assertion rewritten)
    gate-optimistic-save                  all assertions passed  (dim assertion rewritten)
    gate-pwa-touch                        all assertions passed  (swipes rows on a 700ms settle window)
    gate-mark-all, gate-toggle,           all passed
      gate-reader-unread, gate-keyboard

**The evidence for the first pass was too thin for the reach of the change**, and round 1 said so:
a global animation constant plus a shared row component was evidenced by two gates, where phase 1's
own precedent re-ran seven. The list above is the corrected bar.

## Review log

- 2026-08-05 — review-plan round 1 — 2 blocking / 3 advisory. All five code-discoverable; all five
  applied into the steps they touch. See Clarifications items 1 to 5.
- 2026-08-05 — review-plan round 2 (same reviewer resumed, scoped to fact-checking round 1's edits)
  — 1 blocking / 0 advisory. The `reveal` half of `settleRowSwipe()`; applied as Clarifications item
  6. **APPROVED at the 2-pass cap.** Round 2's fix was applied but not itself re-reviewed, because
  the cap is reached. It is verified instead by the new reveal gate case and mutation check 6, and
  by review-code in step 5.
- 2026-08-05 — review-code round 1 — 3 blocking / 3 advisory. All six fixed, none waived. Commit
  `0edcb44`.
- 2026-08-05 — review-code round 2 (same reviewer resumed) — **0 blocking** / 4 advisory. All four
  fixed, none waived. **Clean: zero blocking and nothing left undecided.** 2 of 3 passes used.
