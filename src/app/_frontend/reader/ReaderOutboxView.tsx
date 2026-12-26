// The OUTBOX (AC 19): the pending queue of saves not yet written to the vault.
//
// A save is pending or error — a synced save leaves the queue entirely. Retry
// clears an error, Remove deletes the save behind a confirm plus an Undo. The
// error model lives server-side (Saves.syncError + POST /app-outbox/:id/error);
// the 'syncing' badge is UI-only, for the window of a Retry click. There is no
// "Sync now": Riverbed is pull-based, so the bridge client syncs on its own
// gated schedule.
//
// EXTRACTED VERBATIM from `reader.tsx` at `6c1d112`. The only edits the
// extraction forces are the four callbacks the route owns: retry, remove, the
// confirm-arm state, and going back to the unread view.
//
// `Date.now()` STAYS IN THE STALL CHECK, deliberately. It is compared against
// `save.savedAt`, so it is a duration and not a clock reading the caller could
// supply once at render and have go stale in a long-open tab.

import React from 'react'
import { AlertTriangle, Clock, RefreshCw, Trash2 } from 'lucide-react'
import { decodeEntities } from '../../../lib/textDecode'
import { EmptyState } from './EmptyState'
import { resolveCapabilities, type OutboxSave, type ReaderCapabilities } from './adapter'
import { OUTBOX_STALLED_AFTER_MS, relativeTime } from './shared'

type ReaderOutboxViewProps = {
  /**
   * The view's SCROLL CONTAINER, handed back to the owner.
   *
   * The owner compensates the scroll position when a save above the visible top
   * leaves the list (#82), and it cannot do that without the element.
   *
   * OPTIONAL, and its presence is what the container's `overflow-anchor` turns
   * on below. `/demo` renders this view too, removes saves through its own
   * handler and compensates nothing, so it passes no ref and keeps the browser's
   * own anchoring.
   */
  scrollRef?: React.Ref<HTMLDivElement>
  outbox: OutboxSave[]
  /**
   * Every save not yet in the vault: this list plus any request still in flight.
   * The header splits it into the ones waiting their turn and the ones that
   * failed, because only the second kind needs the reader to do something.
   */
  outboxPending: number
  /** The save whose Remove is armed, or null. */
  confirmRemoveId: string | null
  setConfirmRemoveId: (id: string | null) => void
  onRetry: (saveId: string) => void | Promise<void>
  onRemove: (save: OutboxSave) => void | Promise<void>
  onBackToUnread: () => void
  /**
   * The rendered capture markdown for a save, or null.
   *
   * ⚠ OPTIONAL, AND THE CAPABILITY IS WHAT GATES IT, not the prop's presence. A
   * host that turns `capturePreview` on without supplying this renders an empty
   * block rather than silently nothing, which is a visible failure instead of a
   * quiet one.
   */
  getCapture?: (saveId: string) => string | null
  capabilities: ReaderCapabilities
}

export function ReaderOutboxView({
  scrollRef,
  outbox,
  outboxPending,
  confirmRemoveId,
  setConfirmRemoveId,
  onRetry,
  onRemove,
  onBackToUnread,
  getCapture,
  capabilities,
}: ReaderOutboxViewProps) {
  // Resolved against the exhaustive defaults table, so this module states no
  // default of its own. `/reader` passes `{}` and keeps the marker; `/demo`
  // turns it off because a demo capture is never drained, so a 24h "stalled"
  // badge would be the demo lying about itself (AC 14).
  const showStallMarker = resolveCapabilities(capabilities).outboxStallMarker
  const showCapture = resolveCapabilities(capabilities).capturePreview
  const failedCount = outbox.filter((save) => save.status === 'error').length
  const waitingCount = Math.max(0, outboxPending - failedCount)
  return (
    <div
      data-testid="outbox-list"
      // AC 19: picking "Outbox" in the mobile drawer closes it and puts focus
      // HERE, on the region that selection just scoped. `-1` makes this a focus
      // DESTINATION without making it a Tab stop, so the Tab order through the
      // queue below is unchanged. `ReaderHistoryView` carries the same attribute
      // for the same reason and its comment records the full argument, including
      // why `unread-list` keeps `tabIndex={0}` instead of matching these two.
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col font-sans"
    >
      <div className="border-b border-border px-6 py-4">
        <h1 className="font-serif text-[1.5rem] font-semibold leading-tight tracking-[-0.015em] sm:text-[1.9rem]">Outbox</h1>
        <p data-testid="outbox-summary" className="mt-0.5 text-[0.8rem] text-muted-foreground">
          {waitingCount > 0 ? `${waitingCount} waiting to sync` : failedCount === 0 ? 'Nothing waiting to sync' : null}
          {waitingCount > 0 && failedCount > 0 ? ' · ' : null}
          {failedCount > 0 ? <span className="font-semibold text-destructive">{`${failedCount} failed`}</span> : null}
        </p>
      </div>

      {/*
        ⚠ `overflowAnchor: 'none'` IS NOT A TWEAK, and it is the same decision the
        reader's grid container records at length. The owner compensates this
        scroll position itself when a save above the visible top leaves the queue
        (#82). Chromium's own scroll anchoring does that job for free and WebKit
        implements none at all, so leaving both in play means the promise "the
        save you are reading stays where it is" is kept by the browser on desktop
        Chrome and broken on every iPhone.

        MEASURED, not assumed. With anchoring left at `auto`, reverting the
        application's compensation changed nothing this view could observe: the
        mutant survived `gate-mode.mjs`'s outbox leg outright, which is Chromium
        keeping the promise on the app's behalf. Opting out makes the app's own
        compensation the only mechanism, so one engine cannot flatter another's
        bug, and it is what lets that leg discriminate at all.

        ⚠ GATED ON `scrollRef`, AND THAT IS LOAD-BEARING RATHER THAN TIDY. This
        view is shared with `/demo`, which renders it WITHOUT the ref and removes
        a save through its own handler, with no compensation of its own. Opting
        that host out of the browser's anchoring too would take away the only
        mechanism it has, so a demo save removed above the visible top would jump
        where today it does not, and no `gate-demo-*` assertion covers it. A host
        that hands back the container is a host that compensates; a host that
        does not keeps the browser's.
      */}
      <div
        ref={scrollRef}
        data-testid="outbox-scroll"
        style={scrollRef ? { overflowAnchor: 'none' } : undefined}
        className="flex-1 overflow-y-auto"
      >
        {outbox.length === 0 ? (
          // Empty Outbox (AC 22): ember-toned, with a soft link back to the
          // unread view (nothing waiting to sync; go read and save something).
          <EmptyState
            variant="no-saved"
            title="Your outbox is empty"
            body="Saved stories wait here until they sync to your vault. Nothing is waiting right now."
            link={{ label: 'Back to unread', id: 'back-to-unread' }}
            onLink={onBackToUnread}
          />
        ) : (
          outbox.map((save) => {
            const badge =
              save.status === 'error'
                ? { label: 'Failed', cls: 'bg-destructive/15 text-destructive', icon: <AlertTriangle className="h-3.5 w-3.5" /> }
                : save.status === 'syncing'
                  ? { label: 'Syncing', cls: 'bg-accent text-primary', icon: <RefreshCw className="h-3.5 w-3.5 animate-spin" /> }
                  : { label: 'Pending', cls: 'bg-ember-strong/20 text-ember-text', icon: <Clock className="h-3.5 w-3.5" /> }
            const confirming = confirmRemoveId === save.id
            return (
              <div
                key={save.id}
                data-testid="outbox-item"
                data-save-id={save.id}
                data-status={save.status}
                className="flex flex-col gap-x-6 gap-y-3 border-b border-border px-6 py-5 sm:flex-row sm:items-start"
              >
                <div className="min-w-0 flex-1">
                  {/* The reader's own words lead. The headline and the source are
                      how they remember what the words were about. */}
                  <p
                    data-testid="outbox-why"
                    className="wrap-anywhere border-l-[3px] border-ember pl-3.5 font-serif text-[1.25rem] italic leading-snug text-foreground sm:text-[1.4rem]"
                  >
                    {save.why}
                  </p>
                  <p className="mt-3 wrap-anywhere text-[0.92rem] font-semibold leading-snug">
                    {decodeEntities(save.title ?? 'Untitled')}
                  </p>
                  <p className="mt-0.5 wrap-anywhere text-[0.8rem] text-muted-foreground">
                    {save.feedTitle}
                    {` · Saved ${relativeTime(save.savedAt)}`}
                  </p>
                  {save.status === 'error' ? (
                    // Retry sits beside the reason it is needed, as a word.
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[0.8rem] text-destructive">
                      {save.errorReason ? (
                        <p data-testid="outbox-error-reason" className="flex min-w-0 items-center gap-1.5 wrap-anywhere">
                          <AlertTriangle className="h-3.5 w-3.5 flex-none" aria-hidden />
                          {save.errorReason}
                        </p>
                      ) : null}
                      <button
                        type="button"
                        data-testid="outbox-retry"
                        onClick={() => void onRetry(save.id)} // the owner reports the retry through this row's own status
                        className="inline-flex min-h-8 items-center rounded-md border border-border px-3 font-semibold text-foreground transition-colors hover:bg-muted"
                      >
                        Retry
                      </button>
                    </div>
                  ) : null}
                  {showStallMarker &&
                  save.status === 'pending' &&
                  Date.now() - new Date(save.savedAt).getTime() > OUTBOX_STALLED_AFTER_MS ? (
                    <p
                      data-testid="outbox-stalled"
                      className="mt-1.5 flex items-center gap-1.5 text-[0.75rem] text-ember-text"
                    >
                      <Clock className="h-3.5 w-3.5 flex-none" />
                      Still waiting to sync. Check that your bridge client (the Obsidian plugin) is
                      running and pointed at this account.
                    </p>
                  ) : null}
                  {/* The capture itself (AC 14). `/reader` never reaches this:
                      the server's outbox rows carry no rendered body, so its
                      capability is off and its DOM is unchanged.

                      A `<pre>`, and the text is read with `textContent` rather
                      than `innerText` by anything that diffs it: `innerText`
                      is layout-dependent and collapses the blank line between
                      the header block and the body, which is exactly the
                      separator a golden comparison is there to hold. */}
                  {showCapture ? (
                    <pre
                      data-testid="outbox-capture"
                      className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-muted px-2.5 py-2 font-mono text-[0.7rem] leading-relaxed text-muted-foreground"
                    >
                      {getCapture?.(save.id) ?? ''}
                    </pre>
                  ) : null}
                  {/* The body renders when a bridge client polls, not
                      when the save was made, so a template broken
                      afterwards would otherwise show no sign anywhere.
                      The capture would just quietly arrive in the
                      default format. */}
                  {save.bodyTemplateFallback ? (
                    <p
                      data-testid="outbox-template-fallback"
                      className="mt-1.5 flex items-center gap-1.5 text-[0.75rem] text-ember-text"
                    >
                      <AlertTriangle className="h-3.5 w-3.5 flex-none" />
                      Your capture template is broken, so this will sync in the default format. Fix it in Settings.
                    </p>
                  ) : null}
                </div>
                {/* Confirm-before-delete: the trash icon arms a
                    Cancel/Remove pair (a misclick doesn't destroy a
                    capture); Remove then runs the delete + Undo toast.

                    The pair OVERLAYS the actions rather than sitting in the
                    flex flow. In flow it took real width from the
                    min-w-0 text column, and at 390px arming it reflowed
                    the whole row (title 178px -> 116px, why-line 224px
                    -> 74px, height 139px -> 246px): the capture you are
                    deciding whether to delete rewrapped underneath the
                    decision. Absolute + its own background keeps the row
                    geometry byte-identical either way. The actions column is
                    as wide as the pair, so it never covers the note. */}
                <div className="relative flex min-h-9 flex-none items-center sm:min-w-[12.5rem] sm:justify-end">
                {confirming ? (
                  <div
                    data-testid="outbox-remove-confirm-bar"
                    className="absolute inset-y-0 right-0 z-10 flex items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-card px-2.5 text-[0.75rem] shadow-sm"
                  >
                    <span className="text-muted-foreground">Remove?</span>
                    <button
                      type="button"
                      data-testid="outbox-remove-cancel"
                      onClick={() => setConfirmRemoveId(null)}
                      className="rounded-md px-2 py-1 font-medium text-muted-foreground transition-colors hover:bg-muted"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      data-testid="outbox-remove-confirm"
                      onClick={() => void onRemove(save)}
                      className="rounded-md bg-destructive px-2 py-1 font-semibold text-destructive-foreground transition-opacity hover:opacity-90"
                    >
                      Remove
                    </button>
                  </div>
                ) : null}
                {/* While the confirm bar is up, the status and trash are
                    still rendered underneath it (that is what keeps the row's
                    geometry identical), so it must leave the tab order too —
                    otherwise a keyboard user tabs past Cancel and Remove onto
                    an invisible control and Enter appears to do nothing. */}
                <div className="flex flex-1 items-center justify-between gap-2 sm:flex-none" aria-hidden={confirming} inert={confirming ? true : undefined}>
                    <span
                      data-testid="outbox-status"
                      className={`inline-flex flex-none items-center gap-1 rounded-full px-2 py-0.5 text-[0.72rem] font-semibold ${badge.cls}`}
                    >
                      {badge.icon}
                      {badge.label}
                    </span>
                    <button
                      type="button"
                      aria-label="Remove from outbox"
                      title="Remove from outbox"
                      data-testid="outbox-remove"
                      onClick={() => setConfirmRemoveId(save.id)}
                      className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-destructive"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                </div>
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
