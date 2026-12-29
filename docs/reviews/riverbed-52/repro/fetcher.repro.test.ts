// Each test states the wanted behaviour, so a red test is a finding that is still open.
// WHAT THIS CANNOT OBSERVE: nothing is stored here. `live-odd-feeds.mjs` covers the
// same feeds against a real server and Mongo.
import { describe, expect, it } from 'vitest'

import type { FetchDeps } from '../../../../src/lib/feedFetcher'

const { fetchFeed } = (await import(
  process.env.FETCHER ?? '../../../../src/lib/feedFetcher'
)) as typeof import('../../../../src/lib/feedFetcher')

const read = (body: string | Uint8Array, contentType = 'text/xml') => {
  const deps: FetchDeps = {
    fetchImpl: async () => new Response(body as BodyInit, { status: 200, headers: { 'content-type': contentType } }),
    lookup: async () => ({ address: '93.184.216.34' }),
    now: () => Date.now(),
    sleep: async () => {},
  }
  return fetchFeed({ url: 'https://odd.example/feeds/all.xml', scope: 'interactive' }, deps)
}
const rss = (items: string) =>
  `<?xml version="1.0"?><rss version="2.0"><channel><title>Odd</title><link>https://odd.example</link>${items}</channel></rss>`
const atom = (inside: string, attrs = '') =>
  `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"${attrs}>${inside}</feed>`
const withStrayByte = (text: string) => {
  const [before, after] = text.split('STRAY')
  return Buffer.concat([Buffer.from(before), Buffer.from([0xc3]), Buffer.from(after)])
}

describe('1. a UTF-8 feed with a wrong label and one cut character', () => {
  const cafe = '<item><guid>https://x.test/café</guid><title>Café ☕</title></item>'
  const other = (text: string) => `<item><guid>2</guid><title>Two</title><description>${text}</description></item>`

  it.each(['text/xml; charset=ISO-8859-1', 'text/xml; charset=windows-1251', 'text/xml; charset=Shift_JIS'])(
    'keeps the hash and title of the item that has nothing wrong with it (%s)',
    async (label) => {
      const [clean] = (await read(Buffer.from(rss(cafe + other('fine'))), label)).items!
      const [beside] = (await read(withStrayByte(rss(cafe + other('cutSTRAY'))), label)).items!
      expect([beside.title, beside.guidHash]).toEqual([clean.title, clean.guidHash])
    },
  )
})

describe('2. a feed title or description with attributes and no text', () => {
  it('is read as absent, as it is for an item', async () => {
    const entry = '<entry><title>One</title><link href="https://odd.example/1"/></entry>'
    expect((await read(atom(`<title type="text"></title>${entry}`))).feedTitle).toBeUndefined()
    const channel = '<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><description type="html"/><item><guid>1</guid></item></channel></rss>'
    expect((await read(channel)).feedDescription).toBeUndefined()
  })
})

describe('an Atom date with white space around it', () => {
  it('is read, as it is for RSS', async () => {
    const result = await read(atom('<entry><title>One</title><published>\n  2026-07-16T12:00:00Z\n</published></entry>'))
    expect(result.items![0].publishedAt).toBe('2026-07-16T12:00:00.000Z')
  })
})

describe('a guid that holds only white space', () => {
  it.each(['<guid> </guid>', '<guid>\n</guid>'])('falls back to the link (%j)', async (guid) => {
    const items = [1, 2, 3].map((n) => `<item>${guid}<link>https://odd.example/${n}</link></item>`).join('')
    expect(new Set((await read(rss(items))).items!.map((item) => item.guidHash)).size).toBe(3)
  })
})

describe('UTF-16 with no byte order mark', () => {
  const feed = (prolog = '') => `${prolog}<rss version="2.0"><channel><title>Café</title></channel></rss>`
  const le = (text: string) => new Uint8Array(Buffer.from(text, 'utf16le'))
  const be = (text: string) => new Uint8Array(Buffer.from(text, 'utf16le').swap16())
  const declared = '<?xml version="1.0" encoding="UTF-16"?>'

  it.each([
    ['little-endian, utf-16le label', le(feed()), 'text/xml; charset=utf-16le'],
    ['big-endian, utf-16be label', be(feed()), 'text/xml; charset=utf-16be'],
    ['little-endian, utf-16 label', le(feed()), 'text/xml; charset=utf-16'],
    ['big-endian, utf-16 label', be(feed()), 'text/xml; charset=utf-16'],
    ['little-endian, XML declaration only', le(feed(declared)), 'text/xml'],
    ['big-endian, XML declaration only', be(feed(declared)), 'text/xml'],
  ])('is read (%s)', async (_label, body, contentType) => {
    expect((await read(body, contentType)).feedTitle).toBe('Café')
  })
})

describe('a relative link in an Atom feed that sets xml:base', () => {
  it('is resolved against xml:base', async () => {
    const body = atom(
      '<link href="https://odd.example/"/><entry xml:base="https://real.test/blog/"><title>One</title><link href="p/1"/></entry>',
      ' xml:base="https://real.test/"',
    )
    expect((await read(body)).items![0].url).toBe('https://real.test/blog/p/1')
  })
})

describe('text that rss-parser leaves inside an object', () => {
  it('keeps an XHTML title', async () => {
    const title = '<title type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">Less is <em>more</em></div></title>'
    expect((await read(atom(`<entry>${title}<link href="https://odd.example/1"/></entry>`))).items![0].title).toMatch(/Less is/)
  })
  it('keeps a link given as an attribute', async () => {
    expect((await read(rss('<item><guid>1</guid><link href="https://odd.example/1"/></item>'))).items![0].url).toBe('https://odd.example/1')
  })
})

describe('an Atom link with text and no attributes', () => {
  it('costs that entry its link and not the whole feed', async () => {
    const result = await read(atom('<entry><title>One</title><link>https://odd.example/1</link></entry><entry><title>Two</title><link href="https://odd.example/2"/></entry>'))
    expect(result.items).toHaveLength(2)
  })
})
