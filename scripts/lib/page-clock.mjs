// Move a page's own clock, so a gate can cover minutes of polling in seconds
// (riverbed#67, riverbed#68).
//
// A wait shortened on the gate's side alone comes apart from the app: the app's 90
// second window stays open while the gate has stopped watching. That has produced
// failures that were pure artifacts, and it can produce a false PASS just as easily.
// `page.clock` replaces the page's `Date` and timers, so the app's real constants and
// the gate's wait pass on ONE clock.
//
// Page time stands still while a request the clock fired is in flight, so a gate on
// this clock does not cover an answer slow enough to overlap the next request.

const STEP_MS = 500
const ANSWER_LIMIT_MS = 10_000

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * Put `page` on a clock the gate can move. Call it before the page under test loads.
 * `path` is the address the page polls.
 *
 * - `hold()` stops the clock one second on, and `release()` lets it run again. Hold it
 *   only while moving it: the page's animation frames stop with it. Hold once around a
 *   loop, not in it, or each pass adds that second.
 * - `advance(ms)` moves a held clock on, and lets every poll it fires finish before
 *   the next step, because the app sets its next timer only once the answer is in. It
 *   throws when an answer takes longer than 10 seconds.
 * - `elapsed()` is how far `advance` has moved the clock, in ms. It is below zero until
 *   the first `hold()`, so anything timed during the page load falls in no window.
 */
export async function pageClock(page, { path }) {
  const inFlight = new Set()
  let elapsed = -1
  const polls = (r) => r.url().includes(path)
  page.on('request', (r) => {
    if (polls(r)) inFlight.add(r)
  })
  const settled = (r) => inFlight.delete(r)
  page.on('requestfinished', settled)
  page.on('requestfailed', settled)
  await page.clock.install()

  const answered = async () => {
    // A round trip, so a request fired by the last step has been reported.
    await page.evaluate(() => 0)
    const since = Date.now()
    while (inFlight.size > 0) {
      if (Date.now() - since > ANSWER_LIMIT_MS) {
        throw new Error(`${path} got no answer within ${ANSWER_LIMIT_MS / 1000}s of the page's clock firing it`)
      }
      await sleep(5)
    }
    await page.evaluate(() => 0)
  }

  return {
    elapsed: () => elapsed,
    hold: async () => {
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
      await answered()
      elapsed = Math.max(elapsed, 0)
    },
    release: () => page.clock.resume(),
    advance: async (ms) => {
      for (let left = ms; left > 0; left -= STEP_MS) {
        const step = Math.min(STEP_MS, left)
        await page.clock.runFor(step)
        await answered()
        elapsed += step
      }
    },
  }
}
