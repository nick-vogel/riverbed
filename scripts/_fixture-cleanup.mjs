// Shared per-run fixture cleanup for the gates.
//
// **The problem this exists for, measured rather than assumed.** On 2026-08-03,
// 697 of 816 feeds in the dev database were dead `.invalid` gate fixtures, along
// with 646 fixture users, 2,490 items and 1,027 subscriptions. Every scheduled
// poll cycle was therefore mostly DNS failures against hosts that never existed,
// which distorts any timing measured against dev and makes a real slow feed
// invisible in the noise. A scan of the suite the same day found 64 of 74
// fixture-creating gates with no feed cleanup at all, so this is a class, not
// three scripts. (Asana 1217096119540802.)
//
// **Why a shared helper and not a copied block.** The cleanup that already
// existed in `gate-cursor-clock` and `gate-kick-outcome-latency` was copied by
// hand, and its first version threw at runtime because `ObjectId` was missing
// from the import — caught by a real run, not by inspection. Nothing here
// constructs an ObjectId: every id is resolved by querying for it, so the same
// mistake is not available to make.
//
// USAGE — one call at the end of a gate, and the same call is safe to make
// again on a later run:
//
//     import { cleanupFixtures } from './_fixture-cleanup.mjs'
//     ...
//     await cleanupFixtures({ feeds: new RegExp(`gate-thing-${stamp}`), users: new RegExp(`gate-thing-${stamp}`) })
//
// Scope the `feeds` and `users` regexes to THIS RUN's stamp, never to the gate's
// whole prefix.
//
// ⚠ **THAT RULE USED TO FORBID A PREFIX-WIDE DELETE OUTRIGHT, AND THE REASON IT
// GAVE IS NO LONGER TRUE.** The reason was: "gates run concurrently in worktrees
// and lanes, and a prefix-wide delete would tear out a parallel run's fixtures
// mid-assertion." Every lane now DERIVES ITS OWN DATABASE from the worktree
// directory (`scripts/lib/lane.mjs`), and `mongoUrl()` refuses a part-set
// environment rather than falling back to a shared one, so a parallel lane's
// fixtures are not in this database to tear out. Within one lane the suite runs
// its gates sequentially (`gate-reader-suite.mjs` spawns each with `spawnSync`),
// so there is no parallel run here either.
//
// The rule is kept anyway, because it still buys the other thing it always
// bought: a run that deletes only what it made is re-runnable and is readable.
// It is now a DISCIPLINE and not a safety barrier, and `emptyCrossRunState`
// below is the deliberate, argued exception. Leaving the old reason in place
// would have been worse than no comment at all, because the next reader obeys a
// prohibition without re-checking why it exists. (riverbed#152.)
import { MongoClient } from 'mongodb'
import {
  KEPT_ADMIN_EMAIL,
  betterAuthChildCollections,
  cleanedVersionsCollections,
  crossRunCollections,
  legacyCollections,
  userOwnedCollections,
} from './lib/collection-taxonomy.mjs'
import { mongoUrl } from './lib/lane.mjs'

const MONGO = mongoUrl()

/** The names of every collection the database really has. */
const collectionsIn = async (db) => new Set((await db.listCollections().toArray()).map((c) => c.name))

/** The same refusal `cleanupFixtures` makes, hoisted so `emptyCrossRunState` makes it too. */
const assertLocal = (url, who) => {
  if (!/^mongodb:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url)) {
    throw new Error(`${who} refuses a non-local database: ${url}`)
  }
}

/**
 * Empty every collection the taxonomy marks `crossRun`, unconditionally.
 *
 * ⚠ **THIS DELETES ROWS IT HAS NOT IDENTIFIED, WHICH NOTHING ELSE IN THIS FILE
 * DOES.** The argument for why no narrower query exists, and for why nothing
 * emptied here is content, is at `crossRunCollections()` in
 * `scripts/lib/collection-taxonomy.mjs`.
 *
 * ⚠ **AN ABSENT COLLECTION IS SKIPPED HERE, AND THAT IS NOT THE `dots-seen`
 * MISTAKE.** The rule everywhere else in this file is that a missing collection
 * name is a typo and has to be an error, because a name TYPED BY HAND can be
 * wrong. No name here is typed by hand: every one comes from the taxonomy, whose
 * test pins `collectionNameForSlug` against mongoose's own pluralizer and fails
 * the build on a collection nobody classified. All four are also created lazily
 * on first write (the first waitlist submit, the first favicon resolve, the first
 * poll cycle, the first enqueue), so absence is the NORMAL state of a fresh lane
 * database and refusing over it would take the whole suite down, which is exactly
 * what RVBD-81 did.
 *
 * Safe to call any number of times, from any point in a gate.
 *
 * @param {object} [opts]
 * @param {string} [opts.mongoUrl]
 * @returns {Promise<Record<string, number>>} deleted counts per collection
 */
export const emptyCrossRunState = async ({ mongoUrl: url = MONGO } = {}) => {
  assertLocal(url, 'emptyCrossRunState')
  const client = new MongoClient(url)
  await client.connect()
  try {
    const db = client.db()
    return await emptyCrossRunStateIn(db, await collectionsIn(db))
  } finally {
    await client.close()
  }
}

/**
 * Print the one-line summary and return the counts, so an exit can be written as
 * `return logged(deleted, quiet)`.
 *
 * A FUNCTION rather than a block at the end, because `cleanupFixtures` now has
 * three exits and the two early ones can carry cross-run counts. Printing from
 * only the last exit would have reported a silent cleanup for the very sweep
 * that runs on every call.
 */
const logged = (deleted, quiet) => {
  if (!quiet && Object.keys(deleted).length) {
    const summary = Object.entries(deleted)
      .map(([k, v]) => `${k}:${v}`)
      .join(' ')
    console.log(`cleanup: ${summary}`)
  }
  return deleted
}

/**
 * The body of `emptyCrossRunState`, against a database a caller already has open
 * and a collection listing it has already paid for.
 */
const emptyCrossRunStateIn = async (db, present) => {
  const emptied = {}
  for (const { name } of crossRunCollections()) {
    if (!present.has(name)) continue
    const res = await db.collection(name).deleteMany({})
    if (res.deletedCount) emptied[name] = res.deletedCount
  }
  return emptied
}

// The collections a database is allowed NOT to have. Read from the taxonomy
// rather than typed here, because "optional" is a property of the collection and
// not of this script: `dots-seens` is optional because RVBD-81 removed it, and a
// database created after that never had it.
const LEGACY = new Set(legacyCollections())

/**
 * Delete a gate run's fixtures and everything hanging off them, and empty the
 * cross-run state whether or not this run has any fixtures to find.
 *
 * @param {object} opts
 * @param {RegExp} [opts.feeds]  matches the fixture feeds' `url`/`canonicalUrl`
 * @param {RegExp} [opts.users]  matches the fixture users' `email`
 * @param {string} [opts.mongoUrl]
 * @param {boolean} [opts.quiet] suppress the one-line summary
 * @returns {Promise<Record<string, number>>} deleted counts per collection
 */
export const cleanupFixtures = async ({ feeds, users, mongoUrl = MONGO, quiet = false } = {}) => {
  // A cleanup helper is a delete primitive with a regex for an argument, so it
  // refuses to speak to anything that is not an explicitly local database. The
  // same guard `purge-gate-residue.mjs` carries, for the same reason.
  assertLocal(mongoUrl, 'cleanupFixtures')

  const client = new MongoClient(mongoUrl)
  await client.connect()
  const deleted = {}
  try {
    const db = client.db()
    const present = await collectionsIn(db)

    // ⚠ **THE CROSS-RUN SWEEP RUNS BEFORE THE EARLY RETURNS, ON PURPOSE.** It
    // takes no argument, so there is no such thing as a caller it does not apply
    // to, and a gate that calls this with no regexes at all still gets it. The
    // early returns below are about a FIXTURE GRAPH this run cannot find; that
    // says nothing about a limiter counter or a leftover job, which belong to no
    // run and are what the next run trips over.
    Object.assign(deleted, await emptyCrossRunStateIn(db, present))

    if (!feeds && !users) return logged(deleted, quiet)

    // ⚠ **A COLLECTION NAME THAT DOES NOT EXIST IS AN ERROR, NOT A SKIP.** A
    // `present.has(...)` guard here once turned a misspelled collection name into
    // a silent no-op, so gates kept leaking their signature rows every run while
    // their comments claimed otherwise, and every test and gate stayed green.
    // Anything genuinely optional has to be declared optional rather than
    // discovered missing.
    //
    // "Declared optional" now has one place to be declared: `legacy: true` in
    // `lib/collection-taxonomy.mjs`. `dots-seens` is the only entry carrying it
    // (RVBD-81 removed the collection, and only a database created before that
    // still has the rows), so a database with no such collection is expected
    // there and nowhere else.
    const requireCollections = (names) => {
      const missing = names.filter((n) => !present.has(n))
      if (missing.length) {
        throw new Error(`cleanupFixtures: no such collection(s): ${missing.join(', ')}.`)
      }
    }

    const idsOf = async (coll, q) =>
      present.has(coll) ? (await db.collection(coll).find(q, { projection: { _id: 1 } }).toArray()).map((d) => d._id) : []

    const feedIds = feeds ? await idsOf('feeds', { $or: [{ url: feeds }, { canonicalUrl: feeds }] }) : []
    // matrix-admin is every gate's bootstrap account: deleting it would break
    // the whole suite permanently, because `first-register` only succeeds on an
    // empty users collection. The address is the taxonomy's, so this tool and
    // `purge-gate-residue.mjs` cannot keep different opinions about it.
    const userIds = users ? await idsOf('users', { $and: [{ email: users }, { email: { $ne: KEPT_ADMIN_EMAIL } }] }) : []
    if (!feedIds.length && !userIds.length) return logged(deleted, quiet)

    const itemIds = feedIds.length ? await idsOf('items', { feed: { $in: feedIds } }) : []

    // The owner FIELD is read from the taxonomy rather than assumed. Every
    // owner-scoped collection keys on `user` today, so a collection classified
    // with a different owner field would otherwise be swept on a field it does
    // not have, matching nothing while looking like it worked.
    const byOwner = (ownerField) => (userIds.length ? [{ [ownerField]: { $in: userIds } }] : [])
    const byItem = itemIds.length ? [{ item: { $in: itemIds } }] : []
    const byFeed = feedIds.length ? [{ feed: { $in: feedIds } }] : []

    // ⚠ **THE OWNER-SCOPED HALF OF THIS PLAN IS NO LONGER TYPED HERE.** It was,
    // and it disagreed with the identical list in `purge-gate-residue.mjs`:
    // `feed-adds` was in that one and not this one, so a gate that added a feed
    // left its `feed-adds` row behind on every run while this helper reported a
    // clean cleanup. Both tools now read `userOwnedCollections()` from
    // `lib/collection-taxonomy.mjs`, and a collection added with an owner is
    // therefore cleaned by both or classified as something else on purpose.
    //
    // Some of those collections are reachable a SECOND way, through the fixture
    // items or the fixture feeds rather than through the fixture user. That is a
    // property of the collection, so `reachableVia` is declared in the taxonomy
    // and read here rather than typed into this tool and the purge separately.
    const reached = { item: byItem, feed: byFeed }

    // Children before parents, so nothing is orphaned if this is interrupted.
    const plan = [
      ...userOwnedCollections().map(({ name, ownerField, reachableVia }) => [
        name,
        [...byOwner(ownerField), ...(reachableVia ? reached[reachableVia] : [])],
      ]),
      ['items', byFeed],
      ['feeds', feedIds.length ? [{ _id: { $in: feedIds } }] : []],
      ['users', userIds.length ? [{ _id: { $in: userIds } }] : []],
    ]

    requireCollections(
      plan.map(([coll]) => coll).filter((coll) => !LEGACY.has(coll)),
    )
    for (const [coll, clauses] of plan) {
      if (clauses.length === 0) continue
      if (LEGACY.has(coll) && !present.has(coll)) continue
      const res = await db.collection(coll).deleteMany(clauses.length === 1 ? clauses[0] : { $or: clauses })
      if (res.deletedCount) deleted[coll] = res.deletedCount
    }

    // **The Better Auth identity store, which is where the fixtures really pile
    // up.** Every OTP-logging gate creates a row in `user` and at least one in
    // `session`, and those are SEPARATE from Payload's `users` collection —
    // `ensurePayloadUser` mirrors one into the other. Measured 2026-08-03 while
    // Payload `users` held 9 rows: `user` held 2,285 and `session` 2,360. So a
    // cleanup that took only the Payload doc left the bigger half behind.
    //
    // Keyed on the Better Auth user's OWN id, not the Payload id: `session.userId`
    // and `passkey.userId` reference the former, and using the latter would match
    // nothing while looking like it worked.
    if (users) {
      const authUserIds = (
        await db
          .collection('user')
          .find({ $and: [{ email: users }, { email: { $ne: KEPT_ADMIN_EMAIL } }] }, { projection: { _id: 1 } })
          .toArray()
      ).map((d) => d._id)
      if (authUserIds.length) {
        for (const { name: coll, userIdField } of betterAuthChildCollections()) {
          if (!present.has(coll)) continue
          const res = await db.collection(coll).deleteMany({ [userIdField]: { $in: authUserIds } })
          if (res.deletedCount) deleted[coll] = res.deletedCount
        }
        const res = await db.collection('user').deleteMany({ _id: { $in: authUserIds } })
        if (res.deletedCount) deleted.user = res.deletedCount
      }
    }

    // Payload keeps a version row per document; without this the drafts history
    // outlives every fixture it described and grows without bound. The set is
    // `cleanedVersionsCollections()` and is not computed here: which histories
    // exist, and which of them may be deleted by the id of a parent this run is
    // also deleting, are both the taxonomy's facts, with the argument for the
    // `cleaned` filter written once beside that derivation.
    //
    // ⚠ WHAT THIS SWEEP REACHES IS NARROWER THAN THAT SET, deliberately. A
    // version row is keyed on its parent's id, and this helper resolves ids for
    // feeds, items and users only, so every other parent is skipped for want of
    // a key rather than for want of a name. That is the right division of
    // labour: this runs inside a single gate and cleans what that gate made,
    // while a full scan of every history table per gate is a cost nothing here
    // can justify. History whose parent an EARLIER run deleted is unreachable by
    // any id this tool can hold, and `purge-gate-residue.mjs` is what sweeps it,
    // proven by `gate-version-orphans.mjs`. Keying on those ids is also what
    // stops this touching a LIVE document's history.
    const parentIds = { feeds: feedIds, items: itemIds, users: userIds }
    for (const { name: coll, parent } of cleanedVersionsCollections()) {
      const parents = parentIds[parent]
      if (!parents?.length || !present.has(coll)) continue
      const res = await db.collection(coll).deleteMany({ parent: { $in: parents } })
      if (res.deletedCount) deleted[coll] = res.deletedCount
    }

    return logged(deleted, quiet)
  } finally {
    await client.close()
  }
}

/**
 * Register a cleanup that runs even when the gate THROWS.
 *
 * ⚠ **Every call site was on the happy path, and that is the wrong path.** A
 * `cleanupFixtures(...)` line sitting after the last assertion runs only when
 * the script reaches it; a Playwright `waitForSelector` timeout, a rejected
 * fetch, or any other throw exits before it and leaves the whole fixture graph
 * behind. That is precisely the run you repeat while debugging, so the leak is
 * worst exactly when it hurts most.
 *
 * Node's `process.on('exit')` cannot be used: it is synchronous and a Mongo
 * round trip is not. This hooks the two async-capable signals instead —
 * `uncaughtException` and `unhandledRejection` — and returns a function to call
 * on the happy path, so a gate cleans up once whichever way it ends.
 *
 *     const cleanup = onExitCleanupFixtures({ feeds: ..., users: ... })
 *     ... the gate ...
 *     await cleanup()
 */
export const onExitCleanupFixtures = (opts) => {
  let done = false
  const run = async () => {
    if (done) return
    done = true
    try {
      await cleanupFixtures(opts)
    } catch (err) {
      // Never let cleanup mask the real failure that brought us here.
      console.error(`cleanup failed: ${err?.message ?? err}`)
    }
  }
  const onFatal = async (err) => {
    console.error(`gate threw, cleaning up first: ${err?.message ?? err}`)
    await run()
    process.exit(1)
  }
  process.once('uncaughtException', onFatal)
  process.once('unhandledRejection', onFatal)
  return run
}
