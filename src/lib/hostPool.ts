import { isRedditUrl } from './redditHostClass'

// A bounded worker pool that never runs two tasks on one host at once.
//
// WHY THE HOST RULE LIVES HERE AND NOT IN THE FETCHER. `politeWait` in
// `feedFetcher.ts` is check-then-act: it reads the last fetch time for a host
// group, sleeps, and only then writes. Two concurrent callers for one group read
// the same value, wake at the same instant and fire together. The spacing it
// promises (60s for Reddit in the background, 2s for every other host) is
// therefore only true while each group has one caller at a time, and any
// concurrent caller has to guarantee that itself. This is that guarantee, shared
// by the poll cycle and the OPML import so the two cannot disagree.
//
// WHAT IT CANNOT SEE. The keys come from URLs known BEFORE the request. Two
// tasks on different hosts that redirect to one third host for the first time
// can still meet there. `runPollCycle` narrows that by passing each feed's
// stored `resolvedUrl` too, so a redirect already seen once is keyed from then on.

/** Every reddit.com host shares one key, matching the fetcher's own budget group. */
const REDDIT_KEY = 'group:reddit'

/** The host keys a task occupies while it runs, one per distinct host in `urls`. */
export const hostKeysOf = (...urls: Array<string | null | undefined>): string[] => {
  const keys = new Set<string>()
  for (const url of urls) {
    if (!url) continue
    if (isRedditUrl(url)) {
      keys.add(REDDIT_KEY)
      continue
    }
    try {
      keys.add(new URL(url.trim()).hostname)
    } catch {
      // Unparseable, so it will never reach a host. Keyed on its own text, which
      // still keeps two copies of the same bad value from running together.
      keys.add(url.trim())
    }
  }
  return [...keys]
}

/**
 * Run `run` over every item, at most `concurrency` at a time, never two at once
 * that share a key. Items that share a single key run in input order.
 *
 * A worker never waits on a busy host while another host has work: the next
 * task is the FIRST pending one whose keys are all free, so thirty Reddit feeds
 * at 60 seconds each hold one slot and not the whole pool.
 *
 * If a task throws, no new task starts, the ones in flight are allowed to
 * finish, and the first error is rethrown. A bare `Promise.all` would reject at
 * once and leave the others writing after the caller had already reported failure.
 */
export const runPerHost = async <T>(
  items: readonly T[],
  concurrency: number,
  keysOf: (item: T) => string[],
  run: (item: T, index: number) => Promise<void>,
): Promise<void> => {
  const pending = items.map((item, index) => ({ item, index, keys: keysOf(item) }))
  const busy = new Set<string>()
  const inFlight = new Set<Promise<void>>()
  const errors: unknown[] = []

  const start = async ({ item, index, keys }: (typeof pending)[number]) => {
    keys.forEach((key) => busy.add(key))
    try {
      await run(item, index)
    } catch (err) {
      errors.push(err)
    } finally {
      keys.forEach((key) => busy.delete(key))
    }
  }

  for (;;) {
    while (errors.length === 0 && inFlight.size < concurrency) {
      const next = pending.findIndex(({ keys }) => keys.every((key) => !busy.has(key)))
      if (next === -1) break
      const task: Promise<void> = start(pending.splice(next, 1)[0]).finally(() => {
        inFlight.delete(task)
      })
      inFlight.add(task)
    }
    // Nothing in flight means no key is busy, so nothing pending was skipped:
    // either the work is finished or an error stopped it.
    if (inFlight.size === 0) break
    await Promise.race(inFlight)
  }

  if (errors.length > 0) throw errors[0]
}
