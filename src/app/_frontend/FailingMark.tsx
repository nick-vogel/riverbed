import { TriangleAlert } from 'lucide-react'

/**
 * The health mark: this feed's scheduled poll has failed enough times in a row
 * that its silence is a fault, not a quiet week (AC 38).
 *
 * ONE COMPONENT, THREE SURFACES *(two until the 2026-08-02 amendment)*. The
 * sidebar renders it from the server's `SummaryFeed.failing`; Manage feeds
 * renders it from `isFeedFailing()` over the feed doc its own fetch already
 * returns; and the main pane's scope strip renders it from that same
 * `failing` field while the feed is the current scope. All three are
 * load-bearing:
 *   - a feed with zero unread items has NO sidebar row at all, so Manage feeds
 *     is the only place its mark can appear, and it is the canonical complete
 *     list;
 *   - the sidebar row can be scrolled away, and on mobile it sits behind the
 *     sidebar sheet entirely, so while you are READING a feed the strip is the
 *     only surface that can answer "why has this gone quiet?".
 * Sharing the component is what stops the three from drifting into
 * different-looking warnings for the same condition.
 *
 * **Warning, not activity.** Deliberately NOT ember, which the design brief
 * reserves for the bed and the save action and which already means "new items"
 * via the action bar's new-items dot — a warning rendered in the activity colour
 * would read as a third variety of activity. `--warning-strong` rather than
 * plain `--warning` because the decorative value fails 3:1 against both sidebar
 * backgrounds in the light theme; see the token's own note in `globals.css`.
 *
 * **Not colour alone**, the same rule the action-bar dot follows: the icon is
 * `aria-hidden` and the meaning is carried by text. Colour-as-only-signal is not
 * machine-detectable, so an axe pass would never catch its absence.
 *
 * The name is "Cannot be reached", not "<feed> cannot be reached". On the
 * sidebar the mark sits inside the row's button, whose accessible name already
 * begins with the feed title, and naming the feed again produced "Alpha Outlet
 * cannot be reached, Alpha Outlet, 3, button". Manage feeds reads it linearly
 * right after the title, so it lands the same way there.
 */
export function FailingMark({ className = '' }: { className?: string }) {
  return (
    <span data-testid="feed-failing-mark" className={`flex shrink-0 items-center ${className}`}>
      <TriangleAlert className="h-3.5 w-3.5 text-warning-strong" aria-hidden />
      <span className="sr-only">Cannot be reached</span>
    </span>
  )
}
