import { beforeEach, describe, expect, it, vi } from 'vitest'

import { warmArticleWorker } from '../lib/articleWorker'
import { extractArticle } from '../lib/extraction'

// POST /app-items/:id/open, through its real handler.
//
// WHAT THIS CANNOT OBSERVE. Payload is a stand-in, so nothing here proves who may open
// an item, or what the row holds after the write. `scripts/gate-extraction.mjs` does.

const findByID = vi.fn()
const update = vi.fn()
const updateOne = vi.fn()
vi.mock('../lib/appRouteAuth', () => ({
  authenticateAppRoute: vi.fn(async () => ({ payload: { findByID, update, db: { updateOne } }, user: { id: 'u1' }, req: {} })),
}))
vi.mock('../lib/extraction', () => ({ extractArticle: vi.fn() }))
vi.mock('../lib/articleWorker', () => ({ warmArticleWorker: vi.fn() }))

const open = async () => {
  const mod = await import('./app-items.$id.open')
  type PostHandler = (ctx: { request: Request; params: { id: string } }) => Promise<Response>
  const options = (mod.Route as unknown as { options: { server: { handlers: { POST: PostHandler } } } }).options
  const request = new Request('https://riverbedfeed.com/app-items/i1/open', { method: 'POST' })
  return (await options.server.handlers.POST({ request, params: { id: 'i1' } })).json()
}

describe('POST /app-items/:id/open: an extraction that failed', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    findByID.mockResolvedValue({ id: 'i1', url: 'https://example.com/a', extractionStatus: 'none' })
  })

  it('writes nothing to the shared item when the server was busy', async () => {
    vi.mocked(extractArticle).mockResolvedValue({ status: 'failed', reason: 'busy', retryable: true })
    expect(await open()).toMatchObject({ ok: true, status: 'failed' })
    expect(update).not.toHaveBeenCalled()
    expect(updateOne).not.toHaveBeenCalled()
  })

  it('stores the failure when the page itself cannot be extracted', async () => {
    vi.mocked(extractArticle).mockResolvedValue({ status: 'failed', reason: 'timed out', retryable: false })
    expect(await open()).toMatchObject({ ok: true, status: 'failed' })
    expect(updateOne.mock.calls[0][0].data.extractionStatus).toBe('failed')
  })

  // The list holds only the start of a long summary, so this answer is where the
  // sheet gets the rest.
  describe('answers with the whole summary', () => {
    const summary = 'word '.repeat(4000) + 'THE END'

    it.each([
      ['the page cannot be extracted', { status: 'failed', reason: 'timed out', retryable: false }],
      ['the server was busy', { status: 'failed', reason: 'busy', retryable: true }],
    ] as const)('when %s', async (_name, result) => {
      findByID.mockResolvedValue({ id: 'i1', url: 'https://example.com/a', extractionStatus: 'none', summary })
      vi.mocked(extractArticle).mockResolvedValue(result)
      expect(await open()).toMatchObject({ ok: true, status: 'failed', summary })
    })

    it('when the item has no URL to extract', async () => {
      findByID.mockResolvedValue({ id: 'i1', url: null, extractionStatus: 'none', summary })
      expect(await open()).toMatchObject({ ok: true, status: 'failed', summary })
      expect(extractArticle).not.toHaveBeenCalled()
    })
  })
})

describe('POST /app-items/:id/open: the worker is warmed while the page downloads', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(extractArticle).mockResolvedValue({ status: 'failed', reason: 'busy', retryable: true })
  })

  it('warms it once, before it asks for the page', async () => {
    findByID.mockResolvedValue({ id: 'i1', url: 'https://example.com/a', extractionStatus: 'none' })
    await open()
    expect(warmArticleWorker).toHaveBeenCalledTimes(1)
    const [warmed] = vi.mocked(warmArticleWorker).mock.invocationCallOrder
    expect(warmed).toBeLessThan(vi.mocked(extractArticle).mock.invocationCallOrder[0])
  })

  it.each([
    ['whose article is stored', { url: 'https://example.com/a', extractionStatus: 'ok', extractedHtml: '<p>x</p>' }],
    ['with no address', { url: null, extractionStatus: 'none' }],
  ])('leaves it alone for an item %s', async (_name, item) => {
    findByID.mockResolvedValue({ id: 'i1', ...item })
    await open()
    expect(warmArticleWorker).not.toHaveBeenCalled()
  })

  it('leaves it alone for an item the reader cannot see', async () => {
    findByID.mockRejectedValue(new Error('not found'))
    await open()
    expect(warmArticleWorker).not.toHaveBeenCalled()
  })
})
