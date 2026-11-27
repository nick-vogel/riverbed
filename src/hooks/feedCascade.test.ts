import type { Payload, PayloadRequest } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import { cascadeOnFeedDelete } from './feedCascade'

// The chunk loop, which nothing else can reach.
//
// `gate-feed-cascade` proves the cascade end to end, but its doomed feed holds a
// single item — so `CHUNK = 500` is never exercised past its first slice, and a
// slicing regression would strand every item-state after index 500 with all 634
// unit tests and all eight gates green. `refuseOnError` cannot catch it either:
// rows never included in a `where` produce no per-document errors, they are
// simply never queried. A feed's backlog is unbounded (the poll re-inserts
// everything the publisher still exposes), so multi-chunk is the ordinary case
// for any feed with real history, not an edge case.
//
// Driven against a stubbed `payload` rather than a database, because the property
// under test is "every id reaches a delete", which is about the loop and not
// about Mongo.

type DeleteCall = { collection: string; where: unknown }

const mkPayload = (itemIds: (string | number)[]) => {
  const deletes: DeleteCall[] = []
  const payload = {
    find: vi.fn(async ({ collection }: { collection: string }) => {
      if (collection === 'items') return { docs: itemIds.map((id) => ({ id })) }
      return { docs: [] }
    }),
    delete: vi.fn(async ({ collection, where }: { collection: string; where: unknown }) => {
      deletes.push({ collection, where })
      return { docs: [], errors: [] }
    }),
  } as unknown as Payload
  return { payload, deletes }
}

const run = async (itemIds: (string | number)[], id: string | number = 'feed-1') => {
  const { payload, deletes } = mkPayload(itemIds)
  const req = { payload } as unknown as PayloadRequest
  // The hook's other arguments are unused by this implementation; the cast keeps
  // the test honest about that rather than fabricating a whole hook context.
  await cascadeOnFeedDelete({ id, req } as unknown as Parameters<typeof cascadeOnFeedDelete>[0])
  return deletes
}

const idsSentTo = (deletes: DeleteCall[], collection: string, key: string): unknown[] =>
  deletes
    .filter((d) => d.collection === collection)
    .flatMap((d) => ((d.where as Record<string, { in?: unknown[] }>)?.[key]?.in ?? []) as unknown[])

describe('cascadeOnFeedDelete chunking', () => {
  it('sends EVERY item id to an item-states delete when the list spans several chunks', async () => {
    const ids = Array.from({ length: 1001 }, (_, i) => `item-${i}`)
    const deletes = await run(ids)
    const sent = idsSentTo(deletes, 'item-states', 'item')
    // The union, not the count: a loop that re-sent the first chunk three times
    // would have the right length and cover a third of the ids.
    expect(new Set(sent)).toEqual(new Set(ids))
    expect(sent).toHaveLength(ids.length)
  })

  it('splits them into ceil(n / 500) calls, so no single query carries the whole backlog', async () => {
    const deletes = await run(Array.from({ length: 1001 }, (_, i) => `item-${i}`))
    const calls = deletes.filter((d) => d.collection === 'item-states')
    expect(calls).toHaveLength(3)
    expect(calls.map((c) => ((c.where as { item: { in: unknown[] } }).item.in.length))).toEqual([500, 500, 1])
  })

  it('sends no item-states delete at all for a feed with no items', async () => {
    // An empty `in: []` is a query that matches nothing but still costs a round
    // trip, and some adapters treat it as "match everything" — neither is wanted.
    const deletes = await run([])
    expect(deletes.filter((d) => d.collection === 'item-states')).toHaveLength(0)
  })

  it('still deletes the items and the subscriptions when the feed has no items', async () => {
    // The guard above must not short-circuit the rest of the cascade. Without
    // this, "return early when there are no items" passes the previous test and
    // leaves every subscription dangling — the exact defect the hook exists for.
    const deletes = await run([])
    expect(deletes.map((d) => d.collection)).toEqual(['items', 'subscriptions'])
  })

  it('deletes read state BEFORE the items it points at', async () => {
    // The other order strands them: an item-state whose item is already gone
    // cannot be found by a query keyed on that item's id.
    const deletes = await run(['item-a'])
    const order = deletes.map((d) => d.collection)
    expect(order.indexOf('item-states')).toBeLessThan(order.indexOf('items'))
  })

  it('deletes subscriptions LAST, so an abort leaves a working subscription rather than a lost one', async () => {
    // There is no transaction on this deployment (see the hook's header), so the
    // order IS the safety property. A subscription carries `seededFrom` and a
    // title override, which nothing can reconstruct.
    const deletes = await run(['item-a'])
    expect(deletes[deletes.length - 1]?.collection).toBe('subscriptions')
  })

  it('scopes every delete to the feed being deleted', async () => {
    const deletes = await run(['item-a'], 'feed-xyz')
    for (const d of deletes.filter((x) => x.collection !== 'item-states')) {
      expect(d.where).toEqual({ feed: { equals: 'feed-xyz' } })
    }
  })

  it('refuses the feed delete when a bulk delete reports per-document errors', async () => {
    // `payload.delete` resolves with `{ docs, errors }` rather than rejecting, so
    // without this guard a partial cascade completes silently and the feed goes
    // with it.
    const payload = {
      find: vi.fn(async () => ({ docs: [{ id: 'item-a' }] })),
      delete: vi.fn(async () => ({ docs: [], errors: [{ message: 'locked' }] })),
    } as unknown as Payload
    await expect(
      cascadeOnFeedDelete({ id: 'feed-1', req: { payload } as unknown as PayloadRequest } as unknown as Parameters<
        typeof cascadeOnFeedDelete
      >[0]),
    ).rejects.toThrow(/could not be removed/)
  })

  it('carries numeric ids through unchanged', async () => {
    // Payload ids are `string | number`. Stringifying them here would send ids
    // that match nothing, and every assertion above would still pass.
    const deletes = await run([1, 2, 3], 7)
    expect(idsSentTo(deletes, 'item-states', 'item')).toEqual([1, 2, 3])
  })
})
