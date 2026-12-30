import { describe, expect, it } from 'vitest'

import { mergeReload, placeAfterReload } from './readerReload'

/** Newest first: the day counts down, so `row(9)` sorts above `row(8)`. */
const row = (day: number, more: { createdAt?: string; publishedAt?: string | null } = {}) => ({
  id: `d${day}`,
  publishedAt: `2026-03-${String(day).padStart(2, '0')}T00:00:00.000Z`,
  createdAt: '2026-03-30T00:00:00.000Z',
  ...more,
})
const ids = (rows: { id: string }[]) => rows.map((r) => r.id).join(' ')
const read = (...days: number[]) => (r: { id: string }) => days.some((d) => r.id === `d${d}`)

describe('mergeReload', () => {
  it('puts the rows that stay back where they were among the rows the server sent', () => {
    const current = [row(9), row(8), row(7), row(6), row(5)]
    expect(ids(mergeReload(current, [row(7), row(5)], read(9, 8, 6), false))).toBe('d9 d8 d7 d6 d5')
  })

  it('takes a new row in at its own place in the order', () => {
    const current = [row(9), row(7), row(5)]
    expect(ids(mergeReload(current, [row(8), row(6), row(5)], read(9, 7), false))).toBe('d9 d8 d7 d6 d5')
  })

  it('drops a row the server no longer sends and that has no reason to stay', () => {
    expect(ids(mergeReload([row(9), row(8), row(7)], [row(7)], read(9), false))).toBe('d9 d7')
  })

  it('shows a row once when the server still sends it, and shows the newer copy', () => {
    const merged = mergeReload([{ ...row(9), title: 'old' }], [{ ...row(9), title: 'new' }], read(9), false)
    expect(merged.map((r) => r.title)).toEqual(['new'])
  })

  it('keeps rows with the same dates in the order they were in', () => {
    const same = (id: string) => ({ ...row(1), id })
    const current = ['a', 'b', 'c', 'd'].map(same)
    expect(ids(mergeReload(current, [same('b'), same('d')], (r) => r.id === 'a' || r.id === 'c', false))).toBe('a b c d')
  })

  it('keeps an undated row that stays under the dated ones', () => {
    const undated = { ...row(1), id: 'undated', publishedAt: null }
    expect(ids(mergeReload([row(9), undated], [row(9), row(2)], (r) => r.id === 'undated', false))).toBe('d9 d2 undated')
  })

  // An answer at its cap says nothing about the rows older than its last one.
  it('keeps the rows older than the last one of an answer that reached its cap', () => {
    const current = [row(6), row(5), row(4)]
    const fresh = [row(9), row(8), row(7)]
    expect(ids(mergeReload(current, fresh, read(), true))).toBe('d9 d8 d7 d6 d5 d4')
    expect(ids(mergeReload(current, fresh, read(), false))).toBe('d9 d8 d7')
  })

  it('still drops a missing row inside the range of an answer that reached its cap', () => {
    expect(ids(mergeReload([row(9), row(8), row(5)], [row(9), row(7)], read(), true))).toBe('d9 d7 d5')
  })
})

describe('placeAfterReload', () => {
  const before = ['a', 'b', 'c', 'd', 'e']

  describe('for a reload nobody asked for', () => {
    const place = (next: string, aboveCount: number, restored?: string) =>
      placeAfterReload({ before, aboveCount, next: next.split(' ').filter(Boolean), refresh: false, restored })

    it('holds the first row on screen, with new rows above it and below it', () => {
      expect(place('new a b c new2 d e', 2)).toEqual({ id: 'c', where: 'c' })
    })

    it('holds the next row down when the first one on screen is gone', () => {
      expect(place('a b d e', 2)).toEqual({ id: 'd', where: 'd' })
    })

    it('brings the nearest row above to the top of the screen when every row from there down is gone', () => {
      expect(place('a b new', 3)).toEqual({ id: 'b', where: null })
    })

    it('gives the top of the screen to a row that Undo brings back when no row from there down is left', () => {
      expect(place('a back b', 2, 'back')).toEqual({ id: 'back', where: null })
    })

    it('starts at the first row when none of the rows before are left', () => {
      expect(place('x y', 2)).toEqual({ id: 'x', where: null })
      expect(place('', 2)).toBeNull()
    })

    // A swipe took the top row away and the next one moved up into its place.
    it('gives a row that Undo brings back its place at the top of the screen', () => {
      expect(place('a b back c d e', 2, 'back')).toEqual({ id: 'back', where: 'c' })
    })

    it('leaves the screen alone when Undo brings back a row far above it', () => {
      expect(place('a back b c d e', 2, 'back')).toEqual({ id: 'c', where: 'c' })
    })
  })

  describe('for a refresh', () => {
    const place = (next: string, aboveCount: number, putAbove: string[] = []) =>
      placeAfterReload({ before, aboveCount, next: next.split(' ').filter(Boolean), refresh: true, putAbove: new Set(putAbove) })

    it('holds the first unread row on screen once the read rows above it are gone', () => {
      expect(place('c d e', 2)).toEqual({ id: 'c', where: 'c' })
    })

    it('leaves an unread row above the screen when it was there already', () => {
      expect(place('b c d e', 2)).toEqual({ id: 'c', where: 'c' })
    })

    it('goes up to the first new row, so none lands above the screen', () => {
      expect(place('new b c d e', 2)).toEqual({ id: 'new', where: null })
      expect(place('b new c d e', 2)).toEqual({ id: 'new', where: null })
    })

    it('goes up to a row that the new order moved above the screen', () => {
      expect(place('d b c e', 2)).toEqual({ id: 'd', where: 'd' })
    })

    it('goes up to a row that an earlier reload put above the screen', () => {
      expect(place('a b c d e', 2, ['b'])).toEqual({ id: 'b', where: null })
    })

    it('starts at the top when only rows from above the screen are left', () => {
      expect(place('a b', 3)).toBeNull()
      expect(place('', 3)).toBeNull()
    })
  })
})
