import { describe, expect, it } from 'vitest'

import { aggregateOutcome } from './scopeRefresh'

// The aggregation precedence (phase 3 plan, Step 4). A scope kick touches N
// feeds independently but `RefreshOutcomes.status` is a SINGLE select field, so
// the collapse rule is a contract, not an implementation detail — without it an
// implementer invents a precedence and the gate cannot be written
// deterministically.
//
// The order under test, first match wins:
//   1. any failed            → 'failed'
//   2. any new items         → 'ok'
//   3. every feed throttled  → 'all-throttled'
//   4. otherwise             → 'ok'

const feed = (
  over: Partial<{
    throttled: boolean
    failed: boolean
    newItems: number
    rateLimited: boolean
  }> = {},
) => ({
  throttled: false,
  failed: false,
  rateLimited: false,
  newItems: 0,
  ...over,
})

describe('aggregateOutcome', () => {
  it('reports failed when any single feed errored, even among successes', () => {
    // Row 1 beats row 2 deliberately: the copy says "Could not reach SOME
    // feeds", so a partial failure must never be hidden by a partial success.
    expect(aggregateOutcome([feed({ newItems: 5 }), feed({ failed: true }), feed()])).toBe('failed')
  })

  it('reports failed when a failure coincides with throttling', () => {
    expect(aggregateOutcome([feed({ throttled: true }), feed({ failed: true })])).toBe('failed')
  })

  it('reports ok when anything arrived and nothing failed', () => {
    expect(aggregateOutcome([feed({ newItems: 1 }), feed()])).toBe('ok')
  })

  it('reports all-throttled only when EVERY feed was claim-denied', () => {
    expect(aggregateOutcome([feed({ throttled: true }), feed({ throttled: true })])).toBe('all-throttled')
  })

  it('reports ok, not all-throttled, for a mixed throttled-and-nothing-new scope', () => {
    // Both are SILENT in the UI since Phase E, so the user sees no difference —
    // but the stored value matters, because `all-throttled` is reserved for the
    // case where nothing was attempted at all.
    expect(aggregateOutcome([feed({ throttled: true }), feed()])).toBe('ok')
  })

  it('reports ok when every feed was reached and nothing was new', () => {
    expect(aggregateOutcome([feed(), feed()])).toBe('ok')
  })

  it('reports ok for an empty scope rather than all-throttled', () => {
    // Nothing was attempted, but nothing was throttled either — the user asked
    // to refresh nothing and nothing failed. `every()` on an empty array is
    // true, which is exactly the trap the explicit length check closes.
    expect(aggregateOutcome([])).toBe('ok')
  })
})

// AC 7: an upstream 429 during a MANUAL refresh must not report the feed as
// unreachable. Nothing here is Reddit-specific — a Cloudflare-fronted blog or a
// GitHub feed throttling mid-kick hits exactly this path.
//
// Asserting the OUTCOME only, never the rendered string: "Could not reach some
// feeds" renders in reader.tsx gated solely on `kickOutcome === 'failed'`, which
// a server-side unit test cannot observe.
describe('aggregateOutcome with rate-limited feeds', () => {
  it('does not report failed when the only bad outcome is a 429', () => {
    expect(aggregateOutcome([feed(), feed({ rateLimited: true, failed: true })])).not.toBe('failed')
  })

  it('reports failed when a GENUINE failure sits alongside a 429', () => {
    // The paired negative: a throttle must never mask a real failure. Without
    // this, "rate limited is not failed" could be implemented as "ignore
    // failures whenever any feed was rate limited".
    expect(
      aggregateOutcome([feed({ rateLimited: true, failed: true }), feed({ failed: true })]),
    ).toBe('failed')
  })

  it('still surfaces new items alongside a rate-limited feed', () => {
    expect(
      aggregateOutcome([feed({ rateLimited: true, failed: true }), feed({ newItems: 3 })]),
    ).toBe('ok')
  })

  it('keeps all-throttled meaning claim-denied, not rate-limited', () => {
    // The two concepts stay distinct: a scope of rate-limited feeds is NOT
    // `all-throttled`, which is reserved for "nothing was attempted at all".
    expect(aggregateOutcome([feed({ rateLimited: true, failed: true })])).toBe('ok')
    expect(aggregateOutcome([feed({ throttled: true })])).toBe('all-throttled')
  })
})
