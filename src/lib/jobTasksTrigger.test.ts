import type { Payload } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { triggerJobNow } from './jobTasks'
import { finishRunningWork } from './runningWork'

// `triggerJobNow`, the enqueue-then-start-this-one helper behind the three
// request paths that must not do their work inline: feeds add, OPML import and
// the scope refresh kick.
//
// Four rules, each of which shipped as a real defect class in this repository or
// is one step away from doing so:
//
//   * `runByID`, never a bare `run()`. `payload.jobs.run()` defaults to the
//     `default` queue with a limit of 10, and `pollFeeds` lives there, so a bare
//     run would execute an uncapped poll cycle inside a user request and
//     concurrently with the cron (AC 14).
//   * `beforeRun` runs AFTER the queue and BEFORE the run. Either side of that
//     window is wrong for the same seed: before, there is no job id to key it
//     on; after, a job that finished first has already written its terminal
//     outcome and the seed drags the row back to `pending`.
//   * the job id comes back as a STRING. It is what the kick's outcome row is
//     keyed on and what the reader's probe compares against, and a raw Mongo id
//     compares unequal to the string the client holds.
//   * the run is fire-and-forget. Awaiting it would put the whole fetch on the
//     request path, and a failing job must not fail the request that started it.
//
// WHAT THIS CANNOT OBSERVE. Payload's real queue is not here, so nothing proves
// that `runByID` bypasses the queue filter or that a job actually executes.
// `node scripts/gate-kick-refresh.mjs` taps Refresh against a real queue and
// reads the outcome row back; it is the covering step.

const order: string[] = []

const queue = vi.fn()
const runByID = vi.fn()
const run = vi.fn(async () => {})

const payload = { jobs: { queue, run, runByID } } as unknown as Payload

describe('triggerJobNow', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    order.length = 0
    // Another test here starts a job that never ends.
    delete (globalThis as Record<symbol, unknown>)[Symbol.for('riverbed.runningWork')]
    queue.mockImplementation(async () => {
      order.push('queue')
      return { id: 'job-1' }
    })
    runByID.mockImplementation(async () => {
      order.push('runByID')
    })
  })

  it('starts the job it just queued by id and never calls the bare run', async () => {
    const id = await triggerJobNow(payload, 'pollFeeds', {} as never)

    expect(id).toBe('job-1')
    expect(queue).toHaveBeenCalledWith(expect.objectContaining({ overrideAccess: true }))
    expect(runByID).toHaveBeenCalledWith({ id: 'job-1', overrideAccess: true })
    expect(run).not.toHaveBeenCalled()
  })

  it('runs beforeRun after the queue and before the run', async () => {
    await triggerJobNow(payload, 'pollFeeds', {} as never, async () => {
      order.push('beforeRun')
    })

    expect(order).toEqual(['queue', 'beforeRun', 'runByID'])
  })

  it('hands beforeRun the same job id it returns', async () => {
    const seen: string[] = []

    const id = await triggerJobNow(payload, 'pollFeeds', {} as never, async (jobId) => {
      seen.push(jobId)
    })

    expect(seen).toEqual([id])
  })

  it('stringifies a non-string job id before anyone keys an outcome row on it', async () => {
    // Payload hands back whatever the adapter's id is. Mongo's is an ObjectId,
    // and the kick's outcome row plus the client's comparison are both strings.
    queue.mockImplementation(async () => ({ id: { toString: () => 'objectid-1' } }) as never)
    const seen: string[] = []

    const id = await triggerJobNow(payload, 'pollFeeds', {} as never, async (jobId) => {
      seen.push(jobId)
    })

    expect(id).toBe('objectid-1')
    expect(seen).toEqual(['objectid-1'])
  })

  it('returns without waiting for the run', async () => {
    runByID.mockImplementation(() => new Promise(() => {}))

    await expect(triggerJobNow(payload, 'pollFeeds', {} as never)).resolves.toBe('job-1')
  })

  it('survives a job that fails immediately', async () => {
    runByID.mockImplementation(async () => {
      order.push('runByID')
      throw new Error('job blew up')
    })

    await expect(triggerJobNow(payload, 'pollFeeds', {} as never)).resolves.toBe('job-1')
  })

  it('makes a stopping server wait for the job, and not for one that has ended', async () => {
    let finish!: () => void
    runByID.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)))
    const waitUntil = vi.fn()

    await triggerJobNow(payload, 'pollFeeds', {} as never)
    finishRunningWork(waitUntil)
    expect(waitUntil).toHaveBeenCalledTimes(1)

    finish()
    await waitUntil.mock.calls[0][0]
    waitUntil.mockClear()
    finishRunningWork(waitUntil)
    expect(waitUntil).not.toHaveBeenCalled()
  })
})
