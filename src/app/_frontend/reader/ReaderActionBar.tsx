// The scoped action bar: Refresh and Mark-all-read, both acting on the current
// view (a feed, a folder, or All).
//
// EXTRACTED VERBATIM from `reader.tsx` at `918705e`. Two edits the extraction
// forces: `data-testid="reader-action-bar"` is NEW on the wrapper that had none,
// and the four values the bar reads off route state arrive as props.
//
// `/demo` cuts Refresh through `capabilities.refresh`: there is no server to
// poll, and a refresh control that cannot fetch implies the demo does. That also
// removes the probe's whole surface — cursor, window floor, kick outcome — from
// the demo, which is a real reduction rather than a hidden branch.
//
// WHETHER THE BAR RENDERS AT ALL stays with the caller, exactly as the scope
// strip's does.

import { CheckCheck, RefreshCw } from 'lucide-react'
import { resolveCapabilities, type ReaderCapabilities } from './adapter'

type ReaderActionBarProps = {
  refreshing: boolean
  refreshScope: () => void | Promise<void>
  /** True when the background probe has seen something arrive since the last read. */
  probeHasNew: boolean
  /** The kick's FAILURE announcement, or null. Never 'pending' or 'ok'. */
  kickStatus: string | null
  /**
   * AC 16a's Reddit scheduling announcement, or null. NOT a failure, which is
   * why it is a second channel rather than a value on `kickStatus`: that
   * region's contract is failure-only and `gate-mark-all` selects on it.
   *
   * Arrived from `main` in the merge of 2026-08-10, where it was inline. It
   * belongs inside the Refresh capability with `kickStatus`, because both of
   * its call sites in `reader.tsx` fire off `kickRefresh`, so a route without
   * Refresh can never raise it.
   */
  redditScheduleNotice: string | null
  /** Unread count in the current scope; zero disables Mark all read. */
  scopeUnread: number
  markAllInScope: () => void | Promise<void>
  capabilities: ReaderCapabilities
}

export function ReaderActionBar({
  refreshing,
  refreshScope,
  probeHasNew,
  kickStatus,
  redditScheduleNotice,
  scopeUnread,
  markAllInScope,
  capabilities,
}: ReaderActionBarProps) {
  // Resolved against the exhaustive defaults table; this module states no
  // default of its own.
  const showRefresh = resolveCapabilities(capabilities).refresh
  return (
    <div data-testid="reader-action-bar" className="relative flex shrink-0 flex-wrap items-center gap-2.5 border-b border-border px-5 py-2.5 font-sans">
      {/* Scoped Refresh + Mark-all (AC 17): both act on the current view
          (a feed, a folder, or All). Mark-all is the immediate-with-undo
          variant — applies now, 6s Undo toast. */}
      {/* The whole Refresh surface, behind one capability. `/demo` has no
          server to poll, so it cuts the control, the new-items dot and the
          kick announcement together. Cutting only the button would leave a
          dot promising an arrival nothing can fetch. */}
      {showRefresh && (
        <>
        <button
          type="button"
          data-testid="refresh-scope"
          disabled={refreshing}
          onClick={() => void refreshScope()}
          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3.5 py-2 text-[0.8rem] font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-70"
        >
          {/* THE SPINNER TRACKS THE READ ONLY (AC 34). It is the tap's
              acknowledgement, and the read is the part the user actually
              waits on — the kick is a background job whose completion is
              not news. Spinning for the kick too is what produced the
              vestigial second state Nick flagged at the AC 31 walkthrough:
              "there is flicker between states… I think there's a vestigial
              step in there". */}
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          {/* THE LABEL IS A CONSTANT AGAIN (AC 34 as amended 2026-08-02).
              It rendered `kickStatus ?? 'Refresh'` until this amendment,
              plus a hidden "Refresh " span so the accessible name survived
              the visible text being replaced. Nick rejected that at the
              second walkthrough — "maybe the button isn't the place for
              that" — and the failure moved to a warning toast.

              What that bought beyond taste: this button sits in the scoped
              toolbar, which on mobile lives BEHIND the sidebar sheet. A
              failure rendered here was invisible for the whole time that
              sheet was open, which is the gap the toast closes. A toast is
              global.

              The accessible-name composition went with it. The name is
              "Refresh", or "Refresh New items available" when the dot
              shows; nothing recomposes it per kick state any more. */}
          Refresh
          {/* The new-items dot (AC 9, 10): something arrived, and that is
              the whole message. No count — the probe asks whether, never
              how many, and a number would not change whether you look.
              Suppressed while a refresh is running, when the spinner is
              already saying the same thing more loudly.

              The dot itself is aria-hidden and the meaning is carried by
              the sr-only text, which folds into the BUTTON's accessible
              name ("Refresh New items available"). Colour is decoration
              here, never the signal — axe cannot detect colour-as-only-
              meaning, so nothing else would have caught it. */}
          {probeHasNew && !refreshing && (
            <>
              <span data-testid="new-items-dot" aria-hidden className="ml-0.5 h-2 w-2 shrink-0 rounded-full bg-ember" />
              <span className="sr-only">New items available</span>
            </>
          )}
        </button>
        {/* The kick's ANNOUNCEMENT. FAILURE ONLY (AC 34): `pending`, `ok`
            and `all-throttled` render nothing here.

            THE VISIBLE RENDER IS THE WARNING TOAST NOW, not the button's
            label — this comment said "deliberately NOT a toast" until the
            2026-08-02 amendment, and both halves of that sentence are now
            false. Keeping the announcement separate from the toast is
            still right, though, and for an unchanged reason: sonner's
            toast is not a live region, and a screen reader announces a
            button's accessible NAME only when focus is on the control.
            The whole point of this outcome is that it arrives while the
            user is reading something else, so removing this would be a
            silent accessibility regression.

            ONE CLOCK, AND IT IS THE TOAST'S. This is raised and cleared
            by `raiseKickWarning` — set as the toast is raised, cleared
            from its `onAutoClose`/`onDismiss`. It must never grow a timer
            of its own; two clocks disagree the moment a user swipes the
            toast away by hand.
            `role="status"` is polite: announced without stealing focus.
            NO gate covers this live region, so nothing automated would
            catch its loss. That is a reason to leave it alone, not a
            reason to tidy it away.

            `data-outcome` is retained even though it can now only be
            `'terminal'`: `gate-mark-all` selects on it, and dropping a
            single-valued attribute to tidy up would red a gate for no
            gain. */}
        {kickStatus && (
          <span data-testid="kick-outcome" data-outcome="terminal" role="status" className="sr-only">
            {kickStatus}
          </span>
        )}
        {/* AC 16a's live region. Separate from `kick-outcome` above: that
            one is failure-only by contract and `gate-mark-all` selects on
            it, so putting a non-failure through it would break both. */}
        {redditScheduleNotice && (
          <span data-testid="reddit-schedule-notice" role="status" className="sr-only">
            {redditScheduleNotice}
          </span>
        )}
        </>
      )}
      <button
        type="button"
        data-testid="mark-all-read"
        disabled={scopeUnread === 0}
        onClick={() => void markAllInScope()}
        className="inline-flex items-center gap-1.5 rounded-md border border-transparent bg-primary px-3.5 py-2 text-[0.8rem] font-semibold text-primary-foreground transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <CheckCheck className="h-3.5 w-3.5" />
        Mark all read
      </button>
      {/* The determinate per-feed progress bar was removed with the
          fan-out (AC 11). It measured how far through the scope's feeds
          a refresh had fetched, and a read has no such axis: there is one
          request and it is over in well under a second. A progress bar
          for that is theatre. */}
    </div>
  )
}
