// Purge gate-test residue from a Riverbed DEV database.
//
// Years of gate runs leave fixture feeds, users and their whole object graph
// behind. In the main dev database that is 1,543 of 1,579 feeds and 1,472 of
// 1,476 users, which silently ruins any statistic taken against dev Mongo.
//
// Runs DRY by default. Pass --apply to delete.
//
//   node purge-gate-residue.mjs                          # dry run
//   node purge-gate-residue.mjs --apply                  # delete
//   MONGODB_URL=mongodb://localhost:27019/riverbed node purge-gate-residue.mjs --apply
//
// SAFETY NOTES
//
//   * matrix-admin@riverbed.test is KEPT deliberately. Gates bootstrap by
//     logging in and falling back to `first-register`, and first-register only
//     succeeds when the users collection is empty. With real users present,
//     deleting matrix-admin would break every gate permanently.
//   * Real feeds are kept along with their items, even where a gate had
//     subscribed to them. Only the fixture subscriptions go.
//   * Refuses to run against anything that is not an explicitly local dev
//     database, so it cannot be pointed at production by accident.
//   * THE TAXONOMY'S `crossRun` COLLECTIONS ARE EMPTIED ENTIRELY rather than by
//     a fixture pattern, and the dry run names them before it counts anything.
//     The argument is at `crossRunCollections()` in
//     `scripts/lib/collection-taxonomy.mjs`. There is NO FLAG for this. A sweep
//     nobody opts into is a sweep every run gets, which is the whole point, and
//     a flag would only make the next false product failure depend on
//     remembering it.
import { MongoClient } from 'mongodb'
import {
  COLLECTIONS,
  FIXTURE_FEED_QUERY as FIXTURE_FEED,
  FIXTURE_ITEM_QUERY as FIXTURE_ITEM,
  FIXTURE_PAGE_QUERY as FIXTURE_PAGE,
  FIXTURE_USER_QUERY as FIXTURE_USER,
  FIXTURE_WAITLIST_QUERY as FIXTURE_WAITLIST,
  betterAuthChildCollections,
  crossRunCollections,
  legacyCollections,
  userOwnedCollections,
  versionsCollections,
} from './lib/collection-taxonomy.mjs'
import { mongoUrl } from './lib/lane.mjs'
import { orphanedVersionRows } from './lib/version-orphans.mjs'

const MONGO = mongoUrl()
const APPLY = process.argv.includes('--apply')

if (!/^mongodb:\/\/(localhost|127\.0\.0\.1)[:/]/.test(MONGO)) {
  console.error(`Refusing to run against a non-local database: ${MONGO}`)
  process.exit(1)
}

// --apply DELETES BY PREFIX, so it requires a target someone typed.
//
// `mongoUrl()` derives a per-worktree database when MONGODB_URL is unset, and that
// is the right default for a gate which seeds and cleans its own rows. It is not
// the right default here. This script's whole job is bulk deletion, and a derived
// target is still an inferred one, which is the position stagger-next-due.ts takes
// and lib/mongo-url.mjs's own docblock cites.
//
// The DRY RUN is deliberately left on the derived target: it deletes nothing, and
// demanding the variable just to look would train the operator to type the prefix
// by hand, which is the habit that wiped a lane in the first place.
if (APPLY && !process.env.MONGODB_URL) {
  console.error('purge-gate-residue: REFUSING to --apply without an explicit MONGODB_URL.')
  console.error('')
  console.error(`  Derived from this worktree, a dry run would target: ${MONGO}`)
  console.error('  Deleting by prefix needs a database someone named, not one inferred.')
  console.error('')
  console.error('  Set MONGODB_URL to the database you intend to purge, then re-run with --apply.')
  // Deliberately NOT a paste-ready line with the derived URL filled in. That would
  // turn "a database someone named" into "a database this script named and the
  // operator echoed", which is the distinction the guard exists to draw. The
  // derived value is printed above as information, so the operator can recognise it
  // or reject it, and has to type the one they mean.
  process.exit(1)
}

// ⚠ **THE FIXTURE PREDICATES BELONG TO `lib/collection-taxonomy.mjs`**, with the
// anchoring rationale that belongs to them, because `_fixture-cleanup.mjs` needs
// the same answer to the same question and two tools with two opinions about
// what a fixture is are two chances to delete a real feed. That module declares
// each rule ONCE and builds both the Mongo query imported above and a plain
// predicate from it, and `lib/collection-taxonomy.test.mjs` runs that predicate
// over every real feed the gates subscribe to as a negative case.

// THE PLAN'S ROOTS COME FROM THE TAXONOMY.
//
// A ROOT is a collection the taxonomy classifies `cleaned` that hangs off no
// user and is not Better Auth's: its fixture rows are found by a pattern of
// their own and, for items, through the fixture feeds as well. This script asks
// the taxonomy by PAYLOAD SLUG and takes back the MONGO COLLECTION NAME, so the
// adapter's pluralization is applied where it is declared rather than typed
// here: `waitlist` answers `waitlists`, which is the one mistake that killed
// `dots-seen` twice.
//
// The reconciliation below is what keeps the taxonomy the single source rather
// than a second copy of one. A root the taxonomy gains and this script has no
// query for is a REFUSAL naming it, not a collection quietly left unpurged, and
// that is the exact shape of the `refresh-outcomes` defect: a name missing from a
// plan is invisible until somebody counts rows months later.
//
// ⚠ A root the taxonomy marks `legacy` is EXEMPT from that reconciliation.
// `legacy` means the collection is retired and only a database created before
// the retirement still carries its rows, so this script having no query for it is
// a DECLARED absence rather than a discovered one. Refusing over one would exit 1
// on every run, and `pnpm gate:reader` refuses to run without its purge, which is
// how RVBD-81 took the whole reader suite down.
//
// ⚠ Both refusals sit AFTER the `--apply` guard above and touch nothing it
// does. They can only fire on a taxonomy edit, never on a database.
const LEGACY = new Set(legacyCollections())
const rootBySlug = new Map(
  Object.entries(COLLECTIONS)
    .filter(([, entry]) => entry.reason === 'cleaned' && !entry.ownerField && !entry.betterAuth)
    .map(([name, entry]) => [entry.slug, name]),
)
const claimedRoots = new Set()
const root = (slug) => {
  const name = rootBySlug.get(slug)
  if (!name) {
    console.error(`purge-gate-residue: the taxonomy no longer classifies '${slug}' as a pattern-cleaned root.`)
    console.error('  Reclassify it, or teach this script how to find its fixture rows.')
    process.exit(1)
  }
  claimedRoots.add(name)
  return name
}

const USERS = root('users')
const FEEDS = root('feeds')
const ITEMS = root('items')
const PAGES = root('marketing-pages')
const WAITLISTS = root('waitlist')

const unclaimedRoots = [...rootBySlug.values()].filter((name) => !claimedRoots.has(name) && !LEGACY.has(name))
if (unclaimedRoots.length) {
  console.error(`purge-gate-residue: no fixture query for root collection(s): ${unclaimedRoots.join(', ')}.`)
  console.error('  A root the taxonomy knows about and this script does not is a collection nothing purges.')
  process.exit(1)
}

const client = new MongoClient(MONGO)
await client.connect()
const db = client.db()

const ids = async (coll, q) => (await db.collection(coll).find(q, { projection: { _id: 1 } }).toArray()).map((d) => d._id)

const feedIds = await ids(FEEDS, FIXTURE_FEED)
const userIds = await ids(USERS, FIXTURE_USER)
// ⚠ **TWO WAYS INTO AN ITEM, AND THE SECOND ONE IS NEW.** The parent link is
// still the main route and still does the bulk of the work: a fixture feed's
// items go with it whatever their own URLs look like. What it cannot do is reach
// an item whose parent feed was never selected, and measured 2026-09-14
// (riverbed#153) that was 47 items, 37 of which already matched a fixture
// pattern by their own URL. The orphaned-items sweep further down does not reach
// them either, because their parent feed still exists.
//
// DECLARED ONCE and used for both the id resolution and the plan's row below,
// because the two were separate copies of the same query and a widening applied
// to one of them deletes a different set than it previews.
const FIXTURE_ITEMS = { $or: [{ feed: { $in: feedIds } }, FIXTURE_ITEM] }
const itemIds = await ids(ITEMS, FIXTURE_ITEMS)

// Children before parents, so nothing is orphaned mid-run.
//
// ⚠ **THE OWNER-SCOPED ROWS ARE NOT NAMED HERE.** Which collections hang off a
// user, what the mongoose adapter really calls them, and which one a database is
// allowed not to have are `lib/collection-taxonomy.mjs`'s facts, and a copy of
// them here was wrong in both directions at once: an absent `refresh-outcomes`
// left 213 orphaned rows after a full apply run, and a `dots-seen` spelled
// without the adapter's pluralization matched nothing and left 509. Reading the
// list means a collection added with an owner is swept without anyone
// remembering this script, and `lib/collection-taxonomy.test.mjs` fails the build
// if a collection appears that nobody has classified at all.
const ownerScoped = userOwnedCollections()

// Some of the owner-scoped collections are reachable a SECOND way, through the
// fixture items or the fixture feeds rather than through the fixture user. That
// is a property of the collection, so `reachableVia` is declared in the taxonomy
// and read here, the same way the owner list is.
const reached = { item: { item: { $in: itemIds } }, feed: { feed: { $in: feedIds } } }

const plan = [
  [ITEMS, FIXTURE_ITEMS],
  ...ownerScoped.map(({ name, ownerField, reachableVia }) => [
    name,
    reachableVia
      ? { $or: [{ [ownerField]: { $in: userIds } }, reached[reachableVia]] }
      : { [ownerField]: { $in: userIds } },
  ]),
  [WAITLISTS, FIXTURE_WAITLIST],
  [PAGES, FIXTURE_PAGE],
  [FEEDS, FIXTURE_FEED],
  [USERS, FIXTURE_USER],
]

const present = new Set((await db.listCollections().toArray()).map((c) => c.name))

// A name that does not exist is a typo, not an empty collection, and skipping it
// silently is how `dots-seen` (really `dots-seens`) survived a full apply run.
// The ONE exception is a collection the taxonomy marks `legacy`, which is a
// declared absence rather than a discovered one: RVBD-81 removed `dots-seen`, so
// a database created after that never had it and refusing the whole run over it
// once took `pnpm gate:reader` down with it.
const assertKnown = (names) => {
  const missing = names.filter((n) => !present.has(n) && !LEGACY.has(n))
  if (missing.length) {
    console.error(`No such collection(s): ${missing.join(', ')}. The mongoose adapter pluralizes Payload slugs.`)
    process.exit(1)
  }
}
assertKnown(plan.map(([coll]) => coll))

// **EVERY ID THIS RUN TAKES, BY COLLECTION, RECORDED WHETHER OR NOT IT IS GONE YET.**
//
// Two later blocks need to know which rows are GOING rather than which are
// already gone, and in a DRY RUN those are different sets: nothing has been
// deleted, so reading what the database still holds describes a smaller
// operation than `--apply` performs. For a tool whose safety story is "runs dry
// by default", the preview has to describe the same operation, so every delete
// site records its ids here and the later blocks subtract them.
//
// The ledger also makes DOUBLE COUNTING impossible. A row is reachable by more
// than one of the queries below — a fixture item hangs off a fixture feed and is
// also an item whose feed is about to stop existing — and a dry run that counted
// it under both would report more rows than the apply deletes, which is the same
// disagreement in the other direction.
//
// Values are the RAW ids keyed by their string form, because the string is what
// compares reliably across an ObjectId and Better Auth's string ids, and the raw
// id is what a Mongo query needs back.
const doomed = new Map()
const doomedIn = (coll) => doomed.get(coll) ?? new Map()
const dooms = (coll, rowIds) => {
  if (!rowIds.length) return
  const seen = doomedIn(coll)
  for (const id of rowIds) seen.set(String(id), id)
  doomed.set(coll, seen)
}

// ⚠ **AN ID LIST IS DELETED IN BATCHES, because a query is one BSON document and
// the limit is 16MB.** Deleting by the id set rather than by the query that found
// it is what the ledger costs, and the main dev database holds 1,543 fixture
// feeds with their items behind them, so a whole-collection `$in` is reachable
// here in a way it was not when each block deleted by its own query. 20,000
// ObjectIds is well inside the limit and well outside anything a lane produces.
const DELETE_BATCH = 20_000

/**
 * Record `rowIds` as taken, delete them if this is an apply run, and say how many.
 *
 * THE ONLY PLACE A ROW LEAVES THIS DATABASE. Everything that deletes goes through
 * here, including the version sweep, which resolves its rows in JavaScript rather
 * than by a query and so cannot use `remove` below.
 */
const take = async (coll, rowIds) => {
  dooms(coll, rowIds)
  if (APPLY) {
    for (let i = 0; i < rowIds.length; i += DELETE_BATCH) {
      await db.collection(coll).deleteMany({ _id: { $in: rowIds.slice(i, i + DELETE_BATCH) } })
    }
  }
  return rowIds.length
}

/**
 * Resolve, record, then delete, and return how many rows that was.
 *
 * Resolving the ids FIRST is what makes the ledger exact in both modes; counting
 * and deleting in one step never produces the set. Rows this run has already
 * claimed are dropped, so a collection reached twice is counted once.
 */
const remove = async (coll, query) => {
  if (!present.has(coll)) return 0
  const already = doomedIn(coll)
  return take(coll, (await ids(coll, query)).filter((id) => !already.has(String(id))))
}

/** What `coll` still holds once this run has taken everything it is going to take. */
const survivors = async (coll) => {
  if (!present.has(coll)) return []
  const gone = doomedIn(coll)
  return (await ids(coll, {})).filter((id) => !gone.has(String(id)))
}

console.log(APPLY ? '=== APPLYING ===' : '=== DRY RUN (pass --apply to delete) ===')
for (const [coll, query] of plan) {
  const n = await remove(coll, query)
  if (n) console.log(`  ${coll.padEnd(20)} ${String(n).padStart(6)}`)
}

// **The Better Auth identity store, which holds the biggest fixture tables in
// the database.** Every OTP-logging gate creates a `user` row and at least one
// `session`, separate from Payload's `users`. Measured after a full apply run
// that left them untouched: `user` 2,285 and `session` 2,360, against 9 Payload
// users. The children come from `betterAuthChildCollections()`; `user` is named
// here because it is the ROOT of that graph, and `session` because the second
// block below sweeps it on its own key, whose user is already gone.
console.log('=== better auth identity ===')
{
  const authUsers = present.has('user')
    ? await db.collection('user').find(FIXTURE_USER, { projection: { _id: 1 } }).toArray()
    : []
  const authIds = authUsers.map((d) => d._id)
  if (authIds.length) {
    for (const { name: coll, userIdField } of betterAuthChildCollections()) {
      const n = await remove(coll, { [userIdField]: { $in: authIds } })
      if (n) console.log(`  ${coll.padEnd(20)} ${String(n).padStart(6)}`)
    }
    const n = await remove('user', { _id: { $in: authIds } })
    console.log(`  ${'user'.padEnd(20)} ${String(n).padStart(6)}`)
  }
  // Sessions whose user is gone at all, however they got that way.
  //
  // `survivors` rather than a live read, because in a DRY RUN the fixture auth
  // users above are still there and a live read would call their sessions
  // healthy. The ledger already holds the sessions taken by name, so the ones
  // counted here are only the ones that block reached in neither direction.
  if (present.has('session') && present.has('user')) {
    const n = await remove('session', { userId: { $nin: await survivors('user') } })
    if (n) console.log(`  ${'session (orphaned)'.padEnd(20)} ${String(n).padStart(6)}`)
  }
}

// Items whose feed no longer exists at all. These accumulate when a feed doc is
// removed without its items (an earlier partial cleanup, or a duplicate feed doc
// that was deduped away), and they are unreachable: every reader query starts
// from a feed, so nothing can ever surface them. Real content, dead storage.
{
  // ⚠ In DRY mode the fixture feeds have not been deleted yet, so reading the
  // live set here would count far fewer orphans than `--apply` will actually
  // remove. For a tool whose safety story is "runs dry by default", the preview
  // has to describe the same operation, which is what `survivors` gives: what
  // the collection holds MINUS what this run has claimed.
  //
  // The items the plan already claimed are dropped for the same reason in the
  // other direction. Every one of them hangs off a doomed feed, so in DRY mode
  // this query matches them a second time, and counting them twice makes the
  // preview larger than the apply instead of smaller. `remove` drops them.
  const orphanItemIds = (await ids(ITEMS, { feed: { $nin: await survivors(FEEDS) } })).filter(
    (id) => !doomedIn(ITEMS).has(String(id)),
  )
  if (orphanItemIds.length) {
    // The rows hanging off an item are `reachableVia: 'item'` in the taxonomy,
    // so they are read from it rather than named here, and a collection that
    // gains the same reachability is swept with them instead of being
    // forgotten. Children first, so nothing is orphaned mid-run.
    for (const { name: coll } of ownerScoped.filter((c) => c.reachableVia === 'item')) {
      await remove(coll, { item: { $in: orphanItemIds } })
    }
    const n = await remove(ITEMS, { _id: { $in: orphanItemIds } })
    console.log(`=== items whose feed no longer exists ===\n  ${ITEMS.padEnd(20)} ${String(n).padStart(6)}`)
  }
}

// **Rows whose OWNER is already gone.** Everything above keys on the fixture
// users found in THIS run, so a row belonging to a user deleted by an EARLIER
// run is unreachable by that query and survives every pass. Measured right after
// an apply that had just removed 2,282 auth users: 509 `dots-seens` and 214
// `refresh-outcomes` still sitting there, owned by nobody. Same shape as the
// orphaned-items block above, and the reason both exist is that a cleanup keyed
// on live parents can never catch what a previous incomplete cleanup left.
console.log('=== rows whose owner no longer exists ===')
{
  // `survivors` and not a live read, for the DRY RUN reason given above: the
  // fixture users are still present until `--apply` takes them, so a live read
  // would call their rows owned and report a smaller operation than the apply
  // performs. The rows the plan already claimed are dropped by `remove`.
  const liveUsers = await survivors(USERS)
  for (const { name: coll, ownerField } of ownerScoped) {
    const n = await remove(coll, { [ownerField]: { $nin: liveUsers } })
    if (n) console.log(`  ${coll.padEnd(22)} ${String(n).padStart(6)}`)
  }
}

// **VERSION HISTORY WHOSE PARENT DOCUMENT IS GONE.** `lib/version-orphans.mjs`
// holds the rule and the argument for it; `gate-version-orphans.mjs` proves it.
//
// ⚠ `versionsCollections()` WHOLE, AND NOT `cleanedVersionsCollections()`. That
// narrower derivation is for a sweep keyed on the id of a parent that is still
// alive, where the parent's reason still decides something. An orphan's parent
// is already gone, so filtering by its reason would only leave unreachable dead
// rows undeletable forever (riverbed#151).
//
// This block runs LAST because the two blocks above delete parents of their own:
// items whose feed no longer exists, and owner-scoped rows whose user no longer
// exists. Running before them would leave exactly their histories behind, which
// is the same defect this block exists to close, one layer down.
console.log('=== version history for a deleted parent ===')
for (const { name: coll, parent, legacy } of versionsCollections()) {
  if (!present.has(coll)) continue
  // ⚠ AN ABSENT PARENT COLLECTION IS AN EMPTY LIVE SET, WHICH ORPHANS EVERY ROW,
  // and that is only the right answer where the taxonomy DECLARES the parent
  // retired. `dots-seens` is gone from the config and its history is as
  // unreachable as the documents it described. Anywhere else, absence means the
  // pairing names a collection that does not exist, and treating a typo as "this
  // table has no live parents" would delete a whole history table. Skip instead.
  if (!present.has(parent) && !legacy) continue
  const rows = await db.collection(coll).find({}, { projection: { parent: 1 } }).toArray()
  const orphans = orphanedVersionRows(rows, await survivors(parent)).map((r) => r._id)
  if (!orphans.length) continue
  await take(coll, orphans)
  console.log(`  ${coll.padEnd(28)} ${String(orphans.length).padStart(6)}`)
}

// **STATE THAT CROSSES RUNS, EMPTIED ENTIRELY.** The taxonomy's `crossRun`
// entries, with the argument for emptying them at `crossRunCollections()`.
// Nothing above can reach these rows: there is no fixture query to write.
//
// ⚠ TWO CLAIMS, PRINTED SEPARATELY AND DELIBERATELY. "This collection will be
// emptied ENTIRELY" is a statement about the OPERATION, and it is true of a
// collection holding zero rows. "n rows matched" is a statement about THIS
// DATABASE. A dry run that printed only the counts would say nothing at all
// about an empty collection, and the operator would have no way to see that
// `--apply` is about to take a whole table rather than a fixture-shaped subset
// of one. That is the one thing about this block a reader has to be told.
//
// It runs LAST of the deleting blocks because the version-history sweep above
// reads `survivors('domains')` to decide what is orphaned. Emptying `domains`
// first would make every `_domains_versions` row look orphaned, and the ledger
// would then count the same rows under both blocks.
console.log('=== state that crosses runs, emptied ENTIRELY ===')
{
  const sweep = crossRunCollections()
  console.log(`  will empty ENTIRELY: ${sweep.map((c) => c.name).join(', ')}`)
  // An absent collection is NAMED rather than skipped in silence. All four are
  // created lazily on first write, so a fresh lane database legitimately has
  // none of them, and the operator should be able to tell "nothing to empty"
  // from "this name is wrong". The names are derived from the taxonomy and never
  // typed here, which is what makes "wrong" unlikely rather than impossible.
  const absent = sweep.filter((c) => !present.has(c.name)).map((c) => c.name)
  if (absent.length) console.log(`  absent from this database: ${absent.join(', ')}`)
  for (const { name } of sweep) {
    const n = await remove(name, {})
    if (n) console.log(`  ${name.padEnd(28)} ${String(n).padStart(6)}`)
  }
}

// The summary is the fixture graph read off the taxonomy: the ROOTS, plus the
// owner-scoped rows reachable through more than one of them, which is exactly
// the set a reader wants a count of after a purge. Naming them again here would
// be the same fact written twice inside one script. The ORDER is the taxonomy's
// declaration order, which is why it is not the order of the plan above.
//
// `survivors` and not a live read, so the dry run counts and names what `--apply` leaves.
console.log('\n=== what remains ===')
const remaining = [...rootBySlug.values(), ...ownerScoped.filter((c) => c.reachableVia).map((c) => c.name)]
for (const coll of remaining) {
  if (!present.has(coll)) continue
  console.log(`  ${coll.padEnd(20)} ${String((await survivors(coll)).length).padStart(6)}`)
}
console.log('  users kept:')
const keptUsers = new Set((await survivors(USERS)).map(String))
for (const u of await db.collection(USERS).find({}, { projection: { email: 1 } }).toArray()) {
  if (keptUsers.has(String(u._id))) console.log(`     - ${u.email}`)
}

// **WHAT THIS RUN KEPT, NAMED.**
//
// The keeping rule is NEGATIVE and stays negative: a row survives because it
// matches no fixture predicate, and there is no allowlist of real hosts here. An
// allowlist was rejected because it rots the first time a gate subscribes to
// something new, and it puts the upkeep on the person this work is meant to
// relieve. The rule was never wrong. It was SILENT, which is how the 312 real
// rows measured 2026-09-14 (docs/gate-residue-measurement.md, section 1) read as
// leakage for a month: 129 real articles behind 7 real feeds, plus their version
// history. Naming them costs one read and closes that reading forever.
//
// PRINTED AFTER `what remains` ON PURPOSE. That section answers HOW MANY rows are
// left, per collection, and this one answers WHICH of them are the real sources.
// Totals first, then the names that explain them, is the order a reader checks
// them in; and `what remains` already ends by naming the kept users, so the kept
// feeds read as the continuation of one naming block rather than as an
// interruption of the counts.
console.log('\n=== kept on purpose ===')
{
  // ⚠ `survivors` in BOTH modes, never a live read. In a DRY RUN the fixture
  // feeds are all still in the database, so a live read would list the feeds this
  // run is ABOUT TO DELETE as kept, which is the exact inversion this section
  // exists to prevent. `survivors` subtracts the run's `doomed` ledger, so the
  // dry run describes the same operation `--apply` performs. The same argument
  // the orphaned-items and orphaned-owner blocks above make, one level up.
  const keptFeedIds = await survivors(FEEDS)
  const keptFeeds = new Set(keptFeedIds.map((id) => String(id)))
  const keptItemIds = new Set((await survivors(ITEMS)).map((id) => String(id)))

  // Tallied by reading the items once and testing membership, rather than by a
  // `$in` per feed: the ids come from the ledger-subtracted sets above either
  // way, and one pass sends no id list to the server at all, so it cannot grow a
  // BSON document past the 16MB limit the batched delete above has to respect.
  const itemsPerFeed = new Map()
  if (present.has(ITEMS)) {
    for (const it of await db.collection(ITEMS).find({}, { projection: { feed: 1 } }).toArray()) {
      if (!keptItemIds.has(String(it._id))) continue
      const key = String(it.feed)
      if (!keptFeeds.has(key)) continue
      itemsPerFeed.set(key, (itemsPerFeed.get(key) ?? 0) + 1)
    }
  }

  // The zero case gets its own line. An empty section is indistinguishable from a
  // section that failed to run, and "no real feed survived" is a real answer a
  // fresh lane database gives.
  if (!keptFeeds.size) {
    console.log('  no feed survives this run')
  } else {
    // No `present` test here: a non-empty `keptFeeds` came out of `survivors`,
    // which answers with nothing at all for a collection this database does not
    // have, so presence is already established.
    //
    // ⚠ READ IN BATCHES. The main dev database holds 1,579 feeds and this is an
    // id list in one BSON document, which is the same 16MB limit the batched
    // delete above respects. The same batch size, for the same reason.
    const docs = []
    for (let i = 0; i < keptFeedIds.length; i += DELETE_BATCH) {
      const page = keptFeedIds.slice(i, i + DELETE_BATCH)
      docs.push(
        ...(await db.collection(FEEDS).find({ _id: { $in: page } }, { projection: { title: 1, url: 1 } }).toArray()),
      )
    }
    let underAKeptFeed = 0
    for (const f of docs) {
      const n = itemsPerFeed.get(String(f._id)) ?? 0
      underAKeptFeed += n
      console.log(`  ${String(n).padStart(6)}  ${String(f.title ?? '(untitled)').padEnd(28)} ${f.url ?? ''}`)
    }
    // TWO ITEM NUMBERS, AND THE DIFFERENCE IS THE ONE WORTH SEEING. The lines
    // above count only the items hanging off a kept feed, so an item whose feed
    // this run deletes, or whose `feed` names nothing at all, is in neither line
    // and the total would understate what survives. The orphaned-items block
    // above is meant to take exactly those, so a non-zero remainder here says
    // that block missed something rather than that a feed is quiet.
    const orphaned = keptItemIds.size - underAKeptFeed
    console.log(`  feeds kept: ${docs.length}, items kept: ${keptItemIds.size}`)
    if (orphaned) console.log(`  items kept under no kept feed: ${orphaned}`)
  }
}

await client.close()
