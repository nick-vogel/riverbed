import { describe, expect, it } from 'vitest'

import { nextProbeState, type ProbeResponse, type ProbeState } from './useNewItemsProbe'

// The dot's fold rule (Phase 2 Step 4, spec AC 10).
//
// These exist because the thing they pin is a RACE — the gap between a Refresh
// tap and a probe that was already in flight when it landed. `gate-dot.mjs`
// cannot hit that window reliably, so a browser assertion on it would pass
// whether or not the guard existed. Pure function, deterministic test.

const CURSOR_A = '2026-07-27T10:00:00.000Z'
const CURSOR_B = '2026-07-27T10:05:00.000Z'
const quiet: ProbeState = { hasNew: false, outcome: null, outcomeJobId: null }
const dotUp: ProbeState = { hasNew: true, outcome: null, outcomeJobId: null }

describe('nextProbeState', () => {
  it('raises the dot when the answer is about the CURRENT cursor', () => {
    expect(nextProbeState(quiet, { hasNew: true }, CURSOR_A, CURSOR_A).hasNew).toBe(true)
  })

  it('clears the dot when a current answer says nothing is new', () => {
    expect(nextProbeState(dotUp, { hasNew: false }, CURSOR_A, CURSOR_A).hasNew).toBe(false)
  })

  it('does NOT raise the dot from an answer about a superseded cursor', () => {
    // The reappearance AC 10 forbids: a probe issued before the read resolves
    // after it, still saying "yes" about items the read has already shown.
    expect(nextProbeState(quiet, { hasNew: true }, CURSOR_A, CURSOR_B).hasNew).toBe(false)
  })

  it('does NOT clear the dot from an answer about a superseded cursor either', () => {
    // The other direction, and it matters just as much: a stale `false` is about
    // the wrong question too, and honouring it would drop a dot a newer arrival
    // had legitimately raised.
    expect(nextProbeState(dotUp, { hasNew: false }, CURSOR_A, CURSOR_B).hasNew).toBe(true)
  })

  it('treats a missing hasNew as false rather than truthy-undefined', () => {
    expect(nextProbeState(dotUp, {}, CURSOR_A, CURSOR_A).hasNew).toBe(false)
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
    expect(nextProbeState(quiet, { hasNew: true, outcome: 'ok' }, CURSOR_A, CURSOR_B).outcome).toBe('ok')
  })

  it('returns exactly the two state fields, with no response key leaking through', () => {
    // The response is built the way the ENDPOINT actually answers — `ok` and
    // `cursor` alongside the two fields this state cares about. A first version
    // of this test passed only `{hasNew, outcome}` and a mutation run showed it
    // surviving a `{...res}` spread, because with no extra key in the fixture
    // there was no extra key to leak. The fixture has to carry the fields the
    // guard exists to keep out.
    const fromEndpoint = { ok: true, hasNew: true, cursor: CURSOR_A, outcome: 'failed' } as ProbeResponse
    const out = nextProbeState(quiet, fromEndpoint, CURSOR_A, CURSOR_A)
    expect(Object.keys(out).sort()).toEqual(['hasNew', 'outcome', 'outcomeJobId'])
  })

  it('clears a previous outcome when the new answer omits one', () => {
    // Absent is meaningful in this contract — it means nothing is outstanding,
    // not that the last kick is still whatever it was.
    const withOutcome: ProbeState = { hasNew: false, outcome: 'pending', outcomeJobId: null }
    expect(nextProbeState(withOutcome, { hasNew: false }, CURSOR_A, CURSOR_A).outcome).toBeNull()
  })

  it('treats a null cursor on both sides as NOT superseded', () => {
    // Both null is the pre-bootstrap state, not a mismatch. Comparing them as
    // different would make the very first answer unable to raise the dot.
    expect(nextProbeState(quiet, { hasNew: true }, null, null).hasNew).toBe(true)
  })
})
