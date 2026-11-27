// A FIXTURE ON A LOOPBACK HOST, ON A RESERVED `.test` HOST, OR ON THE REAL
// REDDIT HOST IS CLEANED, AND THE REAL SUBSCRIPTION BESIDE IT IS NOT.
//
// riverbed#153, and the `.test` shape from riverbed#155. `lib/collection-taxonomy.mjs` holds the widened rules and the
// anchoring argument behind them; `lib/collection-taxonomy.test.mjs` exercises
// the predicates directly. This gate is the other half: it proves the rules
// reach real rows in real Mongo through `purge-gate-residue.mjs`, which is where
// a predicate that is right and a query that never runs would still look green.
//
// ⚠ **THIS GATE PROVES THE COUNT, NOT THE EXIT CODE.** The purge exits 0 whether
// it deletes every fixture row or none, which is exactly how the eleven feeds and
// forty-seven items this widening is for survived a full apply run for a month.
// So this counts the seeded rows itself, before and after, and the assertions are
// on the two numbers.
//
// ⚠ **EVERY ASSERTION HAS A NEGATIVE TWIN.** A widening is only worth having if
// it cannot take a real subscription with it, and "nothing was deleted" and
// "everything was deleted" both pass a test that only checks the fixtures went.
// So each fixture row is seeded beside a real row that shares its shape: a
// loopback fixture beside a real article quoting `127.0.0.1` in its slug, a
// `r/gate<stamp>` fixture beside the real `r/gatekeeping`. The real rows must
// survive the same run that takes the fixtures.
//
// ⚠ **IT RUNS `purge-gate-residue.mjs --apply` AGAINST THIS LANE'S DATABASE**,
// which deletes every fixture row in it. That is the operation under test and it
// is not a side effect that can be avoided. It is also why this gate is excluded
// from `measure-gate-residue.mjs`: a gate that fires the measurement's own instrument
// mid-measurement makes every later attribution meaningless. Same reason, and
// same position in CI, as `gate-version-orphans.mjs`.
//
// NOT a reader-suite member and not a demo-suite member: it never navigates to
// `/reader` and its name does not start with `gate-demo`, which is how both
// suites derive their membership. It needs no dev server and no Mailpit.
//
// Run:
//   node scripts/gate-fixture-widening.mjs
import { spawnSync } from 'node:child_process'

import { MongoClient } from 'mongodb'

import { collectionNameForSlug, isFixtureFeed, isFixtureItem } from './lib/collection-taxonomy.mjs'
import { laneEnv, mongoUrl } from './lib/lane.mjs'
import { REPO_ROOT, runFromRepoRoot } from './lib/repo-root.mjs'

// Run in THIS checkout, whatever directory the caller is standing in. Must come
// before any relative path or spawned child. See lib/repo-root.mjs.
runFromRepoRoot()

const MONGO = mongoUrl()

// DERIVED, NEVER TYPED. The adapter's pluralization is the taxonomy's fact, and
// `feeds` and `items` answering themselves today is not a licence to type them.
const FEEDS = collectionNameForSlug('feeds')
const ITEMS = collectionNameForSlug('items')

// ALL THREE LANE VALUES GO TO THE CHILD, and `laneEnv()` is where that rule and
// its rationale live. This gate itself names none of them.
const childLane = laneEnv()

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

const client = new MongoClient(MONGO)
await client.connect()
const db = client.db()

// Every seeded document carries this, and the cleanup deletes by it alone, so
// this gate never takes a row it did not create. The stamp is also what makes
// the subreddit fixture a FIXTURE: `gate` immediately followed by `Date.now()`
// is the shape every reddit gate mints, and the digit is what the rule requires.
const stamp = Date.now()
const MARK = `gate-fixture-widening-${stamp}`
const clear = async () => {
  for (const coll of [FEEDS, ITEMS]) await db.collection(coll).deleteMany({ __gateMark: MARK })
}

/**
 * The six feeds, three fixtures and three real, each fixture beside its lookalike.
 *
 * `fixture` is this gate's OWN expectation, asserted against the predicate before
 * anything is written, so a seed that no longer has the shape it claims is a
 * failure here rather than a vacuous pass after the purge.
 */
const FEED_SEEDS = [
  {
    key: 'loopback',
    fixture: true,
    url: `http://127.0.0.1:39999/atom-${stamp}.xml`,
    // ⚠ NOT one of the anchored title prefixes, deliberately. If the title
    // matched, the old rules would already take this row and the URL rule under
    // test would be proving nothing. "Analytics Gate Fixture" and "Health dead"
    // are the real titles this stands in for, and neither matches either.
    title: 'Widening Loopback Fixture',
  },
  {
    key: 'subreddit',
    fixture: true,
    url: `https://www.reddit.com/r/gate${stamp}w/top/.rss?t=day`,
    // The product writes `r/<sub>` as the placeholder title, so this is the real
    // shape. It matches no title rule either.
    title: `r/gate${stamp}w`,
  },
  {
    key: 'dot-test',
    fixture: true,
    // A RESERVED `.test` HOST. Measured 2026-09-16 against the main development
    // database (riverbed#155): 55 fixture feeds on six such hosts were reported
    // as kept on purpose. `dot.test` is `gate-dot.mjs`'s own shape, and this
    // title matches no anchored title rule, so the host rule is what has to
    // reach it.
    url: `https://dot.test/widening-${stamp}.xml`,
    title: 'Widening Dot Fixture',
  },
  {
    key: 'latest-host',
    fixture: false,
    // A REAL HOST CARRYING THE SAME FOUR LETTERS, which is what the leading dot
    // and the terminator in the rule exist for. An unanchored `.test` takes it.
    url: `https://latest.example.com/widening-${stamp}/feed.xml`,
    title: 'Widening Latest Control',
  },
  {
    key: 'gatekeeping',
    fixture: false,
    // A REAL SUBREDDIT, with a real audience, whose name begins with the same
    // four letters every fixture does. This is the row the `\d` in the rule
    // exists for, and deleting it would take a user's subscription.
    url: 'https://www.reddit.com/r/gatekeeping/top/.rss?t=day',
    title: 'r/gatekeeping',
  },
  {
    key: 'real',
    fixture: false,
    url: `https://example.com/widening-${stamp}/feed.xml`,
    title: 'Widening Real Control',
  },
]

/**
 * The six items. Four hang off a REAL feed and are the point of the item rule:
 * their parent survives, so the parent link can never reach them and the
 * orphaned-items sweep cannot either.
 */
const itemSeeds = (feedIds) => [
  {
    key: 'fixture-url-under-real-feed',
    fixture: true,
    matchesOwnUrl: true,
    feed: feedIds.real,
    // THE MEASURED CASE. 37 of the 47 leaked items were at `example.invalid`,
    // already matching a fixture pattern by their own URL, and survived because
    // their feed was never selected.
    url: `https://example.invalid/widening-${stamp}/1`,
  },
  {
    key: 'dot-test-url-under-real-feed',
    fixture: true,
    matchesOwnUrl: true,
    feed: feedIds.real,
    // The `.test` half of the item rule. Its parent feed is real and survives,
    // so its own URL is the only route to it.
    url: `https://refread.test/widening-${stamp}/1`,
  },
  {
    key: 'latest-host-url-under-real-feed',
    fixture: false,
    matchesOwnUrl: false,
    feed: feedIds.real,
    // A REAL ARTICLE on a host ending `latest.example.com`.
    url: `https://latest.example.com/widening-${stamp}/an-article`,
  },
  {
    key: 'real-url-with-marker-under-real-feed',
    fixture: false,
    matchesOwnUrl: false,
    feed: feedIds.real,
    // A REAL ARTICLE quoting a loopback address in its slug. An unanchored rule
    // takes it.
    url: `https://example.com/blog/127.0.0.1-is-not-your-friend-${stamp}`,
  },
  {
    key: 'real-url-under-real-subreddit',
    fixture: false,
    matchesOwnUrl: false,
    feed: feedIds.gatekeeping,
    url: `https://www.reddit.com/r/gatekeeping/comments/${stamp}/slug/`,
  },
  {
    key: 'plain-url-under-fixture-feed',
    fixture: true,
    // Its own URL matches nothing, so the ITEM rule must NOT claim it. It is
    // deleted anyway, through its parent, which is the route that already worked
    // and is this change's regression guard.
    matchesOwnUrl: false,
    feed: feedIds.loopback,
    url: `https://example.com/widening-${stamp}/carried-by-parent`,
  },
]

const purge = () =>
  spawnSync('node', ['scripts/purge-gate-residue.mjs', '--apply'], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...childLane },
    encoding: 'utf8',
    timeout: 5 * 60 * 1000,
  })

/** How many of `urls` still have a row in `coll`. */
const surviving = async (coll, urls) =>
  urls.length ? await db.collection(coll).countDocuments({ __gateMark: MARK, url: { $in: urls } }) : 0

try {
  await clear()

  // THE SEEDS ARE HELD TO THE PREDICATE FIRST. A seed whose URL stopped having
  // the shape this gate claims would otherwise make every assertion below pass
  // for the wrong reason: a fixture that is not a fixture is "correctly kept",
  // and a real row that became fixture-shaped is "correctly deleted".
  for (const seed of FEED_SEEDS) {
    assert(
      isFixtureFeed({ url: seed.url, canonicalUrl: seed.url, title: seed.title }) === seed.fixture,
      `seed ${seed.key}: the predicate agrees it is ${seed.fixture ? 'a fixture' : 'real'} (${seed.url})`,
    )
  }

  const feedIds = {}
  for (const seed of FEED_SEEDS) {
    const { insertedId } = await db.collection(FEEDS).insertOne({
      __gateMark: MARK,
      url: seed.url,
      canonicalUrl: seed.url,
      title: seed.title,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    feedIds[seed.key] = insertedId
  }

  const ITEM_SEEDS = itemSeeds(feedIds)
  for (const seed of ITEM_SEEDS) {
    assert(
      isFixtureItem({ url: seed.url }) === seed.matchesOwnUrl,
      `seed ${seed.key}: the item predicate ${seed.matchesOwnUrl ? 'claims' : 'does not claim'} its own URL (${seed.url})`,
    )
    await db.collection(ITEMS).insertOne({
      __gateMark: MARK,
      feed: seed.feed,
      // Unique per seed, because `items` carries a compound unique index on
      // `{ feed, guidHash }` and two rows on one feed would collide.
      guidHash: `${MARK}-${seed.key}`,
      guid: `${MARK}-${seed.key}`,
      url: seed.url,
      title: 'Widening Probe',
      createdAt: new Date(),
      updatedAt: new Date(),
    })
  }

  const doomedFeeds = FEED_SEEDS.filter((s) => s.fixture).map((s) => s.url)
  const keptFeeds = FEED_SEEDS.filter((s) => !s.fixture).map((s) => s.url)
  const doomedItems = ITEM_SEEDS.filter((s) => s.fixture).map((s) => s.url)
  const keptItems = ITEM_SEEDS.filter((s) => !s.fixture).map((s) => s.url)

  // THE BEFORE. Asserted rather than assumed: a seed that silently failed to
  // insert would otherwise read as a row the purge deleted.
  const before = {
    doomedFeeds: await surviving(FEEDS, doomedFeeds),
    keptFeeds: await surviving(FEEDS, keptFeeds),
    doomedItems: await surviving(ITEMS, doomedItems),
    keptItems: await surviving(ITEMS, keptItems),
  }
  assert(before.doomedFeeds === doomedFeeds.length, `before: ${doomedFeeds.length} fixture feeds seeded`)
  assert(before.keptFeeds === keptFeeds.length, `before: ${keptFeeds.length} real feeds seeded`)
  assert(before.doomedItems === doomedItems.length, `before: ${doomedItems.length} fixture items seeded`)
  assert(before.keptItems === keptItems.length, `before: ${keptItems.length} real items seeded`)

  const run = purge()
  assert(run.status === 0, `the purge ran (exit ${run.status})`)
  if (run.status !== 0) console.error(run.stderr || run.stdout)

  const after = {
    doomedFeeds: await surviving(FEEDS, doomedFeeds),
    keptFeeds: await surviving(FEEDS, keptFeeds),
    doomedItems: await surviving(ITEMS, doomedItems),
    keptItems: await surviving(ITEMS, keptItems),
  }

  // THE VERDICT, on the counts and not on the exit code.
  assert(after.doomedFeeds === 0, `after: every fixture feed is gone (${before.doomedFeeds} -> ${after.doomedFeeds})`)
  assert(after.doomedItems === 0, `after: every fixture item is gone (${before.doomedItems} -> ${after.doomedItems})`)
  assert(
    after.keptFeeds === before.keptFeeds,
    `after: every real feed survives (${before.keptFeeds} -> ${after.keptFeeds})`,
  )
  assert(
    after.keptItems === before.keptItems,
    `after: every real item survives (${before.keptItems} -> ${after.keptItems})`,
  )

  // AND ROW BY ROW, because four counts that happen to add up hide which one
  // moved. This is what names the rule that failed.
  for (const seed of FEED_SEEDS) {
    const alive = (await surviving(FEEDS, [seed.url])) === 1
    assert(alive === !seed.fixture, `feed ${seed.key}: ${seed.fixture ? 'deleted' : 'kept'}`)
  }
  for (const seed of ITEM_SEEDS) {
    const alive = (await surviving(ITEMS, [seed.url])) === 1
    assert(alive === !seed.fixture, `item ${seed.key}: ${seed.fixture ? 'deleted' : 'kept'}`)
  }
} finally {
  await clear()
  await client.close()
}

console.log(failures ? `\n${failures} failure(s)` : '\nall assertions passed')
process.exit(failures ? 1 : 0)
