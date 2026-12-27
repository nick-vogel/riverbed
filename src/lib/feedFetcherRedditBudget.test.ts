import { describe, expect, it, vi } from 'vitest'

import { fetchFeed, hostGroupOf } from './feedFetcher'

// AC 10, the shared 60-second outbound budget for the Reddit host class.
//
// ⚠ THE INSTRUMENT MATTERS. These fake-clock assertions are the AUTHORITATIVE
// proof of this budget, and production `feeds.lastPolledAt` is NOT a substitute:
// that value is captured at the top of `fetchAndPersistFeed`, before the fetch
// and therefore before `politeWait`, so it records when a feed's turn began
// rather than when its request left the machine. Read off production it shows
// roughly 0.2s between the first same-host pair of a cycle even when the budget
// is working perfectly. Measured against production on 2026-08-06 and confirmed:
// the 2s floor was honoured throughout while `lastPolledAt` gaps read 161ms,
// 584ms and 361ms. Assert on the wire times below, never on that field.

const RSS = '<?xml version="1.0"?><rss><channel><title>t</title></channel></rss>'

// A deps double with a controllable clock. `sleep` advances the fake clock
// rather than waiting, so a 60-second budget costs no real time and the wire
// times below are exact.
const mkDeps = (wire: Array<{ hostname: string; at: number }>, redirects: string[] = []) => {
  let clock = 0
  let hop = 0
  return {
    now: () => clock,
    sleep: async (ms: number) => {
      clock += ms
    },
    lookup: async () => ({ address: '93.184.216.34' }),
    onWireFetch: (_group: string, hostname: string, at: number) => {
      wire.push({ hostname, at })
    },
    fetchImpl: vi.fn(async () => {
      // Walk the redirect chain first, if the test supplied one.
      if (hop < redirects.length) {
        const location = redirects[hop]
        hop += 1
        return new Response(null, { status: 302, headers: { location } })
      }
      return new Response(RSS, { status: 200, headers: { 'content-type': 'application/rss+xml' } })
    }),
  }
}

describe('the Reddit host group shares one 60s budget', () => {
  it('spaces two fetches to DIFFERENT reddit.com subdomains by at least 60s', async () => {
    const wire: Array<{ hostname: string; at: number }> = []
    const deps = mkDeps(wire)

    await fetchFeed({ url: 'https://www.reddit.com/r/rust/top/.rss?t=day', scope: 'background' }, deps as never)
    await fetchFeed({ url: 'https://old.reddit.com/r/programming/top/.rss?t=day', scope: 'background' }, deps as never)

    expect(wire).toHaveLength(2)
    // Different hostnames, one budget. Keyed per hostname these would be 0ms
    // apart, which is exactly the burst the grouping exists to stop.
    expect(wire[0].hostname).not.toBe(wire[1].hostname)
    expect(wire[1].at - wire[0].at).toBeGreaterThanOrEqual(60_000)
  })

  it('leaves a non-Reddit host on the existing 2s spacing', async () => {
    const wire: Array<{ hostname: string; at: number }> = []
    const deps = mkDeps(wire)

    await fetchFeed({ url: 'https://example.com/rss', scope: 'background' }, deps as never)
    await fetchFeed({ url: 'https://example.com/rss', scope: 'background' }, deps as never)

    expect(wire[1].at - wire[0].at).toBe(2_000)
  })

  it('does not let a Reddit fetch delay an unrelated host', async () => {
    const wire: Array<{ hostname: string; at: number }> = []
    const deps = mkDeps(wire)

    await fetchFeed({ url: 'https://www.reddit.com/r/rust/top/.rss?t=day', scope: 'background' }, deps as never)
    await fetchFeed({ url: 'https://example.com/rss', scope: 'background' }, deps as never)

    // Separate groups, separate budgets. The second fetch waits for nothing.
    expect(wire[1].at - wire[0].at).toBe(0)
  })
})

// The budget is a BACKGROUND rate. An interactive fetch is a user waiting on a
// save or an open, and a minute-long politeness sleep inside an HTTP handler
// would be indistinguishable from a hang.
//
// BOTH tests below prime the map with a background Reddit fetch first. Without
// priming the map is cold, every fetch leaves at t=0, and the assertions would
// pass no matter what `spacingFor` did with its scope.
describe('the Reddit budget applies to background fetches only', () => {
  it('does not hold an INTERACTIVE reddit.com fetch for the 60s budget', async () => {
    const wire: Array<{ hostname: string; at: number }> = []
    const deps = mkDeps(wire)

    await fetchFeed({ url: 'https://www.reddit.com/r/rust/top/.rss?t=day', scope: 'background' }, deps as never)
    await fetchFeed({ url: 'https://old.reddit.com/r/programming/top/.rss?t=day', scope: 'interactive' }, deps as never)

    // The ordinary per-host floor, not the group's 60s. The interactive caller
    // still pays 2s, because politeness itself is not scope-dependent.
    expect(wire).toHaveLength(2)
    expect(wire[1].at - wire[0].at).toBe(2_000)
  })

  it('DOES hold a background reddit.com fetch for the 60s budget', async () => {
    const wire: Array<{ hostname: string; at: number }> = []
    const deps = mkDeps(wire)

    await fetchFeed({ url: 'https://www.reddit.com/r/rust/top/.rss?t=day', scope: 'background' }, deps as never)
    await fetchFeed({ url: 'https://old.reddit.com/r/programming/top/.rss?t=day', scope: 'background' }, deps as never)

    // The paired positive. Without it the scope could be read the wrong way
    // round, dissolving the budget entirely, and the test above would still be
    // green.
    expect(wire).toHaveLength(2)
    expect(wire[1].at - wire[0].at).toBe(60_000)
  })
})

describe('the budget is charged once per call, not per redirect hop', () => {
  it('charges one 60s wait for a call that follows three reddit.com redirects', async () => {
    const wire: Array<{ hostname: string; at: number }> = []
    // The chain crosses three reddit.com subdomains, which all collapse to one
    // group. Hop 1 charges it; hops 2 to 4 must not charge it again.
    const deps = mkDeps(wire, [
      'https://old.reddit.com/a/.rss',
      'https://np.reddit.com/b/.rss',
      'https://www.reddit.com/c/.rss',
    ])

    await fetchFeed({ url: 'https://www.reddit.com/r/rust/top/.rss?t=day', scope: 'background' }, deps as never)

    // Four wire requests: the original plus three redirect hops.
    expect(wire).toHaveLength(4)
    // All four left the machine at the same instant, because the group was
    // charged once. Per-hop charging would spread them across 180s, and the poll
    // cycle is sequential, so one slow host would stall every feed behind it.
    // (The original reason given here was a ~300s stale-job reclaim. That bound
    // and that mechanism are both gone; the assertion is unchanged because the
    // sequential-stall reason was always the durable one.)
    expect(wire[3].at).toBe(wire[0].at)
  })
})

describe('hostGroupOf', () => {
  it('collapses every Reddit host onto one key', () => {
    expect(hostGroupOf('www.reddit.com')).toBe(hostGroupOf('old.reddit.com'))
    expect(hostGroupOf('reddit.com')).toBe(hostGroupOf('np.reddit.com'))
  })

  // Identity outside the class is what keeps this change from altering the
  // spacing of every unrelated host in the reader.
  it('is the identity for every other host', () => {
    expect(hostGroupOf('example.com')).toBe('example.com')
    expect(hostGroupOf('notreddit.com')).toBe('notreddit.com')
  })
})

// Advisory from the phase 2 code review. Per-call charging means later hops do
// not WAIT again, which is deliberate, but they must still stamp the group.
// Without the stamp the map stays anchored to hop 1, so the next background
// fetch can leave the machine well under 60s after the chain's LAST Reddit
// request, which is the thing the budget exists to prevent.
describe('later hops stamp the group even though they do not re-charge it', () => {
  it("paces the next call from the chain's LAST reddit request, not its first", async () => {
    const wire: Array<{ hostname: string; at: number }> = []
    // ⚠ Each hop ADVANCES the clock. Without that the whole chain happens at
    // t=0, the stamp and the non-stamp are indistinguishable, and this test
    // passes against the defect it is supposed to catch. It did, until the
    // mutation check caught it.
    let clock = 0
    let hop = 0
    const chain = ['https://example.com/hop', 'https://old.reddit.com/final/.rss']
    const deps = {
      now: () => clock,
      sleep: async (ms: number) => {
        clock += ms
      },
      lookup: async () => ({ address: '93.184.216.34' }),
      onWireFetch: (_g: string, hostname: string, at: number) => wire.push({ hostname, at }),
      fetchImpl: vi.fn(async () => {
        clock += 10_000 // real network time per hop
        if (hop < chain.length) {
          const location = chain[hop]
          hop += 1
          return new Response(null, { status: 302, headers: { location } })
        }
        return new Response(RSS, { status: 200, headers: { 'content-type': 'application/rss+xml' } })
      }),
    }

    // reddit -> example.com -> reddit. The final hop re-enters the group.
    await fetchFeed(
      { url: 'https://www.reddit.com/r/rust/top/.rss?t=day', scope: 'background' },
      deps as never,
    )
    const lastRedditWire = wire.filter((w) => w.hostname.endsWith('reddit.com')).pop()!.at

    // A fresh background Reddit fetch must wait a full 60s from that LAST Reddit
    // request. Anchored to hop 1, twenty seconds of the window have already been
    // consumed by the intervening hops and it goes out early.
    await fetchFeed(
      { url: 'https://np.reddit.com/r/other/top/.rss?t=day', scope: 'background' },
      deps as never,
    )
    const next = wire[wire.length - 1].at

    expect(next - lastRedditWire).toBeGreaterThanOrEqual(60_000)
  })
})

describe('concurrent callers reserve disjoint slots before sleeping', () => {
  it('spaces two simultaneous background reddit fetches by at least 60s', async () => {
    const sleeps: Array<{ ms: number; resolve: () => void }> = []
    let clock = 1_000_000
    const wire: Array<{ hostname: string; at: number }> = []
    const deps = {
      now: () => clock,
      sleep: (ms: number) =>
        new Promise<void>((resolve) => {
          sleeps.push({ ms, resolve })
        }),
      lookup: async () => ({ address: '93.184.216.34' }),
      onWireFetch: (_g: string, hostname: string, at: number) => wire.push({ hostname, at }),
      fetchImpl: vi.fn(async () => new Response(RSS, { status: 200, headers: { 'content-type': 'application/rss+xml' } })),
    }

    // Prime the group at clock = 1_000_000 so both concurrent callers must sleep.
    await fetchFeed({ url: 'https://www.reddit.com/r/prime/top/.rss?t=day', scope: 'background' }, deps as never)

    const p1 = fetchFeed({ url: 'https://www.reddit.com/r/one/top/.rss?t=day', scope: 'background' }, deps as never)
    const p2 = fetchFeed({ url: 'https://old.reddit.com/r/two/top/.rss?t=day', scope: 'background' }, deps as never)

    // Let both reach politeWait's sleep.
    await Promise.resolve()
    await Promise.resolve()
    expect(sleeps).toHaveLength(2)
    expect(sleeps[0].ms).toBe(60_000)
    expect(sleeps[1].ms).toBe(120_000)

    clock = 1_060_000
    sleeps[0].resolve()
    await p1
    clock = 1_120_000
    sleeps[1].resolve()
    await p2

    expect(wire[2].at - wire[1].at).toBeGreaterThanOrEqual(60_000)
  })
})
