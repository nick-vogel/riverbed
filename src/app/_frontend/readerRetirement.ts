// The arithmetic half of AC 20's and AC 28's read-row retirement, kept free of
// React and the DOM so it has an oracle. `readerSelectionAdvance.ts` and
// `reader/swipeExit.ts` exist for the same reason and say so in their own
// headers: the rule is small, it has boundaries on two independent axes (a
// clock and a position), and a browser gate that spends a 30-second dwell per
// sample reaches almost none of them on purpose.
//
// ⚠ IT LIVES HERE, OUTSIDE `reader/`, DELIBERATELY. DO NOT TIDY IT IN BESIDE
// `swipeExit.ts`. That directory's contract is that everything in it is SHARED
// BY BOTH ROUTES, which `DemoPage.tsx` states in its own header and which
// `reader-modules.json` enforces through two clauses that cannot both hold for
// a reader-only module: AC 1(b) requires a manifest entry for every non-test
// file under `reader/`, and AC 26(a) requires every manifest module to be
// reachable from `demo.tsx`. Retirement is RVBD-18, a `/reader` rule that
// `/demo` does not implement (ACs 20, 21, 22 and 28 name no demo surface), so
// filing it in there fails CI on whichever of the two clauses you leave
// unsatisfied. It did, for `readerSelectionAdvance.ts`, on the first push of
// phase 5.
//
// The alternative is making `/demo` import this so that a manifest entry can
// hold, and it is rejected here: that invents parity work for a route which
// implements no retirement, purely to justify a location. Sitting out here
// beside `readerSelectionAdvance.ts`, `readerServerAdapter.ts` and
// `readerRoutePaths.ts` states the truth instead: reader-only, and deliberately
// not a manifest module.
//
// The call site owns the virtualizer offsets, the grid measurement, the sheet
// pause and the scroll compensation; this owns the decision, which is the half
// that can be checked exhaustively.
//
// WHY THE DWELL IS A PARAMETER. `READ_RETIRE_DWELL_MS` lives in
// `reader/shared.ts` so the code and the gate share one value, and this module
// imports nothing at all. The dwell arrives from the caller, so the unit test
// can work in tens of milliseconds instead of thirty seconds a case.
//
// WHY THE CLOCK IS `settledAt` AND NOT `readAt`. `mark`'s `apply` writes
// `readAt` optimistically, at call time, and `MUTATION_TIMEOUT_MS` is the same
// 30 000 ms as the dwell, so a `readAt` clock starts the dwell and the
// mutation's worst-case in-flight window together, and retires rows whose write
// the server never took. An auto mark sets no `removedFrom`, so `rollback`
// restores nothing, and `onError` returns early for `'auto'`, so nothing on
// screen would explain it (clarification 1, 2026-08-26). `readAt` still gates
// candidacy, because a row with no read has nothing to retire. It is no longer
// the clock.

/**
 * One row or card, as the pass sees it.
 *
 * @property id        the item id, which is what the caller removes by.
 * @property readAt    the read stamp from `stateByIdRef`'s mirror. Null means
 *                     the row is unread, or that a failed mark's rollback put
 *                     it back, and either way there is no read to retire.
 * @property settledAt when this row's `'auto'` mark SETTLED ok, in `Date.now()`
 *                     milliseconds, from the reader's `autoReadSettledAtRef`.
 *                     Null means the mark is still in flight, or failed, or was
 *                     refused by the generation guard.
 * @property bottom    the row's bottom edge in the scroll container's CONTENT
 *                     coordinates, the same space `viewportTop` is measured in:
 *                     virtualizer `start + size` in the list, measured offsets
 *                     in the grid.
 */
export type RetirementCandidate = {
  id: string
  readAt: string | null
  settledAt: number | null
  bottom: number
}

/**
 * The pass's clock and viewport, as ONE object rather than three positional
 * numbers.
 *
 * `decideSelectionAdvance` and `decideExit` both take plain positional
 * arguments, and this would too if its scalars were distinguishable. Three
 * adjacent `number`s are not: a call site that swaps `now` and `dwellMs` type
 * checks, and the result is a predicate that retires everything or nothing.
 */
export type RetirementView = {
  /** The scroll container's visible top edge, in content coordinates. */
  viewportTop: number
  /** `Date.now()` at the start of this pass. One read, shared by every row. */
  now: number
  /** `READ_RETIRE_DWELL_MS` at the call site; a small synthetic value in tests. */
  dwellMs: number
}

/**
 * The one rule, applied per row. Both layouts share it; only what they do with
 * the answers differs.
 *
 * `readAt` gates candidacy: a row with no read has nothing to retire. Past that
 * gate, three conditions hold together and none of them retires anything alone
 * (AC 21):
 *  - its auto mark has SETTLED ok (`settledAt`),
 *  - the dwell has elapsed since that settle, AND
 *  - its bottom edge is fully above the visible top.
 *
 * Both boundaries are INCLUSIVE, and deliberately: a bottom edge exactly equal
 * to `viewportTop` is fully above (the row occupies no visible pixel), and
 * `now - settledAt === dwellMs` is the dwell elapsed rather than one tick short
 * of it. An exclusive comparison on either axis leaves a row that will retire
 * on the next pass anyway, so the strictness buys nothing and the boundary
 * would then be untestable from the outside.
 */
function isRetirable(c: RetirementCandidate, view: RetirementView): boolean {
  if (!c.readAt) return false
  if (c.settledAt === null) return false
  if (view.now - c.settledAt < view.dwellMs) return false
  return c.bottom <= view.viewportTop
}

/**
 * AC 20. The list layout retires every eligible row, in any arrangement.
 *
 * Nothing here depends on the rows being contiguous or on their order: the list
 * is virtualized with exact heights, so the caller compensates `scrollTop` by
 * the removed rows' total height whichever rows those are, and a survivor
 * cannot change column in a one-column layout. That is the whole difference
 * from `decideGridRetirement`.
 *
 * @param candidates the rows the pass is considering. The caller scans only
 *                   rows above the viewport, but passing more costs only the
 *                   scan: each row is judged on its own.
 * @returns the ids to remove, in the order they were given.
 */
export function decideListRetirement(
  candidates: readonly RetirementCandidate[],
  view: RetirementView,
): string[] {
  const retiring: string[] = []
  for (const c of candidates) {
    if (isRetirable(c, view)) retiring.push(c.id)
  }
  return retiring
}

/**
 * AC 28. The grid layout retires only the longest eligible CONTIGUOUS PREFIX,
 * truncated down to a multiple of the rendered column count.
 *
 * The prefix restriction is load-bearing, not decorative. A survivor at index
 * `j` keeps its column only when the number of removals BEFORE `j` is a
 * multiple of the column count, so removing a non-contiguous eligible set
 * shifts survivors' columns even when the TOTAL is a clean multiple. And
 * non-prefix eligible sets arise normally: the auto-read observer fires only on
 * "was intersecting, then exits", so a fling strands unread cards above the
 * viewport between read ones, and phase 2's leftward swipe can mark a read card
 * unread in place.
 *
 * An UNSETTLED card terminates the prefix exactly as an unread one does, which
 * is the door clarification 1 opened: skipping it would retire a
 * non-contiguous set and shift survivors' columns, which is the defect this
 * rule exists to prevent.
 *
 * @param candidates the rendered cards IN ORDER, starting at index 0. Unlike
 *                   the list, this is not a filtered subset: the first
 *                   ineligible card is where removal stops, so a caller that
 *                   dropped the ineligible ones would compute a prefix over a
 *                   list that has none.
 * @param columns    the column count read once per pass from the container's
 *                   computed `grid-template-columns`.
 * @returns the ids to remove, a whole number of grid rows from the top.
 */
export function decideGridRetirement(
  candidates: readonly RetirementCandidate[],
  columns: number,
  view: RetirementView,
): string[] {
  let eligible = 0
  while (eligible < candidates.length && isRetirable(candidates[eligible], view)) eligible++
  // Truncate DOWN to whole rows. A prefix shorter than one row retires nothing,
  // which falls out of the same arithmetic rather than needing a branch.
  const cols = Math.max(1, Math.floor(columns))
  return candidates.slice(0, eligible - (eligible % cols)).map((c) => c.id)
}

/**
 * #125. The earliest instant, strictly after `view.now`, at which some candidate
 * that is not retirable YET becomes retirable on the clock alone.
 *
 * WHY THIS EXISTS. `decideListRetirement` answers "what is due now", and the
 * pass that asks it fires at the reader's own scrolling cadence, so a burst of
 * rows whose dwells expire a few hundred milliseconds apart is answered by one
 * synchronous commit EACH. The stagger is not noise: it is the same scroll
 * cadence that marked those rows, replayed thirty seconds later. This function
 * lets the caller see the rest of the burst coming and answer it once.
 *
 * IT SHARES `isRetirable` RATHER THAN RESTATING IT, and that is load-bearing. A
 * second copy of the clauses that disagreed at a boundary would produce a pass
 * that defers forever against a row that never becomes due, and the failure has
 * no on-screen signal: rows simply stop retiring for the rest of the session.
 * Every clause except the clock is asked of `isRetirable` here, by evaluating it
 * at the candidate's own due instant.
 *
 * @param candidates the same rows `decideListRetirement` was given.
 * @param view       the same view. `view.now` is the exclusive lower bound.
 * @returns the smallest such instant, or `null` when no candidate is waiting on
 *          the clock alone. Null means "nothing more is coming", never "soon".
 */
export function nextRetirementDueAt(
  candidates: readonly RetirementCandidate[],
  view: RetirementView,
): number | null {
  let earliest: number | null = null
  for (const c of candidates) {
    if (c.settledAt === null) continue
    const dueAt = c.settledAt + view.dwellMs
    // Strictly after now. A candidate already due is `decideListRetirement`'s
    // business, not this one's, and returning it would defer a pass behind a row
    // it is already removing.
    if (dueAt <= view.now) continue
    // Every NON-clock clause, asked of the one predicate that owns them, at the
    // instant this row would become due. `bottom` and `readAt` do not move with
    // the clock, so this is exact rather than an approximation.
    if (!isRetirable(c, { ...view, now: dueAt })) continue
    if (earliest === null || dueAt < earliest) earliest = dueAt
  }
  return earliest
}

// ─── #128: THE TOUCH PAUSE ───────────────────────────────────────────────────
//
// WHAT WAS MEASURED, so nobody re-litigates it from the code alone. An on-device
// instrument (`retirementTrace.ts`, `?retirementTrace=1`) recorded every
// `removeWithCompensation` call on the phone that reproduces #128 and proved
// three things:
//
//   1. THE ARITHMETIC IS CORRECT. `list.scrollTop = target` reads back as exactly
//      `target` inside the same task, every time.
//   2. THE WRITE DOES NOT STICK. One animation frame later the position is back
//      at its PRE-removal value, give or take a pixel, and exactly one `scroll`
//      event arrives in between carrying that pre-write position.
//   3. A FINGER ON THE GLASS IS THE DISCRIMINATOR. Every pass measured with the
//      finger off the scroller corrected exactly, 6 of 6. Every failing pass had
//      a touch active. Two touch-active passes happened to succeed, so a touch is
//      NECESSARY but not sufficient.
//
// Time since the last scroll event and scroll velocity were both measured and
// both RULED OUT: the highest velocity recorded was on a success, and the
// failures happen on a list that is nearly stopped. Do not re-measure them.
//
// The mechanism is WebKit's async scrolling. While a touch gesture is live the
// scrolling thread owns the scroll position, and a main-thread `scrollTop` write
// is a suggestion the next compositor update is free to overwrite. There is no
// main-thread way to win that race, so the fix is not to enter it: no retirement
// pass runs while a finger is on the scroller, and one runs as soon as it lifts.
//
// ⚠ IT IS A SUPPRESSION, NEVER A DROP. The rows still retire; they retire on the
// next pass. That property is why the pause belongs to the RETIREMENT passes and
// to nothing else: the retirement pass is periodic and re-decides from scratch
// every time, so a skipped pass costs at most one tick. A user-initiated removal
// (`removeItems`, `removeOutboxSave`) has no next pass, and pausing one would
// strand a row in the list for the rest of the session with nothing on screen to
// explain it.
//
// This lives here, beside the rest of the retirement decision, for the reason
// this module's header gives: it is a rule with boundaries, it has an oracle, and
// a browser gate cannot drive an iOS compositor to reach any of them.

/**
 * How long a pause may last before it is treated as a LOST `touchend` rather
 * than a gesture.
 *
 * ⚠ THE BOUND EXISTS BECAUSE A STRANDED PAUSE IS THE WORST OUTCOME HERE. The
 * pause is released by a `touchend` or a `touchcancel` on the scroll container,
 * and every ordinary path delivers one. A path that does not — the container
 * unmounting under a live finger, a WebKit gesture handed to a native scroll
 * view — would leave `touches` above zero forever, and then rows simply stop
 * retiring for the rest of the session with nothing on screen to explain it.
 * That is the same silent failure `nextRetirementDueAt`'s header warns about,
 * reached through another door.
 *
 * Ten seconds is far longer than any scroll gesture (a flick is under a second)
 * and short enough that a lost `touchend` costs one pass rather than a session.
 * Being wrong in this direction costs one mis-compensated pass, which is exactly
 * the behaviour before this fix; being wrong in the other costs everything.
 */
export const TOUCH_PAUSE_MAX_MS = 10_000

/**
 * What the reader knows about the finger on its scroll container.
 *
 * @property touches   how many touch points are on the container RIGHT NOW.
 *                     Zero means the glass is clear.
 * @property startedAt `performance.now()` of the touch that began the CURRENT
 *                     gesture, for `TOUCH_PAUSE_MAX_MS` to measure against.
 *                     Null when no gesture is live.
 */
export type TouchGesture = {
  readonly touches: number
  readonly startedAt: number | null
}

/** No finger on the glass. The state every reader starts and ends in. */
export const NO_TOUCH_GESTURE: TouchGesture = { touches: 0, startedAt: null }

/**
 * Fold one touch event into the gesture state.
 *
 * ⚠ THE COUNT COMES FROM THE EVENT, NOT FROM A TALLY THIS FUNCTION KEEPS.
 * `TouchEvent.touches` is the touch points still on the surface AFTER the event,
 * which is authoritative on all three event types and cannot drift. A
 * `touchstart`/`touchend` tally can and does: a second finger arriving on a
 * pinch, or a `touchend` the page never sees because the gesture was handed to
 * something else, desynchronises it permanently, and the state it desynchronises
 * INTO is the paused one.
 *
 * It also makes `touchcancel` need no branch of its own. A cancelled gesture
 * reports its remaining touches like any other event, which is what stops a
 * cancel from stranding the pause on.
 *
 * @param gesture the state before this event.
 * @param event   `touchesRemaining` is the event's `touches.length`, and `at` is
 *                `performance.now()`.
 */
export function applyTouchEvent(
  gesture: TouchGesture,
  event: { touchesRemaining: number; at: number },
): TouchGesture {
  if (event.touchesRemaining <= 0) return NO_TOUCH_GESTURE
  return {
    touches: event.touchesRemaining,
    // The EARLIEST touch of the gesture, kept across a second finger landing.
    // Restarting the clock on every new touch point would let a hand resting on
    // the glass push the bound out indefinitely, which is the case the bound is
    // for.
    startedAt: gesture.startedAt ?? event.at,
  }
}

/**
 * Is the compositor holding this scroller, so that a `scrollTop` write would be
 * discarded?
 *
 * ⚠ THE PAUSE ENDS AT THE LIFT, AND MOMENTUM AFTER IT IS NOT COVERED. That is
 * measured rather than assumed, and it is written down here because it reads
 * like an obvious gap and has already been raised as one. On the POST-FIX device
 * run four passes ran 7, 8, 15 and 41 milliseconds after `touchend`, which is
 * squarely inside any momentum window, and every one of them reported `err=0.0`.
 * So the scrolling thread hands the position back at the LIFT rather than at the
 * end of the deceleration. Extending the pause past the lift would delay every
 * retirement to buy nothing, and changing it would need its own device proof.
 *
 * @param now `performance.now()`, the same clock `applyTouchEvent` was given.
 */
export function isTouchPauseActive(gesture: TouchGesture, now: number): boolean {
  if (gesture.touches <= 0) return false
  // A gesture with no start stamp cannot be aged, and refusing to pause is the
  // safe direction: it costs one mis-compensated pass, never a row that never
  // leaves.
  if (gesture.startedAt === null) return false
  return now - gesture.startedAt < TOUCH_PAUSE_MAX_MS
}

/**
 * Did the finger just leave the glass?
 *
 * The caller uses this to request EXACTLY ONE deferred pass per gesture. It is a
 * transition rather than a state so that the lift of a second finger from a
 * two-finger gesture, which leaves one still down, requests nothing.
 */
export function touchGestureEnded(before: TouchGesture, after: TouchGesture): boolean {
  return before.touches > 0 && after.touches === 0
}

// ─── THE SCROLL PAUSE ────────────────────────────────────────────────────────
//
// The desktop half of the same question. A trackpad or a wheel keeps the list
// moving with no finger on any glass, so the touch pause never sees it, and a
// pass that lands inside that movement writes `scrollTop` against a scroller the
// browser is still animating. No pass runs until the movement stops, and the
// first refused pass is owed one afterwards.
//
// ⚠ TOUCH MOMENTUM IS EXCLUDED ON PURPOSE. A flick keeps sending `scroll` events
// after the finger lifts, and `isTouchPauseActive` records the device measurement
// that a pass in that window lands exactly. Counting those events here would
// delay every retirement on a phone to buy nothing. So a touch takes ownership of
// the scroll events that follow it, and only a `wheel` takes it back.
//
// ⚠ IT IS A SUPPRESSION, NEVER A DROP, for the reason the touch pause gives.

/**
 * How long the list has to be still before it counts as stopped.
 *
 * A gliding trackpad reports every frame and a turning wheel every few, so a gap
 * this long is the end of a gesture. It is also the virtualizer's own default for
 * the same question (`isScrollingResetDelay`).
 */
export const SCROLL_PAUSE_IDLE_MS = 150

/**
 * How long one unbroken burst may hold the pass off.
 *
 * The bound the touch pause has, for the reason it has one: a reader who never
 * stops scrolling must still see rows retire.
 */
export const SCROLL_PAUSE_MAX_MS = 10_000

/** How far a browser may round a written `scrollTop` before it reports it back. */
const OWN_WRITE_TOLERANCE_PX = 1.5

/**
 * What the reader knows about the list moving.
 *
 * @property startedAt   `performance.now()` of the first event of the current
 *                       burst, or null when nothing has moved yet.
 * @property lastAt      the most recent event of that burst.
 * @property touchOwned  the last input was a finger, so `scroll` events are its
 *                       momentum and are not counted.
 * @property ownWriteTop the position the reader itself last wrote, until the
 *                       `scroll` event that write causes has been seen.
 */
export type ScrollActivity = {
  readonly startedAt: number | null
  readonly lastAt: number | null
  readonly touchOwned: boolean
  readonly ownWriteTop: number | null
}

/** A list nothing has moved. */
export const NO_SCROLL_ACTIVITY: ScrollActivity = {
  startedAt: null,
  lastAt: null,
  touchOwned: false,
  ownWriteTop: null,
}

/** `at` is `performance.now()`, the clock `scrollPauseRemainingMs` is asked with. */
export type ScrollActivityEvent =
  | { kind: 'wheel'; at: number }
  | { kind: 'scroll'; at: number; scrollTop: number }
  | { kind: 'touch' }
  | { kind: 'own-write'; scrollTop: number }

/** Fold one event into the scroll state. */
export function applyScrollActivity(activity: ScrollActivity, event: ScrollActivityEvent): ScrollActivity {
  if (event.kind === 'touch') return { ...NO_SCROLL_ACTIVITY, touchOwned: true }
  if (event.kind === 'own-write') return { ...activity, ownWriteTop: event.scrollTop }

  if (event.kind === 'scroll') {
    // The echo of the reader's own write. Consumed by the FIRST scroll event
    // whether or not it matches: a write that did not move the list fires no
    // event, and its position must not go on to excuse a real scroll.
    const { ownWriteTop } = activity
    if (ownWriteTop !== null) {
      const settled = { ...activity, ownWriteTop: null }
      if (Math.abs(event.scrollTop - ownWriteTop) < OWN_WRITE_TOLERANCE_PX) return settled
      return applyScrollActivity(settled, event)
    }
    if (activity.touchOwned) return activity
  }

  const continues = activity.lastAt !== null && event.at - activity.lastAt < SCROLL_PAUSE_IDLE_MS
  return {
    startedAt: continues ? activity.startedAt : event.at,
    lastAt: event.at,
    touchOwned: false,
    ownWriteTop: activity.ownWriteTop,
  }
}

/**
 * How much longer the list has to be left alone, in milliseconds. Zero means a
 * pass may run now.
 *
 * A duration rather than a yes or no, because the caller needs both answers: the
 * same number says that this pass is refused and when the one it is owed can run.
 */
export function scrollPauseRemainingMs(activity: ScrollActivity, now: number): number {
  if (activity.startedAt === null || activity.lastAt === null) return 0
  const untilIdle = activity.lastAt + SCROLL_PAUSE_IDLE_MS - now
  const untilBound = activity.startedAt + SCROLL_PAUSE_MAX_MS - now
  return Math.max(0, Math.min(untilIdle, untilBound))
}
