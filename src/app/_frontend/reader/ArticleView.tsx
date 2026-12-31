import { useMemo } from 'react'
import type { ReactNode } from 'react'

import { useShownArticle } from '../../../lib/articleMarkupLoader'
import { decodeEntities } from '../../../lib/textDecode'
import { ARTICLE_PROSE_CLASS, ARTICLE_TITLE_CLASS } from './shared'

// The reading-pane core of an opened article: feed eyebrow, headline, a
// date/source meta row, and the rendered article body (or a fallback to the
// summary + source link). Extracted from reader.tsx (Phase 5) so the public
// /demo's article view renders with the SAME serif typography and prose tokens
// as the reader's sheet, rather than a look-alike.
//
// ⚠ THE READER'S SHEET NOW RENDERS THIS TOO, and that is what closes AC 27.
// Until demo-parity phase 1 step 5 it did not: `reader.tsx` carried a SECOND
// copy of this markup, and this module's own header used to say so ("the
// reader's own sheet keeps its extra chrome … and shares only
// ARTICLE_PROSE_CLASS"). Two copies of one reading pane is the exact drift the
// module was created to prevent, and the reader's copy had already grown a
// read-time line and a loading skeleton the demo's had no way to get.
//
// So the extras became SLOTS rather than a reason to fork. Every one of them is
// optional and defaults to the demo's simpler shape, which is why `/demo`'s DOM
// is unchanged by the convergence:
//
//   above         a node before the eyebrow (the reader's keyboard hint)
//   titleWrapper  wraps the h1 (the reader's Radix `DialogPrimitive.Title`,
//                 which renders no element of its own but supplies the id that
//                 `aria-labelledby` points at)
//   metaExtra     a node inside the meta row, before the source link (the reader's
//                 read-time)
//   metaRow       'always' keeps the meta row mounted even when it is empty.
//                 The reader has always rendered it unconditionally, and an
//                 empty `mb-6` div is 24px of margin, so defaulting to 'auto'
//                 without this would have been a silent layout change on an
//                 item with no read time and no URL.
//   bodyStatus    three-state body. The demo has html or it does not; the
//                 reader also has a LOADING state, and its skeleton must sit in
//                 this same box so the loaded swap costs no layout shift.
//   loadingBody   what to show while `bodyStatus` is 'loading'
//   below         a node after the body (the reader's footer actions + pager)
//
// A slot that no caller passes renders nothing, so the demo path through this
// component is byte-for-byte what it was.
interface ArticleViewProps {
  feedTitle: string
  title: string
  publishedAt?: string | null
  sourceUrl?: string | null
  /** The article as stored. Only the markup `cleanArticleHtml` keeps is shown. When absent, the fallback (summary + source) shows. */
  bodyHtml?: string | null
  summary?: string | null
  /** `summary` is only the start of it, so the fallback says so. */
  summaryCut?: boolean

  // --- slots, all optional; omitting every one gives the demo's shape ---
  above?: ReactNode
  titleWrapper?: (title: ReactNode) => ReactNode
  metaExtra?: ReactNode
  metaRow?: 'auto' | 'always'
  /**
   * Overrides the html-or-fallback choice. 'ok' renders the body, 'failed' the
   * fallback, 'loading' the `loadingBody` slot.
   */
  bodyStatus?: 'loading' | 'ok' | 'failed'
  loadingBody?: ReactNode
  /** What follows the body. It waits for the body, so it never moves down the page. */
  below?: ReactNode
}

export function ArticleView({
  feedTitle,
  title,
  publishedAt,
  sourceUrl,
  bodyHtml,
  summary,
  summaryCut,
  above,
  titleWrapper,
  metaExtra,
  metaRow = 'auto',
  bodyStatus,
  loadingBody,
  below,
}: ArticleViewProps) {
  // MEMOISED ON PURPOSE, and it is not a micro-optimisation. This reasoning
  // came from `reader.tsx` with the body element it guards.
  //
  // React 19 decides whether to re-apply a prop by comparing the prop VALUE by
  // identity, and its `dangerouslySetInnerHTML` handler then assigns
  // `domElement.innerHTML` unconditionally. A `{{ __html }}` literal written
  // inline is a new object on every render, so React re-set the article's
  // innerHTML on EVERY re-render of the component holding it — including every
  // keystroke in the save-with-why box, which lived in the same component.
  // Measured in WebKit at a 390px viewport: typing one character tore down and
  // rebuilt all three paragraphs of the fixture article, and on a real article
  // that is a full re-parse and repaint of tens of thousands of characters per
  // keystroke. That is the flashing Nick reported on iOS while typing a
  // why-line.
  //
  // Keeping the object identity stable while the html is unchanged makes React
  // skip the prop entirely. gate-pwa-touch asserts zero child mutations inside
  // `article-content` while typing.
  //
  // Absent `bodyStatus`, the presence of html decides — the demo's contract.
  const given = bodyStatus ?? (bodyHtml ? 'ok' : 'failed')
  const shown = useShownArticle(given === 'ok' ? (bodyHtml ?? '') : null)
  const status = shown?.status ?? given
  const shownHtml = shown?.status === 'ok' ? shown.html : ''
  const bodyHtmlProp = useMemo(() => ({ __html: shownHtml }), [shownHtml])
  const heading = <h1 className={ARTICLE_TITLE_CLASS}>{decodeEntities(title)}</h1>
  const showMeta = metaRow === 'always' || Boolean(sourceUrl || metaExtra)
  // `min-w-0` on the root below is #96's half of the containment, and it is
  // structural rather than cosmetic. That div is a DIRECT flex child of the sheet
  // panel's flex column (`ReaderArticleSheet.tsx`), and a flex item defaults to
  // `min-width: auto`, which refuses to shrink below its own min-content width. So
  // one oversized child used to widen this item past the column, and the panel then
  // held content wider than itself: the article and the sticky toolbar both panned
  // sideways, and the Back control and the "N of M" counter went off the left edge.
  // `min-w-0` lets the item shrink to the column and hands containment back to the
  // rules that cap each child. `wrap-anywhere` in ARTICLE_PROSE_CLASS covers the
  // text case on its own; this covers a replaced element that is capped by nothing.
  return (
    <div data-testid="article-view" className="mx-auto w-full min-w-0 max-w-[42rem] px-5 pb-12 pt-7">
      {above}
      {/* Where this came from and when, quietly, before the headline. */}
      <p className="mb-2.5 wrap-anywhere font-sans text-[0.82rem] text-muted-foreground">
        <span className="font-semibold text-primary">{feedTitle}</span>
        {publishedAt && (
          <>
            {' · '}
            <time dateTime={publishedAt}>
              {new Date(publishedAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}
            </time>
          </>
        )}
      </p>
      {titleWrapper ? titleWrapper(heading) : heading}
      {showMeta && (
        <div className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-1">
          {metaExtra}
          {sourceUrl && (
            <a
              data-testid="source-link"
              href={sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-sans text-[0.75rem] font-semibold text-ember-text hover:underline"
            >
              Read at source ↗
            </a>
          )}
        </div>
      )}
      {status === 'loading' && loadingBody}
      {status === 'ok' && (
        <div data-testid="article-content" className={ARTICLE_PROSE_CLASS} dangerouslySetInnerHTML={bodyHtmlProp} />
      )}
      {status === 'failed' && (
        <div data-testid="article-fallback">
          {summary && <p className="wrap-anywhere leading-relaxed text-foreground">{decodeEntities(summary)}</p>}
          {summaryCut && (
            <p className="my-3 font-sans text-[0.82rem] text-muted-foreground">
              This is only the start of the summary. The rest did not load.
            </p>
          )}
          {sourceUrl && (
            <a href={sourceUrl} target="_blank" rel="noreferrer" className="font-sans font-semibold text-ember-text">
              Read on the original site →
            </a>
          )}
        </div>
      )}
      {status !== 'loading' && below}
    </div>
  )
}
