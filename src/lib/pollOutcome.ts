import type { Payload } from 'payload'

import type { PollOutcome } from '@/payload-types'

/**
 * What a caller may write onto the singleton.
 *
 * Derived from the GENERATED collection type rather than restated, for the same
 * reason `newItemsProbe`'s `RefreshOutcome` is: a hand-written union or a
 * hand-listed set of counts drifts silently when `PollOutcomes.ts` gains a
 * field, and `tsc` stays green while the write drops it.
 *
 * `status` is the only member that is always present. `startedAt` rides the
 * `pending` write and the seven counts ride the `ok` write, so both are optional
 * here even though `startedAt` is required on the collection — see
 * `writePollOutcome`'s create branch for how that is reconciled.
 */
type PollOutcomeWrite = Partial<Omit<PollOutcome, 'id' | 'status' | 'createdAt' | 'updatedAt'>> & {
  status: PollOutcome['status']
}

/** Everything on the row that is a COUNT: the whole doc minus its identity, lifecycle, and authorship fields. */
type CountField = Exclude<
  keyof PollOutcome,
  'id' | 'status' | 'jobId' | 'startedAt' | 'createdAt' | 'updatedAt' | 'createdBy' | 'updatedBy'
>

/**
 * The seven counts as EXPLICIT NULLS, sent on every non-`ok` write.
 *
 * `payload.update` by id is a PARTIAL MERGE, so omitting a key does not clear
 * the field: it leaves whatever the previous cycle wrote. The row is shared
 * across cycles, so without this an operator reading it mid-cycle would see
 * `pending` next to the previous cycle's counts, and a cycle that threw would
 * publish those counts as its failure report. `null` clears the field in Mongo.
 *
 * `Record<CountField, null>` keeps the list complete: add a count to
 * `PollOutcomes.ts`, regenerate the types, and `tsc` fails HERE until the new
 * field is listed.
 */
const NO_COUNTS: Record<CountField, null> = {
  due: null,
  fetched: null,
  notModified: null,
  failed: null,
  throttled: null,
  rateLimited: null,
  newItems: null,
}

/**
 * The `poll-outcomes` singleton, upserted.
 *
 * This is `writeRefreshOutcome`'s shape from `scopeRefresh.ts`, including its
 * ownership guard. That guard is per-user there because the refresh row is
 * one-per-user; here the row is one per INSTALLATION and is shared across
 * CYCLES instead, so the same clobber is available along a different axis. See
 * the ownership check below.
 *
 * UPSERT, NEVER APPEND. The row needs no `where` clause: `limit: 1` on a one-row
 * collection IS the keyed lookup. There is no unique key behind that, so two
 * first-ever cycles that start together would each create a row. Every read and
 * every later write takes the same one.
 */
export const writePollOutcome = async (payload: Payload, data: PollOutcomeWrite): Promise<void> => {
  // Every write goes out through THIS, never through the caller's raw `data`, so
  // no caller has to remember that an omitted count is a stale count. See
  // `NO_COUNTS`.
  const write: PollOutcomeWrite = { ...(data.status === 'ok' ? {} : NO_COUNTS), ...data }

  const existing = (
    await payload.find({
      collection: 'poll-outcomes',
      limit: 1,
      depth: 0,
      pagination: false,
      overrideAccess: true,
    })
  ).docs[0]

  /**
   * OWNERSHIP: a terminal result may only be written by the cycle that
   * currently OWNS the row.
   *
   * The caller's own check (`stillOwnsTheClaim` in `jobTasks.ts`) asks a
   * different question: "do I still hold the claim on MY job row". It cannot
   * answer this one, and it deliberately fails open when its job row is gone,
   * which is the ROUTINE case because `deleteJobOnComplete` defaults true.
   *
   * The failure that closes: job J loses its lease mid-cycle, a later cron run
   * re-claims and completes J, and J's job row is deleted. The next cron queues
   * a fresh job N, which stamps `pending{jobId: N}` and starts crawling. Only
   * then does J's original, zombie invocation finish. Its claim check reads a
   * deleted row and fails open, so it writes its stale terminal onto N's live
   * `pending` row. `liveCycleJobId` in `newItemsProbe.ts` then reads `ok` for
   * what it believes is N, drops the item exclusion, and the per-feed dot
   * flickers for the whole of N's run — the exact defect this phase removes.
   *
   * The stale write is dropped silently. Nothing is lost: the items that cycle
   * fetched are already persisted, and only its report goes, in favour of the
   * report belonging to the cycle that is actually running.
   *
   * `pending` writes deliberately skip this: that IS the ownership transfer.
   */
  if (data.status !== 'pending' && data.jobId && existing?.jobId && existing.jobId !== data.jobId) return
  if (existing) {
    await payload.update({ collection: 'poll-outcomes', id: existing.id, data: write, overrideAccess: true })
    return
  }

  // `startedAt` is required on the collection but optional on a write, because a
  // terminal write carries only the status, the job id and the counts. On the
  // UPDATE path that is fine — the `pending` write already stamped it. On this
  // path there is no row to have stamped it, so a terminal write that arrives
  // first (the row was deleted mid-cycle, or an operator wiped the collection)
  // would be rejected by validation. Now is the closest honest answer available.
  const createData = { ...write, startedAt: data.startedAt ?? new Date().toISOString() }

  await payload.create({ collection: 'poll-outcomes', data: createData, overrideAccess: true })
}

/**
 * The singleton's status and the id of the cycle it reports on.
 *
 * `jobId` travels WITH the status and is load-bearing, not diagnostic: the row
 * is upserted and therefore survives forever after the first cycle, so a status
 * alone cannot tell a live `pending` cycle from a stale one. The id is what
 * makes "is this row about a job that is still running" answerable, and it is
 * also the key the item exclusion matches against.
 *
 * Nothing else on the row is selected. The seven counts are an operator record,
 * and the probe that consumes this runs on the reader's hot path.
 */
export const readPollOutcome = async (
  payload: Payload,
): Promise<{ status: PollOutcome['status']; jobId: string | null } | null> => {
  const rows = await payload.find({
    collection: 'poll-outcomes',
    limit: 1,
    depth: 0,
    pagination: false,
    select: { status: true, jobId: true },
    overrideAccess: true,
  })
  const doc = rows.docs[0]
  return doc ? { status: doc.status, jobId: doc.jobId ?? null } : null
}
