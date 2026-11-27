import { Rss } from 'lucide-react'

import { cleanExcerpt, decodeEntities } from '../../../lib/textDecode'
import { relativeTime } from './shared'

// The textual content of a list-view article row: lead mark (feed favicon or a
// fallback Rss glyph), feed title, headline, relative time, and (in the roomier
// densities) the summary. Extracted from reader.tsx (Phase 5) so the public
// /demo renders the identical row content instead of a look-alike copy.
//
// It renders ONLY the content columns (a fragment), never the row wrapper or the
// per-row action buttons — those differ per caller (the reader's virtualized,
// hover-reveal row vs. the demo's simple list), so the caller owns the flex
// gridcell and appends its own actions after this.
//
// `suppressHydrationWarning` ON BOTH `<time>` ELEMENTS (#80). `relativeTime`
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
  favicon?: string | null
  isRead: boolean
  density: Density
  /** Muted-text color class; the caller varies it by selection weight. */
  meta: string
}

export function ArticleCardBody({
  title,
  feedTitle,
  publishedAt,
  summary,
  favicon,
  isRead,
  density,
  meta,
}: ArticleCardBodyProps) {
  const leadMark = favicon ? (
    <img src={favicon} alt="" width={16} height={16} className="h-4 w-4 rounded-sm object-contain" />
  ) : (
    <Rss className={`h-4 w-4 ${meta}`} aria-hidden />
  )
  // `line-clamp-1 wrap-anywhere`, NOT `truncate` (#83). Both render one line with
  // an ellipsis and the same 18px height, but `truncate` compiles to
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
  const titleCls = `min-w-0 flex-1 line-clamp-1 wrap-anywhere text-[0.9rem] leading-snug outline-none ${isRead ? 'font-normal' : 'font-semibold'}`

  if (density === 'condensed') {
    // One dense Feedly-style line: favicon, source, title, time all inline. The
    // title is plain text (data-testid on the heading) so the whole-row onClick
    // stays the single open affordance; tabIndex={-1} keeps it a programmatic
    // focus target for the sheet's focus-return without adding a Tab stop.
    return (
      <>
        <span className="shrink-0">{leadMark}</span>
        <span className={`hidden max-w-[10rem] shrink-0 truncate text-[0.72rem] sm:block ${meta}`}>{feedTitle}</span>
        <h3 data-testid="open-item" tabIndex={-1} className={titleCls}>
          {decodeEntities(title)}
        </h3>
        <time suppressHydrationWarning className={`shrink-0 pr-1 text-[0.7rem] tabular-nums ${meta}`}>
          {relativeTime(publishedAt)}
        </time>
      </>
    )
  }

  return (
    <>
      <span className="mt-0.5 shrink-0">{leadMark}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <h3 data-testid="open-item" tabIndex={-1} className={titleCls}>
            {decodeEntities(title)}
          </h3>
          <time suppressHydrationWarning className={`shrink-0 text-[0.7rem] tabular-nums ${meta}`}>
            {relativeTime(publishedAt)}
          </time>
        </div>
        {/* Same treatment as the title, and for the same reason (#83): a feed
            whose title is a bare URL would otherwise scroll horizontally here
            and swallow the row's swipe. */}
        <p className={`line-clamp-1 wrap-anywhere text-[0.72rem] ${meta}`}>{feedTitle}</p>
        {/* `wrap-anywhere` for #83: `line-clamp` is `overflow: hidden`, and a
            90-character URL with no break opportunity runs past the box and
            turns it into a horizontal scroll container that eats the swipe.
            The clamp already allows wrapping, so here the word-break rule is
            the whole fix. */}
        {summary && (
          <p className={`mt-0.5 wrap-anywhere text-[0.83rem] leading-normal ${meta} ${density === 'full' ? 'line-clamp-3' : 'line-clamp-2'}`}>
            {cleanExcerpt(summary)}
          </p>
        )}
      </div>
    </>
  )
}
