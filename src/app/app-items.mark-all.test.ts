import { beforeEach, describe, expect, it, vi } from 'vitest'

// POST /app-items/mark-all, through its real handler and the real
// `lib/bulkItemStates`, for both actions.
//
// The rule with teeth is the undo one. Its ids come from the request body and
// the bulk write runs no access control, so an id the caller cannot read has to
// be gone before the write. The rest pins the response contract the reader's
// optimistic mutation depends on: `markedIds` names exactly the rows written.
//
// WHAT THIS CANNOT OBSERVE. The Payload stand-in is a MODEL. That `items` really
// answers with readable rows only is `canReadItem`'s job, and that Mongo accepts
// the upserts is `node scripts/gate-mark-all.mjs`'s.

class ObjectId {
  constructor(readonly hex: string) {}
}
type Operation = { updateOne: { filter: { item: ObjectId } } }

const id = (n: number) => n.toString(16).padStart(24, '0')

const bulkWrite = vi.fn(async (_operations: Operation[], _options: unknown) => ({}))
const find = vi.fn()
const applyItemStateAction = vi.fn(async (..._args: unknown[]) => ({ ok: true }))

const mongo = { collections: { 'item-states': { bulkWrite, base: { Types: { ObjectId } } } } }
const payload = { db: mongo as unknown, find, logger: { error: vi.fn() } }
const req = { marker: 'req' }
const user = { id: id(0xabc) }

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

const writtenIds = () => bulkWrite.mock.calls.flatMap(([operations]) => operations.map((o) => o.updateOne.filter.item.hex))

let readable: string[] = []

beforeEach(() => {
  vi.clearAllMocks()
  bulkWrite.mockImplementation(async () => ({}))
  payload.db = mongo
  readable = [id(1), id(2), id(3)]
  find.mockImplementation(async ({ collection, where }: { collection: string; where: { id?: { in: string[] } } }) => {
    if (collection === 'subscriptions') return { docs: [{ feed: { id: 'f1' }, folder: null }] }
    if (collection === 'item-states') return { docs: [] }
    const asked = where.id?.in
    return { docs: readable.filter((r) => !asked || asked.includes(r)).map((r) => ({ id: r })) }
  })
})

describe('POST /app-items/mark-all', () => {
  it('marks the unread items it read as the caller, in one batch', async () => {
    expect(await post({ action: 'read' })).toEqual({ ok: true, markedIds: readable })
    expect(writtenIds()).toEqual(readable)
    expect(applyItemStateAction).not.toHaveBeenCalled()
    const itemsRead = find.mock.calls.map(([a]) => a).find((a) => a.collection === 'items')
    expect(itemsRead).toMatchObject({ overrideAccess: false, req })
  })

  it('reports only the ids that were written when part of the batch fails', async () => {
    bulkWrite.mockRejectedValueOnce(Object.assign(new Error('bulk'), { writeErrors: [{ index: 1, code: 121 }] }))
    expect(await post({ action: 'read' })).toEqual({ ok: true, markedIds: [id(1), id(3)] })
  })

  it('undo writes only the ids the caller can read', async () => {
    const itemIds = [id(1), id(99), 'not-an-id', null, { $ne: null }, id(3)]
    expect(await post({ action: 'undo', itemIds })).toEqual({ ok: true, restored: 2 })
    expect(writtenIds()).toEqual([id(1), id(3)])
  })

  it('undo writes nothing when no id is readable', async () => {
    expect(await post({ action: 'undo', itemIds: [id(98), id(99)] })).toEqual({ ok: true, restored: 0 })
    expect(bulkWrite).not.toHaveBeenCalled()
  })

  it('undo with no ids answers without touching the database', async () => {
    expect(await post({ action: 'undo' })).toEqual({ ok: true, restored: 0 })
    expect(find).not.toHaveBeenCalled()
  })

  it('takes the single-item path for both actions when there is no Mongoose model', async () => {
    payload.db = { tables: {} }
    applyItemStateAction.mockImplementation(async (...args) => ({ ok: args[3] !== id(2) }))
    expect(await post({ action: 'read' })).toEqual({ ok: true, markedIds: [id(1), id(3)] })
    expect(await post({ action: 'undo', itemIds: [id(1), id(2)] })).toEqual({ ok: true, restored: 1 })
    expect(applyItemStateAction).toHaveBeenLastCalledWith(payload, req, user, id(2), 'unread')
  })
})
