import type { Payload, PayloadRequest } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { BULK_CHUNK, FALLBACK_CHUNK, markItemsRead, restoreItemsUnread } from './bulkItemStates'

// The batched item-states write. A bulk write skips Payload's access control and
// hooks, so what is pinned here is what replaces them: every filter and insert
// names the caller, undo writes only ids an `overrideAccess: false` read
// returned, and the ids handed back are the ones that were really written.
//
// WHAT THIS CANNOT OBSERVE. The model is a stand-in, so nothing here proves that
// Mongo accepts the upsert or that the stored row matches a Local API one.
// `node scripts/gate-mark-all.mjs` is the covering step against a real database.

class ObjectId {
  constructor(readonly hex: string) {}
}
type Operation = {
  updateOne: { filter: { user: ObjectId; item: ObjectId }; update: Record<string, Record<string, unknown>>; upsert: boolean }
}

const id = (n: number) => n.toString(16).padStart(24, '0')
const ids = (count: number) => Array.from({ length: count }, (_, i) => id(i + 1))
const USER = { id: id(0xabc) }
const NOW = new Date('2026-05-01T12:00:00.000Z')

const bulkWrite = vi.fn(async (_operations: Operation[], _options: Record<string, unknown>) => ({}))
const find = vi.fn()
const applyOne = vi.fn(async (_itemId: string, _action: string) => ({ ok: true }))
const logger = { error: vi.fn() }
const sessions: Record<string, { inTransaction: () => boolean }> = {}
const mongo = { sessions, collections: { 'item-states': { bulkWrite, base: { Types: { ObjectId } } } } }

const args = (itemIds: string[], { db = mongo as unknown, req = {} as Record<string, unknown> } = {}) => ({
  payload: { db, find, logger } as unknown as Payload,
  req: req as unknown as PayloadRequest,
  user: USER,
  itemIds,
  applyOne,
})
const itemsOf = (call: number) => bulkWrite.mock.calls[call][0].map((o) => o.updateOne.filter.item.hex)
const bulkError = (writeErrors: unknown) => Object.assign(new Error('bulk write failed'), { writeErrors })

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  bulkWrite.mockImplementation(async () => ({}))
  applyOne.mockImplementation(async () => ({ ok: true }))
  // Every well-formed id is readable unless a test says otherwise.
  find.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) => ({
    docs: where.id.in.map((each) => ({ id: each })),
  }))
  for (const key of Object.keys(sessions)) delete sessions[key]
  return () => vi.useRealTimers()
})

describe('the upsert', () => {
  const key = { user: new ObjectId(USER.id), item: new ObjectId(id(1)) }

  it('stamps readAt for read, keyed and owned by the caller', async () => {
    await markItemsRead(args([id(1)]))
    const [operations, options] = bulkWrite.mock.calls[0]
    expect(operations).toEqual([
      {
        updateOne: {
          filter: key,
          update: { $set: { readAt: NOW, updatedAt: NOW }, $setOnInsert: { ...key, createdAt: NOW } },
          upsert: true,
        },
      },
    ])
    expect(options).toEqual({ ordered: false, timestamps: false })
  })

  it('writes readAt null for unread, never an absent field', async () => {
    await restoreItemsUnread(args([id(1)]))
    expect(bulkWrite.mock.calls[0][0][0].updateOne).toEqual({
      filter: key,
      update: { $set: { readAt: null, updatedAt: NOW }, $setOnInsert: { ...key, createdAt: NOW } },
      upsert: true,
    })
  })

  it('splits a large batch and returns every id in order', async () => {
    const all = ids(BULK_CHUNK * 2 + 1)
    expect(await markItemsRead(args(all))).toEqual(all)
    expect(bulkWrite.mock.calls.map(([operations]) => operations.length)).toEqual([BULK_CHUNK, BULK_CHUNK, 1])
  })

  it('writes nothing for an empty batch', async () => {
    expect(await markItemsRead(args([]))).toEqual([])
    expect(bulkWrite).not.toHaveBeenCalled()
  })
})

describe('undo authorization', () => {
  it('writes only the ids an access-controlled read returned', async () => {
    const req = { marker: 'req' }
    find.mockResolvedValue({ docs: [{ id: id(1) }] })
    expect(await restoreItemsUnread(args([id(1), id(2)], { req }))).toEqual([id(1)])
    expect(itemsOf(0)).toEqual([id(1)])
    expect(find.mock.calls[0][0]).toMatchObject({
      collection: 'items',
      where: { id: { in: [id(1), id(2)] } },
      pagination: false,
      overrideAccess: false,
      req,
    })
  })

  it('drops malformed ids before the query and collapses duplicates', async () => {
    const mixed = ['', 'nope', 'twelve-chars', `${id(1)}0`, id(0xab), id(0xab).toUpperCase()]
    expect(await restoreItemsUnread(args(mixed))).toEqual([id(0xab)])
    expect(find.mock.calls[0][0].where.id.in).toEqual([id(0xab)])
  })

  it('queries nothing and writes nothing when every id is malformed', async () => {
    expect(await restoreItemsUnread(args(['nope']))).toEqual([])
    expect(find).not.toHaveBeenCalled()
    expect(bulkWrite).not.toHaveBeenCalled()
  })

  it('authorizes a large batch in chunks', async () => {
    await restoreItemsUnread(args(ids(BULK_CHUNK + 1)))
    expect(find.mock.calls.map(([a]) => a.where.id.in.length)).toEqual([BULK_CHUNK, 1])
  })

  it('writes nothing when the authorizing read fails', async () => {
    find.mockRejectedValue(new Error('down'))
    await expect(restoreItemsUnread(args([id(1)]))).rejects.toThrow('down')
    expect(bulkWrite).not.toHaveBeenCalled()
  })
})

describe('partial failure', () => {
  it('leaves out the ids that failed, by their position in their own chunk', async () => {
    const all = ids(BULK_CHUNK + 3)
    bulkWrite.mockResolvedValueOnce({}).mockRejectedValueOnce(bulkError([{ index: 1, code: 121 }]))
    expect(await markItemsRead(args(all))).toEqual(all.filter((each) => each !== all[BULK_CHUNK + 1]))
    expect(logger.error).toHaveBeenCalledTimes(1)
  })

  it('reads a lone write error that is not wrapped in an array', async () => {
    bulkWrite.mockRejectedValueOnce(bulkError({ index: 0, code: 121 }))
    expect(await markItemsRead(args(ids(2)))).toEqual([id(2)])
  })

  it('writes a row again when a concurrent insert won the unique index', async () => {
    bulkWrite.mockRejectedValueOnce(bulkError([{ index: 1, code: 11000 }, { index: 2, code: 121 }]))
    expect(await markItemsRead(args(ids(3)))).toEqual([id(1), id(2)])
    expect(itemsOf(1)).toEqual([id(2)])
  })

  it('gives up on a row that collides twice', async () => {
    bulkWrite.mockRejectedValue(bulkError([{ index: 0, code: 11000 }]))
    expect(await markItemsRead(args(ids(2)))).toEqual([id(2)])
    expect(bulkWrite).toHaveBeenCalledTimes(2)
  })

  it.each([undefined, []])('rethrows an error that names no failed write (%j)', async (writeErrors) => {
    bulkWrite.mockRejectedValue(bulkError(writeErrors))
    await expect(markItemsRead(args(ids(2)))).rejects.toThrow('bulk write failed')
  })
})

describe('transactions', () => {
  const open = { inTransaction: () => true }

  it('joins the open transaction of the request, awaiting a pending id', async () => {
    sessions.t1 = open
    await markItemsRead(args([id(1)], { req: { transactionID: Promise.resolve('t1') } }))
    expect(bulkWrite.mock.calls[0][1].session).toBe(open)
  })

  it('ignores a session whose transaction already ended', async () => {
    sessions.t1 = { inTransaction: () => false }
    await markItemsRead(args([id(1)], { req: { transactionID: 't1' } }))
    expect(bulkWrite.mock.calls[0][1]).not.toHaveProperty('session')
  })

  it('reports no partial success inside a transaction, which one error aborts whole', async () => {
    sessions.t1 = open
    bulkWrite.mockRejectedValue(bulkError([{ index: 1, code: 11000 }]))
    await expect(markItemsRead(args(ids(3), { req: { transactionID: 't1' } }))).rejects.toThrow('bulk write failed')
    expect(bulkWrite).toHaveBeenCalledTimes(1)
  })
})

describe('without a Mongoose model', () => {
  it.each([undefined, {}, { collections: {} }, { collections: { 'item-states': {} } }])(
    'writes one item at a time and reports the ones that worked (db: %j)',
    async (db) => {
      applyOne.mockImplementation(async (itemId) => ({ ok: itemId !== '2' }))
      // Numeric ids, as Postgres issues them: the ObjectId check must not apply.
      const input = { ...args(['1', '2', '3']), payload: { db, find, logger } as unknown as Payload }
      expect(await markItemsRead(input)).toEqual(['1', '3'])
      expect(await restoreItemsUnread(input)).toEqual(['1', '3'])
      expect(applyOne.mock.calls.map(([, action]) => action)).toEqual(['read', 'read', 'read', 'unread', 'unread', 'unread'])
      expect(bulkWrite).not.toHaveBeenCalled()
    },
  )

  it('never has more than one chunk of writes in flight', async () => {
    let inFlight = 0
    let peak = 0
    applyOne.mockImplementation(async () => {
      peak = Math.max(peak, ++inFlight)
      await Promise.resolve()
      inFlight -= 1
      return { ok: true }
    })
    const all = ids(FALLBACK_CHUNK * 2 + 1)
    expect(await markItemsRead(args(all, { db: {} }))).toEqual(all)
    expect(peak).toBe(FALLBACK_CHUNK)
  })
})
