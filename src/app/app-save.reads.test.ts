import type { Payload, PayloadRequest } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { countingPayload, FOLLOWER, oneItem, STRANGER } from '../test/countingPayload'

// What POST /app-save reads, through its real handler, the real `applyItemStateAction`
// and the real Payload, over the in-memory database of `test/countingPayload.ts`. That
// file says what it leaves unproven. `app-save.test.ts` holds the rules of the save itself.
//
// The item is read three times on purpose, each time as the caller: for the capture, for
// the mark, and in `constrainSaveItem`, whose check the outbox relies on. The feed is read
// once, for the `source` of the capture.

let db: Awaited<ReturnType<typeof countingPayload>>
let caller = FOLLOWER

vi.mock('../lib/appRouteAuth', () => ({
  authenticateAppRoute: vi.fn(async (): Promise<{ payload: Payload; user: object; req: PayloadRequest }> => ({
    payload: db.payload,
    user: caller,
    req: await db.as(caller),
  })),
}))

const save = async (why: string): Promise<Response> => {
  const { Route } = await import('./app-save')
  const { handlers } = (Route.options as unknown as {
    server: { handlers: { POST: (a: { request: Request }) => Promise<Response> } }
  }).server
  const request = new Request('http://localhost/app-save', {
    method: 'POST',
    body: JSON.stringify({ itemId: 'i1', why }),
  })
  return handlers.POST({ request })
}

const tally = () => {
  const totals: Record<string, number> = {}
  for (const read of db.reads()) totals[read] = (totals[read] ?? 0) + 1
  return totals
}

beforeEach(async () => {
  caller = FOLLOWER
  db = await countingPayload(oneItem())
})

describe('POST /app-save', () => {
  it('counts nothing and loads no user for a first save, and still names the feed as the source', async () => {
    const res = await save('worth keeping')

    expect(db.rows.saves).toEqual([
      expect.objectContaining({ user: 'follower', item: 'i1', renderedMarkdown: expect.stringContaining('Example Feed') }),
    ])
    const [{ id, suggestedFilename }] = db.rows.saves
    expect(await res.json()).toEqual({
      ok: true,
      state: { readAt: db.rows['item-states'][0].readAt },
      save: { id, suggestedFilename, usedFallbackTemplate: false },
    })
    expect(tally()).toEqual({
      'find subscriptions': 1,
      'find items': 3,
      'find feeds': 1,
      'find item-states': 1,
      'find capture-templates': 1,
      'find saves': 1,
    })
  })

  it('does the same for a second save of the item', async () => {
    await save('worth keeping')
    db.commands.length = 0

    const res = await save('on second thought')

    expect(db.rows.saves).toEqual([expect.objectContaining({ why: 'on second thought' })])
    expect(await res.json()).toMatchObject({ ok: true, save: { id: db.rows.saves[0].id } })
    expect(tally()).toEqual({
      'find subscriptions': 1,
      'find items': 2,
      'find feeds': 1,
      'find item-states': 2,
      'find capture-templates': 1,
      'find saves': 2,
    })
  })

  it('refuses a reader who does not follow the feed, and writes nothing', async () => {
    caller = STRANGER
    expect((await save('worth keeping')).status).toBe(404)
    expect([...db.rows.saves, ...db.rows['item-states']]).toEqual([])
  })
})
