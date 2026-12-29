// Review 3. Hostile feeds, each under the 5 MB body cap, through the real `fetchFeed`.
// Run one case at a time, from the repo root:
//   node --max-old-space-size=1024 docs/reviews/riverbed-52/repro/hostile-links.mjs <case> [items]
// Cases: site39k, site, host, ordinary. Red is a heap crash (exit 134), or `host` taking seconds.
// No server, database or network. FETCHER=<path to another feedFetcher.ts> runs that copy.
import { registerHooks } from 'node:module'
import { resolve as path } from 'node:path'
import { pathToFileURL } from 'node:url'

registerHooks({
  resolve: (name, context, next) => {
    try {
      return next(name, context)
    } catch (err) {
      if (name.startsWith('.')) return next(`${name}.ts`, context)
      throw err
    }
  },
})
const { fetchFeed } = await import(pathToFileURL(path(process.env.FETCHER ?? 'src/lib/feedFetcher.ts')).href)

const rss = (site, items) =>
  `<rss version="2.0"><channel><title>x</title><link>${site}</link>${items}</channel></rss>`
const count = Number(process.argv[3] ?? 0)
const distinct = (n) => Array.from({ length: n }, (_, i) => String.fromCodePoint(0x4e00 + ((i * 7919) % 20000))).join('')
const cases = {
  // One long site address, and many items whose link is one letter.
  site: () => rss(`https://x.example/${'a'.repeat(2_400_000)}/`, '<item><link>a</link></item>'.repeat(count || 90_000)),
  // The same, with a site address short enough for Payload to store.
  site39k: () => rss(`https://x.example/${'a'.repeat(39_000)}/`, '<item><link>a</link></item>'.repeat(count || 180_000)),
  // Full links, each with a host name of 5,000 different characters: slow to check, not large.
  host: () => rss('https://x.example/', `<item><link>http://${distinct(5_000)}/</link></item>`.repeat(count || 319)),
  // The control: the same number of items with an ordinary site address.
  ordinary: () => rss('https://x.example/', '<item><link>a</link></item>'.repeat(count || 180_000)),
}
const body = Buffer.from(cases[process.argv[2]]())
const started = performance.now()
const result = await fetchFeed(
  { url: 'https://feed.example/rss', scope: 'interactive' },
  {
    fetchImpl: async () => new Response(body, { status: 200, headers: { 'content-type': 'text/xml' } }),
    lookup: async () => ({ address: '93.184.216.34' }),
    now: () => Date.now(),
    sleep: async () => {},
  },
)
console.log(
  JSON.stringify({
    case: process.argv[2],
    bodyMB: +(body.length / 2 ** 20).toFixed(2),
    items: result.items?.length,
    error: result.error,
    ms: Math.round(performance.now() - started),
    heapMB: Math.round(process.memoryUsage().heapUsed / 2 ** 20),
  }),
)
