import { describe, expect, it } from 'vitest'

import {
  coercePostLimit,
  DEFAULT_POST_LIMIT,
  effectivePostLimit,
  newestItems,
  POST_LIMIT_OPTIONS,
  seedFloorFrom,
  showsPostLimitControl,
} from './feedSeedLimit'
import { subredditOf } from './redditCanonical'

const item = (id: string, publishedAt?: string) => ({ id, publishedAt })

describe('showsPostLimitControl', () => {
  it('is false for a subreddit listing, in every form the add flow accepts', () => {
    // The seed limit is implemented as the subscriber's floor, and
    // `addFeedForUser` skips that query outright for a subreddit. The control
    // would therefore be a promise the add path does not keep.
    expect(showsPostLimitControl('https://www.reddit.com/r/rustjerk/')).toBe(false)
    expect(showsPostLimitControl('https://www.reddit.com/r/rustjerk/top/.rss?t=day')).toBe(false)
    expect(showsPostLimitControl('https://old.reddit.com/r/ObsidianMD')).toBe(false)
  })

  it('fires at the FIRST /r segment, before any subreddit name is typed', () => {
    // Nick, 2026-08-06: the earliest signal, not the complete URL. Keyed on
    // `subredditOf` these three all kept the control and it vanished on the next
    // keystroke, which reads as a glitch mid-entry. These are the cases that pin
    // the widening, so a revert to the exact rule reds here.
    expect(showsPostLimitControl('https://reddit.com/r')).toBe(false)
    expect(showsPostLimitControl('https://reddit.com/r/')).toBe(false)
    expect(showsPostLimitControl('https://www.reddit.com/R/RustJerk')).toBe(false)
  })

  it('hides for a comment permalink too, which is the accepted cost', () => {
    // A permalink is /r-shaped but NOT canonicalized, so it takes the ordinary
    // fetch and seed path and the limit really does apply to it. Under the
    // earliest-signal rule its control is hidden, which is only honest because
    // `effectivePostLimit` then submits the default for it.
    expect(showsPostLimitControl('https://www.reddit.com/r/rustjerk/comments/abc123/some_post/')).toBe(false)
  })

  it('is TRUE for a Reddit URL that is not /r-shaped', () => {
    // The line the widening stops at. A /u/<name> feed is Reddit-hosted, so it
    // carries the daily cadence notice, but nothing about it ever suggests a
    // subreddit and the limit applies to it in full.
    expect(showsPostLimitControl('https://www.reddit.com/u/spez')).toBe(true)
    expect(showsPostLimitControl('https://www.reddit.com/user/spez/.rss')).toBe(true)
    expect(showsPostLimitControl('https://www.reddit.com/')).toBe(true)
  })

  it('is true for an ordinary feed', () => {
    expect(showsPostLimitControl('https://xkcd.com/atom.xml')).toBe(true)
    // The host class is a parsed-hostname match, never a substring, so a
    // lookalike keeps its control even with a /r path.
    expect(showsPostLimitControl('https://reddit.com.evil.example/r/rustjerk/')).toBe(true)
    expect(showsPostLimitControl('https://example.com/r/rustjerk/')).toBe(true)
  })

  it('is true for an empty or unparseable field, so the control survives typing', () => {
    // The dialog derives this on every keystroke. If an empty field read as a
    // subreddit the control would be missing before anything was typed at all.
    expect(showsPostLimitControl('')).toBe(true)
    expect(showsPostLimitControl('   ')).toBe(true)
    expect(showsPostLimitControl('reddit.com/r/rustjerk')).toBe(true)
  })

  it('never hides for a URL the SERVER treats as a subreddit without also being wider', () => {
    // The direction that would be a lie: a URL whose control is SHOWN while
    // `addFeedForUser` ignores the choice. It cannot happen, because every URL
    // `subredditOf` accepts is Reddit-hosted with a leading /r segment, so this
    // predicate is a strict superset. Asserted against the real canonicalizer
    // rather than restated, so a change to either side reds here.
    //
    // ⚠ THE ANTECEDENT IS ASSERTED FIRST, and that is not ceremony. Written as a
    // bare `if (subredditOf(url) !== null) expect(...)` this guard goes SILENT
    // rather than red when the canonicalizer narrows: tighten the subreddit
    // segment rule to drop `+` combos and the fifth URL simply stops being a
    // subreddit, its iteration asserts nothing, and the test stays green while
    // covering less than it claims.
    for (const url of [
      'https://www.reddit.com/r/rustjerk/',
      'https://old.reddit.com/r/ObsidianMD',
      'https://www.reddit.com/r/rustjerk/top/.rss?t=day',
      'https://www.reddit.com/r/rust+golang/new/',
      'https://np.reddit.com/r/rustjerk/hot/.rss',
    ]) {
      expect(subredditOf(url), `${url} must still be a subreddit for this guard to mean anything`).not.toBeNull()
      expect(showsPostLimitControl(url), url).toBe(false)
    }
  })
})

describe('effectivePostLimit', () => {
  it('sends the user choice whenever the control is on screen', () => {
    // The vacuity guard for the case below: if this returned the default too,
    // the control would do nothing anywhere and every assertion there would
    // still pass.
    expect(effectivePostLimit('https://xkcd.com/atom.xml', 50)).toBe(50)
    expect(effectivePostLimit('https://xkcd.com/atom.xml', 10)).toBe(10)
    expect(effectivePostLimit('https://www.reddit.com/u/spez', 50)).toBe(50)
    expect(effectivePostLimit('', 50)).toBe(50)
  })

  it('sends the default when the control is hidden, so an unseen choice cannot ride along', () => {
    // The defect this closes (review, 2026-08-06). `postLimit` is one value
    // shared by both tabs and reset only on close, so 50 could be chosen on the
    // URL tab before pasting, or on the OPML tab and carried back, and then
    // submitted with no control on screen. A permalink is NOT a subreddit, so
    // the server honours it and seeds a 50-item floor the user never asked for
    // and cannot see.
    expect(effectivePostLimit('https://www.reddit.com/r/rustjerk/comments/abc123/some_post/', 50)).toBe(
      DEFAULT_POST_LIMIT,
    )
    expect(effectivePostLimit('https://www.reddit.com/r/rustjerk/', 50)).toBe(DEFAULT_POST_LIMIT)
    expect(effectivePostLimit('https://reddit.com/r', 10)).toBe(DEFAULT_POST_LIMIT)
  })

  it('launders a value the UI does not offer, even where the control is shown', () => {
    // The state it reads is a bare `number`, so a stale or hand-set value must
    // not reach the server as a floor nothing in the dialog can produce.
    expect(effectivePostLimit('https://xkcd.com/atom.xml', 10000)).toBe(DEFAULT_POST_LIMIT)
    expect(effectivePostLimit('https://xkcd.com/atom.xml', Number.NaN)).toBe(DEFAULT_POST_LIMIT)
  })

  it('agrees with the control on every URL, by construction', () => {
    // One rule, two consumers. If they ever diverge, the dialog shows a control
    // whose value is discarded or hides one whose value is sent.
    for (const url of [
      '',
      'https://xkcd.com/atom.xml',
      'https://www.reddit.com/u/spez',
      'https://www.reddit.com/r/rustjerk/',
      'https://www.reddit.com/r/rustjerk/comments/abc123/some_post/',
      'https://notreddit.com/r/rustjerk/',
    ]) {
      expect(effectivePostLimit(url, 50) === 50).toBe(showsPostLimitControl(url))
    }
  })
})

describe('coercePostLimit', () => {
  it('accepts every option the UI offers', () => {
    for (const n of POST_LIMIT_OPTIONS) expect(coercePostLimit(n)).toBe(n)
  })

  it('accepts the numeric string a <select> hands back', () => {
    // The select's onChange yields a string; if this coerced to the default the
    // control would silently do nothing for 10 and 50.
    expect(coercePostLimit('10')).toBe(10)
    expect(coercePostLimit('50')).toBe(50)
  })

  it('falls back to the default for anything not offered', () => {
    expect(coercePostLimit(undefined)).toBe(DEFAULT_POST_LIMIT)
    expect(coercePostLimit(null)).toBe(DEFAULT_POST_LIMIT)
    expect(coercePostLimit(0)).toBe(DEFAULT_POST_LIMIT)
    expect(coercePostLimit(-5)).toBe(DEFAULT_POST_LIMIT)
    expect(coercePostLimit(26)).toBe(DEFAULT_POST_LIMIT)
    expect(coercePostLimit('all')).toBe(DEFAULT_POST_LIMIT)
    expect(coercePostLimit({})).toBe(DEFAULT_POST_LIMIT)
  })

  it('does not let a hand-rolled API call ask for an unbounded seed', () => {
    // The whole point of the cap: a caller bypassing the UI must not be able to
    // restore the old unbounded behavior by naming a huge number.
    expect(coercePostLimit(10000)).toBe(DEFAULT_POST_LIMIT)
    expect(coercePostLimit(Number.MAX_SAFE_INTEGER)).toBe(DEFAULT_POST_LIMIT)
    expect(coercePostLimit(Infinity)).toBe(DEFAULT_POST_LIMIT)
    expect(coercePostLimit(NaN)).toBe(DEFAULT_POST_LIMIT)
  })
})

describe('newestItems', () => {
  it('returns everything when the feed has fewer entries than the limit', () => {
    // Completeness, not order: an under-limit feed still comes back sorted
    // newest-first like any other, so compare as a set.
    const items = [item('a', '2026-01-01'), item('b', '2026-01-02')]
    const seeded = newestItems(items, 25)
    expect(seeded).toHaveLength(2)
    expect(seeded.map((i) => i.id).sort()).toEqual(['a', 'b'])
  })

  it('sorts consistently regardless of feed size', () => {
    // Guards the removed fast path: a short oldest-first feed must not come back
    // in a different order than a long one would.
    const short = [item('old', '2020-01-01'), item('new', '2026-01-01')]
    expect(newestItems(short, 25).map((i) => i.id)).toEqual(['new', 'old'])
    expect(newestItems(short, 1).map((i) => i.id)).toEqual(['new'])
  })

  it('keeps the newest N, not the first N', () => {
    // The trap this function exists for. RSS and Atom conventionally list
    // newest-first but neither spec requires it, so a feed listing oldest-first
    // would seed the 25 OLDEST posts if the code trusted array order. That
    // failure is silent and looks identical to a broken import.
    const oldestFirst = [
      item('oldest', '2020-01-01'),
      item('middle', '2023-01-01'),
      item('newest', '2026-01-01'),
    ]
    expect(newestItems(oldestFirst, 2).map((i) => i.id)).toEqual(['newest', 'middle'])
  })

  it('orders the result newest first', () => {
    const scrambled = [item('b', '2026-02-01'), item('c', '2026-01-01'), item('a', '2026-03-01')]
    expect(newestItems(scrambled, 3).map((i) => i.id)).toEqual(['a', 'b', 'c'])
  })

  it('never drops a dated entry in favour of an undated one', () => {
    // 99.7% of the real corpus carries a date, so undated entries are the rare
    // tail. Sorting them last means a feed with a couple of undated strays does
    // not lose real, recent posts to them.
    const mixed = [item('undated'), item('old', '2020-01-01'), item('new', '2026-01-01')]
    expect(newestItems(mixed, 2).map((i) => i.id)).toEqual(['new', 'old'])
  })

  it('still seeds an all-undated feed, in its original order', () => {
    // A feed with no dates anywhere must not come back empty.
    const undated = [item('a'), item('b'), item('c')]
    expect(newestItems(undated, 2).map((i) => i.id)).toEqual(['a', 'b'])
  })

  it('treats an unparseable date as undated rather than throwing or ranking it', () => {
    const bad = [item('garbage', 'not-a-date'), item('real', '2026-01-01')]
    expect(newestItems(bad, 1).map((i) => i.id)).toEqual(['real'])
  })

  it('is deterministic when timestamps tie', () => {
    const tied = [item('a', '2026-01-01'), item('b', '2026-01-01'), item('c', '2026-01-01')]
    expect(newestItems(tied, 2).map((i) => i.id)).toEqual(['a', 'b'])
    expect(newestItems(tied, 2).map((i) => i.id)).toEqual(['a', 'b'])
  })

  it('does not mutate the caller array', () => {
    // feedActions passes the fetched item list straight in; re-sorting it in
    // place would reorder whatever the caller does with it afterwards.
    const items = [item('a', '2020-01-01'), item('b', '2026-01-01')]
    const before = items.map((i) => i.id)
    newestItems(items, 1)
    expect(items.map((i) => i.id)).toEqual(before)
  })

  it('handles a zero or negative limit without returning the whole feed', () => {
    const items = [item('a', '2026-01-01'), item('b', '2026-01-02')]
    expect(newestItems(items, 0)).toEqual([])
    expect(newestItems(items, -1)).toEqual([])
  })

  it('caps a realistically large feed to exactly the limit', () => {
    // Figma's release-notes feed carries 436 items in the dev corpus; this is
    // the case the whole feature exists for.
    const many = Array.from({ length: 436 }, (_, i) =>
      item(String(i), new Date(Date.UTC(2026, 0, 1) - i * 86400000).toISOString()),
    )
    const seeded = newestItems(many, 25)
    expect(seeded).toHaveLength(25)
    expect(seeded[0].id).toBe('0')
    expect(seeded[24].id).toBe('24')
  })
})

describe('seedFloorFrom', () => {
  const day = (n: number) => new Date(Date.UTC(2026, 0, n)).toISOString()

  it('returns no floor when the feed has fewer dated items than the limit', () => {
    // Nothing to hide, so the subscriber sees everything and stays unfloored.
    expect(seedFloorFrom([day(3), day(2)], 25)).toBeNull()
    expect(seedFloorFrom([], 25)).toBeNull()
  })

  it('returns the Nth newest date as the floor', () => {
    // 5 items, limit 3 -> the 3rd newest is the floor, so exactly 3 remain
    // visible at or after it.
    const dates = [day(1), day(5), day(3), day(2), day(4)]
    expect(seedFloorFrom(dates, 3)).toBe(day(3))
  })

  it('is exact at the boundary, so the floor keeps exactly `limit` items', () => {
    const dates = [day(1), day(2), day(3)]
    const floor = seedFloorFrom(dates, 3)
    // A >= comparison against this floor must retain all three.
    expect(dates.filter((d) => d >= floor!)).toHaveLength(3)
  })

  it('ignores undated and unparseable entries when ranking', () => {
    // They cannot be ordered, so they must not consume a slot and shift the
    // floor to a later date than the subscriber asked for.
    expect(seedFloorFrom([day(3), null, day(2), undefined, 'not-a-date', day(1)], 3)).toBe(day(1))
  })

  it('returns no floor when undated entries leave too few dated ones', () => {
    expect(seedFloorFrom([day(2), null, null, undefined], 3)).toBeNull()
  })

  it('handles a non-positive limit', () => {
    expect(seedFloorFrom([day(1), day(2)], 0)).toBeNull()
    expect(seedFloorFrom([day(1), day(2)], -1)).toBeNull()
  })

  it('bounds what a later poll can surface, which is the reason it exists', () => {
    // The defect this closes: a seed of 3 is refilled by the next poll, which
    // re-inserts the publisher's whole backlog. The floor is computed once at
    // subscribe time, so backfilled OLD items stay hidden while genuinely new
    // ones (published after subscribing) are always newer than the floor and
    // come through.
    const atSubscribe = [day(10), day(9), day(8)]
    const floor = seedFloorFrom(atSubscribe, 3)

    const afterPollBackfill = [day(11), day(10), day(9), day(8), day(7), day(6), day(5)]
    const visible = afterPollBackfill.filter((d) => d >= floor!)

    expect(visible).toEqual([day(11), day(10), day(9), day(8)])
    expect(visible).not.toContain(day(7))
    expect(visible).toContain(day(11))
  })
})
