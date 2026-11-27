import { describe, expect, it } from 'vitest'
import {
  RATE_LIMIT_RETRY_OFFSET_MINUTES,
  REDDIT_INTERVAL_MINUTES,
  SLOT_COUNT,
  mostRecentSlotOccurrence,
  nextSlotOccurrence,
  redditNextDueAt,
  slotOf,
} from './redditSchedule'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const at = (iso: string) => new Date(iso)
const plus = (d: Date, ms: number) => new Date(d.getTime() + ms)

describe('slotOf', () => {
  it('is stable across runs', () => {
    expect(slotOf('feed-abc')).toBe(slotOf('feed-abc'))
  })

  it('lands inside the grid', () => {
    for (const id of ['a', 'b', 'feed-1', '6a6a7f428662719004bbfad7']) {
      const s = slotOf(id)
      expect(s).toBeGreaterThanOrEqual(0)
      expect(s).toBeLessThan(SLOT_COUNT)
    }
  })

  // Anti-concentration. A hash that returned a constant would satisfy every
  // other test in this file, so this is the one that would catch it.
  it('distributes across the grid rather than concentrating', () => {
    const ids = Array.from({ length: 200 }, (_, i) => `feed-${i}`)
    const slots = new Set(ids.map(slotOf))
    // 200 ids into 72 slots: a fair hash fills nearly all of them. Anything
    // below half the grid means the hash is concentrating.
    expect(slots.size).toBeGreaterThan(SLOT_COUNT / 2)
  })
})

describe('slot occurrences', () => {
  const id = 'feed-abc'

  it('recurs at exactly 1440 minutes, with no drift', () => {
    const first = nextSlotOccurrence(id, at('2026-08-06T00:00:00.000Z'))
    const second = nextSlotOccurrence(id, first)
    const third = nextSlotOccurrence(id, second)
    expect(second.getTime() - first.getTime()).toBe(REDDIT_INTERVAL_MINUTES * 60 * 1000)
    expect(third.getTime() - second.getTime()).toBe(REDDIT_INTERVAL_MINUTES * 60 * 1000)
  })

  it('puts the most recent occurrence at or before now, and the next strictly after', () => {
    const now = at('2026-08-06T13:07:11.000Z')
    expect(mostRecentSlotOccurrence(id, now).getTime()).toBeLessThanOrEqual(now.getTime())
    expect(nextSlotOccurrence(id, now).getTime()).toBeGreaterThan(now.getTime())
  })

  it('treats the slot instant itself as the most recent occurrence', () => {
    const slotTime = nextSlotOccurrence(id, at('2026-08-06T00:00:00.000Z'))
    expect(mostRecentSlotOccurrence(id, slotTime).getTime()).toBe(slotTime.getTime())
    expect(nextSlotOccurrence(id, slotTime).getTime()).toBe(slotTime.getTime() + DAY)
  })

  it('gives different feeds different slots', () => {
    const now = at('2026-08-06T00:00:00.000Z')
    const stamps = ['feed-1', 'feed-2', 'feed-3'].map((f) => nextSlotOccurrence(f, now).getTime())
    expect(new Set(stamps).size).toBeGreaterThan(1)
  })
})

describe('redditNextDueAt — no live rate limit', () => {
  it('stamps the plain next slot', () => {
    const now = at('2026-08-06T09:00:00.000Z')
    expect(redditNextDueAt('feed-abc', now, false).getTime()).toBe(
      nextSlotOccurrence('feed-abc', now).getTime(),
    )
  })
})

describe('redditNextDueAt — the bounded retry', () => {
  const id = 'feed-abc'
  const OFFSET = RATE_LIMIT_RETRY_OFFSET_MINUTES * 60 * 1000

  // THE TERMINATION TEST. Run as genuine sequential cycles: each stamp is fed
  // back in as the next cycle's clock, exactly as runPollCycle would. This is
  // the only test here that distinguishes a slot-anchored retry from a
  // rateLimitedAt-anchored one; hand-seeded fixtures pass under both.
  it('terminates at two attempts a day under repeated throttling', () => {
    const S = mostRecentSlotOccurrence(id, at('2026-08-06T12:00:00.000Z'))

    const first = redditNextDueAt(id, S, true)
    const second = redditNextDueAt(id, first, true)
    const third = redditNextDueAt(id, second, true)

    expect(first.getTime()).toBe(S.getTime() + OFFSET) //  S + 6h
    expect(second.getTime()).toBe(S.getTime() + DAY) //    S + 24h, NOT S + 12h
    expect(third.getTime()).toBe(S.getTime() + DAY + OFFSET) // S + 30h, NOT S + 18h
  })

  it('pulls the stamp earlier than the slot when the candidate is ahead', () => {
    const S = mostRecentSlotOccurrence(id, at('2026-08-06T12:00:00.000Z'))
    const stamp = redditNextDueAt(id, S, true)
    expect(stamp.getTime()).toBeLessThan(nextSlotOccurrence(id, S).getTime())
  })

  it('lets the slot win when the candidate would land later', () => {
    // Poll instant late in the slot day: the candidate (slot + 6h) is already
    // behind us, so `min` never applies and the slot is the answer.
    const S = mostRecentSlotOccurrence(id, at('2026-08-06T12:00:00.000Z'))
    const lateInDay = plus(S, 20 * HOUR)
    expect(redditNextDueAt(id, lateInDay, true).getTime()).toBe(
      nextSlotOccurrence(id, lateInDay).getTime(),
    )
  })

  // The hot-loop guard, and the reason it is strictly-greater rather than
  // greater-or-equal. A feed re-entering the population carrying an old mark
  // must never be stamped into the past.
  it('never stamps a past instant when the candidate has already gone by', () => {
    const S = mostRecentSlotOccurrence(id, at('2026-08-06T12:00:00.000Z'))
    for (const hours of [6, 7, 12, 18, 23]) {
      const now = plus(S, hours * HOUR)
      const stamp = redditNextDueAt(id, now, true)
      expect(stamp.getTime()).toBeGreaterThan(now.getTime())
    }
  })

  it('collapses to the plain slot once the mark is cleared', () => {
    const S = mostRecentSlotOccurrence(id, at('2026-08-06T12:00:00.000Z'))
    expect(redditNextDueAt(id, S, false).getTime()).toBe(nextSlotOccurrence(id, S).getTime())
  })

  // The candidate is a function of the SLOT, so the stamp does not move with
  // WHEN the throttle happened. Three poll instants spread across the same slot
  // day all land on one answer. A rateLimitedAt-anchored implementation gives
  // three different answers here, so this is the second discriminator alongside
  // the termination test above.
  it('computes the candidate from the slot, not from when the throttle happened', () => {
    const S = mostRecentSlotOccurrence(id, at('2026-08-06T12:00:00.000Z'))
    const stamps = [0, 1 * HOUR, 3 * HOUR].map((d) =>
      redditNextDueAt(id, plus(S, d), true).getTime(),
    )
    expect(new Set(stamps).size).toBe(1)
    expect(stamps[0]).toBe(S.getTime() + OFFSET)
  })

  // Two feeds sharing a slot are scheduled identically, which is what makes
  // collisions a spacing problem for the outbound budget rather than a
  // correctness problem for the schedule.
  it('gives two feeds in the same slot the same stamp', () => {
    const ids = Array.from({ length: 400 }, (_, i) => `f-${i}`)
    const twin = ids.slice(1).find((f) => slotOf(f) === slotOf(ids[0]))
    expect(twin).toBeDefined()

    const now = at('2026-08-06T12:00:00.000Z')
    expect(redditNextDueAt(ids[0], now, true).getTime()).toBe(
      redditNextDueAt(twin as string, now, true).getTime(),
    )
  })
})
