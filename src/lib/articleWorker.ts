import { Worker } from 'node:worker_threads'

import workerScript from './articleWorker.entry.ts?worker-source'

// Runs article work on another thread, under a time limit that holds.
//
// Node answers every request on one thread, and the article parsers are synchronous
// with no point at which they can be asked to stop. A timer cannot help: it does not
// fire until the parse is over. Ending the thread the parse runs on is the only way
// to stop it, so the parse runs on a thread that can be ended.
//
// ⚠ ONLY CODE THAT VITE BUILDS MAY IMPORT THIS FILE. `?worker-source` is resolved by
// a Vite plugin, and the Payload CLI (`pnpm generate:types`) loads the config without
// Vite. The routes import it. `payload.config.ts` must not reach it.

export type ArticleJob =
  /** A fetched page to clean article HTML (JSDOM and Readability). */
  | { kind: 'extract'; html: string; url: string }
  /** Article HTML to markdown (turndown). */
  | { kind: 'convert'; html: string }
  /** Article HTML to markdown with no code in it (turndown). */
  | { kind: 'words'; html: string }
  /** What a reader may find live in a finished note, as JSON (micromark). */
  | { kind: 'check'; note: string }

/** What the worker is sent. A warm-up gets no answer: an answer names no job, so it would pass for a real one. */
export type ArticleWorkerMessage = ArticleJob | { kind: 'warm' }

/** What the worker itself says about a job. */
export type ArticleJobAnswer = { status: 'ok'; output: string } | { status: 'failed'; reason: string }

/**
 * `retryable` says whose fault a failure is. False means this input failed, and will
 * again: it had the whole budget, or all the memory, and that was not enough. True
 * means the job never got a fair try.
 */
export type ArticleJobResult =
  | { status: 'ok'; output: string }
  | { status: 'failed'; reason: string; retryable: boolean }

// Two concurrent workers. More would compete with the thread that answers requests.
const MAX_WORKERS = 2

// Enough for ordinary prose at the fetch cap. A worker that passes the limit dies
// alone. The server keeps running.
const WORKER_HEAP_MB = 512

// Starting a worker has a cost, nearly all of it jsdom, so one is kept for the next
// job. Not for good, because a big page leaves a big heap.
const IDLE_MS = 30_000

type Task = {
  owner: string
  job: ArticleJob
  budgetMs: number
  /** Answers the caller, once. Later calls do nothing. */
  settle: (result: ArticleJobResult) => void
  timer?: ReturnType<typeof setTimeout>
}

type Slot = { worker: Worker; owner?: string; task?: Task; idle?: ReturnType<typeof setTimeout>; ending: boolean }

const slots = new Set<Slot>()
const queue: Task[] = []

const failed = (reason: string, retryable: boolean): ArticleJobResult => ({ status: 'failed', reason, retryable })

const end = (slot: Slot): void => {
  slot.ending = true
  void slot.worker.terminate() // the `exit` event below frees the slot, and this never rejects
}

/** Ends the slot's worker after `IDLE_MS` with no work, counted from now. */
const startIdleTime = (slot: Slot): void => {
  clearTimeout(slot.idle)
  slot.idle = setTimeout(() => end(slot), IDLE_MS)
  slot.idle.unref()
}

const send = (slot: Slot, message: ArticleWorkerMessage): void => slot.worker.postMessage(message)

const openSlot = (): Slot => {
  const worker = new Worker(workerScript, {
    eval: true,
    workerData: { hostUrl: import.meta.url },
    resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB },
  })
  // A waiting worker must not keep the process alive.
  worker.unref()
  const slot: Slot = { worker, ending: false }
  slots.add(slot)

  worker.on('message', (answer: ArticleJobAnswer) => {
    const { task } = slot
    if (!task || slot.ending) return
    slot.task = undefined
    slot.owner = undefined
    startIdleTime(slot)
    task.settle(answer.status === 'ok' ? answer : failed(answer.reason, false))
    startWaiting()
  })
  worker.on('error', (err: Error & { code?: string }) => {
    slot.task?.settle(failed(err.message, err.code !== 'ERR_WORKER_OUT_OF_MEMORY'))
  })
  // Always the last event, after an error and after `terminate`. The slot is freed
  // here and not sooner, so a thread that is slow to end still counts.
  worker.on('exit', () => {
    clearTimeout(slot.idle)
    slots.delete(slot)
    slot.task?.settle(failed('the worker stopped', true))
    startWaiting()
  })
  return slot
}

const start = (slot: Slot, task: Task): void => {
  clearTimeout(slot.idle)
  slot.task = task
  slot.owner = task.owner
  // A fresh budget from here, whatever the wait was. It also covers the start of a new
  // worker, so "timed out" is strong evidence about the input and not proof. A main
  // thread that was held past the budget reaches this timer before the worker's waiting
  // answer, and `setImmediate` lets that answer in first.
  clearTimeout(task.timer)
  task.timer = setTimeout(() => setImmediate(() => task.settle(failed('timed out', false))), task.budgetMs)
  send(slot, task.job)
}

const startWaiting = (): void => {
  while (queue.length > 0) {
    const free = [...slots].find((slot) => !slot.task && !slot.ending)
    if (!free && slots.size >= MAX_WORKERS) return
    const next = queue.findIndex((task) => ![...slots].some((slot) => slot.owner === task.owner))
    if (next === -1) return
    const [task] = queue.splice(next, 1)
    try {
      start(free ?? openSlot(), task)
    } catch (err) {
      task.settle(failed(err instanceof Error ? err.message : String(err), true))
    }
  }
}

/**
 * Get a worker ready for a page that is still downloading, so that jsdom loads during
 * the download and not after it. Never throws: the job that follows starts its own
 * worker when this one is not there.
 *
 * It starts a worker only when none is running. An idle one gets its idle time again,
 * and a busy one is left alone. The page may never come, so the idle time of a new
 * worker starts here.
 */
export const warmArticleWorker = (): void => {
  const running = [...slots].filter((slot) => !slot.ending)
  const idle = running.find((slot) => !slot.task)
  if (idle) startIdleTime(idle)
  if (running.length > 0 || slots.size >= MAX_WORKERS) return
  try {
    const slot = openSlot()
    startIdleTime(slot)
    send(slot, { kind: 'warm' })
  } catch {
    // No thread to be had. The job meets the same error and reports it.
  }
}

/**
 * Run one job on a worker thread. TOTAL by contract: it never throws and never
 * rejects, because a save and an open wait on it.
 *
 * The job may wait for a worker for up to `budgetMs`, and then has `budgetMs` to run.
 * At the end of either, or when `signal` aborts, the caller is answered at once and
 * the thread is ended.
 *
 * `owner` is the user the job is for. An owner has one job running at a time, so one
 * user cannot hold both workers at once. The price is that a job can wait behind the
 * same owner's earlier one while the other worker is free.
 */
export const runArticleJob = (
  job: ArticleJob,
  { owner, budgetMs, signal }: { owner: string; budgetMs: number; signal?: AbortSignal },
): Promise<ArticleJobResult> =>
  new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(failed('aborted', true))
      return
    }
    const abort = () => task.settle(failed('aborted', true))
    const task: Task = {
      owner,
      job,
      budgetMs,
      settle: (result) => {
        clearTimeout(task.timer)
        signal?.removeEventListener('abort', abort)
        const waiting = queue.indexOf(task)
        if (waiting !== -1) queue.splice(waiting, 1)
        // Still on a worker, so it is not the worker that answered.
        const slot = [...slots].find((s) => s.task === task)
        if (slot) {
          slot.task = undefined
          end(slot)
        }
        resolve(result)
      },
    }
    signal?.addEventListener('abort', abort, { once: true })
    task.timer = setTimeout(() => task.settle(failed('no worker was free in time', true)), budgetMs)
    queue.push(task)
    startWaiting()
  })
