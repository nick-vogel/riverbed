import { describe, expect, it } from 'vitest'

import { STAGGER_SPREAD_MINUTES, planStagger } from './staggerPlan'

// AC 9's last clause: `scripts/stagger-next-due.ts` must write NO Reddit feed
// at all, and must exclude the Reddit host class from its POPULATION rather
// than from its write loop.
//
// The spec spells out why the distinction is not academic. The script derives
// `n`, the `(i/n)*60min` spread and BOTH read-back gates from one list. Filter
// at the write step instead and the null gate at the bottom counts feeds the
// script deliberately did not write, finds them null, and exits 1: the script
// fails its own assertion on a correct run. The rescale assertion below is what
// tells the two implementations apart, because a write-loop filter leaves `n`
// at the unfiltered count and every offset lands on the wrong minute.
//
// Until the script was ported from `.mjs` to `.ts` none of this was testable at
// all: it exported nothing and connected to Mongo at the top level. The plan
// step now lives in `staggerPlan.ts`, so this file needs no database, no server
// and no network.

const MINUTE = 60_000
const START = new Date('2026-08-06T09:00:00.000Z')

// Offsets in whole minutes from `START`, which is what the assertions are about.
const offsets = (plan: { id: string; at: Date }[]) => plan.map((p) => (p.at.getTime() - START.getTime()) / MINUTE)

const MIXED = [
  { id: 'a-blog', url: 'https://blog.example.com/feed.xml' },
  { id: 'b-reddit-www', url: 'https://www.reddit.com/r/webdev/top/.rss?t=day' },
  { id: 'c-notreddit', url: 'https://notreddit.com/feed' },
  { id: 'd-reddit-old', url: 'https://old.reddit.com/r/rust/.rss' },
  { id: 'e-reddit-apex', url: 'https://reddit.com/r/technology/.rss' },
  { id: 'f-reddit-np', url: 'https://np.reddit.com/r/devops/.rss' },
  { id: 'g-blog', url: 'https://simonwillison.net/atom/everything/' },
]

describe('planStagger (AC 9)', () => {
  it('puts no Reddit-hosted feed in the plan, on any subdomain', () => {
    const plan = planStagger(MIXED, START)
    const ids = plan.map((p) => p.id)

    expect(ids).toEqual(['a-blog', 'c-notreddit', 'g-blog'])
    expect(ids).not.toContain('b-reddit-www')
    expect(ids).not.toContain('d-reddit-old')
    expect(ids).not.toContain('e-reddit-apex')
    expect(ids).not.toContain('f-reddit-np')
  })

  it('keeps notreddit.com, which is not in the host class', () => {
    // The predicate is the parsed hostname, never a substring. A substring test
    // would drag this feed out of the schedule and leave it unstaggered
    // forever, with nothing to reschedule it.
    const plan = planStagger(MIXED, START)
    expect(plan.map((p) => p.id)).toContain('c-notreddit')
  })

  it('rescales the spread to the non-Reddit count, not the original count', () => {
    // THE POPULATION-VERSUS-WRITE-LOOP ASSERTION. Three feeds survive the
    // filter, so the offsets are 0, 1/3 and 2/3 of the hour.
    //
    // Filter at the write loop instead and `n` stays 7 while the retained feeds
    // keep their positions in the unfiltered sorted list (indices 0, 2 and 6),
    // giving 0, 17 and 51 minutes. Both plans write the same three feeds, so
    // only the offsets show the difference.
    const plan = planStagger(MIXED, START)

    expect(plan).toHaveLength(3)
    expect(offsets(plan)).toEqual([0, 20, 40])
  })

  it('spreads a Reddit-free population across the full hour', () => {
    const plan = planStagger(
      [
        { id: 'a', url: 'https://a.example.com/feed' },
        { id: 'b', url: 'https://b.example.com/feed' },
        { id: 'c', url: 'https://c.example.com/feed' },
        { id: 'd', url: 'https://d.example.com/feed' },
      ],
      START,
    )
    expect(offsets(plan)).toEqual([0, 15, 30, 45])
    expect(STAGGER_SPREAD_MINUTES).toBe(60)
  })

  it('returns an empty plan for an all-Reddit population rather than crashing', () => {
    // `n` is zero here, and `i / n` would be NaN if the arithmetic ever ran.
    // The script's own guard turns this into a clean exit with a message; this
    // asserts the plan step reaches that guard instead of throwing or emitting
    // Invalid Date stamps.
    const plan = planStagger(
      [
        { id: 'r1', url: 'https://www.reddit.com/r/a/top/.rss?t=day' },
        { id: 'r2', url: 'https://old.reddit.com/r/b/.rss' },
      ],
      START,
    )
    expect(plan).toEqual([])
  })

  it('returns an empty plan for an empty population', () => {
    expect(planStagger([], START)).toEqual([])
  })

  it('is deterministic and ordered by id', () => {
    // The script reads the population back out of Mongo in this order for its
    // gates, so an unstable order would make the gates report on a different
    // set than the writes touched.
    const shuffled = [...MIXED].reverse()
    expect(planStagger(shuffled, START)).toEqual(planStagger(MIXED, START))
  })

  it('keeps a feed whose url is missing or unparseable', () => {
    // Not in the Reddit class, so it stays in the population. Dropping it would
    // leave the script's null gate reading back a feed it planned but never
    // wrote, which is the same self-inflicted failure the write-loop filter
    // causes.
    const plan = planStagger(
      [
        { id: 'z-broken', url: 'not a url' },
        { id: 'y-empty', url: '' },
        { id: 'x-blog', url: 'https://x.example.com/feed' },
      ],
      START,
    )
    expect(plan.map((p) => p.id)).toEqual(['x-blog', 'y-empty', 'z-broken'])
  })
})
