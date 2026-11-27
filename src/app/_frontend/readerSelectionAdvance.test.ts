import { describe, expect, it } from 'vitest'

import { decideSelectionAdvance } from './readerSelectionAdvance'

// One test per clause of AC 13's successor rule. The three that matter most are
// the ones a browser gate cannot reach on purpose: the predecessor fallback, the
// clear-on-empty branch, and the batch skip. Review round 1 found the first two
// deletable with every browser assertion still green, and round 2 found the same
// of the third, which is why they have an oracle now instead of a leg.

const rows = (...ids: string[]) => ids.map((id) => ({ id }))
// The call site adds the removed id before searching, so the tests do too. It
// changes no answer (both searches start either side of its index), and keeping
// it makes these inputs the real ones rather than a convenient variant.
const gone = (...ids: string[]) => new Set(ids)

describe('decideSelectionAdvance', () => {
  it('selects the successor of the removed row', () => {
    expect(decideSelectionAdvance(rows('a', 'b', 'c'), 'a', gone('a'))).toEqual({ kind: 'select', id: 'b' })
  })

  // The removed row is NOT always the selected row, and the spec follows the
  // REMOVED one. Nothing in here consults the selection at all, which is what
  // makes that true by construction.
  it('follows the removed row from the middle of the list', () => {
    expect(decideSelectionAdvance(rows('a', 'b', 'c', 'd'), 'c', gone('c'))).toEqual({ kind: 'select', id: 'd' })
  })

  // Clause 2. Deletable with all 71 browser assertions green, because every
  // browser leg removes index 0 of a list with rows to spare.
  it('the LAST row selects its predecessor', () => {
    expect(decideSelectionAdvance(rows('a', 'b', 'c'), 'c', gone('c'))).toEqual({ kind: 'select', id: 'b' })
  })

  // Clause 3, same story.
  it('the ONLY row clears the selection', () => {
    expect(decideSelectionAdvance(rows('a'), 'a', gone('a'))).toEqual({ kind: 'clear' })
  })

  it('keeps the selection when the removed row is not in this list', () => {
    expect(decideSelectionAdvance(rows('a', 'b'), 'zz', gone('zz'))).toEqual({ kind: 'keep' })
  })

  it('keeps the selection when the list is already empty', () => {
    expect(decideSelectionAdvance([], 'a', gone('a'))).toEqual({ kind: 'keep' })
  })

  // ⚠ THE BATCH CLAUSE, and the reason this module exists rather than living
  // inline. Without the skip this returns 'b', which the same flush is about to
  // remove, so the selection lands on a row nothing renders.
  it('skips a successor already removed in the same batch', () => {
    expect(decideSelectionAdvance(rows('a', 'b', 'c'), 'a', gone('a', 'b'))).toEqual({ kind: 'select', id: 'c' })
  })

  it('skips a predecessor already removed in the same batch', () => {
    expect(decideSelectionAdvance(rows('a', 'b', 'c'), 'c', gone('c', 'b'))).toEqual({ kind: 'select', id: 'a' })
  })

  it('clears when every row in the list went in one batch', () => {
    expect(decideSelectionAdvance(rows('a', 'b'), 'b', gone('a', 'b'))).toEqual({ kind: 'clear' })
  })

  // The FINAL selection after a sequence of removals inside ONE React flush.
  // Every call reads the same pre-removal list, because the ref mirror is only
  // reassigned on render; the batch set accumulates across them; and the last
  // `setSelectedId` of the flush is the one that survives.
  //
  // Modelling the whole sequence rather than each call is not a convenience. The
  // first draft of these tests asserted the INTERMEDIATE answer and demanded
  // 'c' from the very first removal, which is wrong: when a goes first nothing
  // yet knows b is leaving, so 'b' is the correct answer at that instant and the
  // next call corrects it. Only the end state is a contract.
  const playBatch = (list: readonly { id: string }[], removedIds: readonly string[]) => {
    const batch = new Set<string>()
    let selected: string | null = 'unset'
    for (const id of removedIds) {
      batch.add(id)
      const decision = decideSelectionAdvance(list, id, batch)
      if (decision.kind === 'select') selected = decision.id
      else if (decision.kind === 'clear') selected = null
    }
    return selected
  }

  // The review's own scenario. It is ORDER DEPENDENT, and only one order
  // catches a missing skip: with b removed first, a's call is the one that reads
  // a list b has already invalidated. Both orders must end on c.
  it('ends on c when a and b of [a,b,c] both go in one flush, b first', () => {
    expect(playBatch(rows('a', 'b', 'c'), ['b', 'a'])).toBe('c')
  })

  it('ends on c when a and b of [a,b,c] both go in one flush, a first', () => {
    expect(playBatch(rows('a', 'b', 'c'), ['a', 'b'])).toBe('c')
  })

  // Two removals that empty a two-row list, either way round. The last call has
  // nowhere to go and must clear rather than pick the row that just left.
  it('ends cleared when a whole two-row list goes in one flush, either order', () => {
    expect(playBatch(rows('a', 'b'), ['a', 'b'])).toBe(null)
    expect(playBatch(rows('a', 'b'), ['b', 'a'])).toBe(null)
  })

  it('ignores batch ids that are not in this list', () => {
    expect(decideSelectionAdvance(rows('a', 'b'), 'a', gone('a', 'zz'))).toEqual({ kind: 'select', id: 'b' })
  })
})
