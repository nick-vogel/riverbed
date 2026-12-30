// The finding of pre-pr-review-4.md. Each test states the wanted behaviour, so a red test is a
// finding that is still open. FETCHER=<path to another feedFetcher.ts> runs that copy.
// WHAT THIS CANNOT OBSERVE: what the app does with the link (`live-hostile-poll.mjs` shows that).
import { describe, expect, it } from 'vitest'

const { fetchFeed } = (await import(
  process.env.FETCHER ?? '../../../../src/lib/feedFetcher'
)) as typeof import('../../../../src/lib/feedFetcher')

const urlOf = async (link: string) => {
  const body = `<rss version="2.0"><channel><title>x</title><link>https://site.example/</link><item><link>${link}</link></item></channel></rss>`
  const { items } = await fetchFeed(
    { url: 'https://odd.example/feed', scope: 'interactive' },
    {
      fetchImpl: async () => new Response(body, { status: 200, headers: { 'content-type': 'text/xml' } }),
      lookup: async () => ({ address: '93.184.216.34' }),
      now: () => Date.now(),
      sleep: async () => {},
    },
  )
  return items![0].url
}
const HINDI = encodeURIComponent('भारत-के-प्रधानमंत्री-ने-नई-शिक्षा-नीति-पर-दिया-बड़ा-बयान')

describe('a link that starts with // and has a short host and a long path', () => {
  it.each([
    ['a Hindi headline in its path', `//site.example/news/${HINDI}/`],
    ['a long query', `//site.example/news/1?utm_source=rss&amp;utm_campaign=${'daily-news-'.repeat(25)}`],
  ])('is stored as a full URL (%s)', async (_label, link) => {
    expect(await urlOf(link)).toBe(`https:${link.replace('&amp;', '&')}`)
  })

  it('is stored as published when its host is what is long', async () => {
    const links = [`//${'a'.repeat(257)}/b`, `////${'a'.repeat(257)}/b`]
    expect(await Promise.all(links.map(urlOf))).toEqual(links)
  })
})
