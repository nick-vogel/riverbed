import type { Payload } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { pollFeedsHandler } from './jobTasks'
import { runPollCycle } from './pollFeeds'

vi.mock('./pollFeeds', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./pollFeeds')>()),
  runPollCycle: vi.fn(),
}))

// WHAT THIS FILE GUARDS. `pollFeedsHandler` is the only writer of the
// `poll-outcomes` singleton, and the reader's new-items dot is suppressed for
// exactly as long as that row says `pending` against a live job. Every property
// asserted here is one the dot depends on: the write order, the terminal write
// existing on the throw path, the id on the row matching the id the cycle tagged
// its items with, the counts actually arriving, and the ownership check that
// stops a double-fired job's zombie copy from flipping the row while its owner
// is still running.
//
// `writePollOutcome` is NOT mocked. These tests drive the real upsert against a
// payload stand-in that APPLIES the writes, so every assertion below is made on
// the singleton ROW the probe would read, not on the call that produced it. The
// one exception is the explicit-null rule, which is a fact about the write.

/**
 * A complete `PollSummary` with SEVEN DISTINCT NONZERO counts.
 *
 * Distinct, so a write that transposed two of them fails. Nonzero, so a write
 * that dropped them and left the schema defaults fails — the counts are
 * schema-optional (`PollOutcomes.ts` explains why `required` cannot fit the
 * two-phase lifecycle), and this equality assertion is what stands in for the
 * `required` the collection could not use.
 */
const SUMMARY = {
  due: 11,
  fetched: 7,
  notModified: 5,
  failed: 3,
  throttled: 2,
  rateLimited: 13,
  newItems: 17,
}

const COUNT_KEYS = Object.keys(SUMMARY)

type JobRow = { id: string; processingToken?: string | null } | null

/**
 * A payload stand-in that both RECORDS the writes and APPLIES them.
 *
 * `find` returns the singleton row, which sends `writePollOutcome` down its
 * UPDATE branch, and `update` MERGES onto that row the way Payload's does. Most
 * assertions here therefore read `outcome()`, the row an operator and the
 * reader's probe would actually see. `writes` remains for the one rule that is
 * about the write ITSELF rather than the row: the explicit nulls, which a merged
 * row cannot tell apart from an omission when the row was already clean.
 *
 * `findByID` EXISTS ONLY WHEN A ROW IS SUPPLIED. With no row, the stand-in has no
 * `findByID` at all, so any implementation that read the job row unconditionally
 * throws `payload.findByID is not a function` rather than passing quietly.
 *
 * WHAT THIS CANNOT OBSERVE. No test database, so the merge is a MODEL of Mongo's.
 * No gate reads the row's status and counts. By hand: run a cycle through
 * `GET /api/payload-jobs/run` and read the `poll-outcomes` row.
 */
const mkPayload = (jobRow?: { row: JobRow }) => {
  const writes: Array<Record<string, unknown>> = []
  const findByIDCalls: Array<Record<string, unknown>> = []
  let outcome: Record<string, unknown> = { id: 'poll-outcome-1' }

  const base = {
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    find: async () => ({ docs: [outcome], totalDocs: 1 }),
    update: async ({ collection, id, data }: { collection: string; id: string | number; data: Record<string, unknown> }) => {
      writes.push({ collection, id, ...data })
      if (collection === 'poll-outcomes') outcome = { ...outcome, ...data }
      return { id }
    },
    create: async ({ collection, data }: { collection: string; data: Record<string, unknown> }) => {
      writes.push({ collection, id: 'created', ...data })
      if (collection === 'poll-outcomes') outcome = { id: 'created', ...data }
      return { id: 'created' }
    },
  }

  const payload = jobRow
    ? {
        ...base,
        findByID: async (args: Record<string, unknown>) => {
          findByIDCalls.push(args)
          // PAYLOAD'S REAL BEHAVIOUR, reproduced: `findByID` throws `NotFound` on a
          // missing document unless `disableErrors` is set
          // (`payload/dist/collections/operations/findByID.js`). An implementation
          // that omitted the flag would therefore throw INSIDE the handler's own
          // cycle-failure `try` and record `failed` for a cycle that succeeded.
          if (jobRow.row === null && args.disableErrors !== true) {
            throw new Error('NotFound: payload-jobs row does not exist')
          }
          return jobRow.row
        },
      }
    : base

  return { payload: payload as unknown as Payload, writes, findByIDCalls, outcome: () => outcome }
}

const pollWrites = (writes: Array<Record<string, unknown>>) =>
  writes.filter((w) => w.collection === 'poll-outcomes')

beforeEach(() => {
  vi.mocked(runPollCycle).mockReset().mockResolvedValue(SUMMARY)
})

describe('pollFeedsHandler poll-outcomes writes', () => {
  it('has the row reading pending WHILE the cycle runs, and terminal once it returns', async () => {
    const { payload, outcome } = mkPayload()
    let rowWhenTheCycleStarted: Record<string, unknown> = {}
    vi.mocked(runPollCycle).mockImplementationOnce(async () => {
      rowWhenTheCycleStarted = { ...outcome() }
      return SUMMARY
    })

    await pollFeedsHandler({ input: {}, job: { id: 'job-42' } as never, req: { payload } as never })

    // The suppression window opens before the cycle can persist anything. A
    // handler that wrote `pending` after `runPollCycle` returned would leave the
    // cycle's own arrivals un-suppressed for the whole cycle. Read as the ROW the
    // probe would have seen at that moment, not as the write that produced it.
    expect(rowWhenTheCycleStarted).toMatchObject({ status: 'pending', jobId: 'job-42' })
    expect(outcome()).toMatchObject({ status: 'ok', jobId: 'job-42' })
  })

  it('stamps startedAt on the row before the cycle runs', async () => {
    const { payload, outcome } = mkPayload()
    let startedAtWhenTheCycleStarted: unknown
    vi.mocked(runPollCycle).mockImplementationOnce(async () => {
      startedAtWhenTheCycleStarted = outcome().startedAt
      return SUMMARY
    })

    await pollFeedsHandler({ input: {}, job: { id: 'job-42' } as never, req: { payload } as never })

    expect(typeof startedAtWhenTheCycleStarted).toBe('string')
    expect(Number.isNaN(Date.parse(String(startedAtWhenTheCycleStarted)))).toBe(false)
  })

  it('leaves on the singleton the SAME job id it passes into runPollCycle', async () => {
    const { payload, outcome } = mkPayload()

    await pollFeedsHandler({ input: {}, job: { id: 'job-42' } as never, req: { payload } as never })

    // IDENTITY BETWEEN A ROW AND A COLLABORATOR ARGUMENT, which is what the rule
    // is: the id passed to `runPollCycle` tags every item the cycle persists, and
    // the id on the row is what the probe excludes on. If they diverge the
    // exclusion matches nothing. The tagging half happens inside `runPollCycle`,
    // which is stubbed, so that half can only be read off the call.
    const [, passedJobId] = vi.mocked(runPollCycle).mock.calls[0]
    expect(passedJobId).toBe('job-42')
    expect(outcome().jobId).toBe(passedJobId)
  })

  it('leaves EXACTLY the summary counts on the row', async () => {
    const { payload, outcome } = mkPayload()

    await pollFeedsHandler({ input: {}, job: { id: 'job-42' } as never, req: { payload } as never })

    expect(outcome()).toMatchObject({ status: 'ok', jobId: 'job-42', ...SUMMARY })
  })

  it('leaves the row at failed when the cycle THROWS, and still rethrows', async () => {
    // Without the terminal write the row stays `pending` forever, and the dot is
    // suppressed until the probe's liveness guard notices the job row is gone.
    const { payload, outcome } = mkPayload()
    vi.mocked(runPollCycle).mockRejectedValueOnce(new Error('boom'))

    await expect(
      pollFeedsHandler({ input: {}, job: { id: 'job-43' } as never, req: { payload } as never }),
    ).rejects.toThrow('boom')

    expect(outcome()).toMatchObject({ status: 'failed', jobId: 'job-43' })
  })

  it('CLEARS every count on the thrown-failed path, with an explicit null', async () => {
    const { payload, writes } = mkPayload()
    vi.mocked(runPollCycle).mockRejectedValueOnce(new Error('boom'))

    await expect(
      pollFeedsHandler({ input: {}, job: { id: 'job-43' } as never, req: { payload } as never }),
    ).rejects.toThrow('boom')

    // No count is the honest answer when no summary exists, and zeros would read
    // as a finished-empty cycle. But OMITTING the keys does not produce "no
    // count": `payload.update` by id is a partial merge and the row is a
    // singleton shared across cycles, so an omitted key leaves the PREVIOUS
    // cycle's number sitting under this cycle's `failed`. `writePollOutcome`
    // sends explicit nulls, which is what actually clears the field.
    // `src/lib/pollOutcome.test.ts` proves the merged row.
    const failed = pollWrites(writes)[1]
    for (const key of COUNT_KEYS) expect(failed).toHaveProperty(key, null)
  })
})

describe('pollFeedsHandler terminal-write ownership check', () => {
  it('does not read the job row at all when the job carries no processingToken', async () => {
    const { payload, outcome, findByIDCalls } = mkPayload({ row: { id: 'job-42', processingToken: 'tok-owner' } })

    await pollFeedsHandler({ input: {}, job: { id: 'job-42' } as never, req: { payload } as never })

    // Branch 1: no token in hand means nothing to compare, so the read would buy
    // nothing. `src/lib/jobTasks.test.ts` depends on this — its stand-in has no
    // `findByID` at all. The read's ABSENCE is the rule here, and an absence has
    // no return value to observe; the row assertion beside it states that the
    // terminal still lands.
    expect(findByIDCalls).toEqual([])
    expect(outcome()).toMatchObject({ status: 'ok' })
  })

  it('writes the terminal when the row token MATCHES the job token', async () => {
    const { payload, outcome } = mkPayload({ row: { id: 'job-42', processingToken: 'tok-owner' } })

    await pollFeedsHandler({
      input: {},
      job: { id: 'job-42', processingToken: 'tok-owner' } as never,
      req: { payload } as never,
    })

    expect(outcome()).toMatchObject({ status: 'ok', jobId: 'job-42' })
  })

  it('writes the terminal when the row carries no token of its own', async () => {
    // Fail-open: a released row proves nothing about a competing claim, and a
    // false write costs one premature un-suppression while a false skip can
    // suppress the dot until the liveness guard fires.
    const { payload, outcome } = mkPayload({ row: { id: 'job-42', processingToken: null } })

    await pollFeedsHandler({
      input: {},
      job: { id: 'job-42', processingToken: 'tok-owner' } as never,
      req: { payload } as never,
    })

    expect(outcome()).toMatchObject({ status: 'ok' })
  })

  it('SKIPS the ok write, but still runs the cycle and returns its summary, when the token DIFFERS', async () => {
    const { payload, outcome } = mkPayload({ row: { id: 'job-42', processingToken: 'tok-other-runner' } })

    const result = await pollFeedsHandler({
      input: {},
      job: { id: 'job-42', processingToken: 'tok-zombie' } as never,
      req: { payload } as never,
    })

    // The guard skips the WRITE, never the cycle: the zombie's fetches and items
    // are wanted, and the owning invocation writes the terminal when it finishes.
    expect(vi.mocked(runPollCycle)).toHaveBeenCalledTimes(1)
    expect(result).toEqual({ output: SUMMARY })
    expect(outcome()).toMatchObject({ status: 'pending' })
  })

  it('SKIPS the failed write on the throw path when the token DIFFERS, and still rethrows', async () => {
    const { payload, outcome } = mkPayload({ row: { id: 'job-42', processingToken: 'tok-other-runner' } })
    vi.mocked(runPollCycle).mockRejectedValueOnce(new Error('boom'))

    await expect(
      pollFeedsHandler({
        input: {},
        job: { id: 'job-42', processingToken: 'tok-zombie' } as never,
        req: { payload } as never,
      }),
    ).rejects.toThrow('boom')

    // A zombie must not report `failed` for a cycle whose owner is still running.
    expect(outcome()).toMatchObject({ status: 'pending' })
  })

  it('writes the terminal when the job row is GONE, and reads it with disableErrors', async () => {
    // THE GUARD'S OWN SCENARIO, not a hypothetical: `deleteJobOnComplete` defaults
    // to true, so the owner copy finishing normally is what deletes the row this
    // read lands on. The stand-in throws unless `disableErrors: true` is passed,
    // so an implementation that omitted the flag records `failed` here for a cycle
    // that resolved, and fails this test.
    const { payload, outcome, findByIDCalls } = mkPayload({ row: null })

    await pollFeedsHandler({
      input: {},
      job: { id: 'job-42', processingToken: 'tok-zombie' } as never,
      req: { payload } as never,
    })

    expect(findByIDCalls[0]).toMatchObject({ disableErrors: true })
    expect(outcome()).toMatchObject({ status: 'ok' })
  })
})
