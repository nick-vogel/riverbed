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
 * The seven counts, as an EXHAUSTIVE registry rather than a loose array.
 *
 * `Record<CountField, true>` is what makes this drift-proof in the same way
 * `PollOutcomeWrite` is: add a count to `PollOutcomes.ts`, regenerate the types,
 * and `tsc` fails HERE until the new field is listed, instead of the clearing
 * below silently skipping it forever.
 */
const COUNT_FIELDS: Record<CountField, true> = {
  due: true,
  fetched: true,
  notModified: true,
  failed: true,
  throttled: true,
  rateLimited: true,
  newItems: true,
}

/**
 * Counts to send as EXPLICIT NULL on a non-`ok` write.
 *
 * `payload.update` by id is a PARTIAL MERGE, so omitting a key does not clear
 * the field — it leaves whatever the previous cycle wrote. The row is a
 * singleton shared across cycles, so from the second cycle onward "no counts on
 * this write" meant "cycle N-1's counts, still sitting there under cycle N's
 * status". An operator reading the row mid-cycle saw `pending` next to a real
 * `newItems` and read it as work the RUNNING cycle had already found; a cycle
 * that then threw published the previous cycle's numbers as its failure report.
 * That is strictly worse than the all-zero row the schema refuses to default to:
 * zeros read as "finished, found nothing", stale counts read as fresh data.
 *
 * Sending `null` actually clears the field in Mongo, which is what makes the
 * collection's "absent counts are meaningful" contract true as shipped.
 *
 * Only counts the caller did NOT provide are cleared, so a future caller that
 * legitimately reports partial counts alongside a non-`ok` status still wins.
 * No caller does that today (`pollFeedsHandler` sends counts on `ok` only), and
 * this deliberately does not encode that as an assumption.
 */
const clearedCounts = (data: PollOutcomeWrite): Partial<Record<CountField, null>> => {
  if (data.status === 'ok') return {}
  const cleared: Partial<Record<CountField, null>> = {}
  for (const field of Object.keys(COUNT_FIELDS) as CountField[]) {
    if (data[field] === undefined) cleared[field] = null
  }
  return cleared
}

/**
 * The `poll-outcomes` singleton, upserted.
 *
 * This is `writeRefreshOutcome`'s shape from `scopeRefresh.ts`, including its
 * ownership guard. That guard is per-user there because the refresh row is
 * one-per-user; here the row is one per INSTALLATION and is shared across
 * CYCLES instead, so the same clobber is available along a different axis. See
 * `ownedByAnotherCycle` below.
 *
 * UPSERT, NEVER APPEND. Growth is bounded at one row by construction, which is
 * also why the row needs no index and no `where` clause: `limit: 1` on a
 * one-row collection IS the keyed lookup.
 */
export const writePollOutcome = async (payload: Payload, data: PollOutcomeWrite): Promise<void> => {
  // Every write goes out through THIS, never through the caller's raw `data`, so
  // no caller has to remember that an omitted count is a stale count. See
  // `clearedCounts`.
  const write: PollOutcomeWrite = { ...data, ...clearedCounts(data) }

  const findExisting = async () =>
    (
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
  const ownedByAnotherCycle = (row?: { jobId?: string | null }) =>
    data.status !== 'pending' && !!data.jobId && !!row?.jobId && row.jobId !== data.jobId

  const existing = await findExisting()
  if (ownedByAnotherCycle(existing)) return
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

  // Find-then-create is a race, and unlike the per-user row this one is shared
  // by every writer in the installation. Two cycles that start together on a
  // fresh install both find nothing and both create, and the loser's
  // duplicate-key error would surface as a FAILED JOB rather than as the
  // harmless collision it is. Catch it and fall through to an update: by then
  // the winner's row exists, so there is one to update.
  try {
    await payload.create({ collection: 'poll-outcomes', data: createData, overrideAccess: true })
  } catch (err) {
    const raced = await findExisting()
    if (!raced) throw err
    // Same ownership rule as above. The row the winner just created can belong
    // to a different cycle, and a terminal write has no business landing on it.
    if (ownedByAnotherCycle(raced)) return
    await payload.update({ collection: 'poll-outcomes', id: raced.id, data: write, overrideAccess: true })
  }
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
