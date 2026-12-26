// ONE ROW of the reader's LIST layout, including the swipe surface, the hover
// action cluster and the inline save prompt. The GRID layout's card is
// `GridCard.tsx`; this module is never rendered there.
//
// EXTRACTED VERBATIM from `reader.tsx` at `55020cc`. Every element, class
// string, testid, comment and handler body is the one the route rendered, so
// this phase's "no visible change at /reader" claim rests on a move rather than
// on a rewrite. The only edits the extraction forces:
//
//  1. The four per-row derivations the list already had (`item`, its local
//     state, `isRead`, `isSel`) arrive as props instead, because the list
//     container owns `visibleItems`, `stateById` and `selectedId`.
//  2. `markReadWithUndo`, `mark`, `openArticle`, `doSave` and the exit
//     machinery arrive as props. They are the route's, and several of them
//     reach the network — which AC 4(a) forbids anywhere in this module's
//     transitive graph.
//
// WHY THE GESTURE STATE IS PASSED AS REFS RATHER THAN OWNED HERE. A row is
// unmounted by the virtualizer the moment it scrolls out of the window, and the
// swipe's exit window outlives the animation. State held in this component would
// go with the unmount, mid-slide. The refs belong to the list's owner for the
// same reason `settleRowSwipe` does: they are shared across rows, and the
// second finger arriving on a DIFFERENT row is the case that made that
// load-bearing.

import { Bookmark, CheckCheck, Undo2 } from 'lucide-react'
import React from 'react'
import { cleanExcerpt, decodeEntities } from '../../../lib/textDecode'
import { ArticleCardBody } from './ArticleCardBody'
import { SavePrompt } from './SavePrompt'
import type { MarkAction, UnreadItem } from './adapter'
import type { ExitRecord } from './swipeExit'
import {
  AMEND_SAVE_NOTE,
  type Density,
  type Layout,
  rowSwipeAction,
  SWIPE_CLICK_SUPPRESS_MS,
  SWIPE_LOCK_PX,
  SWIPE_MAX_TRAVEL_PX,
  SWIPE_SETTLE_MS,
  SWIPE_THRESHOLD_PX,
} from './shared'

// The per-row labeled read/unread toggle (AC 2): a compact quiet text button
// sitting in the same hover-revealed action cluster as save/undo.
const rowToggleClass =
  'inline-flex h-7 items-center rounded-md px-2 text-[0.72rem] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground'

/** The gesture in flight, shared across every row for the reasons above. */
export type RowTouch = {
  x: number
  y: number
  id: string
  locked: boolean
  surface: HTMLElement | null
  reveal: HTMLElement | null
}

type ReaderRowProps = {
  item: UnreadItem
  /** The virtualizer's `measureElement`, which returns a cleanup in React 19. */
  rowRef: React.RefCallback<HTMLDivElement>
  /** `row.start` — the virtualizer's offset for this row. */
  rowStart: number
  /** The row height for the current layout/density pair. */
  rowEstimate: number
  layout: Layout
  density: Density
  isRead: boolean
  /** `selectedId === item.id`. */
  isSel: boolean
  /** Whether the article sheet is open, which is what makes a selection STRONG. */
  articleOpen: boolean
  justMarked: Set<string>
  /**
   * Items whose save is still sitting in the OUTBOX (AC 26), so the prompt can
   * say a commit will amend that save rather than add a second one.
   *
   * ⚠ ON A ROW THIS SET IS ALWAYS EMPTY OF LISTED ITEMS, and that is not a
   * defect to fix here. A save is terminal (AC 21): `reader.tsx` removes a row
   * saved from the list right away, in River too, because River's exemption
   * covers `'auto'`-source marks and a save is a manual one. So the row renders
   * the NEGATIVE case — a never-saved row shows no note — and the ARTICLE SHEET
   * renders the positive one, since a sheet save defers the removal and leaves
   * the article open. The prop stays here so that negative is a property of the
   * same one mechanism rather than of an absent one.
   *
   * ⚠ REQUIRED, not optional, and deliberately so. `ReaderItemList` is this
   * component's only caller, and an optional prop it forgot to forward would
   * compile silently — the note would simply never appear, on a surface no unit
   * test renders. Required, the omission is a type error at that one call site,
   * which is what makes `pnpm typecheck` a real check on the thread rather than
   * a vacuous one.
   *
   * ⚠ MEMBERSHIP IS A LOWER BOUND ON "EVER SAVED", never the whole truth: the
   * outbox holds UNSYNCED saves only, so a save a bridge client already drained
   * is absent here and the row looks never-saved. That is why only the NOTE is
   * keyed on this set and the gesture never is. Unknown saved state fails OPEN
   * (the swipe still opens the prompt, the commit still goes through), which is
   * safe because `app-save.ts` amends on a unique `(user, item)` index; failing
   * closed would strand a capture, the worse defect for a capture tool.
   */
  pendingSaveItemIds: Set<string>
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
  /** The shared labeled read/unread toggle, rendered by the owner so both layouts agree. */
  readToggle: (itemId: string, isRead: boolean, className: string) => React.ReactNode
  openArticle: (item: UnreadItem) => void | Promise<void>
  mark: (itemId: string, action: MarkAction) => unknown
  markReadWithUndo: (item: UnreadItem) => void | Promise<void>

  // --- the shared swipe machinery ---
  rowTouchRef: React.MutableRefObject<RowTouch | null>
  swipeHandledRef: React.MutableRefObject<{ id: string; at: number } | null>
  exitingRef: React.MutableRefObject<Map<string, ExitRecord>>
  settleRowSwipe: () => void
  isMidExit: (itemId: string) => boolean
  finishExit: (itemId: string) => void
}

export function ReaderRow({
  item,
  rowRef,
  rowStart,
  rowEstimate,
  layout,
  density,
  isRead,
  isSel,
  articleOpen,
  justMarked,
  pendingSaveItemIds,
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
}: ReaderRowProps) {
  // The strong dark-blue fill means "open in the sheet" — it shows
  // only WHILE the sheet is open on this row, then drops to a soft
  // highlight (tint + left bar) once the sheet closes, so a closed
  // reader never leaves a heavy dark-blue row behind (Nick,
  // 2026-07-21). Selection (selectedId) still persists for keyboard
  // continuity; only its weight changes.
  const strongSel = isSel && articleOpen
  const softSel = isSel && !articleOpen
  const meta = strongSel ? 'text-primary-foreground/70' : 'text-muted-foreground'
  const source = strongSel ? 'text-primary-foreground' : 'text-primary'
  // The text gives up its trailing edge exactly when the buttons are there to
  // take it: on hover, on keyboard focus inside the cluster, and on River's
  // auto-read row, whose Undo is pinned. At rest the row uses its full width.
  // The widths are the cluster's own (Mark unread + Save, plus Undo).
  const reserveActions = justMarked.has(item.id)
    ? 'pr-44'
    : 'group-hover:pr-36 group-has-[[data-row-actions]:focus-within]:pr-36'
  // Per-row actions, kept in the DOM + clickable but revealed on
  // hover (Feedly/Gmail pattern) so the default row stays clean. The
  // read/unread state is ONE labeled toggle (AC 2), not an icon pair.
  // On a SELECTED row (dark-blue fill, e.g. the row left highlighted
  // after closing the sheet) the default muted/ember colors go
  // invisible, so the labels + icons switch to the light on-primary
  // foreground.
  const rowToggleCls = strongSel
    ? 'inline-flex h-7 items-center rounded-md px-2 text-[0.72rem] font-medium text-primary-foreground transition-colors hover:bg-primary-foreground/20'
    : rowToggleClass
  const rowIconCls = strongSel
    ? 'inline-flex h-7 w-7 items-center justify-center rounded-md text-primary-foreground transition-colors hover:bg-primary-foreground/20'
    : 'inline-flex h-7 w-7 items-center justify-center rounded-md text-ember-text transition-colors hover:bg-muted'
  const actionButtons = (
    <>
      {readToggle(item.id, isRead, rowToggleCls)}
      <button
        type="button"
        data-testid="save"
        aria-label="Save with a reason"
        onClick={() => startSave(item.id)}
        className={rowIconCls}
      >
        <Bookmark className="h-4 w-4" />
      </button>
      {justMarked.has(item.id) && (
        <button type="button" data-testid="undo" aria-label="Undo" onClick={() => void mark(item.id, 'undo')} className={rowIconCls}>
          <Undo2 className="h-4 w-4" />
        </button>
      )}
    </>
  )
  // Save-with-why (Riverbed's signature): an inline bar anchored to the
  // row's bottom edge (so it stays inside the fixed-height row), the
  // why-line in the reading serif. Always bg-background: the input is
  // bg-transparent with dark text, so painting the bar --primary (as it
  // did on a strongly-selected row) rendered the field unreadable (dark
  // text on blue). The prompt is its own input surface.
  //
  // AC 26: the amend note. Derived HERE from the whole set, the same way the
  // in-row Undo derives from `justMarked.has(item.id)` two blocks up, so the row
  // asks one membership question about itself rather than the list computing a
  // boolean per row. Whether the set can be trusted as "ever saved" is settled
  // on the prop's own docblock: it cannot, and nothing but this line depends on
  // it — the gesture and the commit are unconditional.
  const hasPendingSave = pendingSaveItemIds.has(item.id)
  const savePrompt = savingItemId === item.id && (
    // reader-v4: Enter submits, Escape cancels.
    <SavePrompt
      value={whyDraft}
      onChange={setWhyDraft}
      onConfirm={() => void doSave(item.id)}
      onCancel={() => { setSavingItemId(null); setSaveError(null) }}
      onEscape={() => { setSavingItemId(null); setSaveError(null) }}
      inputRef={whyInputListRef}
      stopPropagation
      note={hasPendingSave ? AMEND_SAVE_NOTE : undefined}
      // `flex-wrap` is what puts the note on its own line under the input
      // instead of squeezing the field. It changes nothing when there is no
      // note: a single line that already fits never wraps.
      className="absolute inset-x-0 bottom-0 z-10 flex flex-wrap items-center gap-1.5 border-t border-border bg-background px-4 py-2 font-sans"
    />
  )
  return (
    <div
      ref={rowRef}
      id={`reader-opt-${item.id}`}
      role="row"
      aria-selected={isSel}
      data-testid="unread-item"
      data-item-id={item.id}
      // Whole-card click (AC 3): the entire row/card opens the
      // article, not just the headline. Keyboard activation is the
      // grid's aria-activedescendant + document keydown (Enter/o),
      // so no per-row tabIndex/onKeyDown here (that would add N Tab
      // stops and duplicate the handler). Nested controls stop
      // propagation so they never also open the article.
      onClick={() => {
        // A swipe that marked THIS row also produces a click on
        // touch platforms; opening the article on the way past
        // would undo the gesture the user just made. Another
        // row's click is unrelated and must go through.
        const handled = swipeHandledRef.current
        if (handled && handled.id === item.id && Date.now() - handled.at < SWIPE_CLICK_SUPPRESS_MS) return
        // The exit window is the slide OR the round trip,
        // whichever is longer, so it outlives the 500ms click
        // suppression above. The surface has slid away but the
        // row still holds its slot, and opening the article the
        // user just swiped away is the same undoing-the-gesture
        // this handler exists to prevent — only later.
        if (isMidExit(item.id)) return
        void openArticle(item)
      }}
      // Swipe to act, list surface. The DIRECTION alone picks the action
      // via `rowSwipeAction`, and it means the same thing on every row:
      // rightward always saves, leftward always toggles read/unread. Only
      // the leftward toggle consults `isRead`, and that is to know which
      // end of the one axis the row currently sits at, not to change what
      // the direction means.
      //
      // The row now FOLLOWS the finger, which the article sheet's pager
      // still deliberately does not. That is safe here only because the
      // moving surface carries `touch-pan-y`: the browser keeps the
      // vertical axis and hands us the horizontal one, so following it
      // never hijacks a scroll and no `preventDefault` is needed. The
      // gesture is still DECIDED once, on touchend, from the total dx/dy
      // — the motion is feedback, not a second decision path.
      onTouchStart={(e) => {
        // Settle, never just drop. Abandoning the ref here is what
        // stranded a half-swiped row when a second finger arrived
        // mid-gesture: its touchend saw a null (or reassigned) ref and
        // returned before restoring the transform.
        settleRowSwipe()
        // A row inside its exit window is INERT. Its surface has
        // slid away but the row still holds its slot, so the gap
        // is a live touch target — and arming the gesture ref on
        // it would hand `settleRowSwipe` the exiting row's own
        // surface. A tap is under threshold, so `onTouchEnd`
        // would settle it, sliding the row back INTO view through
        // its resting position: the exact motion AC 5 forbids,
        // reachable with one tap. Returning before the ref is
        // armed also leaves `transition: none` unwritten, which
        // would otherwise snap the slide to its end value.
        if (isMidExit(item.id)) return
        if (e.touches.length !== 1 || savingItemId === item.id) return
        const surface = e.currentTarget.querySelector<HTMLElement>('[data-swipe-surface]')
        const reveal = e.currentTarget.querySelector<HTMLElement>('[data-swipe-reveal]')
        // No transition while the finger is down, or every frame would
        // chase the last one and the row would lag behind the touch.
        // The reveal needs the same treatment and did not get it at
        // first: settle() leaves a 180ms opacity transition behind, so
        // from the SECOND swipe on the same row onward the label faded
        // in behind the finger instead of tracking it (measured: 1.000
        // then 0.487 at identical travel).
        if (surface) surface.style.transition = 'none'
        if (reveal) reveal.style.transition = 'none'
        rowTouchRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
          id: item.id,
          locked: false,
          surface,
          reveal,
        }
      }}
      onTouchMove={(e) => {
        const start = rowTouchRef.current
        if (!start || start.id !== item.id || !start.surface) return
        const t = e.touches[0]
        if (!t) return
        const dx = t.clientX - start.x
        const dy = t.clientY - start.y
        if (!start.locked) {
          // Vertical wins ties, so an ambiguous drag scrolls rather
          // than swipes. Once locked the gesture stays horizontal for
          // the rest of the touch, so a swipe that curves does not
          // snap back mid-motion.
          if (Math.abs(dx) <= Math.abs(dy) || Math.abs(dx) < SWIPE_LOCK_PX) return
          start.locked = true
        }
        const action = rowSwipeAction(dx, isRead)
        if (!action) {
          // Returning to the exact start point is the only null case the
          // table still has, and it has to put the row back rather than
          // just stop updating it. Returning early left the surface parked
          // at the last non-null travel, with its label lit while the
          // finger sat elsewhere, which is the opposite of "the row follows
          // the finger". The measurement that found it (a read row dragged
          // right 70px then back past centre, parked at +70) was taken when
          // crossing centre on a read row still produced a null; the branch
          // it protects is the same one.
          start.surface.style.transform = ''
          if (start.reveal) {
            start.reveal.style.opacity = '0'
            delete start.reveal.dataset.swipeAction
          }
          return
        }
        const travel = Math.max(-SWIPE_MAX_TRAVEL_PX, Math.min(SWIPE_MAX_TRAVEL_PX, dx))
        start.surface.style.transform = `translateX(${travel}px)`
        if (start.reveal) {
          start.reveal.dataset.swipeAction = action
          // Ramps to full only as the gesture reaches the distance that
          // will actually commit, so how solid the label looks is a
          // readout of whether releasing now would do anything.
          start.reveal.style.opacity = String(
            Math.min(1, Math.abs(travel) / SWIPE_THRESHOLD_PX),
          )
        }
      }}
      onTouchEnd={(e) => {
        const start = rowTouchRef.current
        // Read dx/dy BEFORE settling, since settleRowSwipe clears the
        // ref. When the ref belongs to another row (a second finger
        // reassigned it mid-gesture) settle it anyway and stop, rather
        // than returning and leaving it parked. Belt and braces: the
        // `settleRowSwipe()` at the top of onTouchStart would also
        // catch it on the next touch, so this is redundancy, not the
        // only chance — it just puts the row back NOW instead of
        // whenever the user next touches the list.
        if (!start || start.id !== item.id) {
          settleRowSwipe()
          return
        }
        const t = e.changedTouches[0]
        const dx = t.clientX - start.x
        const dy = t.clientY - start.y
        if (Math.abs(dx) <= Math.abs(dy) || Math.abs(dx) < SWIPE_THRESHOLD_PX) {
          // Under threshold: spring back, and do NOT claim the click.
          // A short drag that settles is indistinguishable from a tap
          // to the user, so the tap must still open the article.
          settleRowSwipe()
          return
        }
        // Every real direction commits on every row now: rightward saves,
        // leftward toggles the read/unread axis, whichever end the row is
        // at. `rowSwipeAction` returns null for `dx === 0` alone, and the
        // threshold check above has already returned on any |dx| below
        // SWIPE_THRESHOLD_PX, so null cannot reach this branch as the
        // constants stand.
        const action = rowSwipeAction(dx, isRead)
        // Kept as defensive code rather than deleted, on the honest
        // footing that it guards nothing today. A threshold of 0, or a
        // fourth null cell added to the table later, makes it live again,
        // and the alternative to these three lines is a surface parked
        // off-centre with no settle.
        if (!action) {
          settleRowSwipe()
          return
        }
        // Only a swipe that COMMITS suppresses the synthetic click; a
        // no-op swipe leaves the row openable.
        swipeHandledRef.current = { id: item.id, at: Date.now() }
        if (action === 'read') {
          // AC 5. Seeded BEFORE the commit, because `mark`'s
          // `apply` runs synchronously inside it and checks this
          // map to decide whether to filter the row out now or
          // leave it to `finishExit`. Seeding first is what lets
          // `apply` recognise a swipe without `mark` growing a
          // parameter it would need at all twelve call sites.
          //
          // The ELEMENTS are captured here, not looked up later:
          // `start` is a local read off the gesture ref before
          // anything nulls it, so nothing downstream has to reach
          // back through a ref that by then belongs to another row.
          const prior = exitingRef.current.get(item.id)
          if (prior?.timer) clearTimeout(prior.timer)
          const record: ExitRecord = {
            slideDone: false,
            outcome: 'pending',
            surface: start.surface,
            reveal: start.reveal,
            timer: null,
          }
          exitingRef.current.set(item.id, record)

          // AC 5: the surface CONTINUES in the gesture's
          // direction past the row's own width, instead of
          // springing back through its resting position the way
          // `settleRowSwipe` would. Travelling back through rest
          // first is precisely the motion AC 5 forbids.
          const surface = start.surface
          const reveal = start.reveal
          // The read branch must null the gesture ref ITSELF.
          // `settleRowSwipe` does that on every completed gesture
          // today, and `onTouchStart` calls it as its FIRST
          // statement for ANY row, before it looks at which row
          // was touched. Left populated, the next touch anywhere
          // in the list would settle THIS row — snapping it back
          // through rest mid-slide, seconds later, since the exit
          // window is the round trip and not the animation.
          rowTouchRef.current = null
          if (surface) {
            const direction = dx < 0 ? -1 : 1
            const distance = surface.offsetWidth + SWIPE_MAX_TRAVEL_PX
            surface.style.transition = `transform ${SWIPE_SETTLE_MS}ms ease-out`
            surface.style.transform = `translateX(${direction * distance}px)`
          }
          // The other half of what `settleRowSwipe` does, and the
          // half that is easy to drop: a committed swipe passed
          // the threshold, so the action label is already at full
          // opacity, and nothing else would ever clear it. The
          // comment above `settleRowSwipe` records what that
          // looks like — a row parked with a fully-lit label
          // until it scrolls out of the virtual window.
          if (reveal) {
            reveal.style.transition = `opacity ${SWIPE_SETTLE_MS}ms ease-out`
            reveal.style.opacity = '0'
          }

          const onSlideEnd = (event?: Event) => {
            // The surface carries other transitions once the row
            // reads as read, so only the transform ends the slide.
            if (event && (event as TransitionEvent).propertyName !== 'transform') return
            surface?.removeEventListener('transitionend', onSlideEnd)
            const open = exitingRef.current.get(item.id)
            if (open !== record) return
            if (record.timer) {
              clearTimeout(record.timer)
              record.timer = null
            }
            record.slideDone = true
            finishExit(item.id)
          }
          surface?.addEventListener('transitionend', onSlideEnd)
          // `transitionend` never fires if the node unmounts
          // first, which the virtualizer will do to any row the
          // user scrolls past. Exactly one of the two may win.
          record.timer = setTimeout(() => onSlideEnd(), SWIPE_SETTLE_MS + 60)
        }
        settleRowSwipe()
        if (action === 'read') void markReadWithUndo(item)
        else if (action === 'unread') void mark(item.id, 'unread')
        else startSave(item.id)
      }}
      onTouchCancel={() => {
        // A cancelled touch (a call arriving, the system taking the
        // gesture) must not leave the row parked off-centre forever.
        // Settles whatever the ref holds, not just this row, for the
        // same reason touchend does.
        settleRowSwipe()
      }}
      // In LIST layout the padding, border and background moved inward
      // onto `[data-swipe-surface]` so that surface can slide over the
      // action reveal behind it. This element cannot carry the slide
      // itself: its `transform` is the virtualizer's translateY, and
      // adding translateX would fight it every frame. The card branch
      // below keeps the old shape — it has no swipe reveal.
      className={`group absolute left-0 top-0 box-border w-full cursor-pointer overflow-hidden ${
        layout === 'list'
          ? ''
          : `p-2 ${strongSel ? 'bg-primary text-primary-foreground' : softSel ? 'bg-accent shadow-[inset_3px_0_0_0_var(--primary)]' : 'hover:bg-accent'} ${isRead ? 'opacity-60' : ''}`
      }`}
      // allowlist: per-row height + translateY are dynamic virtualizer values, not classes
      style={{ height: rowEstimate, transform: `translateY(${rowStart}px)` }}
    >
      {layout === 'list' ? (
        // reader-v4 bug fix: the save prompt is a sibling of the
        // gridcell (a direct child of the fixed-height surface), not a
        // child of it. The gridcell is `h-full` of the surface's
        // CONTENT box (row height minus its py-2.5), so in condensed
        // (48px) that box is only ~28px — a prompt anchored to its
        // bottom escaped ~9px above the row, and on the FIRST row it
        // rendered above the list and clipped Save/Cancel. Anchoring
        // to the full-height surface keeps it inside every density.
        <>
        {/*
          The action revealed by a swipe, sitting BEHIND the surface and
          fully covered by it at rest. Both labels are always mounted and
          the surface uncovers whichever side the finger exposes, so
          nothing has to be swapped in mid-gesture. `data-swipe-action`
          is written by the touch handler and selects which one is
          visible, from the SAME `rowSwipeAction` call that decides what
          will fire — so the label cannot promise one thing and the
          release do another.
        */}
        <div
          data-swipe-reveal
          aria-hidden="true"
          // The fill is keyed off the SAME `data-swipe-action` the labels
          // are, so the colour and the label can never disagree about what
          // the release will do. `rowSwipeAction` returns exactly `read`,
          // `unread`, `save` or null, so these three rules are total over
          // the non-null cases and a null action stays unfilled.
          //
          // Colour meaning, per docs/design/brief.md: river blue is the
          // read/unread AXIS, and ember is reserved for save alone ("a spot
          // of ember always means you kept this"). Do not spend ember on a
          // third action later.
          //
          // ⚠ `bg-ember-strong`, NOT `bg-ember`. White on `--ember` FAILS AA
          // in BOTH themes: 3.23:1 light (#D5772C) and 2.60:1 dark
          // (#E68A45). `--ember-strong` (#A85517 light / #B4601C dark)
          // carries `--ember-foreground` white at 5.28:1 / 4.54:1. The
          // brief settled this on 2026-07-18 for the Save button and the
          // same constraint applies here. (docs/design/brief.md quotes the
          // light figure as ~3.4:1; recomputed it is 3.23:1. Same verdict,
          // and the brief's dark value was never stated.)
          //
          // A direction now means ONE thing, so the fill maps one-to-one to
          // the direction: rightward is always ember (save), leftward always
          // blue (the read/unread axis). The LEFT span therefore serves one
          // action on one fill, and the RIGHT span serves two actions
          // (Mark read, Unread) on the single blue fill. Both label colours
          // still come from this parent rather than from the spans, because
          // the parent carries the per-action opacity rules and so is the only
          // place that knows which of the two spans is live.
          className="pointer-events-none absolute inset-0 flex items-center justify-between px-5 text-xs font-medium opacity-0 [&[data-swipe-action=read]]:bg-primary [&[data-swipe-action=unread]]:bg-primary [&[data-swipe-action=save]]:bg-ember-strong [&[data-swipe-action=read]_[data-reveal-right]]:text-primary-foreground [&[data-swipe-action=read]_[data-reveal-right]]:opacity-100 [&[data-swipe-action=save]_[data-reveal-left]]:text-ember-foreground [&[data-swipe-action=save]_[data-reveal-left]]:opacity-100 [&[data-swipe-action=unread]_[data-reveal-right]]:text-primary-foreground [&[data-swipe-action=unread]_[data-reveal-right]]:opacity-100"
        >
          {/*
            Uncovered by a RIGHTWARD swipe, which is always Save now, whatever
            the row's read state. The old `isRead` branch here is what made a
            direction mean two things.
          */}
          <span
            data-reveal-left
            className="flex items-center gap-1.5 opacity-0"
          >
            <Bookmark className="h-4 w-4" />
            Save
          </span>
          {/*
            Uncovered by a LEFTWARD swipe, the read/unread axis. This is the
            one slot that reads the row's state, because the axis has two ends
            and the row is at one of them.
          */}
          <span
            data-reveal-right
            className="flex items-center gap-1.5 opacity-0"
          >
            {isRead ? <Undo2 className="h-4 w-4" /> : <CheckCheck className="h-4 w-4" />}
            {isRead ? 'Unread' : 'Mark read'}
          </span>
        </div>
        <div
          data-swipe-surface
          // `touch-pan-y` is what makes following the finger safe: the
          // browser keeps vertical panning, the horizontal axis comes to
          // us, and no preventDefault is needed (React's touchmove is
          // passive, so none would work). An opaque background is
          // load-bearing, not decoration — a transparent surface would
          // let the reveal show through the whole row instead of only
          // the part the swipe uncovers.
          //
          // ⚠ WHICH IS WHY THE READ-ROW DIM IS ON THE CONTENT BELOW, NOT
          // HERE. `opacity-60` on this element makes the surface itself
          // translucent, and once the reveal gained a fill (2026-08-06)
          // that turned every read row's whole body blue mid-swipe rather
          // than only the uncovered strip — the exact failure the comment
          // above warns about, reintroduced by a change two lines away.
          // Read rows are only reachable via River's auto-read, so the
          // attended walkthrough never saw it.
          //
          // ⚠ MOVING THE DIM IS NOT APPEARANCE-NEUTRAL, and a previous
          // revision of this comment claimed it was. The gridcell does not
          // own `border-b`, the selection fills, the selection marker or
          // the save prompt, so those four are no longer dimmed on a read
          // row. Measured by pixel diff on the lane, not estimated:
          //   plain read row      0.96% of pixels differ, max delta 12
          //                       (the border: full --border rather than
          //                       its 60% blend)
          //   soft-selected read  100% of pixels differ, max delta 94
          //                       (marker rgb(14,77,110) rather than
          //                       rgb(108,147,167))
          // A selected read row therefore now carries the same selection
          // strength as a selected unread one, and read state is carried by
          // the text dimming alone.
          //
          // KEPT DELIBERATELY. Nick was shown a before/after of the same row
          // at the same moment and chose this one (2026-08-06). The marker
          // staying at full strength on a read row is intended, not a side
          // effect. Do not "restore" the old arrangement as a bug fix.
          className={`relative box-border h-full touch-pan-y border-b border-border px-4 ${density === 'condensed' ? 'py-1 sm:py-2.5' : 'py-2.5'} ${strongSel ? 'bg-primary text-primary-foreground' : softSel ? 'bg-accent shadow-[inset_3px_0_0_0_var(--primary)]' : 'bg-background hover:bg-accent'}`}
        >
        <div className={`relative flex h-full ${density === 'condensed' ? 'items-center' : 'items-start'} ${isRead ? 'opacity-60' : ''}`} role="gridcell">
          <ArticleCardBody
            title={item.title}
            feedTitle={item.feedTitle}
            publishedAt={item.publishedAt}
            summary={item.summary}
            isRead={isRead}
            density={density}
            meta={meta}
            source={source}
            reserveActions={reserveActions}
          />
          <div
            data-row-actions
            // Still stops propagation, so pressing a button never ALSO
            // opens the article. The handler survives the container being
            // pointer-events-none: a click on a button bubbles up THROUGH
            // this element regardless, since pointer-events only decides
            // what can be hit, not what an event passes on its way up.
            onClick={(e) => e.stopPropagation()}
            // THE CONTAINER ITSELF IS NEVER A TAP TARGET, only its buttons
            // are. It spans 145px of a 390px row — the `pl-10` gradient
            // wash plus the gaps — and as a hit target that made 37% of
            // every row unopenable, with ~50px of it doing nothing at all:
            // the padding hit this div, whose onClick stopped propagation
            // before the row's whole-card handler could run. Invisible or
            // visible made no difference to that; the first version of this
            // fix only removed the INVISIBLE case and left a visible dead
            // zone behind on exactly the device the item was about.
            //
            // ⚠ THERE IS NO `pointer-coarse:` REVEAL HERE ANY MORE (#81), and
            // the whole history below is kept because this line has now been
            // wrong in both directions and the next person deserves the map.
            //
            // 2026-07-26: the cluster was revealed on every coarse-pointer row
            // at every density. Nick, with a screenshot: the buttons and their
            // wash overlaid the row and truncated titles mid-word.
            // 2026-07-27: the answer was to hide the cluster outside condensed.
            // That created RVBD-17 — a hidden cluster is also
            // `pointer-events-none`, so a tap aimed at Mark read hit-tested
            // straight through to the summary `<p>` beneath it and opened the
            // article instead. Measured: the element under the button's own
            // centre was the summary, at comfortable and at full.
            // 2026-08-23 (AC 8): the density gate was deleted and the cluster
            // came back at every density, with the wash meant to answer the
            // overlap complaint.
            // 2026-09-11 (#81): it did not answer it. The wash covers ~145px of
            // a 390px row, so a phone reader still loses about 20% of the row's
            // width to chrome they cannot use well. The cluster is removed from
            // a coarse pointer entirely.
            //
            // ⚠ THIS IS NOT GATED ON SCREEN WIDTH, and the ticket's original
            // framing ("it's mobile only") is not how the code works. Nothing
            // here consults a breakpoint. `pointer-coarse` is the INPUT DEVICE,
            // and the input device is the right axis: the reason to remove the
            // cluster is that a touch user already has the swipe, not that the
            // screen is small.
            //
            // WHAT A TOUCH USER LOSES: nothing. Swipe left maps to read/unread
            // and swipe right maps to save, on every row whatever its read
            // state, so a row River auto-read and left on the list is saved by
            // the same gesture as any other. gate-pwa-touch item 5b and
            // gate-swipe-feedback own that pairing, and #81 is only safe
            // because they do.
            //
            // WHAT A FINE POINTER KEEPS: the hover cluster, unchanged. A mouse
            // has no swipe, so `group-hover` and `focus-within` are the ONLY
            // pointer route to Mark read and Save there. They cost no text,
            // because they are hidden until the pointer is on the row.
            //
            // ⚠ AND THAT IS WHY THIS IS A DELETION RATHER THAN
            // `pointer-coarse:hidden`. Tailwind's `pointer-coarse:` compiles to
            // `@media (pointer: coarse)` ALONE, with no `hover: none` clause. A
            // hybrid (a touch laptop, a tablet with a trackpad) matches
            // `pointer: coarse` AND `hover: hover`, so a `hidden` variant would
            // take the cluster away from a device that has a mouse and no
            // swipe, leaving it with no route at all. Deleting the reveal
            // leaves `group-hover` to do its job there.
            //
            // The `justMarked` branch (River's auto-read row, which keeps an
            // in-row Undo) is UNTOUCHED and stays visible on a coarse pointer.
            // It is a transient affordance on one row, not chrome on all of
            // them, and it is the recovery route for an action the user did not
            // ask for. gate-mode covers it.
            //
            // riverbed#8: THE CLUSTER SITS ON THE SOURCE LINE, not across the
            // row. It used to span the full height with a wash behind it, which
            // covered the end of the headline and the summary, the two things a
            // reader is choosing by. `reserveActions` keeps the end of that line
            // empty, so nothing is behind the buttons and no wash is needed. A
            // condensed row is one line, so there the cluster is centred on it.
            className={`pointer-events-none absolute right-0 flex items-center gap-0.5 ${density === 'condensed' ? 'inset-y-0' : '-top-2 h-7'} ${
              justMarked.has(item.id)
                ? 'opacity-100 [&_button]:pointer-events-auto'
                : 'opacity-0 transition-opacity group-hover:opacity-100 group-hover:[&_button]:pointer-events-auto focus-within:opacity-100 focus-within:[&_button]:pointer-events-auto'
            }`}
          >
            {actionButtons}
          </div>
        </div>
        {savePrompt}
        </div>
        </>
      ) : (
        <div role="gridcell" className="relative h-full overflow-hidden rounded-[10px] border border-border p-3.5">
          <p className={`mb-1 text-[0.68rem] ${meta}`}>{item.feedTitle}</p>
          <h3 data-testid="open-item" tabIndex={-1} className="mb-1 font-semibold leading-snug outline-none">
            {decodeEntities(item.title)}
          </h3>
          {item.summary && (
            <p className={`mb-1.5 text-[0.85rem] leading-normal ${meta}`}>{cleanExcerpt(item.summary).slice(0, 160)}</p>
          )}
          <div onClick={(e) => e.stopPropagation()} className="mt-1 flex items-center gap-0.5">
            {actionButtons}
          </div>
          {savePrompt}
        </div>
      )}
      {savingItemId === item.id && saveError && (
        <p data-testid="save-error" className="absolute inset-x-0 bottom-9 z-10 bg-background px-4 text-[0.75rem] text-ember-text">
          {saveError}
        </p>
      )}
    </div>
  )
}
