import type { Payload } from 'payload'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { FetchResult } from './feedFetcher'
import { pollJitterMinutes } from './pollJitter'
import { REDDIT_INTERVAL_MINUTES, redditNextDueAt } from './redditSchedule'

// AC 6, AC 8 and AC 10 part 3 at the CYCLE level: what `runPollCycle` actually
// persists to `nextDueAt` for a NON-REDDIT feed once each stamp reads its own
// fresh clock and carries the hash-derived per-feed jitter.
//
// The unit-level proofs of the jitter arithmetic itself live in
// pollJitter.test.ts and scheduleHash.test.ts. This file exists because neither
// of those can see the two things that actually go wrong at the stamp site: a
// stamp computed from the cycle's once-captured `now` (so every feed in one
// cycle lands in the same cron bucket forever), and a jitter added on top of an
// interval already at the 24-hour cap (so the cap stops being a hard ceiling).
//
// The harness is copied from pollFeedsRedditSchedule.test.ts rather than
// imported, matching the file-per-concern convention already used in this
// directory.

// Per-feed fetch results, keyed by feed url, so one cycle can mix outcomes.
let fetchByUrl: Record<string, FetchResult> = {}

vi.mock('./feedClaim', () => ({
  claimFeedForFetch: vi.fn(async () => true),
}))

// The file's DEFAULT fetch behaviour, named once and reinstalled before every
// test (see beforeEach).
//
// ⚠ Two tests here legitimately override the implementation, to advance the
// fake clock mid-fetch. Installed with a bare `mockImplementation` and never
// removed, such an override leaks into every test that runs after it and warps
// the clock for a test that needs it held still, which is exactly what the
// 45-minute and 1440-minute arithmetic below cannot survive. Resetting in
// `beforeEach` makes the next append to this file safe by construction.
const defaultFetchFeed = async ({ url }: { url: string }): Promise<FetchResult> =>
  fetchByUrl[url] ?? { status: 200, notModified: false, items: [] }

vi.mock('./feedFetcher', () => ({
  fetchFeed: vi.fn(),
}))

vi.mock('./faviconResolver', () => ({
  revalidateDueDomains: vi.fn(async () => 0),
  resolveMissingFavicons: vi.fn(async () => 0),
}))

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

const plainFeed = (id: string, extra: Doc = {}): Doc => ({
  id,
  url: `https://example.com/${id}/rss`,
  canonicalUrl: `https://example.com/${id}/rss`,
  consecutiveFailures: 0,
  ...extra,
})

const redditFeed = (id: string, extra: Doc = {}): Doc => ({
  id,
  url: `https://www.reddit.com/r/${id}/top/.rss?t=day`,
  canonicalUrl: `https://www.reddit.com/r/${id}/top/.rss?t=day`,
  consecutiveFailures: 0,
  ...extra,
})

const MINUTE = 60 * 1000

// The default interval every non-Reddit fixture below polls at, and the one the
// recorded bucket values were taken at.
const HOURLY = 60

let runPollCycle: typeof import('./pollFeeds').runPollCycle

beforeEach(async () => {
  fetchByUrl = {}
  vi.useFakeTimers()
  ;({ runPollCycle } = await import('./pollFeeds'))
  // Restore the default implementation, so an override installed by one test
  // cannot reach the next one. Without this the file is order-dependent.
  const { fetchFeed } = await import('./feedFetcher')
  vi.mocked(fetchFeed).mockReset()
  vi.mocked(fetchFeed).mockImplementation(defaultFetchFeed)
})

afterEach(() => {
  vi.useRealTimers()
})

// AC 6. Every stamp is computed from the instant that feed's own write happens,
// not from the one `now` captured when the cycle began. That is the whole point
// of the fix: a cycle that stamps every feed from one instant welds the entire
// population into a single 15-minute cron bucket and keeps it there forever.
describe('the non-Reddit stamp is computed at the write instant (AC 6)', () => {
  // Three ids that all sit in jitter bucket 0 at the hourly interval, chosen by
  // asking the real hash rather than by hoping, the way `distinctSlotIds` does
  // in pollFeedsRedditSchedule.test.ts.
  //
  // ⚠ SHARING A BUCKET IS THE ENTIRE POINT OF NAMING THEM. If these ids landed
  // in different buckets the jitter alone would make the three stamps differ,
  // the "strictly increasing" assertion would pass, and it would prove nothing
  // whatsoever about which clock the stamp was read from. Do not rename them
  // without re-running the hash. The full bucket-0 set at interval 60, recorded
  // 2026-08-26 and re-verified against `pollJitterMinutes` here at run time:
  // feed-1, feed-4, feed-9, feed-11, feed-20, feed-22, feed-23, feed-26.
  const bucketZeroIds = ['feed-1', 'feed-4', 'feed-9']

  it('a feed later in the cycle is stamped from its own completion instant, not the cycle start', async () => {
    // The fixture guard, not decoration: it is what turns the comment above into
    // something that fails if the hash or the bucket rule ever moves.
    for (const id of bucketZeroIds) {
      expect(pollJitterMinutes(id, HOURLY)).toBe(0)
    }

    const cycleStart = new Date('2026-08-06T00:00:00.000Z')
    vi.setSystemTime(cycleStart)

    const { payload, docs } = mkPayload(bucketZeroIds.map((id) => plainFeed(id)))

    // Each fetch burns a fixed amount of wall clock, the way a real cycle paced
    // by the outbound budget does. Feed j therefore completes at
    // `cycleStart + j * ELAPSED_PER_FETCH`.
    const ELAPSED_PER_FETCH = 7 * MINUTE
    let completed = 0
    const fetchFeed = vi.mocked(await import('./feedFetcher')).fetchFeed
    fetchFeed.mockImplementation(async () => {
      completed += 1
      vi.setSystemTime(new Date(cycleStart.getTime() + completed * ELAPSED_PER_FETCH))
      return { status: 200, notModified: false, items: [] }
    })

    await runPollCycle(payload)

    const stamps = docs.map((d) => new Date(d.nextDueAt as string).getTime())

    // Each stamp is its OWN completion instant plus the hourly interval, with
    // no jitter term (all three are bucket 0).
    expect(stamps[0]).toBe(cycleStart.getTime() + 1 * ELAPSED_PER_FETCH + HOURLY * MINUTE)
    expect(stamps[1]).toBe(cycleStart.getTime() + 2 * ELAPSED_PER_FETCH + HOURLY * MINUTE)
    expect(stamps[2]).toBe(cycleStart.getTime() + 3 * ELAPSED_PER_FETCH + HOURLY * MINUTE)

    // Strictly increasing, by exactly the mocked per-fetch elapsed time. Stamped
    // from the cycle's `now` all three would be identical, which is the defect.
    expect(stamps[1] - stamps[0]).toBe(ELAPSED_PER_FETCH)
    expect(stamps[2] - stamps[1]).toBe(ELAPSED_PER_FETCH)
    expect(new Set(stamps).size).toBe(3)
  })
})

// AC 6 and AC 7 on the OTHER non-Reddit write site: the rate-limited branch.
//
// ⚠ WHY THIS DESCRIBE EXISTS AT ALL, recorded so it is not deleted as a
// duplicate of the block above. Phase 2's Step 6 negative control reverted each
// of the three fresh-clock sites in turn. Reverting either of this branch's two
// sites left the ENTIRE suite green — 78 files, 1150 tests — including
// pollFeedsRateLimit.test.ts, which owns this branch. That file's stamp
// assertions are tolerance windows about a minute wide (`mins > 1439 && <=
// 1441`, `> 179 && <= 181`, and so on) measured on a payload double that
// resolves synchronously under REAL timers, so the cycle start and the write
// instant are under a millisecond apart there and no reversion can move any
// asserted value. These two tests are the missing oracle, not a second opinion:
// they hold a fake clock and advance it mid-fetch, which is the only way the
// two instants become distinguishable.
//
// The plan's Step 6 says a control that comes back green is a missing test
// rather than a passing control, and that the fix belongs in this file.
describe('the rate-limited non-Reddit stamp is computed at the write instant (AC 6, AC 7)', () => {
  // How much wall clock each mocked fetch burns, so the write instant is
  // distinguishable from the cycle start. Every expectation below is written in
  // terms of this rather than a literal.
  const ELAPSED_PER_FETCH = 7 * MINUTE

  // ⚠ `feed-2`, deliberately NOT the `f1` that pollFeedsRateLimit.test.ts uses.
  // `f1` is jitter bucket 0 at 60m, 180m, 480m and 1440m, which is exactly the
  // trap the FR-A8 comment in pollFeeds.ts names: a bucket-0 fixture cannot see
  // whether jitter reaches this branch, because bucket 0 adds nothing either
  // way. `feed-2` is bucket 3 (+45m), so the exact-value assertions below fail
  // if the jitter ever leaks onto the rate-limited branch, and that comment's
  // closing line ("Changing this decision later needs a new fixture id, not
  // those tests") is satisfied by this fixture rather than left as a promise.
  const RATE_LIMITED_ID = 'feed-2'

  // Advance the clock by one fetch's worth and answer with a 429 carrying
  // `retryAfter`. Returned from a single helper so both tests below advance the
  // clock the same way and only the header differs.
  const mockRateLimitedFetch = async (retryAfter: Date | null) => {
    const cycleStart = new Date('2026-08-06T00:00:00.000Z')
    vi.setSystemTime(cycleStart)
    const writeInstant = new Date(cycleStart.getTime() + ELAPSED_PER_FETCH)

    const fetchFeed = vi.mocked(await import('./feedFetcher')).fetchFeed
    fetchFeed.mockImplementation(async () => {
      vi.setSystemTime(writeInstant)
      return {
        status: 429,
        notModified: false,
        error: 'HTTP 429',
        ...(retryAfter ? { retryAfter } : {}),
      }
    })

    return { cycleStart, writeInstant }
  }

  it('the rate-limited stamp base reads a fresh clock, not the cycle start', async () => {
    // Bucket 3, so a jitter leak onto this branch would move the stamp by 45
    // minutes and fail the assertion below rather than hiding in it.
    expect(pollJitterMinutes(RATE_LIMITED_ID, HOURLY)).toBe(45)

    // NO `Retry-After`. That is what isolates this test to the stamp BASE: with
    // the header absent the remainder term is the literal `0` of
    // `result.retryAfter ? ... : 0`, so `Math.max` picks `ownInterval` and the
    // second site's clock cannot influence the result at all. This test
    // therefore fails for the base and only for the base.
    const { cycleStart, writeInstant } = await mockRateLimitedFetch(null)

    const { payload, docs } = mkPayload([plainFeed(RATE_LIMITED_ID)])
    const summary = await runPollCycle(payload)

    // The fixture really took the rate-limited branch, rather than passing for
    // some unrelated reason.
    expect(summary.rateLimited).toBe(1)
    expect(docs[0].consecutiveFailures).toBe(0)

    const stamp = new Date(docs[0].nextDueAt as string).getTime()
    // The feed's OWN completion instant plus its own hourly interval, with no
    // jitter term (FR-A8 excludes this branch).
    expect(stamp).toBe(writeInstant.getTime() + HOURLY * MINUTE)
    // Named explicitly: this is the value the reverted code produces, and it is
    // the one that stayed green across the whole suite before this test existed.
    expect(stamp).not.toBe(cycleStart.getTime() + HOURLY * MINUTE)
  })

  it('the Retry-After remainder is measured against the same fresh clock it is added to', async () => {
    expect(pollJitterMinutes(RATE_LIMITED_ID, HOURLY)).toBe(45)

    const cycleStart = new Date('2026-08-06T00:00:00.000Z')
    const writeInstant = new Date(cycleStart.getTime() + ELAPSED_PER_FETCH)
    // Three hours PAST the write instant, so the header beats the hourly
    // `ownInterval` and `Math.max` picks the remainder. Without that the
    // remainder is discarded and this test degenerates into the previous one.
    const RETRY_AFTER_MINUTES = 180
    const retryAfter = new Date(writeInstant.getTime() + RETRY_AFTER_MINUTES * MINUTE)

    await mockRateLimitedFetch(retryAfter)

    const { payload, docs } = mkPayload([plainFeed(RATE_LIMITED_ID)])
    const summary = await runPollCycle(payload)

    expect(summary.rateLimited).toBe(1)

    const stamp = new Date(docs[0].nextDueAt as string).getTime()
    // The remainder is 180 minutes when measured from the instant it is then
    // added to, and the two halves agree.
    expect(stamp).toBe(writeInstant.getTime() + RETRY_AFTER_MINUTES * MINUTE)
    // The remainder measured from the CYCLE START instead is longer by exactly
    // the elapsed time, and is then added to the write instant anyway, so the
    // feed is deferred 187 minutes on a 180-minute header. Small, real, and
    // invisible to every tolerance-window assertion in
    // pollFeedsRateLimit.test.ts.
    expect(stamp).not.toBe(writeInstant.getTime() + RETRY_AFTER_MINUTES * MINUTE + ELAPSED_PER_FETCH)
    // And not the whole-branch reversion either, where the base is the cycle
    // start too and the two errors partly cancel.
    expect(stamp).not.toBe(cycleStart.getTime() + RETRY_AFTER_MINUTES * MINUTE)
  })
})

// AC 8. The jitter reaches the normal-outcome non-Reddit stamp, and the 24-hour
// cap survives it as a hard ceiling.
describe('the normal-outcome non-Reddit stamp is jittered and clamped (AC 8)', () => {
  it('stamps two feeds in one cycle into different cron buckets', async () => {
    // Recorded 2026-08-26 against the real hash and guarded below: at interval
    // 60, `feed-1` is bucket 0 (+0m) and `feed-2` is bucket 3 (+45m).
    expect(pollJitterMinutes('feed-1', HOURLY)).toBe(0)
    expect(pollJitterMinutes('feed-2', HOURLY)).toBe(45)

    const cycleStart = new Date('2026-08-06T00:00:00.000Z')
    vi.setSystemTime(cycleStart)

    const { payload, docs } = mkPayload([plainFeed('feed-1'), plainFeed('feed-2')])

    // ⚠ The clock is held still across this cycle, with NO advancing fetch mock.
    // The write-instant difference proven in AC 6 above would otherwise be
    // folded into the 45 minutes this test measures, and the arithmetic would
    // stop meaning what it says.
    await runPollCycle(payload)

    const stamps = docs.map((d) => new Date(d.nextDueAt as string).getTime())

    expect(stamps[0]).toBe(cycleStart.getTime() + 60 * MINUTE)
    expect(stamps[1]).toBe(cycleStart.getTime() + 105 * MINUTE)
    expect(stamps[1] - stamps[0]).toBe(45 * MINUTE)
  })

  it("never stamps past the 24-hour cap, whatever the feed's jitter bucket", async () => {
    // `feed-2` is REQUIRED here, not incidental: it is the bucket-3 fixture at
    // interval 1440, so the clamp has something real to clamp. A bucket-0 id
    // would satisfy the 1440 assertion below without exercising the clamp at
    // all, which is a test that cannot fail for the reason it exists.
    expect(pollJitterMinutes('feed-2', 1440)).toBe(45)

    const cycleStart = new Date('2026-08-06T00:00:00.000Z')
    vi.setSystemTime(cycleStart)

    // Worked through rather than copied: a failing poll takes the carried 20 to
    // `failures = 21`; `effectiveIntervalMinutes(null, 21)` is
    // `min(60 * 2^21, 1440)` = 1440; the jitter is 45; and the clamp makes the
    // deferral `min(1440 + 45, 1440)` = 1440.
    const { payload, docs } = mkPayload([plainFeed('feed-2', { consecutiveFailures: 20 })])
    fetchByUrl[docs[0].url as string] = {
      status: 500,
      notModified: false,
      items: [],
      error: 'HTTP 500',
    }

    await runPollCycle(payload)

    const stamp = new Date(docs[0].nextDueAt as string).getTime()
    expect(stamp).toBe(cycleStart.getTime() + 1440 * MINUTE)
    expect(stamp).not.toBe(cycleStart.getTime() + 1485 * MINUTE)
    // The failure bookkeeping still ran, so the fixture really did reach the
    // capped interval rather than passing for some unrelated reason.
    expect(docs[0].consecutiveFailures).toBe(21)
  })
})

// AC 10 part 3. The Reddit host class keeps `redditNextDueAt` as its sole
// scheduler. A second offset stacked on top would break its
// exactly-1440-minutes property, which was hardened against a live
// rate-limiting host.
describe('Reddit feeds take no jitter term (AC 10)', () => {
  it('a Reddit feed is stamped by its slot, with no jitter term', async () => {
    // Chosen so the negative assertion below can actually fire: `rf-1` is
    // bucket 3 at the Reddit interval, so a leaked jitter term would move the
    // stamp by 45 minutes rather than by nothing.
    const id = 'rf-1'
    expect(pollJitterMinutes(id, REDDIT_INTERVAL_MINUTES)).toBe(45)

    const cycleStart = new Date('2026-08-06T00:00:00.000Z')
    vi.setSystemTime(cycleStart)

    const { payload, docs } = mkPayload([redditFeed(id)])

    // The fetch burns wall clock, so the write instant is distinguishable from
    // the cycle start and the expectation below is computed at the instant the
    // stamp was actually written.
    const writeInstant = new Date(cycleStart.getTime() + 9 * MINUTE)
    const fetchFeed = vi.mocked(await import('./feedFetcher')).fetchFeed
    fetchFeed.mockImplementation(async () => {
      vi.setSystemTime(writeInstant)
      return { status: 200, notModified: false, items: [] }
    })

    await runPollCycle(payload)

    const stamp = new Date(docs[0].nextDueAt as string).getTime()
    // Computed via the real scheduler rather than hard-coded, so this stays
    // correct if the fake clock in this file changes. `false` because a
    // resolved fetch (status > 0) clears `rateLimitedAt`, so the plain slot
    // applies rather than the bounded retry.
    expect(stamp).toBe(redditNextDueAt(id, writeInstant, false).getTime())
    // And not the jittered interval arithmetic the non-Reddit arm uses.
    expect(stamp).not.toBe(writeInstant.getTime() + (REDDIT_INTERVAL_MINUTES + 45) * MINUTE)
  })
})

// The cap inside the shared interval function, on its own. The clamp at the
// stamp site would hide a missing one from every cycle-level test above.
describe('effectiveIntervalMinutes', () => {
  it('caps an above-daily override at 1440 minutes', async () => {
    const { effectiveIntervalMinutes } = await import('./pollFeeds')
    expect(effectiveIntervalMinutes(2880, 0)).toBe(1440)
  })
})
