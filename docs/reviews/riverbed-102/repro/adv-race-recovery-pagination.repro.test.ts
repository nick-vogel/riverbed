import type { Payload, PayloadRequest } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { countingPayload, FOLLOWER, oneItem } from '../../../../src/test/countingPayload'

let db: Awaited<ReturnType<typeof countingPayload>>

vi.mock('../../../../src/lib/appRouteAuth', () => ({
  authenticateAppRoute: vi.fn(async (): Promise<{ payload: Payload; user: object; req: PayloadRequest }> => ({
    payload: db.payload,
    user: FOLLOWER,
    req: await db.as(FOLLOWER),
  })),
}))

beforeEach(async () => {
  db = await countingPayload(oneItem())
})

describe('createOrRecoverFromRace recovery find omits pagination: false', () => {
  it('POST /app-items/mark issues no count query when recovering from a duplicate-key race', async () => {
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
    expect(db.reads().filter((read) => read.startsWith('count '))).toEqual([])
  })

  it('POST /app-save issues no count query when recovering from a duplicate-key race', async () => {
    const create = db.payload.db.create
    db.payload.db.create = async (args) => {
      if (args.collection !== 'saves') return create(args)
      db.rows.saves.push({ id: 'winner', user: 'follower', item: 'i1', why: 'first', suggestedFilename: 'winner.md' })
      throw new Error('E11000 duplicate key')
    }

    const { Route } = await import('../../../../src/app/app-save')
    const { handlers } = (Route.options as unknown as {
      server: { handlers: { POST: (a: { request: Request }) => Promise<Response> } }
    }).server
    const res = await handlers.POST({
      request: new Request('http://localhost/app-save', {
        method: 'POST',
        body: JSON.stringify({ itemId: 'i1', why: 'second' }),
      }),
    })

    expect(res.status).toBe(200)
    expect(db.reads().filter((read) => read.startsWith('count '))).toEqual([])
  })
})
