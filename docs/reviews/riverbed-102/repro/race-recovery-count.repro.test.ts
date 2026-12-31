import type { Payload, PayloadRequest } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import { countingPayload, FOLLOWER, oneItem } from '../../../../src/test/countingPayload'

let db: Awaited<ReturnType<typeof countingPayload>>

vi.mock('../../../../src/lib/appRouteAuth', () => ({
  authenticateAppRoute: vi.fn(async (): Promise<{ payload: Payload; user: object; req: PayloadRequest }> => ({
    payload: db.payload,
    user: FOLLOWER,
    req: await db.as(FOLLOWER),
  })),
}))

describe('repro: createOrRecoverFromRace recovery find still counts', () => {
  it('emits no count query when POST /app-items/mark recovers from a create collision', async () => {
    db = await countingPayload(oneItem())
    db.payload.db.create = async () => {
      db.rows['item-states'].push({ id: 'winner', user: 'follower', item: 'i1', readAt: null })
      throw new Error('E11000 duplicate key')
    }

    const { Route } = await import('../../../../src/app/app-items.mark')
    const { handlers } = (Route.options as unknown as {
      server: { handlers: { POST: (a: { request: Request }) => Promise<Response> } }
    }).server
    const res = await handlers.POST({
      request: new Request('http://localhost/app-items/mark', {
        method: 'POST',
        body: JSON.stringify({ itemId: 'i1', action: 'read' }),
      }),
    })

    expect(res.status).toBe(200)
    expect(db.reads()).not.toContain('count item-states')
  })
})
