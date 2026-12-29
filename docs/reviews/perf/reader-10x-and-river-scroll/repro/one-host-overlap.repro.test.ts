import type { Payload } from 'payload'
import { expect, it, vi } from 'vitest'

// Three feeds on three hosts, each redirecting to one shared host that takes 3.5
// seconds to answer. The real poll cycle and the real fetcher run; only DNS, the
// wire and Payload are stand-ins.
//
// WHAT THIS CANNOT OBSERVE. Payload is a stub, so nothing here proves a write.

const shared = vi.hoisted(() => ({ live: 0, peak: 0, requests: 0 }))

vi.mock('node:dns/promises', () => ({ lookup: async () => ({ address: '93.184.216.34', family: 4 }) }))
vi.mock('undici', () => ({
  Agent: class {
    async destroy() {}
  },
  fetch: async (input: string) => {
    const url = new URL(input)
    if (url.hostname !== 'shared.test') {
      return new Response(null, { status: 302, headers: { location: `https://shared.test/${url.hostname}` } })
    }
    shared.requests += 1
    shared.live += 1
    shared.peak = Math.max(shared.peak, shared.live)
    await new Promise((resolve) => setTimeout(resolve, 3_500))
    shared.live -= 1
    return new Response('<rss version="2.0"><channel><title>t</title></channel></rss>', { status: 200 })
  },
}))
vi.mock('@/lib/feedClaim', () => ({ claimFeedForFetch: async () => true }))
vi.mock('@/lib/faviconResolver', () => ({ revalidateDueDomains: async () => {}, resolveMissingFavicons: async () => 0 }))

import { runPollCycle } from '@/lib/pollFeeds'

it('sends one request at a time to a host that several feeds redirect to', async () => {
  const feeds = ['a', 'b', 'c'].map((name) => ({
    id: name,
    url: `https://${name}.test/feed`,
    canonicalUrl: `https://${name}.test/feed`,
    consecutiveFailures: 0,
  }))
  const payload = {
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    find: async ({ collection }: { collection: string }) => {
      if (collection === 'subscriptions') return { docs: feeds.map(({ id }) => ({ feed: id })) }
      return { docs: collection === 'feeds' ? feeds : [] }
    },
    update: async () => ({}),
  } as unknown as Payload

  await runPollCycle(payload)

  expect(shared.requests).toBe(3)
  expect(shared.peak).toBe(1)
}, 30_000)
