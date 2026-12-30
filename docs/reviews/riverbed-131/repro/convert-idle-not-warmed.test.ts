import { describe, expect, it, vi } from 'vitest'

import type { ArticleWorkerMessage } from '../../../../src/lib/articleWorker'

const posted = vi.hoisted(() => [] as ArticleWorkerMessage[])

vi.mock('node:worker_threads', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:worker_threads')>()
  class Worker extends actual.Worker {
    postMessage(value: unknown, ...rest: unknown[]) {
      posted.push(value as ArticleWorkerMessage)
      return super.postMessage(value, ...(rest as []))
    }
  }
  return { ...actual, Worker }
})

// Repro for Finding 2: an idle worker created by a `convert` job has not loaded jsdom.
// Calling warmArticleWorker() renews its idle timer without sending `{ kind: 'warm' }`,
// so the worker stays cold (jsdom unloaded) throughout the page download.
describe('repro: warmArticleWorker after an idle convert worker', () => {
  it('sends a warm message to an idle worker that has only run convert', async () => {
    vi.resetModules()
    posted.length = 0
    const pool = await import('../../../../src/lib/articleWorker')

    const conv = await pool.runArticleJob({ kind: 'convert', html: '<p>saved</p>' }, { owner: 'u1', budgetMs: 30_000 })
    expect(conv).toEqual({ status: 'ok', output: 'saved' })

    pool.warmArticleWorker()
    expect(posted).toContainEqual({ kind: 'warm' })
  })
})
