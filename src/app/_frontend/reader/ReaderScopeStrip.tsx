// THE SCOPE STRIP (AC 38, surface (c)) — the main pane names where you are, and
// carries the health mark when that scope is a failing feed.
//
// Reading a feed is the moment you are most likely to wonder why it has gone
// quiet, and until this it was the one place the answer was missing: the sidebar
// row can be scrolled away, and on mobile it sits behind the sidebar sheet
// entirely, so the mark was invisible for the whole time you were looking at the
// feed.
//
// ABOVE THE ACTION BAR, on Nick's call at the second walkthrough ("feed at the
// top of the buttons"). Order in this pane is scope name → actions → list.
//
// ALWAYS RENDERED, for every scope, and that is deliberate. A strip appearing
// only on failure would shove the action bar down at the moment a feed breaks; a
// permanent title above its own action bar is a stable shape.
//
// The MARK is feed-scope only. Strip presence and mark presence are two separate
// conditions, and `gate-feed-health` asserts them separately so neither can turn
// into a constant. WHETHER the strip renders at all stays with the caller, which
// is why this module takes no condition: `reader.tsx` gates it on the unread
// view having any folders, and that is the route's knowledge, not this module's.

import { FailingMark } from '../FailingMark'

type ReaderScopeStripProps = {
  /** The scope's display name: a feed title, a folder name, or "All". */
  label: string
  /**
   * The scope's unread count (AC 23), which this module RENDERS and never
   * computes. The caller passes `scopeUnread()`, the same state the sidebar
   * badges are drawn from, so the ribbon and the badges cannot disagree: there
   * is only one number. A second count computed here — from the rows on
   * screen, say — would be a second source of truth and would drift the moment
   * the list and the counts stopped matching, which they do whenever a row is
   * auto-read and left in place, and whenever the river's cap is reached.
   *
   * OPTIONAL, and only because `/demo` is the other call site. `demo.tsx`
   * renders this component from the fixture adapter and is outside this
   * change; an omitted count renders no suffix there, exactly as a zero does.
   */
  unread?: number
  /** True when the scope is a single feed whose polls are failing. */
  failing: boolean
}

export function ReaderScopeStrip({ label, unread = 0, failing }: ReaderScopeStripProps) {
  return (
    <div
      data-testid="scope-strip"
      className="flex shrink-0 items-center gap-1.5 border-b border-border px-5 py-2 font-sans text-[0.8rem] font-semibold text-foreground"
    >
      {/* Title, count, then mark, matching the sidebar row and Manage feeds.
          One component, three call sites, so the three cannot drift into
          different-looking warnings for the same condition. */}
      <span data-testid="scope-strip-label">{label}</span>
      {/* ⚠ A SIBLING OF THE LABEL, NEVER INSIDE IT. `gate-feed-health.mjs`
          asserts the label's own text exactly (`=== 'All'`), and that
          assertion is committed and stays as it is. A count nested inside
          `scope-strip-label` would be swept into that innerText and red a gate
          that is not wrong. The strip's own innerText still reads "All (5)",
          which is what `gate-demo-reading.mjs` matches against. */}
      {unread > 0 && (
        <span data-testid="scope-strip-count" className="font-normal text-muted-foreground">
          ({unread})
        </span>
      )}
      {/* Zero omits the suffix rather than printing "(0)", matching the
          sidebar badge's own `totalUnread > 0 &&` guard in `ReaderSidebar`.
          A cleared scope says its name and nothing else, in both places. */}
      {failing && <FailingMark />}
    </div>
  )
}
