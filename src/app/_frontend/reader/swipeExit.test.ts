import { describe, expect, it } from 'vitest'

import { decideExit, type ExitOutcome, type ExitState } from './swipeExit'

// One test per clause of the phase-1b plan's Step 1. Each clause exists because
// a specific design got it wrong, and the comment says which one, so a later
// reader can tell a load-bearing case from a lookup table.

function state(slideDone: boolean, outcome: ExitOutcome): ExitState {
  return { slideDone, outcome }
}

describe('decideExit', () => {
  it('waits while neither half is in', () => {
    expect(decideExit(state(false, 'pending'), true)).toBe('wait')
  })

  // Clause 2, and the reason this function exists. "Defer the filter, then run
  // it when the slide ends" removes the row on the animation clock with no
  // coupling to the outcome, so a mark slower than the slide loses the ability
  // to restore on failure. This is the test that stops that coming back.
  it('does NOT remove on the slide alone', () => {
    expect(decideExit(state(true, 'pending'), true)).toBe('wait')
  })

  it('does not remove on the outcome alone', () => {
    expect(decideExit(state(false, 'ok'), true)).toBe('wait')
  })

  it('removes once the slide finished AND the mark landed', () => {
    expect(decideExit(state(true, 'ok'), true)).toBe('remove')
  })

  // Clause 5, the supersede case. The row is still in the list for the whole
  // exit window by design, so it stays reachable by keyboard `m` and by its own
  // toggle. A success branch that filtered unconditionally would silently
  // revert that later action, with no refetch to heal it.
  it('restores when the mark landed but the user has since un-read the row', () => {
    expect(decideExit(state(true, 'ok'), false)).toBe('restore')
  })

  // Clause 6: a failure restores at every slideDone and both stillRead values.
  // Four cases, because a failure must not wait on the animation either.
  it.each([
    { slideDone: false, stillRead: false },
    { slideDone: false, stillRead: true },
    { slideDone: true, stillRead: false },
    { slideDone: true, stillRead: true },
  ])('restores on failure (slideDone=$slideDone, stillRead=$stillRead)', ({ slideDone, stillRead }) => {
    expect(decideExit(state(slideDone, 'failed'), stillRead)).toBe('restore')
  })

  // Pins the asymmetry the two branches above encode: `pending` waits for the
  // slide, `failed` does not. Written as one assertion so a refactor that
  // collapsed the two outcomes into one branch fails here rather than only in
  // the browser gate.
  it('treats a pending mark and a failed mark differently before the slide ends', () => {
    expect(decideExit(state(false, 'pending'), true)).toBe('wait')
    expect(decideExit(state(false, 'failed'), true)).toBe('restore')
  })
})
