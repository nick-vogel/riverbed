import { beforeEach, describe, expect, it, vi } from 'vitest'

import { runArticleJob } from './articleWorker'
import { convertArticleHtml } from './articleToMarkdown'
import { EXTRACTION_BUDGET_MS } from './boundedExtraction'

// Spied, not stubbed: the real worker does every conversion in this file, except
// where a test needs one to fail.
vi.mock('./articleWorker', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./articleWorker')>()
  return { ...actual, runArticleJob: vi.fn(actual.runArticleJob) }
})

const HTML = '<p>An article body with a <a href="https://example.com">link</a> in it.</p>'

// THE CANONICAL STATEMENT OF THIS IDIOM, which `kickWarning.test.ts` and
// `kickWarningVisibility.test.ts` both point at.
//
// A module holding mutable state at module scope leaks it between tests: one
// test's cache entries seed the next one's hits. The isolation is a FRESH MODULE
// INSTANCE per test, re-imported after `vi.resetModules()`, so the bindings below
// are `let` and are rebound in `beforeEach`.
//
// Why not an exported `reset()` hook, which is what this file used to have: the
// hook exists in production for a test's benefit alone, which is what #112 part 2
// removed. Mutation-checked rather than assumed: dropping `vi.resetModules()`
// turns 3 of these 7 tests red.
let getConvertedMarkdown: typeof import('./conversionCache').getConvertedMarkdown
let conversionCacheStats: typeof import('./conversionCache').conversionCacheStats

describe('conversionCache', () => {
  beforeEach(async () => {
    vi.resetModules()
    ;({ getConvertedMarkdown, conversionCacheStats } = await import('./conversionCache'))
  })

  it('converts on a miss and returns real markdown', async () => {
    const md = await getConvertedMarkdown('item-1', '2026-07-25T00:00:00.000Z', HTML, 'u1')
    expect(md).toContain('[link](https://example.com)')
    expect(conversionCacheStats().conversions).toBe(1)
  })

  it('does NOT recompute on a second call with unchanged input', async () => {
    // Asserted on the conversion COUNTER, not on the output: identical bytes
    // cannot distinguish a cache hit from a recompute, so an output comparison
    // would pass with the cache entirely removed.
    const first = await getConvertedMarkdown('item-1', '2026-07-25T00:00:00.000Z', HTML, 'u1')
    const second = await getConvertedMarkdown('item-1', '2026-07-25T00:00:00.000Z', HTML, 'u1')

    expect(second).toBe(first)
    expect(conversionCacheStats().conversions).toBe(1)
    expect(conversionCacheStats().size).toBe(1)
  })

  it('invalidates when extractedAt changes (the item was re-extracted)', async () => {
    await getConvertedMarkdown('item-1', '2026-07-25T00:00:00.000Z', HTML, 'u1')
    const after = await getConvertedMarkdown('item-1', '2026-07-26T00:00:00.000Z', '<p>Re-extracted, different body.</p>', 'u1')

    expect(conversionCacheStats().conversions).toBe(2)
    expect(after).toContain('Re-extracted')
  })

  it('keys per item, so two items do not share a body', async () => {
    const a = await getConvertedMarkdown('item-a', 't', '<p>Body A.</p>', 'u1')
    const b = await getConvertedMarkdown('item-b', 't', '<p>Body B.</p>', 'u1')
    expect(a).toContain('Body A.')
    expect(b).toContain('Body B.')
    expect(conversionCacheStats().conversions).toBe(2)
  })

  it('treats a missing extractedAt as its own key rather than throwing', async () => {
    await expect(getConvertedMarkdown('item-1', null, HTML, 'u1')).resolves.toContain('An article body')
    await expect(getConvertedMarkdown('item-1', undefined, HTML, 'u1')).resolves.toContain('An article body')
    // null and undefined normalize to the same key, so the second is a hit.
    expect(conversionCacheStats().conversions).toBe(1)
  })

  it('stays bounded past its cap, evicting the least recently used', async () => {
    const { limit } = conversionCacheStats()

    for (let i = 0; i < limit + 50; i += 1) {
      await getConvertedMarkdown(`item-${i}`, 't', `<p>Body ${i}.</p>`, 'u1')
    }

    expect(conversionCacheStats().size).toBe(limit)
    expect(conversionCacheStats().conversions).toBe(limit + 50)

    // item-0 is long gone; re-requesting it recomputes.
    const before = conversionCacheStats().conversions
    await getConvertedMarkdown('item-0', 't', '<p>Body 0.</p>', 'u1')
    expect(conversionCacheStats().conversions).toBe(before + 1)
  })

  it('evicts by RECENCY, not by insertion order alone', async () => {
    const { limit } = conversionCacheStats()

    for (let i = 0; i < limit; i += 1) await getConvertedMarkdown(`item-${i}`, 't', `<p>Body ${i}.</p>`, 'u1')
    // Touch the oldest entry so it becomes the newest.
    await getConvertedMarkdown('item-0', 't', '<p>Body 0.</p>', 'u1')
    // Push one more in, forcing exactly one eviction.
    await getConvertedMarkdown('fresh', 't', '<p>Fresh.</p>', 'u1')

    const before = conversionCacheStats().conversions
    // item-0 was refreshed, so it must still be cached...
    await getConvertedMarkdown('item-0', 't', '<p>Body 0.</p>', 'u1')
    expect(conversionCacheStats().conversions).toBe(before)
    // ...and item-1, the true least-recently-used, must have been evicted.
    await getConvertedMarkdown('item-1', 't', '<p>Body 1.</p>', 'u1')
    expect(conversionCacheStats().conversions).toBe(before + 1)
  })

  it('converts off the main thread, under the budget, to the same bytes', async () => {
    expect(await getConvertedMarkdown('item-1', 't', HTML, 'u1')).toBe(convertArticleHtml(HTML))
    expect(vi.mocked(runArticleJob)).toHaveBeenLastCalledWith(
      { kind: 'convert', html: HTML },
      { owner: 'u1', budgetMs: EXTRACTION_BUDGET_MS },
    )
  })

  it('converts once when two reads ask for one article at the same time', async () => {
    const [a, b] = await Promise.all([
      getConvertedMarkdown('item-1', 't', HTML, 'u1'),
      getConvertedMarkdown('item-1', 't', HTML, 'u1'),
    ])
    expect(a).toBe(b)
    expect(conversionCacheStats().conversions).toBe(1)
  })

  it('remembers an article that used its whole budget, so a poll does not pay for it again', async () => {
    vi.mocked(runArticleJob).mockResolvedValueOnce({ status: 'failed', reason: 'timed out', retryable: false })
    expect(await getConvertedMarkdown('item-1', 't', HTML, 'u1')).toBeNull()
    expect(await getConvertedMarkdown('item-1', 't', HTML, 'u1')).toBeNull()
    expect(conversionCacheStats().conversions).toBe(1)
  })

  it('answers undefined, not null, when the failure was not about the article, and tries again', async () => {
    vi.mocked(runArticleJob).mockResolvedValueOnce({ status: 'failed', reason: 'busy', retryable: true })
    expect(await getConvertedMarkdown('item-1', 't', HTML, 'u1')).toBeUndefined()
    expect(await getConvertedMarkdown('item-1', 't', HTML, 'u1')).toContain('An article body')
  })
})
