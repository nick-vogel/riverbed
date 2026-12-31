// The successor half of AC 13's selection advance, kept free of React and the
// DOM so it has an oracle. `reader/swipeExit.ts` exists for exactly this reason
// and says so in its own header: the rule "was wrong repeatedly while it lived
// in prose". This one is the same shape. Three interacting branches (skip the
// batch, walk forward, walk backward) over a list, where two of the three answer
// only in situations a browser gate reaches by accident if at all.
//
// ⚠ IT LIVES HERE, OUTSIDE `reader/`, DELIBERATELY. DO NOT MOVE IT IN BESIDE
// `swipeExit.ts`. That directory's contract is that everything in it is SHARED
// BY BOTH ROUTES, which `DemoPage.tsx` states in its own header and which
// `reader-modules.json` enforces through two clauses that cannot both hold for a
// reader-only module: AC 1(b) requires a manifest entry for every non-test file
// under `reader/`, and AC 26(a) requires every manifest module to be reachable
// from `demo.tsx`. The selection advance is RVBD-76, a `/reader` rule that
// `/demo` does not implement, so filing it in there fails CI on whichever of the
// two clauses you leave unsatisfied. It did, on the first push of phase 5.
//
// The alternative was making `/demo` import this to satisfy a filing decision,
// which was rejected (Nick, 2026-08-26) as inventing parity work to justify a
// location. Sitting out here beside `readerServerAdapter.ts` and
// `readerRoutePaths.ts` states the truth instead: reader-only, and deliberately
// not a manifest module.
//
// The call site owns `selectedId`, the ref mirrors and the React scheduling;
// this owns the arithmetic, which is the half that can be checked exhaustively.
//
// WHY THE BATCH SET EXISTS. `reader.tsx` mirrors the scoped list into a ref
// DURING RENDER, so two removals inside one React flush both see the same
// pre-removal list. Swipe row A and row B, where B follows A, and let both exit
// windows settle together: B's removal correctly picks C, then A's picks B,
// which the queued filter is about to drop. The selection ends on a row nothing
// renders, which is the exact state AC 13 exists to prevent. Passing the ids
// already removed in this batch is what closes that.

/**
 * What the caller should do with `selectedId`.
 *
 *  - `keep`   the removed row was not in this list, so nothing left from under
 *             the selection and nothing moves.
 *  - `select` land the selection on this id.
 *  - `clear`  the list is now empty, so drop the selection rather than leave it
 *             pointing at an id nothing renders.
 */
type SelectionAdvance = { kind: 'keep' } | { kind: 'select'; id: string } | { kind: 'clear' }

/**
 * @param list          the SCOPED list as last rendered, still containing
 *                      `removedId`. Reading it after React has flushed leaves
 *                      nothing to compute a successor from.
 * @param removedId     the row that is leaving.
 * @param goneThisBatch ids already removed since the last render, so a
 *                      neighbour that is itself mid-removal is never chosen.
 *                      Whether `removedId` is a member makes no difference: the
 *                      searches start either side of its index and never test
 *                      it.
 */
export function decideSelectionAdvance(
  list: readonly { id: string }[],
  removedId: string,
  goneThisBatch: ReadonlySet<string>,
): SelectionAdvance {
  const idx = list.findIndex((i) => i.id === removedId)
  if (idx < 0) return { kind: 'keep' }
  // Successor first, which is the ordinary case and the one the spec names.
  for (let k = idx + 1; k < list.length; k++) {
    if (!goneThisBatch.has(list[k].id)) return { kind: 'select', id: list[k].id }
  }
  // Then the predecessor, for the LAST row, since there is nothing after it.
  for (let k = idx - 1; k >= 0; k--) {
    if (!goneThisBatch.has(list[k].id)) return { kind: 'select', id: list[k].id }
  }
  // Off both ends: the removed row was the only survivor.
  return { kind: 'clear' }
}
