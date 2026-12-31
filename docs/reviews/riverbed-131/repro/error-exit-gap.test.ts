import { afterEach, describe, expect, it, vi } from 'vitest'

// Repro for Finding 1: worker.on('error') leaves slot.ending false when slot.task is undefined.
// A job or warmArticleWorker() call landing in the microtask between 'error' and 'exit'
// picks the crashed slot instead of starting a healthy worker.
const script = vi.hoisted(() => ({ body: '' }))
vi.mock('../../../../src/lib/articleWorker.entry.ts?worker-source', () => ({
  get default() {
    return script.body
  },
}))

const hooks = vi.hoisted(() => ({
  started: 0,
  onWorkerCreated: null as ((w: import('node:worker_threads').Worker) => void) | null,
}))

vi.mock('node:worker_threads', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:worker_threads')>()
  class Worker extends actual.Worker {
    constructor(...args: ConstructorParameters<typeof actual.Worker>) {
      super(...args)
      hooks.started += 1
      hooks.onWorkerCreated?.(this)
    }
  }
  return { ...actual, Worker }
})

const freshPool = async () => {
  vi.resetModules()
  hooks.started = 0
  hooks.onWorkerCreated = null
  return await import('../../../../src/lib/articleWorker')
}

afterEach(() => {
  hooks.onWorkerCreated = null
})

describe('repro: worker error during warm before exit', () => {
  it('routes a job arriving in the error->exit microtask gap to a fresh worker', async () => {
    script.body = `
      const { parentPort } = require('node:worker_threads')
      parentPort.on('message', (job) => {
        if (job.kind === 'warm') throw new Error('warm-boom')
        parentPort.postMessage({ status: 'ok', output: job.html })
      })
    `
    const pool = await freshPool()
    let jobPromise: Promise<import('../../../../src/lib/articleWorker').ArticleJobResult> | undefined
    let first = true
    hooks.onWorkerCreated = (w) => {
      if (!first) return
      first = false
      w.on('error', () => {
        queueMicrotask(() => {
          jobPromise = pool.runArticleJob({ kind: 'convert', html: 'hello' }, { owner: 'a', budgetMs: 5_000 })
        })
      })
    }

    pool.warmArticleWorker()
    await vi.waitFor(() => expect(jobPromise).toBeDefined(), { timeout: 5_000 })
    expect(await jobPromise!).toEqual({ status: 'ok', output: 'hello' })
  })

  it('starts a healthy worker when warmArticleWorker runs in the error->exit gap', async () => {
    script.body = `throw new Error('boot-boom')`
    const pool = await freshPool()
    let secondWarmRan = false
    let first = true
    hooks.onWorkerCreated = (w) => {
      if (!first) return
      first = false
      w.on('error', () => {
        queueMicrotask(() => {
          pool.warmArticleWorker()
          secondWarmRan = true
        })
      })
    }

    pool.warmArticleWorker()
    await vi.waitFor(() => expect(secondWarmRan).toBe(true), { timeout: 5_000 })
    expect(hooks.started).toBe(2)
  })
})
