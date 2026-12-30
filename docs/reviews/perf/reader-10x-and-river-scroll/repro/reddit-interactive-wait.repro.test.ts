// Repro for pre-PR review 1, finding 2. A user action on a reddit.com page arrives
// while the poll cycle is asleep on its 60-second slot.
import { describe, expect, it } from 'vitest'

import { fetchFeed, fetchPageHtml } from '@/lib/feedFetcher'

const RSS = '<?xml version="1.0"?><rss><channel><title>t</title></channel></rss>'

const timeline = (start: number) => {
  let clock = start
  const sleepers: Array<{ at: number; wake: () => void }> = []
  const wire: Array<{ path: string; at: number }> = []
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve))
  const deps = (signal?: AbortSignal) => ({
    now: () => clock,
    sleep: (ms: number) => new Promise<void>((wake) => sleepers.push({ at: clock + ms, wake })),
    lookup: async () => ({ address: '93.184.216.34' }),
    fetchImpl: async (url: string) => {
      wire.push({ path: new URL(url).pathname, at: clock - start })
      return new Response(RSS, { status: 200, headers: { 'content-type': 'text/html' } })
    },
    signal,
  })
  const runTo = async (offset: number) => {
    await settle()
    for (;;) {
      sleepers.sort((a, b) => a.at - b.at)
      if (!sleepers[0] || sleepers[0].at > start + offset) break
      const next = sleepers.shift()!
      clock = next.at
      next.wake()
      await settle()
    }
    clock = start + offset
  }
  const sentAt = (path: string) => wire.find((w) => w.path === path)?.at
  return { deps, runTo, sentAt }
}

describe('an interactive Reddit fetch while the poll cycle holds a future slot', () => {
  it('waits for the 2s floor and not for the background budget', async () => {
    const t = timeline(1_000_000)
    const background = (path: string) =>
      void fetchFeed({ url: `https://www.reddit.com${path}`, scope: 'background' }, t.deps() as never) // The timeline drives it.
    background('/poll-1')
    await t.runTo(1_000)
    background('/poll-2')
    await t.runTo(5_000)
    void fetchPageHtml('https://www.reddit.com/user-open', 'interactive', t.deps() as never) // The timeline drives it.
    await t.runTo(200_000)

    expect(t.sentAt('/poll-1')).toBe(0)
    expect(t.sentAt('/poll-2')).toBeGreaterThanOrEqual(60_000)
    expect(t.sentAt('/user-open')).toBeLessThanOrEqual(7_000)
  })
})

describe('a caller that gives up while it waits', () => {
  it('does not hold its slot against the next caller', async () => {
    const t = timeline(9_000_000)
    const page = (path: string, signal?: AbortSignal) =>
      void fetchPageHtml(`https://busy.example${path}`, 'interactive', t.deps(signal) as never) // The timeline drives it.
    page('/first')
    await t.runTo(100)
    const gaveUp = new AbortController()
    for (let i = 0; i < 5; i += 1) page(`/gave-up-${i}`, gaveUp.signal)
    await t.runTo(200)
    gaveUp.abort()
    page('/next')
    await t.runTo(60_000)

    expect(t.sentAt('/gave-up-0')).toBeUndefined()
    expect(t.sentAt('/next')).toBe(2_000)
  })
})
