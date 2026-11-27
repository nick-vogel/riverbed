import { describe, expect, it, vi } from 'vitest'

import { extractArticle, extractFromHtml } from './extraction'
import { fetchArticleHtml } from './feedFetcher'

// Only `fetchArticleHtml` is replaced; every other export delegates to the real
// module, so nothing else in this file changes behaviour. The stub is what lets
// the scope assertion below read the argument `extractArticle` passes, which is
// the one thing neither `tsc` nor the return value can tell us.
vi.mock('./feedFetcher', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./feedFetcher')>()
  return { ...actual, fetchArticleHtml: vi.fn() }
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
// present. Flip the literal at extraction.ts:55 from 'interactive' to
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

  it("asks fetchArticleHtml for the 'interactive' budget, never the background one", async () => {
    vi.mocked(fetchArticleHtml).mockResolvedValue({
      html: wrap(`<h1>A self-text post</h1>${para(1)}${para(2)}${para(3)}`),
      finalUrl: REDDIT_POST,
    })

    const res = await extractArticle(REDDIT_POST)
    expect(res.status).toBe('ok')

    expect(fetchArticleHtml).toHaveBeenCalledTimes(1)
    const [url, scope] = vi.mocked(fetchArticleHtml).mock.calls[0]
    expect(url).toBe(REDDIT_POST)
    expect(scope).toBe('interactive')
  })
})
