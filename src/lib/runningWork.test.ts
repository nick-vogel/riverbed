import { beforeEach, describe, expect, it, vi } from 'vitest'

import { finishRunningWork, trackRunningWork } from './runningWork'

// Work that outlives the request that started it, and how a stop finds it.
//
// WHAT THIS CANNOT OBSERVE: Nitro calling the hook, and two copies in one real bundle.
// `scripts/gate-production-boot.mjs` stops the built server while it sends mail.

const deferred = () => {
  let resolve!: () => void
  let reject!: (err: Error) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** Collects what a stop would wait for, as Nitro's own `waitUntil` does. */
const stop = (finish = finishRunningWork) => {
  const waited: Promise<unknown>[] = []
  finish((work) => waited.push(work))
  return waited
}

describe('running work', () => {
  beforeEach(() => {
    delete (globalThis as Record<symbol, unknown>)[Symbol.for('riverbed.runningWork')]
  })

  it('makes a stop wait for work that is running, until it is done', async () => {
    const work = deferred()
    void trackRunningWork(work.promise) // never awaited: the caller goes on, as a request does

    const waited = stop()
    expect(waited).toHaveLength(1)

    const settled = vi.fn()
    const all = Promise.all(waited).then(settled)
    await Promise.resolve()
    expect(settled).not.toHaveBeenCalled()

    work.resolve()
    await all
    expect(settled).toHaveBeenCalled()
  })

  it('does not wait for work that has ended, so an idle server stops at once', async () => {
    await trackRunningWork(Promise.resolve())
    await trackRunningWork(Promise.reject(new Error('failed'))).catch(() => {})

    expect(stop()).toEqual([])
  })

  it('waits for work that starts during the stop, from a request that was still open', () => {
    const waited = stop()
    expect(waited).toEqual([])

    void trackRunningWork(new Promise(() => {})) // never settles, and only its registration matters

    expect(waited).toHaveLength(1)
  })

  it('gives the caller its own promise back, and hides no failure from it', async () => {
    await expect(trackRunningWork(Promise.resolve('done'))).resolves.toBe('done')
    await expect(trackRunningWork(Promise.reject(new Error('mail failed')))).rejects.toThrow('mail failed')
  })

  it('does not fail the stop when the work fails', async () => {
    const work = deferred()
    trackRunningWork(work.promise).catch(() => {})
    const waited = stop()

    work.reject(new Error('job failed'))

    await expect(Promise.all(waited)).resolves.toBeDefined()
  })

  it('sees the work of another copy of this module, because the build bundles it more than once', async () => {
    vi.resetModules()
    const copy = await import('./runningWork')
    expect(copy.finishRunningWork).not.toBe(finishRunningWork)

    void trackRunningWork(new Promise(() => {})) // never settles, and only its registration matters

    expect(stop(copy.finishRunningWork)).toHaveLength(1)
  })
})
