import { afterEach, describe, expect, it, vi } from 'vitest'

import { mkScopePayload, subscriptionRows } from '../test/scopeRefreshPayload'
import { runScopeRefresh } from './scopeRefresh'

// AC 7 end to end, through `runScopeRefresh` rather than through
// `aggregateOutcome` alone.
//
// WHY BOTH LEVELS. `aggregateOutcome`'s own tests prove the collapse rule, but
// they take `PerFeedResult` as given. The defect AC 7 is actually about lives
// one level up, at the call site that BUILDS those results: an upstream 429
// arrives with `result.error` set to 'HTTP 429', so the obvious
// `failed: Boolean(result.error)` counts a throttled feed as unreachable. That
// line typechecks, and every aggregateOutcome test still passes. Only a run
// through the real worker catches it.
//
// The outcome is asserted, never the rendered string: "Could not reach some
// feeds" renders in reader.tsx gated on `kickOutcome === 'failed'`, which a
// server-side unit test cannot observe.

type PersistResult = {
  status: number
  error?: string
  notModified: boolean
  newItems: number
  throttled: boolean
  rateLimited: boolean
  retryAfter: Date | null
}

const ok = (newItems = 0): PersistResult => ({
  status: 200,
  notModified: false,
  newItems,
  throttled: false,
  rateLimited: false,
  retryAfter: null,
})

const tooManyRequests = (): PersistResult => ({
  status: 429,
  error: 'HTTP 429',
  notModified: false,
  newItems: 0,
  throttled: false,
  rateLimited: true,
  retryAfter: null,
})

const serverError = (): PersistResult => ({
  status: 500,
  error: 'HTTP 500',
  notModified: false,
  newItems: 0,
  throttled: false,
  rateLimited: false,
  retryAfter: null,
})

let queue: PersistResult[] = []

vi.mock('./pollFeeds', () => ({
  fetchAndPersistFeed: vi.fn(async () => queue.shift() ?? ok()),
}))

afterEach(() => {
  queue = []
  vi.clearAllMocks()
})

describe('runScopeRefresh when an upstream host answers 429', () => {
  it('does NOT report failed for one healthy feed and one throttled feed', async () => {
    queue = [ok(), tooManyRequests()]

    const result = await runScopeRefresh(mkScopePayload(subscriptionRows(2)), { userId: 'u1' })

    // The assertion AC 7 exists for. `failed` here would render "Could not
    // reach some feeds" over a feed that is merely being throttled.
    expect(result.status).not.toBe('failed')
  })

  it('does not report failed when EVERY feed in scope is throttled', async () => {
    queue = [tooManyRequests(), tooManyRequests()]

    const result = await runScopeRefresh(mkScopePayload(subscriptionRows(2)), { userId: 'u1' })

    expect(result.status).not.toBe('failed')
  })

  it('STILL reports failed when a genuine failure is in the same scope', async () => {
    // The paired negative. A throttle must not become a blanket amnesty for
    // real failures sharing the kick.
    queue = [tooManyRequests(), serverError()]

    const result = await runScopeRefresh(mkScopePayload(subscriptionRows(2)), { userId: 'u1' })

    expect(result.status).toBe('failed')
  })

  it('still reports failed for an ordinary failure with no throttling involved', async () => {
    // Guards against "fixing" AC 7 by weakening the failure path generally.
    queue = [ok(), serverError()]

    const result = await runScopeRefresh(mkScopePayload(subscriptionRows(2)), { userId: 'u1' })

    expect(result.status).toBe('failed')
  })

  it('still counts new items from the feeds that did succeed', async () => {
    queue = [ok(4), tooManyRequests()]

    const result = await runScopeRefresh(mkScopePayload(subscriptionRows(2)), { userId: 'u1' })

    expect(result.newItems).toBe(4)
    expect(result.status).toBe('ok')
  })
})
