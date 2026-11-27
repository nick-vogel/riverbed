import { useEffect, useRef, useState } from 'react'

import type { RefreshOutcome } from '@/lib/newItemsProbe'
import type { ResolvedScope } from '@/lib/readScope'
import { asVoidHandler } from '@/lib/asVoidHandler'

// The client half of the new-items probe: a 2-minute poll that keeps running
// when you look away, accelerating to 3 seconds for a bounded window after a
// Refresh so the kick's outcome comes back while you are still looking at it.

/** Steady cadence. Matches Feedly's own, observed 2026-07-27. */
const STEADY_MS = 120_000
/** Cadence inside the post-kick window. */
const ACCEL_MS = 3_000
/** How long a single trigger keeps the fast cadence alive. */
const ACCEL_WINDOW_MS = 90_000

// Module-scoped rather than component state, because Phase 3 triggers this from
// the Refresh handler and a no-arg module function is the contract that costs it
// least. One reader per document, so one deadline is the right cardinality.
let accelUntil = 0

// The running loop registers a wake callback here.
//
// Without this the acceleration would not take effect for up to two minutes: the
// loop computes its delay when it SCHEDULES, so a trigger arriving while a
// 120-second timeout is already pending would be invisible until that timeout
// fired — by which point the window is nearly over. The deadline alone is not
// enough; the pending timer has to be interrupted.
let wake: (() => void) | null = null

/**
 * Enter (or extend) the accelerated polling window. Phase 3 calls this from the
 * Refresh handler, right after enqueuing the kick.
 *
 * **A repeat trigger EXTENDS from the new call** — `now + 90s`, not "90s from
 * the first one". So a second Refresh gets its outcome on the same budget as the
 * first. The bound this preserves is that a LOST kick cannot leave the client
 * polling fast forever: with no further triggers the window always closes 90
 * seconds after the last one, whether or not any job ever reports. It is NOT a
 * bound on total elapsed fast polling, and it deliberately does not de-duplicate
 * taps — sustained fast polling tracks sustained active use, and the probe is
 * the cheap endpoint by construction.
 */
export function accelerateProbe(): void {
  accelUntil = Date.now() + ACCEL_WINDOW_MS
  // Reschedule the in-flight wait against the new, shorter cadence.
  wake?.()
}

/**
 * The delay before the next probe.
 *
 * Exported for the gate to reason about, but the gate asserts against OBSERVED
 * wall-clock request timing and never imports these constants — a check that
 * reads the implementation's own value cannot fail.
 */
function probeDelayMs(now: number = Date.now()): number {
  return now < accelUntil ? ACCEL_MS : STEADY_MS
}

/** Test seam: the gate needs a clean slate between measurement windows. */
export function resetProbeAcceleration(): void {
  accelUntil = 0
  wake?.()
}

export type ProbeState = { hasNew: boolean; outcome: RefreshOutcome | null; outcomeJobId: string | null }

/** What the probe endpoint answers with, as far as this module cares. */
export type ProbeResponse = { hasNew?: boolean; outcome?: RefreshOutcome; outcomeJobId?: string }

/**
 * Fold one probe response into the dot's state.
 *
 * A pure function rather than four lines inside the fetch closure, because the
 * rule it encodes is a RACE and a race cannot be gated reliably from a browser:
 * the window it guards is the few hundred milliseconds between a Refresh tap and
 * the probe that was already in flight when the tap landed. A gate that tried to
 * hit it would pass most of the time whether the guard existed or not, which is
 * the vacuous-assertion failure this repo keeps re-finding. Here it is
 * deterministic.
 *
 * The rule: an answer about a cursor that has since been SUPERSEDED may not
 * raise the dot. `hasNew` means "something arrived after `issuedFor`", and once a
 * list read has advanced past `issuedFor` the user has already seen it — letting
 * that answer through puts the dot straight back after the read that cleared it,
 * which is the reappearance AC 10 forbids.
 *
 * It may not LOWER the dot either. A stale `hasNew: false` is equally about the
 * wrong question, and honouring it would clear a dot raised by a newer arrival.
 * So a superseded answer leaves `hasNew` exactly as it was.
 *
 * `outcome` is taken either way, because it is not cursor-derived: it reports a
 * kick, not an arrival, and delaying it a whole cadence for a reason that does
 * not apply to it would be a bug of its own.
 */
export function nextProbeState(
  prev: ProbeState,
  res: ProbeResponse,
  issuedFor: string | null,
  currentCursor: string | null,
): ProbeState {
  const superseded = issuedFor !== currentCursor
  return {
    hasNew: superseded ? prev.hasNew : Boolean(res.hasNew),
    outcome: res.outcome ?? null,
    // Carried through so the consumer can tell WHICH kick this describes. The
    // outcome row is permanent, so a status alone cannot distinguish "my kick
    // just finished" from "someone's kick finished at some point in the past".
    outcomeJobId: res.outcomeJobId ?? null,
  }
}

export function useNewItemsProbe(opts: {
  /** Server-issued, always. Null disables polling (unauthenticated / no bootstrap). */
  cursor: string | null
  /**
   * Server-issued alongside the cursor, and sent back with it unchanged. Null
   * means the issuing read's window held everything in scope. The two travel
   * together because they describe one read: see `listWindowFloor`.
   */
  windowFloor: string | null
  scope: ResolvedScope
}): ProbeState {
  const { cursor, windowFloor, scope } = opts
  const [state, setState] = useState<ProbeState>({ hasNew: false, outcome: null, outcomeJobId: null })

  // Refs so the polling loop always reads the CURRENT cursor and scope without
  // being torn down and rebuilt on every change. Restarting the loop on each
  // cursor change would reset the cadence, and since a list read changes the
  // cursor, every Refresh would silently cancel the acceleration it just asked
  // for.
  //
  // The scope is COPIED into its ref rather than aliased. The ref is read
  // asynchronously, inside a timer the caller's render cannot see, so holding
  // the caller's own object would let a later in-place edit of it change the
  // question a probe already scheduled is about to ask. Two primitives are
  // cheap to copy and the copy is the only thing that makes the ref's value a
  // snapshot of this render.
  const cursorRef = useRef(cursor)
  const floorRef = useRef(windowFloor)
  const scopeRef = useRef<ResolvedScope>({ feed: scope.feed, folder: scope.folder })
  cursorRef.current = cursor
  floorRef.current = windowFloor
  scopeRef.current = { feed: scope.feed, folder: scope.folder }

  // The dot clears the moment the list is re-read, and this is where that
  // happens: a list read is the one seam that issues a NEW cursor, so a changed
  // cursor IS "the user just read". `hasNew` was the answer about the previous
  // cursor and is stale by construction, so it goes to false without waiting for
  // the next probe to say so — otherwise the dot would sit there for up to a full
  // cadence after the tap that was supposed to dismiss it.
  //
  // Keyed on the cursor rather than fired unconditionally from the read, because
  // not every read issues a new question. A read superseded by a newer one
  // (`loadUnread` returns null on a fast scope switch) never applies its items and
  // never advances the cursor; clearing from the read itself would drop the dot on
  // the strength of a response that was discarded.
  //
  // **This comment used to justify itself with the opposite behaviour** — that an
  // arrival outside the list's `publishedAt` window does not advance the cursor,
  // so the dot should stay up for it. That was true of the deleted
  // `cursorFromItems` and false of `newestArrivalCursor`, which advances past such
  // an item; the dot then cleared for something the river never showed. The fix is
  // upstream, not here: the probe no longer RAISES the dot for an item outside the
  // window, so there is no longer a dot in that case to preserve. See
  // `listWindowFloor` in `@/lib/unreadSummary`.
  //
  // A scope change can move the cursor BACKWARDS (a narrow feed's newest
  // `createdAt` is older than the river's), which also clears. That is safe
  // rather than lossy because the probe's scope moves with it: the next probe
  // asks the narrower question against the narrower cursor.
  useEffect(() => {
    setState((prev) => (prev.hasNew ? { ...prev, hasNew: false } : prev))
  }, [cursor])

  useEffect(() => {
    if (!cursor) return

    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const probeOnce = async () => {
      const current = cursorRef.current
      if (!current) return
      const { feed: f, folder: d } = scopeRef.current
      const qs = new URLSearchParams({ cursor: current })
      // Sent only when the issuing read reported one. Omitted is meaningful to
      // the endpoint (the window held everything), so an absent floor must not
      // be sent as an empty string — that is a parse error, not "no floor".
      const floor = floorRef.current
      if (floor) qs.set('windowFloor', floor)
      if (f) qs.set('feed', f)
      else if (d) qs.set('folder', d)
      try {
        const res = await fetch(`/app-reader/probe?${qs.toString()}`, { credentials: 'include' })
        if (!res.ok || cancelled) return
        const json = (await res.json()) as ProbeResponse
        if (cancelled) return
        // `cursorRef.current` is read HERE, after the await, so it carries any
        // list read that landed while this probe was in flight. See
        // `nextProbeState` for what that comparison decides and why.
        setState((prev) => nextProbeState(prev, json, current, cursorRef.current))
      } catch {
        // A failed probe is not an error state worth surfacing: the dot is an
        // ambient hint, and the next tick retries. Showing a failure here would
        // be louder than the signal it decorates.
      }
    }

    // A self-scheduling timeout rather than setInterval, so the cadence can
    // change between ticks. setInterval fixes its period at creation, so
    // switching to the accelerated cadence would mean tearing the timer down and
    // rebuilding it — and the teardown races the trigger that asked for it.
    let lastRunAt = Date.now()
    const loop = () => {
      if (timer) clearTimeout(timer)
      // Schedule from the LAST run, not from now, so a reschedule cannot push
      // the next probe further away than the current cadence allows. Rescheduling
      // from `now` on every trigger would let repeated taps starve the poll.
      const due = lastRunAt + probeDelayMs()
      timer = setTimeout(
        asVoidHandler(async () => {
          if (cancelled) return
          lastRunAt = Date.now()
          await probeOnce()
          if (!cancelled) loop()
        }),
        Math.max(0, due - Date.now()),
      )
    }
    wake = () => {
      if (!cancelled) loop()
    }
    loop()

    // Polling CONTINUES while the tab is hidden — observed in Feedly with the
    // tab fully backgrounded — so the dot is already right when you return.
    // Browsers throttle background timers to roughly once a minute, which a
    // 2-minute cadence absorbs; the immediate check below covers a suspension
    // longer than that.
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || cancelled) return
      void probeOnce()
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
      wake = null
      document.removeEventListener('visibilitychange', onVisible)
    }
    // `cursor` is intentionally a trigger for STARTING the loop (null → non-null)
    // but not a reason to restart it; the ref carries later changes.
  }, [Boolean(cursor)])

  return state
}
