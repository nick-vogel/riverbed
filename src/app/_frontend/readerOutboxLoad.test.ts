import { describe, expect, it } from 'vitest'

import type { OutboxSave } from './reader/adapter'
import {
  reconcileInFlightRows,
  runOutboxLoad,
  type InFlightSaveEntry,
  type OutboxLoadDeps,
} from './readerOutboxLoad'

// RVBD-31. `loadOutbox` runs from three overlapping places (the mount/view
// effect, the 4-second poll, and the save's own un-awaited call) and nothing
// orders their responses, so a slow early refetch can land after a fast later
// one.
//
// `scripts/gate-optimistic-save.mjs` CAN reach this window in a browser: it
// routes `**/app-reader/outbox`, parks a nominated refetch and releases it after
// a later one, on a context with `serviceWorkers: 'block'`. So these tests are
// not here because the gate is impossible. They are here because the gate arms
// two arranged orderings per run (Case E(3) and Case E(5)), while this function
// has more distinguishable outcomes per response than that: painted, superseded
// with a newer paint behind it, superseded with nothing behind it, the fetch
// rejecting, and our own handler throwing. The review found a wrong answer in
// four of them. A pure function gives every one an oracle, and the gate then
// checks that the wiring reaches the real badge.

const row = (id: string): OutboxSave => ({
  id,
  itemId: `item-${id}`,
  title: `Title ${id}`,
  why: 'because',
  status: 'pending',
  savedAt: '2026-08-30T10:00:00.000Z',
  feedTitle: 'A feed',
})

/** A refetch whose resolution the test controls, one deferred per call. */
function deferredFetch() {
  const gates: Array<{ resolve: (rows: OutboxSave[]) => void; reject: () => void }> = []
  const fetch = () =>
    new Promise<{ items: OutboxSave[] }>((resolve, reject) => {
      gates.push({ resolve: (rows) => resolve({ items: rows }), reject: () => reject(new Error('offline')) })
    })
  return { fetch, gates }
}

type Recorded = {
  applied: OutboxSave[][]
  reconciled: Array<{ ids: string[]; dispatchedAt: number; mayClear: boolean }>
  /** One entry per response, in arrival order. RVBD #141's report axis. */
  reports: Array<'ok' | 'failed'>
}

function harness(fetch: OutboxLoadDeps['fetch']) {
  const seqRef = { current: 0 }
  const appliedSeqRef = { current: 0 }
  const log: Recorded = { applied: [], reconciled: [], reports: [] }
  const deps: OutboxLoadDeps = {
    fetch,
    seqRef,
    appliedSeqRef,
    getRetrying: () => new Set<string>(),
    applyRows: (rows) => log.applied.push(rows),
    reconcile: (rows, dispatchedAt, mayClear) =>
      log.reconciled.push({ ids: rows.map((r) => r.id), dispatchedAt, mayClear }),
    onReadSucceeded: () => log.reports.push('ok'),
    onReadFailed: () => log.reports.push('failed'),
  }
  return { deps, seqRef, appliedSeqRef, log }
}

describe('runOutboxLoad', () => {
  it('does NOT let a superseded response overwrite the newer list', async () => {
    const { fetch, gates } = deferredFetch()
    const { deps, log } = harness(fetch)

    const first = runOutboxLoad(deps)
    const second = runOutboxLoad(deps)

    // The later refetch answers first, then the earlier one lands with the list
    // as it was before. Unguarded, that second landing repaints the view with
    // rows the user has already watched leave it.
    gates[1].resolve([row('new')])
    await second
    gates[0].resolve([row('old')])
    await first

    expect(log.applied.map((rows) => rows.map((r) => r.id))).toEqual([['new']])
  })

  it('still calls reconcile from a superseded response, with mayClear false', async () => {
    // Both halves matter. The call must happen, because skipping it is how the
    // badge once stuck one high. It must pass false, because clearing on rows
    // that were never painted is how the badge dips.
    const { fetch, gates } = deferredFetch()
    const { deps, log } = harness(fetch)

    const first = runOutboxLoad(deps)
    const second = runOutboxLoad(deps)
    gates[1].resolve([row('new')])
    await second
    gates[0].resolve([row('old')])
    await first

    expect(log.reconciled).toEqual([
      { ids: ['new'], dispatchedAt: 2, mayClear: true },
      { ids: ['old'], dispatchedAt: 1, mayClear: false },
    ])
  })

  it('applies the newest response when the answers arrive in dispatch order', async () => {
    const { fetch, gates } = deferredFetch()
    const { deps, log } = harness(fetch)

    const first = runOutboxLoad(deps)
    gates[0].resolve([row('a')])
    await first
    const second = runOutboxLoad(deps)
    gates[1].resolve([row('b')])
    await second

    expect(log.applied.map((rows) => rows.map((r) => r.id))).toEqual([['a'], ['b']])
  })

  it('reconciles on a rejected refetch, clears NOTHING, and answers false', async () => {
    // Clearing on rows the server never sent is the unsoundness `mayClear`
    // exists to remove, and a failed read sends none. The entry is not stranded:
    // the next ordinary load clears it through clause 2.
    const { deps, log } = harness(() => Promise.reject(new Error('offline')))
    await expect(runOutboxLoad(deps)).resolves.toBe(false)
    expect(log.applied).toEqual([])
    expect(log.reconciled).toEqual([{ ids: [], dispatchedAt: 1, mayClear: false }])
  })

  it('reports a failed read exactly once per failure, and never reports a success for it', async () => {
    const { deps, log } = harness(() => Promise.reject(new Error('offline')))
    await runOutboxLoad(deps)
    expect(log.reports).toEqual(['failed'])
  })

  it('reports the READ succeeding even when the response is superseded and paints nothing', async () => {
    // The report axis is about the SERVER, not about the screen. A superseded
    // response still proves the outage is over, and `reader.tsx` resets its
    // report-once flag on exactly this signal. Reporting only painted responses
    // would leave the flag set through a whole recovery, so the next real
    // failure would stay silent.
    const { fetch, gates } = deferredFetch()
    const { deps, log } = harness(fetch)
    const first = runOutboxLoad(deps)
    const second = runOutboxLoad(deps)
    gates[1].resolve([row('new')])
    await second
    gates[0].resolve([row('old')])
    await first
    expect(log.reports).toEqual(['ok', 'ok'])
  })

  it('does NOT report a failure when our own handler throws, because that is no evidence about the server', async () => {
    const reports: string[] = []
    const answer = await runOutboxLoad({
      fetch: () => Promise.resolve({ items: [row('a')] }),
      seqRef: { current: 0 },
      appliedSeqRef: { current: 0 },
      getRetrying: () => new Set<string>(),
      applyRows: () => {
        throw new TypeError('applyRows blew up')
      },
      reconcile: () => {},
      onReadSucceeded: () => reports.push('ok'),
      onReadFailed: () => reports.push('failed'),
    })
    expect(answer).toBe(false)
    // The read itself DID succeed, so the success half still reports: the flag
    // must clear, or a bug of ours would silence the next genuine outage.
    expect(reports).toEqual(['ok'])
  })

  it('leaves the clear to the newer load when a SUPERSEDED refetch rejects', async () => {
    const { fetch, gates } = deferredFetch()
    const { deps, log } = harness(fetch)
    const first = runOutboxLoad(deps)
    const second = runOutboxLoad(deps)
    gates[0].reject()
    await first
    gates[1].resolve([])
    await second
    expect(log.reconciled[0]).toEqual({ ids: [], dispatchedAt: 1, mayClear: false })
  })

  it('answers FALSE for a superseded response whose newer load painted nothing', async () => {
    // The review's repro. The poll supersedes Undo's own reload and then fails,
    // so no response painted, yet the older load reported success and Undo said
    // "Restored" over a list that does not show the row.
    const { fetch, gates } = deferredFetch()
    const { deps } = harness(fetch)
    const undoLoad = runOutboxLoad(deps)
    const poll = runOutboxLoad(deps)

    gates[1].reject()
    await expect(poll).resolves.toBe(false)
    gates[0].resolve([row('restored')])
    await expect(undoLoad).resolves.toBe(false)
  })

  it('answers true for a superseded response once a newer load HAS painted', async () => {
    const { fetch, gates } = deferredFetch()
    const { deps } = harness(fetch)
    const first = runOutboxLoad(deps)
    const second = runOutboxLoad(deps)
    gates[1].resolve([row('restored')])
    await expect(second).resolves.toBe(true)
    gates[0].resolve([])
    await expect(first).resolves.toBe(true)
  })

  it('treats a non-array items as empty rather than throwing on it', async () => {
    // A 4xx or 5xx error page can still parse as JSON. `?? []` accepts whatever
    // `items` then holds and the row map throws on it, which is the defect the
    // test below describes from the other end.
    const { deps, log } = harness(() => Promise.resolve({ items: 'go away' } as never))
    await expect(runOutboxLoad(deps)).resolves.toBe(true)
    expect(log.applied).toEqual([[]])
  })

  it('does NOT clear the badge when our own handler throws', async () => {
    // A throw inside the success handler is no evidence about the server, so it
    // must not reach the rejection handler and clear an entry on rows the
    // server never sent. It answers false, and reconciles nothing at all.
    const seqRef = { current: 0 }
    const reconciled: number[] = []
    const answer = await runOutboxLoad({
      fetch: () => Promise.resolve({ items: [row('a')] }),
      seqRef,
      appliedSeqRef: { current: 0 },
      getRetrying: () => new Set<string>(),
      applyRows: () => {
        throw new TypeError('applyRows blew up')
      },
      reconcile: (_rows, dispatchedAt) => reconciled.push(dispatchedAt),
      onReadSucceeded: () => {},
      onReadFailed: () => {},
    })
    expect(answer).toBe(false)
    expect(reconciled).toEqual([])
  })

  it('marks retrying rows syncing, reading the set at RESPONSE time', async () => {
    const { fetch, gates } = deferredFetch()
    const retrying = new Set<string>()
    const applied: OutboxSave[][] = []
    const run = runOutboxLoad({
      fetch,
      seqRef: { current: 0 },
      appliedSeqRef: { current: 0 },
      getRetrying: () => retrying,
      applyRows: (rows) => applied.push(rows),
      reconcile: () => {},
      onReadSucceeded: () => {},
      onReadFailed: () => {},
    })
    // Added AFTER dispatch, the way `retrySave` holds an id across its own
    // request. A dispatch-time read would miss it.
    retrying.add('a')
    gates[0].resolve([row('a'), row('b')])
    await run
    expect(applied[0].map((r) => r.status)).toEqual(['syncing', 'pending'])
  })
})

describe('reconcileInFlightRows', () => {
  const settled = (serverId: string | null, clearFromSeq: number): Map<string, InFlightSaveEntry> =>
    new Map([['pending-save-1', { serverId, clearFromSeq }]])

  it('clears an entry whose save appeared in a painted refetch', () => {
    expect(reconcileInFlightRows(settled('s1', 9), [row('s1')], 10, true).size).toBe(0)
  })

  it('clears an entry from a painted refetch dispatched after the save settled', () => {
    // The drained capture: it will never appear, so appearance alone would leave
    // the badge permanently high.
    expect(reconcileInFlightRows(settled('s1', 9), [], 10, true).size).toBe(0)
  })

  it('does NOT clear on rows that were never painted', () => {
    // The badge dip. The save's own reload is superseded by the poll the Outbox
    // view starts, so its rows are dropped, but the entry used to clear anyway
    // and the count went N+1, N, N+1 in front of the user.
    const prev = settled('s1', 9)
    const next = reconcileInFlightRows(prev, [row('s1')], 10, false)
    expect(next).toBe(prev)
    expect(next.size).toBe(1)
  })

  it('does not clear an entry still waiting on its own response', () => {
    const prev = new Map([['pending-save-1', { serverId: null, clearFromSeq: null }]])
    expect(reconcileInFlightRows(prev, [], 10, true)).toBe(prev)
  })

  it('returns the same map when nothing changed, so React skips the render', () => {
    const prev = settled('s1', 20)
    expect(reconcileInFlightRows(prev, [], 10, true)).toBe(prev)
  })
})
