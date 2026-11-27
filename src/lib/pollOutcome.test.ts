import type { Payload } from 'payload'
import { describe, expect, it } from 'vitest'

import { readPollOutcome, writePollOutcome } from './pollOutcome'

// The `poll-outcomes` singleton is an UPSERT, never an append: one row for the
// whole installation, written by the scheduled poll job at cycle start and again
// when the cycle settles. Three properties are worth a test each.
//
// 1. It stays at ONE ROW. An append would grow without bound and, worse, would
//    make "the current cycle" ambiguous for the reader's new-items probe, which
//    reads exactly one row and trusts it.
// 2. The find-then-create race does not fail the JOB. Two cycles that start
//    together on a fresh install both find nothing and both create; the loser's
//    duplicate-key error is harmless in itself, but an uncaught throw inside the
//    handler marks the whole poll cycle failed.
// 3. A terminal write only lands on a row its OWN cycle owns. The row is shared
//    across cycles, so a zombie invocation that outlived its lease would
//    otherwise stamp `ok` over the live cycle's `pending` row and light the dot
//    per feed for the rest of that cycle.
//
// EVERY test below asserts on THE ROW an operator would read after the write,
// never on the argument handed to `payload.update`. That distinction is not
// cosmetic here: `payload.update` by id is a PARTIAL MERGE, so an argument can
// be entirely correct while the resulting row is wrong. The count-clearing
// defect further down this file was exactly that, and it survived two review
// rounds behind argument-shaped assertions.
//
// WHAT THIS FILE CANNOT OBSERVE. This repository has no test database, so
// nothing here runs against Mongo. `mkPayload` below is a MODEL of Payload's
// write semantics (merge on update, append on create, duplicate key on a second
// create), not Payload's own adapter: if the model and Mongo disagree, this file
// is green and production is wrong. The end-to-end proof that a real cycle
// leaves a real row an operator can read is `scripts/gate-poll.mjs`, which runs
// the job against the lane's database. Run that for any change to the upsert,
// not this file alone.

const CYCLE_1_COUNTS = { due: 5, fetched: 4, notModified: 3, failed: 2, throttled: 1, rateLimited: 6, newItems: 12 }
const COUNT_KEYS = Object.keys(CYCLE_1_COUNTS)
const ALL_COUNTS_NULL = Object.fromEntries(COUNT_KEYS.map((k) => [k, null]))

const countsOn = (row: Record<string, unknown> | undefined) =>
  Object.fromEntries(COUNT_KEYS.map((k) => [k, row?.[k]]))

// Mongo's duplicate-key shape, which is what the losing writer of the race
// actually receives.
const duplicateKeyError = () => Object.assign(new Error('E11000 duplicate key error collection'), { code: 11000 })

/**
 * A payload stand-in that keeps a real COLLECTION of rows with MONGO'S
 * SEMANTICS.
 *
 * `create` appends a row, so a second row is visible to the assertions rather
 * than hidden. `update` applies the write ON TOP of the stored row rather than
 * replacing it, which is what `payload.update` by id does: a key the write omits
 * keeps its old value, and a key the write sets to `null` is cleared. `find`
 * returns what the collection currently holds, so a sequence of writes can be
 * driven through the real `writePollOutcome` and the result inspected.
 *
 * `createRace` models the other writer: the first `create` fails with the given
 * error, and the competing row (if any) is in the collection by the time the
 * re-read runs, which is what a lost duplicate-key race looks like from here.
 */
const mkPayload = (
  opts: {
    rows?: Array<Record<string, unknown>>
    createRace?: { winner?: Record<string, unknown>; error: Error }
  } = {},
) => {
  const rows: Array<Record<string, unknown>> = [...(opts.rows ?? [])]
  const finds: Array<Record<string, unknown>> = []
  const writes: Array<{ op: 'create' | 'update'; data: Record<string, unknown> }> = []
  let creates = 0

  const payload = {
    find: async (args: Record<string, unknown>) => {
      finds.push(args)
      const limit = typeof args.limit === 'number' ? args.limit : rows.length
      return { docs: rows.slice(0, limit) }
    },
    create: async ({ data }: { data: Record<string, unknown> }) => {
      creates += 1
      if (opts.createRace && creates === 1) {
        if (opts.createRace.winner) rows.push(opts.createRace.winner)
        throw opts.createRace.error
      }
      const row = { id: `row-${rows.length + 1}`, ...data }
      writes.push({ op: 'create', data })
      rows.push(row)
      return row
    },
    update: async ({ id, data }: { id: string; data: Record<string, unknown> }) => {
      const index = rows.findIndex((row) => row.id === id)
      if (index === -1) throw new Error(`update of a row that does not exist: ${String(id)}`)
      writes.push({ op: 'update', data })
      rows[index] = { ...rows[index], ...data }
      return rows[index]
    },
  } as unknown as Payload

  return { payload, writes, finds, rows: () => rows, row: () => rows[0] }
}

describe('writePollOutcome', () => {
  it('leaves ONE row carrying the write when the collection is empty', async () => {
    const { payload, rows } = mkPayload({ rows: [] })
    await writePollOutcome(payload, { status: 'pending', jobId: 'job-1', startedAt: '2026-08-23T10:00:00.000Z' })

    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toMatchObject({
      status: 'pending',
      jobId: 'job-1',
      startedAt: '2026-08-23T10:00:00.000Z',
    })
  })

  it('leaves a startedAt on the row when the write that created it carried none', async () => {
    // `startedAt` is required on the collection, and a TERMINAL write carries
    // only the status, the id and the counts. Reaching the create branch with
    // one means the row was deleted mid-cycle; without this the write would be
    // rejected by validation and the job would fail on its way out.
    const { payload, row } = mkPayload({ rows: [] })
    await writePollOutcome(payload, { status: 'ok', jobId: 'job-1', due: 3 })

    const startedAt = row()?.startedAt
    expect(typeof startedAt).toBe('string')
    expect(Number.isNaN(Date.parse(String(startedAt)))).toBe(false)
  })

  it('leaves the collection at ONE row, updated in place, when a row already exists', async () => {
    // The property that keeps the collection at one row.
    const { payload, rows } = mkPayload({ rows: [{ id: 'row-1', status: 'pending', jobId: 'job-1' }] })
    await writePollOutcome(payload, { status: 'ok', jobId: 'job-1', due: 4, fetched: 3, newItems: 7 })

    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toMatchObject({
      id: 'row-1',
      status: 'ok',
      jobId: 'job-1',
      due: 4,
      fetched: 3,
      newItems: 7,
    })
  })

  it('lets a PENDING write take the row from a different job: that IS the handover', async () => {
    // The ownership guard below must not apply to `pending`. A new cycle claims
    // the singleton by writing `pending`, so guarding it would freeze the row on
    // the first cycle that ever ran and no later cycle could report anything.
    const { payload, rows } = mkPayload({ rows: [{ id: 'row-1', status: 'ok', jobId: 'job-OLD' }] })
    await writePollOutcome(payload, { status: 'pending', jobId: 'job-NEW', startedAt: '2026-08-23T11:00:00.000Z' })

    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toMatchObject({ id: 'row-1', status: 'pending', jobId: 'job-NEW' })
  })

  it('DROPS a terminal write from a zombie cycle that no longer owns the row', async () => {
    // The regression. Job J loses its lease, a later run re-claims and completes
    // J, and J's `payload-jobs` row is deleted (`deleteJobOnComplete` defaults
    // true). Cron then queues N, which stamps `pending{jobId: N}` and starts
    // crawling. J's zombie invocation finally finishes; its claim check reads a
    // deleted job row and fails open, so the only thing standing between its
    // stale terminal and N's live row is this guard. Without it, `liveCycleJobId`
    // reads `ok` for N and the per-feed dot flickers for the rest of N's run.
    const { payload, rows } = mkPayload({ rows: [{ id: 'row-1', status: 'pending', jobId: 'job-N' }] })
    await writePollOutcome(payload, { status: 'ok', jobId: 'job-J', due: 9, fetched: 9, newItems: 42 })

    expect(rows()).toEqual([{ id: 'row-1', status: 'pending', jobId: 'job-N' }])
  })

  it('still writes a terminal result when the row is a row this job owns', async () => {
    // The normal path, stated on its own so the guard cannot be tightened into
    // dropping the write every cycle actually needs to make.
    const { payload, row } = mkPayload({ rows: [{ id: 'row-1', status: 'pending', jobId: 'job-MINE' }] })
    await writePollOutcome(payload, { status: 'failed', jobId: 'job-MINE', due: 2, fetched: 1 })

    expect(row()).toMatchObject({ id: 'row-1', status: 'failed', jobId: 'job-MINE', due: 2, fetched: 1 })
  })

  it('does not let a row with NO job id block a terminal write', async () => {
    // An operator-edited or pre-`jobId` row names no owner. There is nobody to
    // protect, so the guard must stay out of the way rather than wedge the row.
    const { payload, row } = mkPayload({ rows: [{ id: 'row-1', status: 'pending' }] })
    await writePollOutcome(payload, { status: 'ok', jobId: 'job-1', due: 1 })

    expect(row()).toMatchObject({ id: 'row-1', status: 'ok', jobId: 'job-1', due: 1 })
  })

  it('falls through to an UPDATE of the winner row when the create loses a duplicate-key race', async () => {
    // The loser of find-then-create. Its error must not escape: it would mark
    // the poll cycle failed over a row the winner already wrote correctly.
    const { payload, rows } = mkPayload({
      rows: [],
      createRace: {
        winner: { id: 'row-winner', status: 'pending', jobId: 'job-WINNER' },
        error: duplicateKeyError(),
      },
    })

    await expect(
      writePollOutcome(payload, { status: 'pending', jobId: 'job-LOSER', startedAt: '2026-08-23T12:00:00.000Z' }),
    ).resolves.toBeUndefined()

    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toMatchObject({ id: 'row-winner', status: 'pending', jobId: 'job-LOSER' })
  })

  it('DROPS a zombie terminal write that loses the create race to another cycle', async () => {
    // The same regression as `DROPS a terminal write from a zombie cycle`, but
    // down the FALLBACK path, which the update path's test cannot reach.
    //
    // The row is deleted mid-cycle (an operator wipe, or a fresh install). Cycle
    // N is now live and racing to write its own `pending{jobId: N}`. Zombie cycle
    // J finally reaches its terminal write, finds NO row, tries to create, and
    // loses the duplicate-key race to N. The re-read then hands it N's live row.
    // Without the guard on THIS branch, J stamps `ok{J}` over `pending{N}` and
    // round 1's exact defect is back through the one door nothing else watches.
    const { payload, rows } = mkPayload({
      rows: [],
      createRace: {
        winner: { id: 'poll-outcome-1', status: 'pending', jobId: 'job-N' },
        error: duplicateKeyError(),
      },
    })

    await expect(
      writePollOutcome(payload, { status: 'ok', jobId: 'job-J', due: 9, fetched: 9, newItems: 42 }),
    ).resolves.toBeUndefined()

    expect(rows()).toEqual([{ id: 'poll-outcome-1', status: 'pending', jobId: 'job-N' }])
  })

  it('RETHROWS a create failure that was not a race, leaving no row behind', async () => {
    // If the re-read still finds nothing, the create failed for a real reason
    // (validation, a dead connection) and swallowing it would hide it.
    const { payload, rows } = mkPayload({ rows: [], createRace: { error: new Error('connection refused') } })

    await expect(
      writePollOutcome(payload, { status: 'pending', jobId: 'job-1', startedAt: '2026-08-23T12:00:00.000Z' }),
    ).rejects.toThrow('connection refused')

    expect(rows()).toEqual([])
  })
})

// THE SEVEN COUNTS MUST BE CLEARED, NOT OMITTED, ON A NON-`ok` WRITE.
//
// An omitted key does not clear the field, so on the singleton the PREVIOUS
// cycle's counts stayed on the row underneath the new cycle's status. Verified
// against the real mongoose adapter. The merge semantics in `mkPayload` are what
// let these read the row rather than the call.
describe('writePollOutcome count clearing', () => {
  it('CLEARS the previous cycle counts on a PENDING write, in the argument AND on the row', async () => {
    // US-8: "verify from the database when a cycle last finished and what it
    // found". Cycle 1 finishes with 12 new items; cycle 2 starts. Without the
    // explicit nulls the operator reads `pending` beside `newItems: 12` and
    // concludes the RUNNING cycle already found 12 items, on every cycle from the
    // second onward.
    const { payload, writes, row } = mkPayload()

    await writePollOutcome(payload, { status: 'pending', jobId: 'cycle-1', startedAt: '2026-08-23T10:00:00.000Z' })
    await writePollOutcome(payload, { status: 'ok', jobId: 'cycle-1', ...CYCLE_1_COUNTS })
    expect(countsOn(row())).toEqual(CYCLE_1_COUNTS)

    await writePollOutcome(payload, { status: 'pending', jobId: 'cycle-2', startedAt: '2026-08-23T11:00:00.000Z' })

    // The argument: every count present and explicitly null. `toHaveProperty`
    // rather than a match on values, because an ABSENT key is the whole defect
    // and an absent key still satisfies "not equal to 12".
    const pendingWrite = writes[writes.length - 1].data
    for (const key of COUNT_KEYS) expect(pendingWrite).toHaveProperty(key, null)

    // The row, which is the assertion the argument-only tests could not make.
    expect(countsOn(row())).toEqual(ALL_COUNTS_NULL)
    expect(row()).toMatchObject({ status: 'pending', jobId: 'cycle-2' })
  })

  it('CLEARS stale counts on a thrown-FAILED write, in the argument AND on the row', async () => {
    // Seeded in exactly the shape the defect produced: cycle 2 is `pending` with
    // cycle 1's counts still on the row. A `failed` write that omits its counts
    // publishes them as cycle 2's failure report.
    const { payload, writes, row } = mkPayload({
      rows: [
        {
          id: 'row-1',
          status: 'pending',
          jobId: 'cycle-2',
          startedAt: '2026-08-23T11:00:00.000Z',
          ...CYCLE_1_COUNTS,
        },
      ],
    })

    await writePollOutcome(payload, { status: 'failed', jobId: 'cycle-2' })

    const failedWrite = writes[writes.length - 1].data
    for (const key of COUNT_KEYS) expect(failedWrite).toHaveProperty(key, null)
    expect(countsOn(row())).toEqual(ALL_COUNTS_NULL)
    expect(row()).toMatchObject({ status: 'failed', jobId: 'cycle-2' })
  })

  it('clears the counts on the CREATE path too, so a first-ever pending row carries nulls', async () => {
    // The create branch takes the same merged write. Nothing to clear on a fresh
    // row, but the field must not be left to a future partial merge either.
    const { payload, writes, row } = mkPayload()

    await writePollOutcome(payload, { status: 'pending', jobId: 'cycle-1', startedAt: '2026-08-23T10:00:00.000Z' })

    expect(writes[0].op).toBe('create')
    for (const key of COUNT_KEYS) expect(writes[0].data).toHaveProperty(key, null)
    expect(countsOn(row())).toEqual(ALL_COUNTS_NULL)
  })

  it('does NOT null anything on an ok write: the terminal counts are the whole point', async () => {
    // The over-correction. Clearing on every status would erase the report the
    // singleton exists to carry.
    const { payload, row } = mkPayload()

    await writePollOutcome(payload, { status: 'ok', jobId: 'cycle-1', ...CYCLE_1_COUNTS })

    expect(row()).toMatchObject({ status: 'ok', jobId: 'cycle-1', ...CYCLE_1_COUNTS })
    expect(countsOn(row())).toEqual(CYCLE_1_COUNTS)
  })

  it('leaves a count an ok write did not mention alone, rather than nulling it', async () => {
    // The `ok` exemption stated where it is actually load-bearing. A full `ok`
    // write, which is the only one any caller makes today, mentions all seven
    // counts and so cannot tell "the exemption is gone" apart from "the caller's
    // own values won". A PARTIAL `ok` write can: with the exemption the
    // unmentioned counts survive the merge, without it they arrive as nulls.
    const { payload, row } = mkPayload({
      rows: [{ id: 'row-1', status: 'pending', jobId: 'cycle-1', startedAt: '2026-08-23T10:00:00.000Z', newItems: 12 }],
    })

    await writePollOutcome(payload, { status: 'ok', jobId: 'cycle-1', due: 5 })

    expect(row()).toMatchObject({ status: 'ok', due: 5, newItems: 12 })
  })

  it('KEEPS a count a non-ok caller provided, and clears only the rest', async () => {
    // No caller reports partial counts on a non-`ok` status today. The clearing
    // must not be the reason one never can: a caller's own value wins.
    const { payload, row } = mkPayload({
      rows: [
        {
          id: 'row-1',
          status: 'pending',
          jobId: 'cycle-2',
          startedAt: '2026-08-23T11:00:00.000Z',
          ...CYCLE_1_COUNTS,
        },
      ],
    })

    await writePollOutcome(payload, { status: 'failed', jobId: 'cycle-2', due: 9, fetched: 0 })

    expect(countsOn(row())).toEqual({
      ...ALL_COUNTS_NULL,
      due: 9,
      fetched: 0,
    })
  })
})

describe('readPollOutcome', () => {
  it('returns the status and the job id of the single row', async () => {
    const { payload } = mkPayload({ rows: [{ id: 'row-1', status: 'pending', jobId: 'job-1' }] })
    expect(await readPollOutcome(payload)).toEqual({ status: 'pending', jobId: 'job-1' })
  })

  it('normalises a missing job id to null rather than undefined', async () => {
    const { payload } = mkPayload({ rows: [{ id: 'row-1', status: 'ok' }] })
    expect(await readPollOutcome(payload)).toEqual({ status: 'ok', jobId: null })
  })

  it('returns null when no cycle has ever run', async () => {
    const { payload } = mkPayload({ rows: [] })
    expect(await readPollOutcome(payload)).toBeNull()
  })

  it('fetches only status and jobId, leaving the seven counts unread on the hot path', async () => {
    // A PROJECTION IS NOT OBSERVABLE IN THE RETURN VALUE: `readPollOutcome`
    // returns the same two fields whether or not it asks Mongo to send the other
    // seven, so this is the one rule in this file that can only be stated about
    // the query. The rule is a cost rule, not a correctness one: the reader's
    // new-items probe calls this on every poll and the counts are an operator
    // record. Key ORDER inside the projection is not asserted, because no rule
    // cares about it.
    const { payload, finds } = mkPayload({ rows: [{ id: 'row-1', status: 'ok', jobId: 'job-1' }] })
    await readPollOutcome(payload)

    expect(finds[0]).toMatchObject({
      collection: 'poll-outcomes',
      limit: 1,
      depth: 0,
      overrideAccess: true,
      select: { status: true, jobId: true },
    })
    expect(Object.keys((finds[0] as { select: Record<string, unknown> }).select).sort()).toEqual(['jobId', 'status'])
  })
})
