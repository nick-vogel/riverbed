import { describe, expect, it } from 'vitest'

import type { Feed, Folder } from '../payload-types'
import { parseOpml } from './opml'
import { buildExportQuery, buildOpml, compareLiteral, escapeXmlAttr, exportFilename, toExportRows } from './opmlExport'
import { decodeEntities } from './textDecode'

const DATE = new Date('2026-07-30T12:00:00Z')

// Real `Feed` / `Folder` docs rather than partials cast to shape. The
// generated types carry required fields (id, canonicalUrl, consecutiveFailures,
// timestamps) that a hand-rolled literal would omit — and omitting them is
// exactly how a rename slips past typecheck, which is the defect these builders
// exist to keep out of the tests too.
const mkFeed = (over: Partial<Feed> = {}): Feed => ({
  id: 'feed-1',
  canonicalUrl: 'https://a.example/f.xml',
  url: 'https://a.example/f.xml',
  consecutiveFailures: 0,
  createdAt: '2026-07-30T00:00:00Z',
  updatedAt: '2026-07-30T00:00:00Z',
  ...over,
})

const mkFolder = (name: string): Folder => ({
  id: 'folder-1',
  user: 'user-1',
  name,
  createdAt: '2026-07-30T00:00:00Z',
  updatedAt: '2026-07-30T00:00:00Z',
})

describe('buildOpml — document shape (AC 7)', () => {
  it('emits an OPML 2.0 document with a head carrying title and dateCreated', () => {
    const xml = buildOpml([{ url: 'https://a.example/f.xml', title: 'A' }], DATE)
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>')
    expect(xml).toContain('<opml version="2.0">')
    expect(xml).toContain('<title>Riverbed subscriptions</title>')
    expect(xml).toContain(`<dateCreated>${DATE.toUTCString()}</dateCreated>`)
  })

  it('emits feed outlines SELF-CLOSING', () => {
    // Load-bearing, not stylistic: parseOpml pushes any non-self-closing outline
    // onto its folder stack, so a paired feed outline would make the NEXT feed
    // inherit it as a folder. Phase 1 pinned that parser behavior.
    const xml = buildOpml([{ url: 'https://a.example/f.xml', title: 'A' }], DATE)
    expect(xml).toMatch(/<outline type="rss"[^>]*\/>/)
    expect(xml).not.toMatch(/<outline type="rss"[^>]*><\/outline>/)
  })

  it('emits folder outlines PAIRED, wrapping their feeds', () => {
    const xml = buildOpml([{ url: 'https://a.example/f.xml', title: 'A', folder: 'News' }], DATE)
    expect(xml).toContain('<outline text="News" title="News">')
    expect(xml).toContain('</outline>')
  })

  it('puts folderless feeds at the top level', () => {
    const xml = buildOpml([{ url: 'https://a.example/f.xml', title: 'A' }], DATE)
    expect(xml).not.toContain('<outline text=')
    expect(xml).toMatch(/<body>\n {4}<outline type="rss"/)
  })

  it('emits a PAIRED <body></body> for an empty account, never <body/>', () => {
    // parseOpml's guard is /<body[\s>]/, which does NOT match `<body/`. A
    // self-closing body would make the entire export parse as null — a document
    // that not even Riverbed could read back.
    const xml = buildOpml([], DATE)
    expect(xml).toContain('<body></body>')
    expect(xml).not.toContain('<body/>')
    expect(parseOpml(xml)).toEqual([])
  })

  it('emits htmlUrl only when the row has one', () => {
    const withSite = buildOpml([{ url: 'https://a.example/f.xml', title: 'A', htmlUrl: 'https://a.example' }], DATE)
    const without = buildOpml([{ url: 'https://a.example/f.xml', title: 'A' }], DATE)
    expect(withSite).toContain('htmlUrl="https://a.example"')
    expect(without).not.toContain('htmlUrl=')
  })
})

describe('escapeXmlAttr', () => {
  it('escapes the five attribute metacharacters, apostrophe as a numeric reference', () => {
    expect(escapeXmlAttr(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;')
  })

  it('escapes & FIRST so the other replacements are not double-escaped', () => {
    // The classic ordering bug: escaping < before & yields `&amp;lt;`.
    expect(escapeXmlAttr('<')).toBe('&lt;')
    expect(escapeXmlAttr('&lt;')).toBe('&amp;lt;')
  })

  it('strips C0 control characters that XML forbids', () => {
    expect(escapeXmlAttr('a\u0000b\u0007c\u001Fd')).toBe('abcd')
  })

  it('keeps the three controls XML allows', () => {
    expect(escapeXmlAttr('a\tb\nc\rd')).toBe('a\tb\nc\rd')
  })

  it('strips U+FFFE and U+FFFF', () => {
    expect(escapeXmlAttr('a\uFFFEb\uFFFFc')).toBe('abc')
  })

  it('strips lone surrogates but keeps valid astral pairs intact', () => {
    expect(escapeXmlAttr('a\uD800b')).toBe('ab')
    expect(escapeXmlAttr('a\uDC00b')).toBe('ab')
    expect(escapeXmlAttr('a\u{1F600}b')).toBe('a\u{1F600}b')
  })
})

describe('buildOpml — illegal characters cannot void the document (AC 7)', () => {
  // The failure this guards is whole-file, not per-row: one bad byte and no
  // reader can parse the export at all.
  it('still produces a parseable document when a title carries a C0 control', () => {
    const xml = buildOpml([{ url: 'https://a.example/f.xml', title: 'Bad\u0001Title' }], DATE)
    const parsed = parseOpml(xml)
    expect(parsed).toHaveLength(1)
    expect(parsed?.[0]?.title).toBe('BadTitle')
  })

  it('still produces a parseable document when a title carries a lone surrogate', () => {
    const xml = buildOpml([{ url: 'https://a.example/f.xml', title: 'Bad\uD800Title' }], DATE)
    const parsed = parseOpml(xml)
    expect(parsed).toHaveLength(1)
    expect(parsed?.[0]?.title).toBe('BadTitle')
  })
})

describe('toExportRows — title resolution (AC 8)', () => {
  const feed = (over: Partial<Feed> = {}) => mkFeed({ title: 'Feed Title', ...over })

  it('prefers the per-subscriber title override', () => {
    const rows = toExportRows([{ title: 'My Rename', feed: feed() }], decodeEntities)
    expect(rows[0]?.title).toBe('My Rename')
  })

  it('falls back to the DECODED feed title', () => {
    // The worked case from the plan: stored HTML-escaped, exported decoded.
    const rows = toExportRows([{ feed: feed({ title: 'Birdfy&#8217;s AT&amp;T review' }) }], decodeEntities)
    expect(rows[0]?.title).toBe('Birdfy’s AT&T review')
  })

  it('falls back to the url when both titles are absent', () => {
    const rows = toExportRows([{ feed: feed({ title: undefined }) }], decodeEntities)
    expect(rows[0]?.title).toBe('https://a.example/f.xml')
  })

  it('treats an empty-string and a whitespace-only title as unset', () => {
    expect(toExportRows([{ title: '', feed: feed() }], decodeEntities)[0]?.title).toBe('Feed Title')
    expect(toExportRows([{ title: '   ', feed: feed() }], decodeEntities)[0]?.title).toBe('Feed Title')
  })

  it('treats a title that is blank only AFTER decoding as unset', () => {
    // &nbsp; decodes to U+00A0, the NO-BREAK SPACE, rather than an ordinary
    // space (see `NAMED_ENTITIES` in src/lib/textDecode.ts). trim() strips
    // U+00A0 too, so the decoded title is still blank and the url fallback
    // fires. Checking blankness before decoding would export a title that
    // renders as nothing. This is the assertion that pins the ordering.
    const rows = toExportRows([{ feed: feed({ title: '&nbsp;' }) }], decodeEntities)
    expect(rows[0]?.title).toBe('https://a.example/f.xml')
  })

  it('skips a row whose feed did not populate, rather than throwing', () => {
    const rows = toExportRows([{ feed: 'bare-object-id' }, { feed: feed() }], decodeEntities)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.url).toBe('https://a.example/f.xml')
  })

  it('sets htmlUrl from siteUrl only when it is non-blank', () => {
    expect(toExportRows([{ feed: feed({ siteUrl: 'https://a.example' }) }], decodeEntities)[0]?.htmlUrl).toBe(
      'https://a.example',
    )
    expect(toExportRows([{ feed: feed({ siteUrl: '  ' }) }], decodeEntities)[0]?.htmlUrl).toBeUndefined()
  })
})

describe('toExportRows — folder resolution (AC 8)', () => {
  const feed = mkFeed({ title: 'A' })

  it('resolves a populated folder relationship to its name', () => {
    const rows = toExportRows([{ feed, folder: mkFolder('News') }], decodeEntities)
    expect(rows[0]?.folder).toBe('News')
  })

  it('treats a null/absent folder as folderless', () => {
    expect(toExportRows([{ feed, folder: null }], decodeEntities)[0]?.folder).toBeUndefined()
    expect(toExportRows([{ feed }], decodeEntities)[0]?.folder).toBeUndefined()
  })

  it('treats a BLANK folder name as folderless rather than an empty-labelled folder', () => {
    // Not cosmetic. An empty label survives buildOpml and parseOpml intact, but
    // runOpmlImport gates on `entry.folder?.trim()`, so re-importing silently
    // drops it — the export would promise a grouping the round trip cannot keep.
    // `Folders.name` is required, so this is only reachable via legacy or
    // direct-write data, which is exactly what the gate seeds.
    expect(toExportRows([{ feed, folder: mkFolder('   ') }], decodeEntities)[0]?.folder).toBeUndefined()
    expect(toExportRows([{ feed, folder: mkFolder('') }], decodeEntities)[0]?.folder).toBeUndefined()
  })

  it('treats a BARE ID folder as folderless rather than emitting the id', () => {
    // The quiet catastrophe this prevents: stringifying an unpopulated
    // relationship would export `6a5e92f545177909e4194361` as a folder name,
    // which looks plausible enough to survive a skim.
    const rows = toExportRows([{ feed, folder: '6a5e92f545177909e4194361' }], decodeEntities)
    expect(rows[0]?.folder).toBeUndefined()
  })
})

describe('buildOpml — ordering and determinism (AC 11)', () => {
  const rows = [
    { url: 'https://z.example/f.xml', title: 'Zeta', folder: 'banana' },
    { url: 'https://a.example/f.xml', title: 'Alpha', folder: 'Apple' },
    { url: 'https://m.example/f.xml', title: 'Mu' },
    { url: 'https://e.example/f.xml', title: 'Eta', folder: 'Éclair' },
    { url: 'https://s.example/f.xml', title: 'Sigma', folder: '\u{1F600} Emoji' },
    { url: 'https://b.example/f.xml', title: 'Beta', folder: 'Apple' },
  ]

  it('generates byte-identical output twice for the same input and date', () => {
    expect(buildOpml(rows, DATE)).toBe(buildOpml(rows, DATE))
  })

  it('is independent of input order', () => {
    // Twice-and-compare alone would pass for a serializer that just echoed
    // insertion order, so this pins that the SORT is what determines output.
    expect(buildOpml(rows, DATE)).toBe(buildOpml([...rows].reverse(), DATE))
  })

  it('orders folders by UTF-16 code unit, with folderless feeds last', () => {
    const xml = buildOpml(rows, DATE)
    const folders = [...xml.matchAll(/<outline text="([^"]*)" title="[^"]*">/g)].map((m) => m[1])
    // Uppercase before lowercase, accented and astral after both — this is code
    // unit order, NOT locale order. An astral folder is in the fixture on
    // purpose: without one, UTF-16 code-unit order and code-point order are
    // indistinguishable.
    expect(folders).toEqual(['Apple', 'banana', 'Éclair', '\u{1F600} Emoji'])

    const lastFolderEnd = xml.lastIndexOf('</outline>')
    const looseFeed = xml.indexOf('xmlUrl="https://m.example/f.xml"')
    expect(looseFeed).toBeGreaterThan(lastFolderEnd)
  })

  it('orders feeds within a folder by title', () => {
    const xml = buildOpml(rows, DATE)
    expect(xml.indexOf('Alpha')).toBeLessThan(xml.indexOf('Beta'))
  })

  it('breaks a title tie on url, so equal titles cannot shuffle', () => {
    const tied = [
      { url: 'https://b.example/f.xml', title: 'Same' },
      { url: 'https://a.example/f.xml', title: 'Same' },
    ]
    const xml = buildOpml(tied, DATE)
    expect(xml.indexOf('https://a.example')).toBeLessThan(xml.indexOf('https://b.example'))
  })

  it('compareLiteral is a pure code-unit comparison', () => {
    expect(compareLiteral('a', 'b')).toBe(-1)
    expect(compareLiteral('b', 'a')).toBe(1)
    expect(compareLiteral('a', 'a')).toBe(0)
    // localeCompare would call these equal-ish or order them the other way;
    // code-unit order puts all uppercase first.
    expect(compareLiteral('Z', 'a')).toBe(-1)
  })
})

// `pagination` and `depth` are query shape, and `scripts/gate-opml-export.mjs`
// drives both end to end: it seeds 13 subscriptions against Payload's 10-row
// default page and requires all 13 urls back (AC 9), and it requires the folder
// NAME in the export, which only a populated relationship can supply. A unit
// assertion on either value would only restate the shape of the object.
describe('buildExportQuery — the two load-bearing query properties (AC 5)', () => {
  // The `where` is READ AGAINST DOCUMENTS, never compared to a literal.
  // The global rule `tests-can-go-red`: a query is asserted by which documents it
  // admits, because a clause that is PRESENT BUT WRONG passes a shape
  // comparison. The evaluator models only the operators this query uses and
  // throws on any other, so a widened clause cannot read as "admits
  // everything".
  type Clause = Record<string, Record<string, unknown>>
  const admits = (row: Record<string, unknown>, where: Clause): boolean => {
    for (const [field, condition] of Object.entries(where)) {
      for (const [op, operand] of Object.entries(condition)) {
        if (op !== 'equals') throw new Error(`unmodelled query operator: ${op}`)
        if (String(row[field]) !== String(operand)) return false
      }
    }
    return true
  }

  const rows = [
    { id: 'sub-1', user: 'user-1' },
    { id: 'sub-2', user: 'user-2' },
    { id: 'sub-3', user: 'user-1' },
  ]

  it('admits the rows the exporting user owns, and no others', () => {
    const { where } = buildExportQuery('user-1')
    expect(rows.filter((row) => admits(row, where as unknown as Clause)).map((row) => row.id)).toEqual([
      'sub-1',
      'sub-3',
    ])
  })

  it('runs with access control on, as the second of two independent tenancy layers', () => {
    // WHAT THIS CANNOT OBSERVE. Either layer alone scopes the export to the
    // owner: `Subscriptions.read` is `ownerOnly` and injects the same
    // constraint the `where` above states, so neither layer can be
    // mutation-tested through the running product. The export is the one
    // endpoint where a tenancy mistake hands over an entire account, so both
    // layers are asserted here, and `scripts/gate-opml-export.mjs` is what
    // proves the endpoint end to end.
    expect(buildExportQuery('user-1').overrideAccess).toBe(false)
  })
})

describe('exportFilename (AC 6)', () => {
  it('dates the filename in UTC, not local time', () => {
    // 23:30 UTC on the 30th is already the 31st in +02:00 and still the 30th in
    // -05:00. Pinning UTC keeps the filename stable wherever the server runs.
    expect(exportFilename(new Date('2026-07-30T23:30:00Z'))).toBe('riverbed-subscriptions-2026-07-30.opml')
    expect(exportFilename(new Date('2026-01-05T00:00:00Z'))).toBe('riverbed-subscriptions-2026-01-05.opml')
  })
})

describe('buildOpml — round trip through the real parseOpml (AC 10)', () => {
  it('recovers every (url, title, folder) exactly', () => {
    const rows = [
      // Every character the escaper touches, in both a title and a folder.
      { url: 'https://a.example/f.xml?x=1&y=2', title: `A & B <c> "d" 'e'`, folder: `Tech & "Sci" <x>` },
      // Two feeds in one folder: a one-feed folder cannot reveal a stack bug.
      { url: 'https://b.example/f.xml', title: 'Second In Folder', folder: `Tech & "Sci" <x>` },
      // A folderless feed FOLLOWING a folder — the case that catches a folder
      // outline leaking onto the stack.
      { url: 'https://c.example/f.xml', title: 'Loose One' },
      { url: 'https://d.example/f.xml', title: 'Loose Two', htmlUrl: 'https://d.example' },
    ]
    const parsed = parseOpml(buildOpml(rows, DATE))
    const norm = (list: { url: string; title?: string; folder?: string }[]) =>
      [...list].map((r) => `${r.folder ?? ''}|${r.title ?? ''}|${r.url}`).sort()
    expect(norm(parsed ?? [])).toEqual(norm(rows))
  })

  it('round-trips a feed title that was stored HTML-encoded', () => {
    // The full pipeline: stored encoded -> decoded by toExportRows -> escaped by
    // buildOpml -> decoded again by parseOpml. If any leg is not an inverse, the
    // recovered title differs from the decoded original.
    const rows = toExportRows(
      [{ feed: mkFeed({ title: 'Birdfy&#8217;s AT&amp;T review' }) }],
      decodeEntities,
    )
    const parsed = parseOpml(buildOpml(rows, DATE))
    expect(parsed?.[0]?.title).toBe('Birdfy’s AT&T review')
  })

  it('round-trips an apostrophe, which is emitted as a numeric reference', () => {
    const rows = [{ url: 'https://a.example/f.xml', title: "It's Here", folder: "Nick's" }]
    const parsed = parseOpml(buildOpml(rows, DATE))
    expect(parsed?.[0]?.title).toBe("It's Here")
    expect(parsed?.[0]?.folder).toBe("Nick's")
  })
  // Regression: the strip order used to FABRICATE a character. Found by review
  // 2026-08-03, reproduced before fixing — `\uD800` + `\u0001` + `\uDC00` is a
  // lone high surrogate, an illegal control, and a lone low surrogate. Removing
  // the control first joined the two surrogates into U+10000, a character that
  // was never in the title, and it survived to the exported document.
  describe('stripping order', () => {
    const HIGH = '\uD800'
    const LOW = '\uDC00'

    it('drops both lone surrogates instead of joining them across a removed control', () => {
      const title = `a${HIGH}\u0001${LOW}b`
      const xml = buildOpml([{ url: 'https://x.invalid/f', title }], DATE)
      // The astral character must not appear...
      expect(xml).not.toContain('\u{10000}')
      // ...and neither surrogate may survive alone either.
      expect(xml).not.toContain(HIGH)
      expect(xml).not.toContain(LOW)
      // The legitimate characters either side are kept.
      expect(xml).toContain('text="ab"')
    })

    it('still removes a plain illegal control on its own', () => {
      const xml = buildOpml([{ url: 'https://x.invalid/f', title: 'a\u0001b' }], DATE)
      expect(xml).toContain('text="ab"')
    })

    it('keeps a REAL astral character that was genuinely in the title', () => {
      // The counterpart the fix must not break: a properly paired surrogate is a
      // character and has to survive.
      const xml = buildOpml([{ url: 'https://x.invalid/f', title: 'a\u{1F600}b' }], DATE)
      expect(xml).toContain('a\u{1F600}b')
    })
  })

})
