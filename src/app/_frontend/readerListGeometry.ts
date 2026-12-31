// Where the unread list's rows are, read from the DOM. The grid's cards have no fixed
// height, so this is the only way to ask it. The virtualized list knows its rows' places
// exactly and does not come here.

import { isFullyAboveViewport } from './readerRemoval'

/** The rendered row or card of one item. */
export const cardOf = (id: string) => document.getElementById(`reader-opt-${id}`)

/**
 * An element's vertical extent in a scroll container's CONTENT coordinates,
 * which is the frame `viewportTop` and `readerRemoval.ts` both work in.
 *
 * Getting the conversion wrong is silent: a box measured in viewport coordinates
 * compares cleanly against a content-coordinate viewport top and answers nonsense.
 *
 * @param scrollTop the container's scroll offset AT THE MOMENT OF THE
 *                  MEASUREMENT, which is not always the offset the caller
 *                  started from: the grid re-measures its anchor after the flush.
 */
export function contentBox(el: HTMLElement, list: HTMLElement, scrollTop: number): { top: number; bottom: number } {
  const rect = el.getBoundingClientRect()
  const listTop = list.getBoundingClientRect().top
  return { top: rect.top - listTop + scrollTop, bottom: rect.bottom - listTop + scrollTop }
}

/** How many rows, from the first one on, are fully above the visible top. */
export function countAbove(list: HTMLElement, rows: readonly { id: string }[]): number {
  const top = list.scrollTop
  const first = rows.findIndex(({ id }) => {
    const el = cardOf(id)
    return !el || !isFullyAboveViewport(contentBox(el, list, top), top)
  })
  return first < 0 ? rows.length : first
}
