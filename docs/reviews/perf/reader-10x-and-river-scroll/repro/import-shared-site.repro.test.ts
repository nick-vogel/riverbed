// Repro for pre-PR review 1, finding 6. Two OPML entries on different feed hosts
// whose sites share one host, scheduled by the real pool and sent through the real
// fetcher. Each task makes the requests `addFeedForUser` makes, in its order.
import { expect, it } from 'vitest'

import { fetchBinary, fetchFeed } from '@/lib/feedFetcher'
import { hostKeysOf, runPerHost } from '@/lib/hostPool'

const RSS = '<?xml version="1.0"?><rss><channel><title>t</title></channel></rss>'

it('never has two requests to one host in flight', async () => {
  const active: string[] = []
  let peak = 0
  const deps = {
    now: () => performance.now() * 20,
    sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms / 20)),
    lookup: async () => ({ address: '93.184.216.34' }),
    fetchImpl: async (url: string) => {
      const { hostname } = new URL(url)
      active.push(hostname)
      peak = Math.max(peak, active.filter((h) => h === 'www.site.example').length)
      await new Promise((resolve) => setTimeout(resolve, 2_900 / 20))
      active.splice(active.indexOf(hostname), 1)
      return new Response(RSS, { status: 200 })
    },
  }
  await runPerHost(['https://feeds-a.example/x', 'https://feeds-b.example/x'], 6, (url) => hostKeysOf(url), async (url) => {
    await fetchFeed({ url, scope: 'interactive' }, deps as never)
    await fetchBinary('https://www.site.example/favicon.ico', { scope: 'interactive' }, deps as never)
  })
  expect(peak).toBe(1)
})
