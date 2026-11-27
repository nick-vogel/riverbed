// @vitest-environment jsdom
//
// The DEFAULT visibility port, exercised against a real `document`.
//
// ⚠ **This file exists because of a specific review finding.** The first attempt
// at closing the backgrounded-tab advisory injected a probe in every test and
// left the production implementation with ZERO coverage — and the production
// implementation turned out to be a no-op, because it consulted a sonner
// accessor that filters out dismissed toasts synchronously. The tests were all
// green and the shipped behaviour was unchanged. A seam that is only ever
// exercised through its stub proves nothing about the code that actually runs,
// so the real port is tested here.
//
// The rest of the suite runs under the `node` environment (vitest.config), which
// has no `document` at all; hence the per-file directive above rather than a
// global change.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Mod = typeof import('./kickWarning')
let noteKickWarningDismissedByTap: Mod['noteKickWarningDismissedByTap']
let scheduleKickWarning: Mod['scheduleKickWarning']
let TOAST_RERAISE_DELAY_MS: Mod['TOAST_RERAISE_DELAY_MS']

/** jsdom reports `document.hidden` from `visibilityState`, which is writable via defineProperty. */
const setHidden = (hidden: boolean): void => {
  Object.defineProperty(document, 'visibilityState', { value: hidden ? 'hidden' : 'visible', configurable: true })
  Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
}

describe('kickWarning visibility port (the real one)', () => {
  // A fresh module instance per test isolates the window, the pending timer and
  // the live visibility listener, which are all module state. The idiom is stated
  // in full at the top of `src/lib/conversionCache.test.ts`.
  beforeEach(async () => {
    vi.useFakeTimers()
    vi.resetModules()
    ;({ noteKickWarningDismissedByTap, scheduleKickWarning, TOAST_RERAISE_DELAY_MS } = await import('./kickWarning'))
    setHidden(false)
  })
  afterEach(() => {
    vi.useRealTimers()
    setHidden(false)
  })

  it('reads a VISIBLE document and behaves exactly as before — the common path', () => {
    noteKickWarningDismissedByTap(1_000)
    const raise = vi.fn()
    expect(scheduleKickWarning(raise, 1_000)).toBe(TOAST_RERAISE_DELAY_MS)
    vi.advanceTimersByTime(TOAST_RERAISE_DELAY_MS)
    expect(raise).toHaveBeenCalledTimes(1)
  })

  it('reads a HIDDEN document and holds the raise indefinitely', () => {
    setHidden(true)
    noteKickWarningDismissedByTap(1_000)
    const raise = vi.fn()
    expect(scheduleKickWarning(raise, 1_000)).toBe(0)
    vi.advanceTimersByTime(120_000)
    expect(raise).not.toHaveBeenCalled()
  })

  it('subscribes to the REAL visibilitychange event and fires on it', () => {
    setHidden(true)
    noteKickWarningDismissedByTap(1_000)
    const raise = vi.fn()
    scheduleKickWarning(raise, 1_000)
    vi.advanceTimersByTime(10_000)
    expect(raise).not.toHaveBeenCalled()

    setHidden(false)
    document.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(TOAST_RERAISE_DELAY_MS)
    expect(raise).toHaveBeenCalledTimes(1)
  })

  it('ignores a visibilitychange that leaves the document still hidden', () => {
    // The event fires on every transition, including ones into other hidden
    // states. Firing the raise on the event alone rather than on the resulting
    // state would put the warning up while frames are still suspended.
    setHidden(true)
    noteKickWarningDismissedByTap(1_000)
    const raise = vi.fn()
    scheduleKickWarning(raise, 1_000)

    document.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(10_000)
    expect(raise).not.toHaveBeenCalled()

    setHidden(false)
    document.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(TOAST_RERAISE_DELAY_MS)
    expect(raise).toHaveBeenCalledTimes(1)
  })

  it('a raise arriving just after the tab returns measures from the RETURN, not the old dismiss', () => {
    // The reason the return path records the moment at all. Without it a second
    // failure landing seconds after the tab came back would compute its wait
    // against a dismiss that happened while the tab was hidden, find the window
    // long expired, and raise immediately — into the frame that is only now
    // applying the first dismiss. A mutant that dropped the write survived until
    // this existed, because the FIRST raise's wait is the same either way.
    setHidden(true)
    noteKickWarningDismissedByTap(1_000)
    scheduleKickWarning(vi.fn(), 1_000)

    vi.setSystemTime(50_000)
    setHidden(false)
    document.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(TOAST_RERAISE_DELAY_MS)

    // A fresh failure 100ms after the tab returned still owes most of a floor.
    const next = vi.fn()
    expect(scheduleKickWarning(next, 50_100)).toBe(TOAST_RERAISE_DELAY_MS - 100)
  })

  it('starts a FULL floor from the return, and not one millisecond earlier', () => {
    // The boundary, which the raise-on-return test above does not pin: a raise
    // held by a hidden tab owes a whole window measured from the moment the tab
    // came back, so the tick before the floor expires must still be silent.
    setHidden(true)
    noteKickWarningDismissedByTap(1_000)
    const raise = vi.fn()
    scheduleKickWarning(raise, 1_000)
    vi.advanceTimersByTime(30_000)

    setHidden(false)
    document.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(TOAST_RERAISE_DELAY_MS - 1)
    expect(raise).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(raise).toHaveBeenCalledTimes(1)
  })

  it('drops the real listener once it has fired, so a later transition raises nothing', () => {
    // The listener is module state exactly like the timer. Leaving it subscribed
    // would re-raise the same warning on every later tab switch.
    setHidden(true)
    noteKickWarningDismissedByTap(1_000)
    const raise = vi.fn()
    scheduleKickWarning(raise, 1_000)

    setHidden(false)
    document.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(TOAST_RERAISE_DELAY_MS)
    expect(raise).toHaveBeenCalledTimes(1)

    setHidden(true)
    document.dispatchEvent(new Event('visibilitychange'))
    setHidden(false)
    document.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(60_000)
    expect(raise).toHaveBeenCalledTimes(1)
  })

  it('removes the real listener when a newer tap cancels the pending raise', () => {
    // Proven on the real document rather than a counter in a stub: after the
    // cancel, a visibility transition must reach nothing.
    setHidden(true)
    noteKickWarningDismissedByTap(1_000)
    const stale = vi.fn()
    scheduleKickWarning(stale, 1_000)

    noteKickWarningDismissedByTap(2_000)
    setHidden(false)
    document.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(60_000)
    expect(stale).not.toHaveBeenCalled()
  })
})
