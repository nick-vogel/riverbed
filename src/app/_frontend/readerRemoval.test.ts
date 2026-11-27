import { describe, expect, it } from 'vitest'

import {
  compensatedScrollTop,
  isFullyAboveViewport,
  removedHeightAbove,
  type RemovedBox,
} from './readerRemoval'

// The rule this file is the oracle for: removing an item compensates the scroll
// position ONLY when that item's box sits entirely above the viewport top. Every
// case below breaks exactly one clause of that sentence, so a failure names the
// clause rather than the function.
//
// Both boundary cases are here on purpose. The spanning case is the one the
// issue asked to be STATED rather than discovered, and the touching case is the
// one `isRetirable` in `readerRetirement.ts` already answers, so the two modules
// would disagree at a pixel if this file did not pin it.

const VIEWPORT_TOP = 500

const box = (id: string, top: number, bottom: number): RemovedBox => ({ id, top, bottom })

describe('isFullyAboveViewport', () => {
  it('accepts a box whose bottom edge is above the viewport top', () => {
    expect(isFullyAboveViewport(box('a', 300, 400), VIEWPORT_TOP)).toBe(true)
  })

  // INCLUSIVE, and it has to be: a box whose bottom edge is exactly the viewport
  // top occupies no visible pixel. `isRetirable` reads `bottom <= viewportTop`
  // for the same reason, and a row the retirement pass judged fully above must
  // not then be judged on screen by the removal helper it hands the row to.
  it('accepts a box whose bottom edge touches the viewport top', () => {
    expect(isFullyAboveViewport(box('a', 400, VIEWPORT_TOP), VIEWPORT_TOP)).toBe(true)
  })

  // The stated answer for the spanning case. A box with any visible pixel is an
  // ON SCREEN removal, and an on screen removal lets the rows below move up,
  // because that is what removal means to a reader. Compensating here would hold
  // the position over a hole the reader can see.
  it('refuses a box that spans the viewport top', () => {
    expect(isFullyAboveViewport(box('a', 450, 550), VIEWPORT_TOP)).toBe(false)
  })

  it('refuses a box whose top edge touches the viewport top', () => {
    expect(isFullyAboveViewport(box('a', VIEWPORT_TOP, 600), VIEWPORT_TOP)).toBe(false)
  })

  it('refuses a box entirely below the viewport top', () => {
    expect(isFullyAboveViewport(box('a', 700, 800), VIEWPORT_TOP)).toBe(false)
  })
})

describe('removedHeightAbove', () => {
  it('is zero when nothing was removed', () => {
    expect(removedHeightAbove([], VIEWPORT_TOP)).toBe(0)
  })

  it('sums the heights of the boxes above the viewport top', () => {
    expect(removedHeightAbove([box('a', 0, 100), box('b', 100, 260)], VIEWPORT_TOP)).toBe(260)
  })

  // The case that stops the sum reading as coverage. A function returning the
  // total height of everything it was given passes the case above.
  it('ignores an on screen removal', () => {
    expect(removedHeightAbove([box('a', 480, 600)], VIEWPORT_TOP)).toBe(0)
  })

  it('ignores a removal spanning the viewport top', () => {
    expect(removedHeightAbove([box('a', 450, 550)], VIEWPORT_TOP)).toBe(0)
  })

  // The mixed set, which is the shape an unscrolled fling produces: some rows
  // gone from above, one gone from under the reader's eye. Only the first two
  // count.
  it('counts only the boxes above the viewport top in a mixed set', () => {
    const removed = [box('a', 0, 100), box('b', 100, 300), box('c', 460, 620)]
    expect(removedHeightAbove(removed, VIEWPORT_TOP)).toBe(300)
  })
})

describe('compensatedScrollTop', () => {
  it('subtracts the shift from the position the removal started at', () => {
    expect(compensatedScrollTop(VIEWPORT_TOP, 200)).toBe(300)
  })

  it('is a no-op when nothing above the viewport was removed', () => {
    expect(compensatedScrollTop(VIEWPORT_TOP, 0)).toBe(VIEWPORT_TOP)
  })

  // Floored because the browser clamps a negative assignment anyway, and an
  // explicit floor says so rather than relying on it.
  it('floors at zero when the shift exceeds the scroll position', () => {
    expect(compensatedScrollTop(120, 400)).toBe(0)
  })
})
