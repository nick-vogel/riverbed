// VERSION HISTORY WHOSE PARENT DOCUMENT IS GONE IS REMOVED, AND HISTORY WHOSE
// PARENT IS ALIVE IS NOT.
//
// riverbed#151. `lib/version-orphans.mjs` holds the rule and the measurement
// behind it.
//
// ⚠ **THIS GATE PROVES THE COUNT, NOT THE EXIT CODE.** `purge-gate-residue.mjs`
// exits 0 whether it deletes 263 rows or none, which is exactly how the defect
// survived: every run looked healthy. So this counts the orphaned rows itself,
// before and after, and the assertion is on the two numbers.
//
// ⚠ **IT RUNS `purge-gate-residue.mjs --apply` AGAINST THIS LANE'S DATABASE**,
// which deletes every fixture row in it. That is the operation under test and it
// is not a side effect that can be avoided. It is also why this gate is excluded
// from `measure-gate-residue.mjs`: a gate that runs the measurement's own instrument
// mid-measurement makes every later attribution meaningless.
//
// NOT a reader-suite member and not a demo-suite member: it never navigates to
// `/reader` and its name does not start with `gate-demo`, which is how both
// suites derive their membership. It needs no dev server and no Mailpit, so it
// runs from CI directly, as the LAST step in the job for the reason above.
//
// Run:
//   node scripts/gate-version-orphans.mjs
import { spawnSync } from 'node:child_process'

import { MongoClient, ObjectId } from 'mongodb'

import { collectionNameForSlug, versionsCollectionForSlug, versionsCollections } from './lib/collection-taxonomy.mjs'
import { laneEnv, mongoUrl } from './lib/lane.mjs'
import { REPO_ROOT, runFromRepoRoot } from './lib/repo-root.mjs'
import { orphanedVersionRows } from './lib/version-orphans.mjs'

// Run in THIS checkout, whatever directory the caller is standing in. Must come
// before any relative path or spawned child. See lib/repo-root.mjs.
runFromRepoRoot()

const MONGO = mongoUrl()

// DERIVED, NEVER TYPED. `collection-taxonomy.test.mjs` fails the build on a
// hand-typed `_<slug>_versions` literal anywhere under `src/` or `scripts/`,
// because both cleanup tools once carried such lists and `_saves_versions` was
// the one nobody remembered. A gate that seeds into a history table is no
// different: a literal here is a name that goes stale silently.
const FEEDS_HISTORY = versionsCollectionForSlug('feeds')
// A parent whose reason is NOT `cleaned`, which is the reason the old sweep
// skipped its history. That is exactly why the second stranded row goes here.
//
// ⚠ **IT USED TO BE `domains`, AND THAT STOPPED PROVING ANYTHING IN
// riverbed#152.** `domains` is classified `hazard`, which made it a correct
// choice at the time. It is now also marked `crossRun`, so the purge empties
// `_domains_versions` ENTIRELY in a later block, and a probe row there would be
// taken whether the orphan sweep reached it or not. The assertion would have
// stayed green while the defect it guards came back. `posts` is `restored`:
// equally outside the old `cleaned` filter, and swept by nothing but the orphan
// block. This gate failed on exactly this and is how it was caught.
// DERIVED for the same reason the history name is: the adapter's pluralization
// is the taxonomy's fact, and `posts` answering itself today is not a licence to
// type it.
const POSTS = collectionNameForSlug('posts')
const POSTS_HISTORY = versionsCollectionForSlug('posts')

// ALL THREE LANE VALUES GO TO THE CHILD, and `laneEnv()` is where that rule and
// its rationale live. This gate itself names none of them, which is what lets
// `laneEnv()` derive all three from the worktree.
const childLane = laneEnv()

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

const purge = (...args) =>
  spawnSync('node', ['scripts/purge-gate-residue.mjs', ...args], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...childLane },
    encoding: 'utf8',
    timeout: 5 * 60 * 1000,
  })

/**
 * Every row count the purge printed, keyed `section/collection`.
 *
 * THE WHOLE REPORT AND NOT ONE HEADING, because the ledger that makes the
 * version sweep agree between the two modes is the same ledger every other block
 * now reads. A parity assertion over one section would leave the other three
 * free to drift, and all three of them did drift before this change.
 *
 * The opening heading differs between the modes by design, so it is normalised.
 */
const reportedCounts = (stdout) => {
  const out = {}
  let section = null
  for (const line of (stdout || '').split('\n')) {
    if (line.startsWith('===')) {
      const heading = line.replaceAll('=', '').trim()
      if (heading.startsWith('APPLYING') || heading.startsWith('DRY RUN')) section = 'plan'
      else section = heading
      continue
    }
    const m = section && /^\s+(\S+)\s+(\d+)\s*$/.exec(line)
    if (m) out[`${section}/${m[1]}`] = Number(m[2])
  }
  return out
}

/** The `users kept` addresses, which carry no count and so are not in `reportedCounts`. */
const keptUsers = (stdout) => (stdout || '').split('\n').filter((line) => line.startsWith('     - '))

/** Just the version-history half of that report, keyed by collection. */
const versionCounts = (counts) =>
  Object.fromEntries(
    Object.entries(counts)
      .filter(([k]) => k.startsWith('version history for a deleted parent/'))
      .map(([k, v]) => [k.split('/')[1], v]),
  )

const client = new MongoClient(MONGO)
await client.connect()
const db = client.db()

/** Every version row in the database whose parent document does not exist, by collection. */
const orphansNow = async () => {
  const present = new Set((await db.listCollections().toArray()).map((c) => c.name))
  const out = {}
  for (const { name, parent } of versionsCollections()) {
    if (!present.has(name)) continue
    const live = present.has(parent)
      ? (await db.collection(parent).find({}, { projection: { _id: 1 } }).toArray()).map((d) => d._id)
      : []
    const rows = await db.collection(name).find({}, { projection: { parent: 1 } }).toArray()
    const orphans = orphanedVersionRows(rows, live)
    if (orphans.length) out[name] = orphans.length
  }
  return out
}

const total = (counts) => Object.values(counts).reduce((n, v) => n + v, 0)

// Every seeded document carries this, and the cleanup deletes by it alone, so
// this gate never takes a row it did not create.
const MARK = `gate-version-orphans-${Date.now()}`
const SEEDED = ['feeds', 'users', POSTS, FEEDS_HISTORY, POSTS_HISTORY]
const clear = async () => {
  for (const coll of SEEDED) await db.collection(coll).deleteMany({ __gateMark: MARK })
}

try {
  await clear()

  // A REAL feed, deliberately. Its host is `example.com` and its title starts
  // with none of the fixture prefixes, so no fixture predicate matches it and
  // the purge keeps it. That is what makes the live-parent case below a real
  // test: the history survives because its parent survives, not because the
  // purge never reached the collection.
  const liveParent = (
    await db.collection('feeds').insertOne({
      __gateMark: MARK,
      url: 'https://example.com/version-orphans/feed.xml',
      canonicalUrl: 'example.com/version-orphans/feed.xml',
      title: 'Version Orphans Live Parent Probe',
      createdAt: new Date(),
      updatedAt: new Date(),
    })
  ).insertedId

  const keptVersion = (
    await db.collection(FEEDS_HISTORY).insertOne({ __gateMark: MARK, parent: liveParent, latest: true })
  ).insertedId

  // THE REGRESSION. `_feeds_versions` is one of the four collections the old
  // sweep keyed on the ids it had just resolved, so a parent that was already
  // gone could not be named and this row survived every pass.
  const strandedInIdSweep = (
    await db.collection(FEEDS_HISTORY).insertOne({ __gateMark: MARK, parent: new ObjectId(), latest: true })
  ).insertedId

  // THE SECOND RESTRICTION. `posts` is classified `restored`, and the old sweep
  // was filtered to `cleaned` parents, so this row was in neither half. The
  // filter protects a live post document; it cannot protect this one, whose
  // parent never existed.
  //
  // A REAL POST IS SEEDED FIRST, and not for the probe's sake. The purge's
  // orphan block SKIPS a history whose parent COLLECTION is absent, because
  // treating a typo as "this table has no live parents" would delete a whole
  // history table. `posts` exists only once something has written a post, so a
  // lane that has never run `seed-blog-posts.mjs` would skip the very block
  // under test and the probe row would survive for a reason that is not a
  // defect. Seeding one marked row makes the collection present by construction.
  // It is `restored`, so the purge keeps it; `clear()` takes it back by mark.
  await db.collection(POSTS).insertOne({
    __gateMark: MARK,
    title: 'Version Orphans Live Parent Probe',
    slug: `version-orphans-probe-${MARK}`,
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  const strandedByReason = (
    await db.collection(POSTS_HISTORY).insertOne({ __gateMark: MARK, parent: new ObjectId(), latest: true })
  ).insertedId

  // THE CASE THE OLD ID SWEEP DID HANDLE, kept as the regression guard for this
  // change rather than for the defect. This parent is a FIXTURE feed, so it is
  // alive right now and the purge is about to take it; its history has to go
  // with it. The sweep no longer resolves that by id, it reads the ledger of
  // what the run is taking, and a ledger that failed to record would leave this
  // row behind while every assertion above still passed.
  const doomedParent = (
    await db.collection('feeds').insertOne({
      __gateMark: MARK,
      url: 'https://version-orphans.invalid/feed.xml',
      canonicalUrl: 'version-orphans.invalid/feed.xml',
      title: 'Gate Version Orphans Doomed Parent',
      createdAt: new Date(),
      updatedAt: new Date(),
    })
  ).insertedId

  await db.collection('users').insertOne({
    __gateMark: MARK,
    email: `${MARK}@riverbed.test`,
    createdAt: new Date(),
    updatedAt: new Date(),
  })

  const doomedVersion = (
    await db.collection(FEEDS_HISTORY).insertOne({ __gateMark: MARK, parent: doomedParent, latest: true })
  ).insertedId

  const before = await orphansNow()
  assert(total(before) >= 2, `the database holds orphaned version rows to remove (${total(before)})`)
  assert((before[FEEDS_HISTORY] ?? 0) >= 1, 'the stranded row in the id-swept collection counts as an orphan')
  assert((before[POSTS_HISTORY] ?? 0) >= 1, 'the stranded row beside a non-`cleaned` parent counts as an orphan')
  assert(
    (await db.collection(FEEDS_HISTORY).countDocuments({ _id: doomedVersion })) === 1,
    'the doomed fixture parent is still alive, so its history is not yet an orphan',
  )

  // THE DRY RUN DESCRIBES THE OPERATION THE APPLY PERFORMS. Nothing changes
  // between these two calls, so anything but equality is the preview lying.
  //
  // The preview is WIDER than the orphan count and has to be: the fixture
  // parent above is alive while the dry run looks, so its history is counted as
  // going without being an orphan yet. Comparing the totals would therefore be
  // wrong; what must hold is that no orphan is left out of the preview.
  const dry = purge()
  assert(dry.status === 0, `the dry run exits 0 (${dry.status})`)
  const dryCounts = reportedCounts(dry.stdout)
  const dryVersions = versionCounts(dryCounts)
  const understated = Object.entries(before).filter(([coll, n]) => (dryVersions[coll] ?? 0) < n)
  assert(understated.length === 0, `the dry run reports every orphan (missing ${JSON.stringify(understated)})`)
  assert(
    total(dryVersions) >= total(before) + 1,
    `the dry run also previews the doomed parent history (${total(dryVersions)})`,
  )

  const applied = purge('--apply')
  assert(applied.status === 0, `the apply run exits 0 (${applied.status})`)
  assert((applied.stdout || '').includes('=== APPLYING ==='), 'the apply run really applied')
  const appliedCounts = reportedCounts(applied.stdout)
  assert(
    JSON.stringify(appliedCounts) === JSON.stringify(dryCounts),
    `the dry run reports the same counts the apply run deletes (${JSON.stringify(dryCounts)} vs ${JSON.stringify(appliedCounts)})`,
  )
  assert(
    JSON.stringify(keptUsers(dry.stdout)) === JSON.stringify(keptUsers(applied.stdout)),
    `the dry run names the users the apply run keeps (${keptUsers(dry.stdout).length} vs ${keptUsers(applied.stdout).length})`,
  )
  // ANTI-VACUITY. Two empty reports are equal, and this run has at least the
  // three seeded version rows plus the fixture feed to delete.
  const deleting = Object.keys(dryCounts).filter((key) => !key.startsWith('what remains/'))
  assert(deleting.length >= 2, `the report the two runs agree on is not empty (${JSON.stringify(deleting)})`)

  const after = await orphansNow()
  assert(total(after) === 0, `no orphaned version row survives the apply run (${JSON.stringify(after)})`)
  assert(
    (await db.collection(FEEDS_HISTORY).countDocuments({ _id: strandedInIdSweep })) === 0,
    'the stranded row in the id-swept collection is gone',
  )
  assert(
    (await db.collection(POSTS_HISTORY).countDocuments({ _id: strandedByReason })) === 0,
    'the stranded row beside a non-`cleaned` parent is gone',
  )
  assert(
    (await db.collection(FEEDS_HISTORY).countDocuments({ _id: doomedVersion })) === 0,
    'history goes with the fixture parent this run deletes',
  )
  assert(
    (await db.collection('feeds').countDocuments({ _id: doomedParent })) === 0,
    'the fixture parent itself is gone, which is what made its history unreachable',
  )

  // THE POSITIVE CONTROL, and the one failure that would be unacceptable. A
  // sweep that deleted everything would pass every assertion above.
  assert(
    (await db.collection('feeds').countDocuments({ _id: liveParent })) === 1,
    'the real feed the purge is told to keep is still there',
  )
  assert(
    (await db.collection(FEEDS_HISTORY).countDocuments({ _id: keptVersion })) === 1,
    'version history whose parent is alive is never touched',
  )
} finally {
  await clear()
  await client.close()
}

console.log(failures === 0 ? '\nGATE PASSED' : `\nGATE FAILED (${failures})`)
process.exit(failures === 0 ? 0 : 1)
