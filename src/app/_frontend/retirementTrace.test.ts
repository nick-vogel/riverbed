import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  TRACE_LIMIT,
  TRACE_SESSION_KEY,
  clearRetirementTrace,
  disableRetirementTrace,
  formatRetirementTrace,
  isRetirementTraceEnabled,
  readRetirementTrace,
  recordRetirementTrace,
  resetRetirementTraceForTests,
  traceError,
  type RetirementTraceEntry,
} from './retirementTrace'

// The instrument for #128. Two things here are worth asserting and one is not.
//
// WORTH ASSERTING: that it stays OFF unless asked for, because this ships to
// production and an instrument that records by default is a different change
// from the one being reviewed; and that a missing reading renders as missing
// rather than as a zero, because a zero in the error column reads as "the
// correction was exact" and that is the one wrong conclusion this instrument
// exists to prevent.
//
// NOT WORTH ASSERTING: the exact text of a debug line. It is read by a person,
// it will be edited while the defect is chased, and a test pinning its shape
// would be a test of the formatter's punctuation.

const entry = (over: Partial<RetirementTraceEntry> = {}): RetirementTraceEntry => ({
  at: 1000,
  source: 'list-retirement',
  scrollBefore: 660,
  removed: ['a'],
  removedHeights: [48],
  moved: 48,
  target: 612,
  appliedSync: 612,
  appliedNextFrame: 612,
  touchActive: false,
  sinceTouchEnd: null,
  scrollsAfterWrite: 1,
  scrollTopAtLastEvent: 612,
  sinceLastScroll: 900,
  scrollVelocity: 0,
  sinceTouchStart: null,
  ...over,
})

describe('retirementTrace', () => {
  beforeEach(() => resetRetirementTraceForTests(true))

  it('records nothing at all while the instrument is off', () => {
    resetRetirementTraceForTests(false)
    recordRetirementTrace(entry())
    expect(readRetirementTrace()).toEqual([])
  })

  it('records once the instrument is on', () => {
    recordRetirementTrace(entry())
    expect(readRetirementTrace()).toHaveLength(1)
  })

  it('keeps the NEWEST entries when it overflows, not the oldest', () => {
    for (let i = 0; i < TRACE_LIMIT + 5; i += 1) recordRetirementTrace(entry({ at: i }))
    const got = readRetirementTrace()
    expect(got).toHaveLength(TRACE_LIMIT)
    // The event that just happened on screen is the one being looked at.
    expect(got[got.length - 1].at).toBe(TRACE_LIMIT + 4)
    expect(got[0].at).toBe(5)
  })

  it('clears', () => {
    recordRetirementTrace(entry())
    clearRetirementTrace()
    expect(readRetirementTrace()).toEqual([])
  })

  describe('traceError', () => {
    it('is zero when the correction landed exactly', () => {
      expect(traceError(entry({ target: 612, appliedNextFrame: 612 }))).toBe(0)
    })

    // The direction the screen recording measured: the content moved further up
    // than the correction asked for, so the frame reading is BELOW the target.
    it('is positive when the content moved further up than the correction asked', () => {
      expect(traceError(entry({ target: 612, appliedNextFrame: 600 }))).toBe(12)
    })

    it('is null, never zero, when the pass bailed', () => {
      expect(traceError(entry({ moved: null, target: null, appliedNextFrame: null }))).toBeNull()
    })

    it('is null, never zero, when the next-frame reading is missing', () => {
      expect(traceError(entry({ appliedNextFrame: null }))).toBeNull()
    })
  })

  describe('formatRetirementTrace', () => {
    it('says so plainly when there is nothing to show', () => {
      expect(formatRetirementTrace([])).toMatch(/no retirement events/i)
    })

    it('renders one line per entry', () => {
      expect(formatRetirementTrace([entry(), entry()]).split('\n')).toHaveLength(2)
    })

    // A dash, not a 0. A zero in the error column is the one reading that would
    // send the next person to the wrong conclusion.
    it('renders a missing reading as a dash rather than as a zero', () => {
      const line = formatRetirementTrace([entry({ appliedNextFrame: null })])
      expect(line).toContain('err=-')
      expect(line).not.toContain('err=0')
    })

    it('carries every removed row height, so a sum can be checked by hand', () => {
      const line = formatRetirementTrace([entry({ removed: ['a', 'b'], removedHeights: [48, 72] })])
      expect(line).toContain('rows=2[48+72]')
    })

    // Round two of #128 turns on ONE field. A touch state that renders as
    // "no touch" when the witness was never installed would answer the round's
    // only question with a guess, so absence has to be visibly absent.
    it('renders an uninstalled touch witness as missing, never as "no touch"', () => {
      const line = formatRetirementTrace([entry({ touchActive: null, sinceTouchEnd: null })])
      expect(line).toContain('touch=-')
    })

    it('says a touch was down when one was', () => {
      expect(formatRetirementTrace([entry({ touchActive: true })])).toContain('touch=down')
    })
  })

  // The instrument was invisible on the one device that reproduces #128, and the
  // query string is why: an unauthenticated `/reader?retirementTrace=1` returns
  // from sign-in as a bare `/reader`, and the route's `validateSearch` rewrites
  // the address bar to the keys it names. Both drop the parameter before the
  // panel reads it. The flag therefore latches for the tab.
  //
  // This file runs in the NODE environment, so `location` and `sessionStorage`
  // are stubbed here rather than moving the whole file to jsdom for four tests.
  describe('the session latch', () => {
    const store = new Map<string, string>()
    const stub = (search: string) => {
      Object.defineProperty(globalThis, 'location', {
        configurable: true,
        value: { search },
      })
      Object.defineProperty(globalThis, 'sessionStorage', {
        configurable: true,
        value: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => void store.set(k, v),
          removeItem: (k: string) => void store.delete(k),
        },
      })
    }

    beforeEach(() => {
      store.clear()
      stub('')
      resetRetirementTraceForTests(null)
    })

    afterEach(() => {
      // @ts-expect-error deleting the stubs the node environment never had
      delete globalThis.location
      // @ts-expect-error same
      delete globalThis.sessionStorage
    })

    it('stays off when nothing asks for it', () => {
      expect(isRetirementTraceEnabled()).toBe(false)
      expect(store.get(TRACE_SESSION_KEY)).toBeUndefined()
    })

    it('latches for the tab when the query string asks for it', () => {
      stub('?retirementTrace=1')
      expect(isRetirementTraceEnabled()).toBe(true)
      expect(store.get(TRACE_SESSION_KEY)).toBe('1')
    })

    it('stays on after the query string is gone, which is the whole point', () => {
      // A fresh page load with no parameter: a sign-in round trip, or the router
      // rewriting the address bar. The module cache is empty and the latch is
      // the only thing left that remembers the reader asked.
      //
      // The latch is seeded AFTER the reset rather than by an earlier call,
      // because `resetRetirementTraceForTests` clears storage on purpose.
      resetRetirementTraceForTests(null)
      store.set(TRACE_SESSION_KEY, '1')
      stub('')
      expect(isRetirementTraceEnabled()).toBe(true)
    })

    it('goes off again, and clears the latch, when it is turned off', () => {
      stub('?retirementTrace=1')
      isRetirementTraceEnabled()
      disableRetirementTrace()
      expect(isRetirementTraceEnabled()).toBe(false)
      expect(store.get(TRACE_SESSION_KEY)).toBeUndefined()
    })

    it('falls back to the query string when storage throws', () => {
      Object.defineProperty(globalThis, 'location', {
        configurable: true,
        value: { search: '?retirementTrace=1' },
      })
      Object.defineProperty(globalThis, 'sessionStorage', {
        configurable: true,
        get() {
          throw new Error('storage is partitioned')
        },
      })
      expect(isRetirementTraceEnabled()).toBe(true)
    })
  })
})
