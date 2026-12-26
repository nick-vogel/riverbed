// Recently read: the list of items with a `readAt`, newest first.
//
// EXTRACTED VERBATIM from `reader.tsx` at `6c1d112`. The only edits the
// extraction forces are the two the route owns: opening a row and going back to
// the unread view both set route state, so they arrive as callbacks.
//
// `historyToItem` stays in the route. It widens a `HistoryItem` into the
// `UnreadItem` the sheet reads, and the fields it fills in are the route's
// business, not this module's.

import React from 'react'
import { decodeEntities } from '../../../lib/textDecode'
import { EmptyState } from './EmptyState'
import type { HistoryItem } from './adapter'
import { itemBtnClass } from './shared'

type ReaderHistoryViewProps = {
  history: HistoryItem[]
  /** The keyboard-nav selection, shared with the reading list. */
  selectedId: string | null
  /** Opens the row in the article sheet, with `source: 'history'`. */
  onOpen: (h: HistoryItem) => void
  onMarkUnread: (itemId: string) => void | Promise<void>
  onBackToUnread: () => void
}

export function ReaderHistoryView({ history, selectedId, onOpen, onMarkUnread, onBackToUnread }: ReaderHistoryViewProps) {
  return (
    <div
      data-testid="history-list"
      // AC 19: picking "Recently read" in the mobile drawer closes it and puts
      // focus HERE, on the region that selection just scoped, so the next Tab
      // and the next screen-reader swipe start in the list the reader asked for
      // instead of back at the top of the document. `.focus()` needs a
      // focusable node to land on, and a bare `div` is not one.
      //
      // ⚠ `-1` AND NOT `0`, and the difference is the Tab order. This region is
      // a focus DESTINATION, not a Tab stop: `-1` makes it reachable
      // programmatically and leaves the sequence of stops exactly as it was.
      // `unread-list` in `ReaderItemList` carries `0` for a different reason (an
      // earlier spec pinned the reading list into the Tab order and its roving
      // row selection depends on it), which is why that one is NOT changed to
      // match this.
      //
      // No `outline-none` alongside it, deliberately, even though `unread-list`
      // has one. Browsers match `:focus-visible` on a programmatic focus only
      // when the last interaction was a key press, so a tap gets no ring and a
      // keyboard activation gets the one it needs to see where focus went.
      tabIndex={-1}
      className="min-h-0 flex-1 overflow-auto font-sans"
    >
      {history.length === 0 ? (
        // Empty Recently Read (AC 22): muted, with a soft link back to the
        // unread reading view (there is nothing to fix, just somewhere to go).
        <EmptyState
          variant="no-unread"
          title="Nothing read yet"
          body="Stories you read land here, so you can find your way back to one. Go read something first."
          link={{ label: 'Back to unread', id: 'back-to-unread' }}
          onLink={onBackToUnread}
        />
      ) : (
        <div className="p-5">
          {history.map((h) => (
          <div
            key={h.id}
            data-testid="history-item"
            data-item-id={h.id}
            aria-selected={selectedId === h.id}
            // Recently Read rows open the article too (whole-row click),
            // and show the source feed so a read item is not anonymous.
            // reader-v4 item 4: Recently Read opens are pageable through
            // the history list (source:'history'). item 3: readAt seeds
            // the read state so the sheet toggle shows "Mark unread". Both
            // of those are the route's to arrange, so it owns the callback.
            onClick={() => onOpen(h)}
            // reader-v4: keyboard-nav selection highlight (same soft-select
            // treatment as the reading list rows).
            className={`-mx-2 flex cursor-pointer items-center justify-between gap-3 rounded-md border-b border-border px-2 py-3.5 ${
              selectedId === h.id ? 'bg-accent shadow-[inset_3px_0_0_0_var(--primary)]' : 'hover:bg-accent'
            }`}
          >
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 wrap-anywhere font-serif text-[1.15rem] font-medium leading-snug">{decodeEntities(h.title ?? '')}</p>
              <p className="mt-1 line-clamp-1 wrap-anywhere text-[0.78rem] text-muted-foreground">{h.feedTitle ?? 'Unknown feed'}</p>
            </div>
            <button
              type="button"
              data-testid="mark-unread"
              onClick={(e) => {
                e.stopPropagation()
                void onMarkUnread(h.id)
              }}
              className={`shrink-0 ${itemBtnClass(false)}`}
            >
              Mark unread
            </button>
          </div>
          ))}
        </div>
      )}
    </div>
  )
}
