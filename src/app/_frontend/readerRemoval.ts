// The decision half of the reader's ONE removal rule, kept free of React and
// the DOM so it has an oracle. `readerRetirement.ts`, `readerSelectionAdvance.ts`
// and `reader/swipeExit.ts` exist for the same reason and say so in their own
// headers.
//
// ⚠ IT LIVES HERE, OUTSIDE `reader/`, DELIBERATELY, and for exactly the reason
// `readerRetirement.ts` gives at length: that directory's contract is that
// everything in it is SHARED BY BOTH ROUTES, and `reader-modules.json` enforces
// it through two clauses that cannot both hold for a reader-only module. `/demo`
// holds its own copy of the reader's mutation machinery and compensates nothing,
// so a manifest entry here would invent parity work to justify a location.
//
// WHY THIS MODULE EXISTS. Removing an item from the reader's rendered list was
// eight separate pieces of code that each decided for themselves whether to
// correct the scroll position. Two did. Six did not, which is the defect #82
// reports. Compensation is now a property of REMOVING AN ITEM rather than
// something a call site remembers to do, and this module is where the property
// is stated once.
//
// THE RULE, in one sentence: a removal compensates the scroll position ONLY when
// the removed item's box sits ENTIRELY ABOVE the viewport top.
//
// The boundary is the interesting half, so it is stated rather than left to the
// comparison operator. An ON SCREEN removal must NOT compensate: the rows below
// it move up, because that is what removal means to a reader, and holding the
// position there would leave a visible hole where the row was. A removal
// SPANNING the viewport top is an on screen removal by the same test, since it
// occupies visible pixels, and that is the answer #124 asked to have stated.
//
// WHAT THIS MODULE DOES NOT OWN. The flush and the same-frame write live at the
// call site, because they need `flushSync` and a live element. This module has
// no way to be wrong about them, and they have no oracle outside a browser.
// `gate-retirement.mjs` is that oracle.

/**
 * One removed row or card, as the remover sees it.
 *
 * @property id     the item id, which is what the caller removes by. Carried so
 *                  a caller can build the boxes and the removal set from one
 *                  array instead of keeping two in step.
 * @property top    the box's top edge in the scroll container's CONTENT
 *                  coordinates, the same space `viewportTop` is measured in:
 *                  virtualizer `start` in the list, a measured offset in the
 *                  grid.
 * @property bottom the box's bottom edge in the same coordinates. Virtualizer
 *                  `end` in the list.
 */
export type RemovedBox = {
  id: string
  top: number
  bottom: number
}

/**
 * THE RULE. Both boundaries are decided here rather than at any call site.
 *
 * The bottom edge is INCLUSIVE: a box whose bottom is exactly `viewportTop`
 * occupies no visible pixel, so it is fully above. `isRetirable` in
 * `readerRetirement.ts` reads `bottom <= viewportTop` for the same reason, and
 * the two must not disagree at a pixel: a row that pass judged fully above is
 * handed straight to this one.
 *
 * The top edge is therefore EXCLUSIVE by the same sentence: a box whose top is
 * exactly `viewportTop` has its whole height on screen.
 */
export function isFullyAboveViewport(box: { top: number; bottom: number }, viewportTop: number): boolean {
  return box.bottom <= viewportTop
}

/**
 * The shift, for a remover whose boxes DO NOT OVERLAP vertically: the total
 * height of the removed boxes that the rule accepts.
 *
 * That restriction is the list's, and it holds there by construction: the list
 * is one column of contiguous rows with exact heights, so the content above the
 * viewport moves up by exactly this sum. The GRID does not qualify, because
 * cards in one grid row share a vertical span and summing their heights would
 * over-compensate by the column count; it measures how far its own anchor moved
 * instead and hands that in as the shift.
 *
 * @param removed     the removed boxes, in any order. Each is judged on its own.
 * @param viewportTop the scroll container's visible top edge, in content
 *                    coordinates, read BEFORE the removal.
 */
export function removedHeightAbove(removed: readonly RemovedBox[], viewportTop: number): number {
  let height = 0
  for (const box of removed) {
    if (!isFullyAboveViewport(box, viewportTop)) continue
    height += box.bottom - box.top
  }
  return height
}

/**
 * The position to write back, given how far the content above the viewport
 * moved up.
 *
 * Floored at zero because the browser clamps a negative assignment anyway and an
 * explicit floor says so. A shift of zero returns the position unchanged, which
 * is what makes "compensate nothing" and "compensate by nothing" the same write.
 *
 * @param viewportTop the scroll position the removal started at.
 * @param shift       the pixels the content above the viewport moved up.
 */
export function compensatedScrollTop(viewportTop: number, shift: number): number {
  return Math.max(0, viewportTop - shift)
}
