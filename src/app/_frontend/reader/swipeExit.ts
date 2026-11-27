// The decision half of AC 5's slide-out, kept free of React and the DOM so it
// has an oracle. The call site owns the elements and the timers; this owns the
// rule, which is the part that was wrong repeatedly while it lived in prose.
//
// The rule: a swipe-committed read row leaves the unread list only when the
// slide has FINISHED and the mutation has SETTLED OK. Both, never either alone.
//
// Two rejected designs are pinned here by tests rather than by comments:
//
//  - "remove when the slide ends" removes on a fixed ~180ms animation clock
//    with no coupling to the outcome. Any mark slower than the slide — which is
//    this epic's whole premise — would remove the row before the outcome is
//    known, so a failure could no longer restore it. Clause 2 forbids it.
//  - "remove whenever the mark succeeded" silently reverts a user who un-read
//    the row during the exit window. The row stays reachable by keyboard `m`
//    and by its own toggle for the whole window, by design, and a superseding
//    `unread` applies immediately. Clause 5 forbids it.

export type ExitOutcome = 'pending' | 'ok' | 'failed'

export type ExitState = {
  slideDone: boolean
  outcome: ExitOutcome
}

/**
 * The exit record: the pure decision state plus the two elements and the timer
 * the decision has to act on.
 *
 * Declared here rather than in `reader.tsx` because the extracted row SEEDS one
 * when a swipe commits, and a type declared in the route file cannot be imported
 * by a manifest module (AC 3). The decision rule and the record it is taken over
 * belong together in any case.
 */
export type ExitRecord = ExitState & {
  surface: HTMLElement | null
  reveal: HTMLElement | null
  timer: ReturnType<typeof setTimeout> | null
}

// What to DO. Never does it — the caller filters the list or returns the
// surface to rest, because those need the elements this module cannot see.
type ExitDecision = 'wait' | 'remove' | 'restore'

/**
 * @param state    the row's exit record: has the slide finished, and how did
 *                 the mutation settle.
 * @param stillRead whether the row reads as read RIGHT NOW, read from the live
 *                 mirror at decision time rather than captured when the gesture
 *                 committed. Capturing it earlier is what makes clause 5
 *                 theoretical instead of real.
 */
export function decideExit(state: ExitState, stillRead: boolean): ExitDecision {
  // A failure never removes, and it does not wait for the animation either:
  // the row has to come back whether or not the slide has finished.
  if (state.outcome === 'failed') return 'restore'

  if (!state.slideDone) return 'wait'
  if (state.outcome === 'pending') return 'wait'

  // The mark landed and the slide is done. The row still only leaves if it is
  // still read — the user may have un-read it while it sat in the window.
  return stillRead ? 'remove' : 'restore'
}
