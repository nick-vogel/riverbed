import { runArticleJob } from './articleWorker'
import { EXTRACTION_BUDGET_MS } from './boundedExtraction'

// Converted-markdown cache, keyed on item id + extractedAt.
//
// The outbox renders every pending entry's body at READ time, so without this
// a bridge client polling every few minutes re-converts the same articles
// forever.
//
// The conversion runs on the worker, not the main thread. A cap on the HTML is
// deliberately not used: it would have to be low enough to cut real articles, and
// it would cut the conversion that has to stay whole (below).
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
//
// `null` is an article that cannot be converted: it used the whole budget or all the
// worker's memory, or its result was too long, and it would again. Kept so that a
// client that polls every few minutes pays for that once.
const cache = new Map<string, string | null>()

// Two polls at the same moment share one conversion.
const converting = new Map<string, Promise<string | null | undefined>>()

// Inspectable purely so a test can prove a cache HIT did not recompute.
// Counting calls to the converter is the only way to assert that — comparing
// output cannot distinguish a hit from a recompute that returned the same
// bytes.
let conversions = 0

const convert = async (key: string, html: string, owner: string): Promise<string | null | undefined> => {
  conversions += 1
  const result = await runArticleJob({ kind: 'convert', html }, { owner, budgetMs: EXTRACTION_BUDGET_MS })
  const markdown = result.status === 'ok' ? result.output : null
  // A failure that says nothing about the article is not kept, so the next read tries.
  if (result.status === 'failed' && result.retryable) return undefined

  cache.set(key, markdown)
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
  return markdown
}

/**
 * The article's markdown. `null` when the article cannot be converted, `undefined` when
 * it was not tried properly this time and a later call may succeed. Never rejects.
 */
export const getConvertedMarkdown = async (
  itemId: string,
  extractedAt: string | null | undefined,
  html: string,
  owner: string,
): Promise<string | null | undefined> => {
  const key = `${itemId}:${extractedAt ?? ''}`

  const hit = cache.get(key)
  if (hit !== undefined) {
    // Refresh recency: delete + set moves the key to the end of the insertion
    // order, so eviction above always drops the genuinely oldest entry.
    cache.delete(key)
    cache.set(key, hit)
    return hit
  }

  const running = converting.get(key)
  if (running) return running
  const started = convert(key, html, owner).finally(() => converting.delete(key))
  converting.set(key, started)
  return started
}

// No production importer, and it STAYS: the module's rule is that a repeat call
// does not re-convert, identical bytes cannot tell a hit from a recompute, and
// this counter is the only real observation of it (#112 part 2).
export const conversionCacheStats = (): { conversions: number; size: number; limit: number } => ({
  conversions,
  size: cache.size,
  limit: CACHE_LIMIT,
})
