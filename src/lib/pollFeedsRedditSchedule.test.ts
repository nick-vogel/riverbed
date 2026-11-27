import type { Payload } from 'payload'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { FetchResult } from './feedFetcher'
import { mostRecentSlotOccurrence, nextSlotOccurrence, slotOf } from './redditSchedule'

// AC 9 and AC 9a at the CYCLE level: what `runPollCycle` actually persists to
// `nextDueAt` for a Reddit-host-class feed, through both of the write sites
// Phase 1 left behind.
//
// The unit-level proofs of the slot arithmetic and the bounded retry live in
// redditSchedule.test.ts. This file exists because those two write sites are
// where the rule gets applied to only one branch: the rate-limited early return
// (which would otherwise use AC 4's Retry-After floor) and the normal-outcome
// branch. A test that only exercised a successful poll would pass with the 429
// branch completely unpatched.

// Per-feed fetch results, keyed by feed url, so one cycle can mix outcomes.
let fetchByUrl: Record<string, FetchResult> = {}

vi.mock('./feedClaim', () => ({
  CLAIM_WINDOW_SECONDS: 60,
  claimFeedForFetch: vi.fn(async () => true),
  releaseFeedClaim: vi.fn(async () => {}),
}))

// The file's DEFAULT fetch behaviour, named once and reinstalled before every
// test (see beforeEach).
//
// ⚠ This exists because two tests in this file legitimately need to override the
// implementation, to advance the fake clock mid-fetch. Installed with a bare
// `mockImplementation` and never removed, those overrides leaked into every test
// that ran after them: they ignore `fetchByUrl` entirely, warp the clock to a
// fixed 2026 instant and answer for every URL. The suite stayed green only
// because those two describes happen to sit last in the file. Running this file
// with `--sequence.shuffle.tests` failed 6 to 8 of 11 at most seeds.
//
// This file is the designated home for cycle-level Reddit tests and has already
// been appended to three times. Resetting here makes the NEXT append safe by
// construction, rather than making these two call sites safe and leaving the
// same trap armed for whoever writes the fourth.
const defaultFetchFeed = async ({ url }: { url: string }): Promise<FetchResult> =>
  fetchByUrl[url] ?? { status: 200, notModified: false, items: [] }

vi.mock('./feedFetcher', () => ({
  fetchFeed: vi.fn(),
}))

vi.mock('./faviconResolver', () => ({
  revalidateDueDomains: vi.fn(async () => 0),
  resolveMissingFavicons: vi.fn(async () => 0),
}))

const throttled = (): FetchResult => ({
  status: 429,
  notModified: false,
  items: [],
  error: 'HTTP 429',
})

type Doc = Record<string, unknown>

// A payload double that merges updates into the stored docs, the way Mongo
// does, and serves the subscription + due-feed queries `runPollCycle` makes.
const mkPayload = (feeds: Doc[]) => {
  const docs = feeds.map((f) => ({ ...f }))
  const payload = {
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    find: async ({ collection }: { collection: string }) => {
      if (collection === 'subscriptions') {
        return { docs: docs.map((d) => ({ feed: d.id })) }
      }
      // Every seeded feed is treated as due; the scheduling assertions are
      // about what gets WRITTEN, not about the due query.
      return { docs }
    },
    update: async (args: { collection: string; id: unknown; data: Doc }) => {
      const doc = docs.find((d) => d.id === args.id)
      if (doc) Object.assign(doc, args.data)
      return { id: args.id }
    },
    create: async () => ({ id: 'x' }),
  } as unknown as Payload
  return { payload, docs }
}

const redditFeed = (id: string, extra: Doc = {}): Doc => ({
  id,
  url: `https://www.reddit.com/r/${id}/top/.rss?t=day`,
  canonicalUrl: `https://www.reddit.com/r/${id}/top/.rss?t=day`,
  consecutiveFailures: 0,
  ...extra,
})

// Three ids whose slots differ, chosen by asking the real hash rather than
// hoping. Without this the "all three differ" assertion could pass or fail on
// an accident of naming.
const distinctSlotIds = (count: number): string[] => {
  const picked: string[] = []
  const seen = new Set<number>()
  for (let i = 0; picked.length < count && i < 5000; i++) {
    const id = `rf-${i}`
    const s = slotOf(id)
    if (seen.has(s)) continue
    seen.add(s)
    picked.push(id)
  }
  return picked
}

let runPollCycle: typeof import('./pollFeeds').runPollCycle

beforeEach(async () => {
  fetchByUrl = {}
  vi.useFakeTimers()
  ;({ runPollCycle } = await import('./pollFeeds'))
  // Restore the default implementation, so an override installed by one test
  // cannot reach the next one. Without this the file is order-dependent.
  const { fetchFeed } = await import('./feedFetcher')
  vi.mocked(fetchFeed).mockReset()
  // No cast. `defaultFetchFeed` is assignable to `fetchFeed`'s real signature on
  // its own, so a cast here would bridge nothing and would instead silence the
  // one line all ten tests in this file get their default behaviour from. If
  // `fetchFeed`'s signature ever changes, every real call site errors and this
  // must too, or the suite goes on passing against a stale contract.
  vi.mocked(fetchFeed).mockImplementation(defaultFetchFeed)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('Reddit feeds are scheduled by slot (AC 9a)', () => {
  it('stamps each feed its own next slot, all differing, with a 429 mocked for one', async () => {
    const [a, b, c] = distinctSlotIds(3)
    // The clock is pinned to feed b's own slot instant, so b's bounded retry is
    // unambiguously in play. Left at an arbitrary time, b's slot could be more
    // than 6h back, the guard would correctly return the next slot instead, and
    // the assertion below would be testing nothing.
    const now = mostRecentSlotOccurrence(b, new Date('2026-08-06T12:00:00.000Z'))
    vi.setSystemTime(now)

    const { payload, docs } = mkPayload([redditFeed(a), redditFeed(b), redditFeed(c)])
    // One of the three is throttled, so the rate-limited early-return branch is
    // exercised in the same cycle as the normal-outcome branch.
    fetchByUrl[docs[1].url as string] = throttled()

    await runPollCycle(payload)

    const stamps = docs.map((d) => new Date(d.nextDueAt as string).getTime())

    // The two healthy feeds get their plain next slot.
    expect(stamps[0]).toBe(nextSlotOccurrence(a, now).getTime())
    expect(stamps[2]).toBe(nextSlotOccurrence(c, now).getTime())
    // The throttled one gets its bounded retry: exactly its slot plus 6h, which
    // is EARLIER than its next slot.
    expect(stamps[1]).toBe(now.getTime() + 6 * 60 * 60 * 1000)
    expect(stamps[1]).toBeLessThan(nextSlotOccurrence(b, now).getTime())

    expect(new Set(stamps).size).toBe(3)
  })

  it('recurs at exactly 1440 minutes a day later, with no drift', async () => {
    const [a] = distinctSlotIds(1)
    vi.setSystemTime(new Date('2026-08-06T00:00:00.000Z'))
    const { payload, docs } = mkPayload([redditFeed(a)])

    await runPollCycle(payload)
    const first = new Date(docs[0].nextDueAt as string)

    // Advance to the moment the feed is actually due and poll again.
    vi.setSystemTime(first)
    await runPollCycle(payload)
    const second = new Date(docs[0].nextDueAt as string)

    expect(second.getTime() - first.getTime()).toBe(24 * 60 * 60 * 1000)
  })

  it('ignores a sub-daily pollIntervalMinutes override', async () => {
    const [a] = distinctSlotIds(1)
    vi.setSystemTime(new Date('2026-08-06T00:00:00.000Z'))
    const { payload, docs } = mkPayload([redditFeed(a, { pollIntervalMinutes: 60 })])

    await runPollCycle(payload)

    const now = new Date('2026-08-06T00:00:00.000Z')
    expect(new Date(docs[0].nextDueAt as string).getTime()).toBe(
      nextSlotOccurrence(a, now).getTime(),
    )
  })

  it('leaves a non-Reddit feed on the ordinary interval', async () => {
    vi.setSystemTime(new Date('2026-08-06T00:00:00.000Z'))
    const { payload, docs } = mkPayload([
      {
        id: 'plain-1',
        url: 'https://example.com/rss',
        canonicalUrl: 'https://example.com/rss',
        consecutiveFailures: 0,
      },
    ])

    await runPollCycle(payload)

    // Hourly default plus the per-feed poll jitter: `pollJitterMinutes('plain-1', 60)` is 45,
    // so the stamp is 60 + 45 minutes out. The fixture id stays `'plain-1'` on purpose. Swapping
    // it for a bucket-0 id would restore the old 01:00 literal while making this test blind to
    // whether the jitter reaches the non-Reddit normal-outcome path at all.
    expect(new Date(docs[0].nextDueAt as string).toISOString()).toBe('2026-08-06T01:45:00.000Z')
  })
})

describe('the rate-limited branch uses the slot, not Retry-After (AC 4 exemption)', () => {
  it('ignores a Retry-After header on a Reddit feed', async () => {
    const [a] = distinctSlotIds(1)
    // Pinned to the feed's slot so the expected answer is exactly slot + 6h.
    const now = mostRecentSlotOccurrence(a, new Date('2026-08-06T12:00:00.000Z'))
    vi.setSystemTime(now)
    const { payload, docs } = mkPayload([redditFeed(a)])

    fetchByUrl[docs[0].url as string] = {
      ...throttled(),
      // A header AC 4 would otherwise honour as a floor, landing at now + 23h.
      // The Reddit host class is exempt, so it must play no part at all.
      retryAfter: new Date(now.getTime() + 23 * 60 * 60 * 1000),
    }

    await runPollCycle(payload)

    const stamp = new Date(docs[0].nextDueAt as string).getTime()
    expect(stamp).toBe(now.getTime() + 6 * 60 * 60 * 1000)
    expect(stamp).not.toBe(now.getTime() + 23 * 60 * 60 * 1000)
  })

  it('leaves consecutiveFailures untouched on a Reddit 429', async () => {
    const [a] = distinctSlotIds(1)
    vi.setSystemTime(new Date('2026-08-06T00:00:00.000Z'))
    const { payload, docs } = mkPayload([redditFeed(a, { consecutiveFailures: 7 })])
    fetchByUrl[docs[0].url as string] = throttled()

    await runPollCycle(payload)

    expect(docs[0].consecutiveFailures).toBe(7)
  })
})

// AC 12. A 403 from the Reddit host class takes Phase 1's rate-limited path.
//
// Not hypothetical: production carried a 403 on r/typescript in the
// 2026-08-06T18:00Z cycle, alongside twelve 429s. The carve-out rests on
// Riverbed always sending a real User-Agent, which leaves an IP-level block as
// the only explanation for a 403, and Phase 0 measured that block as temporary.
describe('a Reddit 403 is a throttle, not a failure (AC 12)', () => {
  const forbidden = (): FetchResult => ({
    status: 403,
    notModified: false,
    items: [],
    error: 'HTTP 403',
  })

  it('leaves consecutiveFailures untouched and stamps the slot schedule', async () => {
    const [a] = distinctSlotIds(1)
    const now = mostRecentSlotOccurrence(a, new Date('2026-08-06T12:00:00.000Z'))
    vi.setSystemTime(now)
    const { payload, docs } = mkPayload([redditFeed(a, { consecutiveFailures: 4 })])
    fetchByUrl[docs[0].url as string] = forbidden()

    await runPollCycle(payload)

    expect(docs[0].consecutiveFailures).toBe(4)
    // The bounded retry, exactly as for a 429.
    expect(new Date(docs[0].nextDueAt as string).getTime()).toBe(now.getTime() + 6 * 60 * 60 * 1000)
  })

  it('sets rateLimitedAt so the failing mark stays suppressed', async () => {
    const [a] = distinctSlotIds(1)
    const now = mostRecentSlotOccurrence(a, new Date('2026-08-06T12:00:00.000Z'))
    vi.setSystemTime(now)
    const { payload, docs } = mkPayload([redditFeed(a)])
    fetchByUrl[docs[0].url as string] = forbidden()

    await runPollCycle(payload)

    expect(docs[0].rateLimitedAt).toBe(now.toISOString())
  })

  // The paired negative, and the one that matters: a 403 anywhere else is still
  // a failure. Without it, "Reddit 403 is a throttle" could be implemented as
  // "403 is never a failure", which would hide genuine auth walls on every
  // other host in the reader.
  it('still counts a 403 from any other host as a failure', async () => {
    vi.setSystemTime(new Date('2026-08-06T00:00:00.000Z'))
    const { payload, docs } = mkPayload([
      {
        id: 'plain-403',
        url: 'https://example.com/rss',
        canonicalUrl: 'https://example.com/rss',
        consecutiveFailures: 4,
      },
    ])
    fetchByUrl['https://example.com/rss'] = forbidden()

    await runPollCycle(payload)

    expect(docs[0].consecutiveFailures).toBe(5)
    // `null`, not absent: a 403 is a RESOLVED fetch (status > 0), so Phase 1's
    // rule actively clears the mark rather than leaving it alone. Asserting
    // `undefined` here was wrong and the test caught it.
    expect(docs[0].rateLimitedAt).toBeNull()
  })
})

// AC 9a's "computed from the instant of the stamp, not from runPollCycle's
// once-captured cycle now".
//
// This is not pedantry about which variable is read. A Reddit cycle is paced by
// the 60-second outbound budget, so a feed late in the cycle is written minutes
// after the cycle began. Stamped from the cycle's `now`, a feed whose slot falls
// inside that window gets a nextDueAt ALREADY IN THE PAST, is due again on the
// next 15-minute cron, and is fetched an extra time that day. On a host that is
// rate-limiting us, polling more than intended is the expensive direction.
describe('the slot stamp is computed at the write instant (AC 9a)', () => {
  it('never writes a nextDueAt that is already past, even when the cycle overruns the slot', async () => {
    const [a] = distinctSlotIds(1)
    // Start the cycle 5 minutes BEFORE this feed's next slot occurrence.
    const slot = nextSlotOccurrence(a, new Date('2026-08-06T12:00:00.000Z'))
    const cycleStart = new Date(slot.getTime() - 5 * 60 * 1000)
    vi.setSystemTime(cycleStart)

    const { payload, docs } = mkPayload([redditFeed(a)])
    // The fetch itself advances the clock past the slot, the way a real cycle
    // paced by the 60s budget does. Stamped from the cycle's `now` the write
    // lands 5 minutes in the past; stamped from the write instant it cannot.
    fetchByUrl[docs[0].url as string] = { status: 200, notModified: false, items: [] }
    const advancing = vi.mocked(await import('./feedFetcher')).fetchFeed
    advancing.mockImplementation(async () => {
      vi.setSystemTime(new Date(slot.getTime() + 10 * 60 * 1000))
      return { status: 200, notModified: false, items: [] }
    })

    await runPollCycle(payload)

    const stamped = new Date(docs[0].nextDueAt as string).getTime()
    expect(stamped).toBeGreaterThan(Date.now())
  })
})

// The 429 variant of the write-instant test above, and it is not redundant.
//
// Found by the round 2 code review: the original covered only the
// normal-outcome write site, because it drove a status 200. Reverting the
// RATE-LIMITED write site alone to the cycle's `now` left all 855 tests green.
// Two write sites is this phase's recurring hazard, and this is the branch that
// fires on precisely the feeds being throttled, so it needs its own guard.
describe('the rate-limited branch also stamps at the write instant (AC 9a)', () => {
  it('never writes a past nextDueAt on a 429 when the cycle overruns the slot', async () => {
    const [a] = distinctSlotIds(1)
    // Start 5 minutes before this feed's slot, so its retry candidate (slot+6h)
    // and its next slot are both computed relative to a moment the cycle is
    // about to overrun.
    const slot = nextSlotOccurrence(a, new Date('2026-08-06T12:00:00.000Z'))
    vi.setSystemTime(new Date(slot.getTime() - 5 * 60 * 1000))

    const { payload, docs } = mkPayload([redditFeed(a)])
    const fetchFeed = vi.mocked(await import('./feedFetcher')).fetchFeed
    fetchFeed.mockImplementation(async () => {
      // The budget-paced overrun: the cycle runs past the slot mid-fetch.
      vi.setSystemTime(new Date(slot.getTime() + 15 * 60 * 1000))
      return throttled()
    })

    await runPollCycle(payload)

    expect(new Date(docs[0].nextDueAt as string).getTime()).toBeGreaterThan(Date.now())
  })
})
