import { describe, expect, it } from 'vitest'

import { dotIsUp, nextProbeState, type ProbeAnswer, type ProbeQuestion, type ProbeResponse } from './useNewItemsProbe'

// The dot's fold rule (Phase 2 Step 4, spec AC 10).
//
// These exist because the thing they pin is a RACE — the gap between a Refresh
// tap and a probe that was already in flight when it landed. `gate-dot.mjs`
// cannot hit that window reliably, so a browser assertion on it would pass
// whether or not the guard existed. Pure function, deterministic test.

const ALL = { feed: null, folder: null }
const AT_A: ProbeQuestion = { cursor: '2026-07-27T10:00:00.000Z', scope: ALL }
const AT_B: ProbeQuestion = { cursor: '2026-07-27T10:05:00.000Z', scope: ALL }
const quiet: ProbeAnswer = { hasNew: false, question: null, outcome: null, outcomeJobId: null }
const dotUp: ProbeAnswer = { hasNew: true, question: AT_A, outcome: null, outcomeJobId: null }

describe('nextProbeState', () => {
  it('raises the dot when the answer is about the CURRENT cursor', () => {
    expect(nextProbeState(quiet, { hasNew: true }, AT_A, AT_A).hasNew).toBe(true)
  })

  it('clears the dot when a current answer says nothing is new', () => {
    expect(nextProbeState(dotUp, { hasNew: false }, AT_A, AT_A).hasNew).toBe(false)
  })

  it('does NOT raise the dot from an answer about a superseded cursor', () => {
    // The reappearance AC 10 forbids: a probe issued before the read resolves
    // after it, still saying "yes" about items the read has already shown.
    expect(nextProbeState(quiet, { hasNew: true }, AT_A, AT_B).hasNew).toBe(false)
  })

  it('does NOT clear the dot from an answer about a superseded cursor either', () => {
    // The other direction, and it matters just as much: a stale `false` is about
    // the wrong question too, and honouring it would drop a dot a newer arrival
    // had legitimately raised.
    expect(nextProbeState(dotUp, { hasNew: false }, AT_A, AT_B).hasNew).toBe(true)
  })

  it('treats a missing hasNew as false rather than truthy-undefined', () => {
    expect(nextProbeState(dotUp, {}, AT_A, AT_A).hasNew).toBe(false)
  })

  it('takes the outcome even from a superseded answer', () => {
    // Not cursor-derived: it reports a kick, not an arrival. Dropping it here
    // would delay the Refresh result by a whole cadence for a reason that does
    // not apply to it.
    //
    // Asserts `.outcome` ALONE deliberately. An earlier version compared the
    // whole object, which made this test fail for `hasNew` reasons too — a
    // mutation run showed it dying to mutants that had nothing to do with the
    // outcome, so it was not really evidence about the outcome at all.
    expect(nextProbeState(quiet, { hasNew: true, outcome: 'ok' }, AT_A, AT_B).outcome).toBe('ok')
  })

  it('returns exactly the stored fields, with no response key leaking through', () => {
    // The response is built the way the ENDPOINT actually answers — `ok` and
    // `cursor` alongside the two fields this state cares about. A first version
    // of this test passed only `{hasNew, outcome}` and a mutation run showed it
    // surviving a `{...res}` spread, because with no extra key in the fixture
    // there was no extra key to leak. The fixture has to carry the fields the
    // guard exists to keep out.
    const fromEndpoint = { ok: true, hasNew: true, cursor: AT_A.cursor, outcome: 'failed' } as ProbeResponse
    const out = nextProbeState(quiet, fromEndpoint, AT_A, AT_A)
    expect(Object.keys(out).sort()).toEqual(['hasNew', 'outcome', 'outcomeJobId', 'question'])
  })

  it('clears a previous outcome when the new answer omits one', () => {
    // Absent is meaningful in this contract — it means nothing is outstanding,
    // not that the last kick is still whatever it was.
    const withOutcome: ProbeAnswer = { ...quiet, outcome: 'pending' }
    expect(nextProbeState(withOutcome, { hasNew: false }, AT_A, AT_A).outcome).toBeNull()
  })

  it('treats a null cursor on both sides as NOT superseded', () => {
    // Both null is the pre-bootstrap state, not a mismatch. Comparing them as
    // different would make the very first answer unable to raise the dot.
    const none: ProbeQuestion = { cursor: null, scope: ALL }
    expect(nextProbeState(quiet, { hasNew: true }, none, none).hasNew).toBe(true)
  })

  it('does NOT raise the dot from an answer about another scope at the same cursor', () => {
    const feedX: ProbeQuestion = { cursor: AT_A.cursor, scope: { feed: 'feed-x', folder: null } }
    const out = nextProbeState(quiet, { hasNew: true }, AT_A, feedX)
    expect(out.hasNew).toBe(false)
    expect(out.question).toBeNull()
  })

  it('does NOT clear the dot from an answer about another scope at the same cursor', () => {
    const feedX: ProbeQuestion = { cursor: AT_A.cursor, scope: { feed: 'feed-x', folder: null } }
    const feedXDotUp: ProbeAnswer = { hasNew: true, question: feedX, outcome: null, outcomeJobId: null }
    const out = nextProbeState(feedXDotUp, { hasNew: false }, AT_A, feedX)
    expect(dotIsUp(out, feedX)).toBe(true)
    expect(out.question).toEqual(feedX)
  })
})
