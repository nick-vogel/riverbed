import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'

import type { OutboxSave } from './adapter'
import { fieldClass, itemBtnClass } from './shared'

// The save-with-why prompt, in the two shapes the reader needs. Both ask the same
// question, carry the same testids and are shared with `/demo`.
//
//   SavePrompt   one compact bar, for a list row or a grid card. A row is a fixed
//                48px at its smallest, so the bar is all there is room for.
//   SaveNote     the labelled note beside an open article, or docked under it
//                when there is no room beside it (riverbed#8).
//
// Enter submits in both. Escape cancels a SavePrompt via onEscape; a SaveNote
// leaves it to the article sheet, whose innermost-first handling closes the note
// before the sheet.

const WHY_LABEL = 'Why keep this?'

/** An object, so two drafts with the same words are still two drafts. */
type InterruptedDraft = { words: string }

// Buttons, swipes and keyboard shortcuts all open the same draft. The routes
// own their mutations; opening a note never writes to the outbox.
export function useSavePrompt(openId: string | undefined, outbox: OutboxSave[]) {
  const [savingItemId, setSavingItemId] = useState<string | null>(null)
  const [whyDraft, setWhyDraft] = useState('')
  const [saveError, setSaveError] = useState<string | null>(null)
  const [failedSaves, setFailedSaves] = useState<Record<string, string>>({})
  const whyInputListRef = useRef<HTMLInputElement>(null)
  const whyInputSheetRef = useRef<HTMLTextAreaElement>(null)
  const interruptedDrafts = useRef(new Map<string, InterruptedDraft>())
  const previousArticle = useRef(openId)
  const pendingSaveItemIds = useMemo(
    () => new Set(outbox.map((save) => save.itemId).filter((id): id is string => id != null)),
    [outbox],
  )

  // The list can still be mounted behind the dialog. Never focus through it
  // when paging, or scroll a long article to the sticky note's DOM position.
  const focusPrompt = useCallback(() => {
    if (!savingItemId) return
    if (!openId) whyInputListRef.current?.focus()
    else if (openId === savingItemId) whyInputSheetRef.current?.focus({ preventScroll: true })
  }, [openId, savingItemId])
  useEffect(() => {
    const leftArticle = previousArticle.current && previousArticle.current !== openId
    previousArticle.current = openId
    if (leftArticle && savingItemId) {
      // Leaving by Back, the backdrop or paging must not leave a note that takes
      // the focus later. Keep the words available on the next explicit Save.
      if (whyDraft) interruptedDrafts.current.set(savingItemId, { words: whyDraft })
      setSavingItemId(null)
      setSaveError(null)
      return
    }
    if (!leftArticle) focusPrompt()
  }, [focusPrompt, openId, savingItemId])

  const startSave = useCallback((itemId: string) => {
    if (savingItemId === itemId) return focusPrompt()
    // Paging and starting a second note isn't a cancellation of the first.
    // Once resumed, the normal Cancel/Save paths discard the active draft.
    const drafts = interruptedDrafts.current
    if (savingItemId && whyDraft) drafts.set(savingItemId, { words: whyDraft })
    // Seed once, not on each poll. A failed edit is newer than the copy
    // waiting to sync; neither should overwrite a draft while it's open.
    setWhyDraft(drafts.get(itemId)?.words ?? failedSaves[itemId] ?? outbox.find((save) => save.itemId === itemId)?.why ?? '')
    drafts.delete(itemId)
    setSavingItemId(itemId)
    setSaveError(null)
  }, [failedSaves, focusPrompt, outbox, savingItemId, whyDraft])

  const interruptedDraft = (itemId: string) => interruptedDrafts.current.get(itemId)

  // `superseded` is the draft that was waiting when the save STARTED. A save can
  // take seconds, and words typed in that time are newer than what it saved.
  const settleSaved = (itemId: string, superseded: InterruptedDraft | undefined) => {
    if (superseded && interruptedDrafts.current.get(itemId) === superseded) interruptedDrafts.current.delete(itemId)
    setFailedSaves((prev) => {
      if (!(itemId in prev)) return prev
      const next = { ...prev }
      delete next[itemId]
      return next
    })
  }

  return {
    savingItemId, setSavingItemId, whyDraft, setWhyDraft, saveError, setSaveError,
    failedSaves, setFailedSaves, interruptedDraft, settleSaved, pendingSaveItemIds,
    whyInputListRef, whyInputSheetRef, startSave,
  }
}

/**
 * True for the Enter that should save.
 *
 * The Enter that accepts a word from an input method (Japanese, Chinese, Korean)
 * is not that Enter: it belongs to the composition, and saving on it would send
 * a half-typed note.
 */
function isSubmitKey(e: React.KeyboardEvent): boolean {
  return e.key === 'Enter' && !e.nativeEvent.isComposing
}

interface SavePromptProps {
  value: string
  onChange: (value: string) => void
  onConfirm: () => void
  onCancel: () => void
  onEscape?: () => void
  inputRef?: React.Ref<HTMLInputElement>
  /** Wrapper class — varies by placement (row overlay vs sheet header). */
  className: string
  /** Input class; defaults to the shared field style filling the bar. */
  inputClassName?: string
  /** List/grid rows stop click propagation so the bar never opens the article. */
  stopPropagation?: boolean
  /** Grid cards render the error inside the bar; list/sheet render it separately. */
  inlineError?: string | null
  /**
   * A short line UNDER the input, for something the caller knows and this
   * component does not. AC 26 is its first user: when the row's item already has
   * a save waiting in the outbox, the prompt says the commit will update that
   * save instead of adding a second one.
   *
   * Optional because the ordinary prompt carries none, and a note is additive —
   * absent, the bar renders exactly as it did before this prop existed. It needs
   * a WRAPPING flex wrapper to land on its own line, the same requirement
   * `inlineError` already has.
   */
  note?: string
  placeholder?: string
}

export function SavePrompt({
  value,
  onChange,
  onConfirm,
  onCancel,
  onEscape,
  inputRef,
  className,
  inputClassName,
  stopPropagation,
  inlineError,
  note,
  placeholder = WHY_LABEL,
}: SavePromptProps) {
  return (
    <div
      data-testid="save-prompt"
      onClick={stopPropagation ? (e) => e.stopPropagation() : undefined}
      className={className}
    >
      <input
        ref={inputRef}
        data-testid="why-input"
        aria-label={WHY_LABEL}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (isSubmitKey(e)) {
            e.preventDefault()
            onConfirm()
          }
          if (e.key === 'Escape' && !e.nativeEvent.isComposing && onEscape) {
            e.preventDefault()
            onEscape()
          }
        }}
        placeholder={placeholder}
        className={inputClassName ?? `flex-1 font-sans ${fieldClass}`}
      />
      <button type="button" data-testid="confirm-save" onClick={onConfirm} className={itemBtnClass(true)}>
        Save
      </button>
      <button type="button" data-testid="cancel-save" onClick={onCancel} className={itemBtnClass(false)}>
        Cancel
      </button>
      {/*
        `w-full`, so a wrapping bar puts it on its own line beneath the input
        rather than squeezing the field. Muted and small on purpose: it reports
        what the commit will do, and it must not read as an error, which is the
        span below it.

        It carries a testid because every other control in this bar does, and a
        line of copy nothing can select is a line of copy no gate can hold to
        its wording.
      */}
      {note != null && note !== '' && (
        <span data-testid="save-note" className="w-full text-[0.68rem] leading-tight text-muted-foreground">
          {note}
        </span>
      )}
      {inlineError != null && inlineError !== '' && (
        <span data-testid="save-error" className="w-full text-[0.72rem] text-ember-text">
          {inlineError}
        </span>
      )}
    </div>
  )
}

interface SaveNoteProps {
  value: string
  onChange: (value: string) => void
  onConfirm: () => void
  onCancel: () => void
  inputRef?: React.Ref<HTMLTextAreaElement>
  /** What the save will do beyond the ordinary, e.g. amend one already waiting. */
  note?: string
  error?: string | null
}

/**
 * Keep the docked note above a phone keyboard.
 *
 * iOS Safari draws its keyboard OVER the page without resizing it, so a note
 * docked to the bottom of the sheet would sit behind the keys it is typed with.
 * `visualViewport` is the part of the page still showing, and the note is lifted
 * by whatever the sheet has below that. A pinch-zoom shrinks the same viewport
 * and is not a keyboard, so it lifts nothing.
 */
function useKeyboardLift(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const note = ref.current
    const scroller = note?.closest<HTMLElement>('[role="dialog"]')
    const viewport = window.visualViewport
    if (!note || !scroller || !viewport) return
    const header = scroller.querySelector<HTMLElement>('[data-article-toolbar]')
    const place = () => {
      const visibleBottom = viewport.offsetTop + viewport.height
      const covered = viewport.scale > 1.01 ? 0 : Math.max(0, scroller.getBoundingClientRect().bottom - visibleBottom)
      const room = Math.max(0, scroller.clientHeight - (header?.offsetHeight ?? 0))
      const lift = Math.min(covered, room)
      note.style.setProperty('--note-lift', `${lift}px`)
      // Shrink the scrollable panel, not the header or the reading column.
      note.style.setProperty('--note-room', `${room - lift}px`)
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(scroller)
    if (header) observer.observe(header)
    viewport.addEventListener('resize', place)
    viewport.addEventListener('scroll', place)
    window.addEventListener('scroll', place, { passive: true })
    return () => {
      observer.disconnect()
      viewport.removeEventListener('resize', place)
      viewport.removeEventListener('scroll', place)
      window.removeEventListener('scroll', place)
    }
  }, [ref])
}

/**
 * The note beside an open article.
 *
 * ⚠ ONE ELEMENT, STICKY IN BOTH LAYOUTS, and it is mounted AFTER the article in
 * the DOM. Sticky is what lets Save open it from the middle of a long article
 * without moving a line of the text: it takes its space at the end of the
 * article or in the empty side column, and shows itself wherever the reader is.
 * A static note would open off-screen, and focusing it would scroll the article
 * away. The caller must focus it with `preventScroll`.
 *
 * The switch is a CONTAINER query on the sheet, not a viewport breakpoint,
 * because `/demo` shows the same sheet inside a frame narrower than the window.
 */
export function SaveNote({ value, onChange, onConfirm, onCancel, inputRef, note, error }: SaveNoteProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  useKeyboardLift(rootRef)
  const id = useId()
  return (
    <div
      ref={rootRef}
      data-testid="save-prompt"
      data-save-note
      className="sticky bottom-[var(--note-lift,0px)] z-10 mx-auto mt-auto max-h-[min(60dvh,20rem,var(--note-room,100dvh))] w-full max-w-[42rem] overflow-y-auto overscroll-contain border-l-[3px] border-t border-l-ember border-t-border bg-popover px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 font-sans text-popover-foreground shadow-[0_-8px_24px_-16px_rgb(0_0_0/0.35)] @min-[66rem]:mt-0 @min-[66rem]:bottom-auto @min-[66rem]:top-20 @min-[66rem]:max-h-[calc(100dvh-7rem)] @min-[66rem]:self-start @min-[66rem]:rounded-r-lg @min-[66rem]:border-b @min-[66rem]:border-r @min-[66rem]:border-b-border @min-[66rem]:border-r-border @min-[66rem]:pb-4 @min-[66rem]:pt-4 @min-[66rem]:shadow-none"
    >
      <label htmlFor={`${id}-why`} className="block text-[0.85rem] font-semibold">
        {WHY_LABEL}
      </label>
      <textarea
        id={`${id}-why`}
        ref={inputRef}
        data-testid="why-input"
        rows={2}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (isSubmitKey(e)) {
            e.preventDefault()
            onConfirm()
          }
        }}
        aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`}
        aria-invalid={error ? true : undefined}
        enterKeyHint="done"
        placeholder="One line to remember it by"
        // 16px at every width: below that, iOS zooms the page when it is focused.
        className="mt-1.5 block w-full resize-none rounded-md border border-border bg-background px-2.5 py-2 font-sans text-[1rem] leading-snug text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring @min-[66rem]:min-h-28"
      />
      {error ? (
        <p id={`${id}-error`} role="alert" data-testid="save-error" className="mt-1.5 text-[0.78rem] text-ember-text">
          {error}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="confirm-save"
          onClick={onConfirm}
          className="inline-flex min-h-9 items-center rounded-md bg-ember-strong px-3.5 text-[0.82rem] font-semibold text-ember-foreground transition-opacity hover:opacity-90"
        >
          Save to Outbox
        </button>
        <button
          type="button"
          data-testid="cancel-save"
          onClick={onCancel}
          className="inline-flex min-h-9 items-center rounded-md px-3 text-[0.82rem] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          Cancel
        </button>
      </div>
      <p id={`${id}-hint`} className="mt-1.5 text-[0.74rem] leading-snug text-muted-foreground">
        {note ? <span data-testid="save-note">{note}</span> : 'Your note appears above the article title in the Outbox.'}
      </p>
    </div>
  )
}
