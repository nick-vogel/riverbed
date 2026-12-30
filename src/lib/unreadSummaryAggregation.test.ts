import { ObjectId } from 'mongodb'
import type { PayloadRequest } from 'payload'
import { describe, expect, it } from 'vitest'

import { payloadStandIn, type Store } from './__fixtures__/payloadStandIn'
import { UNGROUPED_FOLDER } from './ungroupedFolder'
import { computeUnreadSummary } from './unreadSummary'

// The unread counts come from one Mongo aggregation, and the lists from narrow
// finds. The badge and the list are two queries in two languages that must admit
// the same items, so these run both against the same documents.
//
// WHAT THIS CANNOT OBSERVE. The stand-in is a model of Mongo and of Payload. It
// cannot prove how the server reads `{ publishedAt: null }`, that mongoose's
// driver accepts the ids, that a projection reaches the wire, or that an index is
// used. `node scripts/gate-reader-unread.mjs` and `node scripts/gate-post-limit.mjs`
// drive the counts and the floors against a real Mongo, and one feed's list with
// them. No gate checks a folder's order, or which index the state reads use: explain
// the query on a seeded database for that.

const USER = new ObjectId()
const OTHER_USER = new ObjectId()
const FLOOR = '2026-01-10T00:00:00.000Z'
const day = (n: number) => new Date(Date.UTC(2026, 0, n))

const floored = new ObjectId()
const open = new ObjectId()
const quiet = new ObjectId()
const stranger = new ObjectId()
const folder = new ObjectId()

const item = (feed: ObjectId, title: string, publishedAt?: Date | null) => ({
  _id: new ObjectId(),
  feed,
  title,
  url: `https://x.test/${title}`,
  summary: `about ${title}`,
  createdAt: day(20),
  extractedHtml: '<p>a very large body</p>',
  // Mongo tells a missing field from a null one, so the fixture does too.
  ...(publishedAt === undefined ? {} : { publishedAt }),
})

const store = (): Store => {
  const readFloored = item(floored, 'read-above-floor', day(12))
  const readOpen = item(open, 'read-open', day(12))
  const markedUnreadAgain = item(floored, 'above-floor', day(11))
  const readBySomeoneElse = item(floored, 'at-floor', day(10))
  const state = (user: ObjectId, of: { _id: ObjectId }, readAt: Date | null) => ({
    _id: new ObjectId(),
    user,
    item: of._id,
    readAt,
  })
  const theirFolder = new ObjectId()
  const sub = (feed: ObjectId, extra: Record<string, unknown> = {}) => ({
    _id: new ObjectId(),
    user: USER,
    feed,
    createdAt: day(1),
    ...extra,
  })
  return {
    feeds: [floored, open, quiet, stranger].map((_id, i) => ({ _id, title: `feed ${i}`, url: `https://${i}.test` })),
    folders: [
      { _id: folder, name: 'News', user: USER },
      { _id: theirFolder, name: 'Theirs', user: OTHER_USER },
    ],
    subscriptions: [
      sub(floored, { seededFrom: new Date(FLOOR), folder }),
      sub(open),
      sub(quiet),
      sub(stranger, { user: OTHER_USER, folder: theirFolder }),
    ],
    'item-states': [
      state(USER, readFloored, day(13)),
      state(USER, readOpen, day(13)),
      state(USER, markedUnreadAgain, null),
      state(OTHER_USER, readBySomeoneElse, day(13)),
    ],
    items: [
      readFloored,
      readOpen,
      item(floored, 'below-floor', day(9)),
      readBySomeoneElse,
      markedUnreadAgain,
      item(floored, 'undated-null', null),
      item(floored, 'undated-missing'),
      item(open, 'old-but-unfloored', day(2)),
      item(stranger, 'not-subscribed', day(12)),
    ],
  }
}

const summarize = async (mongo: boolean, extra: Partial<Parameters<typeof computeUnreadSummary>[0]> = {}) => {
  const standIn = payloadStandIn(store(), { mongo })
  const summary = await computeUnreadSummary({
    payload: standIn.payload,
    req: {} as PayloadRequest,
    user: { id: USER.toHexString() },
    ...extra,
  })
  if (!('folders' in summary)) throw new Error('expected an unscoped summary')
  const counts = Object.fromEntries(
    summary.folders.flatMap((f) => f.feeds).map((f) => [f.feedId, f.unreadCount]),
  )
  return { ...standIn, summary, counts }
}

const EXPECTED = {
  // at-floor, which only somebody else has read, above-floor, which was marked
  // unread again, and both undated items. Not below-floor, not the read one.
  [floored.toHexString()]: 4,
  [open.toHexString()]: 1,
  [quiet.toHexString()]: 0,
}

describe('computeUnreadSummary on Mongo', () => {
  it('counts every feed in one aggregation, honouring floors, undated items and reads', async () => {
    const { counts, summary, ran } = await summarize(true)

    expect(counts).toEqual(EXPECTED)
    expect(summary.totalUnread).toBe(5)
    expect(summary.folders.map((f) => f.folderName)).toEqual(['News', ''])
    expect(ran()).toMatchObject({ aggregate: 1 })
    expect(ran()).not.toHaveProperty('count')

    // An adapter with no Mongoose model counts feed by feed, to the same answer.
    const fallback = await summarize(false)
    expect(fallback.counts).toEqual(EXPECTED)
    expect(fallback.ran()).toMatchObject({ count: 3 })
  })

  it('lists exactly the items it counted', async () => {
    const { summary, ran } = await summarize(true)

    expect(summary.items.map((i) => i.title)).toEqual([
      'above-floor',
      'at-floor',
      'old-but-unfloored',
      'undated-null',
      'undated-missing',
    ])
    expect(summary.items).toHaveLength(summary.totalUnread)
    expect(ran().aggregate).toBe(1)
  })

  it('loads every field a row shows and never an article body', async () => {
    const { summary, loaded } = await summarize(true)

    expect(summary.items[0]).toEqual({
      id: expect.any(String),
      title: 'above-floor',
      summary: 'about above-floor',
      url: 'https://x.test/above-floor',
      publishedAt: day(11).toISOString(),
      createdAt: day(20).toISOString(),
      feedId: floored.toHexString(),
      feedTitle: 'feed 0',
    })
    expect(loaded).not.toContain('items.extractedHtml')
  })

  it('finishes the cursor query before any list or count starts', async () => {
    // Taken later, the cursor can sit ahead of the list, and an item that arrived
    // between the two is then never shown and never announced.
    const { events } = await summarize(true, { listScope: { feed: open.toHexString() } })

    const after = events.slice(events.indexOf('end:cursor') + 1)
    expect(after).toEqual(expect.arrayContaining(['start:list(500)', 'start:list(5000)', 'start:aggregate']))
  })
})

describe('computeUnreadSummary with a listScope', () => {
  const titles = (items: { title: string }[] | undefined) => items?.map((i) => i.title)

  it('adds the scope’s list to an otherwise unscoped summary, reading everything else once', async () => {
    const plainRun = await summarize(true)
    const { summary, counts, ran } = await summarize(true, { listScope: { folder: folder.toHexString() } })

    expect(titles(summary.listScopeItems)).toEqual(['above-floor', 'at-floor', 'undated-null', 'undated-missing'])
    expect(titles(summary.items)).toEqual(titles(plainRun.summary.items))
    expect(counts).toEqual(EXPECTED)
    expect(summary.cursor).toBe(plainRun.summary.cursor)
    expect(ran()).toEqual({
      subscriptions: 1,
      cursor: 1,
      'item-states': 1,
      'list(500)': 1,
      'list(5000)': 1,
      aggregate: 1,
    })
  })

  it('answers a feed the user does not subscribe to with no scoped list at all', async () => {
    const { summary, ran } = await summarize(true, { listScope: { feed: stranger.toHexString() } })

    expect(summary.listScopeItems).toBeUndefined()
    expect(ran()).toMatchObject({ aggregate: 1 })
    expect(ran()).not.toHaveProperty('list(5000)')
  })
})

describe('computeUnreadSummary with a scope', () => {
  // Every item here is in the store the tests above use, plus three in a second
  // filed feed that share one date and differ only in when they arrived.
  const twin = new ObjectId()
  const tie = (title: string, arrived: number) => ({ ...item(twin, title, day(11)), createdAt: day(arrived) })
  const scopedStore = (): Store => {
    const base = store()
    base.feeds.push({ _id: twin, title: 'twin', url: 'https://twin.test' })
    base.subscriptions.push({ _id: new ObjectId(), user: USER, feed: twin, folder, createdAt: day(1) })
    base.items.push(tie('tie-first', 21), tie('tie-last', 23), tie('tie-middle', 22))
    return base
  }

  const read = async (scope: { feed?: string; folder?: string }, { mongo = true, base = scopedStore() } = {}) => {
    const standIn = payloadStandIn(base, { mongo })
    const summary = await computeUnreadSummary({
      payload: standIn.payload,
      req: {} as PayloadRequest,
      user: { id: USER.toHexString() },
      scope,
    })
    return { ...standIn, summary, titles: summary.items.map((i) => i.title) }
  }

  const FEED = ['above-floor', 'at-floor', 'undated-null', 'undated-missing']
  const FOLDER = ['tie-last', 'tie-middle', 'tie-first', ...FEED]

  it.each([
    // Above the floor, at it, and undated. One was marked unread again, so its
    // state row has no `readAt`, and one was read by somebody else only.
    ['a feed', { feed: floored.toHexString() }, FEED, 1],
    // Equal dates, newest arrival first.
    ['a folder', { folder: folder.toHexString() }, FOLDER, 1],
    ['the feeds in no folder', { folder: UNGROUPED_FOLDER }, ['old-but-unfloored'], 1],
    ['a feed with no items', { feed: quiet.toHexString() }, [], 0],
  ])('lists the unread items of %s from the states of its own items', async (_name, scope, expected, statesRead) => {
    const { titles, ran, stateItemsRead } = await read(scope)

    expect(titles).toEqual(expected)
    // One read of the scope's ids, and states for those ids only.
    expect(ran()).toEqual({ subscriptions: 1, cursor: 1, 'scope-ids': 1, 'item-states': 1, 'list(5000)': 1 })
    expect(stateItemsRead).toHaveLength(statesRead)
    // An adapter with no Mongoose model still excludes the history, to the same answer.
    expect((await read(scope, { mongo: false })).titles).toEqual(expected)
  })

  it('reads the ids only when the scope is narrower than the feeds the reader follows', async () => {
    // A feed the reader does not follow widens to every feed, where the id read is
    // the slower one. So is the one folder that holds every feed.
    const everything = [...FOLDER.slice(0, 5), 'old-but-unfloored', ...FOLDER.slice(5)]
    const oneFolder = scopedStore()
    for (const sub of oneFolder.subscriptions) if (sub.user === USER) sub.folder = folder

    const notFollowed = await read({ feed: stranger.toHexString() })
    const allInOne = await read({ folder: folder.toHexString() }, { base: oneFolder })
    const narrower = await read({ folder: folder.toHexString() })

    expect([notFollowed.titles, allInOne.titles]).toEqual([everything, everything])
    expect([notFollowed, allInOne, narrower].map(({ ran }) => ran()['scope-ids'] ?? 0)).toEqual([0, 0, 1])
  })

  it('never issues a cursor ahead of an item the list missed', async () => {
    // The item is stored as soon as the scope's ids are read, so this list cannot
    // hold it. The cursor must then be older than it, or no probe announces it.
    const base = scopedStore()
    const late = { ...item(floored, 'late', day(30)), createdAt: day(30) }
    const standIn = payloadStandIn(base, { mongo: true })
    const { push } = standIn.events
    standIn.events.push = (...labels: string[]) => {
      if (labels[0] === 'end:scope-ids') base.items.push(late)
      return push.apply(standIn.events, labels)
    }
    const summary = await computeUnreadSummary({
      payload: standIn.payload,
      req: {} as PayloadRequest,
      user: { id: USER.toHexString() },
      scope: { feed: floored.toHexString() },
    })

    expect(base.items).toContain(late)
    expect(summary.items.map((i) => i.title)).toEqual(FEED)
    expect(summary.cursor).toBe(day(20).toISOString())
  })
})

describe('the read history of an unscoped summary', () => {
  const run = async (scope: { feed?: string } | undefined, failing?: 'both' | 'history') => {
    const { payload, events } = payloadStandIn(store(), { mongo: true })
    if (failing) {
      const refuse = (message: string, ms: number) => async () => {
        events.push(`start:${message}`)
        await new Promise((resolve) => setTimeout(resolve, ms))
        throw new Error(message)
      }
      if (failing === 'both') {
        // The subscriptions fail first, so nobody is waiting when the history fails.
        Object.assign(payload, { find: refuse('subscriptions', 1) })
        Object.assign(payload.db.collections['item-states'], { find: () => ({ lean: refuse('item-states', 10) }) })
      } else {
        const { find } = payload
        Object.assign(payload, {
          find: async (args: unknown) => {
            await new Promise((resolve) => setTimeout(resolve, 10))
            return find(args as never)
          },
        })
        Object.assign(payload.db.collections['item-states'], { find: () => ({ lean: refuse('item-states', 1) }) })
      }
    }
    const summary = computeUnreadSummary({ payload, req: {} as PayloadRequest, user: { id: USER.toHexString() }, scope })
    return { events, outcome: await summary.then(() => 'answered', (error: Error) => error.message) }
  }

  it('is read beside the subscriptions, and a scope still waits for them', async () => {
    const startsEarly = ({ events }: { events: string[] }) =>
      events.indexOf('start:item-states') < events.indexOf('end:subscriptions')

    expect(startsEarly(await run(undefined))).toBe(true)
    expect(startsEarly(await run({ feed: floored.toHexString() }))).toBe(false)
  })

  it('leaves no unhandled rejection when both reads fail', async () => {
    const unhandled: unknown[] = []
    const collect = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', collect)
    try {
      const { events, outcome } = await run(undefined, 'both')
      await new Promise((resolve) => setTimeout(resolve, 30))

      expect(outcome).toBe('subscriptions')
      expect(events).toContain('start:item-states')
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', collect)
    }
  })

  it('still rejects with the history error when subscriptions succeed, with no unhandled rejection', async () => {
    const unhandled: unknown[] = []
    const collect = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', collect)
    try {
      const { outcome } = await run(undefined, 'history')
      await new Promise((resolve) => setTimeout(resolve, 30))

      expect(outcome).toBe('item-states')
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', collect)
    }
  })
})
