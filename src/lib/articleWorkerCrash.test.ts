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
const threads = vi.hoisted(() => ({ started: 0, stopped: 0, exited: 0, startError: '' }))
vi.mock('node:worker_threads', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:worker_threads')>()
  class Worker extends actual.Worker {
    constructor(...args: ConstructorParameters<typeof actual.Worker>) {
      if (threads.startError) throw new Error(threads.startError)
      super(...args)
      threads.started += 1
      this.once('exit', () => (threads.exited += 1))
    }
    terminate() {
      threads.stopped += 1
      return super.terminate()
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

describe('warmArticleWorker', () => {
  // A pool with no worker in it, and the counts from zero.
  const freshPool = async () => {
    vi.resetModules()
    const pool = await import('./articleWorker')
    Object.assign(threads, { started: 0, stopped: 0, exited: 0 })
    const convert = (html: string, options: { owner?: string; budgetMs?: number } = {}) =>
      pool.runArticleJob({ kind: 'convert', html }, { owner: 'a', budgetMs: 10_000, ...options })
    return { warm: pool.warmArticleWorker, convert }
  }
  const fakeTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  // Says nothing to a warm-up, as the real worker does.
  const ANSWER_JOBS = `if (job.kind === 'warm') return; if (job.html === 'slow') for (;;); ${ANSWER}`

  afterEach(() => {
    vi.useRealTimers()
    threads.startError = ''
  })

  it('starts the worker that the next job then runs on', async () => {
    script.onMessage = ANSWER_JOBS
    const { warm, convert } = await freshPool()
    warm()
    expect(threads.started).toBe(1)
    expect(await convert('x')).toEqual({ status: 'ok', output: 'x' })
    expect(threads.started).toBe(1)
  })

  it('starts one worker for two warm-ups at once', async () => {
    script.onMessage = ANSWER_JOBS
    const { warm } = await freshPool()
    warm()
    warm()
    expect(threads.started).toBe(1)
  })

  it('gives each of six jobs from two owners its own answer, on two workers at most', async () => {
    script.onMessage = ANSWER_JOBS
    const { warm, convert } = await freshPool()
    warm()
    warm()
    const answers = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => convert(`job ${n}`, { owner: n % 2 ? 'a' : 'b' })))
    expect(answers).toEqual([1, 2, 3, 4, 5, 6].map((n) => ({ status: 'ok', output: `job ${n}` })))
    expect(threads.started).toBe(2)
  })

  it('ends a worker whose page never came, 30 seconds after the warm-up', async () => {
    script.onMessage = ANSWER_JOBS
    const { warm } = await freshPool()
    fakeTimers()
    warm()
    vi.advanceTimersByTime(29_999)
    expect(threads.stopped).toBe(0)
    vi.advanceTimersByTime(1)
    expect(threads.stopped).toBe(1)
  })

  it('renews the time of an idle worker, and starts no second one', async () => {
    script.onMessage = ANSWER_JOBS
    const { warm, convert } = await freshPool()
    fakeTimers()
    await convert('x')
    vi.advanceTimersByTime(20_000)
    warm()
    vi.advanceTimersByTime(29_999)
    expect(threads).toMatchObject({ started: 1, stopped: 0 })
    vi.advanceTimersByTime(1)
    expect(threads.stopped).toBe(1)
  })

  it('leaves a busy worker alone', async () => {
    script.onMessage = ANSWER_JOBS
    const { warm, convert } = await freshPool()
    fakeTimers()
    const slow = convert('slow', { budgetMs: 60_000 })
    warm()
    vi.advanceTimersByTime(59_999)
    expect(threads).toMatchObject({ started: 1, stopped: 0 })
    vi.advanceTimersByTime(1)
    expect(await slow).toEqual({ status: 'failed', reason: 'timed out', retryable: false })
  })

  it('starts a new worker when the last one is on its way out', async () => {
    script.onMessage = ANSWER_JOBS
    const { warm, convert } = await freshPool()
    fakeTimers()
    warm()
    vi.advanceTimersByTime(30_000)
    warm()
    expect(threads).toMatchObject({ started: 2, stopped: 1 })
    expect(await convert('x')).toEqual({ status: 'ok', output: 'x' })
    expect(threads.started).toBe(2)
  })

  it('leaves the time limit of the job that follows as it is', async () => {
    script.onMessage = ANSWER_JOBS
    const { warm, convert } = await freshPool()
    warm()
    expect(await convert('slow', { budgetMs: 200 })).toEqual({ status: 'failed', reason: 'timed out', retryable: false })
    expect(await convert('next')).toEqual({ status: 'ok', output: 'next' })
  })

  it.each([
    ['throws', "throw new Error('broken')"],
    ['exits', 'process.exit(1)'],
  ])('is over when the worker %s during it, and the next job gets a new worker', async (_how, crash) => {
    script.onMessage = `if (job.kind === 'warm') { ${crash} } ${ANSWER}`
    const { warm, convert } = await freshPool()
    warm()
    await vi.waitFor(() => expect(threads.exited).toBe(1), { timeout: 10_000 })
    expect(await convert('x')).toEqual({ status: 'ok', output: 'x' })
    expect(threads.started).toBe(2)
  })

  it('still answers a job that arrives before the worker crashes', async () => {
    script.onMessage = `if (job.kind === 'warm') throw new Error('broken'); ${ANSWER}`
    const { warm, convert } = await freshPool()
    warm()
    expect(await convert('x')).toEqual({ status: 'failed', reason: 'broken', retryable: true })
    expect(await convert('next')).toEqual({ status: 'ok', output: 'next' })
  })

  it('does not throw when no worker can start', async () => {
    script.onMessage = ANSWER_JOBS
    const { warm, convert } = await freshPool()
    threads.startError = 'no thread to be had'
    expect(warm).not.toThrow()
    threads.startError = ''
    expect(await convert('x')).toEqual({ status: 'ok', output: 'x' })
  })
})
