import { ObjectId } from 'mongodb'
import { beforeEach, expect, it, vi } from 'vitest'

import { payloadStandIn, type Store } from '../lib/__fixtures__/payloadStandIn'
import { Route } from './app-reader.unread'

// GET /app-reader/unread?counts=only: the sidebar's folders and counts, and no list.
//
// WHAT THIS CANNOT OBSERVE. The stand-in is a model of Payload and of Mongo.
// `scripts/gate-reader-unread.mjs` compares the two answers on a real one.

const USER = new ObjectId()
const auth = vi.fn()
vi.mock('../lib/appRouteAuth', () => ({ authenticateAppRoute: () => auth() }))

const [busy, quiet, folder] = [new ObjectId(), new ObjectId(), new ObjectId()]
const at = (day: number) => new Date(Date.UTC(2026, 0, day))
const item = (feed: ObjectId, day: number) => ({ _id: new ObjectId(), feed, title: `day ${day}`, publishedAt: at(day), createdAt: at(day) })

const store = (): Store => {
  const items = [item(busy, 1), item(busy, 2), item(busy, 3), item(quiet, 4)]
  return {
    folders: [{ _id: folder, name: 'News', user: USER }],
    feeds: [
      { _id: busy, title: 'Busy', url: 'https://busy.test' },
      { _id: quiet, title: 'Quiet', url: 'https://quiet.test' },
    ],
    subscriptions: [
      { _id: new ObjectId(), user: USER, feed: busy, folder, createdAt: at(1) },
      { _id: new ObjectId(), user: USER, feed: quiet, createdAt: at(1) },
    ],
    items,
    'item-states': [{ _id: new ObjectId(), user: USER, item: items[3]!._id, readAt: at(5) }],
  }
}

let standIn: ReturnType<typeof payloadStandIn>
const serve = (docs: Store) => {
  standIn = payloadStandIn(docs, { mongo: true })
  auth.mockResolvedValue({ payload: standIn.payload, user: { id: USER.toHexString() }, req: {} })
}
beforeEach(() => serve(store()))

const get = async (query: string) => {
  type GetHandler = (ctx: { request: Request }) => Promise<Response>
  const { options } = Route as unknown as { options: { server: { handlers: { GET: GetHandler } } } }
  const res = await options.server.handlers.GET({ request: new Request(`http://localhost/app-reader/unread${query}`) })
  return res.json()
}

it('answers with the counts of the whole read, and reads no article for them', async () => {
  const whole = await get('')
  expect(whole.items).toHaveLength(3)
  serve(store())

  const counts = await get('?counts=only')

  expect(counts.folders.map((f: { folderName: string; folderUnread: number }) => [f.folderName, f.folderUnread])).toEqual([
    ['News', 3],
    ['', 0],
  ])
  expect(Object.keys(counts).sort()).toEqual(['folders', 'ok', 'totalUnread'])
  expect(counts.totalUnread).toBe(3)
  expect(standIn.ran()).toEqual({ subscriptions: 1, 'item-states': 1, aggregate: 1 })
})

it('answers a reader with no feeds the same way', async () => {
  serve({ subscriptions: [] })
  expect(await get('?counts=only')).toEqual({ ok: true, folders: [], totalUnread: 0 })
})
