import { describe, expect, it } from 'vitest'

import {
  applyScrollActivity,
  applyTouchEvent,
  decideGridRetirement,
  decideListRetirement,
  isTouchPauseActive,
  nextRetirementDueAt,
  NO_SCROLL_ACTIVITY,
  NO_TOUCH_GESTURE,
  type RetirementCandidate,
  type RetirementView,
  SCROLL_PAUSE_IDLE_MS,
  SCROLL_PAUSE_MAX_MS,
  type ScrollActivityEvent,
  scrollPauseRemainingMs,
  TOUCH_PAUSE_MAX_MS,
  touchGestureEnded,
} from './readerRetirement'

// The thirteen cases phase 6 step 2 names, in its order. Two of them exist only
// because four of the others assert an EMPTY result: a function returning `[]`
// unconditionally passes cases 2, 3, 6 and 7, so case 1 and case 8 are what
// stop those four reading as coverage. Case 13 is the grid twin of the same
// worry, and it guards the prefix rule against the door clarification 1 opened.
//
// The dwell is a PARAMETER, which is the whole reason this arithmetic was
// pulled out of `reader.tsx`: the browser gate spends a real 30 seconds per
// sample, and these cases spend none.

// Small synthetic values. Nothing here is milliseconds of anything real.
const DWELL = 100
const NOW = 1_000_000
const VIEWPORT_TOP = 500

const view = (over: Partial<RetirementView> = {}): RetirementView => ({
  viewportTop: VIEWPORT_TOP,
  now: NOW,
  dwellMs: DWELL,
  ...over,
})

// A row that satisfies EVERY clause, so each case can break exactly one and the
// answer names which clause it broke. Its bottom is well above the viewport top
// and its mark settled exactly one dwell ago.
const eligible = (id: string, over: Partial<RetirementCandidate> = {}): RetirementCandidate => ({
  id,
  readAt: '2026-08-26T12:00:00.000Z',
  settledAt: NOW - DWELL,
  bottom: VIEWPORT_TOP - 100,
  ...over,
})

describe('decideListRetirement', () => {
  it('1. retires a row above the viewport once the dwell has passed', () => {
    expect(decideListRetirement([eligible('a')], view())).toEqual(['a'])
  })

  // AC 21's second negative half, as arithmetic.
  it('2. does not retire a row above the viewport inside the dwell', () => {
    expect(decideListRetirement([eligible('a', { settledAt: NOW - (DWELL - 1) })], view())).toEqual([])
  })

  // AC 21's first negative half, as arithmetic. This is the row the reader is
  // still looking at, dimmed, however long ago it was read.
  it('3. does not retire a row still in the viewport, however old its read', () => {
    expect(decideListRetirement([eligible('a', { bottom: VIEWPORT_TOP + 1, settledAt: 0 })], view())).toEqual([])
  })

  it('4. treats the dwell boundary as inclusive', () => {
    expect(decideListRetirement([eligible('a', { settledAt: NOW - DWELL })], view())).toEqual(['a'])
    expect(decideListRetirement([eligible('a', { settledAt: NOW - DWELL + 1 })], view())).toEqual([])
  })

  // A bottom edge exactly on the visible top occupies no visible pixel, so it
  // counts as fully above. One pixel below it does not.
  it('5. treats a bottom edge exactly at the viewport top as fully above', () => {
    expect(decideListRetirement([eligible('a', { bottom: VIEWPORT_TOP })], view())).toEqual(['a'])
    expect(decideListRetirement([eligible('a', { bottom: VIEWPORT_TOP + 1 })], view())).toEqual([])
  })

  // ⚠ Clarification 1's arithmetic half, and the case a `readAt` clock gets
  // wrong. This is the row whose auto mark is still in flight, or failed, or
  // was refused by the generation guard: `readAt` says read, because `apply`
  // wrote it optimistically at call time, and nothing on the server agrees.
  it('6. never retires a row with no settle stamp, however old its readAt is', () => {
    expect(
      decideListRetirement([eligible('a', { settledAt: null, readAt: '2020-01-01T00:00:00.000Z' })], view()),
    ).toEqual([])
  })

  // The mirror case: a rolled-back mark cleared `readAt` while the stamp map
  // still carries the row. Neither piece of read state retires on its own.
  it('7. never retires a row whose readAt is null, even with a stamp present', () => {
    expect(decideListRetirement([eligible('a', { readAt: null })], view())).toEqual([])
  })

  // ⚠ ANTI-VACUITY. Cases 2, 3, 6 and 7 all assert an empty result, so a
  // function that always returned `[]` would pass four of them. Case 1 and this
  // one are what make that reading impossible.
  it('8. returns nothing for an empty candidate list', () => {
    expect(decideListRetirement([], view())).toEqual([])
  })
})

describe('decideGridRetirement', () => {
  // A stranded unread card, which is the arrangement a fling produces: the
  // auto-read observer fires only on "was intersecting, then exits", so cards
  // flung past unseen stay unread above the viewport between read ones.
  it('9. stops at the first ineligible card, however long the cards after it have been read', () => {
    const cards = [eligible('a'), eligible('b', { readAt: null }), eligible('c', { settledAt: 0 })]
    expect(decideGridRetirement(cards, 1, view())).toEqual(['a'])
  })

  it('10. truncates the prefix DOWN to a multiple of the column count', () => {
    const cards = [eligible('a'), eligible('b'), eligible('c'), eligible('d'), eligible('e')]
    expect(decideGridRetirement(cards, 3, view())).toEqual(['a', 'b', 'c'])
  })

  it('11. retires nothing when the prefix is shorter than one full row', () => {
    expect(decideGridRetirement([eligible('a'), eligible('b')], 3, view())).toEqual([])
  })

  it('12. degenerates to the plain prefix at one column', () => {
    const cards = [eligible('a'), eligible('b'), eligible('c', { readAt: null }), eligible('d')]
    expect(decideGridRetirement(cards, 1, view())).toEqual(['a', 'b'])
  })

  // ⚠ The door clarification 1 opened. Skipping the unsettled card leaves four
  // eligible cards, which truncates to three and retires a NON-CONTIGUOUS set:
  // 'd' moves up into 'c''s column and every survivor after it shifts sideways.
  // Terminating leaves two, which is short of one row, so nothing retires and
  // the grid holds still until 'c' settles.
  it('13. lets a card with no settle stamp TERMINATE the prefix rather than skipping it', () => {
    const cards = [
      eligible('a'),
      eligible('b'),
      eligible('c', { settledAt: null }),
      eligible('d'),
      eligible('e'),
    ]
    expect(decideGridRetirement(cards, 3, view())).toEqual([])
  })
})

// #125's look-ahead. The pass uses it to decide whether the rest of a burst is
// close enough behind the rows that are due to be worth waiting for, so the
// failure mode that matters is a function that returns an instant for a row
// which will NEVER become due: the pass would then defer against it forever and
// rows would silently stop retiring. Cases 3 to 5 are that worry, one clause
// each, and they are the reason the implementation shares `isRetirable` rather
// than restating the clauses.
describe('nextRetirementDueAt', () => {
  it('1. returns null when nothing is waiting on the clock', () => {
    expect(nextRetirementDueAt([eligible('a')], view())).toBeNull()
  })

  it('2. returns the earliest future due instant, not the first one it finds', () => {
    const rows = [
      eligible('late', { settledAt: NOW - DWELL + 80 }),
      eligible('soon', { settledAt: NOW - DWELL + 20 }),
    ]
    expect(nextRetirementDueAt(rows, view())).toBe(NOW + 20)
  })

  it('3. ignores a row that is unread, because no clock makes it retirable', () => {
    const rows = [eligible('a', { settledAt: NOW - DWELL + 20, readAt: null })]
    expect(nextRetirementDueAt(rows, view())).toBeNull()
  })

  it('4. ignores a row whose mark has not settled, which has no clock at all', () => {
    const rows = [eligible('a', { settledAt: null })]
    expect(nextRetirementDueAt(rows, view())).toBeNull()
  })

  it('5. ignores a row still occupying visible pixels, however soon its dwell ends', () => {
    const rows = [eligible('a', { settledAt: NOW - DWELL + 20, bottom: VIEWPORT_TOP + 1 })]
    expect(nextRetirementDueAt(rows, view())).toBeNull()
  })

  // The boundary `decideListRetirement` already owns. A row due EXACTLY now is
  // that function's to remove, and returning it here would defer a pass behind a
  // row it is in the act of removing.
  it('6. excludes a row due exactly now, which the decision already retires', () => {
    expect(nextRetirementDueAt([eligible('a')], view())).toBeNull()
    expect(decideListRetirement([eligible('a')], view())).toEqual(['a'])
  })

  it('7. returns the instant itself, so the caller can wait exactly that long', () => {
    const rows = [eligible('a', { settledAt: NOW - DWELL + 37 })]
    expect(nextRetirementDueAt(rows, view())).toBe(NOW + 37)
  })

  it('8. returns null for an empty candidate list', () => {
    expect(nextRetirementDueAt([], view())).toBeNull()
  })
})

// #128's touch pause. The rule is small and the device that proved it needs is
// one nobody can put in CI, so every boundary it has is asserted here: the
// suite's WebKit legs run the desktop scroller and its `mobile` leg is a
// phone-SHAPED Chromium viewport, so no gate in this repository can produce the
// compositor behaviour the pause exists for. What a gate CAN prove is that rows
// still retire, which `gate-retirement.mjs` already does.
describe('the touch pause (#128)', () => {
  // The clock these cases work in. `performance.now()` in the reader, but the
  // rule takes it as a parameter for exactly this reason.
  const T = 5_000
  const down = (at = T, touches = 1) => applyTouchEvent(NO_TOUCH_GESTURE, { touchesRemaining: touches, at })

  it('1. no finger on the glass is no pause', () => {
    expect(isTouchPauseActive(NO_TOUCH_GESTURE, T)).toBe(false)
  })

  it('2. a touch on the container pauses the pass', () => {
    expect(isTouchPauseActive(down(), T)).toBe(true)
  })

  // The count comes from the event, so an END is whatever leaves the glass
  // clear, whichever of the three event types delivered it.
  //
  // ⚠ `touchcancel` GETS NO CASE OF ITS OWN HERE, AND CANNOT USEFULLY HAVE ONE.
  // This rule takes a count and a clock and never an event type, so a cancel and
  // a lift are the SAME input to it: a second case would assert one rule twice
  // and would go green on a build that never listened for `touchcancel` at all.
  // What can really break is the LISTENER, so the cancel's coverage lives where
  // a real `touchcancel` can be dispatched at the scroll container, in block I
  // of `scripts/gate-retirement.mjs`.
  it('3. an end event releases the pause, whichever event type delivered it', () => {
    const after = applyTouchEvent(down(), { touchesRemaining: 0, at: T + 300 })
    expect(after).toEqual(NO_TOUCH_GESTURE)
    expect(isTouchPauseActive(after, T + 300)).toBe(false)
  })

  it('4. a second finger keeps the pause, and the first lift of two does not release it', () => {
    const two = applyTouchEvent(down(), { touchesRemaining: 2, at: T + 10 })
    const one = applyTouchEvent(two, { touchesRemaining: 1, at: T + 20 })
    expect(isTouchPauseActive(one, T + 20)).toBe(true)
    expect(touchGestureEnded(two, one)).toBe(false)
    const none = applyTouchEvent(one, { touchesRemaining: 0, at: T + 30 })
    expect(touchGestureEnded(one, none)).toBe(true)
  })

  // The gesture's clock is the EARLIEST touch, so a hand resting on the glass
  // cannot push the bound out one finger at a time.
  it('5. a second finger does not restart the bound', () => {
    const two = applyTouchEvent(down(), { touchesRemaining: 2, at: T + TOUCH_PAUSE_MAX_MS - 1 })
    expect(two.startedAt).toBe(T)
    expect(isTouchPauseActive(two, T + TOUCH_PAUSE_MAX_MS)).toBe(false)
  })

  // The stranded-pause bound. A lost `touchend` costs one mis-compensated pass,
  // which is the behaviour before this fix; without the bound it would cost
  // every retirement for the rest of the session.
  it('6. the pause expires rather than stranding when a touchend never arrives', () => {
    const g = down()
    expect(isTouchPauseActive(g, T + TOUCH_PAUSE_MAX_MS - 1)).toBe(true)
    expect(isTouchPauseActive(g, T + TOUCH_PAUSE_MAX_MS)).toBe(false)
    expect(isTouchPauseActive(g, T + TOUCH_PAUSE_MAX_MS + 60_000)).toBe(false)
  })

  // The reader attaches its listeners to a conditionally-mounted container, so a
  // `touchend` can be the first event this rule ever sees. Refusing to pause is
  // the safe direction.
  it('7. an end event with no gesture behind it pauses nothing and ends nothing', () => {
    const after = applyTouchEvent(NO_TOUCH_GESTURE, { touchesRemaining: 0, at: T })
    expect(after).toEqual(NO_TOUCH_GESTURE)
    expect(touchGestureEnded(NO_TOUCH_GESTURE, after)).toBe(false)
  })

  // One deferred pass per gesture, and the transition is what bounds it. A
  // gesture that never started cannot end, so a stray event cannot buy a pass.
  it('8. the end transition fires once per gesture', () => {
    const g = down()
    const lifted = applyTouchEvent(g, { touchesRemaining: 0, at: T + 100 })
    expect(touchGestureEnded(g, lifted)).toBe(true)
    // The same event again, against the state it already produced.
    expect(touchGestureEnded(lifted, applyTouchEvent(lifted, { touchesRemaining: 0, at: T + 101 }))).toBe(false)
  })

  // A gesture with no start stamp cannot be aged. Unreachable through
  // `applyTouchEvent`, which always stamps, and asserted anyway because the
  // failure mode of the other answer is a pause that never expires.
  it('9. a gesture with no start stamp does not pause', () => {
    expect(isTouchPauseActive({ touches: 1, startedAt: null }, T)).toBe(false)
  })
})

describe('the scroll pause', () => {
  const T = 1_000
  const after = (...events: ScrollActivityEvent[]) => events.reduce(applyScrollActivity, NO_SCROLL_ACTIVITY)
  const wheel = (at: number): ScrollActivityEvent => ({ kind: 'wheel', at })
  const scroll = (at: number, scrollTop = 500): ScrollActivityEvent => ({ kind: 'scroll', at, scrollTop })
  const ownWrite = (scrollTop: number): ScrollActivityEvent => ({ kind: 'own-write', scrollTop })

  it('1. a list nothing has moved is never paused', () => {
    expect(scrollPauseRemainingMs(NO_SCROLL_ACTIVITY, T)).toBe(0)
  })

  // Both sources, because a wheel at rest and a scrollbar drag each send only one
  // of the two.
  it.each([
    ['wheel', wheel(T)],
    ['scroll', scroll(T)],
  ])('2. a %s event pauses until the list has been still for the idle window', (_, event) => {
    expect(scrollPauseRemainingMs(after(event), T)).toBe(SCROLL_PAUSE_IDLE_MS)
    expect(scrollPauseRemainingMs(after(event), T + SCROLL_PAUSE_IDLE_MS - 1)).toBe(1)
    expect(scrollPauseRemainingMs(after(event), T + SCROLL_PAUSE_IDLE_MS)).toBe(0)
  })

  it('3. each event in a burst restarts the idle window', () => {
    expect(scrollPauseRemainingMs(after(wheel(T), scroll(T + 100)), T + 200)).toBe(SCROLL_PAUSE_IDLE_MS - 100)
  })

  it('4. a burst that never stops releases the pass at the bound', () => {
    let activity = NO_SCROLL_ACTIVITY
    for (let at = T; at <= T + SCROLL_PAUSE_MAX_MS; at += 100) activity = applyScrollActivity(activity, wheel(at))
    expect(scrollPauseRemainingMs(activity, T + SCROLL_PAUSE_MAX_MS - 1)).toBe(1)
    expect(scrollPauseRemainingMs(activity, T + SCROLL_PAUSE_MAX_MS)).toBe(0)
  })

  it('5. a stop starts a new burst with a bound of its own', () => {
    const second = T + SCROLL_PAUSE_MAX_MS
    expect(scrollPauseRemainingMs(after(wheel(T), wheel(second)), second)).toBe(SCROLL_PAUSE_IDLE_MS)
  })

  // The pass writes `scrollTop`, and the browser may round it before reporting it.
  it.each([1274, 1274.6, 1273])("6. the reader's own write of 1274 reported back as %d pauses nothing", (reported) => {
    expect(scrollPauseRemainingMs(after(ownWrite(1274), scroll(T, reported)), T)).toBe(0)
  })

  it('7. a scroll that lands elsewhere is somebody scrolling, whatever was written before it', () => {
    expect(scrollPauseRemainingMs(after(ownWrite(1274), scroll(T, 900)), T)).toBe(SCROLL_PAUSE_IDLE_MS)
  })

  it('8. one write excuses one event', () => {
    const activity = after(ownWrite(1274), scroll(T, 1274), scroll(T + 10, 1274))
    expect(scrollPauseRemainingMs(activity, T + 10)).toBe(SCROLL_PAUSE_IDLE_MS)
  })

  // The write's echo must not end a pause somebody else's scrolling holds.
  it('9. an own write during a burst leaves the burst running', () => {
    const activity = after(wheel(T), ownWrite(1274), scroll(T + 10, 1274))
    expect(scrollPauseRemainingMs(activity, T + 10)).toBe(SCROLL_PAUSE_IDLE_MS - 10)
  })

  // #128 measured on the device that a pass during touch momentum lands exactly,
  // so the lift's deferred pass must not be held behind it.
  it('10. momentum after a touch pauses nothing', () => {
    expect(scrollPauseRemainingMs(after(wheel(T), { kind: 'touch' }, scroll(T + 10), scroll(T + 20)), T + 20)).toBe(0)
  })

  it('11. a wheel takes the list back from a touch', () => {
    const activity = after({ kind: 'touch' }, wheel(T), scroll(T + 10))
    expect(scrollPauseRemainingMs(activity, T + 10)).toBe(SCROLL_PAUSE_IDLE_MS)
  })
})
