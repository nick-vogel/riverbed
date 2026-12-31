import { ObjectId } from 'mongodb'
import { describe, expect, it } from 'vitest'

import { payloadStandIn } from '../../../../src/lib/__fixtures__/payloadStandIn'

type SortableStatesModel = {
  find: (
    filter: Record<string, unknown>,
    projection: Record<string, 0 | 1>,
  ) => {
    sort: (order: Record<string, unknown>) => {
      limit: (n: number) => {
        lean: () => Promise<Array<{ item?: ObjectId | null; readAt: Date }>>
      }
    }
  }
}

const modelFor = (docs: Array<Record<string, unknown> & { _id: ObjectId }>) => {
  const standIn = payloadStandIn({ 'item-states': docs }, { mongo: true })
  return (standIn.payload.db as unknown as { collections: { 'item-states': SortableStatesModel } }).collections['item-states']
}

describe('Finding 1: payloadStandIn item-states sort validation and null ordering', () => {
  it('Finding 1a: rejects an unmodelled ascending sort direction instead of silently sorting descending', async () => {
    const user = new ObjectId()
    const first = new ObjectId()
    const second = new ObjectId()
    const model = modelFor([
      { _id: new ObjectId(), user, item: first, readAt: new Date('2026-01-01T00:01:00.000Z') },
      { _id: new ObjectId(), user, item: second, readAt: new Date('2026-01-01T00:02:00.000Z') },
    ])

    await expect(
      model.find({ user, readAt: { $ne: null } }, { item: 1, readAt: 1, _id: 0 }).sort({ readAt: 1, item: 1 }).limit(10).lean(),
    ).rejects.toThrow(/unmodelled sort/i)

    await expect(
      model.find({ user, readAt: { $ne: null } }, { item: 1, readAt: 1, _id: 0 }).sort({ readAt: -1, item: 1 }).limit(10).lean(),
    ).rejects.toThrow(/unmodelled sort/i)
  })

  it('Finding 1b: sorts null item after valid ObjectIds on descending tiebreak, matching MongoDB', async () => {
    const user = new ObjectId()
    const valid = new ObjectId()
    const sameTime = new Date('2026-01-01T00:05:00.000Z')
    const model = modelFor([
      { _id: new ObjectId(), user, item: null, readAt: sameTime },
      { _id: new ObjectId(), user, item: valid, readAt: sameTime },
    ])

    const rows = await model
      .find({ user, readAt: { $ne: null } }, { item: 1, readAt: 1, _id: 0 })
      .sort({ readAt: -1, item: -1 })
      .limit(1)
      .lean()

    expect(rows[0]?.item).toEqual(valid)
  })
})
