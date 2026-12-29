// The two LOW findings of pre-pr-review-2.md. Each test states the wanted behaviour, so a
// red test is a finding that is still open.
// WHAT THIS CANNOT OBSERVE: nothing is stored here, so a second copy shows as a new hash.
import { describe, expect, it } from 'vitest'

import type { FetchDeps } from '../../../../src/lib/feedFetcher'

const { fetchFeed } = (await import(
  process.env.FETCHER ?? '../../../../src/lib/feedFetcher'
)) as typeof import('../../../../src/lib/feedFetcher')

const LATIN = 'text/xml; charset=ISO-8859-1'
const read = async (body: Uint8Array) => {
  const deps: FetchDeps = {
    fetchImpl: async () => new Response(body as BodyInit, { status: 200, headers: { 'content-type': LATIN } }),
    lookup: async () => ({ address: '93.184.216.34' }),
    now: () => Date.now(),
    sleep: async () => {},
  }
  return (await fetchFeed({ url: 'https://odd.example/feed', scope: 'interactive' }, deps)).items!
}
const rss = (...items: [guid: string, title: string][]) =>
  `<rss version="2.0"><channel><title>Odd</title>${items.map(([g, t]) => `<item><guid>${g}</guid><title>${t}</title></item>`).join('')}</channel></rss>`
const latin1 = (text: string) => Buffer.from(text, 'latin1')
const utf8 = (text: string) => {
  const [before, ...rest] = text.split('CUT')
  return Buffer.concat([Buffer.from(before), ...rest.flatMap((part) => [Buffer.from([0xc3]), Buffer.from(part)])])
}

describe('1. a small ISO-8859-1 feed whose accents mostly sit before a symbol', () => {
  const [one, two, three]: [string, string][] = [
    ['1', 'NESCAFÉ® Gold'],
    ['2', 'NESCAFÉ® Classic'],
    ['https://x.test/café', 'Coffee'],
  ]
  it('is read by its label', async () => {
    expect((await read(latin1(rss(one, two, three)))).map((item) => item.title)).toEqual(['NESCAFÉ® Gold', 'NESCAFÉ® Classic', 'Coffee'])
  })
  it('keeps the hash of an item when a later post tips the balance', async () => {
    const before = (await read(latin1(rss(one, two, three)))).at(-1)!
    const after = (await read(latin1(rss(['4', 'Crème brûlée'], one, two, three)))).at(-1)!
    expect(after.guidHash).toBe(before.guidHash)
  })
})

describe('2. a wrongly labelled UTF-8 feed that is not mostly whole characters', () => {
  const cafe: [string, string] = ['https://x.test/café', 'Coffee']
  it.each([
    ['one whole character and one cut one', [cafe, ['2', 'xCUT']]],
    ['published replacement characters and one cut one', [cafe, ['2', 'don\ufffdt, won\ufffdt'], ['3', 'Crème xCUT']]],
  ] as [string, [string, string][]][])('keeps the hash of the item with nothing wrong (%s)', async (_label, items) => {
    const [clean] = await read(utf8(rss(cafe)))
    expect((await read(utf8(rss(...items))))[0].guidHash).toBe(clean.guidHash)
  })
})
