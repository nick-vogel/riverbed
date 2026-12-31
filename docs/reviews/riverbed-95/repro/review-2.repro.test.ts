import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

import { cleanExcerpt, decodeEntities } from '../../../../src/lib/textDecode'
import { computeUnreadSummary } from '../../../../src/lib/unreadSummary'

const nativeRequire = createRequire(import.meta.url)
const Parser = nativeRequire('rss-parser')

const listItem = async (summary: string) => {
  const payload = {
    find: async ({ collection }: { collection: string }) => {
      if (collection === 'subscriptions') return { docs: [{ id: 's1', feed: { id: 'f1', url: 'https://a.test/f' } }] }
      if (collection === 'items') return { docs: [{ id: 'i1', title: 'A', feed: 'f1', summary }] }
      return { docs: [] }
    },
    count: async () => ({ totalDocs: 1 }),
  }
  type Opts = Parameters<typeof computeUnreadSummary>[0]
  const { items } = await computeUnreadSummary({
    payload: payload as unknown as Opts['payload'],
    req: {} as Opts['req'],
    user: { id: 'u1' },
  })
  return items[0]
}

describe('riverbed#95 review-2 repro 1: listSummary splits HTML entities across index 1,500', () => {
  it('does not leave a broken numeric entity fragment from a real Atom <summary> or RSS CDATA feed', async () => {
    const pad = 'a'.repeat(1491)
    const atomXml =
      `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>T</title>` +
      `<entry><id>1</id><title>X</title><summary type="html"><![CDATA[${pad}Birdfy&#8217;s feeder keeps going.]]></summary></entry></feed>`
    const parsedAtom = await new Parser().parseString(atomXml)
    const atomStored = (parsedAtom.items[0].contentSnippet ?? parsedAtom.items[0].summary) as string
    expect(atomStored.slice(1497, 1504)).toBe('&#8217;')

    const rssXml =
      `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title>` +
      `<item><title>X</title><description><![CDATA[${pad}Birdfy&amp;#8217;s feeder keeps going.]]></description></item></channel></rss>`
    const parsedRss = await new Parser().parseString(rssXml)
    const rssStored = parsedRss.items[0].contentSnippet as string
    expect(rssStored.slice(1497, 1504)).toBe('&#8217;')

    for (const stored of [atomStored, rssStored]) {
      const item = await listItem(stored)
      expect(item.summaryCut).toBe(true)
      expect(decodeEntities(item.summary)).toBe(`${pad}Birdfy…`)
      expect(cleanExcerpt(item.summary)).toBe(`${pad}Birdfy…`)
    }
  })

  it('does not leave a broken named entity fragment before the ellipsis', async () => {
    const pad = 'a'.repeat(1497)
    const item = await listItem(`${pad}&mdash; and the rest of the article.`)
    expect(item.summaryCut).toBe(true)
    expect(decodeEntities(item.summary)).toBe(`${pad}…`)
  })
})

describe('riverbed#95 review-2 repro 2: listSummary strands a trailing U+200D ZWJ before the ellipsis', () => {
  it('backs off a dangling zero-width joiner when cutting inside a ZWJ emoji sequence', async () => {
    const pad = 'a'.repeat(1497)
    const item = await listItem(`${pad}👨‍👩‍👧‍👦 and the rest of the article.`)
    expect(item.summaryCut).toBe(true)
    expect(item.summary).toBe(`${pad}👨…`)
    expect(item.summary?.includes('\u200d…')).toBe(false)
  })
})
