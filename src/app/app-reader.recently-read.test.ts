import { ObjectId } from 'mongodb'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { payloadStandIn, type Store } from '../lib/__fixtures__/payloadStandIn'

// GET /app-reader/recently-read: which of the reader's read articles it lists, and
// in what order.
//
// WHAT THIS CANNOT OBSERVE. The stand-in sorts and filters in memory, so nothing
// here proves which index Mongo uses, or that mongoose accepts the ids.
// `node scripts/gate-recently-read.mjs` reads both from a real Mongo.

const auth = vi.fn()
vi.mock('../lib/appRouteAuth', () => ({ authenticateAppRoute: () => auth() }))

const READER = new ObjectId()
const SOMEBODY_ELSE = new ObjectId()
const followed = new ObjectId()
const untitled = new ObjectId()
const deletedFeed = new ObjectId()
const leftFeed = new ObjectId()
const minute = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n))

const item = (title: string, feed = followed) => ({
  _id: new ObjectId(),
  feed,
  title,
  url: `https://x.test/${title}`,
  createdAt: minute(0),
})
const state = (read: { _id: ObjectId }, readAt: Date | null, user = READER) => ({
  _id: new ObjectId(),
  user,
  item: read._id,
  readAt,
  createdAt: minute(0),
})

const store = (over: Pick<Store, 'items' | 'item-states'>): Store => ({
  feeds: [
    { _id: followed, title: 'Example', url: 'https://x.test/feed' },
    { _id: untitled, url: 'https://untitled.test/feed' },
    { _id: leftFeed, title: 'Left', url: 'https://left.test/feed' },
  ],
  ...over,
})

type Row = { title: string; feedId: string; feedTitle: string; readAt: string }

const get = async (data: Store, { mongo = true, url = 'http://localhost/' } = {}) => {
  const standIn = payloadStandIn(data, { mongo })
  const req = {}
  const find = (args: { collection: string; where?: object; overrideAccess?: boolean; req?: unknown }) => {
    // Payload checks access only when told to, and takes the user from `req`.
    if (args.overrideAccess !== false || args.req !== req) throw new Error(`unchecked read of ${args.collection}`)
    const ids = (args.where as { id?: { in: string[] } } | undefined)?.id?.in ?? []
    // So does mongoose, with a CastError.
    if (!ids.every((id) => ObjectId.isValid(id))) throw new Error(`not ids: ${ids}`)
    const readable = args.collection === 'items' ? [{ feed: { not_in: [leftFeed.toHexString()] } }] : []
    return standIn.payload.find({ ...args, where: { and: [args.where ?? {}, ...readable] } } as never)
  }
  auth.mockResolvedValue({ payload: { db: standIn.payload.db, find }, user: { id: READER.toHexString() }, req })

  const { Route } = await import('./app-reader.recently-read')
  type GetHandler = (ctx: { request: Request }) => Promise<Response>
  const { options } = Route as unknown as { options: { server: { handlers: { GET: GetHandler } } } }
  const body = (await (await options.server.handlers.GET({ request: new Request(url) })).json()) as { items: Row[] }
  return { ran: standIn.ran(), rows: body.items, titles: body.items.map((row) => row.title) }
}

beforeEach(() => auth.mockReset())

// An adapter with no Mongoose model answers the same through the Local API.
describe.each([{ mongo: true }, { mongo: false }])('GET /app-reader/recently-read, mongo: $mongo', ({ mongo }) => {
  it('lists the newest 100 reads, and the newest articles of a batch read at one moment', async () => {
    const batch = Array.from({ length: 120 }, (_, n) => item(`batch-${n}`))
    const [before, after] = [item('before'), item('after')]
    // Stored newest article first, so the state ids run against the item ids.
    const states = [...batch].reverse().map((i) => state(i, minute(5)))
    const { titles } = await get(
      store({ items: [before, after, ...batch], 'item-states': [state(before, minute(4)), ...states, state(after, minute(6))] }),
      { mongo },
    )

    expect(titles).toEqual(['after', ...batch.map((i) => i.title).reverse().slice(0, 99)])
  })

  it('orders by when an article was read before anything about the article', async () => {
    const [oldest, middle, newest] = [item('oldest'), item('middle'), item('newest')]
    const { titles } = await get(
      store({
        items: [oldest, middle, newest],
        'item-states': [state(oldest, minute(3)), state(middle, minute(1)), state(newest, minute(2))],
      }),
      { mongo },
    )
    expect(titles).toEqual(['oldest', 'newest', 'middle'])
  })

  it('lists only the signed-in reader’s reads, whatever the request asks for', async () => {
    const [mine, theirs, unreadAgain] = [item('mine'), item('theirs'), item('unread again')]
    const { titles } = await get(
      store({
        items: [mine, theirs, unreadAgain],
        'item-states': [state(mine, minute(1)), state(theirs, minute(2), SOMEBODY_ELSE), state(unreadAgain, null)],
      }),
      { mongo, url: `http://localhost/?user=${SOMEBODY_ELSE.toHexString()}` },
    )
    expect(titles).toEqual(['mine'])
  })

  it('drops a deleted article and a feed the reader left, and keeps an article whose feed is gone', async () => {
    const [first, second] = [item('first'), item('second')]
    const [deleted, left] = [item('deleted'), item('left', leftFeed)]
    const [noTitle, orphan] = [item('no title', untitled), item('orphan', deletedFeed)]
    const { rows } = await get(
      store({
        items: [first, second, left, noTitle, orphan],
        'item-states': [first, second, deleted, left, noTitle, orphan].map((i, n) => state(i, minute(n))),
      }),
      { mongo },
    )
    expect(rows.map(({ title, feedId, feedTitle, readAt }) => [title, feedId, feedTitle, readAt])).toEqual([
      ['orphan', '', 'Unknown feed', minute(5).toISOString()],
      ['no title', untitled.toHexString(), 'https://untitled.test/feed', minute(4).toISOString()],
      ['second', followed.toHexString(), 'Example', minute(1).toISOString()],
      ['first', followed.toHexString(), 'Example', minute(0).toISOString()],
    ])
  })
})

it.each([{ mongo: true }, { mongo: false }])('drops a read that names no article, mongo: $mongo', async ({ mongo }) => {
  const kept = item('kept')
  const { titles } = await get(
    store({ items: [kept], 'item-states': [{ ...state(kept, minute(2)), item: null }, state(kept, minute(1))] }),
    { mongo },
  )
  expect(titles).toEqual(['kept'])
})

it('reads 100 states from the model, then their articles in one query', async () => {
  const items = Array.from({ length: 130 }, (_, n) => item(`read-${n}`))
  const { ran } = await get(store({ items, 'item-states': items.map((i, n) => state(i, minute(n))) }))
  expect(ran).toEqual({ 'newest-states(100)': 1, 'list(100)': 1 })
})
