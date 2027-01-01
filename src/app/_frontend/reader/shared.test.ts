import { afterEach, describe, expect, it, vi } from 'vitest'
import { coerceLayout, relativeTime, rowSwipeAction, type Layout } from './shared'

describe('relativeTime for an article older than a week', () => {
  const zone = process.env.TZ
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  })
  const DATES = ['2024-02-29T23:30:00Z', '2025-07-01T00:30:00Z', '2025-12-31T12:00:00Z']
  const plain = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

  it('follows the time zone when it changes while the page is open', () => {
    const shown = ['America/New_York', 'Asia/Tokyo', 'UTC'].map((name) => {
      process.env.TZ = name
      expect(DATES.map(relativeTime)).toEqual(DATES.map(plain))
      return relativeTime(DATES[0])
    })
    // The zones have to disagree about the day, or this proves nothing.
    expect(new Set(shown).size).toBe(2)
  })

  // These zones differ only on the article's date, so today's offset does not tell them apart.
  it.each([
    ['America/Denver', 'America/Phoenix', '2026-07-01T06:30:00Z'],
    ['America/New_York', 'America/Panama', '2026-07-01T04:30:00Z'],
    ['Europe/Paris', 'Africa/Lagos', '2026-07-01T22:30:00Z'],
  ])('follows the time zone from %s to %s, which share an offset in winter', (from, to, iso) => {
    vi.useFakeTimers({ now: new Date('2027-01-01T12:00:00Z'), toFake: ['Date'] })
    process.env.TZ = from
    const before = plain(iso)
    const offset = new Date().getTimezoneOffset()
    expect(relativeTime(iso)).toBe(before)
    process.env.TZ = to
    expect(new Date().getTimezoneOffset()).toBe(offset)
    expect(plain(iso)).not.toBe(before)
    expect(relativeTime(iso)).toBe(plain(iso))
  })

  // A feed can carry any date a Date can hold. The first one's local day here is a day before that range.
  it.each([
    ['the earliest date a Date can hold, west of UTC', 'America/New_York', '-271821-04-20T00:00:00Z'],
    ['a leap day in the year 0', 'UTC', '0000-02-29T12:00:00Z'],
  ])('shows the real day for %s', (_what, name, iso) => {
    process.env.TZ = name
    expect(relativeTime(iso)).toBe(plain(iso))
  })

  it('builds one formatter for a whole list', () => {
    relativeTime(DATES[0])
    const build = vi.spyOn(Intl, 'DateTimeFormat')
    const perRow = vi.spyOn(Date.prototype, 'toLocaleDateString')
    for (let i = 0; i < 500; i++) relativeTime(DATES[i % 3])
    expect(build).not.toHaveBeenCalled()
    expect(perRow).not.toHaveBeenCalled()
  })
})

// `rowSwipeAction` is the single source of truth for what a row swipe does: the
// reveal label under the finger and the action fired on release both come from
// it. So these assertions are really about that pairing staying honest, not
// about a lookup table.
describe('rowSwipeAction', () => {
  it('marks an unread row read on a left swipe', () => {
    expect(rowSwipeAction(-80, false)).toBe('read')
  })

  it('marks a read row unread on a left swipe', () => {
    // Leftward is ONE operation, the read/unread toggle, so it applies in both
    // states: on an unread row it reads, on a read row it un-reads. The old
    // null here made the direction mean something on one row and nothing on the
    // next, which is the state-dependence the rule exists to remove. It also
    // spent the only gesture that could undo an accidental mark from the list.
    expect(rowSwipeAction(-80, true)).toBe('unread')
  })

  it('saves an unread row on a right swipe', () => {
    expect(rowSwipeAction(80, false)).toBe('save')
  })

  it('saves a read row on a right swipe', () => {
    // Rightward is save on EVERY row, and a read row is where that matters
    // most: an item River auto-read as Nick scrolled past is saved by the same
    // gesture as everything else, instead of forcing him to reopen it and save
    // from the sheet. Mark-unread did not lose a home; it moved to the
    // leftward toggle above.
    expect(rowSwipeAction(80, true)).toBe('save')
  })

  it('treats zero travel as no action in either state', () => {
    expect(rowSwipeAction(0, false)).toBeNull()
    expect(rowSwipeAction(0, true)).toBeNull()
  })

  // Only the SIGN of dx may matter. If magnitude ever leaks in, the reveal
  // (which reads the action continuously as the finger moves) would relabel
  // itself mid-gesture while the release used a different answer.
  it('depends only on the direction of travel, not the distance', () => {
    for (const isRead of [true, false]) {
      for (const magnitude of [1, 8, 60, 104, 500]) {
        expect(rowSwipeAction(-magnitude, isRead)).toBe(rowSwipeAction(-1, isRead))
        expect(rowSwipeAction(magnitude, isRead)).toBe(rowSwipeAction(1, isRead))
      }
    }
  })
})

// Every member of the `Layout` union, written as a `Record` keyed on the union
// itself so the KEYS are checked by `tsc`, not by hand. This is deliberate
// scaffolding, not a constant that wanted a home: it is the compile-time half of
// the pinning below. Add a third value to `Layout` and `pnpm typecheck` rejects
// this literal until the value is listed here, at which point the
// pass-through-every-member test starts demanding that `coerceLayout` returns it
// too. Without it, a widened union and an untouched guard agree with each other
// silently, which is the exact drift that put 'article' in the stored
// preference for months. `tsconfig.json` includes `src/**/*`, so this file is
// type-checked and that half genuinely runs.
const ALL_LAYOUTS: Record<Layout, true> = { list: true, grid: true }

// `coerceLayout` is the boundary between a persisted user preference (any value
// an older schema wrote) and a union the reader renders from. These assertions
// are about that boundary holding, so they are written against the contract
// — in the union, returned unchanged; anything else, null — rather than against
// the equality check that currently implements it.
describe('coerceLayout', () => {
  // The reason this coercion exists. 'article' was a real third layout, and the
  // stored preference kept accepting it long after the layout was deleted, so a
  // user carrying that value would otherwise reach the reader with a layout
  // nothing renders. null is what sends them to the reader's own default.
  it("maps a stored 'article' preference to null", () => {
    expect(coerceLayout('article')).toBeNull()
  })

  it('maps an unrecognised string to null', () => {
    expect(coerceLayout('magazine')).toBeNull()
  })

  it('maps null to null', () => {
    expect(coerceLayout(null)).toBeNull()
  })

  it('maps undefined to null', () => {
    // The field is optional, so an account that never set a layout arrives here
    // as undefined rather than as a missing call.
    expect(coerceLayout(undefined)).toBeNull()
  })

  // The runtime half of the drift guard described on ALL_LAYOUTS. It asks the
  // union what its members are instead of restating them, so it cannot go stale.
  it('passes through every member of the Layout union', () => {
    const layouts = Object.keys(ALL_LAYOUTS) as Layout[]
    // Guards the loop itself. An empty list would make every assertion below
    // vacuous and the test would still report green.
    expect(layouts.length).toBeGreaterThan(1)
    for (const layout of layouts) {
      expect(coerceLayout(layout)).toBe(layout)
    }
  })

  // Anything the union does not name is null, whatever its type. The input is a
  // persisted field read as `unknown`, so a non-string is not a hypothetical:
  // it is whatever a schema change or a hand-edited document leaves behind.
  it('maps non-string values to null', () => {
    for (const value of [0, 1, '', true, false, {}, [], ['list'], { layout: 'list' }]) {
      expect(coerceLayout(value)).toBeNull()
    }
  })
})
