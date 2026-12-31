// Work that goes on after the request that started it: a feed job, a waitlist mail.
// A server that is told to stop waits for it (riverbed#126). `cleanExitPlugin.ts` is
// the half that asks.
//
// ⚠ THE LIST LIVES ON `globalThis`, NOT IN THIS MODULE. The build bundles this file
// more than once, and a list in the module is then empty for the plugin while a job runs.

type WaitUntil = (work: Promise<unknown>) => void
type Registry = { running: Set<Promise<unknown>>; waitUntil?: WaitUntil }

const KEY = Symbol.for('riverbed.runningWork')

const registry = (): Registry => {
  const store = globalThis as { [KEY]?: Registry }
  return (store[KEY] ??= { running: new Set() })
}

/** Register `work` until it settles. Returns the same promise, so its failure is still the caller's. */
export const trackRunningWork = <T>(work: Promise<T>): Promise<T> => {
  const { running, waitUntil } = registry()
  const settled = work.then(
    () => {},
    () => {},
  ).finally(() => running.delete(settled))
  running.add(settled)
  // The server is already stopping, and a request that was still open started this.
  waitUntil?.(settled)
  return work
}

/** Hand `waitUntil` the work that runs now, and all work that starts from now on. */
export const finishRunningWork = (waitUntil: WaitUntil): void => {
  const state = registry()
  state.waitUntil = waitUntil
  for (const work of state.running) waitUntil(work)
}
