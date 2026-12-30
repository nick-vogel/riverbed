import { Server, createServer } from 'node:net'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { atomFeed, listenOnLoopback, serveFeedFixtures } from './feed-fixture.mjs'

const DELAY_MS = 150
const body = atomFeed({ id: 'slow', title: 'Slow' })

let fixture
afterEach(async () => {
  await fixture?.close()
  fixture = undefined
})

const timed = async (path, headers) => {
  const started = performance.now()
  const res = await fetch(`${fixture.origin}${path}`, { headers })
  return { status: res.status, text: await res.text(), etag: res.headers.get('etag'), ms: performance.now() - started }
}

describe('a delayed fixture route', () => {
  it('holds back the full answer and the 304, because a refresh of an added feed gets the 304', async () => {
    fixture = await serveFeedFixtures({ '/slow.xml': { body, delayMs: DELAY_MS } })

    const full = await timed('/slow.xml')
    expect(full).toMatchObject({ status: 200, text: body })
    expect(full.ms).toBeGreaterThanOrEqual(DELAY_MS - 5)

    const unchanged = await timed('/slow.xml', { 'If-None-Match': full.etag })
    expect(unchanged.status).toBe(304)
    expect(unchanged.ms).toBeGreaterThanOrEqual(DELAY_MS - 5)
  })
})

describe('the three host names', () => {
  it('answer the same route under three different names, whichever family localhost resolves to', async () => {
    fixture = await serveFeedFixtures({ '/feed.xml': body })

    expect(new Set(fixture.origins.map((origin) => new URL(origin).hostname)).size).toBe(3)
    const answers = await Promise.all(fixture.origins.map((origin) => fetch(`${origin}/feed.xml`).then((res) => res.text())))
    expect(answers).toEqual([body, body, body])
  })
})

describe('a port that is taken on ::1', () => {
  const { listen } = Server.prototype
  let taken
  // Takes the first `times` ports on ::1 a moment before the fixture asks for them.
  const takeFirst = (times) => {
    taken = []
    vi.spyOn(Server.prototype, 'listen').mockImplementation(function (port, host, ...rest) {
      if (host === '::1' && taken.length < times) {
        const other = createServer()
        taken.push({ port, other })
        listen.call(other, port, host)
      }
      return listen.call(this, port, host, ...rest)
    })
  }
  afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(taken.map(({ other }) => new Promise((resolve) => other.close(resolve))))
  })

  it('is given back, and another one is used for both addresses', async () => {
    takeFirst(1)
    fixture = await listenOnLoopback((_req, res) => res.end('here'))

    expect(taken).toHaveLength(1)
    expect(fixture.port).not.toBe(taken[0].port)
    const answers = await Promise.all(fixture.origins.map((origin) => fetch(origin).then((res) => res.text())))
    expect(answers).toEqual(['here', 'here', 'here'])
    await expect(fetch(`http://127.0.0.1:${taken[0].port}`)).rejects.toThrow()
  })

  it('stops with the system error when every try finds one', async () => {
    takeFirst(2)
    await expect(listenOnLoopback(() => {}, 2)).rejects.toMatchObject({ code: 'EADDRINUSE' })
    expect(taken).toHaveLength(2)
  })
})
