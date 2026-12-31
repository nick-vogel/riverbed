import { ObjectId } from 'mongodb'
import type { Where } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { payloadStandIn, type Store } from '../lib/__fixtures__/payloadStandIn'
import { UNGROUPED_FOLDER } from '../lib/ungroupedFolder'

// POST /app-items/mark-all, through its real handler and the real
// `lib/bulkItemStates`, for both actions.
//
// Two rules have teeth. "Mark all read" touches the unread items of the scope the
// reader is looking at and nothing else, so its queries are evaluated against
// documents that differ in one clause each. And undo's ids come from the request
// body while the bulk write runs no access control, so an id the caller cannot
// read has to be gone before the write.
//
// WHAT THIS CANNOT OBSERVE. The Payload stand-in is a MODEL. It applies a copy of
// `canReadItem`'s rule to an `overrideAccess: false` read, so that `items` really
// answers with readable rows only is that function's job, and that Mongo accepts
// the upserts is `node scripts/gate-mark-all.mjs`'s.

type Operation = { updateOne: { filter: { user: ObjectId; item: ObjectId } } }

const USER = new ObjectId()
const OTHER_USER = new ObjectId()
const user = { id: USER.toHexString() }
const req = { marker: 'req' }
const day = (n: number) => new Date(Date.UTC(2026, 0, n))

const floored = new ObjectId()
const filed = new ObjectId()
const stranger = new ObjectId()
const folder = new ObjectId()

const item = (feed: ObjectId, publishedAt: Date) => ({ _id: new ObjectId(), feed, publishedAt, createdAt: publishedAt })
const items = {
  newest: item(floored, day(14)),
  markedUnreadAgain: item(floored, day(13)),
  inFolder: item(filed, day(2)),
  alreadyRead: item(floored, day(12)),
  belowFloor: item(floored, day(5)),
  notSubscribed: item(stranger, day(12)),
}
const id = (name: keyof typeof items) => items[name]._id.toHexString()
const ABSENT = new ObjectId().toHexString()

const store = (): Store => ({
  items: Object.values(items),
  feeds: [floored, filed, stranger].map((_id) => ({ _id })),
  folders: [{ _id: folder, name: 'Filed', user: USER }],
  subscriptions: [
    { _id: new ObjectId(), user: USER, feed: floored, seededFrom: day(10) },
    { _id: new ObjectId(), user: USER, feed: filed, folder },
    { _id: new ObjectId(), user: OTHER_USER, feed: stranger },
  ],
  'item-states': [
    { _id: new ObjectId(), user: USER, item: items.alreadyRead._id, readAt: day(15) },
    { _id: new ObjectId(), user: USER, item: items.markedUnreadAgain._id, readAt: null },
    { _id: new ObjectId(), user: OTHER_USER, item: items.newest._id, readAt: day(15) },
  ],
})

const bulkWrite = vi.fn(async (_operations: Operation[], _options: unknown) => ({}))
const applyItemStateAction = vi.fn(async (..._args: unknown[]) => ({ ok: true }))
const find = vi.fn()
let payload: Record<string, unknown>
let ran: () => Record<string, number>
let stateItemsRead: string[]

const usePayload = ({
  mongo,
  data = store(),
  readableFeeds = [floored, filed],
}: {
  mongo: boolean
  data?: Store
  readableFeeds?: ObjectId[]
}) => {
  const { payload: standIn, ran: queries, stateItemsRead: statesRead } = payloadStandIn(data, { mongo })
  ran = queries
  stateItemsRead = statesRead
  const states = standIn.db.collections?.['item-states']
  if (states) Object.assign(states, { bulkWrite })
  find.mockImplementation((args: { collection: string; where: Where; overrideAccess?: boolean; req?: unknown }) => {
    if (args.overrideAccess !== false) return standIn.find(args as never)
    // Payload takes the user from `req`, so without it the read is anonymous.
    if (args.req !== req) return { docs: [] }
    const readable: Where[] = args.collection === 'items' ? [{ feed: { in: readableFeeds.map(String) } }] : []
    return standIn.find({ ...args, where: { and: [args.where, ...readable] } } as never)
  })
  payload = { db: standIn.db, find, logger: { error: vi.fn() } }
}

vi.mock('../lib/appRouteAuth', () => ({
  authenticateAppRoute: vi.fn(async () => ({ payload, user, req })),
}))
vi.mock('./app-items.mark', () => ({
  applyItemStateAction: (...args: unknown[]) => applyItemStateAction(...args),
}))

const post = async (body: unknown) => {
  const { Route } = await import('./app-items.mark-all')
  const { handlers } = (Route.options as unknown as {
    server: { handlers: { POST: (a: { request: Request }) => Promise<Response> } }
  }).server
  const request = new Request('http://localhost/app-items/mark-all', { method: 'POST', body: JSON.stringify(body) })
  return (await handlers.POST({ request })).json()
}

const writes = () => bulkWrite.mock.calls.flatMap(([operations]) => operations.map((o) => o.updateOne.filter))
const writtenIds = () => writes().map((filter) => filter.item.toHexString())

beforeEach(() => {
  vi.clearAllMocks()
  bulkWrite.mockImplementation(async () => ({}))
  applyItemStateAction.mockImplementation(async () => ({ ok: true }))
  usePayload({ mongo: true })
})

describe('POST /app-items/mark-all', () => {
  it.each<[string, object, (keyof typeof items)[]]>([
    ['All', {}, ['newest', 'markedUnreadAgain', 'inFolder']],
    ['a feed', { feed: floored.toHexString() }, ['newest', 'markedUnreadAgain']],
    ['a folder', { folder: folder.toHexString() }, ['inFolder']],
    ['the feeds in no folder', { folder: UNGROUPED_FOLDER }, ['newest', 'markedUnreadAgain']],
  ])('marks the unread items of %s and no others, in one batch', async (_name, scope, expected) => {
    expect(await post({ action: 'read', ...scope })).toEqual({ ok: true, markedIds: expected.map(id) })
    expect(writtenIds()).toEqual(expected.map(id))
    expect(writes().every((filter) => filter.user.equals(USER))).toBe(true)
    expect(bulkWrite).toHaveBeenCalledTimes(1)
    expect(applyItemStateAction).not.toHaveBeenCalled()
  })

  it('reads the states of the scope’s own items, and the whole history only for All', async () => {
    const queries = async (scope: object) => {
      usePayload({ mongo: true })
      await post({ action: 'read', ...scope })
      return { scopeIds: ran()['scope-ids'] ?? 0, states: stateItemsRead }
    }
    expect([
      await queries({ feed: floored.toHexString() }),
      await queries({ folder: folder.toHexString() }),
      await queries({}),
      // Not followed, so it widens to every feed.
      await queries({ feed: stranger.toHexString() }),
    ]).toEqual([
      { scopeIds: 1, states: [id('alreadyRead')] },
      { scopeIds: 1, states: [] },
      { scopeIds: 0, states: [id('alreadyRead')] },
      { scopeIds: 0, states: [id('alreadyRead')] },
    ])
  })

  it('writes at most 5,000 items of a scope, and none the access-checked read left out', async () => {
    const backlog = Array.from({ length: 5001 }, (_, n) => item(floored, new Date(day(20).getTime() - n)))
    const data = { ...store(), items: backlog }
    usePayload({ mongo: true, data })
    const { markedIds } = await post({ action: 'read', feed: floored.toHexString() })
    expect(markedIds).toEqual(backlog.slice(0, 5000).map((i) => i._id.toHexString()))
    expect(ran()['scope-ids']).toBe(1)

    // The ids are read with no access control, so the read after them decides.
    vi.clearAllMocks()
    usePayload({ mongo: true, data, readableFeeds: [filed] })
    expect(await post({ action: 'read', feed: floored.toHexString() })).toEqual({ ok: true, markedIds: [] })
    expect(ran()['scope-ids']).toBe(1)
    expect(bulkWrite).not.toHaveBeenCalled()
  })

  it('reports only the ids that were written when part of the batch fails', async () => {
    bulkWrite.mockRejectedValueOnce(Object.assign(new Error('bulk'), { writeErrors: [{ index: 1, code: 121 }] }))
    expect(await post({ action: 'read' })).toEqual({ ok: true, markedIds: [id('newest'), id('inFolder')] })
  })

  it('undo writes only the ids the caller can read', async () => {
    const itemIds = [id('newest'), id('notSubscribed'), ABSENT, 'not-an-id', null, { $ne: null }, id('inFolder')]
    expect(await post({ action: 'undo', itemIds })).toEqual({ ok: true, restored: 2 })
    expect(writtenIds()).toEqual([id('newest'), id('inFolder')])
  })

  it('undo writes nothing when no id is readable', async () => {
    expect(await post({ action: 'undo', itemIds: [id('notSubscribed'), ABSENT] })).toEqual({ ok: true, restored: 0 })
    expect(bulkWrite).not.toHaveBeenCalled()
  })

  it('undo with no ids answers without touching the database', async () => {
    expect(await post({ action: 'undo' })).toEqual({ ok: true, restored: 0 })
    expect(find).not.toHaveBeenCalled()
  })

  it('takes the single-item path for both actions when there is no Mongoose model', async () => {
    usePayload({ mongo: false })
    applyItemStateAction.mockImplementation(async (...args) => ({ ok: args[3] !== id('markedUnreadAgain') }))
    expect(await post({ action: 'read' })).toEqual({ ok: true, markedIds: [id('newest'), id('inFolder')] })
    expect(await post({ action: 'undo', itemIds: [id('newest'), id('markedUnreadAgain')] })).toEqual({ ok: true, restored: 1 })
    expect(applyItemStateAction).toHaveBeenLastCalledWith(payload, req, user, id('markedUnreadAgain'), 'unread')
  })
})
