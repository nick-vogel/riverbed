import { describe, expect, it } from 'vitest'

import type { FolderRow, UnreadItem } from './reader/adapter'
import { settleAnswer, type LateMark } from './readerAnswer'

/** Newest first: `row(9)` sorts above `row(8)`. Odd days are in feed `odd`, even ones in `even`. */
const row = (day: number): UnreadItem => ({
  id: `d${day}`,
  title: `Day ${day}`,
  publishedAt: `2026-03-0${day}T00:00:00.000Z`,
  createdAt: '2026-03-30T00:00:00.000Z',
  feedId: day % 2 ? 'odd' : 'even',
  feedTitle: '',
})
const rows = (...days: number[]) => days.map(row)
const tree = (odd: number, even: number): FolderRow[] => [
  {
    folderId: null,
    folderName: '',
    folderUnread: odd + even,
    feeds: Object.entries({ odd, even }).map(([feedId, unreadCount]) => ({
      feedId,
      subscriptionId: feedId,
      feedTitle: feedId,
      feedUrl: '',
      unreadCount,
      faviconUrl: null,
      subscribedAt: null,
      failing: false,
    })),
  },
]
const mark = (day: number, read: boolean, removed = false): [string, LateMark] => [`d${day}`, { row: row(day), read, removed }]

const settle = (over: Partial<Parameters<typeof settleAnswer>[0]> & { marked?: [string, LateMark][] }) => {
  const { marked = [], ...rest } = over
  const out = settleAnswer({
    shown: { items: rows(9, 8, 7), folders: tree(20, 10) },
    answer: { items: rows(9, 8, 7, 6), folders: tree(20, 10) },
    marks: new Map(marked),
    refresh: false,
    capped: false,
    stays: () => false,
    ...rest,
  })
  const ids = (list: UnreadItem[]) => list.map((r) => r.id).join(' ')
  return {
    items: ids(out.items),
    heldBack: ids(out.heldBack),
    counts: out.folders?.map((f) => [f.folderUnread, ...f.feeds.map((x) => x.unreadCount)])[0],
  }
}

describe('settleAnswer', () => {
  it('takes the answer as it is when there is no mark to look after', () => {
    expect(settle({})).toEqual({ items: 'd9 d8 d7 d6', heldBack: '', counts: [30, 20, 10] })
  })

  it('leaves out and counts off an article the server did not know was read', () => {
    expect(settle({ marked: [mark(8, true, true)] })).toEqual({ items: 'd9 d7 d6', heldBack: 'd8', counts: [29, 20, 9] })
  })

  it('counts a read once when the server had it', () => {
    expect(settle({ answer: { items: rows(9, 7, 6), folders: tree(20, 9) }, marked: [mark(8, true, true)] })).toEqual({
      items: 'd9 d7 d6',
      heldBack: '',
      counts: [29, 20, 9],
    })
  })

  it('leaves an article read by scrolling in its place, and a refresh takes it', () => {
    expect(settle({ marked: [mark(8, true)] })).toEqual({ items: 'd9 d8 d7 d6', heldBack: '', counts: [29, 20, 9] })
    expect(settle({ marked: [mark(8, true)], refresh: true })).toEqual({ items: 'd9 d7 d6', heldBack: 'd8', counts: [29, 20, 9] })
  })

  it.each([false, true])('keeps and counts an article made unread that the server still had as read (refresh: %s)', (refresh) => {
    const answer = { items: rows(9, 7, 6), folders: tree(20, 9) }
    expect(settle({ answer, marked: [mark(8, false)], refresh })).toEqual({ items: 'd9 d8 d7 d6', heldBack: '', counts: [30, 20, 10] })
  })

  it('keeps the count on screen for a feed whose mark is past the end of a capped answer, and no other', () => {
    const answer = { items: rows(9, 8, 7), folders: tree(25, 15) }
    expect(settle({ answer, capped: true, marked: [mark(4, true, true)] }).counts).toEqual([35, 25, 10])
    expect(settle({ answer, capped: false, marked: [mark(4, true, true)] }).counts).toEqual([40, 25, 15])
  })

  it('changes no count for a feed or a folder, which is answered without any', () => {
    expect(settle({ answer: { items: rows(9, 8), folders: null }, marked: [mark(8, true, true)] })).toEqual({
      items: 'd9',
      heldBack: 'd8',
      counts: undefined,
    })
  })
})
