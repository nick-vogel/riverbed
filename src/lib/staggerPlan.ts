import { isRedditUrl } from './redditHostClass'

// The pure planning step of `scripts/stagger-next-due.ts`, lifted out so it can
// be unit tested without a Mongo connection, a running server or a network
// (Reddit rate-limits spec, AC 9).
//
// It lives here rather than inside the script for one mechanical reason: the
// script connects to Mongo and calls `die()` at the top level, so importing it
// from a test would exit the test process before a single assertion ran. The
// spec's own wording anticipates this ("the script is converted to `.ts` with an
// exported plan function that can be unit tested"); this module is that
// function, and the script now holds no scheduling arithmetic of its own.

// The window the spread fills. Feeds land uniformly across the next hour, which
// converges to up to four stable batches on the 15-minute cron grid.
export const STAGGER_SPREAD_MINUTES = 60

type StaggerFeed = { id: string; url: string }
type StaggerAssignment = { id: string; at: Date }

// THE REDDIT HOST CLASS IS FILTERED OUT OF THE POPULATION, NOT OUT OF A WRITE
// LOOP, and that is the whole reason this function takes the feeds rather than
// a pre-filtered list of ids.
//
// The script derives everything from one list: `n`, the `(i/n)*60min` spread,
// and both read-back gates. Filter only at the write step and the null gate at
// the bottom of the script counts feeds it had deliberately not written, finds
// them null, and exits 1 — the script failing its own assertion. Filtering the
// population rescales `n`, the spread and both gates together.
//
// Reddit feeds are scheduled by `redditNextDueAt` (src/lib/redditSchedule.ts), a
// deterministic daily slot. A one-hour spread would fight it: the script would
// move the feed and the next poll would move it straight back.
//
// `isRedditUrl` is the SHARED predicate, imported, never re-spelled. The `.mjs`
// version of this script had to hand-copy the hostname test, and a hand-copied
// host-class check is exactly the second definition redditHostClass.ts's
// docblock calls a bug. A url that does not parse is not in the class, which is
// that predicate's documented behaviour and the right one here: a feed doc with
// an unusable url still needs a `nextDueAt`, or the script's own null gate
// becomes unsatisfiable.
export const planStagger = (feeds: StaggerFeed[], startedAt: Date): StaggerAssignment[] => {
  const population = feeds
    .filter((feed) => !isRedditUrl(String(feed.url ?? '')))
    .map((feed) => String(feed.id))
    .sort()

  const n = population.length
  const started = startedAt.getTime()

  return population.map((id, i) => ({
    id,
    at: new Date(started + Math.floor((i / n) * STAGGER_SPREAD_MINUTES * 60_000)),
  }))
}
