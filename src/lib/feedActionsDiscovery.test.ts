import type { Payload, PayloadRequest } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import type { User } from '../payload-types'

import { addFeedForUser } from './feedActions'

// Adding a site by its address (riverbed#114). The real fetcher and the real parser run
// against a stand-in site, and each case reads what the site was asked for and what was stored.
//
// WHAT THIS CANNOT OBSERVE. No real server, DNS or clock, so the time saved is not measured
// here. `node scripts/gate-poll.mjs` adds a page by its address on a running app.

type Answer = () => Response
let site: Record<string, Answer[]> = {}
let asked: string[] = []

/** The answers for an address in order, the last one again after that. */
const answer = (url: string): Response => {
  asked.push(url)
  const answers = site[url] ?? [() => new Response('', { status: 404 })]
  return (answers.length > 1 ? answers.shift()! : answers[0])()
}

vi.mock('./feedFetcher', async (importOriginal) => {
  const real = await importOriginal<typeof import('./feedFetcher')>()
  const deps = {
    fetchImpl: async (url: unknown) => answer(String(url)),
    lookup: async () => ({ address: '93.184.216.34' }),
    now: () => Date.now(),
    sleep: async () => {},
  }
  return {
    ...real,
    fetchFeed: (feed: Parameters<typeof real.fetchFeed>[0]) => real.fetchFeed(feed, deps),
    fetchAndDiscover: (url: string, scope: 'interactive') => real.fetchAndDiscover(url, scope, deps),
  }
})
vi.mock('./faviconResolver', () => ({ resolveFeedFavicon: async () => {} }))

const PAGE = 'https://blog.example/'
const FEED = 'https://blog.example/feed.xml'
const MB = 1024 * 1024
// What the XML parser says of an ordinary page, which is what the add shows today.
const NOT_XML = 'Unexpected close tag\nLine: 0\nColumn: 100\nChar: >'

const link = (href: string) => `<link rel="alternate" type="application/rss+xml" href="${href}">`
const pageWith = (href: string) => `<!doctype html><html><head>${link(href)}</head><body>Hello</body></html>`
const send =
  (body: BodyInit, headers: Record<string, string> = { 'content-type': 'text/html' }): Answer =>
  () =>
    new Response(body, { status: 200, headers })
const status = (code: number, headers: Record<string, string> = {}): Answer => () => new Response(null, { status: code, headers })
const page = send(pageWith('/feed.xml'))
const feed = send(
  '<rss version="2.0"><channel><title>Blog</title><item><guid>1</guid><title>One</title></item></channel></rss>',
)
/** A page of exactly `bytes` bytes. */
const pageOf = (bytes: number): Answer => {
  const start = pageWith('/feed.xml')
  return send(start + ' '.repeat(bytes - start.length))
}
/** The whole feed link arrives, and then the connection breaks. */
const cutOff: Answer = () =>
  new Response(
    new ReadableStream({
      start: (body) => body.enqueue(new TextEncoder().encode(pageWith('/feed.xml'))),
      pull: (body) => body.error(new Error('the connection broke')),
    }),
  )

const stored = { feeds: [] as Record<string, unknown>[] }
const payload = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  find: async () => ({ docs: [], totalDocs: 0 }),
  create: async ({ collection, data }: { collection: string; data: Record<string, unknown> }) => {
    if (collection === 'feeds') stored.feeds.push(data)
    return { id: `${collection}-1`, ...data }
  },
} as unknown as Payload

/** One add: the address stored, or the error shown, and how often the page was asked for. */
const add = async (answers: Record<string, Answer[]>, url = PAGE) => {
  site = { [FEED]: [feed], ...answers }
  asked = []
  stored.feeds = []
  const result = await addFeedForUser(payload, {} as PayloadRequest, { id: 'u1' } as User, url)
  return {
    found: result.ok ? stored.feeds[0].url : `error: ${result.error}`,
    pageRequests: asked.filter((each) => each === PAGE).length,
  }
}

describe('adding a site by its address', () => {
  it('asks for the page once when the first answer was whole, and again after any other answer', async () => {
    expect({
      'a normal page': await add({ [PAGE]: [page] }),
      'exactly 2 MB': await add({ [PAGE]: [pageOf(2 * MB)] }),
      '503, then the page': await add({ [PAGE]: [status(503), page] }),
      '429, then the page': await add({ [PAGE]: [status(429), page] }),
      'nothing, then the page': await add({ [PAGE]: [send(''), page] }),
      'cut off, then the page': await add({ [PAGE]: [cutOff, page] }),
      'one byte over 2 MB, then a small page': await add({ [PAGE]: [pageOf(2 * MB + 1), page] }),
    }).toEqual({
      'a normal page': { found: FEED, pageRequests: 1 },
      'exactly 2 MB': { found: FEED, pageRequests: 1 },
      '503, then the page': { found: FEED, pageRequests: 2 },
      '429, then the page': { found: FEED, pageRequests: 2 },
      'nothing, then the page': { found: FEED, pageRequests: 2 },
      'cut off, then the page': { found: FEED, pageRequests: 2 },
      'one byte over 2 MB, then a small page': { found: FEED, pageRequests: 2 },
    })
  })

  it('resolves a relative link against the address after the redirect', async () => {
    const moved = 'https://www.blog.example/en/'
    const found = await add({
      [PAGE]: [status(302, { location: moved })],
      [moved]: [send(pageWith('feed.xml'))],
      'https://www.blog.example/en/feed.xml': [feed],
    })
    expect(found).toEqual({ found: 'https://www.blog.example/en/feed.xml', pageRequests: 1 })
    expect(asked).toEqual([PAGE, moved, 'https://www.blog.example/en/feed.xml'])
  })

  it('reads a charset that only a meta tag names', async () => {
    // フィード in Shift_JIS. Read as UTF-8, the address is a different one.
    const name = Buffer.from([0x83, 0x74, 0x83, 0x42, 0x81, 0x5b, 0x83, 0x68])
    const [before, after] = pageWith('/NAME.xml').replace('<head>', '<head><meta charset="Shift_JIS">').split('NAME')
    const address = 'https://blog.example/%E3%83%95%E3%82%A3%E3%83%BC%E3%83%89.xml'
    const body = Buffer.concat([Buffer.from(before), name, Buffer.from(after)])
    expect(await add({ [PAGE]: [send(new Uint8Array(body))], [address]: [feed] })).toEqual({ found: address, pageRequests: 1 })
  })

  it('finds the link in a page that is valid XML', async () => {
    const xhtml =
      '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Blog</title>' +
      `${link('/feed.xml').replace('>', '/>')}</head><body><p>Hello</p></body></html>`
    expect(await add({ [PAGE]: [send(xhtml)] })).toEqual({ found: FEED, pageRequests: 1 })
  })

  it('shows the same error as before, for a page with no feed link and for one that is too large', async () => {
    const none = send(pageWith('/feed.xml').replace('alternate', 'something'))
    expect({ none: await add({ [PAGE]: [none] }), large: await add({ [PAGE]: [pageOf(3 * MB)] }) }).toEqual({
      none: { found: `error: ${NOT_XML}`, pageRequests: 1 },
      large: { found: `error: ${NOT_XML}`, pageRequests: 2 },
    })
  })

  it('still refuses a private address that a page names', async () => {
    const found = await add({ [PAGE]: [send(pageWith('http://169.254.169.254/feed.xml'))], 'http://169.254.169.254/feed.xml': [feed] })
    expect(found).toEqual({ found: 'error: forbidden target: 169.254.169.254 resolves to 169.254.169.254', pageRequests: 1 })
    expect(asked).toEqual([PAGE])
  })
})
