// The reading list's CONTAINER: the scroll surface, the ARIA grid, and the
// branch between the pure-CSS grid layout and the virtualized list one.
// One row is `ReaderRow.tsx`; one grid card is `GridCard.tsx`.
//
// EXTRACTED VERBATIM from `reader.tsx` at `55020cc`, with one substitution: the
// per-row body became `<ReaderRow …/>`. Nothing else about the container, its
// classes or its comments changed.
//
// ⚠ THIS MODULE'S MANIFEST TESTID IS `unread-list`, WHICH IT ALREADY RENDERED,
// and the manifest was corrected to say so rather than a new one being invented.
// This is the SECOND instance of the defect the manifest already records for
// `ArticleCardBody.tsx`, and the two failed differently: that component has no
// root element to hang an attribute on, while this one has a root that already
// carries a testid THIRTEEN gates select on. An element takes one
// `data-testid`, so the choice was a new wrapper node or the existing name.
// Per the manifest's own rule — what must be unique is the CLAIM, not the
// attribute — the claim moved. See `reader-modules.json`'s `$testidCollisions`.

import React from 'react'
import { cleanExcerpt, decodeEntities } from '../../../lib/textDecode'
import { GridCard } from './GridCard'
import { ReaderRow, type RowTouch } from './ReaderRow'
import { SavePrompt } from './SavePrompt'
import type { ItemLocalState, MarkAction, UnreadItem } from './adapter'
import type { ExitRecord } from './swipeExit'
import { type Density, fieldClass, type Layout, relativeTime } from './shared'

/**
 * The slice of `@tanstack/react-virtual`'s virtualizer this module uses.
 *
 * Structural rather than the library's own type, so the fixture side of the seam
 * is free to drive the list without constructing a real virtualizer, and so this
 * module states exactly what it depends on.
 */
type ListVirtualizer = {
  getTotalSize: () => number
  getVirtualItems: () => { index: number; start: number; key: React.Key }[]
}

type ReaderItemListProps = {
  visibleItems: UnreadItem[]
  stateById: Record<string, ItemLocalState>
  selectedId: string | null
  /** Whether the article sheet is open, which is what makes a selection STRONG. */
  openItem: UnreadItem | null
  layout: Layout
  density: Density
  isGrid: boolean
  scrollRef: React.RefObject<HTMLDivElement | null>
  virtualizer: ListVirtualizer
  /** The virtualizer's `measureElement`, which returns a cleanup in React 19. */
  rowRef: React.RefCallback<HTMLDivElement>
  rowEstimate: number
  justMarked: Set<string>
  /**
   * Items whose save is still sitting in the outbox (AC 26). Forwarded to
   * `ReaderRow` AS THE WHOLE SET, which is the shape `justMarked` travels in on
   * the list path directly below.
   *
   * ⚠ NOT the per-item boolean shape this same file uses for `GridCard`
   * (`justMarked={justMarked.has(item.id)}`). The grid is deliberately out of
   * scope: AC 26's criterion is the SWIPE prompt, and the grid has no swipe.
   */
  pendingSaveItemIds: Set<string>
  /** The grid's column template and gap, computed by the owner from its own constants. */
  gridTemplate: string
  gridGap: number

  savingItemId: string | null
  whyDraft: string
  setWhyDraft: (value: string) => void
  saveError: string | null
  setSaveError: (value: string | null) => void
  setSavingItemId: (value: string | null) => void
  /** Opens the why-line prompt for an item, bringing back the words of a save that failed. */
  startSave: (itemId: string) => void
  whyInputListRef: React.RefObject<HTMLInputElement | null>
  doSave: (itemId: string) => void | Promise<void>
  readToggle: (itemId: string, isRead: boolean, className: string) => React.ReactNode
  openArticle: (item: UnreadItem) => void | Promise<void>
  /**
   * The optimistic mark. Its RESULT is deliberately `unknown` here: the route's
   * `mark` resolves a mutation outcome its own callers read, and a shared module
   * that named that shape would be coupled to the route's mutation core rather
   * than to the seam.
   */
  mark: (itemId: string, action: MarkAction) => unknown
  markReadWithUndo: (item: UnreadItem) => void | Promise<void>

  // --- the shared swipe machinery, owned by the route for the reasons in ReaderRow ---
  rowTouchRef: React.MutableRefObject<RowTouch | null>
  swipeHandledRef: React.MutableRefObject<{ id: string; at: number } | null>
  exitingRef: React.MutableRefObject<Map<string, ExitRecord>>
  settleRowSwipe: () => void
  isMidExit: (itemId: string) => boolean
  finishExit: (itemId: string) => void
}

export function ReaderItemList({
  visibleItems,
  stateById,
  selectedId,
  openItem,
  layout,
  density,
  isGrid,
  scrollRef,
  virtualizer,
  rowRef,
  rowEstimate,
  justMarked,
  pendingSaveItemIds,
  gridTemplate,
  gridGap,
  savingItemId,
  whyDraft,
  setWhyDraft,
  saveError,
  setSaveError,
  setSavingItemId,
  startSave,
  whyInputListRef,
  doSave,
  readToggle,
  openArticle,
  mark,
  markReadWithUndo,
  rowTouchRef,
  swipeHandledRef,
  exitingRef,
  settleRowSwipe,
  isMidExit,
  finishExit,
}: ReaderItemListProps) {
  return (
    <div
      ref={scrollRef}
      data-testid="unread-list"
      // grid (not listbox): rows carry their own action buttons, which a
      // listbox option may not contain (WCAG nested-interactive). A grid
      // row legitimately holds interactive cells, and aria-activedescendant
      // + aria-selected are valid on grid/row (AC 10 / AC 23).
      role="grid"
      aria-label="Unread items"
      tabIndex={0}
      aria-activedescendant={selectedId ? `reader-opt-${selectedId}` : undefined}
      className={`min-h-0 flex-1 overflow-auto outline-none ${layout === 'grid' ? 'p-4' : 'p-0'}`}
      // allowlist: a scroller behaviour with no utility class in this project.
      // The browser's own scroll anchoring stays off for the whole scroller. The
      // reader corrects `scrollTop` itself when rows leave above the viewport, and
      // a browser doing the same would correct it twice. The grid below says the
      // same of its own container, with the measurement behind it.
      style={{ overflowAnchor: 'none' }}
    >
      {isGrid ? (
        // Grid (AC 23): a pure-CSS responsive grid of ALL items — no
        // virtualizer, no JS column measurement, no bucketing. CSS caps the
        // columns at 3 and steps down to 2 then 1 (GRID_TEMPLATE), so there
        // is no load-flash and no measure race. Each card is a role="row"
        // carrying its own id/aria-selected/data-testid/onClick, so
        // aria-activedescendant + per-item gates resolve to it, and cards
        // size to their own content (no mid-line clip). Keyboard stays
        // item-by-item (AC 4), scrolling the selected card into view.
        <div
          data-testid="grid"
          className="grid"
          // allowlist: responsive column template + gap are computed layout values
          //
          // ⚠ `overflowAnchor: 'none'` IS NOT A TWEAK. AC 28's read-row
          // retirement removes whole grid rows from ABOVE the viewport and then
          // holds the anchor card still by its own MEASURED compensation
          // (`runGridRetirementPass` in `reader.tsx`). Chromium's scroll
          // anchoring does the same job for free, WebKit implements none at all,
          // and leaving both in play means the promise "the anchor card holds its
          // viewport position" is kept by the browser on desktop Chrome and
          // broken by a full row on every iPhone. Measured on this branch
          // 2026-08-26 with a 3-column scroller: removing one row moved
          // `scrollTop` 400 -> 244 with no script writing it under
          // `overflow-anchor: auto`, and moved the anchor 156px under `none`.
          // Opting out makes the app's own compensation the only mechanism, so
          // one engine cannot flatter another's bug, and it is what lets
          // `gate-retirement.mjs`'s grid anchor assertion discriminate at all.
          style={{ gridTemplateColumns: gridTemplate, gap: gridGap, overflowAnchor: 'none' }}
        >
          {visibleItems.map((item) => {
            const gs = stateById[item.id]
            const gIsRead = Boolean(gs?.readAt)
            const gIsSel = selectedId === item.id
            const gStrongSel = gIsSel && Boolean(openItem)
            const gSoftSel = gIsSel && !openItem
            const gridSavePrompt =
              savingItemId === item.id ? (
                // reader-v4: Enter submits the save, Escape cancels
                // (matches the rename inputs; doSave still guards empty).
                <SavePrompt
                  value={whyDraft}
                  onChange={setWhyDraft}
                  onConfirm={() => void doSave(item.id)}
                  onCancel={() => { setSavingItemId(null); setSaveError(null) }}
                  onEscape={() => { setSavingItemId(null); setSaveError(null) }}
                  inputRef={whyInputListRef}
                  stopPropagation
                  inlineError={saveError}
                  className="absolute inset-x-0 bottom-0 z-10 flex flex-wrap items-center gap-1.5 border-t border-border bg-background px-3 py-2 font-sans"
                  inputClassName={`min-w-0 flex-1 font-sans ${fieldClass}`}
                />
              ) : null
            return (
              <GridCard
                key={item.id}
                card={{
                  id: item.id,
                  title: decodeEntities(item.title),
                  feedName: item.feedTitle,
                  time: relativeTime(item.publishedAt),
                  summary: item.summary ? cleanExcerpt(item.summary) : null,
                }}
                unread={!gIsRead}
                read={gIsRead}
                selected={gSoftSel || gStrongSel}
                strongSelected={gStrongSel}
                justMarked={justMarked.has(item.id)}
                onOpen={() => void openArticle(item)}
                onToggleSave={() => startSave(item.id)}
                onUndo={() => void mark(item.id, 'undo')}
                readControl={readToggle(
                  item.id,
                  gIsRead,
                  'inline-flex h-8 items-center rounded-md border border-border bg-background px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted',
                )}
                savePrompt={gridSavePrompt}
              />
            )
          })}
        </div>
      ) : (
        /* allowlist: virtualizer total-size is a dynamic runtime value, not a static class */
        <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((row) => {
          const item = visibleItems[row.index]
          return (
            <ReaderRow
              key={item.id}
              item={item}
              rowRef={rowRef}
              rowStart={row.start}
              rowEstimate={rowEstimate}
              layout={layout}
              density={density}
              isRead={Boolean(stateById[item.id]?.readAt)}
              isSel={selectedId === item.id}
              articleOpen={Boolean(openItem)}
              justMarked={justMarked}
              pendingSaveItemIds={pendingSaveItemIds}
              savingItemId={savingItemId}
              whyDraft={whyDraft}
              setWhyDraft={setWhyDraft}
              saveError={saveError}
              setSaveError={setSaveError}
              setSavingItemId={setSavingItemId}
              startSave={startSave}
              whyInputListRef={whyInputListRef}
              doSave={doSave}
              readToggle={readToggle}
              openArticle={openArticle}
              mark={mark}
              markReadWithUndo={markReadWithUndo}
              rowTouchRef={rowTouchRef}
              swipeHandledRef={swipeHandledRef}
              exitingRef={exitingRef}
              settleRowSwipe={settleRowSwipe}
              isMidExit={isMidExit}
              finishExit={finishExit}
            />
          )
          })}
        </div>
      )}
    </div>
  )
}
