import type { Payload, PayloadRequest } from 'payload'

import { ITEMS_EXTRACTED_HTML_MAX } from './captureLimits'
import { collapseLineBreaks } from './captureTemplate'
import { cutTo } from './cutText'
import type { Item } from '../payload-types'

// A pathological source URL cannot be allowed to eat the whole budget.
const MAX_MARKER_URL = 200

// The marker is HTML, and the URL inside it is UNTRUSTED: `items.url` is stored
// verbatim from the feed's <link>, and XML entity decoding means a feed can put
// a literal `<` in there. Interpolated raw, a URL containing `<!--`, `<style `
// or `</p><script>` opens a construct INSIDE the marker which then consumes
// everything after it — and since the clamp has just cut the tail, no closing
// token follows to end it. Measured: a 1,500,000-char article clamped with such
// a URL converts to a 50-character note with the entire article gone, leaving
// something that still looks like a truncation notice.
//
// That is the same silent-content-loss failure the previous three rounds of
// this function chased, arriving through the one input nobody had escaped.
const escapeHtmlText = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// Bring extracted HTML within the field that stores it, rather than letting the
// write fail.
//
// This is NOT cosmetic. Before it existed, an article converting to more than
// the cap made the cache write throw; the throw was swallowed (correctly — a
// save must not fail); and the item was left at `extractionStatus: 'none'` with
// no HTML. The save's own snapshot still carried the article, but every
// subsequent outbox poll re-rendered the entry from the ITEM, found nothing,
// and served a header-only capture reporting `extraction: none` — which is also
// untrue, since extraction had succeeded. The bridge client wrote a note with
// no article, permanently, and re-extracting could never fix it because the
// result was over the cap again.
//
// Clamping instead keeps the honest state (`ok`, with an article) and keeps the
// entry self-healing. Decision 10 requires an over-cap article to degrade
// VISIBLY, never silently, so the marker has to survive conversion.
//
// THE MARKER GOES FIRST, and that placement is the guarantee — not a style
// choice. Appending it after the cut put it downstream of whatever construct
// the cut landed in: an unterminated tag, attribute, comment or raw-text body
// swallows everything after it, so the marker disappeared from the converted
// note and the article was silently truncated. Two successive attempts to fix
// that by backing the cut off to a "safe" boundary each shipped a new hole
// (the second: a slice past a raw-text token that sat inside a CLOSED comment
// re-opened that comment, and a comment's interior `>` then defeated the
// unterminated-tag check). Detecting construct boundaries with string
// scanning is re-implementing an HTML parser, badly.
//
// Prepending removes the class outright. Nothing precedes the marker, so
// nothing can absorb it; the parser sees a complete <p> before it reads a
// single byte of article. Whatever the cut mangles at the END is simply
// discarded at EOF, which is what HTML parsers do with an incomplete trailing
// construct — and by then the marker has already been emitted. No boundary
// detection, no ordering, no fixed point. It also reads better: the reader is
// told the article is partial before reading it, not after.
// `cap` is injectable purely for testability and defaults to the real field
// limit, so production behavior is unchanged. Without it every test has to
// build and CONVERT a >1,000,000-char document, which takes ~1.5s locally and
// times out CI's default 5s per-test budget — the tests were exercising
// turndown's throughput rather than this function's logic.
export const clampExtractedHtml = (
  html: string,
  sourceUrl: string,
  cap: number = ITEMS_EXTRACTED_HTML_MAX,
): string => {
  if (html.length <= cap) return html

  // Collapse line breaks BEFORE the bound, the same ordering buildMarker uses,
  // so the two near-identical markers do not run on two different rules. This
  // marker is HTML that turndown later converts into {{content}}, and turndown's
  // collapseWhitespace happens to flatten the breaks — but safety by an unstated,
  // ungated third-party behavior is exactly how the raw-URL hole in the OTHER
  // marker survived a full review. Nothing else about this function changes: the
  // marker stays PREPENDED and the URL stays escaped.
  const url = collapseLineBreaks(sourceUrl)
  // Bound first, then escape: escaping expands the string, and `marker.length`
  // has to be the length of what actually gets prepended for the budget below
  // to hold.
  const boundedUrl = url.length > MAX_MARKER_URL ? `${cutTo(url, MAX_MARKER_URL - 1)}…` : url
  const marker = `<p>[Truncated. Full article at ${escapeHtmlText(boundedUrl)}]</p>`

  const budget = cap - marker.length
  if (budget <= 0) return cutTo(html, cap)

  // Never over the cap: `marker.length + budget` is the cap, and cutTo only
  // shortens.
  return marker + cutTo(html, budget)
}

type StoredExtraction = Pick<Item, 'extractionStatus' | 'extractedHtml' | 'extractedAt'>

// Best-effort write of an extraction result onto the shared item.
//
// TOTAL BY CONTRACT: this never throws, for any input or any database state.
// That is the whole reason it exists as a function rather than an inline
// `payload.update`. On the save path an unguarded throw would turn a cache miss
// into a failed save — and the guarantee the design makes is that a save always
// succeeds and the article is best-effort, which is worthless if the CACHE
// write can break it.
//
// The LENGTH failure specifically is now prevented rather than merely caught,
// by clamping (see clampExtractedHtml above): swallowing an over-cap write left
// the item with no HTML, which silently cost every future poll its article
// body. The guard remains for everything else that can fail a write — a
// database outage, a concurrent delete — where leaving the item untouched is
// the right outcome and a later save re-caches.
//
// The item update needs elevated access: `items.access.update` is `isAdmin`
// and the caller is an ordinary reader. That is safe here because the caller
// has already confirmed its own read access to this item, and because nothing
// user-supplied reaches the write except the fetched article itself.
//
// A FAILURE NEVER REPLACES AN ARTICLE THAT IS ALREADY STORED. The item is shared, and
// another request can store the article while this one fails. The condition has to be in
// the write: `payload.update` with a `where` finds first and writes afterwards, so only
// the adapter's own `updateOne` leaves no gap. It skips hooks and validation, which is
// safe while `Items` has no hooks and both values are fixed here.
//
// `stored` is the row as it is after the write.
//
// `app-items.$id.open.ts` used to perform the IDENTICAL write inline with no
// guard, so opening any article over the field cap threw out of that route. It
// now calls this helper, which is what the helper was split out for. Enumerated
// 2026-07-26: the only application writes to `items.extractedHtml` are this
// helper and `app-save.ts`, which clamps at its call site before handing the
// result here. Every other reference in `src/` is a read. (An admin PATCHing
// the field through the REST API is not covered by this and does not need to
// be — the field's own maxLength rejects an over-cap value there.)
export const cacheExtractionResult = async (
  payload: Payload,
  req: PayloadRequest,
  itemId: string,
  result: { status: 'ok'; html: string } | { status: 'failed' },
  sourceUrl: string,
): Promise<{ cached: boolean; stored?: StoredExtraction; error?: string }> => {
  try {
    if (result.status === 'failed') {
      await payload.db.updateOne({
        collection: 'items',
        where: { and: [{ id: { equals: itemId } }, { extractionStatus: { not_equals: 'ok' } }] },
        data: { extractionStatus: 'failed', extractedAt: new Date().toISOString() },
        req,
        returning: false,
      })
      return { cached: true, stored: await payload.findByID({ collection: 'items', id: itemId, depth: 0, overrideAccess: true, req }) }
    }
    const stored = await payload.update({
      collection: 'items',
      id: itemId,
      data: {
        extractionStatus: 'ok',
        // Clamped here as well as at the call site. Idempotent (a second clamp
        // of an already-clamped string is a no-op), so any caller OF THIS
        // HELPER is safe without having to remember to clamp first — which is
        // what lets `app-items.$id.open.ts` hand its result straight over
        // without clamping first.
        extractedHtml: clampExtractedHtml(result.html, sourceUrl),
        extractedAt: new Date().toISOString(),
      },
      depth: 0,
      overrideAccess: true,
      req,
    })
    return { cached: true, stored }
  } catch (err) {
    // Swallowed deliberately. The caller already holds the extracted HTML in
    // memory and renders from THAT, so a failed cache write costs a re-fetch
    // on some later read and nothing else.
    return { cached: false, error: err instanceof Error ? err.message : String(err) }
  }
}
