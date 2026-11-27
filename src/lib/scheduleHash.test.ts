// Literal slot pins for the shared hash derivation (`hashBucket` in
// scheduleHash.ts), exercised through `slotOf` — its real call site.
//
// This file exists because of a review-code finding on the `slotOf`/`hashBucket`
// extraction. Every other Reddit schedule assertion is SELF-REFERENTIAL: it
// compares a `nextSlotOccurrence` or `redditNextDueAt` result against a value
// derived from the same `slotOf`, so a `slotOf` that returns the wrong bucket
// moves both sides of the comparison and stays invisible. The one direct test,
// `'is stable across runs'` in redditSchedule.test.ts, is a tautology
// (`slotOf(x) === slotOf(x)`), and `'lands inside the grid'` and
// `'distributes across the grid'` are satisfied by any well-spread wrong hash.
// Mutating `slotOf` to `hashBucket(feedId + 'x', SLOT_COUNT)` left the whole
// suite green.
//
// Absolute literals are the only thing that closes that gap: they are the sole
// values in `src/` or `scripts/` that a changed derivation cannot move with them.
// The four below were reproduced independently against the real hash on
// 2026-08-26 and must be compared, never recomputed. A disagreement is a
// regression in the derivation, and is reported rather than patched.
//
// Deliberately asserted through `slotOf` rather than by calling `hashBucket`
// directly: `slotOf` is the regression surface the mutation targeted, so testing
// the call site covers both the helper and the `buckets` argument it is passed.

import { describe, expect, it } from 'vitest'
import { slotOf } from './redditSchedule'

describe('slotOf pins the shared hash derivation to absolute slot values', () => {
  it('maps known feed ids to their recorded slots', () => {
    expect(slotOf('feed-abc')).toBe(4)
    expect(slotOf('feed-1')).toBe(24)
    expect(slotOf('f1')).toBe(36)
    expect(slotOf('68a1f0c2d4e5a6b7c8d9e0f1')).toBe(8)
  })
})
