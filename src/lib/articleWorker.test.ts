import { describe, expect, it } from 'vitest'

import { ordinaryPage } from './__fixtures__/ordinaryPage'
import { convertArticleHtml } from './articleToMarkdown'
import { runArticleJob } from './articleWorker'
import { ITEMS_EXTRACTED_HTML_MAX } from './captureLimits'
import { extractFromHtml } from './extractFromHtml'

const URL = 'https://example.com/essay'
// Far more than any job here needs, so a busy machine cannot fail one on time.
const PLENTY = 30_000

// The real worker. What the pool does with a job that takes too long is tested in
// `articleWorkerCrash.test.ts`, on a scripted one.
describe('runArticleJob', () => {
  it('gives the same bytes as the parse gives on the main thread', async () => {
    const here = extractFromHtml(ordinaryPage, URL)
    if (here.status !== 'ok') throw new Error('the fixture must extract')
    expect(here.html).toContain('id="start"')

    const there = await runArticleJob({ kind: 'extract', html: ordinaryPage, url: URL }, { owner: 'a', budgetMs: PLENTY })
    expect(there).toEqual({ status: 'ok', output: here.html })
  })

  it('does not start for a caller that already gave up', async () => {
    const result = await runArticleJob(
      { kind: 'extract', html: ordinaryPage, url: URL },
      { owner: 'a', budgetMs: PLENTY, signal: AbortSignal.abort() },
    )
    expect(result).toEqual({ status: 'failed', reason: 'aborted', retryable: true })
  })

  it('answers every job when more arrive than there are workers', async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        runArticleJob({ kind: 'extract', html: ordinaryPage, url: URL }, { owner: `reader-${i}`, budgetMs: PLENTY }),
      ),
    )
    expect(results.map((r) => r.status)).toEqual(Array(8).fill('ok'))
  })

  it('reports a page with no article as failed', async () => {
    const result = await runArticleJob(
      { kind: 'extract', html: '<html><body></body></html>', url: URL },
      { owner: 'a', budgetMs: PLENTY },
    )
    expect(result).toEqual({ status: 'failed', reason: 'extraction produced no article', retryable: false })
  })
})

const linkList = (links: number): string =>
  `<ul>${Array.from({ length: links }, (_, i) => `<li><a href="https://example.com/${i}">Entry ${i}</a></li>`).join('')}</ul>`

describe('runArticleJob: converting to markdown', () => {
  it('gives the same bytes as the converter gives on the main thread', async () => {
    const html = `${ordinaryPage}${linkList(20)}<pre>const a = 1</pre>`
    expect(await runArticleJob({ kind: 'convert', html }, { owner: 'a', budgetMs: PLENTY })).toEqual({
      status: 'ok',
      output: convertArticleHtml(html),
    })
  })

  it('refuses a result far longer than anything that is stored, and does not cut it', async () => {
    const result = await runArticleJob(
      { kind: 'convert', html: `<p>${'a'.repeat(4 * ITEMS_EXTRACTED_HTML_MAX + 1)}</p>` },
      { owner: 'a', budgetMs: PLENTY },
    )
    expect(result).toEqual({ status: 'failed', reason: 'the result is too long', retryable: false })
  })
})
