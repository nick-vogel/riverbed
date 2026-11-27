import { X } from 'lucide-react'

// The discoverable keyboard hint shown at the top of an open article (reader-v4
// item 1): surfaces the EXISTING shortcuts only, dismissible per-device. The
// arrow (prev/next) hint shows only when there is more than one article to page.
// Extracted from reader.tsx (Phase 5) as part of the read-only surface layer.
// The caller owns the dismissed-state guard and persistence.
interface KeyboardHintProps {
  /** Show the ←/→ navigate hint (only when the source list has more than one). */
  showArrows: boolean
  onDismiss: () => void
}

export function KeyboardHint({ showArrows, onDismiss }: KeyboardHintProps) {
  return (
    <div
      data-testid="sheet-hint"
      className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-border/60 bg-muted/40 px-3 py-2 font-sans text-[0.7rem] text-muted-foreground"
    >
      {showArrows && (
        <span data-testid="hint-arrows" className="inline-flex items-center gap-1.5">
          <kbd className="rounded border border-border px-1 py-0.5 font-sans text-[0.65rem]">←</kbd>
          <kbd className="rounded border border-border px-1 py-0.5 font-sans text-[0.65rem]">→</kbd>
          <span>navigate</span>
        </span>
      )}
      <span className="inline-flex items-center gap-1.5">
        <kbd className="rounded border border-border px-1 py-0.5 font-sans text-[0.65rem]">s</kbd>
        <span>save</span>
      </span>
      <span className="inline-flex items-center gap-1.5">
        <kbd className="rounded border border-border px-1 py-0.5 font-sans text-[0.65rem]">m</kbd>
        <span>mark read/unread</span>
      </span>
      <button
        type="button"
        data-testid="dismiss-hint"
        aria-label="Dismiss keyboard hint"
        onClick={onDismiss}
        className="ml-auto inline-flex h-5 w-5 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}
