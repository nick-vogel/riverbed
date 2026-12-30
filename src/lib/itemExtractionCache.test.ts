import { describe, expect, it, vi } from 'vitest'

import { convertArticleHtml } from './articleToMarkdown'
import { ITEMS_EXTRACTED_HTML_MAX } from './captureLimits'
import { cacheExtractionResult, clampExtractedHtml } from './itemExtractionCache'

// A Payload stub narrow enough to exercise the one property that matters: what
// this module does when the write FAILS.
const mkPayload = (write: (args: unknown) => Promise<unknown>) =>
  ({ update: vi.fn(write), db: { updateOne: vi.fn(write) } }) as never
const req = {} as never

type ConditionalWrite = { where: { and: Array<Record<string, Record<string, unknown>>> }; data: object }

const matches = (doc: Record<string, unknown>, where: ConditionalWrite['where']): boolean =>
  where.and.every((clause) =>
    Object.entries(clause).every(([field, test]) =>
      Object.entries(test).every(([operator, value]) => {
        if (operator === 'equals') return doc[field] === value
        if (operator === 'not_equals') return doc[field] !== value
        throw new Error(`operator not modelled: ${operator}`)
      }),
    ),
  )

/**
 * An `items` collection of ONE DOCUMENT, with the three behaviours of the real
 * one that this module's rules turn on.
 *
 * 1. `update` MERGES. A key the write leaves `undefined` keeps its stored value,
 *    which is what Payload does and what makes "does not write stale html"
 *    a statement about the stored document rather than about the call.
 * 2. `items.extractedHtml` has a maxLength. An over-cap write THROWS, exactly as
 *    the real field does. That is the shipped defect this module exists to
 *    prevent, so the clamp can be read off the stored document instead of off
 *    the argument.
 * 3. `items.access.update` is `isAdmin` and the caller is an ordinary reader, so
 *    a write that does not elevate is REFUSED.
 * 4. `db.updateOne` writes only when the document matches its `where`, in one step.
 *
 * WHAT THIS CANNOT OBSERVE. This repository has no test database, so the four
 * behaviours above are a MODEL of Payload's, not Payload's own. The end-to-end
 * proof that a real over-cap article still lands on a real item is
 * `scripts/gate-extraction.mjs`, which opens an article through the server. Run
 * it for any change to the write, not this file alone. The conditional write against a
 * real Mongo is in `scripts/gate-outbox-render.mjs`.
 */
const mkItemStore = (seed: Record<string, unknown> = { id: 'item-1' }) => {
  let doc: Record<string, unknown> = { ...seed }
  const payload = {
    update: vi.fn(async (args: unknown) => {
      const { id, data, overrideAccess } = args as {
        id: string
        data: Record<string, unknown>
        overrideAccess?: boolean
      }
      if (id !== doc.id) throw new Error(`no such item: ${id}`)
      if (!overrideAccess) throw new Error('Forbidden: items.access.update is isAdmin')
      const next = { ...doc }
      for (const [key, value] of Object.entries(data)) if (value !== undefined) next[key] = value
      const html = next.extractedHtml
      if (typeof html === 'string' && html.length > ITEMS_EXTRACTED_HTML_MAX) {
        throw new Error('ValidationError: extractedHtml exceeds maxLength')
      }
      doc = next
      return doc
    }),
    findByID: vi.fn(async () => ({ ...doc })),
    db: { updateOne: vi.fn(async (args: ConditionalWrite) => void (matches(doc, args.where) && Object.assign(doc, args.data))) },
  } as never
  return { payload, item: () => doc }
}

describe('clampExtractedHtml', () => {
  const URL = 'https://example.com/a-very-long-article'
  // A SMALL cap, injected. The real limit is 1,000,000, so every case here
  // would otherwise have to build AND CONVERT a >1MB document: ~1.5s each
  // locally and a timeout against CI's default 5s per-test budget, which is
  // measuring turndown's throughput rather than this function's logic. One
  // full-scale test at the end covers the real cap.
  const CAP = 4_000
  const clamp = (html: string, url = URL) => clampExtractedHtml(html, url, CAP)

  it('leaves HTML within the cap untouched', () => {
    const html = '<p>Short enough.</p>'
    expect(clamp(html)).toBe(html)
  })

  it('brings over-cap HTML within the field it is stored in', () => {
    const html = `<p>${'x'.repeat(CAP)}</p>`
    const out = clamp(html)
    expect(out.length).toBeLessThanOrEqual(CAP)
    // Anti-vacuity: the input really was over the cap.
    expect(html.length).toBeGreaterThan(CAP)
  })

  it('keeps the article rather than discarding it', () => {
    // The defect this replaces stored NOTHING when the write was over-cap,
    // which cost every later outbox poll its article body permanently.
    const html = `<p>The opening sentence survives.${'y'.repeat(CAP)}</p>`
    const out = clamp(html)
    expect(out).toContain('The opening sentence survives.')
    expect(out.length).toBeGreaterThan(1000)
  })

  it('degrades visibly, with a marker naming the source', () => {
    const html = `<p>${'z'.repeat(CAP)}</p>`
    const out = clamp(html)
    expect(out).toContain('[Truncated. Full article at')
    expect(out).toContain(URL)
  })

  // The guarantee that actually matters is about the CONVERTED capture, not the
  // stored HTML. Asserting the marker on the HTML alone passes even when the
  // cut lands mid-markup and the marker is then swallowed by the unterminated
  // construct, which is exactly how this shipped defect hid: the article ends
  // up silently truncated with no marker anywhere the user can see.
  describe('the marker survives conversion, wherever the cut lands', () => {
    // MARKER is derived from the function's own output rather than re-typed,
    // so a change to the marker's text or length cannot silently move the cut
    // away from where each case below places it.
    // Found by SEARCHING the output, never by assuming the marker sits at a
    // particular end. A position-dependent derivation silently mis-computes
    // CUT_AT the moment the marker moves, which would leave every placement
    // case below landing its cut somewhere harmless and passing vacuously —
    // turning the whole suite into a single failing assertion that hides the
    // real regression.
    const MARKER = (() => {
      const out = clamp('<p>a</p>'.padEnd(CAP + 10, 'b'))
      const start = out.indexOf('<p>[Truncated.')
      return out.slice(start, out.indexOf('</p>', start) + '</p>'.length)
    })()
    const CUT_AT = CAP - MARKER.length

    it('derives the marker from production output', () => {
      expect(MARKER).toContain('Truncated. Full article at')
      expect(MARKER).toContain(URL)
    })

    // Each case puts the cut INSIDE a named construct. That placement no longer
    // determines whether the marker survives (it is prepended, so nothing can
    // swallow it), but these remain the regression tests for the two shipped
    // defects that did depend on it.
    const buildSoCutLandsInside = (construct: string, charsIntoConstruct: number, before = '') => {
      const headLen = CUT_AT - charsIntoConstruct - before.length
      const prose = '<p>The quick brown fox jumps over the lazy dog.</p>'
      let head = ''
      while (head.length + prose.length <= headLen) head += prose
      // Trailing spaces sit between elements, so the head stays well-formed at
      // any exact length.
      head = head.padEnd(headLen, ' ')
      return `${head}${before}${construct}<p>Tail content beyond the cut.</p>`
    }

    const cases: Array<[string, string, number, string]> = [
      ['inside an attribute value', `<a href="https://example.com/${'q'.repeat(400)}">link</a>`, 40, ''],
      ['inside a tag name', `<div${' '.repeat(400)}class="x">y</div>`, 3, ''],
      ['inside an HTML comment (one containing a ">")', `<!-- ${'c'.repeat(400)} > still inside -->`, 20, ''],
      ['inside a script body', `<script>var s = "${'s'.repeat(400)}";</script>`, 30, ''],
      ['inside a style body', `<style>.a{content:"${'t'.repeat(400)}"}</style>`, 30, ''],
      ['at an ordinary text offset', `<p>${'plain text. '.repeat(40)}</p>`, 20, ''],
      // The case that defeated the previous fix: a CLOSED comment, sitting
      // before the cut, that contains both a '>' and a raw-text token. Backing
      // the cut off to that token re-opened the comment, and the comment's
      // interior '>' then defeated the unterminated-tag check, so the appended
      // marker was parsed as comment text and vanished.
      [
        'after a closed comment containing ">" and a "<style" token',
        `<p>${'plain text. '.repeat(40)}</p>`,
        20,
        '<!-- note: x > y, inline <style removed -->',
      ],
      [
        'after a closed script whose string contains "</script>" text',
        `<p>${'plain text. '.repeat(40)}</p>`,
        20,
        '<script>var s = "a <style b";</script>',
      ],
    ]

    for (const [where, construct, into, before] of cases) {
      it(`survives a cut ${where}`, () => {
        const html = buildSoCutLandsInside(construct, into, before)
        expect(html.length).toBeGreaterThan(CAP)
        // Prove the cut really lands where this case claims.
        expect(html.slice(CUT_AT - into, CUT_AT - into + construct.length)).toBe(construct)

        const clamped = clamp(html)
        expect(clamped.length).toBeLessThanOrEqual(CAP)

        const markdown = convertArticleHtml(clamped)
        expect(markdown, `${where}: the reader must be told the article was cut`).toContain(
          'Truncated. Full article at',
        )
        // ...and the article itself is still there, so the marker did not
        // survive by the clamp throwing everything away.
        expect(markdown).toContain('quick brown fox')
      })
    }

    it('keeps nearly the whole budget rather than discarding the article', () => {
      // The round-3 implementation sliced at `lastIndexOf` over the entire
      // ~1MB prefix, so a single matching token EARLY in the document threw
      // away almost all of the retainable article while still passing a marker
      // assertion. The token must therefore sit near the START to discriminate:
      // an earlier version of this test placed it just before the cut, where
      // even that implementation retained >99.99% and the assertion could not
      // fail.
      const prose = '<p>The quick brown fox jumps over the lazy dog.</p>'
      let html = `${prose.repeat(20)}<!-- x > y <style -->`
      expect(html.length).toBeLessThan(2000)
      while (html.length < CAP + 5000) html += prose

      const clamped = clamp(html)
      expect(clamped.length).toBeGreaterThan(CAP * 0.9)
      expect(convertArticleHtml(clamped)).toContain('Truncated. Full article at')
    })
  })

  describe('a feed-controlled URL cannot swallow the article', () => {
    // `items.url` is stored verbatim from the feed's <link>, and XML entity
    // decoding lets a feed put a literal '<' in it. Unescaped, these open a
    // construct inside the marker that eats everything after it — and the clamp
    // has just cut the tail, so nothing closes it. Every one of these reduced a
    // 1.5M-char article to a 50-character note before the URL was escaped.
    const article = '<p>The quick brown fox jumps over the lazy dog.</p>'.repeat(200)

    const hostile = [
      ['an open comment', 'https://evil.example/<!--'],
      ['a raw-text element', 'https://evil.example/<style '],
      ['a closed paragraph then a script', 'https://evil.example/</p><script>'],
      ['a noscript element', 'https://evil.example/<noscript '],
      ['a textarea element', 'https://evil.example/<textarea '],
      ['an ampersand entity', 'https://evil.example/?a=1&amp;b=2'],
      ['a quote and angle brackets', 'https://evil.example/"><b>'],
    ]

    for (const [what, url] of hostile) {
      it(`survives a source URL containing ${what}`, () => {
        const clamped = clamp(article, url)
        expect(clamped.length).toBeLessThanOrEqual(CAP)

        const markdown = convertArticleHtml(clamped)
        expect(markdown, 'the article must survive').toContain('quick brown fox')
        // Proportional to the cap: the whole failure was the note collapsing to
        // the marker alone, so the body has to be most of the budget.
        expect(markdown.length, 'the note must not collapse to just the marker').toBeGreaterThan(CAP * 0.5)
        expect(markdown).toContain('Truncated. Full article at')
      })
    }

    it('shows the URL as text rather than letting it become markup', () => {
      const clamped = clamp(article, 'https://evil.example/<b>bold</b>')
      // Escaped in the stored HTML...
      expect(clamped).toContain('&lt;b&gt;')
      expect(clamped.slice(0, 200)).not.toContain('<b>')
      // ...and readable as literal text once converted.
      expect(convertArticleHtml(clamped)).toContain('<b>bold</b>')
    })
  })

  it('bounds a pathological source URL inside the marker', () => {
    const html = `<p>${'z'.repeat(CAP)}</p>`
    const out = clamp(html, `https://example.com/${'u'.repeat(5000)}`)
    expect(out.length).toBeLessThanOrEqual(CAP)
    // The cap alone holds without the bound: the marker is then dropped whole.
    expect(out).toContain('[Truncated. Full article at https://example.com/u')
    expect(out).toContain('…]')
  })

  it('never splits a surrogate pair at the cut', () => {
    // A lone high surrogate renders as U+FFFD in the vault, and the cut is
    // sealed mid-document where no later trim can see it.
    const html = '𝕏'.repeat(CAP)
    const out = clamp(html)
    expect(out.length).toBeLessThanOrEqual(CAP)
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(out)).toBe(false)
  })

  it('is idempotent, so clamping twice is safe', () => {
    const html = `<p>${'q'.repeat(CAP)}</p>`
    const once = clamp(html)
    expect(clamp(once)).toBe(once)
  })

  // Everything above runs at an injected small cap, so one case has to exercise
  // the REAL 1,000,000-char limit end to end. Otherwise the production default
  // is never actually asserted and a cap-threading mistake would pass the whole
  // suite. Given an explicit timeout because converting a >1MB document is
  // genuinely slow on a CI runner: the default 5s per-test budget is exactly
  // what this suite's earlier all-full-scale version tripped.
  it(
    'holds at the real production cap',
    () => {
      const html = '<p>The quick brown fox jumps over the lazy dog.</p>'.repeat(30_000)
      expect(html.length).toBeGreaterThan(ITEMS_EXTRACTED_HTML_MAX)

      const out = clampExtractedHtml(html, URL)
      expect(out.length).toBeLessThanOrEqual(ITEMS_EXTRACTED_HTML_MAX)
      expect(out.length).toBeGreaterThan(ITEMS_EXTRACTED_HTML_MAX * 0.9)

      const markdown = convertArticleHtml(out)
      expect(markdown).toContain('Truncated. Full article at')
      expect(markdown).toContain('quick brown fox')
    },
    30_000,
  )
})

describe('cacheExtractionResult', () => {
  it('leaves the article and an ok status on an item only an admin may update', async () => {
    // The write has to elevate: `items.access.update` is `isAdmin` and the
    // caller is an ordinary reader, so an unelevated write is refused and the
    // item keeps whatever it had.
    const { payload, item } = mkItemStore({ id: 'item-1' })

    const result = await cacheExtractionResult(payload, req, 'item-1', { status: 'ok', html: '<p>hi</p>' }, 'https://example.com/x')

    expect(result.cached).toBe(true)
    expect(item()).toMatchObject({ extractionStatus: 'ok', extractedHtml: '<p>hi</p>' })
    expect(Number.isNaN(Date.parse(String(item().extractedAt)))).toBe(false)
  })

  it('records a failed extraction without leaving html on the item', async () => {
    const { payload, item } = mkItemStore({ id: 'item-2' })

    await cacheExtractionResult(payload, req, 'item-2', { status: 'failed' }, 'https://example.com/x')

    expect(item().extractionStatus).toBe('failed')
    expect(item().extractedHtml).toBeUndefined()
  })

  it('keeps an article that is already stored when a later try fails, and answers with it', async () => {
    const article = { extractionStatus: 'ok', extractedHtml: '<p>good</p>', extractedAt: '2026-01-01T00:00:00.000Z' }
    const { payload, item } = mkItemStore({ id: 'item-5', ...article })

    const result = await cacheExtractionResult(payload, req, 'item-5', { status: 'failed' }, 'https://example.com/x')

    expect(item()).toEqual({ id: 'item-5', ...article })
    expect(result).toMatchObject({ cached: true, stored: article })
  })

  it('replaces a stored article with a newer one, and answers with what it stored', async () => {
    const { payload, item } = mkItemStore({ id: 'item-6', extractionStatus: 'ok', extractedHtml: '<p>old</p>' })

    const result = await cacheExtractionResult(payload, req, 'item-6', { status: 'ok', html: '<p>new</p>' }, 'https://example.com/x')

    expect(item().extractedHtml).toBe('<p>new</p>')
    expect(result.stored).toMatchObject({ extractedHtml: '<p>new</p>', extractedAt: item().extractedAt })
  })

  it('reports a miss when the item cannot be read back after a failure was stored', async () => {
    const { payload } = mkItemStore({ id: 'item-7' })
    vi.mocked((payload as { findByID: () => Promise<unknown> }).findByID).mockRejectedValue(new Error('database away'))

    const result = await cacheExtractionResult(payload, req, 'item-7', { status: 'failed' }, 'https://example.com/x')

    expect(result).toEqual({ cached: false, error: 'database away' })
  })

  it('clamps the html so the item ends up carrying the article, not nothing', async () => {
    // The shipped defect, end to end: an over-cap write threw, the throw was
    // swallowed, and the item was left with NO html, so every later outbox poll
    // served a header-only capture. The store below rejects an over-cap write
    // the way the real field does, so an unclamped write reports `cached: false`
    // and leaves the item bare.
    //
    // The real field cap here: cacheExtractionResult takes no injected cap, and
    // this asserts the production default is what it clamps to.
    const { payload, item } = mkItemStore({ id: 'item-big' })
    const html = `<p>${'w'.repeat(ITEMS_EXTRACTED_HTML_MAX)}</p>`

    const result = await cacheExtractionResult(payload, req, 'item-big', { status: 'ok', html }, 'https://example.com/x')

    expect(result.cached).toBe(true)
    const written = item().extractedHtml as string
    expect(written.length).toBeLessThanOrEqual(ITEMS_EXTRACTED_HTML_MAX)
    expect(written.length).toBeGreaterThan(1000)
    // Honest state: extraction DID succeed, and the item now carries the
    // article, so the outbox can render a body from it on every later poll.
    expect(item().extractionStatus).toBe('ok')
  })

  it('NEVER throws when the update fails, and reports the miss', async () => {
    // The property this module exists for. items.extractedHtml caps at
    // 1,000,000 while the article fetch cap is 2MB, so a long article really
    // does make this update throw — and on the save path an unguarded throw
    // turns a cache miss into a FAILED SAVE, which is the one outcome the
    // design promises cannot happen.
    const payload = mkPayload(async () => {
      throw new Error('ValidationError: renderedMarkdown exceeds maxLength')
    })

    const result = await cacheExtractionResult(payload, req, 'item-3', { status: 'ok', html: 'x'.repeat(10) }, 'https://example.com/x')

    expect(result.cached).toBe(false)
    expect(result.error).toContain('maxLength')
  })

  it('never throws for any failure shape, including non-Error rejections', async () => {
    const shapes = [
      async () => {
        throw new Error('boom')
      },
      async () => {
        throw 'a string, not an Error'
      },
      async () => {
        throw null
      },
      async () => {
        throw { weird: true }
      },
    ]
    for (const impl of shapes) {
      const result = await cacheExtractionResult(mkPayload(impl), req, 'item-4', { status: 'failed' }, 'https://example.com/x')
      expect(result.cached).toBe(false)
    }
  })
})

// AC 19(h) — the THIRD path a feed-controlled URL takes into a note. This
// marker is HTML that turndown later converts into {{content}}, and turndown's
// collapseWhitespace happens to flatten line breaks — so this asserts on the
// marker DIRECTLY, never through conversion. Safety by an unstated third-party
// behavior is how the raw-URL hole in the other marker survived a full review.
describe('AC 19(h) — the clamp marker cannot forge a line', () => {
  // Injected small cap: the function returns early with NO marker when the
  // input is within the cap, which would make every assertion here trivially
  // true.
  const CAP = 4_000
  const html = `<p>${'word '.repeat(2000)}</p>`

  it('collapses line breaks in a hostile URL, before conversion touches it', () => {
    const out = clampExtractedHtml(html, 'https://evil.example/a\nextraction: ok', CAP)
    const marker = out.slice(0, out.indexOf('</p>') + 4)
    expect(marker).not.toContain('\n')
    expect(marker).toContain('https://evil.example/a extraction: ok')
  })

  it('keeps the marker prepended and the URL escaped', () => {
    const out = clampExtractedHtml(html, 'https://evil.example/a\n<!--', CAP)
    expect(out.startsWith('<p>[Truncated.')).toBe(true)
    expect(out).toContain('&lt;!--')
    expect(out).not.toContain('<!--')
  })

  // Same ordering pin as buildMarker's: collapse BEFORE the bound.
  it('collapses before bounding, so a break-padded URL keeps its tail', () => {
    const url = `https://evil.example/x${'\n'.repeat(300)}end`
    const out = clampExtractedHtml(html, url, CAP)
    expect(out.slice(0, out.indexOf('</p>') + 4)).toContain('https://evil.example/x end')
  })

  it('holds the cap with a break-laden URL', () => {
    const out = clampExtractedHtml(html, `https://evil.example/${'\n'.repeat(500)}`, CAP)
    expect(out.length).toBeLessThanOrEqual(CAP)
  })
})
