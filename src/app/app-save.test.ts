import { beforeEach, describe, expect, it, vi } from 'vitest'

import { runArticleJob } from '../lib/articleWorker'
import { fetchPageHtml } from '../lib/feedFetcher'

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
const updateOne = vi.fn()

const payload = { update, create, find, findByID, db: { updateOne } }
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

// Spied, not stubbed: the real worker converts, except where a test needs it to fail.
vi.mock('../lib/articleWorker', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/articleWorker')>()
  return { ...actual, runArticleJob: vi.fn(actual.runArticleJob) }
})

vi.mock('../lib/feedFetcher', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/feedFetcher')>()
  return { ...actual, fetchPageHtml: vi.fn() }
})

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
    // The conversion cache lives in its module.
    vi.resetModules()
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

  it('converts the article on the worker, and stores it', async () => {
    await call()
    expect(vi.mocked(runArticleJob).mock.calls.map(([job]) => job)).toEqual([
      { kind: 'convert', html: ITEM.extractedHtml },
    ])
    expect(vi.mocked(runArticleJob).mock.calls[0][1].owner).toBe(user.id)
    expect(update.mock.calls[0][0].data.renderedMarkdown).toContain('Body text.')
  })

  it('converts a stored article once, however many times it is saved', async () => {
    await call()
    await call()
    expect(runArticleJob).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[1][0].data.renderedMarkdown).toContain('Body text.')
  })

  it.each([true, false])('still saves, and says in the note that the article is missing, when the conversion fails (retryable: %s)', async (retryable) => {
    vi.mocked(runArticleJob).mockResolvedValueOnce({ status: 'failed', reason: 'stopped', retryable })
    const res = await call()

    expect(res.status).toBe(200)
    const { renderedMarkdown } = update.mock.calls[0][0].data
    expect(renderedMarkdown).toContain('worth keeping')
    expect(renderedMarkdown).not.toContain('Body text.')
    expect(renderedMarkdown).toContain('extraction: failed')
    expect(renderedMarkdown).toContain(`[This article could not be converted. Full article at ${ITEM.url}]`)
  })
})

describe('POST /app-save: an article that could not be extracted at save time', () => {
  const itemWrites = () =>
    [...update.mock.calls, ...updateOne.mock.calls].filter(([args]) => args.collection === 'items').map(([args]) => args.data)

  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    findByID.mockResolvedValue({ ...ITEM, extractionStatus: 'none', extractedHtml: null })
    find.mockResolvedValue({ docs: [] })
    create.mockImplementation(async ({ data }: { data: object }) => ({ ...data, id: 'save-1' }))
    update.mockResolvedValue(EXISTING_SAVE)
    vi.mocked(fetchPageHtml).mockResolvedValue({ html: 'the page', finalUrl: ITEM.url })
  })

  it('marks a new save for another try, and writes nothing to the shared item, when the server was busy', async () => {
    vi.mocked(runArticleJob).mockResolvedValueOnce({ status: 'failed', reason: 'busy', retryable: true })
    expect((await call()).status).toBe(200)
    expect(create.mock.calls[0][0].data.articlePending).toBe(true)
    expect(itemWrites()).toEqual([])
  })

  it('marks the save, and writes nothing to the shared item, when the site refuses for now', async () => {
    vi.mocked(fetchPageHtml).mockResolvedValue({ error: 'HTTP 503', status: 503 })
    expect((await call()).status).toBe(200)
    expect(create.mock.calls[0][0].data).toMatchObject({ articlePending: true, refusedPolls: 0 })
    expect(itemWrites()).toEqual([])
  })

  it('marks a re-save the same way', async () => {
    find.mockImplementation(async ({ collection }: { collection: string }) => ({
      docs: collection === 'saves' ? [EXISTING_SAVE] : [],
    }))
    vi.mocked(runArticleJob).mockResolvedValueOnce({ status: 'failed', reason: 'busy', retryable: true })
    expect((await call()).status).toBe(200)
    expect(update.mock.calls[0][0]).toMatchObject({ collection: 'saves', data: { articlePending: true } })
  })

  it('stores the failure and does not mark the save when the page itself cannot be extracted', async () => {
    vi.mocked(runArticleJob).mockResolvedValueOnce({ status: 'failed', reason: 'timed out', retryable: false })
    expect((await call()).status).toBe(200)
    expect(create.mock.calls[0][0].data.articlePending).toBe(false)
    expect(itemWrites()).toEqual([expect.objectContaining({ extractionStatus: 'failed' })])
  })

  it('leaves its conversion where the outbox looks for it, under the time that was stored', async () => {
    const extractedAt = '2026-01-03T00:00:00.000Z'
    vi.mocked(runArticleJob).mockResolvedValueOnce({ status: 'ok', output: '<p>The article.</p>' })
    update.mockImplementation(async ({ data }: { data: object }) => ({ ...data, id: 'i1', extractedAt }))
    await call()
    const { getConvertedMarkdown } = await import('../lib/conversionCache')
    vi.mocked(runArticleJob).mockClear()

    expect(await getConvertedMarkdown('i1', extractedAt, '<p>The article.</p>', 'u1')).toContain('The article.')
    expect(runArticleJob).not.toHaveBeenCalled()
  })

  it('marks the save when it has the article and could not store it on the item', async () => {
    vi.mocked(runArticleJob).mockResolvedValueOnce({ status: 'ok', output: '<p>The article.</p>' })
    update.mockRejectedValue(new Error('database away'))
    expect((await call()).status).toBe(200)
    expect(create.mock.calls[0][0].data).toMatchObject({
      articlePending: false,
      articleMarkdown: expect.stringContaining('The article.'),
      renderedMarkdown: expect.stringContaining('The article.'),
    })
  })

  it('does not mark a save when the page cannot be extracted and that could not be stored either', async () => {
    vi.mocked(runArticleJob).mockResolvedValueOnce({ status: 'failed', reason: 'timed out', retryable: false })
    updateOne.mockRejectedValueOnce(new Error('database away'))
    expect((await call()).status).toBe(200)
    expect(create.mock.calls[0][0].data.articlePending).toBe(false)
  })
})

describe('POST /app-save: a re-save of a save that holds its own article', () => {
  const HELD = 'The article we hold.'
  const saved = () => update.mock.calls.map(([args]) => args).find(({ collection }) => collection === 'saves')?.data
  const itemHas = (more: object) => findByID.mockResolvedValue({ ...ITEM, ...more })

  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    updateOne.mockReset()
    find.mockImplementation(async ({ collection }: { collection: string }) => ({
      docs: collection === 'saves' ? [{ ...EXISTING_SAVE, articleMarkdown: HELD }] : [],
    }))
    update.mockImplementation(async ({ data }: { data: object }) => ({ ...EXISTING_SAVE, ...data }))
  })

  it.each([
    ['the page is gone', () => {
      itemHas({ extractionStatus: 'none', extractedHtml: null })
      vi.mocked(fetchPageHtml).mockResolvedValue({ error: 'HTTP 404', status: 404 })
    }],
    ['the stored article cannot be converted', () => {
      itemHas({})
      vi.mocked(runArticleJob).mockResolvedValueOnce({ status: 'failed', reason: 'timed out', retryable: false })
    }],
    ['the stored page converts to nothing', () => itemHas({ extractedHtml: '<img src="a.png">' })],
  ])('keeps that article in the snapshot when %s', async (_name, arrange) => {
    arrange()
    expect((await call()).status).toBe(200)
    expect(saved().renderedMarkdown).toContain(HELD)
    expect(saved().renderedMarkdown).toContain('extraction: ok')
    expect(saved().renderedMarkdown).toContain('worth keeping')
    expect(saved().articleMarkdown).toBe(HELD)
  })

  it('puts the stored article in the snapshot when that one converts', async () => {
    itemHas({})
    await call()
    expect(saved().renderedMarkdown).toContain('Body text.')
    expect(saved().renderedMarkdown).not.toContain(HELD)
  })
})
