import { afterEach, describe, expect, it, vi } from 'vitest'

import { countTicksDuring } from './__fixtures__/ordinaryPage'
import { runArticleJob } from './articleWorker'

// A scripted worker in place of the real one, so a test decides how it behaves. The
// save and the open path both wait on the answer, so a death must be an answer too.
const script = vi.hoisted(() => ({ onMessage: '' }))
vi.mock('./articleWorker.entry.ts?worker-source', () => ({
  get default() {
    return `require('node:worker_threads').parentPort.on('message', (job) => { ${script.onMessage} })`
  },
}))

const ANSWER = "require('node:worker_threads').parentPort.postMessage({ status: 'ok', output: job.html })"

// The real `Worker`, counted, which a test can also make refuse to start.
const threads = vi.hoisted(() => ({ started: 0, startError: '' }))
vi.mock('node:worker_threads', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:worker_threads')>()
  class Worker extends actual.Worker {
    constructor(...args: ConstructorParameters<typeof actual.Worker>) {
      if (threads.startError) throw new Error(threads.startError)
      super(...args)
      threads.started += 1
    }
  }
  return { ...actual, Worker }
})

const run = () => runArticleJob({ kind: 'extract', html: '<p>x</p>', url: 'https://example.com/' }, { owner: 'a', budgetMs: 10_000 })

describe('runArticleJob: a job that takes too long', () => {
  const SLOW_OR_ANSWER = `if (job.html === 'slow') for (;;); ${ANSWER}`
  const start = (html: string, options: { owner?: string; budgetMs?: number; signal?: AbortSignal } = {}) =>
    runArticleJob({ kind: 'convert', html }, { owner: 'a', budgetMs: 10_000, ...options })

  it('leaves the event loop free while it runs', async () => {
    script.onMessage = `const until = Date.now() + 500
      while (Date.now() < until);
      require('node:worker_threads').parentPort.postMessage({ status: 'ok', output: 'from the script' })`
    const { result, ticks } = await countTicksDuring(() => start('x'))
    // The script's own answer, so work done on this thread cannot pass for it.
    expect(result).toEqual({ status: 'ok', output: 'from the script' })
    expect(ticks).toBeGreaterThan(10)
  })

  it('is stopped when its time is up, and says so', async () => {
    script.onMessage = SLOW_OR_ANSWER
    expect(await start('slow', { budgetMs: 200 })).toEqual({ status: 'failed', reason: 'timed out', retryable: false })
  })

  it('does not stop the next job of the same owner from being answered', async () => {
    script.onMessage = SLOW_OR_ANSWER
    await start('slow', { budgetMs: 200 })
    expect(await start('next')).toEqual({ status: 'ok', output: 'next' })
  })

  it('is stopped when the caller gives up', async () => {
    script.onMessage = SLOW_OR_ANSWER
    const caller = new AbortController()
    setTimeout(() => caller.abort(), 50)
    expect(await start('slow', { signal: caller.signal })).toEqual({ status: 'failed', reason: 'aborted', retryable: true })
  })

  it('makes a job that waited its whole budget for a worker give up, and calls that retryable', async () => {
    script.onMessage = SLOW_OR_ANSWER
    const caller = new AbortController()
    const busy = ['a', 'b'].map((owner) => start('slow', { owner, signal: caller.signal }))
    const waited = await start('next', { owner: 'c', budgetMs: 50 })
    caller.abort()
    await Promise.all(busy)
    expect(waited).toEqual({ status: 'failed', reason: 'no worker was free in time', retryable: true })
  })
})

describe('runArticleJob, when the worker dies', () => {
  it('answers failed when the worker throws', async () => {
    script.onMessage = "throw new Error('broken')"
    expect(await run()).toEqual({ status: 'failed', reason: 'broken', retryable: true })
  })

  it('answers failed when the worker exits without a word', async () => {
    script.onMessage = 'process.exit(0)'
    expect(await run()).toEqual({ status: 'failed', reason: 'the worker stopped', retryable: true })
  })

  it('blames the page when the worker ran out of memory', async () => {
    script.onMessage = 'const held = []; for (;;) held.push(new Array(1e5).fill(0.5))'
    expect(await run()).toEqual({
      status: 'failed',
      reason: expect.stringContaining('memory limit'),
      retryable: false,
    })
  })

  it('gives the worker its own memory limit, below what the server may use', async () => {
    script.onMessage = `const { parentPort, resourceLimits } = require('node:worker_threads')
      parentPort.postMessage({ status: 'ok', output: String(resourceLimits.maxOldGenerationSizeMb) })`
    vi.resetModules()
    const { runArticleJob: runFresh } = await import('./articleWorker')
    const answer = await runFresh({ kind: 'convert', html: 'x' }, { owner: 'a', budgetMs: 10_000 })
    expect(answer).toEqual({ status: 'ok', output: '512' })
  })

  it('answers failed with the original error when a worker cannot start, and works again after', async () => {
    script.onMessage = ANSWER
    threads.startError = 'no thread to be had'
    const refused = await run()
    threads.startError = ''

    expect(refused).toEqual({ status: 'failed', reason: 'no thread to be had', retryable: true })
    expect((await run()).status).toBe('ok')
  })
})

describe('runArticleJob: a worker that finished its job', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('is kept for the next job, and ended once it has been idle', async () => {
    vi.resetModules()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { runArticleJob: runFresh } = await import('./articleWorker')
    const job = () => runFresh({ kind: 'convert', html: 'x' }, { owner: 'a', budgetMs: 10_000 })
    script.onMessage = ANSWER
    threads.started = 0

    await job()
    await job()
    expect(threads.started).toBe(1)

    vi.advanceTimersByTime(60_000)
    await job()
    expect(threads.started).toBe(2)
  })
})

describe('runArticleJob: an answer that is already waiting when the time runs out', () => {
  it('counts, when the main thread was too busy to read it', async () => {
    script.onMessage = ANSWER
    await run()

    // From `setImmediate`, so the timers are the first thing the event loop reaches
    // after the hold. From here it could read the answer first, and prove nothing.
    await new Promise((resolve) => setImmediate(resolve))
    const job = runArticleJob({ kind: 'convert', html: 'done' }, { owner: 'a', budgetMs: 200 })
    const until = Date.now() + 600
    while (Date.now() < until);

    expect(await job).toEqual({ status: 'ok', output: 'done' })
  })
})

describe('runArticleJob: the pool is shared between owners', () => {
  it('runs one owner on one worker at most, so another owner still gets the second', async () => {
    script.onMessage = `if (job.html === 'slow') for (;;); ${ANSWER}`
    const caller = new AbortController()
    const start = (owner: string, html: string) =>
      runArticleJob({ kind: 'convert', html }, { owner, budgetMs: 2_000, signal: caller.signal })

    const slow = [start('a', 'slow'), start('a', 'slow')]
    const honest = await start('b', 'short')
    caller.abort()
    await Promise.all(slow)

    expect(honest).toEqual({ status: 'ok', output: 'short' })
  })
  it('counts a stopped worker against its owner until it has ended', async () => {
    vi.resetModules()
    const { runArticleJob: runFresh } = await import('./articleWorker')
    script.onMessage = `if (job.html === 'slow') for (;;); ${ANSWER}`
    threads.started = 0
    const caller = new AbortController()
    const slow = runFresh({ kind: 'convert', html: 'slow' }, { owner: 'a', budgetMs: 10_000, signal: caller.signal })
    caller.abort()
    const next = runFresh({ kind: 'convert', html: 'next' }, { owner: 'a', budgetMs: 10_000 })

    expect(threads.started).toBe(1)
    await slow
    expect(await next).toEqual({ status: 'ok', output: 'next' })
    expect(threads.started).toBe(2)
  })
})
