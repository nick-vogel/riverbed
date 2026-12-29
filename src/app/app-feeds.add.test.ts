import { beforeEach, describe, expect, it, vi } from 'vitest'

import { FEED_URL_MAX } from '../lib/feedUrlLimit'

// POST /app-feeds/add, on the length of the address. The route is exercised through
// its real handler.
//
// WHAT THIS CANNOT OBSERVE. Payload and the job trigger are stand-ins, so nothing here
// proves that the route is mounted, that an add creates a real row or that the job runs.
// `scripts/gate-feeds-add.mjs` covers all three, through the add end to end.

const create = vi.fn(async (_args: unknown) => ({ id: 'add-1' }))
vi.mock('../lib/appRouteAuth', () => ({
  authenticateAppRoute: vi.fn(async () => ({ payload: { create }, user: { id: 'u1' }, req: {} })),
}))
const triggerJobNow = vi.fn(async (..._args: unknown[]) => {})
vi.mock('../lib/jobTasks', () => ({ triggerJobNow: (...args: unknown[]) => triggerJobNow(...args) }))

const add = async (url: string): Promise<Response> => {
  const mod = await import('./app-feeds.add')
  type PostHandler = (ctx: { request: Request }) => Promise<Response>
  const options = (mod.Route as unknown as { options: { server: { handlers: { POST: PostHandler } } } }).options
  return options.server.handlers.POST({
    request: new Request('https://riverbedfeed.com/app-feeds/add', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  })
}

const addressOf = (length: number) => 'https://example.com/'.padEnd(length, 'a')

describe('POST /app-feeds/add: the address has a length limit', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('sets the limit at 2,048 characters', () => {
    expect(FEED_URL_MAX).toBe(2_048)
  })

  it('refuses a longer address with a 400, before it stores or queues anything', async () => {
    const res = await add(addressOf(FEED_URL_MAX + 1))

    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      ok: false,
      error: 'That feed address is too long. The limit is 2,048 characters.',
    })
    // The fetch, the address guard and the host's rate limit are all in the job.
    expect(create).not.toHaveBeenCalled()
    expect(triggerJobNow).not.toHaveBeenCalled()
  })

  it('accepts an address of exactly the limit', async () => {
    const res = await add(addressOf(FEED_URL_MAX))

    expect(res.status).toBe(200)
    expect(create).toHaveBeenCalledTimes(1)
    expect(triggerJobNow).toHaveBeenCalledTimes(1)
  })
})
