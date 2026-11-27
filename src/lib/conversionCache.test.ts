import { beforeEach, describe, expect, it, vi } from 'vitest'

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

  it('converts on a miss and returns real markdown', () => {
    const md = getConvertedMarkdown('item-1', '2026-07-25T00:00:00.000Z', HTML)
    expect(md).toContain('[link](https://example.com)')
    expect(conversionCacheStats().conversions).toBe(1)
  })

  it('does NOT recompute on a second call with unchanged input', () => {
    // Asserted on the conversion COUNTER, not on the output: identical bytes
    // cannot distinguish a cache hit from a recompute, so an output comparison
    // would pass with the cache entirely removed.
    const first = getConvertedMarkdown('item-1', '2026-07-25T00:00:00.000Z', HTML)
    const second = getConvertedMarkdown('item-1', '2026-07-25T00:00:00.000Z', HTML)

    expect(second).toBe(first)
    expect(conversionCacheStats().conversions).toBe(1)
    expect(conversionCacheStats().size).toBe(1)
  })

  it('invalidates when extractedAt changes (the item was re-extracted)', () => {
    getConvertedMarkdown('item-1', '2026-07-25T00:00:00.000Z', HTML)
    const after = getConvertedMarkdown('item-1', '2026-07-26T00:00:00.000Z', '<p>Re-extracted, different body.</p>')

    expect(conversionCacheStats().conversions).toBe(2)
    expect(after).toContain('Re-extracted')
  })

  it('keys per item, so two items do not share a body', () => {
    const a = getConvertedMarkdown('item-a', 't', '<p>Body A.</p>')
    const b = getConvertedMarkdown('item-b', 't', '<p>Body B.</p>')
    expect(a).toContain('Body A.')
    expect(b).toContain('Body B.')
    expect(conversionCacheStats().conversions).toBe(2)
  })

  it('treats a missing extractedAt as its own key rather than throwing', () => {
    expect(() => getConvertedMarkdown('item-1', null, HTML)).not.toThrow()
    expect(() => getConvertedMarkdown('item-1', undefined, HTML)).not.toThrow()
    // null and undefined normalize to the same key, so the second is a hit.
    expect(conversionCacheStats().conversions).toBe(1)
  })

  it('stays bounded past its cap, evicting the least recently used', () => {
    const { limit } = conversionCacheStats()

    for (let i = 0; i < limit + 50; i += 1) {
      getConvertedMarkdown(`item-${i}`, 't', `<p>Body ${i}.</p>`)
    }

    expect(conversionCacheStats().size).toBe(limit)
    expect(conversionCacheStats().conversions).toBe(limit + 50)

    // item-0 is long gone; re-requesting it recomputes.
    const before = conversionCacheStats().conversions
    getConvertedMarkdown('item-0', 't', '<p>Body 0.</p>')
    expect(conversionCacheStats().conversions).toBe(before + 1)
  })

  it('evicts by RECENCY, not by insertion order alone', () => {
    const { limit } = conversionCacheStats()

    for (let i = 0; i < limit; i += 1) getConvertedMarkdown(`item-${i}`, 't', `<p>Body ${i}.</p>`)
    // Touch the oldest entry so it becomes the newest.
    getConvertedMarkdown('item-0', 't', '<p>Body 0.</p>')
    // Push one more in, forcing exactly one eviction.
    getConvertedMarkdown('fresh', 't', '<p>Fresh.</p>')

    const before = conversionCacheStats().conversions
    // item-0 was refreshed, so it must still be cached...
    getConvertedMarkdown('item-0', 't', '<p>Body 0.</p>')
    expect(conversionCacheStats().conversions).toBe(before)
    // ...and item-1, the true least-recently-used, must have been evicted.
    getConvertedMarkdown('item-1', 't', '<p>Body 1.</p>')
    expect(conversionCacheStats().conversions).toBe(before + 1)
  })
})
