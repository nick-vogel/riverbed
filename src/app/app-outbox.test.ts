import { beforeEach, describe, expect, it, vi } from 'vitest'

import { type ArticleJob, runArticleJob } from '../lib/articleWorker'
import { EXTRACTION_BUDGET_MS } from '../lib/boundedExtraction'
import { fetchPageHtml } from '../lib/feedFetcher'
import { FEED_URL_MAX } from '../lib/feedUrlLimit'

// GET /app-outbox, on an article that cannot be extracted or converted at the moment of
// the poll. The route is exercised through its real handler.
//
// WHAT THIS CANNOT OBSERVE. Payload is a stand-in, so nothing here proves the access
// rules, the paging, or that `articlePending` is stored and cleared in a real row.
// `scripts/gate-outbox-render.mjs` covers all three.

const find = vi.fn()
const update = vi.fn()
const findByID = vi.fn()
const updateOne = vi.fn()
vi.mock('../lib/outboxAuth', () => ({
  authenticateOutboxToken: vi.fn(async () => ({ payload: { find, update, findByID, db: { updateOne } }, user: { id: 'u1' }, req: {} })),
}))
vi.mock('../lib/feedFetcher', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/feedFetcher')>()
  return { ...actual, fetchPageHtml: vi.fn() }
})
// Spied, not stubbed: the real worker converts, except where a test needs it to fail.
vi.mock('../lib/articleWorker', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/articleWorker')>()
  return { ...actual, runArticleJob: vi.fn(actual.runArticleJob) }
})

const save = (n: number) => ({
  id: `save-${n}`,
  item: `item-${n}`,
  why: 'worth keeping',
  renderedMarkdown: `snapshot ${n}`,
  suggestedFilename: `file-${n}.md`,
  createdAt: '2026-01-02T00:00:00.000Z',
})
const htmlOf = (job: ArticleJob) => ('html' in job ? job.html : '')

const item = (n: number) => ({
  id: `item-${n}`,
  title: `Article ${n}`,
  url: `https://example.com/${n}`,
  extractionStatus: 'ok',
  extractedAt: '2026-01-01T00:00:00.000Z',
  extractedHtml: `<p>Body ${n}.</p>`,
})

const poll = async () => {
  const mod = await import('./app-outbox')
  type GetHandler = (ctx: { request: Request }) => Promise<Response>
  const options = (mod.Route as unknown as { options: { server: { handlers: { GET: GetHandler } } } }).options
  const res = await options.server.handlers.GET({ request: new Request('https://riverbedfeed.com/app-outbox') })
  const body = (await res.json()) as { items: Array<{ id: string; renderedMarkdown: string }> }
  return { status: res.status, items: body.items }
}

describe('GET /app-outbox: a conversion that is stopped', () => {
  beforeEach(() => {
    vi.resetModules()
    find.mockImplementation(async ({ collection }: { collection: string }) => {
      if (collection === 'saves') return { docs: [save(1), save(2), save(3)] }
      if (collection === 'items') return { docs: [item(1), item(2), item(3)] }
      return { docs: [] }
    })
  })

  it('serves the stored snapshot for that entry, and renders the others in order', async () => {
    vi.mocked(runArticleJob).mockImplementation(async (job) =>
      htmlOf(job).includes('Body 2')
        ? { status: 'failed', reason: 'timed out', retryable: false }
        : { status: 'ok', output: htmlOf(job).replace(/<\/?p>/g, '') },
    )
    const { status, items } = await poll()

    expect(status).toBe(200)
    expect(items.map((entry) => entry.id)).toEqual(['save-1', 'save-2', 'save-3'])
    expect(items[0].renderedMarkdown).toContain('Body 1.')
    expect(items[1].renderedMarkdown).toBe('snapshot 2')
    expect(items[2].renderedMarkdown).toContain('Body 3.')
  })

  it('leaves an entry out while no worker is free, and delivers it with its article on the next poll', async () => {
    let busy = true
    vi.mocked(runArticleJob).mockImplementation(async (job) =>
      busy && htmlOf(job).includes('Body 2')
        ? { status: 'failed', reason: 'no worker was free in time', retryable: true }
        : { status: 'ok', output: htmlOf(job).replace(/<\/?p>/g, '') },
    )
    const first = await poll()
    busy = false
    const second = await poll()

    expect(first.status).toBe(200)
    expect(first.items.map((entry) => entry.id)).toEqual(['save-1', 'save-3'])
    expect(second.items.map((entry) => entry.id)).toEqual(['save-1', 'save-2', 'save-3'])
    expect(second.items[1].renderedMarkdown).toContain('Body 2.')
  })

  it('answers 200 with an empty list when no entry could be converted yet', async () => {
    vi.mocked(runArticleJob).mockResolvedValue({
      status: 'failed',
      reason: 'no worker was free in time',
      retryable: true,
    })
    expect(await poll()).toEqual({ status: 200, items: [] })
  })

  it('converts one article at a time, so a page never waits on itself for a worker', async () => {
    let running = 0
    let most = 0
    vi.mocked(runArticleJob).mockImplementation(async () => {
      running += 1
      most = Math.max(most, running)
      await new Promise((resolve) => setTimeout(resolve, 5))
      running -= 1
      return { status: 'ok', output: 'text' }
    })
    await poll()
    expect(most).toBe(1)
    expect(vi.mocked(runArticleJob).mock.lastCall?.[1].owner).toBe('u1')
  })

  it('lets other work run between two entries when every answer is kept', async () => {
    const ids = Array.from({ length: 30 }, (_, n) => n)
    find.mockImplementation(async ({ collection }: { collection: string }) => ({
      docs: collection === 'saves' ? ids.map(save) : collection === 'items' ? ids.map(item) : [],
    }))
    vi.mocked(runArticleJob).mockResolvedValue({ status: 'ok', output: 'text' })
    await poll()

    let turns = 0
    let isOver = false
    const count = (): void => {
      if (isOver) return
      turns += 1
      setImmediate(count)
    }
    setImmediate(count)
    const { items } = await poll()
    isOver = true
    expect(items.map((entry) => entry.id)).toEqual(ids.map((n) => `save-${n}`))
    expect(turns).toBeGreaterThanOrEqual(ids.length)
  })
})

describe('GET /app-outbox: code that a reader of the note may not take as code', () => {
  type Rows = { saves: object[]; items: object[]; template?: string }
  const serve = ({ saves, items, template = '{{content}}' }: Rows) =>
    find.mockImplementation(async ({ collection }: { collection: string }) => {
      if (collection === 'saves') return { docs: saves }
      if (collection === 'items') return { docs: items }
      return { docs: collection === 'capture-templates' ? [{ body: template }] : [] }
    })
  const notes = async () => (await poll()).items.map((entry) => entry.renderedMarkdown)
  const HTML = '<p>b <code>c* &lt;i&gt;</code></p>'

  beforeEach(async () => {
    vi.resetModules()
    const { runArticleJob: run } = await vi.importActual<typeof import('../lib/articleWorker')>('../lib/articleWorker')
    vi.mocked(runArticleJob).mockReset().mockImplementation(run)
  })

  it('goes out as code, or as words where the template leaves something open', async () => {
    serve({ saves: [save(1)], items: [{ ...item(1), extractedHtml: HTML }] })
    expect(await notes()).toEqual(['b `c* <i>`'])
    serve({ saves: [save(1)], items: [{ ...item(1), extractedHtml: HTML }], template: '*a {{content}}' })
    expect(await notes()).toEqual(['*a b c\\* &lt;i>'])
  })

  it('leaves a tag of the template as it is', async () => {
    serve({ saves: [save(1)], items: [{ ...item(1), extractedHtml: HTML }], template: '<b>x</b>\n\n{{content}}' })
    expect(await notes()).toEqual(['<b>x</b>\n\nb `c* <i>`'])
  })

  it('has the title, the feed name and the address as words, with an article and with none', async () => {
    const values = { title: 'C* <b>', url: 'https://example.com/a_b', feed: 'feed-1' }
    const template = '{{title}} {{url}} `d* <i>`\n\n{{source}}\n\n{{content}}'
    const settled = 'C&#42; &#60;b&#62; https://example.com/a%5Fb `d* <i>`\n\n&#91;x&#93;(data:a)'
    const rows = async (given: object) => {
      serve({ saves: [save(1)], items: [{ ...item(1), ...values, ...given }], template })
      const others = find.getMockImplementation()
      find.mockImplementation(async (query: { collection: string }) =>
        query.collection === 'feeds' ? { docs: [{ id: 'feed-1', title: '[x](data:a)' }] } : others?.(query),
      )
      return notes()
    }
    expect(await rows({ extractedHtml: HTML })).toEqual([`${settled}\n\nb \`c* <i>\``])
    expect(await rows({ extractionStatus: 'none', extractedHtml: null })).toEqual([`${settled}\n\n`])
  })

  it('writes out a tag that the title put in a snapshot from an earlier release, where the template has none', async () => {
    vi.mocked(runArticleJob).mockResolvedValueOnce({ status: 'failed', reason: 'timed out', retryable: false })
    serve({
      saves: [{ ...save(1), renderedMarkdown: '# a <b>\n\nbody' }],
      items: [{ ...item(1), title: 'a <b>', extractedHtml: HTML }],
      template: '# {{title}}\n\n{{content}}',
    })
    expect(await notes()).toEqual(['# a &lt;b>\n\nbody'])
  })

  it('reads a snapshot from an earlier release before it goes out', async () => {
    const old = { ...save(1), renderedMarkdown: '<b>x</b>\n\nhttps://example.com/`<i>`' }
    serve({ saves: [old], items: [] })
    expect(await notes()).toEqual(['&lt;b>x&lt;/b>\n\nhttps://example.com/`&lt;i>`'])
    serve({ saves: [{ ...old, renderedMarkdown: '<b>x</b>\n\nb `c`' }], items: [], template: '<b>x</b>\n\n{{content}}' })
    expect(await notes()).toEqual(['<b>x</b>\n\nb `c`'])
    serve({ saves: [{ ...old, renderedMarkdown: 'a\n\nb `<i>`' }], items: [], template: 'a\n\n{{content}}' })
    expect(await notes()).toEqual(['a\n\nb `&lt;i>`'])
  })

  it('reads the copy of an article that a save kept before it goes out', async () => {
    const kept = { ...save(1), articleMarkdown: 'b `c* <i>`' }
    const bare = { ...item(1), extractionStatus: 'none', extractedHtml: null }
    serve({ saves: [kept], items: [bare] })
    expect(await notes()).toEqual(['b `c* <i>`'])
    serve({ saves: [kept], items: [bare], template: '*a {{content}}' })
    expect(await notes()).toEqual(['*a b `c* &lt;i>`'])
  })

  it('goes out from the snapshot or the kept copy, made safe, when its conversion was stopped', async () => {
    const { runArticleJob: run } = await vi.importActual<typeof import('../lib/articleWorker')>('../lib/articleWorker')
    vi.mocked(runArticleJob).mockImplementation(async (job, options) =>
      job.kind === 'convert' ? { status: 'failed', reason: 'timed out', retryable: false } : run(job, options),
    )
    const old = { ...save(1), renderedMarkdown: 'old <i>' }
    serve({ saves: [old], items: [{ ...item(1), extractedHtml: HTML }] })
    expect(await notes()).toEqual(['old &lt;i>'])
    serve({ saves: [{ ...old, articleMarkdown: 'kept `c* <i>`' }], items: [{ ...item(1), extractedHtml: HTML }], template: '*a {{content}}' })
    expect(await notes()).toEqual(['*a kept `c* &lt;i>`'])
  })

  it('waits while no worker is free to look, and goes out as words when the look cannot finish', async () => {
    const { runArticleJob: run } = await vi.importActual<typeof import('../lib/articleWorker')>('../lib/articleWorker')
    let retryable = true
    vi.mocked(runArticleJob).mockImplementation(async (job, options) =>
      job.kind === 'check' ? { status: 'failed', reason: 'no', retryable } : run(job, options),
    )
    serve({ saves: [save(1)], items: [{ ...item(1), extractedHtml: HTML }] })
    expect(await notes()).toEqual([])
    retryable = false
    expect(await notes()).toEqual(['b c\\* &lt;i>'])
  })
})

describe('GET /app-outbox: a save that still waits for its article', () => {
  type Row = Record<string, unknown> & { id: string }
  const rows: { saves: Row[]; items: Row[] } = { saves: [], items: [] }
  const BUSY = { status: 'failed', reason: 'no worker was free in time', retryable: true } as const
  const STOPPED = { status: 'failed', reason: 'timed out', retryable: false } as const

  /** Extraction answers `extracted`, and a conversion always works. */
  const extractionAnswers = (extracted: Awaited<ReturnType<typeof runArticleJob>>) =>
    vi.mocked(runArticleJob).mockImplementation(async (job) =>
      job.kind === 'extract' ? extracted : { status: 'ok', output: htmlOf(job).replace(/<\/?p>/g, '') },
    )

  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    rows.saves = [{ ...save(1), articlePending: true }]
    rows.items = [{ ...item(1), extractionStatus: 'none', extractedHtml: null, extractedAt: null }]
    find.mockImplementation(async ({ collection }: { collection: 'saves' | 'items' }) => ({
      docs: (rows[collection] ?? []).map((row) => ({ ...row })),
    }))
    update.mockImplementation(async ({ collection, id, data }: { collection: 'saves' | 'items'; id: string; data: object }) =>
      Object.assign(rows[collection].find((row) => row.id === id) ?? {}, data),
    )
    findByID.mockImplementation(async ({ id }: { id: string }) => ({ ...rows.items.find((row) => row.id === id) }))
    // Holds the one condition the route relies on. A real Mongo reads it in the gate.
    updateOne.mockImplementation(async ({ where, data }: { where: { and: unknown[] }; data: object }) => {
      const row = rows.items.find(({ id }) => JSON.stringify(where.and[0]) === JSON.stringify({ id: { equals: id } }))
      expect(where.and.slice(1)).toEqual([{ extractionStatus: { not_equals: 'ok' } }])
      if (row && row.extractionStatus !== 'ok') Object.assign(row, data)
    })
    vi.mocked(fetchPageHtml).mockImplementation(async (url) => ({ html: 'the page', finalUrl: url }))
  })

  it('stays pending while the server is busy, and arrives with its article once it is not', async () => {
    extractionAnswers(BUSY)
    expect(await poll()).toEqual({ status: 200, items: [] })
    expect(rows.items[0].extractionStatus).toBe('none')
    expect(rows.saves[0].articlePending).toBe(true)

    extractionAnswers({ status: 'ok', output: '<p>The article.</p>' })
    const { items } = await poll()
    expect(items.map((entry) => entry.id)).toEqual(['save-1'])
    expect(items[0].renderedMarkdown).toContain('The article.')
    expect(items[0].renderedMarkdown).toContain('extraction: ok')
    expect(rows.items[0]).toMatchObject({ extractionStatus: 'ok', extractedHtml: '<p>The article.</p>' })
    expect(rows.saves[0].articlePending).toBe(false)
  })

  it('is delivered without its article when the page itself cannot be extracted, and is not tried again', async () => {
    extractionAnswers(STOPPED)
    const first = await poll()
    const second = await poll()

    expect(first.items[0].renderedMarkdown).toContain('extraction: failed')
    expect(second).toEqual(first)
    expect(rows.items[0].extractionStatus).toBe('failed')
    expect(fetchPageHtml).toHaveBeenCalledTimes(1)
  })

  it('arrives with the article that another reader stored while this try failed', async () => {
    vi.mocked(fetchPageHtml).mockImplementation(async () => {
      Object.assign(rows.items[0], { extractionStatus: 'ok', extractedHtml: '<p>Stored meanwhile.</p>', extractedAt: '2026-01-03T00:00:00.000Z' })
      return { error: 'HTTP 404' }
    })
    extractionAnswers(BUSY)
    const { items } = await poll()

    expect(items[0].renderedMarkdown).toContain('Stored meanwhile.')
    expect(items[0].renderedMarkdown).toContain('extraction: ok')
    expect(rows.items[0].extractedHtml).toBe('<p>Stored meanwhile.</p>')
  })

  it('converts the article that a poll extracted once, however many polls follow', async () => {
    const store = update.getMockImplementation()
    update.mockImplementation(async (args: object) => {
      // A write takes a moment, so a time taken after it is not the time that was stored.
      await new Promise((resolve) => setTimeout(resolve, 5))
      return store?.(args)
    })
    extractionAnswers({ status: 'ok', output: '<p>The article.</p>' })
    const first = await poll()
    const second = await poll()

    expect(second).toEqual(first)
    expect(vi.mocked(runArticleJob).mock.calls.filter(([job]) => job.kind === 'convert')).toHaveLength(1)
  })

  it('is delivered without its article when the page does not arrive within the budget', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort())
    vi.mocked(fetchPageHtml).mockImplementation(async (url, _scope, deps) =>
      deps?.signal?.aborted ? { error: 'aborted' } : { html: 'the page', finalUrl: url },
    )
    extractionAnswers({ status: 'ok', output: '<p>The article.</p>' })
    const { items } = await poll()
    const limits = timeout.mock.calls
    timeout.mockRestore()

    expect(limits).toEqual([[EXTRACTION_BUDGET_MS]])
    expect(items[0].renderedMarkdown).toContain('extraction: failed')
  })

  it('does not make the rest of the page wait: after one busy answer, only the waiting entries are left out', async () => {
    rows.saves = [{ ...save(1), articlePending: true }, { ...save(2), articlePending: true }, save(3), save(4)]
    const unextracted = { extractionStatus: 'none', extractedHtml: null }
    rows.items = [{ ...item(1), ...unextracted }, { ...item(2), ...unextracted }, { ...item(3), ...unextracted }, item(4)]
    extractionAnswers(BUSY)
    const { items } = await poll()

    expect(items.map((entry) => entry.id)).toEqual(['save-3', 'save-4'])
    expect(items[0].renderedMarkdown).toContain('extraction: none')
    expect(fetchPageHtml).toHaveBeenCalledTimes(1)
  })

  it('still delivers the article when it cannot be stored, and keeps the mark for the next poll', async () => {
    const store = update.getMockImplementation()
    update.mockImplementation(async (args: { collection: string }) => {
      if (args.collection === 'items') throw new Error('database away')
      return store?.(args)
    })
    extractionAnswers({ status: 'ok', output: '<p>The article.</p>' })
    const { status, items } = await poll()

    expect(status).toBe(200)
    expect(items[0].renderedMarkdown).toContain('The article.')
    expect(rows.saves[0].articlePending).toBe(true)
  })

  describe('whose site refuses for now', () => {
    const refuse = () => vi.mocked(fetchPageHtml).mockResolvedValue({ error: 'HTTP 503', status: 503 })

    it('stays pending, and arrives with its article once the site answers', async () => {
      refuse()
      expect((await poll()).items).toEqual([])
      expect(rows.saves[0]).toMatchObject({ articlePending: true, refusedPolls: 1 })
      expect(rows.items[0].extractionStatus).toBe('none')

      vi.mocked(fetchPageHtml).mockImplementation(async (url) => ({ html: 'the page', finalUrl: url }))
      extractionAnswers({ status: 'ok', output: '<p>The article.</p>' })
      expect((await poll()).items[0].renderedMarkdown).toContain('The article.')
    })

    it('is delivered without its article after a limited number of polls, and is not tried again', async () => {
      refuse()
      const delivered: number[] = []
      for (let n = 1; n <= 7; n += 1) if ((await poll()).items.length > 0) delivered.push(n)

      expect(delivered).toEqual([5, 6, 7])
      expect(fetchPageHtml).toHaveBeenCalledTimes(5)
      expect(rows.saves[0].articlePending).toBe(false)
      expect(rows.items[0].extractionStatus).toBe('failed')
    })

    it('does not use up its polls while the server itself is busy', async () => {
      extractionAnswers(BUSY)
      for (let n = 1; n <= 7; n += 1) expect((await poll()).items).toEqual([])
      expect(rows.saves[0].refusedPolls ?? 0).toBe(0)
    })

    it('does not hold back a waiting entry of another site', async () => {
      rows.saves.push({ ...save(2), articlePending: true })
      rows.items.push({ ...item(2), url: 'https://other.example/2', extractionStatus: 'none', extractedHtml: null })
      vi.mocked(fetchPageHtml).mockImplementation(async (url) =>
        url.endsWith('/1') ? { error: 'HTTP 429', status: 429 } : { html: 'the page', finalUrl: url },
      )
      extractionAnswers({ status: 'ok', output: '<p>The article.</p>' })
      expect((await poll()).items.map((entry) => entry.id)).toEqual(['save-2'])
    })

    describe('through a redirect', () => {
      const unextracted = { extractionStatus: 'none', extractedHtml: null, extractedAt: null }
      const wait = (...urls: string[]) => {
        rows.saves = urls.map((_, n) => ({ ...save(n + 1), articlePending: true }))
        rows.items = urls.map((url, n) => ({ ...item(n + 1), ...unextracted, url }))
        extractionAnswers({ status: 'ok', output: '<p>The article.</p>' })
      }
      /** Each address answers from where it redirects to, and `down` hosts answer 429. */
      const redirects = (targets: Record<string, string>) =>
        vi.mocked(fetchPageHtml).mockImplementation(async (url) => {
          const finalUrl = targets[url] ?? url
          return new URL(finalUrl).hostname.endsWith('down.example')
            ? { error: 'HTTP 429', status: 429, finalUrl }
            : { html: 'the page', finalUrl }
        })

      it('does not hold back, or count against, a capture that only shares the redirect address', async () => {
        wait('https://links.example/1', 'https://links.example/2')
        redirects({ 'https://links.example/1': 'https://down.example/1', 'https://links.example/2': 'https://up.example/2' })

        expect((await poll()).items.map((entry) => entry.id)).toEqual(['save-2'])
        expect(rows.saves[0].refusedPolls).toBe(1)
        expect(rows.saves[1].refusedPolls ?? 0).toBe(0)
      })

      it('holds back a capture that links straight to the site that refused', async () => {
        wait('https://links.example/1', 'https://down.example/2')
        redirects({ 'https://links.example/1': 'https://down.example/1' })

        expect((await poll()).items).toEqual([])
        expect(fetchPageHtml).toHaveBeenCalledTimes(1)
        expect(rows.saves.map(({ refusedPolls }) => refusedPolls)).toEqual([1, 1])
      })

      it('asks a site once when it refuses through a redirect to another host of its own', async () => {
        wait('https://down.example/1', 'https://down.example/2')
        redirects({ 'https://down.example/1': 'https://www.down.example/1' })

        expect((await poll()).items).toEqual([])
        expect(fetchPageHtml).toHaveBeenCalledTimes(1)
      })
    })

    it('answers, and stays pending, when the refusal cannot be counted', async () => {
      refuse()
      update.mockRejectedValue(new Error('database away'))
      expect(await poll()).toEqual({ status: 200, items: [] })
      expect(rows.saves[0].articlePending).toBe(true)
    })
  })

  describe('while other things change', () => {
    const FETCHED = { status: 'ok', output: '<p>The article.</p>' } as const
    /** Runs `change` while the page of the first entry is on its way. */
    const during = (change: () => void) =>
      vi.mocked(fetchPageHtml).mockImplementation(async (url) => {
        change()
        return { html: 'the page', finalUrl: url }
      })
    type Clause = Record<string, Record<string, unknown>>
    const matches = (row: Row, clause: Clause) =>
      Object.entries(clause).every(([field, condition]) =>
        Object.entries(condition).every(([operator, value]) => {
          if (operator === 'exists') return (row[field] != null) === value
          if (operator === 'in') return (value as unknown[]).includes(row[field])
          if (operator === 'equals') return row[field] === value
          throw new Error(`operator not modelled: ${operator}`)
        }),
      )

    beforeEach(() => {
      rows.saves = [{ ...save(1), user: 'u1', articlePending: true }, { ...save(2), user: 'u1' }]
      rows.items.push({ ...item(2), extractionStatus: 'failed', extractedHtml: null })
      find.mockImplementation(async ({ collection, where }: { collection: 'saves' | 'items'; where: Clause | { and: Clause[] } }) => {
        const clauses = Array.isArray(where.and) ? where.and : [where as Clause]
        return { docs: (rows[collection] ?? []).filter((row) => clauses.every((clause) => matches(row, clause))).map((row) => ({ ...row })) }
      })
      extractionAnswers(FETCHED)
    })

    it('delivers a later entry with the article and the why that were stored during the poll', async () => {
      during(() => {
        Object.assign(rows.items[1], { extractionStatus: 'ok', extractedHtml: '<p>Opened meanwhile.</p>', extractedAt: '2026-01-03T00:00:00.000Z' })
        rows.saves[1].why = 'edited meanwhile'
      })
      const { items } = await poll()
      expect(items.map((entry) => entry.id)).toEqual(['save-1', 'save-2'])
      expect(items[1].renderedMarkdown).toContain('Opened meanwhile.')
      expect(items[1].renderedMarkdown).toContain('edited meanwhile')
    })

    it('leaves out an entry that was acked or removed during the poll', async () => {
      during(() => {
        rows.saves[1].ackedAt = '2026-01-03T00:00:00.000Z'
      })
      expect((await poll()).items.map((entry) => entry.id)).toEqual(['save-1'])
    })

    it('leaves out an entry that began to wait for its article during the poll', async () => {
      during(() => {
        rows.saves[1].articlePending = true
      })
      expect((await poll()).items.map((entry) => entry.id)).toEqual(['save-1'])
      expect(rows.saves[1].articlePending).toBe(true)
    })

    it('still delivers the article of an item that was deleted during the poll', async () => {
      during(() => {
        rows.items.shift()
      })
      update.mockImplementation(async ({ collection }: { collection: string }) => {
        if (collection === 'items') throw new Error('not found')
      })
      expect((await poll()).items[0].renderedMarkdown).toContain('The article.')
    })

    it('still delivers the article of an item that was deleted after the poll stored it', async () => {
      rows.saves[1].articlePending = true
      let fetched = 0
      during(() => {
        fetched += 1
        if (fetched === 2) rows.items.shift()
      })
      const { items } = await poll()
      expect(rows.items.map((row) => row.id)).toEqual(['item-2'])
      expect(items.map((entry) => entry.id)).toEqual(['save-1', 'save-2'])
      expect(items[0].renderedMarkdown).toContain('The article.')
    })

    it('prefers an article that another reader stored to one that this poll could not store', async () => {
      const store = update.getMockImplementation()
      update.mockImplementation(async (args: { collection: string }) => {
        if (args.collection !== 'items') return store?.(args)
        Object.assign(rows.items[0], { extractionStatus: 'ok', extractedHtml: '<p>Stored meanwhile.</p>' })
        throw new Error('database away')
      })
      expect((await poll()).items[0].renderedMarkdown).toContain('Stored meanwhile.')
    })

    it('delivers nothing when the rows cannot be read again', async () => {
      const read = find.getMockImplementation()
      during(() => find.mockRejectedValue(new Error('database away')))
      await expect(poll()).rejects.toThrow('database away')

      find.mockImplementation(read as never)
      expect((await poll()).items.map((entry) => entry.id)).toEqual(['save-1', 'save-2'])
    })

    it('makes the same number of reads however many entries wait', async () => {
      const readsFor = async (waiting: number) => {
        rows.saves = Array.from({ length: waiting }, (_, n) => ({ ...save(n + 1), user: 'u1', articlePending: true }))
        rows.items = rows.saves.map((_, n) => ({ ...item(n + 1), extractionStatus: 'none', extractedHtml: null, extractedAt: null }))
        find.mockClear()
        expect((await poll()).items).toHaveLength(waiting)
        return find.mock.calls.length
      }
      expect(await readsFor(6)).toBe(await readsFor(1))
    })
  })

  describe('that holds its own article', () => {
    beforeEach(() => {
      rows.saves = [{ ...save(1), articleMarkdown: 'The article we hold.' }]
    })
    const itemHas = (extractedHtml: string) => {
      rows.items = [{ ...item(1), extractedHtml }]
    }

    it('arrives with it when the stored page converts to nothing', async () => {
      itemHas('<p></p>')
      extractionAnswers(STOPPED)
      const [entry] = (await poll()).items
      expect(entry.renderedMarkdown).toContain('The article we hold.')
      expect(entry.renderedMarkdown).toContain('extraction: ok')
    })

    it('arrives with it, in the current format, when the stored article cannot be converted', async () => {
      itemHas('<p>Stored.</p>')
      vi.mocked(runArticleJob).mockResolvedValue(STOPPED)
      const [entry] = (await poll()).items
      expect(entry.renderedMarkdown).toContain('The article we hold.')
      expect(entry.renderedMarkdown).toContain('extraction: ok')
    })

    it('arrives with the stored article when that one converts', async () => {
      itemHas('<p>Stored.</p>')
      extractionAnswers(STOPPED)
      const [entry] = (await poll()).items
      expect(entry.renderedMarkdown).toContain('Stored.')
      expect(entry.renderedMarkdown).not.toContain('The article we hold.')
    })

    it('stays pending while the server is too busy to convert the stored article', async () => {
      itemHas('<p>Stored.</p>')
      vi.mocked(runArticleJob).mockResolvedValue(BUSY)
      expect(await poll()).toEqual({ status: 200, items: [] })
    })
  })

  it('is delivered without its article when its address is over the limit, and that address is never read', async () => {
    const url = 'https://example.com/'.padEnd(FEED_URL_MAX + 1, 'a')
    rows.items[0].url = url
    vi.mocked(fetchPageHtml).mockResolvedValue({ error: 'address too long' })
    const read = vi.spyOn(URL, 'canParse')
    const { items } = await poll()
    const addresses = read.mock.calls.map(([address]) => address)
    read.mockRestore()

    expect(items[0].renderedMarkdown).toContain('extraction: failed')
    expect(addresses).not.toContain(url)
  })

  it('answers, and keeps the mark, when a failure cannot be stored', async () => {
    updateOne.mockRejectedValue(new Error('database away'))
    extractionAnswers(STOPPED)
    const { status, items } = await poll()

    expect(status).toBe(200)
    expect(items[0].renderedMarkdown).toContain('extraction: failed')
    expect(rows.saves[0].articlePending).toBe(true)
  })

  it('still delivers the article when the mark cannot be cleared', async () => {
    const store = update.getMockImplementation()
    update.mockImplementation(async (args: { collection: string }) => {
      if (args.collection === 'saves') throw new Error('database away')
      return store?.(args)
    })
    extractionAnswers({ status: 'ok', output: '<p>The article.</p>' })
    const { status, items } = await poll()

    expect(status).toBe(200)
    expect(items[0].renderedMarkdown).toContain('The article.')
    expect(rows.items[0].extractionStatus).toBe('ok')
  })
})
