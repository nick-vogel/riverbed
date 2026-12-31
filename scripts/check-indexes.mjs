// Phase 1 Step 2 gate (d): assert Mongo actually enforces the unique indexes
// the collections declare — `feeds.canonicalUrl` and `items` (feed, guidHash).
// Dev-push mode index behavior is an open question in docs/payload-v4-feedback.md;
// this script is the live test. Run with the dev server booted at least once
// against the target database.
import { MongoClient } from 'mongodb'
import { expiringCollections } from './lib/collection-taxonomy.mjs'
import { mongoUrl } from './lib/lane.mjs'

const url = mongoUrl()
const client = new MongoClient(url)

let failures = 0
const fail = (msg) => {
  failures += 1
  console.error(`FAIL: ${msg}`)
}
const ok = (msg) => console.log(`ok: ${msg}`)

const hasIndex = (indexes, keys, unique) =>
  indexes.some(
    (ix) =>
      JSON.stringify(ix.key) === JSON.stringify(keys) && Boolean(ix.unique) === Boolean(unique),
  )

const expectDuplicateRejected = async (coll, docA, docB, label) => {
  const marker = { __indexProbe: true }
  try {
    await coll.insertOne({ ...docA, ...marker })
    await coll.insertOne({ ...docB, ...marker })
    fail(`${label}: duplicate insert was ACCEPTED (index not enforced)`)
  } catch (err) {
    if (err?.code === 11000) ok(`${label}: duplicate insert rejected (E11000)`)
    else fail(`${label}: unexpected error ${err?.message}`)
  } finally {
    await coll.deleteMany(marker)
  }
}

try {
  await client.connect()
  const db = client.db()
  const present = new Set((await db.listCollections().toArray()).map((c) => c.name))

  const feedIndexes = await db.collection('feeds').indexes()
  if (hasIndex(feedIndexes, { canonicalUrl: 1 }, true)) ok('feeds.canonicalUrl unique index exists')
  else fail(`feeds.canonicalUrl unique index missing; have: ${JSON.stringify(feedIndexes.map((i) => i.key))}`)

  const itemIndexes = await db.collection('items').indexes()
  if (hasIndex(itemIndexes, { feed: 1, guidHash: 1 }, true)) ok('items (feed, guidHash) unique index exists')
  else fail(`items (feed, guidHash) unique index missing; have: ${JSON.stringify(itemIndexes.map((i) => i.key))}`)

  // The reader's read pattern, not a uniqueness constraint: a feed's items,
  // newest first. Checked here because the per-subscription history floor turns
  // the unread query into an OR of per-feed range clauses, which the
  // single-field `feed` and `publishedAt` indexes cannot serve together; without
  // this one a sorted find falls back to a blocking in-memory sort, hard-capped
  // at 32MB with allowDiskUse unset.
  //
  // This assertion also catches the thing that makes a declared index a lie: the
  // Payload schema is built once per process, so adding an index to the
  // collection config does NOT create it in a database whose server is already
  // running. It was declared and absent until a restart, with nothing to notice.
  if (hasIndex(itemIndexes, { feed: 1, publishedAt: 1 })) ok('items (feed, publishedAt) index exists')
  else fail(`items (feed, publishedAt) index missing; have: ${JSON.stringify(itemIndexes.map((i) => i.key))}`)

  // The new-items probe's index (spec AC 29): `feed IN (subscribed) AND
  // createdAt > cursor`, sorted `-createdAt`. `{feed, publishedAt}` serves the
  // history-floor clause and not this one, so this is a separate compound rather
  // than a reuse of it. Same restart caveat as above — declaring it in the
  // collection config does not create it in a database whose server is already
  // running, and the config looks correct the whole time it is absent.
  //
  // `scripts/gate-probe-index.mjs` is the other half: this asserts the index
  // EXISTS, that one asserts the probe's real query actually USES it. Neither
  // implies the other — an index Mongo declines to use is dead weight, and a
  // plan that would use it proves nothing while the index is missing.
  if (hasIndex(itemIndexes, { feed: 1, createdAt: 1 })) ok('items (feed, createdAt) probe index exists')
  else fail(`items (feed, createdAt) probe index missing; have: ${JSON.stringify(itemIndexes.map((i) => i.key))}`)

  // The single-field `feed` index must NOT exist: it is a prefix of both
  // compound indexes above, so it serves no query they cannot, while costing a
  // write on every polled item insert — the hottest write path in the app.
  //
  // Asserted rather than merely removed from the collection config, because
  // deleting `index: true` does NOT drop an index a database already has
  // (verified empirically 2026-07-27: removed it, restarted, `feed_1` still
  // present). Mongoose creates declared indexes and never drops removed ones
  // without an explicit `dropIndex`/`syncIndexes`. So the config change alone
  // delivers nothing on any existing database, production included, and
  // re-adding `index: true` later would otherwise sail through review.
  if (hasIndex(itemIndexes, { feed: 1 }))
    fail(
      'items single-field `feed` index is present and redundant (prefix of both {feed, guidHash} and ' +
        "{feed, publishedAt}). Drop it on this database with db.items.dropIndex('feed_1'), and make " +
        'sure the `feed` field in src/collections/Items.ts does not set index: true.',
    )
  else ok('items single-field `feed` index is absent (redundant prefix)')

  // `publishedAt` on its own STAYS: the All river sorts globally by date with no
  // feed constraint, a shape neither compound index can serve. Asserted so the
  // cleanup above is never over-applied to it.
  if (hasIndex(itemIndexes, { publishedAt: 1 })) ok('items publishedAt index exists')
  else fail(`items publishedAt index missing; have: ${JSON.stringify(itemIndexes.map((i) => i.key))}`)

  // The per-user read history, for the unread summary's exclusion list and for
  // Recently Read. Same restart caveat as the items indexes above.
  const itemStateIndexes = await db.collection('item-states').indexes()
  if (hasIndex(itemStateIndexes, { user: 1, readAt: 1, item: 1 })) ok('item-states (user, readAt, item) index exists')
  else fail(`item-states (user, readAt, item) index missing; have: ${JSON.stringify(itemStateIndexes.map((i) => i.key))}`)

  // The pending outbox: a user's un-acked saves, newest first.
  const saveIndexes = await db.collection('saves').indexes()
  if (hasIndex(saveIndexes, { user: 1, ackedAt: 1, createdAt: 1 })) ok('saves (user, ackedAt, createdAt) index exists')
  else fail(`saves (user, ackedAt, createdAt) index missing; have: ${JSON.stringify(saveIndexes.map((i) => i.key))}`)

  // --- the TTL indexes, one per collection classified `expires` --------------
  //
  // `lib/collection-taxonomy.mjs` gives every collection this application writes
  // exactly one reason for what happens to its rows, and `expires` is the reason
  // that makes a PROMISE: a TTL index removes them. This is where the promise is
  // kept, in the gate that already asserts every other index, rather than in a
  // new script and a new CI step.
  //
  // The list is read from the taxonomy, not typed here, so a collection
  // classified `expires` cannot be added without arriving in this loop. That is
  // the same relationship the two cleanup tools now have with it.
  //
  // ⚠ WHY AN ABSENT COLLECTION IS NOT A FAILURE HERE, when absence is an error
  // everywhere else in this repo. Every one of these is created LAZILY, by its
  // own module, on first use: `authOtpCounters` appears when somebody asks for an
  // OTP, `feedFetchClaims` when a poll runs. CI's Mongo is ephemeral and never
  // seeded, so a fresh database legitimately has none of them and demanding them
  // would put a permanently red check on every push.
  //
  // It is still not a skip of the RULE. The failure this guards against is a
  // module that keeps WRITING rows while its `createIndex` call is lost — and
  // that module leaves the collection behind it, so the collection exists without
  // its index and the assertion below fires. The only case that passes quietly is
  // a collection nothing has written to, which has no rows to expire.
  //
  // THE OTHER HALF IS STATIC AND DOES RUN IN CI. `lib/collection-taxonomy.test.mjs`
  // opens the module each `expires` entry names and asserts it really builds a TTL
  // index on that field, which needs no database and rides `pnpm test`. So a lost
  // `createIndex` fails in the commit stage, and this loop is what catches a
  // database where the call is present but the index is not — the case that
  // exists because these indexes are built once per process, lazily, and a
  // running server never re-checks them.
  for (const { name, expiryField, createdBy } of expiringCollections()) {
    if (!present.has(name)) {
      console.log(`ok: ${name} TTL index not asserted (collection absent; created lazily by ${createdBy})`)
      continue
    }
    const indexes = await db.collection(name).indexes()
    const ttl = indexes.find(
      (ix) => JSON.stringify(ix.key) === JSON.stringify({ [expiryField]: 1 }) && ix.expireAfterSeconds !== undefined,
    )
    if (ttl) ok(`${name}.${expiryField} TTL index exists (expireAfterSeconds: ${ttl.expireAfterSeconds})`)
    else {
      const rows = await db.collection(name).countDocuments()
      fail(
        `${name} is classified \`expires\` on \`${expiryField}\` in lib/collection-taxonomy.mjs, but has no TTL ` +
          `index on that field and holds ${rows} row(s). ${createdBy} is the module that should create it; ` +
          `have: ${JSON.stringify(indexes.map((i) => i.key))}`,
      )
    }
  }

  if (!present.has('rateLimit')) {
    console.log('ok: rateLimit.key unique index not asserted (collection absent; created lazily by src/lib/auth.ts)')
  } else {
    const rateLimitIndexes = await db.collection('rateLimit').indexes()
    if (hasIndex(rateLimitIndexes, { key: 1 }, true)) ok('rateLimit.key unique index exists')
    else fail(`rateLimit.key unique index missing; have: ${JSON.stringify(rateLimitIndexes.map((i) => i.key))}`)
  }

  const probeUrl = `https://index-probe.invalid/feed-${Date.now()}`
  await expectDuplicateRejected(
    db.collection('feeds'),
    { canonicalUrl: probeUrl, url: probeUrl },
    { canonicalUrl: probeUrl, url: probeUrl },
    'feeds duplicate canonicalUrl',
  )

  const { ObjectId } = await import('mongodb')
  const feedId = new ObjectId()
  await expectDuplicateRejected(
    db.collection('items'),
    { feed: feedId, guidHash: 'probe-hash' },
    { feed: feedId, guidHash: 'probe-hash' },
    'items duplicate (feed, guidHash)',
  )
} finally {
  await client.close()
}

if (failures > 0) {
  console.error(`check-indexes: ${failures} failure(s)`)
  process.exit(1)
}
console.log('check-indexes: all assertions passed')
