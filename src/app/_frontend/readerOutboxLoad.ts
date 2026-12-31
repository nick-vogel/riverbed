// The outbox refetch's concurrency rule (RVBD-31), and the in-flight badge
// arithmetic that hangs off it, kept free of React so both have an oracle.
// `readerReload.ts` and `readerSelectionAdvance.ts` exist for the same
// reason and their headers state it: the rule is small and it is a race, so a
// deterministic test is worth more here than any number of samples.
//
// ⚠ It lives here, outside `reader/`, deliberately. That directory's contract is
// that everything in it is shared by both routes, and `reader-modules.json`
// enforces it through two clauses that cannot both hold for a reader-only
// module: AC 1(b) wants a manifest entry for every non-test file under `reader/`,
// and AC 26(a) wants every manifest module to be reachable from `demo.tsx`.
// `/demo` runs its own outbox load off an in-memory fixture, so it does not
// import this. See `readerSelectionAdvance.ts` for the same decision in full.
//
// `reader.tsx` owns the state, the refs and the call sites; this owns the two
// decisions: which response may write the list, and which may clear a badge
// entry.
//
// Two claims in the first version of this file were wrong, and they were the two
// that asserted something did NOT matter: that a superseded response could
// safely answer true, and that it could safely clear a badge entry. Both are
// answered explicitly below, and both have a test named after the failure.

import type { OutboxSave } from './reader/adapter'

/**
 * One optimistically counted save. `serverId` is null until its own response
 * lands, and `clearFromSeq` is null until then too: it is the value of the
 * fetch counter at the moment the response settled, which is what makes the
 * dispatch-order rule below expressible.
 */
export type InFlightSaveEntry = { serverId: string | null; clearFromSeq: number | null }

/**
 * Which counted saves survive one outbox response. Returns `prev` itself when
 * nothing changed, so React skips the render.
 *
 * Two clear clauses, and both are needed:
 *
 *   1. A row with this save's id appeared in the refetch. The list the user is
 *      looking at now counts it, so counting it twice would double the badge.
 *   2. A refetch dispatched after the save's response settled came back without
 *      it. The outbox holds only unsynced saves, so a capture a bridge client
 *      drains before the refetch lands never appears in it at all, and an
 *      appearance-only rule would leave the badge permanently high with no
 *      recovery short of a reload.
 *
 * ⚠ Dispatched after, not settled after, and the difference is the whole clause.
 * `loadOutbox` runs from three overlapping places (the mount/view effect, the
 * 4-second poll, and the save's own un-awaited call), so a poll that started
 * before the response can finish after it while still carrying outbox state from
 * before the save existed server-side. Clearing on that would drop the badge by
 * one until the next poll.
 *
 * `mayClear` is the third input and it is the RVBD-31 review's finding. Both
 * clauses above reason about "the list the user is looking at", so both are
 * unsound for a response whose rows were never painted. A superseded response
 * passes false and clears nothing; the newer load that overtook it clears from
 * its own greater dispatch number when it paints. Since RVBD #141 there is no
 * case at all that passes true without painting: the failed read was the last
 * one, and `runOutboxLoad`'s rejection handler carries why it lost it.
 */
export function reconcileInFlightRows(
  prev: Map<string, InFlightSaveEntry>,
  rows: readonly OutboxSave[],
  dispatchedAt: number,
  mayClear: boolean,
): Map<string, InFlightSaveEntry> {
  if (prev.size === 0 || !mayClear) return prev
  const present = new Set(rows.map((o) => o.id))
  let changed = false
  const next = new Map(prev)
  for (const [token, entry] of prev) {
    // Still waiting on its own response: neither clause can apply yet.
    if (entry.clearFromSeq === null) continue
    const appeared = entry.serverId !== null && present.has(entry.serverId)
    const startedAfter = dispatchedAt > entry.clearFromSeq
    if (appeared || startedAfter) {
      next.delete(token)
      changed = true
    }
  }
  return changed ? next : prev
}

/** Everything the load needs from `reader.tsx`, passed rather than closed over. */
export type OutboxLoadDeps = {
  /** The refetch itself. `fetchOutbox` on `/reader`; a stub in the test. */
  fetch: () => Promise<{ items?: OutboxSave[] } | null | undefined>
  /**
   * AC 15's clock, owned by the caller so `settleInFlightSave` can read the same
   * counter. Bumped here as this load's first synchronous act.
   */
  seqRef: { current: number }
  /**
   * The dispatch number of the response the list currently shows, updated here
   * on every paint. Starts at 0, which no dispatch ever uses.
   */
  appliedSeqRef: { current: number }
  /**
   * The ids currently showing the transient 'syncing' state, read at response
   * time rather than at dispatch: `retrySave` clears its id while the refetch is
   * in flight, and a dispatch-time read would repaint the row it just settled.
   */
  getRetrying: () => ReadonlySet<string>
  /** `setOutbox`. Called only by the newest load in flight. */
  applyRows: (rows: OutboxSave[]) => void
  /** `reconcileInFlightSaves`. Called on every response, painted or not, but a
   * response that did not paint passes `mayClear: false` and clears nothing. */
  reconcile: (rows: OutboxSave[], dispatchedAt: number, mayClear: boolean) => void
  /**
   * The read reached the server and came back as JSON (RVBD #141).
   *
   * ⚠ ABOUT THE SERVER, NOT ABOUT THE SCREEN, so a SUPERSEDED response reports
   * it too. `reader.tsx` resets its report-once flag here, and a flag that
   * cleared only on a painted response would stay set through a whole recovery.
   * The next genuine outage would then go unreported.
   */
  onReadSucceeded: () => void
  /**
   * The read failed: a non-2xx, a body that is not JSON, or no answer at all
   * (RVBD #141).
   *
   * ⚠ NOT called when OUR OWN handler throws. That is no evidence about the
   * server, and the reader would be telling the user their outbox is stale on
   * the strength of a bug in the row mapping.
   */
  onReadFailed: (err: unknown) => void
}

/**
 * One outbox refetch.
 *
 * ⚠ THE LIST WRITE IS GUARDED AND THE RECONCILE CALL IS NOT. `loadOutbox` runs
 * from three overlapping places and nothing orders their responses, so a slow
 * early response can land after a fast later one; unguarded, it repaints the
 * list with rows the user has already watched leave it. The guard is the one
 * `loadUnread` uses, applied to the counter this load already owned. The
 * reconcile still runs on every response, painted or not, because skipping the
 * call outright is how the badge once stuck one high; what a response that did
 * not paint passes instead is `mayClear: false`, so the call happens and clears
 * nothing.
 *
 * Resolves true when the list in front of the user reflects this load, false
 * otherwise; it never rejects, on any of its three paths. `removeSave`'s Undo is
 * the only caller that reads the answer, and it decides between "Restored" and
 * "Restored. Refresh to see it." A superseded response answers true only if a
 * load at least as new has already painted. It is deliberately conservative: a
 * newer load that is still in flight may yet fail, and an earlier draft of this
 * function returned a flat true, which told the user their capture was back
 * while the list in front of them did not show it.
 *
 * The three paths are: the response arrived, the READ failed, or our own
 * handler threw. NONE of them clears a badge entry without painting, since
 * RVBD #141 took that away from the middle one; the handlers carry the reason.
 * Collapsing the last two is what the review found: see the handlers.
 *
 * The middle path is also the only one that REPORTS. A failed read is the user's
 * business, because the rows in front of them are now stale and nothing on the
 * screen would otherwise say so; a throw of ours is a developer's business and
 * says nothing about the server.
 */
export function runOutboxLoad(deps: OutboxLoadDeps): Promise<boolean> {
  const dispatchedAt = (deps.seqRef.current += 1)
  return deps.fetch().then(
    (j) => {
      // FIRST, and before anything that can throw: the read itself succeeded,
      // whatever this handler goes on to make of the body. See `onReadSucceeded`
      // for why a superseded response still reports it.
      deps.onReadSucceeded()
      // ⚠ An ARRAY check, not `?? []`. A 4xx or 5xx error page can still parse
      // as JSON, and `items` is then whatever that body carries. `?? []` accepts
      // it, and the `.map` below throws on it, which is not the failure it looks
      // like: see the rejection handler for what that throw used to be mistaken
      // for.
      const next: OutboxSave[] = Array.isArray(j?.items) ? j.items : []
      const painted = dispatchedAt === deps.seqRef.current
      if (painted) {
        const syncing = deps.getRetrying()
        deps.applyRows(syncing.size === 0 ? next : next.map((o) => (syncing.has(o.id) ? { ...o, status: 'syncing' } : o)))
        deps.appliedSeqRef.current = dispatchedAt
      }
      deps.reconcile(next, dispatchedAt, painted)
      return deps.appliedSeqRef.current >= dispatchedAt
    },
    // ⚠ THE SECOND ARGUMENT TO `then`, NOT A TRAILING `.catch`, and the two are
    // not interchangeable here. A trailing `.catch` also catches everything the
    // success handler above throws, and it would then clear a badge entry on
    // fabricated empty rows the server never sent, on the strength of an error
    // that was ours. This handler sees the FETCH failing and nothing else.
    //
    // ⚠ A FAILED READ CLEARS NOTHING, `mayClear: false`, even while it is the
    // newest load (RVBD #141).
    //
    // The trade is "a badge one high until the next load" against "one low until
    // the next load", and right after a save the server accepted, one high is
    // the truthful value. Neither is permanent: the next ordinary load clears
    // the entry through clause 2, and an ordinary load comes on mount, on a
    // change to the Outbox view, and on the 4-second poll.
    //
    // It is also the rule the rest of the function already follows. `mayClear`
    // exists because both clear clauses reason about "the list the user is
    // looking at", and both are unsound for a response whose rows were never
    // painted. A failed read paints nothing, so it is entitled to neither.
    (err) => {
      deps.onReadFailed(err)
      deps.reconcile([], dispatchedAt, false)
      return false
    },
  )
  // Our own bug, then: `applyRows` or `reconcile` threw, or the response had a
  // shape the array check above did not save us from. It answers false, because
  // nothing was painted, and it clears NOTHING, because a throw here is no
  // evidence about the server at all. Resolving rather than rejecting keeps the
  // contract the three un-awaited call sites rely on.
  .catch(() => false)
}
