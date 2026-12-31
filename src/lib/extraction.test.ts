import { describe, expect, it, vi } from 'vitest'

import { runArticleJob, warmArticleWorker } from './articleWorker'
import { EXTRACTION_BUDGET_MS } from './boundedExtraction'
import { extractArticle } from './extraction'
import { extractFromHtml } from './extractFromHtml'
import { fetchPageHtml } from './feedFetcher'

// Spied, not stubbed: the real worker parses, except where a test scripts its answer.
vi.mock('./articleWorker', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./articleWorker')>()
  return { ...actual, runArticleJob: vi.fn(actual.runArticleJob), warmArticleWorker: vi.fn() }
})

// Only `fetchPageHtml` is replaced; every other export delegates to the real
// module, so nothing else in this file changes behaviour. The stub is what lets
// the scope assertion below read the argument `extractArticle` passes, which is
// the one thing neither `tsc` nor the return value can tell us.
vi.mock('./feedFetcher', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./feedFetcher')>()
  return { ...actual, fetchPageHtml: vi.fn() }
})

const wrap = (body: string) =>
  `<!doctype html><html><head><title>Doc</title></head><body><article>${body}</article></body></html>`

// Enough prose for Readability to accept the article as readerable.
const para = (n: number) => `<p>${`Sentence ${n} with plenty of readable words to score. `.repeat(6)}</p>`

describe('extractFromHtml — heading preservation (AC 9)', () => {
  it('keeps section headings whose class/id would otherwise make Readability drop them', () => {
    const html = wrap(
      `<h2 class="scroll-mt-40" id="start-with-the-data">Start With the Data</h2>${para(1)}${para(2)}` +
        `<h2 class="scroll-mt-40" id="the-index">The Index Does the Work</h2>${para(3)}${para(4)}` +
        `<h3 class="scroll-mt-40" id="notes">Notes</h3>${para(5)}`,
    )
    const res = extractFromHtml(html, 'https://example.com/essay')
    expect(res.status).toBe('ok')
    if (res.status !== 'ok') return
    expect(res.html).toMatch(/<h2[ >]/i)
    expect(res.html).toMatch(/Start With the Data/i)
    expect(res.html).toMatch(/The Index Does the Work/i)
    expect(res.html).toMatch(/<h3[ >]/i)
    // heading `id` is preserved so in-article anchor links keep working.
    expect(res.html).toMatch(/id="start-with-the-data"/i)
  })

  it('preserves plain headings (no penalizing class) too', () => {
    const html = wrap(`<h2>Plain Heading</h2>${para(1)}${para(2)}${para(3)}`)
    const res = extractFromHtml(html, 'https://example.com/plain')
    expect(res.status).toBe('ok')
    if (res.status !== 'ok') return
    expect(res.html).toMatch(/<h2[ >]/i)
    expect(res.html).toMatch(/Plain Heading/i)
  })

  it('reports failed on empty/unparseable content', () => {
    const res = extractFromHtml('<html><body></body></html>', 'https://example.com/empty')
    expect(res.status).toBe('failed')
  })
})

// AC 10. The fetch scope is a VALUE, and `tsc` only proves the parameter is
// present. Flip the literal in `extractArticle` from 'interactive' to
// 'background' and the type checker stays silent, the whole suite stays green,
// and every open of a Reddit item through POST /app-items/:id/open waits on the
// 60-second Reddit spacing budget before the fetch even starts. `extractArticle`
// carries no bound of its own, so nothing downstream would cut that wait short.
//
// The URL is a reddit.com one on purpose: that is the host whose budget makes
// the wrong scope expensive, so a reader of this test sees the stake, not just
// the string.
describe('extractArticle — fetch scope (AC 10)', () => {
  const REDDIT_POST = 'https://www.reddit.com/r/selfhosted/comments/abc123/a_self_text_post/'

  it("asks fetchPageHtml for the 'interactive' budget, never the background one", async () => {
    vi.mocked(fetchPageHtml).mockResolvedValue({
      html: wrap(`<h1>A self-text post</h1>${para(1)}${para(2)}${para(3)}`),
      finalUrl: REDDIT_POST,
    })

    const res = await extractArticle(REDDIT_POST, 'u1')
    expect(res.status).toBe('ok')

    expect(fetchPageHtml).toHaveBeenCalledTimes(1)
    const [url, scope] = vi.mocked(fetchPageHtml).mock.calls[0]
    expect(url).toBe(REDDIT_POST)
    expect(scope).toBe('interactive')
  })
})

// POST /app-items/:id/open waits on this with no bound of its own.
describe('extractArticle: the parse runs off the event loop, under the budget', () => {
  it('answers with what the worker says, and does not parse the page itself', async () => {
    vi.mocked(fetchPageHtml).mockResolvedValue({ html: wrap(para(1)), finalUrl: 'https://example.com/a' })
    vi.mocked(runArticleJob).mockResolvedValueOnce({ status: 'ok', output: 'from the worker' })
    expect(await extractArticle('https://example.com/a', 'u1')).toEqual({ status: 'ok', html: 'from the worker' })
  })

  it('does not warm the worker, because a save and an outbox poll come through here too', async () => {
    vi.mocked(fetchPageHtml).mockResolvedValue({ html: wrap(para(1)), finalUrl: 'https://example.com/a' })
    await extractArticle('https://example.com/a', 'u1')
    expect(warmArticleWorker).not.toHaveBeenCalled()
  })

  it('gives the parse the same budget a save gets', async () => {
    vi.mocked(fetchPageHtml).mockResolvedValue({ html: wrap(para(1)), finalUrl: 'https://example.com/a' })
    vi.mocked(runArticleJob).mockClear()
    await extractArticle('https://example.com/a', 'u1')
    expect(vi.mocked(runArticleJob).mock.calls[0][1].budgetMs).toBe(EXTRACTION_BUDGET_MS)
  })

  it.each([true, false])('answers failed when the parse is stopped, and passes on retryable: %s', async (retryable) => {
    vi.mocked(fetchPageHtml).mockResolvedValue({ html: wrap(para(1)), finalUrl: 'https://example.com/a' })
    vi.mocked(runArticleJob).mockResolvedValueOnce({ status: 'failed', reason: 'stopped', retryable })
    expect(await extractArticle('https://example.com/a', 'u1')).toEqual({ status: 'failed', reason: 'stopped', retryable })
  })

  it('does not call a page that cannot be fetched retryable', async () => {
    vi.mocked(fetchPageHtml).mockResolvedValue({ error: 'HTTP 404' })
    expect(await extractArticle('https://example.com/a', 'u1')).toEqual({ status: 'failed', reason: 'HTTP 404', retryable: false })
  })

  it.each([429, 503])('calls a page that the site answers with %s retryable, and says that the site refused', async (status) => {
    vi.mocked(fetchPageHtml).mockResolvedValue({ error: `HTTP ${status}`, status })
    expect(await extractArticle('https://example.com/a', 'u1')).toEqual({
      status: 'failed',
      reason: `HTTP ${status}`,
      retryable: true,
      refused: true,
    })
  })

  it.each([
    { when: 'its limit ended after a wait for a turn at the site', queued: true, limit: AbortSignal.abort(), retryable: true },
    { when: 'its limit ended and nobody was queued', queued: false, limit: AbortSignal.abort(), retryable: false },
    { when: 'the address failed after the wait, within the limit', queued: true, limit: new AbortController().signal, retryable: false },
    { when: 'the address failed after the wait, with no limit', queued: true, limit: undefined, retryable: false },
  ])('answers retryable: $retryable when $when', async ({ queued, limit, retryable }) => {
    vi.mocked(fetchPageHtml).mockImplementation(async (_url, _scope, deps) => {
      if (queued) deps?.onQueued?.()
      return { error: 'no page' }
    })
    expect(await extractArticle('https://example.com/a', 'u1', limit)).toEqual({ status: 'failed', reason: 'no page', retryable, ...(retryable && { queued: true }) })
  })
})
