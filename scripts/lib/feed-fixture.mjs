// Feeds served from loopback, for a gate that needs a publisher.
//
// A gate that reads a live publisher goes red when that publisher changes or is
// down, and it cannot run in CI. This serves the same answers from 127.0.0.1.
//
// ⚠ THE DEV SERVER NEEDS `ALLOW_LOOPBACK_FETCH=1`. Without it every add fails with
// "forbidden target: 127.0.0.1".
//
// The port is whatever the system hands out, so two lanes can run at once.
import { createServer } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'

const ATOM = 'application/atom+xml; charset=utf-8'
const HTML = 'text/html; charset=utf-8'

/** An Atom feed of `count` dated entries. `id` keeps its entry ids apart from another feed's. */
export const atomFeed = ({ id, title, count = 3 }) => `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>${title}</title>
  <link href="http://example.invalid/${id}/"/>
  <id>urn:riverbed:${id}</id>
  <updated>${new Date(Date.UTC(2026, 0, count)).toISOString()}</updated>${Array.from(
    { length: count },
    (_, i) => `
  <entry>
    <id>urn:riverbed:${id}:${i}</id>
    <title>${title} entry ${i}</title>
    <link href="http://example.invalid/${id}/${i}"/>
    <updated>${new Date(Date.UTC(2026, 0, 1 + i)).toISOString()}</updated>
    <summary>entry ${i}</summary>
  </entry>`,
  ).join('')}
</feed>`

/** A web page whose only job is to name its feed, for the autodiscovery path. */
export const pageNaming = (feedPath) =>
  `<!doctype html><html><head><title>Fixture page</title><link rel="alternate" type="application/atom+xml" href="${feedPath}"></head><body></body></html>`

/**
 * Serve `routes` (a pathname to its body, or to `{ body, delayMs }` for a publisher
 * that answers late) on 127.0.0.1. An unknown path is a 404.
 *
 * Every answer carries an ETag, and a request that sends it back gets a 304, as a
 * real publisher does.
 */
export const serveFeedFixtures = async (routes) => {
  const server = createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://fixture')
    const route = routes[pathname]
    if (route === undefined) {
      res.writeHead(404).end()
      return
    }
    const { body, delayMs = 0 } = typeof route === 'string' ? { body: route } : route
    if (delayMs > 0) await sleep(delayMs)
    const etag = `"${pathname}"`
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag }).end()
      return
    }
    res.writeHead(200, { 'Content-Type': body.startsWith('<!doctype') ? HTML : ATOM, ETag: etag }).end(body)
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const origin = `http://127.0.0.1:${server.address().port}`
  return {
    origin,
    /** Resolves once the socket is closed, kept-alive connections included. */
    close: () =>
      new Promise((resolve) => {
        server.close(resolve)
        server.closeAllConnections()
      }),
  }
}
