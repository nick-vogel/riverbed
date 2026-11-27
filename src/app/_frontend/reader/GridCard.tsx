import { Bookmark, Rss, Undo2 } from 'lucide-react'
import React from 'react'

// The grid-view card (AC 23), built to the signed-off Claude Design component
// (docs/design/components/GridCard.d.ts + .jsx): an optional 16:9 cover
// (text-only when absent, which is the norm since RSS items carry no lead
// image), a favicon + source byline, a serif title, a clamped summary, and a
// Save / Mark-read footer. Read = grayscale cover + dimmed card.
//
// Laid out by a pure-CSS grid (reader.tsx `GRID_TEMPLATE`), NOT virtualized: the
// card sizes to its content (a `min-h-[172px]` floor, no fixed height and no
// `measureElement`), so nothing is clipped mid-line, and CSS `align-items:
// stretch` makes cards in a visual row match the tallest (footer pinned to the
// bottom via `mt-auto`). The design's simple toggles map onto the reader's real
// model: Save opens the signature save-with-why prompt (passed as `savePrompt`),
// and the read control is the SAME labeled toggle the list row uses (passed as
// `readControl`), not a bespoke icon.

interface GridCardData {
  id: string
  title: string
  feedName?: string
  favicon?: string | null
  /** cover image URL; when absent the card renders text-only (no cover row) */
  image?: string | null
  time?: string
  summary?: string | null
}

interface GridCardProps {
  card: GridCardData
  /** line-clamp on the summary */
  summaryLines?: number
  /** bold title */
  unread?: boolean
  /** read treatment: grayscale cover + dimmed */
  read?: boolean
  /** save toggle active (bookmark filled) */
  saved?: boolean
  /** selection ring (soft) — the current keyboard/aria-activedescendant target */
  selected?: boolean
  /** strong selection: the row whose article is open in the sheet */
  strongSelected?: boolean
  /** show the Undo affordance (mirrors the list's justMarked window) */
  justMarked?: boolean
  onOpen?: (id: string) => void
  onToggleSave?: (id: string) => void
  onUndo?: (id: string) => void
  /** the labeled Mark-read/Mark-unread toggle, shared with the list row */
  readControl?: React.ReactNode
  /** the save-with-why overlay, rendered by the reader and anchored in the card */
  savePrompt?: React.ReactNode
}

export function GridCard(props: GridCardProps) {
  const { card, summaryLines = 3, unread = false, read = false, saved = false, selected = false, strongSelected = false, justMarked = false } = props
  const letter = (card.feedName || '?').replace(/^the\s+/i, '').charAt(0).toUpperCase()

  return (
    <article
      id={`reader-opt-${card.id}`}
      // role="row" (grid item), mirroring the list row: the card carries its own
      // id/aria-selected/testid/onClick, and holds a single role="gridcell" — so
      // the grid > row > gridcell contract holds and aria-activedescendant + the
      // per-item gates resolve to this card. CSS grid lays out these rows in
      // visual columns; each is semantically one row.
      role="row"
      aria-selected={selected}
      data-testid="unread-item"
      data-item-id={card.id}
      onClick={() => props.onOpen?.(card.id)}
      className={`group relative flex min-h-[172px] cursor-pointer flex-col overflow-hidden rounded-lg border bg-card font-sans transition-[border-color,box-shadow,transform] hover:-translate-y-0.5 hover:border-primary hover:shadow-lg ${
        strongSelected ? 'border-primary ring-2 ring-primary' : selected ? 'border-primary shadow-[inset_3px_0_0_0_var(--primary)]' : 'border-border'
      } ${read ? 'opacity-60 hover:opacity-100' : ''}`}
    >
      {/* `grid-card` is this module's identifying testid in reader-modules.json.
          It is ADDED to the element that already carries role="gridcell", never
          in place of the card's own `unread-item`, which every gate that finds
          an item across layouts depends on. */}
      <div role="gridcell" data-testid="grid-card" className="flex min-h-0 flex-1 flex-col">
      {card.image ? (
        <div aria-hidden className={`aspect-video flex-none overflow-hidden bg-muted ${read ? 'grayscale' : ''}`}>
          <img src={card.image} alt="" loading="lazy" className="h-full w-full object-cover" />
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col px-4 pb-3.5 pt-3.5">
        <div className="mb-2 flex items-center gap-1.5">
          <span aria-hidden className="grid h-[18px] w-[18px] flex-none place-items-center overflow-hidden rounded-[4px] bg-muted">
            {card.favicon ? (
              <img src={card.favicon} alt="" width={18} height={18} className="h-full w-full object-cover" />
            ) : card.feedName ? (
              <span className="text-[0.6rem] font-bold leading-none text-muted-foreground">{letter}</span>
            ) : (
              <Rss className="h-3 w-3 text-muted-foreground" />
            )}
          </span>
          <span className="truncate text-xs font-semibold text-foreground">{card.feedName || 'Source'}</span>
          {/* `suppressHydrationWarning` for the same reason as the list row's
              `<time>` (#80), and found by that ticket's sweep. `card.time` is a
              prop, but ReaderItemList fills it with `relativeTime(...)` during
              ITS render, so the clock read is a render-time one either way and
              the grid layout is SSR-seeded exactly like the list one. The
              attribute suppresses this element's text only. /demo passes a fixed
              string here, so it is a no-op there. */}
          {card.time ? (
            <span suppressHydrationWarning className="flex-none whitespace-nowrap text-xs text-muted-foreground">{`· ${card.time}`}</span>
          ) : null}
        </div>

        <h3
          data-testid="open-item"
          tabIndex={-1}
          className={`m-0 font-serif text-[1.05rem] leading-snug tracking-[-0.01em] text-foreground outline-none ${unread && !read ? 'font-bold' : 'font-semibold'}`}
          // allowlist: line-clamp count is content-dependent (fewer lines when a summary follows), a runtime value
          style={{ display: '-webkit-box', WebkitLineClamp: card.summary ? 3 : 4, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
        >
          {card.title || 'Untitled story'}
        </h3>

        {card.summary ? (
          <p
            className="mt-2 text-[0.84rem] leading-relaxed text-muted-foreground"
            // allowlist: line-clamp count is a runtime prop value (summaryLines), not a static class
            style={{ display: '-webkit-box', WebkitLineClamp: summaryLines, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
          >
            {card.summary}
          </p>
        ) : null}

        <div onClick={(e) => e.stopPropagation()} className="mt-auto flex items-center gap-1.5 border-t border-border pt-3">
          <button
            type="button"
            data-testid="save"
            aria-label={saved ? 'Saved' : 'Save with a reason'}
            aria-pressed={saved}
            onClick={() => props.onToggleSave?.(card.id)}
            className={`grid h-8 w-8 flex-none place-items-center rounded-md border transition-colors ${
              saved ? 'border-transparent bg-accent text-ember-text' : 'border-border bg-background text-muted-foreground hover:bg-muted'
            }`}
          >
            <Bookmark className={`h-4 w-4 ${saved ? 'fill-current' : ''}`} />
          </button>
          {props.readControl}
          {justMarked ? (
            <button
              type="button"
              data-testid="undo"
              aria-label="Undo"
              onClick={() => props.onUndo?.(card.id)}
              className="grid h-8 w-8 flex-none place-items-center rounded-md border border-border bg-background text-muted-foreground transition-colors hover:bg-muted"
            >
              <Undo2 className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      </div>
      {props.savePrompt}
      </div>
    </article>
  )
}
