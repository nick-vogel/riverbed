import type { Payload } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { importOpmlHandler, pollFeedsHandler, scopeRefreshHandler } from './jobTasks'
import { runOpmlImport } from './opml'
import { runPollCycle } from './pollFeeds'
import { runScopeRefresh } from './scopeRefresh'

vi.mock('./opml', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./opml')>()),
  runOpmlImport: vi.fn(async () => {}),
}))
// `runScopeRefresh` is stubbed because it is the long task, not the behaviour
// under test. `writeRefreshOutcome` is deliberately NOT stubbed: it is the only
// thing that leaves a trace of the handler's decision, so letting the real one
// run against the row store below turns "the handler wrote the outcome" from an
// assertion about a call into an assertion about the row the UI polls.
vi.mock('./scopeRefresh', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./scopeRefresh')>()),
  runScopeRefresh: vi.fn(async () => ({ status: 'ok', feeds: 0, newItems: 0 })),
}))
vi.mock('./pollFeeds', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./pollFeeds')>()),
  runPollCycle: vi.fn(async () => ({ feeds: 0 })),
}))

// WHAT THIS FILE USED TO GUARD. Each handler used to build a heartbeat and hand
// it to its long-running function, and these tests proved the beat reached the
// job row — because a handler that silently passed `null` typechecked, passed
// the whole suite, and produced a DOUBLE EXECUTION in production. Payload
// `4.0.0-canary.27` extends its own processing lease from inside the runner, so
// there is no beat to wire and no way to forget it.
//
// What is left is the property that survives: each handler must reach its
// underlying function with the right arguments. That was never the point of
// these tests, but it was always half of what they measured, and it is the half
// a refactor can still break.

/**
 * A payload stand-in holding real ROWS per collection, so a handler's decision
 * can be read back as the document an operator or the UI would see.
 *
 * `find` honours a `where: { user: { equals } }`, which is the only clause the
 * real `writeRefreshOutcome` builds, and `update` MERGES the way Payload's does.
 *
 * There is deliberately NO `findByID` here, and that absence is itself an
 * assertion: this file's job stand-ins carry no `processingToken`, and the
 * ownership check around the terminal poll write must therefore not read the job
 * row at all. An implementation that read it unconditionally throws
 * `payload.findByID is not a function` in this file.
 *
 * WHAT THIS CANNOT OBSERVE. There is no test database here, so this is a MODEL
 * of Payload's read and write semantics. `scripts/gate-refresh.mjs` is the
 * end-to-end proof that a real job leaves a real `refresh-outcomes` row.
 */
const mkPayload = () => {
  const rows: Record<string, Array<Record<string, unknown>>> = {}
  const of = (collection: string) => (rows[collection] ??= [])
  const payload = {
    // `scopeRefreshHandler`'s catch path logs before it writes the failed
    // outcome, so a stand-in without a logger throws a DIFFERENT error there and
    // the assertion under test never runs.
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    find: async ({ collection, where }: { collection: string; where?: Record<string, unknown> }) => {
      const userClause = (where as { user?: { equals?: unknown } } | undefined)?.user?.equals
      const docs = of(collection).filter((row) => userClause === undefined || row.user === userClause)
      return { docs, totalDocs: docs.length }
    },
    create: async ({ collection, data }: { collection: string; data: Record<string, unknown> }) => {
      const row = { id: `${collection}-${of(collection).length + 1}`, ...data }
      of(collection).push(row)
      return row
    },
    update: async ({
      collection,
      id,
      data,
    }: {
      collection: string
      id: string | number
      data: Record<string, unknown>
    }) => {
      const index = of(collection).findIndex((row) => row.id === id)
      if (index === -1) throw new Error(`no such row: ${collection}/${String(id)}`)
      of(collection)[index] = { ...of(collection)[index], ...data }
      return of(collection)[index]
    },
  }
  return {
    payload: payload as unknown as Payload,
    rows: (collection: string) => of(collection),
    row: (collection: string) => of(collection)[0],
  }
}

beforeEach(() => {
  vi.mocked(runOpmlImport).mockReset().mockResolvedValue(undefined)
  vi.mocked(runPollCycle).mockReset().mockResolvedValue({ feeds: 0 } as never)
  vi.mocked(runScopeRefresh).mockReset().mockResolvedValue({ status: 'ok', feeds: 0, newItems: 0 })
})

describe('importOpml task handler', () => {
  // ASSERTED ON THE COLLABORATOR, DELIBERATELY. This handler's whole body is one
  // delegation: it returns `{ output: {} }` for every input and writes nothing,
  // so which import ran is not a fact about any return value or any row. The
  // rule is still worth defending — handing over `job.id` instead of
  // `input.importId` typechecks and would import the wrong document — and the
  // call is the only place it is visible. The end-to-end proof that a real
  // import runs is `scripts/gate-opml.mjs`.
  it('passes the importId through from the task input', async () => {
    const { payload } = mkPayload()

    // `job` and `req` are cast because the handler args are DERIVED from
    // Payload's `TaskHandlerArgs`, which wants a full `Job` and a full
    // `PayloadRequest`. Building either in full here would test nothing extra:
    // the handlers read only `job.id` and `req.payload`. The casts are narrow
    // and per-field on purpose — `input` is deliberately NOT cast, so a drift
    // in the generated task input still fails this file.
    await importOpmlHandler({
      input: { importId: 'import-1' },
      job: { id: 'job-9' } as never,
      req: { payload } as never,
    })

    expect(vi.mocked(runOpmlImport)).toHaveBeenCalledTimes(1)
    const [, importId] = vi.mocked(runOpmlImport).mock.calls[0]
    expect(importId).toBe('import-1')
  })
})

describe('pollFeeds task handler', () => {
  it('returns the cycle summary as the job output', async () => {
    const { payload } = mkPayload()
    vi.mocked(runPollCycle).mockResolvedValueOnce({ due: 3, fetched: 2 } as never)

    const result = await pollFeedsHandler({
      input: {},
      job: { id: 'job-7' } as never,
      req: { payload } as never,
    })

    expect(vi.mocked(runPollCycle)).toHaveBeenCalledTimes(1)
    // The summary must survive to the output, not be swallowed. A handler that
    // returned `{ output: {} }` would still pass a call-count assertion.
    expect(result).toEqual({ output: { due: 3, fetched: 2 } })
  })
})

describe('scopeRefresh task handler', () => {
  it("leaves the refreshing user's row at ok, tagged with the job the client is waiting on", async () => {
    // The row IS the answer to "did my refresh finish": the client polls it and
    // matches its job id. A row that carried the wrong user, the wrong status or
    // no job id would leave that client waiting forever.
    const { payload, rows } = mkPayload()
    vi.mocked(runScopeRefresh).mockResolvedValueOnce({ status: 'ok', feeds: 4, newItems: 9 })

    const result = await scopeRefreshHandler({
      input: { userId: 'user-1', feed: null, folder: null },
      job: { id: 'job-11' } as never,
      req: { payload } as never,
    })

    expect(rows('refresh-outcomes')).toHaveLength(1)
    expect(rows('refresh-outcomes')[0]).toMatchObject({ user: 'user-1', status: 'ok', jobId: 'job-11' })
    expect(result).toEqual({ output: { status: 'ok', feeds: 4, newItems: 9 } })
  })

  it('leaves a FAILED row behind when the job throws, rather than a row stuck at pending', async () => {
    // Without this the failure path leaves the row at `pending` forever, which
    // the user sees as a refresh that never finishes. Seeded AT `pending`, which
    // is what the kick endpoint writes before it queues the job, so a handler
    // that wrote nothing would leave exactly that row and fail here.
    const { payload, rows } = mkPayload()
    await payload.create({
      collection: 'refresh-outcomes',
      data: { user: 'user-2', status: 'pending', jobId: 'job-12' },
      overrideAccess: true,
    } as never)
    vi.mocked(runScopeRefresh).mockRejectedValueOnce(new Error('boom'))

    await expect(
      scopeRefreshHandler({
        input: { userId: 'user-2', feed: null, folder: null },
        job: { id: 'job-12' } as never,
        req: { payload } as never,
      }),
    ).rejects.toThrow('boom')

    expect(rows('refresh-outcomes')).toHaveLength(1)
    expect(rows('refresh-outcomes')[0]).toMatchObject({ user: 'user-2', status: 'failed', jobId: 'job-12' })
  })

})
