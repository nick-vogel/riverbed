// WHAT A SURVIVING ROW IS, IN THREE CATEGORIES, AND WHICH ONE IS A DEFECT.
//
// `docs/gate-residue-measurement.md` measured 1,237 rows surviving a full
// `purge-gate-residue.mjs --apply` across 120 gates, and its headline finding is
// that the total is the least useful number in it: four unrelated things were
// inside one count. 312 rows were real content the purge keeps on purpose, 430
// were rows in collections no cleanup tool had a plan for, and only 194 were
// fixture-shaped rows a plan claimed and missed. A single "residue" number moved
// when any of those moved, so it could neither show progress nor fail a build.
//
// ⚠ **ROW COUNT IS ITSELF A PROXY, which is the defect the measurement was
// written to correct, one level down.** That sentence is in section 3 of the doc
// and it is the whole argument for this module: an instrument that reports one
// number reports the wrong one. This reports three, and exactly one of them
// ('fixture-survived') is a claim that a tool is broken.
//
// THIS MODULE OPENS NO DATABASE CONNECTION AND IMPORTS NO DRIVER. It is a
// classification over rows a caller has already read, for the same reason
// `version-orphans.mjs` is: the rule has to be exercisable with no database at
// all, and a measurement harness is an expensive place to discover the rule was
// wrong. `residue-categories.test.mjs` beside this file is that exercise.
//
// ⚠ **EVERY COLLECTION FACT IS DERIVED FROM `collection-taxonomy.mjs`, never
// typed here.** A second hand-maintained list of collection names is the exact
// failure the taxonomy exists to end: two tools each carried one, the two already
// disagreed, and 213 orphaned `refresh-outcomes` rows plus 509 `dots-seens` rows
// survived full apply runs because of it. A collection added to the taxonomy is
// classified by this module without anyone remembering this file.

import {
  betterAuthChildCollections,
  collectionNameForSlug,
  crossRunCollections,
  isFixtureFeed,
  isFixtureItem,
  isFixturePage,
  isFixtureUser,
  isFixtureWaitlistEntry,
  reasonFor,
  userOwnedCollections,
  versionsCollections,
} from './collection-taxonomy.mjs'
import { orphanedVersionRows } from './version-orphans.mjs'

/**
 * The three categories, and the order every report prints them in.
 *
 * ⚠ **ONLY ONE OF THEM IS A DEFECT.** The other two are facts about the design
 * that no amount of wiring changes, and the measurement's own conclusion is that
 * treating them as leaks sent the epic after 102 gates when the real finding was
 * eleven feeds in two shapes.
 */
export const CATEGORIES = Object.freeze(['kept-on-purpose', 'fixture-survived', 'unswept'])

/** @typedef {'kept-on-purpose'|'fixture-survived'|'unswept'} Category */

/** One line per category, so a report can print what it means without re-deriving it. */
export const CATEGORY_NOTES = Object.freeze({
  'kept-on-purpose':
    'Real content a cleanup must not touch. NOT a leak: 312 of the 1,237 measured rows were live articles and the feeds they hang off.',
  'fixture-survived':
    'A fixture-shaped row a cleanup tool claims to take and did not take. THE ONLY CATEGORY THAT IS A DEFECT.',
  unswept:
    'A row in a collection no cleanup tool sweeps at all, because it expires, it is self-limiting, or it is an unswept hazard. 430 of the 1,237 measured rows were these.',
})

// --- what the purge does to a collection --------------------------------------

/**
 * The names the purge reaches by a fixture predicate of their own, resolved
 * through the taxonomy's own slug-to-collection rule.
 *
 * ⚠ **RESOLVED, NOT TYPED.** The mongoose adapter pluralizes a Payload slug, so
 * `waitlist` is stored as `waitlists`, and typing the name by hand is the one
 * mistake that killed `dots-seen` twice: a plan naming a collection that does not
 * exist matches nothing and reports success.
 */
const FEEDS = collectionNameForSlug('feeds')
const ITEMS = collectionNameForSlug('items')
const USERS = collectionNameForSlug('users')
const PAGES = collectionNameForSlug('marketing-pages')
const WAITLISTS = collectionNameForSlug('waitlist')

/** Better Auth's own user table, the root of its identity graph. It has no Payload slug. */
const AUTH_USERS = 'user'

/**
 * The taxonomy's fixture predicates, keyed by the collection each one judges.
 *
 * Each entry reads the FIELDS the taxonomy's predicate takes, so a widening of a
 * rule over there lands here with no edit. riverbed#153 widened the feed rules to
 * a loopback host and a `reddit.com/r/gate<digit>` path, and this module gained
 * both without naming either.
 */
const FIXTURE_PREDICATES = new Map([
  [FEEDS, { test: (row) => isFixtureFeed(row), why: 'matches a fixture feed pattern' }],
  [ITEMS, { test: (row) => isFixtureItem(row), why: 'matches a fixture url' }],
  [USERS, { test: (row) => isFixtureUser(row?.email), why: 'is a fixture user' }],
  [AUTH_USERS, { test: (row) => isFixtureUser(row?.email), why: 'is a fixture user' }],
  [PAGES, { test: (row) => isFixturePage(row?.slug), why: 'matches a fixture page slug' }],
  [WAITLISTS, { test: (row) => isFixtureWaitlistEntry(row?.email), why: 'is a fixture waitlist address' }],
])

const CROSS_RUN = new Set(crossRunCollections().map((c) => c.name))
const OWNER_SCOPED = new Map(userOwnedCollections().map((c) => [c.name, c]))
const AUTH_CHILDREN = new Map(betterAuthChildCollections().map((c) => [c.name, c]))
const VERSIONS = new Map(versionsCollections().map((v) => [v.name, v]))

/**
 * What `purge-gate-residue.mjs` does to a collection, derived from the taxonomy
 * alone.
 *
 *   pattern  Fixture rows are found by a pattern, an owner, or a parent id.
 *   entire   The collection is emptied entirely, whatever the rows look like.
 *   kept     Nothing here is ever deleted.
 *   unswept  No cleanup tool has a plan for this collection at all.
 *
 * ⚠ **`crossRun` WINS OVER THE COLLECTION'S OWN REASON, and it has to.** The
 * taxonomy keeps the flag deliberately orthogonal to the six reasons: `domains`,
 * `poll-outcomes` and `payload-jobs` are `hazard` and `waitlistLimits` is
 * `expires`, and reading the reason alone would call all four `unswept` while the
 * purge empties every one of them. A survivor in a collection that is emptied
 * entirely is then invisible, which is the one row this instrument most needs to
 * see.
 *
 * A collection NOBODY HAS CLASSIFIED answers `unswept`, which is the honest
 * answer rather than a safe-looking one: no tool sweeps what no tool knows about.
 * `collection-taxonomy.test.mjs` is what stops that state from lasting.
 *
 * @param {string} collection A MONGO collection name, versions collections included.
 * @returns {'pattern'|'entire'|'kept'|'unswept'}
 */
export const sweepKindFor = (collection) => {
  // ⚠ FIRST, deliberately. See the argument above.
  if (CROSS_RUN.has(collection)) return 'entire'
  // `reasonFor` already hands a versions collection its parent's reason, so
  // `_feeds_versions` answers `pattern` and `_media_versions` answers `kept`
  // without either being named here.
  const reason = reasonFor(collection)
  if (reason === 'cleaned') return 'pattern'
  if (reason === 'kept-on-purpose' || reason === 'restored') return 'kept'
  return 'unswept'
}

// --- the id comparison --------------------------------------------------------

const EMPTY = new Set()

/**
 * The fixture ids the caller resolved for `collection`, or an empty set.
 *
 * A MISSING KEY IS AN EMPTY SET AND NEVER AN ERROR. A caller measuring one gate
 * legitimately resolves no fixture users at all, and making that throw would turn
 * "this gate left nothing" into a crash.
 */
const idsFor = (fixtureIds, collection) => fixtureIds?.get(collection) ?? EMPTY

/**
 * Whether `value` names a row in `set`, compared AS A STRING on both sides.
 *
 * ⚠ **BOTH SIDES ARE COMPARED AS STRINGS**, and that is load-bearing, exactly as
 * it is in `version-orphans.mjs`. An id is a Mongo `ObjectId` on Payload's
 * collections and a plain string on Better Auth's, `ObjectId` equality is not
 * `===`, and a `Set` of `ObjectId`s answers `has` for nothing the caller did not
 * put in it by identity. Comparing the raw values would find no fixture row
 * anywhere and report a clean database as a pile of kept content.
 *
 * ⚠ **A MISSING LINK IS NOT A MATCH.** `0` and `''` are legal ids, so the test is
 * for null and undefined and not for falsiness.
 */
const links = (set, value) => value !== null && value !== undefined && set.has(String(value))

// --- the decision -------------------------------------------------------------

/**
 * Which category one surviving row falls in, and the short reason why.
 *
 * ⚠ **THE FIXTURE RULE STAYS NEGATIVE: anything no fixture rule matches is
 * KEPT.** There is no allowlist of real hosts here and there must never be one.
 * The measurement found real articles from Ars Technica, HubSpot, The Verge, xkcd
 * and Daring Fireball's own linked posts in the residue, and a list of the hosts
 * seen that week would have called the next real source a leak while calling a
 * new fixture shape real. The same argument the taxonomy makes for anchoring its
 * delete patterns applies to this read-only rule one step weaker: a wrong answer
 * here becomes a wrong delete the moment someone acts on the report.
 *
 * @param {{collection: string, row: Record<string, unknown>, fixtureIds?: Map<string, Set<string>>, liveIds?: Map<string, Set<string>>}} input
 *   `fixtureIds` is keyed by MONGO COLLECTION NAME, and each value holds the id
 *   STRINGS the caller already resolved as fixture rows in that collection, by
 *   running the taxonomy's `FIXTURE_*_QUERY` over the live database. `liveIds` is
 *   keyed the same way and holds every id the collection currently holds; it is
 *   OPTIONAL, and it is what lets an orphaned version row be told from history the
 *   cleanup is keeping on purpose.
 * @returns {{category: Category, why: string}}
 */
export const categoryFor = ({ collection, row, fixtureIds, liveIds }) => {
  const kind = sweepKindFor(collection)

  if (kind === 'kept') return { category: 'kept-on-purpose', why: 'a cleanup must not touch this collection' }
  if (kind === 'unswept') return { category: 'unswept', why: 'nothing sweeps this collection' }
  // The purge empties this collection whatever the rows look like, so a survivor
  // is a defect with no further test to make.
  if (kind === 'entire') return { category: 'fixture-survived', why: 'collection is emptied entirely' }

  // From here the collection is pattern-cleaned, and the question is whether any
  // of the purge's five routes into a row reaches THIS row.

  // 1. The caller already resolved this row as a fixture by the taxonomy's own
  //    query. That is the strongest possible answer and it comes first.
  if (links(idsFor(fixtureIds, collection), row?._id)) return { category: 'fixture-survived', why: 'resolved as a fixture row' }

  // 2. The taxonomy's predicate for this collection, where it has one. This is
  //    the route that catches a row the caller's query missed, which is how the
  //    47 orphaned fixture items were found: their own URLs matched all along.
  const predicate = FIXTURE_PREDICATES.get(collection)
  if (predicate?.test(row)) return { category: 'fixture-survived', why: predicate.why }

  // 3. An owner-scoped row goes with the user that owns it, and some of them are
  //    reachable a SECOND way, through a fixture item or a fixture feed.
  //    `reachableVia` is the taxonomy's fact, read rather than typed.
  const owned = OWNER_SCOPED.get(collection)
  if (owned) {
    if (links(idsFor(fixtureIds, USERS), row?.[owned.ownerField])) {
      return { category: 'fixture-survived', why: 'owned by a fixture user' }
    }
    if (owned.reachableVia === 'item' && links(idsFor(fixtureIds, ITEMS), row?.item)) {
      return { category: 'fixture-survived', why: 'hangs off a fixture item' }
    }
    if (owned.reachableVia === 'feed' && links(idsFor(fixtureIds, FEEDS), row?.feed)) {
      return { category: 'fixture-survived', why: 'hangs off a fixture feed' }
    }
  }

  // 4. Better Auth's children key on Better Auth's OWN user id, which is not the
  //    Payload one. Keying them on the Payload id matches nothing while looking
  //    like it worked, which is why the field comes from the taxonomy.
  const authChild = AUTH_CHILDREN.get(collection)
  if (authChild && links(idsFor(fixtureIds, AUTH_USERS), row?.[authChild.userIdField])) {
    return { category: 'fixture-survived', why: 'owned by a fixture auth user' }
  }

  // 5. A version row is only ever as disposable as the document it describes, so
  //    it follows its parent in BOTH directions: a fixture parent makes it a
  //    survived fixture, and a real parent keeps it.
  const versioned = VERSIONS.get(collection)
  if (versioned && links(idsFor(fixtureIds, versioned.parent), row?.parent)) {
    return { category: 'fixture-survived', why: `history of a fixture ${versioned.parent} row` }
  }

  // 5b. ⚠ **AN ORPHANED VERSION ROW IS A DEFECT AND NOT CONTENT**, and without
  //     this route it would fall through to the negative default below and be
  //     reported as kept. It cannot be kept: its parent document is already gone,
  //     every read of a history starts from the document, and the row is
  //     unreachable forever. 275 of the 1,237 rows measured on 2026-09-14 were
  //     exactly this, and riverbed#151 taught the purge to sweep them, so one
  //     surviving here means that sweep missed it.
  //
  //     THE RULE IS `version-orphans.mjs`'s, CALLED RATHER THAN RESTATED. The
  //     purge and `gate-version-orphans.mjs` both delete by that function, and a
  //     report that decided orphanhood its own way could call a row a defect the
  //     purge is not even looking at. It also carries the two edge cases for
  //     free: ids compare as strings, and a row with no parent at all is never an
  //     orphan.
  //
  //     `liveIds` is OPTIONAL and a collection the caller did not supply is
  //     skipped rather than assumed empty. An absent set would otherwise orphan
  //     every row in the table, which is the same total failure that function
  //     guards against one layer down.
  if (versioned && liveIds?.has(versioned.parent)) {
    if (orphanedVersionRows([row], idsFor(liveIds, versioned.parent)).length) {
      return { category: 'fixture-survived', why: 'history of a document that no longer exists' }
    }
  }

  // 6. Nothing matched, so this is content. See the negative-rule argument above.
  return { category: 'kept-on-purpose', why: 'no fixture rule matches it' }
}

// --- the report ---------------------------------------------------------------

/**
 * The three-category report for one gate's residue, or a whole run's.
 *
 * The shape is JSON-serialisable and its key order is fixed, because this is what
 * a harness writes to disk and diffs against the previous run. `totals` answers
 * "did the defect count move"; `byCategory` answers "where, and on what grounds",
 * which is the question a single number could never answer and the reason section
 * 3 of the measurement had to be corrected after the fact.
 *
 * A collection with no rows in a category is ABSENT from that category rather than
 * present with a zero, so the report is a list of what happened rather than a
 * matrix of mostly nothing.
 *
 * @param {{rowsByCollection: Record<string, Record<string, unknown>[]>, fixtureIds?: Map<string, Set<string>>, liveIds?: Map<string, Set<string>>}} input
 * @returns {{totals: Record<Category, number>, byCategory: Record<Category, Record<string, {count: number, ids: string[], why: string[]}>>}}
 */
export const summariseResidue = ({ rowsByCollection, fixtureIds, liveIds }) => {
  /** @type {any} */
  const totals = {}
  /** @type {any} */
  const byCategory = {}
  for (const category of CATEGORIES) {
    totals[category] = 0
    byCategory[category] = {}
  }

  for (const [collection, rows] of Object.entries(rowsByCollection ?? {})) {
    for (const row of rows ?? []) {
      const { category, why } = categoryFor({ collection, row, fixtureIds, liveIds })
      totals[category] += 1
      const bucket = (byCategory[category][collection] ??= { count: 0, ids: [], why: new Set() })
      bucket.count += 1
      bucket.ids.push(String(row?._id))
      bucket.why.add(why)
    }
  }

  // The reasons are collected in a Set so a collection with 40 rows for one
  // reason prints that reason once, and sorted so two runs over the same rows
  // produce byte-identical output. Collection keys are sorted for the same
  // reason: a Mongo listing order is not a promise.
  for (const category of CATEGORIES) {
    const sorted = {}
    for (const collection of Object.keys(byCategory[category]).sort()) {
      const bucket = byCategory[category][collection]
      sorted[collection] = { count: bucket.count, ids: bucket.ids, why: [...bucket.why].sort() }
    }
    byCategory[category] = sorted
  }

  return { totals, byCategory }
}
