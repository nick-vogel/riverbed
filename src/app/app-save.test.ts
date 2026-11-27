import { beforeEach, describe, expect, it, vi } from 'vitest'

// POST /app-save, on the branch that RE-SAVES an item the user already saved.
//
// The route's own header promises that a failed Saves write answers with a 500.
// The update branch stopped keeping that promise when the race recovery was
// factored out: the old `try` wrapped the update too, and its recovery returned
// the documented JSON 500 when the re-find came back empty. There is no outer
// try/catch in this handler, so a save deleted between the find and the update
// escaped the route as an exception instead.
//
// Two rules are pinned here, and they pull against each other:
//
//   * a failed update answers with the documented JSON 500;
//   * the failed update is NOT retried. An update cannot collide with the
//     unique (user, item) index, so a second identical attempt buys nothing and
//     the recovery shape must not creep back onto this branch.
//
// The route is exercised through its real handler, reached at
// `Route.options.server.handlers.POST`, so the test runs the same code the
// server runs. The template renderer, the markdown conversion and the truncation
// are all REAL, so the body this route stores is produced the way production
// produces it.
//
// WHAT THIS CANNOT OBSERVE. There is no test database here, so the Payload
// stand-in below is a MODEL: nothing here proves the unique index exists, that
// the route is mounted at `/app-save`, or that a concurrent double-submit
// behaves. `node scripts/gate-save.mjs` is the covering step for all three.

const update = vi.fn()
const create = vi.fn()
const find = vi.fn()
const findByID = vi.fn()

const payload = { update, create, find, findByID }
const req = { marker: 'req' }
const user = { id: 'u1' }

vi.mock('../lib/appRouteAuth', () => ({
  authenticateAppRoute: vi.fn(async () => ({ payload, user, req })),
}))

// The item-state half of the write order is not under test, but it MUST succeed
// for control to reach the Saves write at all.
const applyItemStateAction = vi.fn(async (..._args: unknown[]) => ({ ok: true as const, doc: { id: 'st1' } }))
vi.mock('./app-items.mark', () => ({
  applyItemStateAction: (...args: unknown[]) => applyItemStateAction(...args),
}))

const ITEM = {
  id: 'i1',
  title: 'An article',
  url: 'https://example.com/a',
  publishedAt: '2026-01-02T00:00:00.000Z',
  // Already extracted, so the route takes no network path and the bounded
  // extractor is never reached.
  extractionStatus: 'ok',
  extractedHtml: '<p>Body text.</p>',
  feed: { title: 'Example' },
}

const EXISTING_SAVE = { id: 'save-1', suggestedFilename: 'frozen-name.md' }

const call = async (): Promise<Response> => {
  const mod = await import('./app-save')
  type PostHandler = (ctx: { request: Request }) => Promise<Response>
  const options = (mod.Route as unknown as { options: { server: { handlers: { POST: PostHandler } } } }).options
  return options.server.handlers.POST({
    request: new Request('https://riverbedfeed.com/app-save', {
      method: 'POST',
      body: JSON.stringify({ itemId: 'i1', why: 'worth keeping' }),
    }),
  })
}

describe('POST /app-save — re-saving an item that already has a save', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    findByID.mockResolvedValue(ITEM)
    find.mockImplementation(async ({ collection }: { collection: string }) =>
      collection === 'saves' ? { docs: [EXISTING_SAVE] } : { docs: [] },
    )
    update.mockResolvedValue({ ...EXISTING_SAVE, renderedMarkdown: 'stored' })
  })

  it('returns the documented 500 when the save is gone between the read and the write', async () => {
    update.mockRejectedValue(new Error('no document found'))

    const res = await call()
    const body = await res.json()

    expect(res.status).toBe(500)
    expect(body).toEqual({ ok: false, error: 'save write failed' })
  })

  it('does not retry the failed update', async () => {
    // An update cannot hit the unique (user, item) index, so re-finding and
    // writing the same patch again is a second doomed write on the request
    // path. This assertion is what stops the race recovery creeping back onto
    // this branch the next time someone reads the create branch beside it.
    update.mockRejectedValue(new Error('no document found'))

    await call()

    expect(update).toHaveBeenCalledTimes(1)
    expect(create).not.toHaveBeenCalled()
  })

  it('answers 200 with the frozen filename when the update succeeds', async () => {
    // The anti-vacuity half: a route that returned the 500 unconditionally would
    // satisfy both assertions above.
    const res = await call()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.save.suggestedFilename).toBe('frozen-name.md')
    expect(update).toHaveBeenCalledTimes(1)
    // The re-save stays inside the caller's own access scope. A save that wrote
    // with `overrideAccess: true` would let one user's re-save reach another
    // user's row by id.
    expect(update.mock.calls[0][0]).toMatchObject({ collection: 'saves', id: 'save-1', overrideAccess: false, req })
  })
})
