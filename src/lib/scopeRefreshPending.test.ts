import type { Payload } from 'payload'
import { describe, expect, it } from 'vitest'

import { readPendingKick } from './scopeRefresh'

// Reusing an in-flight kick instead of stacking a second one.
//
// WHY THIS MATTERS. Two concurrent kicks fight over the single per-user
// `refresh-outcomes` row: whichever finishes first writes its terminal, then the
// slower sibling overwrites it with its own. A client waiting on the loser's job
// id then never sees a matching outcome, so a failure it should have rendered is
// silently lost. Since Phase E only failure renders, the symptom is silence
// rather than a stuck label — which is harder to notice, not easier.
// The Refresh button re-enables as soon as the sub-second READ completes, well
// before the kick's job does, so an ordinary double-tap reaches this.
//
// The subtle half is the STALE pending row: `deleteJobOnComplete` removes a job
// on success, so a `pending` outcome with no job behind it means the writer died
// between enqueue and completion. Treating that as "outstanding" would block the
// user's refreshes forever — a worse failure than the duplicate kick it avoids.
//
// WHAT THIS CANNOT OBSERVE. The payload double below is a MODEL of the
// `refresh-outcomes` row and the job behind it, not either of them: this
// repository has no test database, so nothing here proves two real kicks race the
// way this file says they do. `node scripts/gate-kick-quiet.mjs` is the covering
// step: it drives repeated kicks against the real server.

const mkPayload = (opts: {
  row?: { jobId?: string | null; status?: string } | null
  job?: { completedAt?: string | null; hasError?: boolean; input?: Record<string, unknown> } | null
  jobThrows?: boolean
}) =>
  ({
    find: async () => ({ docs: opts.row ? [opts.row] : [] }),
    findByID: async () => {
      if (opts.jobThrows) throw new Error('not found')
      return opts.job
    },
  }) as unknown as Payload

describe('readPendingKick', () => {
  it('reports the in-flight job when a pending row has a live job behind it', async () => {
    const payload = mkPayload({ row: { jobId: 'job-1', status: 'pending' }, job: { completedAt: null } })
    expect(await readPendingKick(payload, 'u1')).toBe('job-1')
  })

  it('reports nothing when the user has no pending row at all', async () => {
    expect(await readPendingKick(mkPayload({ row: null }), 'u1')).toBeNull()
  })

  it('reports nothing when the pending row carries no job id', async () => {
    const payload = mkPayload({ row: { jobId: null, status: 'pending' }, job: { completedAt: null } })
    expect(await readPendingKick(payload, 'u1')).toBeNull()
  })

  it('reports nothing when the job behind a pending row is GONE', async () => {
    // The stale case. `deleteJobOnComplete` removes the row on success, so a
    // pending outcome with no job means nothing will ever write that outcome.
    // Returning a job id here would wedge every future refresh for this user.
    const payload = mkPayload({ row: { jobId: 'job-2', status: 'pending' }, jobThrows: true })
    expect(await readPendingKick(payload, 'u1')).toBeNull()
  })

  it('reports nothing when the job behind a pending row has already completed', async () => {
    const payload = mkPayload({
      row: { jobId: 'job-3', status: 'pending' },
      job: { completedAt: '2026-07-30T12:00:00.000Z' },
    })
    expect(await readPendingKick(payload, 'u1')).toBeNull()
  })

  it('reports nothing when the job behind a pending row has permanently FAILED', async () => {
    // The permanent-wedge case, and the reason it is worth its own clause: a
    // failed job is `{hasError: true, completedAt: null}` with no live lease.
    // Payload's runner skips `hasError` jobs, and the processing lease only
    // makes an ABANDONED job selectable again, never a failed one, so NOTHING in
    // the system ever resolves it.
    // Treating it as in-flight makes every future kick reuse the dead id and the
    // user silently never refreshes again — worse than the clobber this reuse
    // logic exists to prevent.
    const payload = mkPayload({
      row: { jobId: 'job-4', status: 'pending' },
      job: { completedAt: null, hasError: true },
    })
    expect(await readPendingKick(payload, 'u1')).toBeNull()
  })

  it('reuses a WIDER in-flight kick for a narrower request', async () => {
    const payload = mkPayload({ row: { jobId: 'job-5', status: 'pending' }, job: { completedAt: null, input: {} } })
    expect(await readPendingKick(payload, 'u1', { feed: 'feed-a' })).toBe('job-5')
  })

  it('does NOT reuse a narrower in-flight kick for a wider request', async () => {
    // Otherwise a single-feed refresh already running swallows an all-feeds tap:
    // the other feeds are never fetched and the user is told it succeeded.
    const payload = mkPayload({
      row: { jobId: 'job-6', status: 'pending' },
      job: { completedAt: null, input: { feed: 'feed-a' } },
    })
    expect(await readPendingKick(payload, 'u1', {})).toBeNull()
  })

  it('does NOT reuse an in-flight kick scoped to a DIFFERENT feed', async () => {
    const payload = mkPayload({
      row: { jobId: 'job-7', status: 'pending' },
      job: { completedAt: null, input: { feed: 'feed-a' } },
    })
    expect(await readPendingKick(payload, 'u1', { feed: 'feed-b' })).toBeNull()
  })
})

// Ownership on the terminal write.
//
// The outcome row is one-per-user, so two concurrent kicks share it. Without an
// ownership guard the FINISHING ORDER decides the contents: the first job writes
// its terminal, the slower sibling overwrites it, and a client waiting on the
// first sees an id that never matches again — measured live before this guard
// existed, where the awaited job's outcome was clobbered and never observed.
//
// Ownership is taken by the `pending` write at enqueue, so the latest kick owns
// the row. That is deliberately the one a client is waiting on.
/**
 * A one-row `refresh-outcomes` collection that APPLIES its writes, merging the
 * way Payload's `update` by id does. Every assertion below therefore reads the
 * row the CLIENT polls, which is the thing the ownership rule protects.
 *
 * WHAT THIS CANNOT OBSERVE. No test database, so this is a MODEL of Payload's
 * write semantics. `scripts/gate-refresh.mjs` is the end-to-end proof.
 */
const mkWriteHarness = (existing: Record<string, unknown> | null) => {
  let row = existing ? { ...existing } : null
  const payload = {
    find: async () => ({ docs: row ? [row] : [] }),
    update: async ({ data }: { data: Record<string, unknown> }) => {
      row = { ...row, ...data }
      return row
    },
    create: async ({ data }: { data: Record<string, unknown> }) => {
      row = { id: 'row-1', ...data }
      return row
    },
  } as unknown as Payload
  return { payload, row: () => row }
}

describe('writeRefreshOutcome ownership', () => {
  it('leaves the row reporting our terminal when the row is already ours', async () => {
    const { writeRefreshOutcome } = await import('./scopeRefresh')
    const { payload, row } = mkWriteHarness({ id: 'row-1', user: 'u1', status: 'pending', jobId: 'job-1' })

    await writeRefreshOutcome(payload, 'u1', 'ok', 'job-1')

    expect(row()).toMatchObject({ user: 'u1', status: 'ok', jobId: 'job-1' })
  })

  it('leaves a row owned by a DIFFERENT job exactly as it was', async () => {
    // The sibling case. Its fetched items are already persisted; only its report
    // is dropped, and the owner's report is the one the user is waiting for.
    const { writeRefreshOutcome } = await import('./scopeRefresh')
    const seeded = { id: 'row-1', user: 'u1', status: 'pending', jobId: 'job-OTHER' }
    const { payload, row } = mkWriteHarness(seeded)

    await writeRefreshOutcome(payload, 'u1', 'failed', 'job-1')

    expect(row()).toEqual(seeded)
  })

  it('lets a pending write TAKE ownership of the row regardless of who held it', async () => {
    // The enqueue write is the ownership transfer, so it must not be guarded —
    // otherwise the first kick of a session would own the row forever and no
    // later kick could ever report.
    const { writeRefreshOutcome } = await import('./scopeRefresh')
    const { payload, row } = mkWriteHarness({ id: 'row-1', user: 'u1', status: 'ok', jobId: 'job-OTHER' })

    await writeRefreshOutcome(payload, 'u1', 'pending', 'job-NEW')

    expect(row()).toMatchObject({ status: 'pending', jobId: 'job-NEW' })
  })

  it('creates the row for a user who has never refreshed', async () => {
    // The other branch of the upsert. Without it the first kick of a new account
    // reports nothing at all and the client waits out its poll.
    const { writeRefreshOutcome } = await import('./scopeRefresh')
    const { payload, row } = mkWriteHarness(null)

    await writeRefreshOutcome(payload, 'u1', 'pending', 'job-1')

    expect(row()).toMatchObject({ user: 'u1', status: 'pending', jobId: 'job-1' })
  })
})
