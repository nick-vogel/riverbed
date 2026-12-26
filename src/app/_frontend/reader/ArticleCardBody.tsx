import { cleanExcerpt, decodeEntities } from '../../../lib/textDecode'
import { relativeTime } from './shared'

// The textual content of a list-view article row: the source and the time, the
// headline, and (in the roomier densities) the summary. Shared by `/reader` and
// `/demo` through `ReaderRow`.
//
// TEXT ONLY (riverbed#8). No favicon, no cover and no fallback glyph: a picture
// belongs in the article body, where it is part of the story. The source is
// therefore the only thing that says which feed a row came from, so it renders
// at every density and every width, including condensed on a phone.
//
// It renders ONLY the content, never the row wrapper or the per-row action
// buttons. The caller owns the gridcell and places its actions over the empty
// end of the source line, which `reserveActions` keeps clear.
//
// `suppressHydrationWarning` ON THE `<time>` ELEMENT (#80). `relativeTime`
// reads `Date.now()` during render, which is verbatim React's own named cause
// of a hydration mismatch. The reader route HAS an SSR loader
// (`getReaderBootstrapFn`) that seeds the unread list, so these rows really do
// render on the server and hydrate on the client, at two different instants.
// Observed for real: two "Hydration failed" entries in a dev log, "now" against
// "10m", on gate-cursor-clock.mjs's fixture row, whose browser clock is skewed
// ten minutes fast.
//
// Nick's call, 2026-09-11, over two alternatives that each buy a new defect.
// Computing the string on the server and passing it down freezes the value
// until the next render. Filling it in after mount costs a visible swap on
// first paint, which is the exact class of flash the 1.7 work spent effort
// removing. React's own documentation names a timestamp as the legitimate case
// for the attribute, and it is one of the few places it is legitimate: it
// silences the warning for THIS element's text only and changes nothing else.
//
// It also covers `relativeTime`'s tail, which calls `toLocaleDateString` for
// anything a week old. That is a second, quieter mismatch class (the server's
// locale and time zone against the browser's) riding the same element.
type Density = 'condensed' | 'comfortable' | 'full'

interface ArticleCardBodyProps {
  title: string
  feedTitle: string
  publishedAt?: string | null
  summary?: string | null
  isRead: boolean
  density: Density
  /** Muted-text color class; the caller varies it by selection weight. */
  meta: string
  /** The source's color class; the caller varies it by selection weight too. */
  source: string
  /**
   * Keep the row's trailing edge clear for the action buttons. The buttons sit
   * over that space, so they never cover the source, the title or the summary.
   */
  reserveActions: string
}

export function ArticleCardBody({
  title,
  feedTitle,
  publishedAt,
  summary,
  isRead,
  density,
  meta,
  source,
  reserveActions,
}: ArticleCardBodyProps) {
  // `line-clamp-* wrap-anywhere`, NOT `truncate` (#83), on the source, the title
  // and the summary alike. Both render an ellipsis, but `truncate` compiles to
  // `white-space: nowrap`, and a nowrap box whose content is wider than it is
  // becomes a horizontal scroll container. A 90-character URL in a title made
  // the row's own touch handler unreachable: the browser gave the horizontal
  // pan to that scroll container instead. Measured at a 200px box with a
  // 74-character URL: `truncate` scrollWidth 552 against clientWidth 200,
  // `line-clamp-1 wrap-anywhere` 200 against 200.
  //
  // A wrap rule ALONE does not fix `truncate`, because `overflow-wrap` has no
  // effect under `white-space: nowrap`. The clamp is what restores wrapping, and
  // the wrap rule is what gives a bare URL somewhere to wrap.
  //
  // `wrap-anywhere`, NOT `break-words`, to match ARTICLE_TITLE_CLASS and
  // ARTICLE_PROSE_CLASS in shared.ts (#98). Both break a word that cannot fit a
  // line, so ordinary titles read identically under either, and this row's
  // Chromium measurement below passes under both. They differ in INTRINSIC
  // SIZING: `overflow-wrap: break-word` does not count mid-word breaks when the
  // browser computes an element's minimum content width, and
  // `overflow-wrap: anywhere` does. This title IS a flex item, so `break-word`
  // leaves it depending on the `min-w-0` beside it to stop a bare URL widening
  // it past its share, and `anywhere` does not need that crutch. #98 was
  // reported on iOS Safari and does not reproduce in the headless Chromium these
  // gates run in, so taking the stronger value is the part of this fix that
  // Chromium cannot prove. One idiom for one problem, across the row and the
  // sheet.
  const titleCls = `min-w-0 wrap-anywhere font-serif tracking-[-0.01em] outline-none ${isRead ? 'font-normal' : 'font-semibold'}`

  if (density === 'condensed') {
    // One dense line: source, title, time. On a phone there is no room for all
    // three side by side, so the source and time take a small line of their own
    // above the title, still inside the 48px row. `sm:order-last` moves the ONE
    // time element rather than rendering a second.
    //
    // The title is plain text (data-testid on the heading) so the whole-row
    // onClick stays the single open affordance; tabIndex={-1} keeps it a
    // programmatic focus target for the sheet's focus-return without adding a
    // Tab stop.
    return (
      <div
        className={`grid min-w-0 flex-1 grid-cols-[fit-content(75%)_minmax(0,1fr)] items-baseline gap-x-1.5 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto] sm:gap-x-3 ${reserveActions}`}
      >
        <p className={`line-clamp-1 wrap-anywhere text-[0.72rem] font-semibold leading-tight ${source}`}>{feedTitle}</p>
        <time suppressHydrationWarning className={`text-[0.7rem] leading-tight tabular-nums sm:order-last ${meta}`}>
          {relativeTime(publishedAt)}
        </time>
        <h3 data-testid="open-item" tabIndex={-1} className={`col-span-2 line-clamp-1 text-[1rem] leading-tight sm:col-span-1 ${titleCls}`}>
          {decodeEntities(title)}
        </h3>
      </div>
    )
  }

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col">
      <div className={`flex min-w-0 shrink-0 items-baseline gap-1.5 text-[0.78rem] leading-[1.15rem] ${reserveActions}`}>
        <p className={`line-clamp-1 wrap-anywhere font-semibold ${source}`}>{feedTitle}</p>
        <time suppressHydrationWarning className={`shrink-0 tabular-nums ${meta}`}>
          {relativeTime(publishedAt)}
        </time>
      </div>
      {/* Two lines on a phone, where a one-line serif headline loses most of its
          words. The row height is fixed, so the second line has to come out of
          something, and `rb-summary-fit` below is what gives it up. */}
      <h3
        data-testid="open-item"
        tabIndex={-1}
        className={`mt-0.5 shrink-0 text-[1.2rem] leading-[1.15] sm:text-[1.4rem] sm:leading-tight ${density === 'full' ? 'line-clamp-2' : 'line-clamp-2 sm:line-clamp-1'} ${titleCls}`}
      >
        {decodeEntities(title)}
      </h3>
      {/* The summary shows only the WHOLE lines that fit under the title, and
          disappears when none does. See `.rb-summary-fit` in globals.css. */}
      {summary && (
        <div className="rb-summary-fit mt-0.5">
          <p className={`wrap-anywhere text-[0.86rem] ${meta}`}>{cleanExcerpt(summary)}</p>
        </div>
      )}
    </div>
  )
}
