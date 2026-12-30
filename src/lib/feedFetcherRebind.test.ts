import { createServer, type Server } from 'node:http'
import { AddressInfo } from 'node:net'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { FetchDeps } from './feedFetcher'
import { defaultFetchDeps, fetchFeed } from './feedFetcher'

// DNS rebinding: the address `assertSafeUrl` validated must be the address the
// socket connects to.
//
// THE DEFECT. `assertSafeUrl` resolves the hostname, rejects forbidden ranges,
// and returns the URL. The fetch that follows connects BY HOSTNAME, which
// resolves a SECOND time. The two resolutions can differ — a short TTL, two A
// records, or an attacker flipping the record between the check and the connect
// — so a hostname can validate on a public address and connect to a private one.
// Redirect SSRF was already closed (every hop re-validates) and IP literals never
// had the gap; this is the connect-time window only.
//
// **WHY THIS TEST USES REAL SERVERS AND A REAL SOCKET.** The oracle has to be
// WHERE THE CONNECTION LANDED, which is the only thing the defect changes. A test
// that stubs `fetchImpl` and inspects the dispatcher it was handed is grading the
// shape of the code, not its behaviour: it would pass against a dispatcher that
// is built correctly and then ignored, and this repo has already paid twice for
// assertions that could not fail (a `page.route` interception that never fired,
// and a `waitForFunction` on a predicate that was already true).
//
// The two addresses are `::1` and `127.0.0.1`. They are both loopback, so both
// pass validation under `ALLOW_LOOPBACK_FETCH`, and they differ in ADDRESS FAMILY
// — which means two servers can hold the same port at once with no interface
// aliasing (`127.0.0.2` needs `ifconfig lo0 alias` on macOS and would make this
// test machine-dependent). The lookup hands out `::1` first and `127.0.0.1`
// after, so:
//
//   * pinned  → the request lands on the v6 server, always.
//   * unpinned→ validation sees `::1` from the injected lookup, and the socket
//               then resolves `rebind.test` through the REAL system resolver,
//               which is where the rebind would live. Measured against the
//               unfixed code the transport errors `fetch failed` (no such host in
//               real DNS) rather than reaching the v4 server — the injected
//               lookup was never consulted by the transport at all, which IS the
//               defect, stated more starkly than the rebind story. Either way the
//               assertion below is red without the pin.
//
// So the assertion is "the connection went where we validated", NOT "the
// connection was refused". The Asana task's gate note says refused, which is the
// right assertion for a design that RE-VALIDATES at connect time; it is the wrong
// one for a design that PINS, because pinning sends the request to the address
// that already passed. Pinning is what the task's own FIX SHAPE asks for and is
// strictly better: a legitimate host behind round-robin DNS keeps working instead
// of failing whenever the second lookup happens to return a different record.

// Chosen by the system in `beforeAll`. A fixed one broke this file whenever two
// worktrees ran the suite at the same time.
let PORT = 0
const HOSTNAME = 'rebind.test'

let v6Server: Server
let v4Server: Server
const hits: string[] = []

const FEED = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Rebind</title><link>http://rebind.test</link><description>d</description>
<item><guid>tag:rebind,1</guid><link>http://rebind.test/a</link><title>Only item</title></item>
</channel></rss>`

// 80 KiB, deliberately ABOVE undici's 64 KiB stream high-water mark. Below it a
// body is buffered eagerly and the request completes without anyone reading it,
// which is exactly why a 10-second teardown stall hid behind every small fixture
// in this repo.
const BIG_BODY = 'x'.repeat(80 * 1024)

const serve = (label: string) =>
  createServer((req, res) => {
    hits.push(label)
    if (req.url === '/redirect-big') {
      // A redirect whose own body is never read, pointing at the feed.
      res.writeHead(302, { location: '/feed.xml', 'content-type': 'text/html' })
      res.end(BIG_BODY)
      return
    }
    if (req.url === '/error-big') {
      res.writeHead(500, { 'content-type': 'text/html' })
      res.end(BIG_BODY)
      return
    }
    res.writeHead(200, { 'content-type': 'application/rss+xml' })
    res.end(FEED)
  })

const listen = (label: string, port: number, host: string) =>
  new Promise<Server>((resolve, reject) => {
    const server = serve(label)
    server.once('error', reject)
    server.listen(port, host, () => resolve(server))
  })

let priorLoopbackEnv: string | undefined

beforeAll(async () => {
  priorLoopbackEnv = process.env.ALLOW_LOOPBACK_FETCH
  // Both are required by `loopbackFetchAllowed()`, which is what makes a loopback
  // address pass `isForbiddenIp` at all. Without them BOTH addresses are
  // forbidden, every case throws, and the whole file would pass for the wrong
  // reason — so the precondition is asserted in its own test below.
  process.env.ALLOW_LOOPBACK_FETCH = '1'
  // Via `Object.assign` because `NODE_ENV` is typed readonly on `ProcessEnv`.
  // vitest already sets it to 'test'; this is belt and braces for a runner that
  // does not, and the precondition test below is what proves it took.
  if (!process.env.NODE_ENV) Object.assign(process.env, { NODE_ENV: 'test' })

  // The two families have to share ONE port, or an unpinned connect could not reach the
  // v4 server. The system picks it for v6, and another is tried when v4 cannot have it.
  for (let tries = 10; ; tries--) {
    v6Server = await listen('v6', 0, '::1')
    PORT = (v6Server.address() as AddressInfo).port
    try {
      v4Server = await listen('v4', PORT, '127.0.0.1')
      break
    } catch (err) {
      await new Promise<void>((r) => v6Server.close(() => r()))
      if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE' || tries <= 1) throw err
    }
  }
})

afterAll(async () => {
  // The env var is RESTORED, not just left set. It opens the loopback SSRF escape
  // hatch process-wide, and vitest's per-file process isolation is the only thing
  // containing it today — flipping to `isolate: false` or a shared threads pool
  // would leak an open hatch into every other test file. `feedFetcher.test.ts`
  // uses `vi.stubEnv` for the same reason.
  if (priorLoopbackEnv === undefined) delete process.env.ALLOW_LOOPBACK_FETCH
  else process.env.ALLOW_LOOPBACK_FETCH = priorLoopbackEnv
  await new Promise<void>((r) => v6Server.close(() => r()))
  await new Promise<void>((r) => v4Server.close(() => r()))
})

// A lookup that REBINDS: the first answer is the one validation sees, every
// answer after it is the attacker's. `calls` is exposed so a test can prove the
// second lookup never happened rather than inferring it.
const rebindingLookup = () => {
  const state = { calls: 0 }
  const lookup = async (_hostname: string) => {
    state.calls += 1
    return state.calls === 1 ? { address: '::1', family: 6 } : { address: '127.0.0.1', family: 4 }
  }
  return { lookup, state }
}

// The REAL fetch path. Built from `defaultFetchDeps` so `fetchImpl` is the
// module's OWN transport and a real socket is opened — overriding it would put a
// stub between the code and the thing being measured, which is the whole point of
// this file. Only `lookup` (the attacker) and `sleep` (politeness, not under
// test) are replaced.
const realDeps = (lookup: FetchDeps['lookup']): FetchDeps => ({
  ...defaultFetchDeps,
  lookup,
  sleep: async () => {},
})

// `scope` is REQUIRED on this branch (the Reddit rate-limit work made it so, to
// keep the 60-second Reddit budget off interactive paths). These tests fetch a
// loopback fixture, which is in no host class with a special budget, so the
// choice is immaterial to what they measure; 'interactive' is stated because a
// direct call from a test is not the poll cycle.
describe('DNS rebinding: the validated address is the address connected to', () => {
  it('loopback is permitted in this environment, so both addresses pass validation', async () => {
    // The other precondition, and the one that would make every assertion below
    // vacuous if it broke: with loopback forbidden, the fetch throws before it
    // ever reaches a socket and no server sees anything either way.
    hits.length = 0
    const { lookup } = rebindingLookup()
    const res = await fetchFeed({ url: `http://${HOSTNAME}:${PORT}/feed.xml`, scope: 'interactive' }, realDeps(lookup))
    expect(res.error).toBeUndefined()
    expect(hits.length).toBeGreaterThan(0)
  })

  it('connects to the address validation approved, not the rebound one', async () => {
    hits.length = 0
    const { lookup } = rebindingLookup()
    const res = await fetchFeed({ url: `http://${HOSTNAME}:${PORT}/feed.xml`, scope: 'interactive' }, realDeps(lookup))

    expect(res.error).toBeUndefined()
    expect(res.feedTitle).toBe('Rebind')
    // THE ASSERTION. Under the defect this reads ['v4'].
    expect(hits).toEqual(['v6'])
  })

  it('resolves the hostname exactly once, so there is no second answer to rebind with', async () => {
    // The mechanism, asserted directly. The test above says where the packet
    // went; this says why, and it fails loudly if a future change reintroduces a
    // connect-time resolve even while the address happens to match.
    hits.length = 0
    const { lookup, state } = rebindingLookup()
    await fetchFeed({ url: `http://${HOSTNAME}:${PORT}/feed.xml`, scope: 'interactive' }, realDeps(lookup))
    expect(state.calls).toBe(1)
  })

  it('returns promptly when a hop is a redirect with a large unread body', async () => {
    // REGRESSION, and it shipped inside the fix for the rebinding hole itself.
    //
    // The per-hop dispatcher was torn down with `Agent.close()`, which waits for
    // in-flight requests. A response whose body is never read is never complete,
    // so the two exits that hand `res` back unread — a redirect and any non-2xx —
    // blocked until the request's own AbortSignal fired: ten seconds, per feed.
    //
    // It hid because SIZE decides it. Under undici's 64 KiB stream high-water mark
    // the body is buffered eagerly and the request completes on its own, and every
    // fixture in this repo is a few hundred bytes. So the body here is 80 KiB
    // deliberately, and the assertion is WALL CLOCK, because the defect changes
    // nothing else — same status, same redirect target, same parse result.
    hits.length = 0
    const t0 = Date.now()
    const { lookup } = rebindingLookup()
    const res = await fetchFeed({ url: `http://${HOSTNAME}:${PORT}/redirect-big`, scope: 'interactive' }, realDeps(lookup))
    const elapsed = Date.now() - t0

    expect(res.error).toBeUndefined()
    expect(res.feedTitle).toBe('Rebind')
    // Generous by two orders of magnitude against the 10s stall, so this measures
    // the defect and not the machine.
    expect(elapsed).toBeLessThan(2_000)
  })

  it('returns promptly when the response is a non-2xx with a large unread body', async () => {
    // The other unread-body exit. A dead feed serving a big HTML error page is the
    // ordinary case this protects — and `faviconResolver` asks every origin for
    // /favicon.ico, where a site without one answers with exactly that.
    hits.length = 0
    const t0 = Date.now()
    const { lookup } = rebindingLookup()
    const res = await fetchFeed({ url: `http://${HOSTNAME}:${PORT}/error-big`, scope: 'interactive' }, realDeps(lookup))
    const elapsed = Date.now() - t0

    expect(res.error).toBeDefined()
    expect(elapsed).toBeLessThan(2_000)
  })

  it('still refuses a hostname whose FIRST resolution is forbidden', async () => {
    // The positive control for the guard itself. Without it, "pin whatever the
    // first lookup said" would pass every assertion above while happily
    // connecting to 10.0.0.1.
    hits.length = 0
    const res = await fetchFeed(
      { url: `http://${HOSTNAME}:${PORT}/feed.xml`, scope: 'interactive' },
      realDeps(async () => ({ address: '10.1.2.3', family: 4 })),
    )
    expect(res.error).toMatch(/forbidden target/)
    expect(hits).toEqual([])
  })
})
