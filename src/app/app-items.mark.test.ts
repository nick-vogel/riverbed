import type { Payload, PayloadRequest } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { countingPayload, FOLLOWER, oneItem, STRANGER } from '../test/countingPayload'

// POST /app-items/mark, through its real handler and the real Payload, over the
// in-memory database of `test/countingPayload.ts`. That file says what it leaves unproven.
//
// A mark answers with `readAt` and nothing else, so it reads the item once, to ask
// whether the caller may see it, and never the article stored on it.

let db: Awaited<ReturnType<typeof countingPayload>>
let caller = FOLLOWER

vi.mock('../lib/appRouteAuth', () => ({
  authenticateAppRoute: vi.fn(async (): Promise<{ payload: Payload; user: object; req: PayloadRequest }> => ({
    payload: db.payload,
    user: caller,
    req: await db.as(caller),
  })),
}))

const mark = async (action: string): Promise<Response> => {
  const { Route } = await import('./app-items.mark')
  const { handlers } = (Route.options as unknown as {
    server: { handlers: { POST: (a: { request: Request }) => Promise<Response> } }
  }).server
  const request = new Request('http://localhost/app-items/mark', {
    method: 'POST',
    body: JSON.stringify({ itemId: 'i1', action }),
  })
  return handlers.POST({ request })
}

const states = () => db.rows['item-states']

beforeEach(async () => {
  caller = FOLLOWER
  db = await countingPayload(oneItem())
})

describe('POST /app-items/mark', () => {
  it('reads the item and the state once each for a first mark', async () => {
    const res = await mark('read')

    expect(states()).toEqual([expect.objectContaining({ user: 'follower', item: 'i1', readAt: expect.any(String) })])
    expect(await res.json()).toEqual({ ok: true, state: { readAt: states()[0].readAt } })
    expect(db.reads()).toEqual(['find subscriptions', 'find items', 'find item-states'])
  })

  it('reads the state once more, to update it, for a mark on an existing one', async () => {
    db.rows['item-states'].push({ id: 's1', user: 'follower', item: 'i1', readAt: '2026-01-03T00:00:00.000Z' })

    expect(await (await mark('undo')).json()).toEqual({ ok: true, state: { readAt: null } })
    expect(states()).toEqual([expect.objectContaining({ id: 's1', readAt: null })])
    expect(db.reads()).toEqual(['find subscriptions', 'find items', 'find item-states', 'find item-states'])
  })

  it('loads no related record when it loses the race for a first mark', async () => {
    db.payload.db.create = async () => {
      db.rows['item-states'].push({ id: 'winner', user: 'follower', item: 'i1', readAt: null })
      throw new Error('E11000 duplicate key')
    }

    const res = await mark('read')

    expect(states()).toEqual([expect.objectContaining({ id: 'winner', readAt: expect.any(String) })])
    expect(await res.json()).toEqual({ ok: true, state: { readAt: states()[0].readAt } })
    expect(db.reads().filter((read) => read === 'find items' || read === 'find users')).toEqual(['find items'])
  })

  it('never loads the stored article', async () => {
    await mark('read')
    expect([...db.loaded].filter((field) => field.startsWith('items.'))).toEqual(['items.id'])
  })

  it.each(['read', 'undo', 'unread'])('refuses %s from a reader who does not follow the feed, and writes nothing', async (action) => {
    caller = STRANGER

    const res = await mark(action)

    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ ok: false, error: 'not found' })
    expect(states()).toEqual([])
  })
})
