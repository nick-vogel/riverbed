import { ObjectId } from 'mongodb'
import { describe, expect, it } from 'vitest'

import { payloadStandIn, type Store } from './payloadStandIn'

// WHAT THIS CANNOT OBSERVE. That Mongo orders these documents the same way.
// `node scripts/gate-recently-read.mjs` reads the order from a real Mongo.

type StatesModel = {
  find: (
    filter: object,
    projection: object,
  ) => { sort: (order: object) => { limit: (n: number) => { lean: () => Promise<{ item?: unknown }[]> } } }
}

const minute = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n))

const sorted = (states: Store[string], order: object) => {
  const { db } = payloadStandIn({ 'item-states': states }, { mongo: true }).payload
  const model = (db as unknown as { collections: { 'item-states': StatesModel } }).collections['item-states']
  return model.find({}, { item: 1, _id: 0 }).sort(order).limit(10).lean()
}

describe('payloadStandIn, sorting item states', () => {
  it.each([{ readAt: 1, item: 1 }, { readAt: -1, item: 1 }, { readAt: 1, item: -1 }, { readAt: 'desc' }, {}])(
    'refuses a sort that is not descending on every key: %j',
    async (order) => {
      const states = [1, 2].map((n) => ({ _id: new ObjectId(), item: new ObjectId(), readAt: minute(n) }))
      await expect(sorted(states, order)).rejects.toThrow(`unmodelled sort: ${JSON.stringify(order)}`)
    },
  )

  it('puts a null and a missing value after every id, when the key before them ties', async () => {
    const [older, newer] = [new ObjectId(), new ObjectId()]
    const readAt = minute(5)
    const states = [
      { _id: new ObjectId(), item: null, readAt },
      { _id: new ObjectId(), readAt },
      { _id: new ObjectId(), item: older, readAt },
      { _id: new ObjectId(), item: newer, readAt },
    ]
    const rows = await sorted(states, { readAt: -1, item: -1 })
    expect(rows.map((row) => row.item ?? null)).toEqual([newer, older, null, null])
  })
})
