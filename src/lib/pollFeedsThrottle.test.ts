import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { mkCyclePayload } from '../test/pollCyclePayload'
import { resolveMissingFavicons, revalidateDueDomains } from './faviconResolver'
import { fetchFeed } from './feedFetcher'
import { fetchAndPersistFeed, runPollCycle } from './pollFeeds'

// What a DENIED per-feed claim does to the scheduled cycle's bookkeeping
// (phase 3 plan, Step 3).
//
// WHY THIS FILE EXISTS. Moving the claim inside `fetchAndPersistFeed` means the
// scheduled cycle can now be told "someone else just fetched this". That result
// is neither a success nor a failure, and `runPollCycle` had no third bucket —
// so the plausible implementations both ship a real defect:
//
//   * counting it as a failure inflates `consecutiveFailures` and backs a
//     perfectly healthy feed off toward the daily cap;
//   * advancing `nextDueAt` skips the feed's real poll, so a feed that keeps
//     losing the claim race silently stops being polled.
//
// Both are silent in production. These assertions are what make them loud.
//
// WHAT THIS CANNOT OBSERVE. The payload double is a MODEL of the
// collections, not the collections: this repository has no test database, so the
// bookkeeping asserted here is what the double recorded, not what a poll cycle
// would leave on disk. `node scripts/gate-kick-refresh.mjs` checks a denied claim on
// a manual refresh. `node scripts/gate-poll.mjs` clears every claim before each cycle,
// so no gate covers a denied claim inside one: by hand, refresh a due feed that is
// not on Reddit (a refresh skips Reddit), run a cycle within the minute, and see
// `nextDueAt` and `consecutiveFailures` stay put.

const claimResults: boolean[] = []
vi.mock('./feedClaim', () => ({
  claimFeedForFetch: vi.fn(async () => claimResults.shift() ?? true),
}))

vi.mock('./feedFetcher', () => ({
  fetchFeed: vi.fn(async () => ({ status: 200, notModified: false, items: [] })),
}))

vi.mock('./faviconResolver', () => ({
  revalidateDueDomains: vi.fn(async () => 0),
  resolveMissingFavicons: vi.fn(async () => 0),
}))

beforeEach(() => {
  claimResults.length = 0
})
afterEach(() => {
  vi.clearAllMocks()
})

describe('runPollCycle with a denied feed claim', () => {
  it('leaves the throttled feed row exactly as it found it', async () => {
    // Both defects at once, read off the row a later cycle loads. The feed
    // carries a non-zero failure count and a due stamp in the past: a naive
    // "failures = 0 on no-error" path would reset the count, and an advanced
    // `nextDueAt` would skip this feed's real poll.
    claimResults.push(false)

    const DUE = '2026-08-01T00:00:00.000Z'
    const { payload, docs } = mkCyclePayload([
      { id: 'f1', canonicalUrl: 'a.test/f', url: 'https://a.test/f', consecutiveFailures: 2, nextDueAt: DUE },
    ])
    await runPollCycle(payload)

    expect(docs[0]).toEqual({
      id: 'f1',
      canonicalUrl: 'a.test/f',
      url: 'https://a.test/f',
      consecutiveFailures: 2,
      nextDueAt: DUE,
    })
  })

  it('still polls the other feeds in the cycle when one is throttled', async () => {
    claimResults.push(false, true)

    const DUE = '2026-08-01T00:00:00.000Z'
    const { payload, docs } = mkCyclePayload([
      { id: 'f1', canonicalUrl: 'a.test/f', url: 'https://a.test/f', consecutiveFailures: 0, nextDueAt: DUE },
      { id: 'f2', canonicalUrl: 'b.test/f', url: 'https://b.test/f', consecutiveFailures: 0, nextDueAt: DUE },
    ])
    const summary = await runPollCycle(payload)

    expect(summary.throttled).toBe(1)
    expect(summary.fetched).toBe(1)
    // Exactly one feed's bookkeeping advanced: the one that actually fetched.
    expect(docs[0].nextDueAt).toBe(DUE)
    expect(docs[1].nextDueAt).not.toBe(DUE)
    expect(Date.parse(String(docs[1].nextDueAt))).toBeGreaterThan(Date.now())
  })

  it('marks the result throttled and performs no fetch when the claim is denied', async () => {
    claimResults.push(false)

    const { payload, updates } = mkCyclePayload([])
    const result = await fetchAndPersistFeed(
      payload,
      { id: 'f1', canonicalUrl: 'a.test/f', url: 'https://a.test/f' },
      'manual',
    )

    expect(result.throttled).toBe(true)
    expect(result.error).toBeUndefined()
    // No outbound fetch, and no observation write either — a denied claim must
    // not move `lastManualRefreshAt`, or it would look like a refresh happened.
    expect(vi.mocked(fetchFeed)).not.toHaveBeenCalled()
    expect(updates).toHaveLength(0)
  })
})

// The favicon phase runs AFTER the feed loop closes, so nothing in the loop's own
// assertions reaches it.
//
// WHY THIS BLOCK EXISTS. The only test that ever proved `runPollCycle` calls these
// two lived in `pollJobRecovery.test.ts`, and it proved it incidentally: it reached
// in to check the `heartbeat` option each call was given, which meant the call had
// to have happened. That file's heartbeat cases were deleted when Payload's own
// processing lease replaced the hand-rolled one, and the coverage went with them.
// Both functions are mocked in four `pollFeeds*.test.ts` files and were asserted in
// none of them, so deleting the two lines from `runPollCycle` left the whole suite,
// the typecheck and CI green.
//
// The cost of that is silent and slow: every feed imported by OPML without a
// favicon, which is exactly what `resolveMissingFavicons` exists to self-heal,
// stays domain-less forever, and no stale domain icon is ever revalidated.
describe('runPollCycle trailing favicon phase', () => {
  it('revalidates due domains and backfills missing favicons after the feed loop', async () => {
    const { payload } = mkCyclePayload([
      { id: 'f1', canonicalUrl: 'a.test/f', url: 'https://a.test/f', consecutiveFailures: 0 },
    ])
    const summary = await runPollCycle(payload)

    // Anti-vacuity: the cycle really ran a feed, so "the phase after the loop" is
    // a phase that had a loop in front of it.
    expect(summary.fetched).toBe(1)

    expect(vi.mocked(revalidateDueDomains)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(resolveMissingFavicons)).toHaveBeenCalledTimes(1)
  })

  it('SKIPS the favicon phase entirely when nobody is subscribed to anything', async () => {
    // Pinning the early return rather than the behaviour I first assumed. The
    // guard is `subscribedFeedIds.length === 0`, and it sits ABOVE the favicon
    // phase, so a cycle with no subscriptions anywhere does no favicon work at
    // all. That is correct (there is no feed whose icon could need resolving),
    // but it is not obvious from reading the end of the function, and moving the
    // favicon phase above that return would change behaviour silently.

    const { payload } = mkCyclePayload([])
    const summary = await runPollCycle(payload)

    expect(summary.due).toBe(0)
    expect(vi.mocked(revalidateDueDomains)).not.toHaveBeenCalled()
    expect(vi.mocked(resolveMissingFavicons)).not.toHaveBeenCalled()
  })
})
