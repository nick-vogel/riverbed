// The article sheet: the reader's right-hand reading pane.
//
// A Radix Dialog portal, and that is load-bearing for phase 3: on `/demo` it
// must be CONTAINED by the demo frame rather than painting over the marketing
// site's nav, which is what `layout.portalContainer` and `layout.containment`
// exist for. It stays MODAL on both routes — focus trapped, page behind inert —
// so what those capabilities move is where the box sits, never whether the rest
// of the page stays usable.
//
// EXTRACTED VERBATIM from `reader.tsx` at `6c1d112`, with ONE substitution that
// is not a move: the reading pane is now `ArticleView`, the module `/demo`
// already renders, instead of a second copy of the same markup. See the comment
// at that call site, and the slot list in `ArticleView.tsx`.

import * as DialogPrimitive from '@radix-ui/react-dialog'
import { ArrowLeft, Bookmark, Check, ChevronLeft, ChevronRight, Undo2 } from 'lucide-react'
import React from 'react'
import { ArticleView } from './ArticleView'
import { KeyboardHint } from './KeyboardHint'
import { SavePrompt } from './SavePrompt'
import { resolveContainment, type HistoryItem, type ItemLocalState, type MarkAction, type ReaderCapabilities, type UnreadItem } from './adapter'
import { AMEND_SAVE_NOTE, EDGE_SWIPE_ZONE_PX, itemBtnClass, NO_PENDING_SAVES, SWIPE_THRESHOLD_PX } from './shared'

type ReaderArticleSheetProps = {
  openItem: UnreadItem | null
  setOpenItem: (item: UnreadItem | null) => void
  openContent: { status: 'loading' | 'ok' | 'failed'; html?: string }
  /** Which list opened the sheet: the mark toggle inside routes on it. */
  sheetSource: 'unread' | 'history'
  visibleItems: UnreadItem[]
  /**
   * Recently read, for the pager when the sheet was opened from history.
   *
   * ⚠ Declared explicitly rather than left to a closure. Without a prop of this
   * name, `history` resolves to the DOM's `window.history` global instead of
   * failing to compile, and the mistake only surfaces later on `.findIndex`.
   * A missing prop that silently binds to a global is the one failure the
   * compiler-as-oracle technique does not catch on its own.
   */
  history: HistoryItem[]
  stateById: Record<string, ItemLocalState>
  readTimeMin: number | null
  /** The list's scroll container, for returning focus on close. */
  scrollRef: React.RefObject<HTMLDivElement | null>

  navigateSheet: (dir: 1 | -1, opts?: { closeAtEnd?: boolean }) => void
  openReturnRef: React.MutableRefObject<{ id: string; index: number } | null>
  touchStartRef: React.MutableRefObject<{ x: number; y: number } | null>

  mark: (itemId: string, action: MarkAction) => unknown
  markUnreadInHistorySheet: (itemId: string) => void | Promise<void>
  readToggle: (itemId: string, isRead: boolean, className: string) => React.ReactNode

  savingItemId: string | null
  setSavingItemId: (id: string | null) => void
  whyDraft: string
  setWhyDraft: (value: string) => void
  saveError: string | null
  setSaveError: (value: string | null) => void
  whyInputSheetRef: React.RefObject<HTMLInputElement | null>
  doSave: (itemId: string) => void | Promise<void>
  /**
   * The items whose save is still sitting in the OUTBOX (AC 26), so the save
   * prompt can say a commit will amend that save rather than add a second one.
   *
   * ⚠ THE SHEET IS WHERE THIS IS REACHABLE, and the list row is not. A save is
   * terminal (AC 21): `reader.tsx` removes a row saved from the LIST right away,
   * in River as much as in Triage, since River's exemption covers `'auto'`
   * marks and a save is a manual one. So a listed row can never be in this set.
   * A save made from THIS sheet defers its removal to the next article change or
   * close, so the article stays open and a second save on it is genuinely
   * reachable. The row keeps the prop for the negative case (a never-saved row
   * shows no note); the sheet is what proves the positive one.
   *
   * ⚠ A SET, indexed HERE, not a pre-derived boolean handed down. That matches
   * what this component already does with `stateById` and with `failedSaves`
   * below, and it keeps ONE prop of ONE name across the list path and this one.
   * The `history` prop's docblock above says why that consistency is worth
   * insisting on: a prop this file expects but no caller passes can bind to a
   * DOM global instead of failing to compile, and a second per-item prop spelled
   * differently in each component is exactly how that goes unnoticed.
   *
   * OPTIONAL with an empty-set default, as `ReaderItemList`'s is, because
   * `demo.tsx` renders this component too and is out of scope on this branch.
   * The typecheck oracle for the thread is unaffected: it lives at the
   * `ReaderRow` call site inside `ReaderItemList`, where the prop is required.
   */
  pendingSaveItemIds?: Set<string>
  /** The why-lines of saves that failed, keyed by item id, for the in-sheet retry. */
  failedSaves: Record<string, string>
  saveBusy: (itemId: string) => boolean
  runSave: (itemId: string, why: string) => void | Promise<void>

  sheetHintDismissed: boolean
  dismissSheetHint: () => void

  /**
   * Read for `layout.portalContainer` and `layout.containment` only.
   *
   * REQUIRED, not optional, and that is the same reasoning `ReaderSidebar`'s
   * inert props carry: an optional capability object lets a new host omit it,
   * compile clean, and portal this sheet to `document.body` over whatever
   * chrome surrounds it. `/reader` passes its own empty object and takes the
   * defaults, which is the pre-existing behaviour exactly.
   */
  capabilities: ReaderCapabilities
}

export function ReaderArticleSheet({
  openItem,
  setOpenItem,
  openContent,
  sheetSource,
  visibleItems,
  history,
  stateById,
  readTimeMin,
  scrollRef,
  navigateSheet,
  openReturnRef,
  touchStartRef,
  mark,
  markUnreadInHistorySheet,
  readToggle,
  savingItemId,
  setSavingItemId,
  whyDraft,
  setWhyDraft,
  saveError,
  setSaveError,
  whyInputSheetRef,
  doSave,
  pendingSaveItemIds = NO_PENDING_SAVES,
  failedSaves,
  saveBusy,
  runSave,
  sheetHintDismissed,
  dismissSheetHint,
  capabilities,
}: ReaderArticleSheetProps) {
  // ⚠ THE PLAN NAMED TWO shadcn PRIMITIVES FOR THIS WORK AND THIS FILE IS
  // NEITHER, which is the drift step 2's execution log records. The mobile
  // sidebar drawer does go through `ui/sheet.tsx`; this sheet does not. It
  // renders its own `DialogPrimitive.Portal`, so the capability has to be
  // honoured here as well or the gate's article-sheet assertion is asserting
  // against a surface nothing wired.
  const { container, framed } = resolveContainment(capabilities)
  // Both spellings are whole class literals in this source, which is all
  // Tailwind v4's scanner needs; what it cannot see is a name built from pieces.
  // `reader/adapter.ts`'s `FRAME_HEIGHT_CLASSES` carries the long form of that
  // warning. Every other class in the two strings below stays literal too.
  const positionClass = framed ? 'absolute' : 'fixed'
  // The defined null behaviour from `portalContainer`'s docblock: a requested
  // container that has not resolved means the sheet does not render, never that
  // Radix may fall back to `document.body` and paint over the marketing nav.
  //
  // ⚠ THE EARLY RETURN IS LEGAL ONLY BECAUSE NO HOOK RUNS ABOVE IT. This
  // component is pure props today, so both paths call zero hooks. Anything
  // stateful added later has to go ABOVE this line, or the null path changes
  // the hook count and React tears the tree down on the render that resolves.
  if (container === null) return null
  return (
<DialogPrimitive.Root open={!!openItem} onOpenChange={(o) => { if (!o) setOpenItem(null) }}>
  <DialogPrimitive.Portal container={container}>
    <DialogPrimitive.Overlay className={`${positionClass} inset-0 z-50 bg-black/50 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0`} />
    <DialogPrimitive.Content
      data-testid="article-sheet"
      data-item-id={openItem?.id}
      // Which list opened this sheet. The mark-read/unread toggle inside
      // routes by `sheetSource` (history un-reads AND advances, unread
      // just toggles) but carries the SAME `data-testid` either way, so
      // this attribute is the only thing in the DOM that tells the two
      // paths apart.
      // ⚠ NO gate reads it today. Its one reader retired with the sidebar
      // dot subsystem, so this is a write with no consumer. RETAINED
      // anyway, the same posture `data-outcome` takes in ReaderActionBar:
      // a gate covering the history path needs exactly this, and a
      // selector matching both paths would pass identically on the
      // ordinary one, which is the assertion-proves-nothing shape this
      // repo keeps finding. An absent consumer is not permission to
      // remove it.
      // The `sheetSource` STATE is separate and load-bearing: reader.tsx
      // and demo.tsx both route on it. Only this DOM attribute lost its
      // consumer.
      data-sheet-source={sheetSource}
      aria-modal="true"
      aria-describedby={undefined}
      // v3 Phase 3 (AC 16): swipe-to-page on touch. Decide on touchend from
      // the total dx/dy (no live-follow, so passive onTouchMove never needs a
      // preventDefault): a horizontal-dominant swipe past the threshold pages,
      // a vertical/short gesture falls through to normal scroll. reader-v4
      // item 4: both sources page now, so navigateSheet routes by source
      // (a no-op at the ends / on a single-item list).
      onTouchStart={(e) => {
        touchStartRef.current = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null
      }}
      onTouchEnd={(e) => {
        const start = touchStartRef.current
        touchStartRef.current = null
        if (!start) return
        const t = e.changedTouches[0]
        const dx = t.clientX - start.x
        const dy = t.clientY - start.y
        if (Math.abs(dx) <= Math.abs(dy) || Math.abs(dx) < SWIPE_THRESHOLD_PX) return
        // A horizontal gesture that began inside something which scrolls
        // sideways belongs to that thing, not to the sheet. Article bodies
        // carry `overflow-x-auto` code blocks and tables
        // (ARTICLE_PROSE_CLASS) and the body sits at `px-5`, so on a 390px
        // phone those start 20px in while the edge zone is 32px: dragging a
        // wide code block back into view would otherwise close the sheet and
        // lose the reading position. The pager had the milder form of this
        // (it paged to another article instead).
        let scroller: HTMLElement | null = t.target instanceof HTMLElement ? t.target : null
        while (scroller && scroller !== e.currentTarget) {
          if (scroller.scrollWidth > scroller.clientWidth + 1) return
          scroller = scroller.parentElement
        }
        // Swipe back out of the sheet: a rightward gesture that STARTED at
        // the sheet's left edge closes it, matching the iOS back gesture and
        // the direction the sheet slides in from. An installed PWA has no
        // browser back, so without this the only way out on a phone is the
        // close button. Everything further in still pages, which is why the
        // dismissal is bound to the edge rather than to "swipe right".
        //
        // Measured against the SHEET's own rect, not the viewport: the sheet
        // is right-anchored and capped at 40rem, so on a tablet its left edge
        // sits hundreds of px in and a viewport-relative test made the back
        // gesture unreachable at exactly the widths where it still has an
        // edge to grab.
        const sheetLeft = e.currentTarget.getBoundingClientRect().left
        if (start.x - sheetLeft <= EDGE_SWIPE_ZONE_PX && dx > 0) {
          // Innermost-first, the same contract Escape follows (AC 23): with
          // the save-with-why prompt open, the gesture closes the prompt and
          // leaves the sheet up. Otherwise one swipe would dismiss the sheet
          // out from under a half-typed why-line.
          if (openItem && savingItemId === openItem.id) {
            setSavingItemId(null)
            setSaveError(null)
            return
          }
          setOpenItem(null)
          return
        }
        // The only caller passing closeAtEnd: a forward swipe past the last
        // article leaves the sheet. Arrows and pills stay inert at the ends.
        navigateSheet(dx < 0 ? 1 : -1, { closeAtEnd: true })
      }}
      onEscapeKeyDown={(e) => {
        // Innermost-first (AC 23): if the sheet's save-with-why prompt is
        // open, Esc closes the prompt and leaves the sheet open; a second
        // Esc (prompt now closed) lets Radix close the sheet.
        if (openItem && savingItemId === openItem.id) {
          e.preventDefault()
          setSavingItemId(null)
          setSaveError(null)
        }
      }}
      onCloseAutoFocus={(e) => {
        e.preventDefault()
        const list = scrollRef.current
        // preventScroll so returning focus to a row never nudges the
        // list's scroll position (AC 26: scroll is preserved on close).
        const focusRow = (id?: string) => {
          if (!id) return false
          const btn = list?.querySelector<HTMLElement>(`[data-item-id="${id}"] [data-testid="open-item"]`)
          if (btn) {
            btn.focus({ preventScroll: true })
            return true
          }
          return false
        }
        const ret = openReturnRef.current
        if (ret) {
          if (visibleItems.some((i) => i.id === ret.id) && focusRow(ret.id)) return
          if (focusRow(visibleItems[ret.index]?.id ?? visibleItems[ret.index - 1]?.id)) return
        }
        if (list) {
          list.setAttribute('tabindex', '-1')
          list.focus({ preventScroll: true })
        }
      }}
      // `overflow-y-auto overflow-x-hidden`, never a wholesale
      // `overflow-hidden`: this element IS the sheet's vertical scroller, so
      // clipping the y axis makes any article longer than the viewport
      // unreadable. The x axis is the backstop for anything the prose rules in
      // ARTICLE_PROSE_CLASS have not grown a cap for yet (a widget, an
      // absolutely positioned element), so the sheet itself can never be
      // dragged sideways off its own column.
      //
      // ⚠ `hidden`, NOT `overflow-x-clip`, here or anywhere below this panel.
      // Two reasons, and NEITHER is that `clip` would hide an escape from a
      // measurement. An earlier version of this comment claimed that, and it is
      // false: a `clip` box still reports its full content extent. Measured in
      // Chromium 149, a 1200px child inside a 300px `clip` box reports
      // `scrollWidth` 1200 against `clientWidth` 300, so the keyword changes
      // nothing about what any overflow reading sees.
      //
      // 1. ON THIS ELEMENT the two spellings are the same declaration. When one
      //    axis is `clip` and the other is neither `visible` nor `clip`, the
      //    `clip` computes to `hidden`, and `overflow-y: auto` is neither.
      //    Measured: `overflow-x: clip; overflow-y: auto` reads back from
      //    `getComputedStyle` as `hidden / auto`, byte-identical to what this
      //    class already produces. Writing `clip` here would be a declaration
      //    that does not say what it does, which is reason enough on its own.
      //
      // 2. BELOW THIS PANEL, where the other axis is still the initial
      //    `visible`, the keyword does take effect and it is strictly worse.
      //    A `hidden` box keeps its scrolling box, so the overflow stays
      //    reachable programmatically; a `clip` box has no scrolling box, so
      //    the content is unreachable by any means. Measured on the same pair:
      //    setting `scrollLeft = 500` moves a `hidden` box to 500 and leaves a
      //    `clip` box at 0. That is why the `pre` and `table` rules in
      //    ARTICLE_PROSE_CLASS scroll rather than clip.
      className={`${positionClass} right-0 top-0 z-50 flex h-full w-full max-w-[40rem] flex-col overflow-y-auto overflow-x-hidden border-l border-border bg-background font-serif shadow-xl focus:outline-none data-[state=open]:animate-in data-[state=open]:slide-in-from-right-4 data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right-4`}
    >
      {openItem && (() => {
        // Position of the open article within its source list, for the
        // "N of total" counter and the prev/next end-states. -1 if the
        // open item has dropped out of the list (e.g. auto-marked).
        // reader-v4 item 4: a Recently Read sheet pages the history list.
        const sheetList = sheetSource === 'history' ? history : visibleItems
        const sheetIdx = sheetList.findIndex((i) => i.id === openItem.id)
        const sheetTotal = sheetList.length
        const atStart = sheetIdx <= 0
        const atEnd = sheetIdx < 0 || sheetIdx >= sheetTotal - 1
        const isRead = Boolean(stateById[openItem.id]?.readAt)
        return (
        <>
          {/* Sticky, blurred header. Row 1: Back on the left; on the
              right a quick-action pair (mark read / save) so a long
              article can be acted on without scrolling to the foot, then
              the "N of total" counter + prev/next pills (these drive
              navigateSheet, the same path ArrowLeft/Right use). Row 2
              (only while saving): the why-input, pinned here so it is
              reachable from anywhere in a long article. */}
          <div className="sticky top-0 z-10 min-w-0 border-b border-border/60 bg-background/80 font-sans backdrop-blur">
            <div className="flex items-center justify-between gap-2 px-4 py-2.5">
              <button
                type="button"
                data-testid="close-article"
                onClick={() => setOpenItem(null)}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-transparent py-1 pl-2 pr-3 text-[0.75rem] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </button>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="mark-read-top"
                  aria-label={isRead ? 'Mark unread' : 'Mark read'}
                  title={isRead ? 'Mark unread' : 'Mark read'}
                  // reader-v4 item 4: in a Recently Read sheet the toggle
                  // un-reads AND advances (dropping the row from history).
                  onClick={() =>
                    sheetSource === 'history'
                      ? void markUnreadInHistorySheet(openItem.id)
                      : void mark(openItem.id, isRead ? 'unread' : 'read')
                  }
                  className={
                    isRead
                      ? 'inline-flex h-7 w-7 items-center justify-center rounded-full border border-transparent bg-ember-strong text-ember-foreground transition-colors'
                      : 'inline-flex h-7 w-7 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground'
                  }
                >
                  {isRead ? <Undo2 className="h-4 w-4" /> : <Check className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  data-testid="save-top"
                  aria-label="Save"
                  title="Save"
                  onClick={() => {
                    setSavingItemId(openItem.id)
                    setWhyDraft('')
                    setSaveError(null)
                  }}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <Bookmark className="h-4 w-4" />
                </button>
                {/* Prev/next pager. reader-v4 item 4: both the unread and
                    Recently Read sheets page (Recently Read walks the
                    history list); disabled at the ends. */}
                {sheetTotal > 1 && (
                  <>
                    <span className="mx-0.5 h-5 w-px bg-border" aria-hidden />
                    {sheetIdx >= 0 && (
                      <span className="text-[0.72rem] tabular-nums text-muted-foreground">
                        {sheetIdx + 1} of {sheetTotal}
                      </span>
                    )}
                    <button
                      type="button"
                      data-testid="prev-article"
                      aria-label="Previous article"
                      disabled={atStart}
                      onClick={() => navigateSheet(-1)}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      data-testid="next-article"
                      aria-label="Next article"
                      disabled={atEnd}
                      onClick={() => navigateSheet(1)}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </>
                )}
              </div>
            </div>
            {savingItemId === openItem.id && (
              // reader-v4: Enter submits. Escape is left to the sheet's
              // onEscapeKeyDown (innermost-first: closes the prompt first),
              // so no onEscape is passed here.
              <SavePrompt
                value={whyDraft}
                onChange={setWhyDraft}
                onConfirm={() => void doSave(openItem.id)}
                onCancel={() => { setSavingItemId(null); setSaveError(null) }}
                inputRef={whyInputSheetRef}
                // AC 26. Derived here from the whole set, the same way this
                // component reads `stateById[openItem.id]` and
                // `failedSaves[openItem.id]`, rather than taking a boolean the
                // caller computed. This is the REACHABLE amend case: a save made
                // from the sheet defers the article's removal, so the item is
                // still open and still in the outbox when the prompt reopens.
                note={pendingSaveItemIds.has(openItem.id) ? AMEND_SAVE_NOTE : undefined}
                // `flex-wrap`, so the note lands on its own line under the input
                // instead of squeezing the field. Nothing moves without a note:
                // a single line that already fits never wraps.
                className="flex flex-wrap items-center gap-1.5 border-t border-border/60 px-4 py-2"
              />
            )}
            {failedSaves[openItem.id] !== undefined && (
              // The keyboard-reachable twin of the failure toast. Inside
              // the sheet, so Radix's focus trap includes it; the toast
              // outside is aria-hidden while this is open.
              <div
                data-testid="sheet-save-failed"
                role="alert"
                className="flex items-center justify-between gap-2 border-t border-border/60 px-4 py-2 font-sans text-[0.75rem] text-ember-text"
              >
                <span>That save did not go through.</span>
                <button
                  type="button"
                  data-testid="sheet-save-retry"
                  onClick={() => {
                    const why = failedSaves[openItem.id]
                    if (why === undefined) return
                    if (saveBusy(openItem.id)) return
                    void runSave(openItem.id, why)
                  }}
                  className="inline-flex items-center rounded-full border border-border bg-transparent px-3 py-1 font-medium text-foreground transition-colors hover:bg-muted"
                >
                  Retry
                </button>
              </div>
            )}
            {savingItemId === openItem.id && saveError && (
              <p data-testid="save-error" className="border-t border-border/60 px-4 py-1.5 text-[0.75rem] text-ember-text">
                {saveError}
              </p>
            )}
          </div>
          {/* ⚠ THE READING PANE IS `ArticleView`, NOT A SECOND COPY OF IT.

              Until demo-parity phase 1 step 5 this box was written out here
              AND in `ArticleView.tsx`, which `/demo` renders — two copies of
              one reading pane, exactly the drift that module was created to
              prevent. They had already diverged: the read-time line and the
              loading skeleton existed only here.

              The reader's extras are SLOTS on that component now, so the DOM
              below is what this sheet has always rendered, and `/demo` gets
              the same pane rather than a look-alike. This is also what makes
              AC 27 true rather than merely green: the superseded branch
              imported `ArticleView` and never rendered it, which satisfies a
              reachability gate while proving nothing. */}
          <ArticleView
            feedTitle={openItem.feedTitle}
            title={openItem.title}
            publishedAt={openItem.publishedAt}
            sourceUrl={openItem.url}
            summary={openItem.summary}
            bodyHtml={openContent.html ?? null}
            bodyStatus={openContent.status}
            // The reader has always rendered the meta row unconditionally, and
            // an empty `mb-6` div is 24px of margin. Defaulting to the demo's
            // `auto` would be a silent layout change on an item with no date,
            // no read time and no URL.
            metaRow="always"
            above={
              <>
                {/* reader-v4 item 1: discoverable keyboard hint, now at the TOP
                    of the article (was buried in the footer) and dismissible —
                    an X persists the dismissal per-device so it never nags again.
                    Renders eagerly (above the body skeleton) so it is seen on
                    open. Surfaces EXISTING shortcuts only. The arrow (prev/next)
                    hint shows only when there is more than one article to page. */}
                {!sheetHintDismissed && (
                  <KeyboardHint showArrows={sheetTotal > 1} onDismiss={dismissSheetHint} />
                )}
              </>
            }
            // Radix renders no element of its own with `asChild`; it supplies
            // the id that the sheet's `aria-labelledby` points at, so the h1
            // has to be wrapped rather than duplicated.
            titleWrapper={(heading) => <DialogPrimitive.Title asChild>{heading}</DialogPrimitive.Title>}
            metaExtra={
              <>
                  {/* v3 Phase 3 (AC 17): read-time, only once the body is extracted. */}
                  {readTimeMin !== null && (
                    <p data-testid="read-time" className="font-serif text-[0.85rem] italic text-muted-foreground">
                      ~{readTimeMin} min read
                    </p>
                  )}
              </>
            }
            loadingBody={
              <>
                {/* v3 Phase 3 (AC 19): body-only shimmer skeleton (the kicker/title/
                    date/source above render eagerly from openItem, so they are never
                    loading). Sits in the SAME article-view box; its nominal height
                    approximates a typical article so the loading->loaded swap of the
                    body — and the footer/hint below it — shifts little (CLS well under
                    0.1 in the gate). A very long article still grows past the skeleton,
                    but only on the first (uncached) open. */}
                  <div role="status" aria-label="Loading article" data-testid="article-skeleton">
                    {/* allowlist: shimmer skeleton bar dimensions — varied placeholder widths/heights,
                        several mapped from arrays, are presentational runtime values, not static classes */}
                    <div className="my-4 border-l-2 border-border pl-4">
                      <div className="rb-skel mb-2" style={{ width: '88%', height: 15 }} />
                      <div className="rb-skel" style={{ width: '52%', height: 15 }} />
                    </div>
                    {['92%', '100%', '84%', '96%', '70%'].map((w, i) => (
                      <div key={i} className="rb-skel mb-3" style={{ width: w, height: 14 }} />
                    ))}
                    <div className="rb-skel" style={{ width: 180, height: 22, margin: '26px 0 16px' }} />
                    {['98%', '90%', '100%', '62%'].map((w, i) => (
                      <div key={`b${i}`} className="rb-skel mb-3" style={{ width: w, height: 14 }} />
                    ))}
                  </div>
              </>
            }
            below={
              <>
                {/* v3 Phase 3 (AC 19): the footer actions, hint, and bottom pager
                    are hidden while the body is loading — so when a LONG article
                    replaces the skeleton, these elements are NEW (they appear at their
                    final position) rather than existing elements shoved down the page,
                    which keeps CLS ~0 even for articles far taller than the skeleton.
                    Matches the design, whose footer lives only in the loaded branch. */}
                {openContent.status !== 'loading' && (
                  <>
                {/* Sheet actions: the same controls + testids as the list row,
                    reused through the shared handlers, scoped inside article-sheet. */}
                <div className="mt-8 flex flex-wrap items-center gap-1.5 border-t border-border pt-4 font-sans">
                  {sheetSource === 'history' ? (
                    // reader-v4 item 4: the Recently Read sheet's toggle un-reads
                    // and advances (matching the top toggle), rather than the
                    // plain read/unread flip the shared readToggle performs.
                    <button
                      type="button"
                      data-testid="mark-unread"
                      aria-pressed
                      onClick={() => void markUnreadInHistorySheet(openItem.id)}
                      className={itemBtnClass(true)}
                    >
                      Mark unread
                    </button>
                  ) : (
                    readToggle(
                      openItem.id,
                      Boolean(stateById[openItem.id]?.readAt),
                      itemBtnClass(Boolean(stateById[openItem.id]?.readAt)),
                    )
                  )}
                  <button
                    type="button"
                    data-testid="save"
                    onClick={() => {
                      setSavingItemId(openItem.id)
                      setWhyDraft('')
                      setSaveError(null)
                    }}
                    className={itemBtnClass(false)}
                  >
                    Save
                  </button>
                </div>
                {/* Bottom prev/next: a labeled pair at the foot of the article
                    so you can read straight into the next piece without
                    scrolling back to the top bar (matters most on mobile).
                    Same navigateSheet path as the top pills and the arrows.
                    reader-v4 item 4: shown for both sources when there is more
                    than one article to page. */}
                {sheetTotal > 1 && (
                  <div className="mt-10 flex items-center justify-between gap-2 border-t border-border pt-5 font-sans">
                    <button
                      type="button"
                      data-testid="prev-article-bottom"
                      disabled={atStart}
                      onClick={() => navigateSheet(-1)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border bg-transparent px-4 py-2 text-[0.8rem] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ChevronLeft className="h-4 w-4" />
                      Previous
                    </button>
                    {sheetIdx >= 0 && (
                      <span className="text-[0.72rem] tabular-nums text-muted-foreground">
                        {sheetIdx + 1} of {sheetTotal}
                      </span>
                    )}
                    <button
                      type="button"
                      data-testid="next-article-bottom"
                      disabled={atEnd}
                      onClick={() => navigateSheet(1)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border bg-transparent px-4 py-2 text-[0.8rem] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Next
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                )}
                  </>
                )}
              </>
            }
          />
        </>
        )
      })()}
    </DialogPrimitive.Content>
  </DialogPrimitive.Portal>
</DialogPrimitive.Root>
  )
}
