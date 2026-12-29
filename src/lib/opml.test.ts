import { describe, expect, it } from 'vitest'

import { cpuMs, ONE_PASS_MS } from './__fixtures__/cpuTime'
import { parseOpml } from './opml'

// CHARACTERIZATION TESTS — the regression net for the entity-decoding change.
//
// Everything in this file pins behavior that must NOT change. It is committed
// BEFORE the parser is touched and must pass UNMODIFIED afterwards; that is what
// makes it evidence rather than decoration. Entity assertions deliberately live
// in a separate describe block added by the decode change itself — asserting
// entity behavior here would mean rewriting this file as part of the change it
// exists to guard.

const doc = (body: string) => `<opml version="2.0"><head><title>t</title></head><body>${body}</body></opml>`

describe('parseOpml — shape guard', () => {
  it('returns null when there is no <opml> element', () => {
    expect(parseOpml('<body><outline type="rss" xmlUrl="https://example.com/a.xml"/></body>')).toBeNull()
  })

  it('returns null for a self-closing <body/>, because the guard requires whitespace or > after "body"', () => {
    // Not a quirk worth fixing here, but it IS current behavior: /<body[\s>]/
    // does not match `<body/`, so the document is rejected outright rather than
    // parsed as empty. `<body />` (with a space) parses fine — see below.
    expect(parseOpml('<opml version="2.0"><body/></opml>')).toBeNull()
  })

  it('returns an empty array for an empty but well-formed body', () => {
    expect(parseOpml('<opml version="2.0"><body></body></opml>')).toEqual([])
    expect(parseOpml('<opml version="2.0"><body /></opml>')).toEqual([])
  })

  it('returns an empty array when the body holds no outlines', () => {
    expect(parseOpml(doc('<!-- nothing here -->'))).toEqual([])
  })
})

describe('parseOpml — folder nesting', () => {
  it('assigns the nearest ancestor outline as the folder', () => {
    const entries = parseOpml(
      doc(`
        <outline text="A">
          <outline text="B">
            <outline type="rss" text="Feed" xmlUrl="https://example.com/a.xml"/>
          </outline>
        </outline>
      `),
    )
    expect(entries).toStrictEqual([{ url: 'https://example.com/a.xml', title: 'Feed', folder: 'B' }])
  })

  it('leaves folder undefined at the top level', () => {
    const entries = parseOpml(doc('<outline type="rss" text="Top" xmlUrl="https://example.com/a.xml"/>'))
    expect(entries?.[0]?.folder).toBeUndefined()
  })

  it('pops the folder stack on </outline>, so a sibling folder does not inherit', () => {
    const entries = parseOpml(
      doc(`
        <outline text="A">
          <outline type="rss" text="InA" xmlUrl="https://example.com/a.xml"/>
        </outline>
        <outline text="B">
          <outline type="rss" text="InB" xmlUrl="https://example.com/b.xml"/>
        </outline>
      `),
    )
    expect(entries?.map((e) => e.folder)).toEqual(['A', 'B'])
  })

  it('pops the folder stack on </body> too', () => {
    // Contrived document, but it is the only way to observe the </body> branch:
    // without that pop the trailing feed would inherit "A".
    const entries = parseOpml(
      '<opml version="2.0"><body><outline text="A"></body>' +
        '<outline type="rss" text="After" xmlUrl="https://example.com/a.xml"/></opml>',
    )
    expect(entries?.[0]?.folder).toBeUndefined()
  })
})

describe('parseOpml — self-closing vs paired outlines', () => {
  it('does not push a folder for a self-closing feed outline', () => {
    const entries = parseOpml(
      doc(`
        <outline type="rss" text="One" xmlUrl="https://example.com/1.xml"/>
        <outline type="rss" text="Two" xmlUrl="https://example.com/2.xml"/>
      `),
    )
    expect(entries?.map((e) => e.folder)).toEqual([undefined, undefined])
  })

  it('DOES push an unclosed feed outline onto the folder stack, so the next feed inherits it', () => {
    // Pinned deliberately: this is the corruption AC 7 later depends on, and the
    // reason the exporter must emit the self-closing form. It is current
    // behavior, not a bug this phase fixes.
    const entries = parseOpml(
      doc(`
        <outline type="rss" text="Unclosed" xmlUrl="https://example.com/1.xml">
        <outline type="rss" text="Victim" xmlUrl="https://example.com/2.xml"/>
      `),
    )
    expect(entries?.map((e) => e.folder)).toEqual([undefined, 'Unclosed'])
  })

  it('treats a paired folder outline and a self-closing one alike for its own label', () => {
    const entries = parseOpml(
      doc(`
        <outline text="Empty"/>
        <outline type="rss" text="Feed" xmlUrl="https://example.com/a.xml"/>
      `),
    )
    // The self-closing folder outline pushes nothing, so the feed stays top-level.
    expect(entries?.[0]?.folder).toBeUndefined()
  })
})

describe('parseOpml — label and url capture', () => {
  it('leaves title undefined when the outline carries neither title nor text', () => {
    // Guards the decode change specifically: decodeEntities returns '' for a
    // falsy input, so decoding unconditionally would turn this undefined into ''.
    const entries = parseOpml(doc('<outline type="rss" xmlUrl="https://example.com/a.xml"/>'))
    expect(entries).toStrictEqual([{ url: 'https://example.com/a.xml', title: undefined, folder: undefined }])
  })

  it('accepts single-quoted attributes', () => {
    const entries = parseOpml(doc("<outline type='rss' text='Quoted' xmlUrl='https://example.com/a.xml'/>"))
    expect(entries).toStrictEqual([{ url: 'https://example.com/a.xml', title: 'Quoted', folder: undefined }])
  })

  it('skips an outline with no xmlUrl rather than emitting a row', () => {
    const entries = parseOpml(doc('<outline text="JustAFolder"/>'))
    expect(entries).toEqual([])
  })

  it('takes whichever of title/text appears FIRST in the token, not a fixed precedence', () => {
    // Pinned because phase 2 makes parseOpml its round-trip oracle while its
    // exporter emits BOTH `text=` and `title=`. Today they carry the same string
    // so the oracle cannot diverge — but nothing enforced that, and a later
    // change giving them different meanings (say `title` = user rename, `text` =
    // feed title) would silently resolve to whichever was written first.
    // This is positional, and pre-existing: the regex is `(?:title|text)=`.
    const first = parseOpml(doc('<outline type="rss" title="T" text="X" xmlUrl="https://example.com/a.xml"/>'))
    const second = parseOpml(doc('<outline type="rss" text="X" title="T" xmlUrl="https://example.com/a.xml"/>'))
    expect(first?.[0]?.title).toBe('T')
    expect(second?.[0]?.title).toBe('X')
  })

  it('preserves a RAW, unescaped ampersand in a query string', () => {
    // The non-conformant form. It must round-trip untouched both before the
    // decode change and after it — `&b=2` has no terminating semicolon, so the
    // decoder cannot match it. Pinned so that claim is tested, not assumed.
    const entries = parseOpml(doc('<outline type="rss" text="Raw" xmlUrl="https://example.com/rss?a=1&b=2"/>'))
    expect(entries?.[0]?.url).toBe('https://example.com/rss?a=1&b=2')
  })
})

describe('parseOpml — XML entity decoding', () => {
  // Asserted on BOTH captures, because the bug was in both. Each input is
  // wrapped in `F…F` sentinels so a decode that also trimmed or truncated would
  // be visible rather than passing as a coincidence.
  const parseWith = (value: string) => {
    const entries = parseOpml(
      doc(`
        <outline text="F${value}F">
          <outline type="rss" text="Feed" xmlUrl="https://example.com/rss?x=${value}"/>
        </outline>
      `),
    )
    return { folder: entries?.[0]?.folder, url: entries?.[0]?.url }
  }

  const table: Array<[input: string, expected: string]> = [
    ['&amp;', '&'],
    ['&lt;', '<'],
    ['&gt;', '>'],
    ['&quot;', '"'],
    ['&apos;', "'"],
    ['&#39;', "'"],
    ['&#x27;', "'"],
    ['&#8217;', '’'],
    // Single-pass, not recursive: the outer `&amp;` becomes `&` and scanning
    // resumes AFTER it, leaving the inner entity as literal text.
    ['&amp;lt;', '&lt;'],
    ['&amp;amp;', '&amp;'],
    // Unrecognized entities are returned verbatim rather than dropped.
    ['&nosuchentity;', '&nosuchentity;'],
  ]

  it.each(table)('decodes %s in a folder label', (input, expected) => {
    expect(parseWith(input).folder).toBe(`F${expected}F`)
  })

  it.each(table)('decodes %s in an xmlUrl', (input, expected) => {
    expect(parseWith(input).url).toBe(`https://example.com/rss?x=${expected}`)
  })

  it('decodes the real production case that motivated this phase', () => {
    // One live feed row carried this escaped form, so HubSpot was being sent a
    // parameter literally named `amp;moduleid` — not the URL the OPML expressed.
    // It returns 200 either way, which is why no failure counter ever surfaced
    // it. This endpoint happens to ignore those params (measured 2026-07-30, it
    // 301s to a canonical feed), so the visible damage here is nil; a publisher
    // that HONORS its query string serves the wrong content with no error.
    // Kept as an explicit test, not just a table row, because it is the case
    // that actually occurred.
    const entries = parseOpml(
      doc(
        '<outline type="rss" text="HubSpot" ' +
          'xmlUrl="http://blog.hubspot.com/CMS/UI/Modules/BizBlogger/rss.aspx?tabid=6307&amp;moduleid=8441&amp;maxcount=25"/>',
      ),
    )
    expect(entries?.[0]?.url).toBe(
      'http://blog.hubspot.com/CMS/UI/Modules/BizBlogger/rss.aspx?tabid=6307&moduleid=8441&maxcount=25',
    )
  })

  it('decodes a whitespace-only label to real whitespace at the parser boundary', () => {
    // A real semantic change introduced by this phase, pinned rather than left
    // implicit. Before decoding, `text="&#32;"` produced a folder literally
    // NAMED `&#32;`; after, it produces ' '. `runOpmlImport` gates folder
    // assignment on `entry.folder?.trim()` (src/lib/opml.ts), so the decoded
    // form now yields NO folder instead of a junk one.
    //
    // Asserted at the parser boundary — the parser's job is to report what the
    // document said, and it still does; the trim is the importer's decision.
    // `&nbsp;` is included as a second route to the same outcome, and it carries
    // the code point the HTML spec requires (see below).
    const space = parseOpml(
      doc('<outline text="&#32;"><outline type="rss" text="F" xmlUrl="https://example.com/a.xml"/></outline>'),
    )
    expect(space?.[0]?.folder).toBe(' ')

    const nbsp = parseOpml(
      doc('<outline text="&nbsp;"><outline type="rss" text="F" xmlUrl="https://example.com/a.xml"/></outline>'),
    )
    // U+00A0, the NO-BREAK SPACE the HTML spec assigns to `nbsp`. The
    // `NAMED_ENTITIES` map in src/lib/textDecode.ts carries that code point, so
    // the decoded label is a real non-breaking space and not the bare U+0020 an
    // earlier draft of the map produced. Cited by symbol rather than by line
    // number, because a line number rots silently. Written via
    // String.fromCharCode so the code point is stated rather than pasted, since
    // the two spaces are indistinguishable in a diff.
    expect(nbsp?.[0]?.folder).toBe(String.fromCharCode(0xa0))
    // Mirrors the gate in `runOpmlImport`, `const folderName = entry.folder?.trim()`
    // (src/lib/opml.ts): a folder label only survives if it has non-whitespace
    // content. A falsiness check belongs in a parser test here because it pins
    // the consequence of the U+00A0 change, that a non-breaking space still
    // trims away and so still creates NO folder rather than an invisible one.
    expect(nbsp?.[0]?.folder?.trim()).toBeFalsy()
  })

  it('leaves a malformed numeric reference in a feed url byte-identical at import', () => {
    // `&#12a;` matches the shape of a decimal reference but is not one, so the
    // decoder must hand it back untouched rather than guess at a code point. A
    // feed url is the one capture where a silent rewrite is unrecoverable: the
    // poller would fetch an address the OPML never expressed.
    const malformed = parseOpml(doc('<outline type="rss" xmlUrl="https://example.com/a?x=&#12a;"/>'))
    expect(malformed?.[0]?.url).toBe('https://example.com/a?x=&#12a;')

    // Negative control. Verbatim passthrough is also what a completely disabled
    // decode would produce, so the assertion above cannot stand alone. This one
    // fails the moment decoding stops happening at all.
    const wellFormed = parseOpml(doc('<outline type="rss" xmlUrl="https://example.com/feed?a=1&amp;b=2"/>'))
    expect(wellFormed?.[0]?.url).toBe('https://example.com/feed?a=1&b=2')
  })

  it('decodes a label and a url that carry different entities in one document', () => {
    const entries = parseOpml(
      doc(`
        <outline text="Tech &amp; Science">
          <outline type="rss" text="R&amp;D &#8217;25" xmlUrl="https://example.com/feed?a=1&amp;b=2"/>
        </outline>
      `),
    )
    expect(entries).toStrictEqual([
      { url: 'https://example.com/feed?a=1&b=2', title: 'R&D ’25', folder: 'Tech & Science' },
    ])
  })
})

describe('parseOpml — a document with no entities parses byte-identically', () => {
  // AC 4's case: the decode change must be a no-op for any document that carries
  // no entities. Asserted as one exact object graph rather than field by field.
  it('produces the exact expected entry list', () => {
    const entries = parseOpml(
      doc(`
        <outline text="News">
          <outline type="rss" text="Alpha" xmlUrl="https://alpha.example/feed.xml"/>
          <outline type="rss" text="Beta" xmlUrl="https://beta.example/feed.xml"/>
        </outline>
        <outline type="rss" text="Gamma" xmlUrl="https://gamma.example/feed.xml"/>
      `),
    )
    expect(entries).toStrictEqual([
      { url: 'https://alpha.example/feed.xml', title: 'Alpha', folder: 'News' },
      { url: 'https://beta.example/feed.xml', title: 'Beta', folder: 'News' },
      { url: 'https://gamma.example/feed.xml', title: 'Gamma', folder: undefined },
    ])
  })
})

describe('parseOpml: a file full of open outline tags', () => {
  it('is read in one pass, and keeps the feeds before them', async () => {
    const text = doc('<outline xmlUrl="https://a.example/feed"/>') + '<outline '.repeat(45_000)
    let entries: ReturnType<typeof parseOpml> = null
    const ms = await cpuMs(() => {
      entries = parseOpml(text)
    })
    expect(entries).toEqual([{ url: 'https://a.example/feed', title: undefined, folder: undefined }])
    expect(ms).toBeLessThan(ONE_PASS_MS)
  }, 60_000)
})
