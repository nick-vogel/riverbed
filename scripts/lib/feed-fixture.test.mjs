import { afterEach, describe, expect, it } from 'vitest'

import { atomFeed, serveFeedFixtures } from './feed-fixture.mjs'

const DELAY_MS = 150
const body = atomFeed({ id: 'slow', title: 'Slow' })

let fixture
afterEach(() => fixture?.close())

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
