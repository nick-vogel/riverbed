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
// reason `readerRetirement.ts` gives in its header.

import { useVirtualizer, type Virtualizer } from '@tanstack/react-virtual'
import React, { useEffect, useLayoutEffect } from 'react'

import { ReaderItemList } from './reader/ReaderItemList'

// Avoid React's SSR `useLayoutEffect` warning during `/reader` server renders
// while keeping synchronous layout-effect timing in the browser.
const useIsomorphicLayoutEffect = typeof document !== 'undefined' ? useLayoutEffect : useEffect

/**
 * What the page still needs from the virtualizer: the exact row offsets, the
 * keyboard's `scrollToIndex`, and `scrollOffset`, which a removal sets before it
 * commits (see `removeWithCompensation`).
 */
export type ReaderVirtualizer = Pick<
  Virtualizer<HTMLDivElement, Element>,
  'measurementsCache' | 'scrollToIndex' | 'scrollOffset'
>

type ReaderVirtualListProps = Omit<React.ComponentProps<typeof ReaderItemList>, 'virtualizer'> & {
  /** Null whenever the list is not on screen: another view, or an empty state. */
  virtualizerRef: React.RefObject<ReaderVirtualizer | null>
  /**
   * Where the list was when it last left the screen.
   *
   * The page owns it because this component does not outlive the list. The
   * virtualizer scrolls a newly mounted container to its own offset, so the
   * reader comes back from the Outbox to the row they left, and that offset has
   * to survive the unmount to do it.
   */
  savedOffsetRef: React.RefObject<number>
  /** Trigger 1 of the retirement pass. Has to be stable. */
  onVisibleRangeChange: () => void
}

export function ReaderVirtualList({
  virtualizerRef,
  savedOffsetRef,
  onVisibleRangeChange,
  ...listProps
}: ReaderVirtualListProps) {
  const { visibleItems, scrollRef, rowEstimate, layout, density } = listProps
  const virtualizer = useVirtualizer<HTMLDivElement, Element>({
    count: visibleItems.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowEstimate,
    overscan: 6,
    initialOffset: () => savedOffsetRef.current,
    // SSR/first paint: `getScrollElement` is null server-side (and on the very
    // first client render before refs attach), so without this the virtualizer
    // renders ZERO rows and the seeded item list stays blank until the client
    // measures the container. A generous initial rect makes it emit a full
    // screenful of rows into the SSR HTML (AC 24, no list pop-in). Both SSR and
    // the first client render use this same rect, so hydration matches; the real
    // measurement takes over post-commit.
    initialRect: { width: 1280, height: 1400 },
  })

  // A LAYOUT effect in the browser, so the page's own passive effects and its
  // first frame callback already find the virtualizer there.
  useIsomorphicLayoutEffect(() => {
    virtualizerRef.current = virtualizer
    return () => {
      savedOffsetRef.current = virtualizer.scrollOffset ?? 0
      virtualizerRef.current = null
    }
  }, [virtualizer, virtualizerRef, savedOffsetRef])

  // Mandatory (verified against @tanstack/virtual-core@3.17.4): changing
  // estimateSize's return value alone does NOT invalidate the measurement cache
  // (estimateSize is not a getMeasurementOptions memo dep, and there is no
  // measureElement). Only virtualizer.measure() bumps itemSizeCacheVersion, so
  // re-lay-out at the new heights when layout OR density changes — skipping this
  // renders rows at stale heights (overlap/gaps).
  useEffect(() => {
    virtualizer.measure()
  }, [layout, density, virtualizer])

  // Trigger 1 of the retirement pass: the visible range changed.
  // `useVirtualizer` re-renders on every scroll frame, so the range is a
  // render-time value and an effect keyed on it fires once per CHANGE rather than
  // once per frame.
  const rangeStart = virtualizer.range?.startIndex ?? -1
  const rangeEnd = virtualizer.range?.endIndex ?? -1
  useEffect(() => {
    // Through a frame rather than straight out of the effect body, because the
    // pass calls `flushSync`. Cancelled if the range moves again first, so a
    // fling schedules one pass and not one per intermediate range.
    const raf = requestAnimationFrame(onVisibleRangeChange)
    return () => cancelAnimationFrame(raf)
  }, [rangeStart, rangeEnd, onVisibleRangeChange])

  return <ReaderItemList {...listProps} virtualizer={virtualizer} />
}
