// THE RULE THAT DECIDES WHAT A SURVIVING ROW IS, AND WHICH SURVIVOR IS A DEFECT.
// riverbed#154; the module under test carries the measurement behind it, and
// `docs/gate-residue-measurement.md` sections 1 to 4 are the evidence.
//
// ⚠ **EVERY ASSERTION HERE HAS A NEGATIVE TWIN, and the twins are the point.** A
// rule that only proves "the fixture is caught" also passes when EVERYTHING is
// called a fixture, and that failure is the expensive one: this classification is
// what a report tells an operator to act on, and the act is a delete. The
// measurement found 312 rows of real Ars Technica, HubSpot, Verge, xkcd and
// Daring Fireball content inside the residue, so the real feeds and articles
// below are not decoration, they are the rows a wrong rule would take.
import { describe, expect, it } from 'vitest'

import { versionsCollectionForSlug } from './collection-taxonomy.mjs'
import { CATEGORIES, CATEGORY_NOTES, categoryFor, summariseResidue, sweepKindFor } from './residue-categories.mjs'

// ⚠ **A VERSIONS COLLECTION NAME IS DERIVED HERE TOO, never typed.** Both cleanup
// tools used to type `_items_versions` and friends as literals, and
// `collection-taxonomy.test.mjs` scans every file in `scripts/` for a literal
// coming back, this one included. It names a versions collection after the SLUG
// and not after the pluralized collection, which is the trap that makes a typed
// name match nothing while looking correct.
const V = {
  feeds: versionsCollectionForSlug('feeds'),
  items: versionsCollectionForSlug('items'),
  users: versionsCollectionForSlug('users'),
  media: versionsCollectionForSlug('media'),
  posts: versionsCollectionForSlug('posts'),
  domains: versionsCollectionForSlug('domains'),
  pollOutcomes: versionsCollectionForSlug('poll-outcomes'),
  // A collection nobody has classified, built the same way, so the unswept answer
  // below is about the taxonomy having no entry rather than about a typed name.
  unclassified: versionsCollectionForSlug('a-collection-nobody-declared'),
}

// A stand-in for `ObjectId`, which is the shape that matters: a distinct object
// per id, equal to nothing by `===`, and carrying its hex in `toString`. Using
// the real driver here would import mongodb for a rule that never touches it.
// Borrowed verbatim from `version-orphans.test.mjs`, which pins the same trap.
const oid = (hex) => ({ toString: () => hex })

/** The shorthand the assertions below read in: category and reason as one pair. */
const decide = (collection, row, fixtureIds) => categoryFor({ collection, row, fixtureIds })

/** A fixture-id map, written as plain object literals of string arrays. */
const resolved = (byCollection) =>
  new Map(Object.entries(byCollection).map(([name, ids]) => [name, new Set(ids)]))

describe('the three categories', () => {
  it('are exactly three, frozen, and each one is documented', () => {
    // The whole reason this module exists is that ONE number could not show
    // progress. A fourth category added without a note, or a frozen list quietly
    // mutated by a caller, puts that back.
    expect(CATEGORIES).toEqual(['kept-on-purpose', 'fixture-survived', 'unswept'])
    expect(Object.isFrozen(CATEGORIES)).toBe(true)
    for (const category of CATEGORIES) expect(CATEGORY_NOTES[category]).toMatch(/\S/)
  })
})

describe('what the purge does to a collection', () => {
  it('sweeps a pattern-cleaned collection and its history by pattern', () => {
    expect(sweepKindFor('feeds')).toBe('pattern')
    expect(sweepKindFor('items')).toBe('pattern')
    expect(sweepKindFor('waitlists')).toBe('pattern')
    // `reasonFor` hands a versions collection its parent's reason, so the history
    // of a pattern-cleaned document is pattern-cleaned without being named.
    expect(sweepKindFor(V.feeds)).toBe('pattern')
  })

  it('keeps `media`, `payload-migrations` and the restored `posts`, history included', () => {
    // The NEGATIVE TWIN of the row above. A sweep that took every versions
    // collection it found would delete history the taxonomy is told not to touch,
    // which is the defect `versionsCollections()` warns about in its docblock.
    expect(sweepKindFor('media')).toBe('kept')
    expect(sweepKindFor('payload-migrations')).toBe('kept')
    expect(sweepKindFor('posts')).toBe('kept')
    expect(sweepKindFor(V.media)).toBe('kept')
    expect(sweepKindFor(V.posts)).toBe('kept')
  })

  it('calls the blind-spot collections unswept, which is what 430 of the 1,237 rows were', () => {
    // Section 3 of the measurement: these appear in NEITHER cleanup tool's plan.
    // `rateLimit` alone was 228 rows and auto-resets inside the hour.
    expect(sweepKindFor('rateLimit')).toBe('unswept')
    expect(sweepKindFor('authOtpCounters')).toBe('unswept')
    expect(sweepKindFor('verification')).toBe('unswept')
    expect(sweepKindFor('payload-preferences')).toBe('unswept')
  })

  it('lets `crossRun` beat the collection’s own reason, in both reasons it collides with', () => {
    // ⚠ THIS IS THE ORDERING THE MODULE TURNS ON. `domains`, `poll-outcomes` and
    // `payload-jobs` are `hazard` and `waitlistLimits` is `expires`, so reading
    // the reason alone would call all four `unswept` while the purge empties
    // every one of them, and a survivor in an emptied collection would then be
    // invisible.
    expect(sweepKindFor('domains')).toBe('entire')
    expect(sweepKindFor('poll-outcomes')).toBe('entire')
    expect(sweepKindFor('payload-jobs')).toBe('entire')
    expect(sweepKindFor('waitlistLimits')).toBe('entire')
  })

  it('empties a cross-run collection’s derived history too', () => {
    // `crossRunCollections()` derives the history entry rather than listing it,
    // so `_domains_versions` (1 orphan row in the measurement) and
    // `_poll-outcomes_versions` (16 rows) come along with their parents.
    expect(sweepKindFor(V.domains)).toBe('entire')
    expect(sweepKindFor(V.pollOutcomes)).toBe('entire')
  })

  it('calls a collection nobody has classified unswept, not swept', () => {
    // The honest answer rather than the safe-looking one: no tool sweeps what no
    // tool knows about. Claiming `pattern` here would report a real leak as
    // handled, which is exactly how `refresh-outcomes` hid 213 rows.
    expect(sweepKindFor('a-collection-nobody-classified')).toBe('unswept')
    expect(sweepKindFor(V.unclassified)).toBe('unswept')
  })
})

describe('a row in a collection the purge keeps or never sweeps', () => {
  it('is kept on purpose wherever the collection is kept, whatever the row looks like', () => {
    expect(decide('media', { _id: 'm1' }).category).toBe('kept-on-purpose')
    expect(decide('payload-migrations', { _id: 'g1' }).category).toBe('kept-on-purpose')
    expect(decide('posts', { _id: 'p1' }).category).toBe('kept-on-purpose')
  })

  it('is unswept wherever no tool sweeps the collection, even when it is plainly a gate’s row', () => {
    // ⚠ THE NEGATIVE TWIN THAT MATTERS MOST IN THIS PAIR. A `rateLimit` row keyed
    // on a stamped `@riverbed.test` address is unmistakably a gate's, and it is
    // still NOT a defect: no tool ever claimed it, and Better Auth resets the row
    // inside the hour. Calling it `fixture-survived` would put 228 rows into the
    // one category that is supposed to mean "a tool is broken".
    const gateish = { _id: 'r1', key: 'gate-1757012345@riverbed.test' }
    expect(decide('rateLimit', gateish)).toEqual({ category: 'unswept', why: 'nothing sweeps this collection' })
    expect(decide('authOtpCounters', gateish).category).toBe('unswept')
    expect(decide('verification', gateish).category).toBe('unswept')
    expect(decide('payload-preferences', { _id: 'pref1' }).category).toBe('unswept')
  })
})

describe('a row in a collection the purge empties entirely', () => {
  it('is a survived fixture, because the sweep claimed the whole table', () => {
    for (const collection of ['domains', 'payload-jobs', 'poll-outcomes', 'waitlistLimits']) {
      expect(decide(collection, { _id: 'x1' })).toEqual({
        category: 'fixture-survived',
        why: 'collection is emptied entirely',
      })
    }
  })

  it('is a survived fixture even when the row describes a REAL host', () => {
    // ⚠ THE NEGATIVE TWIN, and it runs the other way from every other one here.
    // A `domains` row is keyed on a real hostname and holds a real favicon, so it
    // LOOKS like content. It is still a defect if it survives, because the purge
    // empties the table: the favicon resolver short-circuits on an existing row
    // with revalidation suppressed for thirty days, so a survivor hands the next
    // run a stale icon and no refetch.
    expect(decide('domains', { _id: 'd1', host: 'arstechnica.com' }).category).toBe('fixture-survived')
    expect(decide(V.domains, { _id: 'dv1', parent: 'd1' }).category).toBe('fixture-survived')
    expect(decide(V.pollOutcomes, { _id: 'pv1', parent: 'po1' }).category).toBe('fixture-survived')
  })
})

describe('a feed that survived the purge', () => {
  it('is kept on purpose when it is a real source the gates subscribe to', () => {
    // Section 1: seven surviving feeds were real sources, and their items were
    // 129 of the 176 surviving items. `gate-favicons` really does subscribe to
    // Ars Technica.
    expect(decide('feeds', { _id: 'f1', url: 'https://arstechnica.com/feed/', title: 'Ars Technica' })).toEqual({
      category: 'kept-on-purpose',
      why: 'no fixture rule matches it',
    })
    expect(decide('feeds', { _id: 'f2', url: 'https://daringfireball.net/feeds/main', title: 'Daring Fireball' }).category).toBe(
      'kept-on-purpose',
    )
  })

  it('is a survived fixture when it is a gate’s loopback fixture server', () => {
    // Section 4, shape one: five gates stand up an `http.createServer` on
    // `127.0.0.1` and subscribe to it. riverbed#153 widened the taxonomy to the
    // loopback HOST alone, because the titles those gates use ("Analytics Gate
    // Fixture", "Health dead") match no anchored title rule.
    expect(decide('feeds', { _id: 'f3', url: 'http://127.0.0.1:41337/feed.xml', title: 'Health dead' })).toEqual({
      category: 'fixture-survived',
      why: 'matches a fixture feed pattern',
    })
    expect(decide('feeds', { _id: 'f4', url: 'http://localhost:3131/rss', title: 'Post Limit Fixture A' }).category).toBe(
      'fixture-survived',
    )
  })

  it('is a survived fixture when it is a stamped subreddit fixture', () => {
    // Section 4, shape two: six `reddit.com/r/gate<stamp>/top/.rss` feeds, where
    // the host is real and only the path carries the mark.
    expect(
      decide('feeds', { _id: 'f5', url: 'https://www.reddit.com/r/gate1757012345/top/.rss' }).category,
    ).toBe('fixture-survived')
  })

  it('is kept when the subreddit is a real one that merely starts with the same letters', () => {
    // ⚠ THE NEGATIVE TWIN OF THE ROW ABOVE, and the reason the taxonomy's rule
    // REQUIRES the digit. `r/gatekeeping` is a real subreddit with a real
    // audience, and this classification is what an operator acts on.
    expect(decide('feeds', { _id: 'f6', url: 'https://www.reddit.com/r/gatekeeping/top/.rss' }).category).toBe(
      'kept-on-purpose',
    )
    // A real article feed whose PATH happens to contain the letters, which is the
    // unanchored-substring data-loss shape the taxonomy header names.
    expect(decide('feeds', { _id: 'f7', url: 'https://example.com/tag/watergate-papers/feed' }).category).toBe(
      'kept-on-purpose',
    )
  })
})

describe('an item that survived the purge', () => {
  it('is kept on purpose when it is a real article', () => {
    // Six surviving Daring Fireball articles in the measurement, plus a long tail
    // of its own linked posts. Nothing may take these.
    expect(decide('items', { _id: 'i1', url: 'https://daringfireball.net/linked/2026/09/01/example' })).toEqual({
      category: 'kept-on-purpose',
      why: 'no fixture rule matches it',
    })
  })

  it('is a survived fixture when its OWN url matches, even though its feed still exists', () => {
    // Section 4: 47 items hung off the eleven missed feeds and 37 already matched
    // by their own URL. The purge reached items only through
    // `feed: { $in: feedIds }`, and the orphaned-items sweep missed them too
    // because their parent feed was still there.
    expect(decide('items', { _id: 'i2', url: 'http://example.invalid/post/1' })).toEqual({
      category: 'fixture-survived',
      why: 'matches a fixture url',
    })
  })

  it('is a survived fixture when the caller already resolved it by query', () => {
    // The strongest route, and the one that reaches a row whose own fields say
    // nothing: the caller ran the taxonomy's own `FIXTURE_ITEM_QUERY` over the
    // live database and got this id back.
    expect(decide('items', { _id: 'i3', url: 'https://theverge.com/x' }, resolved({ items: ['i3'] }))).toEqual({
      category: 'fixture-survived',
      why: 'resolved as a fixture row',
    })
    // ⚠ THE NEGATIVE TWIN. The same real URL, with the id absent from the set, is
    // content. A resolved set that leaked every id would pass the row above.
    expect(decide('items', { _id: 'i4', url: 'https://theverge.com/x' }, resolved({ items: ['i3'] })).category).toBe(
      'kept-on-purpose',
    )
  })
})

describe('a user row', () => {
  it('is a survived fixture on a stamped test address, in Payload and in Better Auth alike', () => {
    expect(decide('users', { _id: 'u1', email: 'gate-1757012345@riverbed.test' })).toEqual({
      category: 'fixture-survived',
      why: 'is a fixture user',
    })
    expect(decide('user', { _id: 'au1', email: 'gate-1757012345@riverbed.test' }).category).toBe('fixture-survived')
  })

  it('keeps the bootstrap admin, whose address looks exactly like a fixture', () => {
    // ⚠ THE NEGATIVE TWIN WITH THE WORST FAILURE MODE IN THE REPOSITORY.
    // `matrix-admin@riverbed.test` matches the fixture email rule on its face, and
    // deleting it breaks the suite PERMANENTLY: a gate bootstraps through
    // `first-register`, which only succeeds on an empty users collection.
    expect(decide('users', { _id: 'u2', email: 'matrix-admin@riverbed.test' }).category).toBe('kept-on-purpose')
    expect(decide('user', { _id: 'au2', email: 'matrix-admin@riverbed.test' }).category).toBe('kept-on-purpose')
  })

  it('keeps a real person', () => {
    expect(decide('users', { _id: 'u3', email: 'reader@example.org' }).category).toBe('kept-on-purpose')
  })
})

describe('an owner-scoped row', () => {
  const fixtures = resolved({ users: ['fixture-user'], items: ['fixture-item'], feeds: ['fixture-feed'] })

  it('is a survived fixture when a fixture user owns it', () => {
    expect(decide('folders', { _id: 'fo1', user: 'fixture-user' }, fixtures)).toEqual({
      category: 'fixture-survived',
      why: 'owned by a fixture user',
    })
    expect(decide('refresh-outcomes', { _id: 'ro1', user: 'fixture-user' }, fixtures).category).toBe('fixture-survived')
  })

  it('is kept when a real user owns it', () => {
    // ⚠ THE NEGATIVE TWIN. Without it, "owner in the set" and "owner exists" pass
    // the same tests, and the second one takes every folder in the database.
    expect(decide('folders', { _id: 'fo2', user: 'real-user' }, fixtures)).toEqual({
      category: 'kept-on-purpose',
      why: 'no fixture rule matches it',
    })
  })

  it('honours the SECOND way in, which is the taxonomy’s `reachableVia`', () => {
    // `saves` and `item-states` also point at an item; `subscriptions` also
    // points at a feed. A save on a fixture item is a fixture row even when the
    // user who made it is real, which is how a gate's own save survives.
    expect(decide('saves', { _id: 's1', user: 'real-user', item: 'fixture-item' }, fixtures)).toEqual({
      category: 'fixture-survived',
      why: 'hangs off a fixture item',
    })
    expect(decide('subscriptions', { _id: 'sub1', user: 'real-user', feed: 'fixture-feed' }, fixtures)).toEqual({
      category: 'fixture-survived',
      why: 'hangs off a fixture feed',
    })
  })

  it('does not read a link the collection does not declare', () => {
    // ⚠ THE NEGATIVE TWIN OF `reachableVia`. `folders` declares no second route,
    // so a stray `item` field on one of its rows must not reach into the item set.
    // Applying every route to every collection is the shape that turns one
    // widening into a delete nobody previewed.
    expect(decide('folders', { _id: 'fo3', user: 'real-user', item: 'fixture-item' }, fixtures).category).toBe(
      'kept-on-purpose',
    )
    // And the mirror: `saves` declares `item`, not `feed`.
    expect(decide('saves', { _id: 's2', user: 'real-user', feed: 'fixture-feed' }, fixtures).category).toBe(
      'kept-on-purpose',
    )
  })
})

describe('a Better Auth child row', () => {
  const fixtures = resolved({ user: ['fixture-auth-user'], users: ['fixture-user'] })

  it('is a survived fixture when it keys on a fixture auth user', () => {
    expect(decide('session', { _id: 'se1', userId: 'fixture-auth-user' }, fixtures)).toEqual({
      category: 'fixture-survived',
      why: 'owned by a fixture auth user',
    })
    expect(decide('passkey', { _id: 'pk1', userId: 'fixture-auth-user' }, fixtures).category).toBe('fixture-survived')
  })

  it('is kept when it keys on a real auth user', () => {
    expect(decide('session', { _id: 'se2', userId: 'real-auth-user' }, fixtures).category).toBe('kept-on-purpose')
  })

  it('does not accept the PAYLOAD user id in place of the Better Auth one', () => {
    // ⚠ THE TRAP THE TAXONOMY WARNS ABOUT IN ITS OWN HEADER. Better Auth's
    // children key on Better Auth's id, not Payload's, and keying them on the
    // Payload id matches nothing while looking like it worked. Here the same
    // mistake in the other direction would call a real session a fixture.
    expect(decide('session', { _id: 'se3', userId: 'fixture-user' }, fixtures).category).toBe('kept-on-purpose')
  })
})

describe('a version row', () => {
  const fixtures = resolved({ feeds: ['fixture-feed'], users: ['fixture-user'] })

  it('follows a fixture parent', () => {
    expect(decide(V.feeds, { _id: 'fv1', parent: 'fixture-feed' }, fixtures)).toEqual({
      category: 'fixture-survived',
      why: 'history of a fixture feeds row',
    })
    expect(decide(V.users, { _id: 'uv1', parent: 'fixture-user' }, fixtures).category).toBe('fixture-survived')
  })

  it('follows a real parent, which is the same rule in the other direction', () => {
    // ⚠ THE NEGATIVE TWIN. 176 of the measured survivors were the LIVE history of
    // real feeds and items. A rule that called every version row a fixture would
    // delete the history of content the purge deliberately keeps.
    expect(decide(V.feeds, { _id: 'fv2', parent: 'real-feed' }, fixtures)).toEqual({
      category: 'kept-on-purpose',
      why: 'no fixture rule matches it',
    })
  })

  it('does not read a parent id out of the wrong collection’s set', () => {
    // A `_feeds_versions` row whose parent id happens to equal a fixture USER id
    // is not history of a fixture feed. The pairing comes from
    // `versionsCollections()`, which is what makes this impossible to get wrong
    // by hand.
    expect(decide(V.feeds, { _id: 'fv3', parent: 'fixture-user' }, fixtures).category).toBe('kept-on-purpose')
  })
})

describe('id comparison', () => {
  it('compares an ObjectId by its string, not by identity', () => {
    // ⚠ THE FAILURE MODE THIS PINS IS TOTAL, and it is the one
    // `version-orphans.mjs` documents. A `Set` of `ObjectId`s answers `has` for no
    // `ObjectId` the caller did not put in it, so comparing the raw values would
    // match NOTHING and report a database full of survived fixtures as content.
    const fixtures = resolved({ users: ['64b0'], items: ['64b2'] })
    expect(decide('folders', { _id: oid('64b1'), user: oid('64b0') }, fixtures).category).toBe('fixture-survived')
    expect(decide('items', { _id: oid('64b2'), url: 'https://theverge.com/x' }, fixtures).why).toBe(
      'resolved as a fixture row',
    )
    // The negative twin: a different ObjectId with the same shape is still not a
    // match, so the string comparison is not just "everything matches".
    expect(decide('folders', { _id: oid('64b3'), user: oid('64b9') }, fixtures).category).toBe('kept-on-purpose')
  })

  it('treats a missing owner link as unmatched rather than as a match', () => {
    // A row with no owner field at all must not be swept in on `undefined`, and a
    // falsy but real id must still compare. `0` and `''` are legal ids.
    const fixtures = resolved({ users: ['0', ''] })
    expect(decide('folders', { _id: 'fo1' }, fixtures).category).toBe('kept-on-purpose')
    expect(decide('folders', { _id: 'fo2', user: null }, fixtures).category).toBe('kept-on-purpose')
    expect(decide('folders', { _id: 'fo3', user: 0 }, fixtures).category).toBe('fixture-survived')
    expect(decide('folders', { _id: 'fo4', user: '' }, fixtures).category).toBe('fixture-survived')
  })

  it('treats a collection the caller resolved nothing for as an empty set', () => {
    // A caller measuring ONE gate legitimately resolves no fixture users, and a
    // throw there would turn "this gate left nothing" into a crash.
    expect(decide('folders', { _id: 'fo1', user: 'anybody' }, resolved({})).category).toBe('kept-on-purpose')
    expect(decide('folders', { _id: 'fo2', user: 'anybody' }).category).toBe('kept-on-purpose')
  })
})

describe('the residue summary', () => {
  const fixtureIds = resolved({ users: ['fixture-user'], feeds: ['fixture-feed'] })
  const rowsByCollection = {
    feeds: [
      { _id: 'f1', url: 'https://arstechnica.com/feed/' },
      { _id: 'f2', url: 'http://127.0.0.1:41337/feed.xml' },
      { _id: 'f3', url: 'https://www.reddit.com/r/gate1757012345/top/.rss' },
    ],
    folders: [
      { _id: 'fo1', user: 'fixture-user' },
      { _id: 'fo2', user: 'real-user' },
    ],
    rateLimit: [{ _id: 'r1' }, { _id: 'r2' }],
    media: [{ _id: 'm1' }],
    domains: [{ _id: 'd1', host: 'arstechnica.com' }],
  }

  it('accounts for every row exactly once', () => {
    // ⚠ THE ARITHMETIC IS THE INSTRUMENT'S OWN SELF-CHECK. A row counted twice, or
    // dropped, reproduces the defect the measurement was written to correct:
    // section 3 of the doc had to be corrected after the fact because a number
    // that looked complete was not.
    const { totals } = summariseResidue({ rowsByCollection, fixtureIds })
    const given = Object.values(rowsByCollection).reduce((n, rows) => n + rows.length, 0)
    expect(totals['kept-on-purpose'] + totals['fixture-survived'] + totals.unswept).toBe(given)
    expect(totals).toEqual({ 'kept-on-purpose': 3, 'fixture-survived': 4, unswept: 2 })
  })

  it('names where each category’s rows are and on what grounds', () => {
    const { byCategory } = summariseResidue({ rowsByCollection, fixtureIds })
    expect(byCategory['fixture-survived'].feeds).toEqual({
      count: 2,
      ids: ['f2', 'f3'],
      why: ['matches a fixture feed pattern'],
    })
    expect(byCategory['fixture-survived'].folders).toEqual({
      count: 1,
      ids: ['fo1'],
      why: ['owned by a fixture user'],
    })
    expect(byCategory.unswept.rateLimit.count).toBe(2)
    expect(byCategory['kept-on-purpose'].media.why).toEqual(['a cleanup must not touch this collection'])
  })

  it('leaves a collection out of a category it has no rows in', () => {
    // ⚠ THE NEGATIVE TWIN OF THE ROW ABOVE. A report that listed every collection
    // under every category with a zero is a matrix of mostly nothing, and the
    // defect count stops being readable at a glance, which is the one thing this
    // instrument is for.
    const { byCategory } = summariseResidue({ rowsByCollection, fixtureIds })
    expect(byCategory['fixture-survived'].media).toBeUndefined()
    expect(byCategory['fixture-survived'].rateLimit).toBeUndefined()
    expect(byCategory.unswept.feeds).toBeUndefined()
    expect(byCategory['kept-on-purpose'].domains).toBeUndefined()
  })

  it('deduplicates and sorts the reasons, so two runs over the same rows agree byte for byte', () => {
    const { byCategory } = summariseResidue({
      rowsByCollection: {
        saves: [
          { _id: 's1', user: 'fixture-user' },
          { _id: 's2', user: 'fixture-user' },
          { _id: 's3', item: 'fixture-item' },
        ],
      },
      fixtureIds: resolved({ users: ['fixture-user'], items: ['fixture-item'] }),
    })
    expect(byCategory['fixture-survived'].saves.why).toEqual(['hangs off a fixture item', 'owned by a fixture user'])
  })

  it('reports three zeros for an empty residue rather than an empty object', () => {
    // A gate that leaves nothing is 32 of the 120 measured, and it has to be
    // distinguishable from a harness that never ran. A silent failure of the
    // measuring instrument reading as a result is the trap the doc's Method
    // section records hitting for real.
    const { totals, byCategory } = summariseResidue({ rowsByCollection: {} })
    expect(totals).toEqual({ 'kept-on-purpose': 0, 'fixture-survived': 0, unswept: 0 })
    expect(Object.keys(byCategory)).toEqual(['kept-on-purpose', 'fixture-survived', 'unswept'])
    for (const category of CATEGORIES) expect(byCategory[category]).toEqual({})
  })

  it('serialises to JSON with its keys in the documented order', () => {
    const json = JSON.stringify(summariseResidue({ rowsByCollection, fixtureIds }))
    expect(json.indexOf('"kept-on-purpose"')).toBeLessThan(json.indexOf('"fixture-survived"'))
    expect(json.indexOf('"fixture-survived"')).toBeLessThan(json.indexOf('"unswept"'))
  })
})

describe('an orphaned version row, whose parent document is already gone', () => {
  // 275 of the 1,237 rows measured on 2026-09-14 were exactly this shape, and
  // riverbed#151 taught the purge to sweep them. One surviving here means that
  // sweep missed it, so it is a DEFECT and not content. Without this route it
  // would fall through to the negative default and be reported as kept, which is
  // the single largest way a three-category report could still mislead.
  const live = new Map([['feeds', new Set(['real-feed'])]])

  it('is a defect when its parent is not among the live parents', () => {
    expect(
      categoryFor({ collection: V.feeds, row: { _id: 'fv1', parent: 'deleted-feed' }, liveIds: live }),
    ).toEqual({ category: 'fixture-survived', why: 'history of a document that no longer exists' })
  })

  it('is kept when its parent is alive, which is the whole safety claim', () => {
    // THE NEGATIVE TWIN. "Every orphan is a defect" also passes when every row is
    // called an orphan, and the history beside a real feed is real content.
    expect(
      categoryFor({ collection: V.feeds, row: { _id: 'fv2', parent: 'real-feed' }, liveIds: live }).category,
    ).toBe('kept-on-purpose')
  })

  it('is never judged at all when the caller supplies no live set for its parent', () => {
    // ⚠ AN ABSENT SET IS NOT AN EMPTY ONE. Treating it as empty would orphan
    // every row in the table, which is the total failure `version-orphans.mjs`
    // guards against one layer down.
    expect(
      categoryFor({ collection: V.items, row: { _id: 'iv1', parent: 'any' }, liveIds: live }).category,
    ).toBe('kept-on-purpose')
    expect(categoryFor({ collection: V.items, row: { _id: 'iv2', parent: 'any' } }).category).toBe(
      'kept-on-purpose',
    )
  })

  it('is never a row carrying no parent at all', () => {
    // Not history for a deleted document. It is a row this rule has no opinion
    // about, and calling it a defect would send somebody hunting for a leak that
    // does not exist.
    for (const parent of [null, undefined]) {
      expect(categoryFor({ collection: V.feeds, row: { _id: 'fv3', parent }, liveIds: live }).category).toBe(
        'kept-on-purpose',
      )
    }
  })

  it('compares the parent as a string, so an ObjectId parent is not called an orphan', () => {
    const liveOids = new Map([['feeds', new Set(['64b0'])]])
    expect(
      categoryFor({ collection: V.feeds, row: { _id: 'fv4', parent: oid('64b0') }, liveIds: liveOids })
        .category,
    ).toBe('kept-on-purpose')
    expect(
      categoryFor({ collection: V.feeds, row: { _id: 'fv5', parent: oid('64b1') }, liveIds: liveOids })
        .category,
    ).toBe('fixture-survived')
  })

  it('still answers for the fixture parent first, because that reason is more specific', () => {
    const fixtures = resolved({ feeds: ['fixture-feed'] })
    expect(
      categoryFor({
        collection: V.feeds,
        row: { _id: 'fv6', parent: 'fixture-feed' },
        fixtureIds: fixtures,
        liveIds: new Map([['feeds', new Set()]]),
      }).why,
    ).toBe('history of a fixture feeds row')
  })
})
