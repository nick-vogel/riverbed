import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { toastStateKey } from '../../components/ui/touchAutoDismiss'

type Mod = typeof import('./kickWarning')
let KICK_WARNING_DURATION_MS: Mod['KICK_WARNING_DURATION_MS']
let nextKickWarningDuration: Mod['nextKickWarningDuration']
let kickWarningStanding: Mod['kickWarningStanding']
let noteKickWarningClosed: Mod['noteKickWarningClosed']
let noteKickWarningDismissedByTap: Mod['noteKickWarningDismissedByTap']
let scheduleKickWarning: Mod['scheduleKickWarning']
let TOAST_RERAISE_DELAY_MS: Mod['TOAST_RERAISE_DELAY_MS']

describe('kickWarning', () => {
  // The warning's window, its standing flag and its duration alternation are all
  // module state that outlives any component. The fresh-module-instance idiom
  // below is stated in full at the top of `src/lib/conversionCache.test.ts`.
  beforeEach(async () => {
    vi.useFakeTimers()
    vi.resetModules()
    ;({
      KICK_WARNING_DURATION_MS,
      nextKickWarningDuration,
      kickWarningStanding,
      noteKickWarningClosed,
      noteKickWarningDismissedByTap,
      scheduleKickWarning,
      TOAST_RERAISE_DELAY_MS,
    } = await import('./kickWarning'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('pins the delay above sonner TIME_BEFORE_UNMOUNT rather than equal to it', () => {
    // The value that was wrong once. Removal is two animation frames PLUS the
    // 200ms unmount, so 200 lands on a still-present `delete: true` entry every
    // time. Pinned as a literal so a "tidy up to match TIME_BEFORE_UNMOUNT"
    // edit fails here rather than in a browser gate.
    expect(TOAST_RERAISE_DELAY_MS).toBe(400)
    expect(TOAST_RERAISE_DELAY_MS).toBeGreaterThan(200)
  })

  it('raises immediately when nothing has been dismissed', () => {
    const raise = vi.fn()
    expect(scheduleKickWarning(raise, 1_000)).toBe(0)
    expect(raise).toHaveBeenCalledTimes(1)
    expect(kickWarningStanding()).toBe(true)
  })

  it('DELAYS a raise even when the tap dismissed nothing — the walkthrough bug', () => {
    // THIS TEST ASSERTED THE OPPOSITE AND WAS WRONG. The old rule was "stamp
    // only when a warning stood, because a dismiss with no live entry sets no
    // flag". Sonner does not work that way: its Toaster defers the
    // `delete: true` write into a `requestAnimationFrame` that maps over
    // whatever holds the id WHEN THE FRAME RUNS. An unconditional dismiss
    // followed within one frame by a raise on the same id therefore flags the
    // brand-new toast, which renders and is removed ~200ms later.
    //
    // Nick saw the symptom at the walkthrough; the browser gate measured the
    // warning living ~206ms instead of its 4s band. Every tap-clear issues a
    // dismiss, so every tap-clear has to open the window.
    expect(noteKickWarningDismissedByTap(1_000)).toBe(false)
    const raise = vi.fn()
    expect(scheduleKickWarning(raise, 1_000)).toBe(400)
    expect(raise).not.toHaveBeenCalled()
    vi.advanceTimersByTime(400)
    expect(raise).toHaveBeenCalledTimes(1)
  })

  it('still reports whether a warning actually stood, for callers that care', () => {
    expect(noteKickWarningDismissedByTap(1_000)).toBe(false)
    scheduleKickWarning(vi.fn(), 2_000)
    vi.advanceTimersByTime(400)
    expect(noteKickWarningDismissedByTap(3_000)).toBe(true)
  })

  it('defers a raise that follows a tap which DID dismiss a standing warning', () => {
    const first = vi.fn()
    scheduleKickWarning(first, 1_000)
    expect(kickWarningStanding()).toBe(true)

    expect(noteKickWarningDismissedByTap(2_000)).toBe(true)
    const second = vi.fn()
    // This is the AC's verify case: a warning stood, the tap's enqueue failed.
    expect(scheduleKickWarning(second, 2_000)).toBe(400)
    expect(second).not.toHaveBeenCalled()

    vi.advanceTimersByTime(399)
    expect(second).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(second).toHaveBeenCalledTimes(1)
    expect(kickWarningStanding()).toBe(true)
  })

  it('waits only the REMAINING window when the enqueue itself took time', () => {
    scheduleKickWarning(vi.fn(), 1_000)
    noteKickWarningDismissedByTap(2_000)
    const raise = vi.fn()
    // 150ms of enqueue round trip already elapsed.
    expect(scheduleKickWarning(raise, 2_150)).toBe(250)
  })

  it('does not defer at all once the window has fully passed', () => {
    scheduleKickWarning(vi.fn(), 1_000)
    noteKickWarningDismissedByTap(2_000)
    const raise = vi.fn()
    expect(scheduleKickWarning(raise, 2_400)).toBe(0)
    expect(raise).toHaveBeenCalledTimes(1)
  })

  it('cancels a pending raise when a newer tap arrives — newest wins', () => {
    scheduleKickWarning(vi.fn(), 1_000)
    noteKickWarningDismissedByTap(2_000)
    const stale = vi.fn()
    scheduleKickWarning(stale, 2_000)

    // A second tap lands mid-defer. The pending raise describes the tap before
    // it and must never appear.
    noteKickWarningDismissedByTap(2_100)
    vi.advanceTimersByTime(5_000)
    expect(stale).not.toHaveBeenCalled()
  })

  it('a re-tap mid-defer RE-STAMPS the window, because it dismisses again', () => {
    scheduleKickWarning(vi.fn(), 1_000)
    noteKickWarningDismissedByTap(2_000)
    scheduleKickWarning(vi.fn(), 2_000)
    // Mid-defer nothing is standing, but this tap still issues a dismiss whose
    // rAF is in flight, so the window restarts from HERE rather than from the
    // original dismiss at 2_000.
    expect(noteKickWarningDismissedByTap(2_100)).toBe(false)
    const raise = vi.fn()
    expect(scheduleKickWarning(raise, 2_300)).toBe(200)
  })

  it('only the newest of several pending raises ever fires', () => {
    scheduleKickWarning(vi.fn(), 1_000)
    noteKickWarningDismissedByTap(2_000)
    const a = vi.fn()
    const b = vi.fn()
    scheduleKickWarning(a, 2_000)
    scheduleKickWarning(b, 2_050)
    vi.advanceTimersByTime(5_000)
    expect(a).not.toHaveBeenCalled()
    expect(b).toHaveBeenCalledTimes(1)
  })

  it('alternates the duration so two consecutive raises differ', () => {
    const a = nextKickWarningDuration()
    const b = nextKickWarningDuration()
    const c = nextKickWarningDuration()
    expect(a).not.toBe(b)
    expect(b).not.toBe(c)
    expect(a).toBe(c)
  })

  it('keeps both alternatives inside the AC 34 band', () => {
    // The jitter must not be able to push the ceiling out of the contract. The
    // band is 2s-10s; both values have to sit inside it with room to spare.
    const values = [nextKickWarningDuration(), nextKickWarningDuration()]
    for (const v of values) {
      expect(v).toBeGreaterThanOrEqual(2_000)
      expect(v).toBeLessThanOrEqual(10_000)
      expect(Math.abs(v - KICK_WARNING_DURATION_MS)).toBeLessThanOrEqual(50)
    }
  })

  it('CHANGES THE TOUCH NET KEY for two failures carrying identical text', () => {
    // The assertion that matters, and it uses the REAL `toastStateKey` rather
    // than restating its formula: the whole defect is that an in-place update
    // with an unchanged key leaves the first toast's timer running, so the
    // second warning dies on the first one's deadline. Only coarse pointers run
    // that net, so no desktop browser gate can see this.
    const same = { id: 'kick-warning', type: 'warning', title: 'Could not reach some feeds', description: undefined }
    const first = toastStateKey({ ...same, duration: nextKickWarningDuration() })
    const second = toastStateKey({ ...same, duration: nextKickWarningDuration() })
    expect(first).not.toBe(second)
  })

  it('would NOT change the key if the duration were constant — the defect stated', () => {
    const same = { id: 'kick-warning', type: 'warning', title: 'Could not reach some feeds', description: undefined }
    const a = toastStateKey({ ...same, duration: KICK_WARNING_DURATION_MS })
    const b = toastStateKey({ ...same, duration: KICK_WARNING_DURATION_MS })
    expect(a).toBe(b)
  })

  it('treats an auto-close as opening the same window', () => {
    scheduleKickWarning(vi.fn(), 1_000)
    noteKickWarningClosed(4_000)
    expect(kickWarningStanding()).toBe(false)
    const raise = vi.fn()
    expect(scheduleKickWarning(raise, 4_000)).toBe(400)
  })

  it('reports nothing standing after a close, but the tap still opens the window', () => {
    scheduleKickWarning(vi.fn(), 1_000)
    noteKickWarningClosed(4_000)
    // Nothing stands, so the tap reports false...
    expect(noteKickWarningDismissedByTap(9_000)).toBe(false)
    // ...and it STILL opens the window, because it still issued a dismiss whose
    // rAF can flag a toast raised in the same frame. The close at 4_000 is long
    // gone; the tap at 9_000 is what the wait is measured from.
    const raise = vi.fn()
    expect(scheduleKickWarning(raise, 9_000)).toBe(400)
  })

  it('a raise with NO tap in front of it is still immediate', () => {
    // The window belongs to a dismiss, not to the passage of time. Nothing has
    // been dismissed here, so nothing is waited for — this is what stops the
    // unconditional stamp from taxing every failure in the app.
    noteKickWarningClosed(1_000)
    const raise = vi.fn()
    expect(scheduleKickWarning(raise, 5_000)).toBe(0)
    expect(raise).toHaveBeenCalledTimes(1)
  })
})
