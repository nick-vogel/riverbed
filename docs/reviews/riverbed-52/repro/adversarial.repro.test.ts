// Review 3. Each test states the wanted behaviour, so a red test is a finding that is still open.
// WHAT THIS CANNOT OBSERVE: the crash itself (`hostile-links.mjs` runs that, at full size), and how
// a real Mongo refuses an item. The refusal here is Payload's own ValidationError, thrown by a stand-in.
import { ValidationError, type Payload } from 'payload'
import { describe, expect, it } from 'vitest'

import { fetchFeed } from '../../../../src/lib/feedFetcher'
import { storeFeedItem } from '../../../../src/lib/storeFeedItem'

const read = (body: string) =>
  fetchFeed(
    { url: 'https://odd.example/feeds/all.xml', scope: 'interactive' },
    {
      fetchImpl: async () => new Response(body, { status: 200, headers: { 'content-type': 'text/xml' } }),
      lookup: async () => ({ address: '93.184.216.34' }),
      now: () => Date.now(),
      sleep: async () => {},
    },
  )

describe('1. relative links under a very long site address', () => {
  it('does not turn a small feed into a hundred times its size', async () => {
    const site = `https://x.example/${'a'.repeat(39_000)}/`
    const body = `<rss version="2.0"><channel><title>x</title><link>${site}</link>${'<item><link>a</link></item>'.repeat(2_000)}</channel></rss>`
    const { items } = await read(body)
    expect(items).toHaveLength(2_000)
    const stored = items!.reduce((sum, { url }) => sum + url!.length, 0)
    expect(stored / body.length).toBeLessThan(100)
  })
})

describe('2. a refused item in the log', () => {
  it('stays on one short line, whatever its guid holds', async () => {
    const lines: string[] = []
    const payload = {
      create: async () => {
        throw new ValidationError({ collection: 'items', errors: [{ message: 'too long', path: 'title' }] })
      },
      logger: { error: (line: string) => lines.push(line) },
    } as unknown as Payload
    const guid = `x\n[12:00:00] INFO: poll: cycle done (due 0)${'g'.repeat(100_000)}`
    await storeFeedItem(payload, { id: 'f1', canonicalUrl: 'https://odd.example/feed' }, { guidHash: 'h', guid })
    expect(lines).toHaveLength(1)
    expect(lines[0]).not.toContain('\n')
    expect(lines[0].length).toBeLessThan(1_000)
  })
})

describe('3. an Atom date that holds elements', () => {
  it('costs that entry its date only', async () => {
    const entry = (n: number, published: string) =>
      `<entry><title>${n}</title><link href="https://odd.example/${n}"/><published>${published}</published></entry>`
    const { error, items } = await read(
      `<feed xmlns="http://www.w3.org/2005/Atom"><title>Odd</title>${entry(1, '<length>5</length>')}${entry(2, '2026-07-16T12:00:00Z')}</feed>`,
    )
    expect(error).toBeUndefined()
    expect(items?.map(({ title, publishedAt }) => [title, publishedAt])).toEqual([['1', undefined], ['2', '2026-07-16T12:00:00.000Z']])
  })
})
