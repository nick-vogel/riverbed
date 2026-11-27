import { readdirSync, readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { UNGROUPED_FOLDER } from './ungroupedFolder'
import {
  computeUnreadSummary,
  feedScopeWithFloors,
  floorsFromSubscriptions,
  itemAtOrAfter,
  listWindowFloor,
} from './unreadSummary'

// These cover the query SHAPE, which no gate can reach: every gate assertion on
// the floor reads `unreadCount`, which comes from the per-feed `payload.count`
// branch. The river's own item list goes through `feedScopeWithFloors`, and
// reverting it to a bare `{ feed: { in: … } }` left every test and gate green
// while the reader showed the publisher's entire backlog under a badge reading
// 10. That is the regression these exist to catch.

const FLOOR = '2026-01-01T00:00:00.000Z'

describe('itemAtOrAfter', () => {
  it('admits undated items alongside the date range', () => {
    // A Mongo range comparison matches neither null nor a missing field, so
    // without the second branch every undated item silently disappears from a
    // floored feed. Verified against the dev database directly.
    expect(itemAtOrAfter(FLOOR)).toEqual({
      or: [{ publishedAt: { greater_than_equal: FLOOR } }, { publishedAt: { exists: false } }],
    })
  })
})

describe('feedScopeWithFloors', () => {
  it('collapses to a single `in` when nothing is floored', () => {
    // Every subscription predating the field is unfloored, so the common case
    // must not pay one clause per feed.
    const where = feedScopeWithFloors(['a', 'b', 'c'], new Map())
    expect(where).toEqual({ feed: { in: ['a', 'b', 'c'] } })
  })

  it('treats an explicit null floor as unfloored', () => {
    const floors = new Map([['a', null], ['b', null]])
    expect(feedScopeWithFloors(['a', 'b'], floors)).toEqual({ feed: { in: ['a', 'b'] } })
  })

  it('constrains a floored feed by its own floor', () => {
    const floors = new Map([['a', FLOOR]])
    expect(feedScopeWithFloors(['a'], floors)).toEqual({
      or: [{ and: [{ feed: { equals: 'a' } }, itemAtOrAfter(FLOOR)] }],
    })
  })

  it('mixes floored and unfloored feeds without dropping either', () => {
    // The shape that matters in practice: some subscriptions predate the field,
    // some do not. Losing the unfloored group would blank out those feeds
    // entirely; losing the floored group would restore the unbounded backlog.
    const floors = new Map<string, string | null>([['b', FLOOR], ['c', null]])
    const where = feedScopeWithFloors(['a', 'b', 'c'], floors)
    expect(where).toEqual({
      or: [{ feed: { in: ['a', 'c'] } }, { and: [{ feed: { equals: 'b' } }, itemAtOrAfter(FLOOR)] }],
    })
  })

  it('gives each floored feed its OWN floor, not a shared one', () => {
    const other = '2020-06-01T00:00:00.000Z'
    const floors = new Map([['a', FLOOR], ['b', other]])
    const where = feedScopeWithFloors(['a', 'b'], floors) as { or: unknown[] }
    expect(where.or).toEqual([
      { and: [{ feed: { equals: 'a' } }, itemAtOrAfter(FLOOR)] },
      { and: [{ feed: { equals: 'b' } }, itemAtOrAfter(other)] },
    ])
  })

  it('never emits a floor for a feed outside the requested scope', () => {
    // A folder-scoped request must not widen to the reader's other feeds.
    const floors = new Map([['a', FLOOR], ['zzz', FLOOR]])
    const where = JSON.stringify(feedScopeWithFloors(['a'], floors))
    expect(where).not.toContain('zzz')
  })

  it('handles an empty scope', () => {
    expect(feedScopeWithFloors([], new Map())).toEqual({ feed: { in: [] } })
  })
})

describe('floorsFromSubscriptions', () => {
  it('keys floors by feed id', () => {
    const floors = floorsFromSubscriptions([
      { feed: { id: 'f1' }, seededFrom: FLOOR },
      { feed: { id: 'f2' }, seededFrom: null },
    ])
    expect(floors.get('f1')).toBe(FLOOR)
    expect(floors.get('f2')).toBeNull()
  })

  it('treats a missing seededFrom as unfloored rather than undefined', () => {
    // Every subscription created before the field existed hits this path; it
    // must read as "no floor", never as a floor of undefined.
    const floors = floorsFromSubscriptions([{ feed: { id: 'f1' } }])
    expect(floors.get('f1')).toBeNull()
  })

  it('skips a subscription whose feed did not populate', () => {
    // depth-0 or a dangling relationship yields an id or null, not an object.
    const floors = floorsFromSubscriptions([{ feed: 'unpopulated-id', seededFrom: FLOOR }, { feed: null }])
    expect(floors.size).toBe(0)
  })

  it('coerces a numeric feed id to a string key', () => {
    const floors = floorsFromSubscriptions([{ feed: { id: 42 as unknown as string }, seededFrom: FLOOR }])
    expect(floors.get('42')).toBe(FLOOR)
  })
})

// The list window's bottom edge (spec AC 9/10).
//
// These exist because the defect they cover was invisible to five browser gates
// and 41 mutants: every fixture in the phase was small enough that the list's cap
// never bound, which is the one shape where the bug cannot appear. A pure
// function tested at the boundary cannot have that blind spot — and it is pure
// and exported for exactly that reason, unlike `newestArrivalCursor`, which a
// review correctly noted cannot be unit-tested as written.
//
// The bug: the cursor tracks ARRIVAL (`createdAt`) while the list is ordered by
// PUBLICATION and capped, so an arrival could advance the cursor without ever
// entering the list. The dot went up, the tap cleared it, and the item was never
// shown or announced again.

const LIMIT = 500
const dated = (iso: string) => ({ publishedAt: iso })
const fill = (n: number) =>
  Array.from({ length: n }, (_, i) => dated(`2026-07-${String((i % 28) + 1).padStart(2, '0')}T00:00:00.000Z`))

describe('listWindowFloor', () => {
  it('returns null when the cap did NOT bind', () => {
    // The ordinary case for a reader near zero unread: the window holds
    // everything in scope, so there is nothing to exclude and the probe asks the
    // unbounded question. A floor here would filter arrivals out of every
    // under-the-cap reader's dot.
    expect(listWindowFloor(fill(499), LIMIT)).toBeNull()
  })

  it('returns the OLDEST publishedAt in the window when the cap bound', () => {
    const docs = [...fill(499), dated('2020-01-01T00:00:00.000Z')]
    expect(listWindowFloor(docs, LIMIT)).toBe('2020-01-01T00:00:00.000Z')
  })

  it('takes the LAST doc, not the first', () => {
    // The list sorts `-publishedAt`, so the last doc is the oldest. Reading the
    // first would put the floor at the TOP of the window and exclude nearly
    // everything below it, silencing the dot.
    const docs = [dated('2026-07-28T00:00:00.000Z'), ...fill(498), dated('2019-06-01T00:00:00.000Z')]
    expect(listWindowFloor(docs, LIMIT)).toBe('2019-06-01T00:00:00.000Z')
  })

  it('returns null when the cap bound but the oldest item in the window is UNDATED', () => {
    // `null` is the CORRECT answer here, not a fallback. `-publishedAt` sorts
    // null/missing last, so an undated item sitting inside the window means every
    // DATED item in scope is inside it too — and because the real sort is
    // `{publishedAt: -1, createdAt: -1}` (Payload's fallback sort, pinned by the
    // test below), any new arrival carries the max `createdAt` in scope and lands
    // at the top of its own publishedAt group, including the undated group. So
    // there is nothing the window would legitimately exclude and the unbounded
    // question is right.
    //
    // Passing the null through would emit `publishedAt >= null`, which matches
    // nothing and would silence the dot entirely.
    expect(listWindowFloor([...fill(499), { publishedAt: null }], LIMIT)).toBeNull()
  })

  it('returns null when the field is absent entirely, not just null', () => {
    // Mongo distinguishes missing from null and the corpus holds both, so the
    // undated case must not depend on which one it is.
    expect(listWindowFloor([...fill(499), {}], LIMIT)).toBeNull()
  })

  it('returns null for an empty-string publishedAt rather than passing it through', () => {
    // `Date.parse('')` is NaN, so an empty string would 400 the probe endpoint on
    // every single poll — the dot would stop working outright.
    expect(listWindowFloor([...fill(499), { publishedAt: '' }], LIMIT)).toBeNull()
  })

  it('binds at exactly the limit, not one past it', () => {
    // `docs.length < limit` is the boundary, and both off-by-ones are real
    // defects: `<=` leaves a full window unfloored and the original bug returns,
    // while `>` floors a 499-item window that already held everything.
    expect(listWindowFloor(fill(500), LIMIT)).not.toBeNull()
    expect(listWindowFloor(fill(499), LIMIT)).toBeNull()
  })

  it('uses the limit it is given, so a scoped read gets its own window', () => {
    // The scoped list caps at 5000. Hardcoding 500 here is what would make the
    // floor disagree with the query that produced the docs.
    expect(listWindowFloor(fill(500), 5000)).toBeNull()
  })

  it('handles an empty window', () => {
    expect(listWindowFloor([], LIMIT)).toBeNull()
  })
})

describe('the ungrouped-folder sentinel has exactly one definition', () => {
  // WHAT THIS REPLACED, and why the replacement is a different kind of check.
  //
  // Seven modules compared `?folder=` against `'__ungrouped__'` independently —
  // the probe, the list, mark-all, the SSR bootstrap, the scoped refresh, its kick
  // route and the reader, two of them under different local names. Nothing
  // compared the copies, and a unilateral change to any one makes the probe's feed
  // set differ from the list's in a folder view: probe scope wider than the
  // cursor's gives a dot no read can clear, narrower gives an arrival the list
  // shows but never announces. Both have shipped.
  //
  // The test that used to sit here asserted every copy still SAID the same thing,
  // and its own comment called a shared exported constant "the real fix". That
  // landed (`ungroupedFolder.ts`), so the invariant is now a fact of the module
  // graph and does not need pinning. What DOES need pinning is the regression:
  // nothing stops a future module from declaring its own copy again, and the
  // moment one does, the whole class of drift is back with every test green.
  //
  // So this scans the source tree for the literal instead. The one file allowed to
  // contain it is the one that defines it.
  const SENTINEL = '__ungrouped__'
  const DEFINITION = 'src/lib/ungroupedFolder.ts'
  const ROOT = new URL('../', import.meta.url)

  // COMMENTS ARE STRIPPED BEFORE SCANNING, and that is the whole difference
  // between this catching something and catching noise. Several modules name the
  // sentinel in prose (`app-items.mark-all.ts` documents it in its route header,
  // and the comments explaining this refactor quote it), and grading comments is
  // not what "one definition" means. `gate-probe.mjs` records the same lesson for
  // its own source scan.
  //
  // The `[^:]` guard keeps `https://` in a URL from being read as a line comment.
  const codeOf = (abs: URL) =>
    readFileSync(abs, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1')

  const sourceFiles = (dir: URL, acc: string[] = []): string[] => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      const child = new URL(`${entry.name}${entry.isDirectory() ? '/' : ''}`, dir)
      if (entry.isDirectory()) sourceFiles(child, acc)
      else if (/\.tsx?$/.test(entry.name)) acc.push(child.pathname)
    }
    return acc
  }

  const files = sourceFiles(ROOT)
  // EXACT paths, not suffixes. `endsWith('/lib/ungroupedFolder.ts')` exempted any
  // future `src/**/lib/ungroupedFolder.ts`, which is a hole in the one check that
  // is supposed to have none; and exempting `.test.ts` while not `.test.tsx` was
  // arbitrary in both directions — a component test using the literal failed
  // spuriously, and a helper named `*.test.ts` could hold a real consumer unseen.
  const abs = (rel: string) => new URL(`../${rel.replace(/^src\//, '')}`, import.meta.url).pathname
  const DEFINITION_PATH = abs(DEFINITION)
  // Tests may restate the literal: they are where the wire value is pinned, and a
  // test that imported the constant would pin nothing. Listed BY NAME so the
  // exemption cannot quietly widen.
  const TEST_EXEMPT = ['src/lib/unreadSummary.test.ts', 'src/lib/scopeRefreshScope.test.ts'].map(abs)

  // THE MATCHER, extracted so it can be tested against fixture text rather than
  // only exercised over a tree that (correctly) contains no offender.
  //
  // It covers all three spellings a declaration can take. The single-quote-only
  // version missed a template literal outright, and Prettier's `singleQuote: true`
  // rewrites the double-quoted form only when formatting actually runs — so "fails
  // if any module declares another" was not true as written.
  const matchesSentinel = (code: string): boolean =>
    code.includes(`'${SENTINEL}'`) || code.includes(`"${SENTINEL}"`) || code.includes(`\`${SENTINEL}\``)

  const holds = (file: string) => matchesSentinel(codeOf(new URL(`file://${file}`)))

  it('finds the source tree at all, so the scan below is not vacuous', () => {
    // Without this, a broken walk returns [] and "no module redeclares it" passes
    // by having read nothing. The exact shape of vacuity this repo keeps paying
    // for.
    expect(files.length).toBeGreaterThan(50)
    expect(files).toContain(DEFINITION_PATH)
  })

  it('is written out in exactly one module, the one that exports it', () => {
    const holders = files.filter(holds)
    const offenders = holders.filter((f) => f !== DEFINITION_PATH && !TEST_EXEMPT.includes(f))
    expect(offenders).toEqual([])
    // And the definition really is one of them, or the assertion above passes
    // against a constant that has been renamed out of existence.
    expect(holders).toContain(DEFINITION_PATH)
  })

  it('catches a redeclaration in any of the three quote styles', () => {
    // AGAINST LITERAL FIXTURES, not against the array the matcher is built from.
    //
    // The first version of this test constructed its haystack out of the same
    // `spellings` array the matcher used, so the `.some()` was true by
    // construction and only the array's LENGTH was really asserted. A review
    // caught it: narrowing the matcher's own use back to single quotes — the
    // exact regression the test claims to block — left the whole file green,
    // because the tree contains no offender under any spelling and this test
    // never called the matcher. Fixture strings are what make it bite.
    expect(matchesSentinel("const X = '__ungrouped__'")).toBe(true)
    expect(matchesSentinel('const X = "__ungrouped__"')).toBe(true)
    expect(matchesSentinel('const X = `__ungrouped__`')).toBe(true)
  })

  it('does not fire on a near-miss, so the scan cannot pass by matching everything', () => {
    expect(matchesSentinel('const X = "ungrouped"')).toBe(false)
    expect(matchesSentinel('const X = "__unsorted__"')).toBe(false)
    expect(matchesSentinel('// the __ungrouped__ bucket, in prose only')).toBe(false)
    expect(matchesSentinel('')).toBe(false)
  })

  it('carries the value the wire and every persisted scope already use', () => {
    // The one place the literal is legitimately restated. `?folder=` carries it on
    // three endpoints and the reader persists it as the selected scope, so
    // changing the string breaks bookmarked URLs and every scope already saved.
    // Every other module now imports the constant, which means NOTHING else would
    // fail if the value changed — this assertion is the only thing standing there.
    expect(UNGROUPED_FOLDER).toBe('__ungrouped__')
  })
})

describe('the window floor’s unstated dependency on Payload’s fallback sort', () => {
  it('does not disable the fallback sort, because the floor’s boundary behaviour depends on it', () => {
    // The list sorts `-publishedAt`, which is not unique, so Payload appends a
    // `-createdAt` fallback (`buildSortParam.js`, gated on
    // `adapter.disableFallbackSort`). The real order is therefore
    // `{publishedAt: -1, createdAt: -1}`, and TWO properties the floor relies on
    // come from that second key: an arrival tying the floor sorts ABOVE the
    // incumbents it ties (so `greater_than_equal` shows it instead of stranding
    // it), and the newest undated arrival is the FIRST of the undated group.
    //
    // Setting `disableFallbackSort` would silently reopen the lost-arrival class
    // this whole mechanism exists to close, with every gate still green — a review
    // pointed out that nothing anywhere pinned it. Reading the config as text
    // rather than importing it keeps this a cheap unit test instead of booting
    // Payload.
    const config = readFileSync(new URL('../payload.config.ts', import.meta.url), 'utf8')
    expect(config).not.toMatch(/disableFallbackSort/)
  })
})

// The DERIVATION SITE for the failing mark, as distinct from the predicate.
//
// `isFeedFailing` has its own exhaustive unit tests in feedHealth.test.ts. What
// those cannot catch is this site calling it wrongly. The specific drift worth
// guarding: passing a narrowed object like `{ consecutiveFailures }` instead of
// the feed. That still typechecks, still passes every predicate test, and
// silently disables rate-limit suppression for the whole sidebar — which is the
// surface AC 2 is actually about.
describe('computeUnreadSummary: the failing verdict it ships to the client', () => {
  const mkPayload = (feedDoc: Record<string, unknown>) => {
    const payload = {
      logger: { info: () => {}, warn: () => {}, error: () => {} },
      find: async ({ collection }: { collection: string }) => {
        if (collection === 'subscriptions') {
          return { docs: [{ id: 's1', title: null, folder: null, createdAt: null, feed: feedDoc }] }
        }
        return { docs: [] }
      },
      count: async () => ({ totalDocs: 0 }),
    }
    return payload as unknown as Parameters<typeof computeUnreadSummary>[0]['payload']
  }

  const summaryFor = async (feedDoc: Record<string, unknown>) => {
    const summary = await computeUnreadSummary({
      payload: mkPayload(feedDoc),
      req: {} as Parameters<typeof computeUnreadSummary>[0]['req'],
      user: { id: 'u1' },
    })
    // `UnreadSummary` is a union: the scoped variant carries no folders. This
    // call passes no scope, so the unscoped variant is the one that comes back,
    // but the compiler cannot infer that from the arguments.
    if (!('folders' in summary)) throw new Error('expected an unscoped summary')
    return summary.folders.flatMap((f) => f.feeds).find((f) => f.feedId === 'f1')
  }

  const base = { id: 'f1', url: 'https://a.test/f', title: 'A', domain: null }

  it('marks a feed at the threshold as failing', async () => {
    const feed = await summaryFor({ ...base, consecutiveFailures: 3, rateLimitedAt: null })
    expect(feed?.failing).toBe(true)
  })

  it('does NOT mark a rate-limited feed, at the same counter', async () => {
    // The paired assertion. Same counter, one field different, opposite verdict
    // — so a site that dropped `rateLimitedAt` on the way in fails here while
    // the test above keeps passing.
    // Stamped relative to now, never a hard-coded date: suppression is bounded
    // to 48h, so a fixed timestamp would age out and turn this green test red.
    const feed = await summaryFor({
      ...base,
      consecutiveFailures: 3,
      rateLimitedAt: new Date().toISOString(),
    })
    expect(feed?.failing).toBe(false)
  })

  it('does not mark a healthy feed', async () => {
    const feed = await summaryFor({ ...base, consecutiveFailures: 0, rateLimitedAt: null })
    expect(feed?.failing).toBe(false)
  })
})
