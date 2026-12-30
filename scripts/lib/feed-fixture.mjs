// Feeds served from loopback, for a gate that needs a publisher.
//
// A gate that reads a live publisher goes red when that publisher changes or is
// down, and it cannot run in CI. This serves the same answers from loopback.
//
// ⚠ THE DEV SERVER NEEDS `ALLOW_LOOPBACK_FETCH=1`. Without it every add fails with
// "forbidden target".
//
// The port is whatever the system hands out, so two lanes can run at once.
//
// ONE SERVER, THREE HOST NAMES. The app leaves two seconds between two fetches from the
// same host name (`PER_HOST_SPACING_MS` in `src/lib/feedFetcher.ts`), so a gate whose
// feeds all sit on one name spends most of its time in that gap. `origins` gives three
// names for the same routes. Every one is on loopback, so the purge rules know it.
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
 * Answer on 127.0.0.1 and ::1 at ONE port. `localhost` resolves to either one,
 * depending on the machine. The system picks the port for the first and the second has
 * to take the same, so a port that is busy there is given back and another one tried.
 */
export const listenOnLoopback = async (answer, tries = 10) => {
  const listen = (port, host) =>
    new Promise((resolve, reject) => {
      const server = createServer(answer)
      server.once('error', reject)
      server.listen(port, host, () => resolve(server))
    })
  const stop = (server) =>
    new Promise((resolve) => {
      server.close(resolve)
      server.closeAllConnections()
    })
  const v4 = await listen(0, '127.0.0.1')
  const { port } = v4.address()
  try {
    const v6 = await listen(port, '::1')
    return {
      port,
      /** The same routes under three host names, so three feeds do not wait for each other. */
      origins: [`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`],
      /** Resolves once both sockets are closed, kept-alive connections included. */
      close: () => Promise.all([stop(v4), stop(v6)]),
    }
  } catch (err) {
    await stop(v4)
    if (err.code !== 'EADDRINUSE' || tries <= 1) throw err
    return listenOnLoopback(answer, tries - 1)
  }
}

/**
 * Serve `routes` (a pathname to its body, or to `{ body, delayMs }` for a publisher
 * that answers late) on loopback. An unknown path is a 404.
 *
 * Every answer carries an ETag, and a request that sends it back gets a 304, as a
 * real publisher does.
 */
export const serveFeedFixtures = async (routes) => {
  const answer = async (req, res) => {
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
  }
  const { origins, close } = await listenOnLoopback(answer)
  return { origin: origins[0], origins, close }
}
