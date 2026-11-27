import { describe, expect, it } from 'vitest'

import { PreconditionFailed, precondition } from './precondition.mjs'

// WHY THIS FILE EXISTS AT ALL.
//
// `precondition` replaced roughly 40 `assert(cond, 'fixture: ...')` calls across
// the gate suite. Each of those printed a green `ok:` line for work the product
// had no part in, and the global rule `tests-state-a-rule` names that shape for
// deletion.
//
// The one property the replacement must have is that it ABORTS. A helper that
// silently returned on a false condition would restore the exact defect it was
// written to remove, and worse: the gates that call it no longer carry any other
// check on their own fixtures, so a silent version would let a gate run its whole
// suite against an empty database and print "all assertions passed".
//
// A gate run cannot prove this, because a green gate never reaches the false
// branch. It is proved here instead.

describe('a satisfied precondition is invisible', () => {
  it('returns undefined and scores nothing, so it cannot inflate a pass count', () => {
    // There is no counter, no `ok:` line, and no return value a caller could
    // tally. A precondition that held leaves no trace at all.
    expect(precondition(true, 'the fixture was built')).toBeUndefined()
  })
})

describe('an unsatisfied precondition aborts the run', () => {
  it('throws rather than returning, so nothing after it runs', () => {
    expect(() => precondition(false, 'the fixture was built')).toThrow(PreconditionFailed)
  })

  it('carries the caller\'s own message, so the abort names the broken fixture', () => {
    expect(() => precondition(false, 'fixture: both feeds created')).toThrow('fixture: both feeds created')
  })

  it('names itself PreconditionFailed, so an abort is distinguishable from a product error', () => {
    // A gate that dies on a real product defect and a gate that dies on a broken
    // fixture are different verdicts, and the reader of a CI log needs to tell
    // them apart from the first line.
    try {
      precondition(false, 'fixture: the reader resolves to a user id')
      throw new Error('precondition did not throw')
    } catch (err) {
      expect(err.name).toBe('PreconditionFailed')
      expect(err).toBeInstanceOf(Error)
    }
  })
})

describe('the condition is evaluated as a boolean, not as truthiness the caller assumed', () => {
  // Every converted call site passes an expression like `Boolean(feedId)` or
  // `ids.length === 3`. A falsy-but-not-false fixture id is the common failure,
  // so the falsy cases are pinned rather than left to a reading of the code.
  it.each([
    ['undefined, an absent id', undefined],
    ['null, a missing doc', null],
    ['the empty string, a blank id', ''],
    ['zero, an empty seed count', 0],
    ['NaN, an unparseable count', Number.NaN],
  ])('aborts on %s', (_label, value) => {
    expect(() => precondition(value, 'fixture: an id was captured')).toThrow(PreconditionFailed)
  })
})
