import { convertArticleHtml } from './articleToMarkdown'

// Converted-markdown cache, keyed on item id + extractedAt.
//
// The outbox renders every pending entry's body at READ time, so without this
// a bridge client polling every few minutes re-converts the same articles
// forever. turndown is superlinear on link-dense input (phase 1 measured 8k
// anchors at 220ms, 16k at 1.4s, 20k at 3.0s), so that is real CPU, not a
// rounding error.
//
// WHAT IS CACHED IS THE UNTRUNCATED CONVERSION, deliberately. Truncation is
// PER-USER — the budget is the cap minus that user's rendered header — while
// items are shared across users (`Items.ts:69`, unique feed + guidHash) and
// templates are per-user (`CaptureTemplates.ts`). Caching a truncated artifact
// would let whichever user happened to render first determine every other
// user's body length, and would freeze a truncation point across template
// edits. Truncation therefore happens at the call site, after this returns.
//
// Keyed on `extractedAt` as well as the id so a re-extraction invalidates by
// construction: a new timestamp is simply a different key, and the stale entry
// ages out via LRU rather than needing explicit invalidation.
//
// In-process, so it is COLD after every deploy. That is accepted and stated
// rather than hidden: the first outbox read after a release converts up to the
// route's page limit. See the phase file's step 7 Execution log for the
// measured cost.

const CACHE_LIMIT = 200

// Insertion-ordered by specification, which is what makes the LRU eviction
// below a one-liner: the first key is always the least recently used, because
// every hit re-inserts.
const cache = new Map<string, string>()

// Inspectable purely so a test can prove a cache HIT did not recompute.
// Counting calls to the converter is the only way to assert that — comparing
// output cannot distinguish a hit from a recompute that returned the same
// bytes.
let conversions = 0

export const getConvertedMarkdown = (
  itemId: string,
  extractedAt: string | null | undefined,
  html: string,
): string => {
  const key = `${itemId}:${extractedAt ?? ''}`

  const hit = cache.get(key)
  if (hit !== undefined) {
    // Refresh recency: delete + set moves the key to the end of the insertion
    // order, so eviction below always drops the genuinely oldest entry.
    cache.delete(key)
    cache.set(key, hit)
    return hit
  }

  conversions += 1
  const markdown = convertArticleHtml(html)
  cache.set(key, markdown)

  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }

  return markdown
}

// No production importer, and it STAYS: the module's rule is that a repeat call
// does not re-convert, identical bytes cannot tell a hit from a recompute, and
// this counter is the only real observation of it (#112 part 2).
export const conversionCacheStats = (): { conversions: number; size: number; limit: number } => ({
  conversions,
  size: cache.size,
  limit: CACHE_LIMIT,
})
