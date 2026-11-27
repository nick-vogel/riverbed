import React from 'react'

import { fieldClass, itemBtnClass } from './shared'

// The save-with-why prompt: Riverbed's signature capture bar (why-line input +
// Save/Cancel). Extracted from reader.tsx (Phase 5) where it appeared verbatim
// in the grid card, the list row, and the article sheet, and is now reused by
// the public /demo too. Placement differs per caller (absolute-anchored in a
// row, static in the sheet header), so the wrapper class is a prop; the inner
// controls + testids are identical everywhere.
//
// Enter submits (onConfirm). Escape cancels via onEscape when provided — the
// article sheet omits it so Radix's own innermost-first Esc handling runs
// instead (closes the prompt before the sheet).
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
  placeholder = 'Why does this matter?',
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
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            onConfirm()
          }
          if (e.key === 'Escape' && onEscape) {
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
