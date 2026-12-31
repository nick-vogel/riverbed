// `/reader`'s owner of the list virtualizer.
//
// WHY IT IS A COMPONENT. `useVirtualizer` re-renders whatever component calls it
// on every scroll frame. Called from `ReaderPage`, that was the whole page: the
// sidebar with every folder and menu, the toolbar, the action bar and the
// dialogs, once per frame, for a change only the rows can show. Called from here
// it is the list.
//
// ⚠ IT LIVES HERE, OUTSIDE `reader/`, DELIBERATELY. Everything in that directory
// is shared by both routes and `scripts/gate-module-boundary.mjs` enforces it.
// `/demo` keeps its own virtualizer, so this is `/reader`-only, for the same
// reason `readerSelectionAdvance.ts` gives in its header.

import { useVirtualizer, type Virtualizer } from '@tanstack/react-virtual'
import React, { useEffect, useLayoutEffect, useRef } from 'react'

import { ReaderItemList } from './reader/ReaderItemList'
import { cardOf, contentBox, countAbove } from './readerListGeometry'

// Avoid React's SSR `useLayoutEffect` warning during `/reader` server renders
// while keeping synchronous layout-effect timing in the browser.
export const useIsomorphicLayoutEffect = typeof document !== 'undefined' ? useLayoutEffect : useEffect

/**
 * What the page still needs from the virtualizer: the exact row offsets, the
 * keyboard's `scrollToIndex`, and `scrollOffset`, which a removal sets before it
 * commits (see `removeWithCompensation`).
 */
export type ReaderVirtualizer = Pick<
  Virtualizer<HTMLDivElement, Element>,
  'measurementsCache' | 'scrollToIndex' | 'scrollOffset'
>

/**
 * Where the list was when it last left the screen.
 *
 * `aboveCount` and `held` are for the grid, whose cards cannot be measured once it is
 * gone: how many cards were above the screen, and the first one on it with its distance
 * from the top. A reload that lands meanwhile sets `moved`, and the grid then opens at
 * `held` rather than at the offset.
 */
export type SavedListPlace = {
  scope: string
  offset: number
  aboveCount?: number
  held?: { id: string; offset: number }
  moved?: true
}

type ReaderVirtualListProps = Omit<React.ComponentProps<typeof ReaderItemList>, 'virtualizer'> & {
  /** Null whenever the list is not on screen: another view, or an empty state. */
  virtualizerRef: React.RefObject<ReaderVirtualizer | null>
  /** Identifies the active reading scope so a saved place is restored only for the same scope. */
  scopeKey: string
  /**
   * Where the list was when it last left the screen, tagged with the scope it
   * belonged to.
   *
   * The page owns it because this component does not outlive the list. The
   * virtualizer scrolls a newly mounted container to its own offset when
   * returning to the SAME scope (e.g. Outbox -> Unread), and starts at 0 when
   * mounting a DIFFERENT scope so switching feeds never scrolls past unread
   * rows and silently auto-marks them read.
   *
   * The page clears it on every scope change, after the outgoing list has saved,
   * so a scope left part-way down reopens at the top.
   */
  savedPlaceRef: React.RefObject<SavedListPlace>
}

export function ReaderVirtualList({
  virtualizerRef,
  scopeKey,
  savedPlaceRef,
  ...listProps
}: ReaderVirtualListProps) {
  const { visibleItems, scrollRef, rowEstimate, layout, density, isGrid } = listProps
  const virtualizer = useVirtualizer<HTMLDivElement, Element>({
    count: visibleItems.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowEstimate,
    overscan: 6,
    initialOffset: () => (savedPlaceRef.current.scope === scopeKey ? savedPlaceRef.current.offset : 0),
    // SSR/first paint: `getScrollElement` is null server-side (and on the very
    // first client render before refs attach), so without this the virtualizer
    // renders ZERO rows and the seeded item list stays blank until the client
    // measures the container. A generous initial rect makes it emit a full
    // screenful of rows into the SSR HTML (AC 24, no list pop-in). Both SSR and
    // the first client render use this same rect, so hydration matches; the real
    // measurement takes over post-commit.
    initialRect: { width: 1280, height: 1400 },
  })

  const rowsRef = useRef(visibleItems)
  rowsRef.current = visibleItems

  // A LAYOUT effect in the browser, so the page's own passive effects and its
  // first frame callback already find the virtualizer there.
  useIsomorphicLayoutEffect(() => {
    virtualizerRef.current = virtualizer
    const list = scrollRef.current
    const { scope, moved, held } = savedPlaceRef.current
    if (list && isGrid && moved && held && scope === scopeKey) {
      const el = cardOf(held.id)
      if (el) list.scrollTop = contentBox(el, list, list.scrollTop).top - held.offset
    }
    return () => {
      virtualizerRef.current = null
      const offset = virtualizer.scrollOffset ?? 0
      savedPlaceRef.current = { scope: scopeKey, offset }
      if (!isGrid || !list || offset <= 0) return
      const aboveCount = countAbove(list, rowsRef.current)
      const first = rowsRef.current[aboveCount]
      const el = first && cardOf(first.id)
      savedPlaceRef.current = {
        scope: scopeKey,
        offset,
        aboveCount,
        held: el ? { id: first.id, offset: contentBox(el, list, list.scrollTop).top - list.scrollTop } : undefined,
      }
    }
  }, [virtualizer, virtualizerRef, savedPlaceRef, scopeKey, scrollRef, isGrid])

  // Mandatory (verified against @tanstack/virtual-core@3.17.4): changing
  // estimateSize's return value alone does NOT invalidate the measurement cache
  // (estimateSize is not a getMeasurementOptions memo dep, and there is no
  // measureElement). Only virtualizer.measure() bumps itemSizeCacheVersion, so
  // re-lay-out at the new heights when layout OR density changes — skipping this
  // renders rows at stale heights (overlap/gaps).
  useEffect(() => {
    virtualizer.measure()
  }, [layout, density, virtualizer])

  return <ReaderItemList {...listProps} virtualizer={virtualizer} />
}
