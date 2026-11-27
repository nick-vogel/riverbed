/**
 * The kick's warning channel: one toast id, and the timing rules that make
 * re-raising on it safe (spec AC 34, amended 2026-08-02).
 *
 * Kept out of `reader.tsx` because the rules here are pure timing and belong
 * under unit test. Two call paths share this state — the toolbar's Refresh and
 * the sidebar's per-feed control — which is exactly why it is module-scope
 * rather than a local in either of them: a per-caller copy would let two
 * interleaved taps disagree about when the last dismiss happened.
 *
 * ---------------------------------------------------------------------------
 * WHY A DEFER, AND WHY 400 AND NOT 200
 * ---------------------------------------------------------------------------
 * Sonner does not remove a dismissed toast from the array the Toaster renders.
 * `ToastState.dismiss(id)` publishes `{id, dismiss: true}`, the Toaster stamps
 * `{...t, delete: true}`, and only later is the entry filtered out. Re-raising
 * the same id in the meantime takes `create`'s already-exists branch, which
 * merges `{...existing, ...incoming}` — and the incoming payload has no
 * `delete` key, so `delete: true` SURVIVES the merge and the re-raised toast
 * never renders. Silently: no error, no toast, and the user is told nothing
 * about a failure that did happen.
 *
 * The spec allows two shapes, and only one of them works. "Dismiss only when a
 * warning actually stands" was tried and rejected at review: when nothing
 * stands the dismiss is already a no-op, and when something DOES stand — the
 * case the AC's verify clause tests — the guard is true, the dismiss fires, and
 * the trap is armed exactly as before. So this module takes the other shape and
 * defers the raise past the window.
 *
 * The window is NOT `TIME_BEFORE_UNMOUNT`. Traced through sonner 2.0.7:
 *
 *   dismiss() → requestAnimationFrame → subscriber
 *             → requestAnimationFrame → setToasts(delete: true)
 *             → Toast effect → deleteToast() → setTimeout(200) → removeToast()
 *
 * Two animation frames sit in front of the 200ms, so real clearance is
 * `2 frames + 200ms`. A raise fired at exactly 200ms lands on a still-present
 * `delete: true` entry EVERY time, not intermittently. 400 is 200 plus slack
 * for two frames at any refresh rate and under main-thread load.
 *
 * `gate-kick-failure` proves the padding rather than trusting it: setting this
 * constant to 200 must red its 200ms case.
 */

/** One id for the whole warning channel, so a second failure replaces the first. */
export const KICK_TOAST_ID = 'kick-warning'

/**
 * The Reddit schedule notice's channel (AC 16a). **A PREFIX, not an id.**
 *
 * Separate from `KICK_TOAST_ID`, which is the point rather than an oversight.
 * Sharing one id would make the two channels replace each other, so a scope
 * carrying a genuine failure alongside an all-Reddit explanation would show
 * whichever fired last and silently drop the other.
 *
 * ⚠ IT IS A PREFIX BECAUSE A CONSTANT ID WAS A DEFECT HERE, found in review and
 * measured: a tap clears this channel and re-raises it about 100ms later, which
 * is inside the window described at the top of this file, so the re-raise took
 * `create`'s already-exists branch, inherited `delete: true`, and never
 * rendered. Eight of eight second taps on an all-Reddit scope showed nothing.
 * `raiseRedditScheduleNotice` appends a counter so every raise is a NEW toast
 * and the merge branch is never reached.
 *
 * The kick channel cannot do this: its single id IS its identity, since a second
 * failure must replace the first rather than stack. It pays for that with
 * `TOAST_RERAISE_DELAY_MS`. This channel has no such requirement.
 */
export const REDDIT_SCHEDULE_TOAST_ID = 'reddit-schedule-notice'

export const TOAST_RERAISE_DELAY_MS = 400

/**
 * How long a warning stands, absent user interaction.
 *
 * THE CONTRACT IS A BAND, NOT THIS NUMBER (spec AC 34, amended 2026-08-01):
 * visible at least 2 seconds so it can be read, gone within 10 seconds so it
 * cannot be mistaken for state. 4 seconds sits inside that band, and the gates
 * assert the band by wall clock rather than importing this value — so retuning
 * it stays free, and a retune that leaves the band fails.
 *
 * "Absent user interaction" is load-bearing rather than a hedge: sonner pauses
 * its timer while the toaster is expanded, while the pointer is interacting,
 * and while the document is hidden. A desktop hover or a backgrounded tab both
 * hold a toast open indefinitely, so the ceiling cannot be enforced on sonner's
 * clock — which is why the gate that measures it must not hover.
 *
 * A TAP OUTRANKS THE TIMER. Both controls clear at the tap's first synchronous
 * step, so this duration never has to race a user who is already acting.
 *
 * No production importer: exported so its unit test drives it directly (#112).
 */
export const KICK_WARNING_DURATION_MS = 4_000

/**
 * Does a warning stand right now?
 *
 * Tracked here rather than read back from sonner because the answer is needed
 * SYNCHRONOUSLY at the tap, and sonner's own removal is two frames plus a
 * timeout away.
 */
let standing = false
let lastDismissAt = Number.NEGATIVE_INFINITY
let pending: ReturnType<typeof setTimeout> | null = null
let unsubscribeVisible: (() => void) | null = null

const clearVisibleSubscription = (): void => {
  if (unsubscribeVisible === null) return
  unsubscribeVisible()
  unsubscribeVisible = null
}

/**
 * Cancel whatever a previous raise left armed.
 *
 * ⚠ BOTH halves, and the second is easy to miss: a raise waiting on the tab to
 * come back holds an event listener, not a timer. Clearing only the timer would
 * let a stale warning — describing the tap before last — appear the moment the
 * user returns to the tab, which is the newest-tap-wins rule broken in the one
 * situation the visibility wait exists for.
 */
const cancelPending = (): void => {
  clearVisibleSubscription()
  if (pending === null) return
  clearTimeout(pending)
  pending = null
}

/**
 * The backgrounded-tab hole, and why the obvious fix for it does not work.
 *
 * `TOAST_RERAISE_DELAY_MS` is a bet that sonner has applied its `delete: true`
 * flag within 400ms, and that bet is only good while ANIMATION FRAMES RUN. In a
 * hidden tab `requestAnimationFrame` is not late, it is SUSPENDED: wall clock
 * passes, the flag never lands, the raise merges onto an entry that is about to
 * be flagged, and the warning is swallowed exactly as it was before the defer
 * existed. (Asana 1217094148871912, the one substantive advisory carried out of
 * the phase 7/8 review.)
 *
 * ⚠ **THE REVIEW'S SUGGESTED REMEDY — "gate the raise on the id being absent
 * from the live toast list" — CANNOT BE IMPLEMENTED WITH THIS LIBRARY, and a
 * first attempt at it shipped as a silent no-op.** Read `sonner@2.0.7`:
 *
 *     dismiss = (id) => { this.dismissedToasts.add(id); requestAnimationFrame(...) }
 *     getActiveToasts = () => this.toasts.filter((t) => !this.dismissedToasts.has(t.id))
 *
 * `dismiss` adds to `dismissedToasts` SYNCHRONOUSLY, and `toast.getToasts()`
 * filters on exactly that set. So the id vanishes from the public accessor in
 * the same tick as the dismiss, with or without frames — meaning the probe
 * returns "not live" precisely in the case it was meant to catch. The state that
 * actually matters, `delete: true`, lives in the Toaster component's React
 * state and no accessor exposes it. The DOM does (`data-removed` on the `li`),
 * but only once the frame has run, which is the thing a hidden tab prevents.
 *
 * So the guard is on VISIBILITY, which is the real precondition rather than a
 * proxy for it: while the document is hidden, frames do not run, so the window
 * has not started. The raise waits for the tab to come back, and only then does
 * the 400ms floor begin — measured from that moment, because that is when the
 * dismiss's deferred callback actually executes.
 */
const visibility = {
  hidden: () => typeof document !== 'undefined' && document.hidden === true,
  onVisible: (cb: () => void): (() => void) => {
    if (typeof document === 'undefined') return () => {}
    const handler = (): void => {
      if (!document.hidden) cb()
    }
    document.addEventListener('visibilitychange', handler)
    return () => document.removeEventListener('visibilitychange', handler)
  },
}

// No production importer: exported so its unit test drives it directly (#112).
export const kickWarningStanding = (): boolean => standing

/**
 * The tap's clear. Every Refresh tap calls this as its FIRST synchronous step,
 * unconditionally — a standing failure describes the PREVIOUS tap, so leaving
 * it up while this one runs would sit a stale message over a fresh action.
 *
 * NEWEST TAP WINS. A raise still waiting out its defer is cancelled outright
 * rather than rescheduled: its text describes the tap before this one, and this
 * tap will report its own outcome.
 *
 * ⚠ IT STAMPS UNCONDITIONALLY, AND AN EARLIER VERSION DID NOT. THAT WAS A BUG,
 * found at the 2026-08-02 walkthrough and root-caused by instrumenting the
 * sequence rather than by reading the code.
 *
 * The earlier reasoning was: dismissing an id with no live entry sets no flag,
 * so making the next raise wait for a collision that cannot happen would delay
 * every ordinary failure for nothing. That is wrong, and the reason is a detail
 * of WHEN sonner applies the flag.
 *
 * `ToastState.dismiss` does not stamp anything itself. The Toaster's subscriber
 * defers the write inside a `requestAnimationFrame`:
 *
 *     requestAnimationFrame(() =>
 *       setToasts((toasts) => toasts.map((t) => (t.id === id ? { ...t, delete: true } : t))))
 *
 * That callback maps over whatever holds the id WHEN THE FRAME RUNS, not over
 * what held it when `dismiss` was called. So an unconditional dismiss followed
 * within one frame by a raise on the same id flags the BRAND-NEW toast — the
 * entry the dismiss was never meant to touch. It renders, is flagged a
 * millisecond later, and is removed at `TIME_BEFORE_UNMOUNT`.
 *
 * Measured signature: the warning lives ~206ms and vanishes. `gate-kick-failure`
 * case 4 caught it once the timing lined up, and reported ~4.2s on the runs
 * where the raise happened to land in a later frame — which is why it looked
 * green first and is the reason a lifetime assertion replaced a boolean sample.
 *
 * So the wait is now unconditional too: every tap-clear opens the window,
 * because every tap-clear issues a dismiss whose rAF is still in flight. The
 * cost is that an ordinary enqueue failure waits out the remainder of the
 * window; AC 19's budget is 5 seconds and the whole path measures ~1.5s, so it
 * is affordable, and a swallowed failure is not.
 *
 * @returns whether a warning was standing when the tap arrived (callers use this
 *          for reporting only; it no longer gates the stamp).
 */
export const noteKickWarningDismissedByTap = (now: number = Date.now()): boolean => {
  cancelPending()
  const wasStanding = standing
  standing = false
  lastDismissAt = now
  return wasStanding
}

/**
 * The toast's own lifecycle ended it — auto-expiry or a user dismissal.
 *
 * Stamps the same window as a tap-clear. An auto-close routes through
 * `removeToast`, which calls `ToastState.dismiss` for any entry not already
 * flagged, so the closing path can leave the same short-lived flag behind. The
 * conservative stamp costs at most one delayed raise in a rare overlap and
 * removes a whole class of timing question.
 */
export const noteKickWarningClosed = (now: number = Date.now()): void => {
  standing = false
  lastDismissAt = now
}

/**
 * Raise a warning on the shared id, waiting out the window if one is open.
 *
 * @returns the milliseconds waited, so a caller (and a test) can see whether
 *          the defer engaged rather than having to infer it from timing.
 */
export const scheduleKickWarning = (raise: () => void, now: number = Date.now()): number => {
  cancelPending()
  const fire = (): void => {
    pending = null
    standing = true
    raise()
  }
  const armFloor = (from: number): number => {
    const wait = Math.max(0, lastDismissAt + TOAST_RERAISE_DELAY_MS - from)
    if (wait === 0) fire()
    else pending = setTimeout(fire, wait)
    return wait
  }

  // While the document is HIDDEN the window has not started, because the frame
  // that applies sonner's `delete: true` never runs. Waiting out wall clock here
  // would fire the raise straight onto an entry that is still about to be
  // flagged. So the raise waits for the tab to come back, and the floor is then
  // measured from THAT moment — the point at which the dismiss's deferred
  // callback actually executes.
  if (visibility.hidden()) {
    unsubscribeVisible = visibility.onVisible(() => {
      clearVisibleSubscription()
      // The dismiss's deferred callback runs about NOW, so the window opens now
      // and the raise waits a FULL floor rather than the remainder of one
      // measured from a dismiss that may be minutes old.
      //
      // Recording the moment matters for the NEXT raise, not this one: a second
      // failure arriving right after the tab returns must measure its own wait
      // from here. Writing it was previously indistinguishable from not writing
      // it — the wait was computed as `lastDismissAt + DELAY - lastDismissAt`,
      // which is the constant either way — so a mutant that dropped it survived.
      lastDismissAt = Date.now()
      pending = setTimeout(fire, TOAST_RERAISE_DELAY_MS)
    })
    // Nothing has been waited yet, and the caller cannot be told how long it
    // will be — it depends on the user coming back.
    return 0
  }

  return armFloor(now)
}

/**
 * The duration to use for the NEXT raise on the shared id, alternating so that
 * two consecutive raises never carry the same value.
 *
 * WHAT THIS BUYS, AND WHY IT LOOKS LIKE A HACK BECAUSE IT IS ONE. The touch
 * auto-dismiss net (`components/ui/touchAutoDismiss`) keys a toast's identity on
 * `type|duration|title|description` and deliberately does NOT re-arm its timer
 * when that key is unchanged — re-arming on every render would hold a toast open
 * for as long as anything else on the page kept rendering.
 *
 * The single-id rule means a second failure UPDATES the standing toast in place.
 * When both failures carry the same text, every field in that key is identical,
 * so the net leaves the FIRST toast's timer running and the second warning is
 * dismissed on the first one's deadline — appearing for a fraction of its band.
 * Only coarse pointers run the net, so no desktop gate can see this; it lands on
 * the phone.
 *
 * `duration` is the only field free to vary: `type` and both failure texts are
 * pinned by AC 34, and `description` is user-visible. The two named alternatives
 * are forbidden by the spec — a distinct id breaks the single-id rule that mutant
 * (6) pins, and dismiss-and-re-raise is the 200ms trap this module already exists
 * to avoid.
 *
 * Module scope, not a local in either caller: the toolbar path and the per-feed
 * path share the id, so a per-caller copy would let two interleaved raises pick
 * the same value and silently skip the re-arm. It survives an SPA remount, whose
 * only consequence is that one post-remount raise may reuse the previous value —
 * stated rather than fixed, because a reset hook costs more than the defect.
 *
 * The offset is a few milliseconds so the band is unaffected: sonner re-arms its
 * own timer from `duration` (`useEffect(… , [duration])`), so this moves the
 * ceiling by 7ms and nothing else.
 */
const DURATION_JITTER_MS = 7
let lastDurationWasBase = false

export const nextKickWarningDuration = (): number => {
  lastDurationWasBase = !lastDurationWasBase
  return lastDurationWasBase ? KICK_WARNING_DURATION_MS : KICK_WARNING_DURATION_MS + DURATION_JITTER_MS
}
