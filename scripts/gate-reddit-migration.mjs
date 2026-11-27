// Phase 2 Step 7 gate: the subreddit canonicalization migration (AC 13).
//
// A LOCAL gate, never CI. It needs the real unique indexes on the `feeds`
// collection, because "does this rewrite collide" is precisely a question about
// `canonicalUrl`'s uniqueness, and a mocked collection cannot answer it. CI runs
// the fast checks only (PIPELINE.md: CI is a commit stage, not a test runner).
//
// Run:  docker compose -f docker-compose.dev.yml up -d
//       node scripts/gate-reddit-migration.mjs
//
// Seeds its own feeds into the real database, runs the real migration script as
// a child process, reads back from Mongo directly, then removes every doc it
// created. It never touches a doc it did not create.
import { execFileSync } from 'node:child_process'
import { MongoClient } from 'mongodb'
import { mongoUrl } from './lib/lane.mjs'
import { runFromRepoRoot } from './lib/repo-root.mjs'

// Run in THIS checkout, whatever directory the caller is standing in. Must come
// before any relative path or spawned child. See lib/repo-root.mjs.
runFromRepoRoot()

const MONGO = mongoUrl()
const TARGET = 'https://www.reddit.com/r/gatesub/top/.rss?t=day'

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()
const feeds = db.collection('feeds')

// Every seeded doc carries this marker, so cleanup can never reach a real feed.
const MARK = `gate-reddit-migration-${Date.now()}`

const seed = async (docs) => {
  const withMark = docs.map((d) => ({
    consecutiveFailures: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...d,
    title: MARK,
  }))
  const r = await feeds.insertMany(withMark)
  return Object.values(r.insertedIds)
}

const clear = async () => {
  await feeds.deleteMany({ title: MARK })
}

// The commit switch is an ENV VAR because `pnpm payload run <script> --commit`
// does not forward the flag: `process.argv` never sees it. This gate caught that
// on 2026-08-06, when every case-1 assertion failed against a script that had
// silently taken the dry-run path while reporting success.
const runMigration = (commit) => {
  const out = execFileSync('pnpm', ['payload', 'run', 'scripts/migrate-reddit-canonical.ts'], {
    encoding: 'utf8',
    env: { ...process.env, MONGODB_URL: MONGO, MIGRATE_COMMIT: commit ? '1' : '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  // Anti-vacuity on the switch itself. A commit run that reports DRY RUN means
  // the switch stopped being wired up, and every "nothing was modified"
  // assertion below would pass for the wrong reason.
  if (commit && /DRY RUN/.test(out)) {
    failures += 1
    console.error('FAIL: commit run took the dry-run path — the commit switch is not wired up')
  }
  return out
}

const read = async (id) => feeds.findOne({ _id: id })

try {
  // Case 1 — a lone non-canonical subreddit doc is rewritten in place.
  await clear()
  {
    const [id] = await seed([
      {
        url: 'https://www.reddit.com/r/gatesub/new/.rss',
        canonicalUrl: 'https://www.reddit.com/r/gatesub/new/.rss',
        consecutiveFailures: 11,
        rateLimitedAt: new Date('2026-08-01T00:00:00.000Z'),
        etag: 'W/"stale"',
        lastModified: 'Mon, 01 Aug 2026 00:00:00 GMT',
      },
    ])
    const before = Date.now()
    runMigration(true)
    const doc = await read(id)

    // BOTH fields. Rewriting only canonicalUrl leaves the poller fetching the
    // old endpoint forever, and every canonicalization assertion still passes.
    assert(doc.url === TARGET, `case 1: url rewritten (${doc.url})`)
    assert(doc.canonicalUrl === TARGET, `case 1: canonicalUrl rewritten (${doc.canonicalUrl})`)
    assert(doc.consecutiveFailures === 0, `case 1: counter zeroed (${doc.consecutiveFailures})`)
    assert(doc.rateLimitedAt === null, `case 1: rateLimitedAt cleared (${doc.rateLimitedAt})`)
    // Both validators, or a stale one returns a spurious 304 against the NEW
    // resource and the feed stays empty for a day per cycle.
    assert(doc.etag === null, `case 1: etag cleared (${doc.etag})`)
    assert(doc.lastModified === null, `case 1: lastModified cleared (${doc.lastModified})`)
    assert(
      doc.nextDueAt && new Date(doc.nextDueAt).getTime() >= before - 60_000,
      `case 1: nextDueAt spread from now (${doc.nextDueAt})`,
    )
  }

  // Case 4 — a second run changes nothing further (idempotence).
  // Run here, on case 1's output, while it is still in the database.
  {
    const doc = await feeds.findOne({ title: MARK })
    const stampBefore = doc.nextDueAt
    runMigration(true)
    const after = await read(doc._id)
    assert(after.url === TARGET, 'case 4: second run leaves url canonical')
    assert(
      String(after.nextDueAt) === String(stampBefore),
      'case 4: second run does not re-stamp nextDueAt',
    )
  }

  // Case 2 — two non-canonical docs for one subreddit: neither modified.
  // Two docs mapping to a target NEITHER currently holds is a collision, not
  // two safe rewrites.
  await clear()
  {
    const ids = await seed([
      {
        url: 'https://www.reddit.com/r/gatesub/.rss',
        canonicalUrl: 'https://www.reddit.com/r/gatesub/.rss',
      },
      {
        url: 'https://www.reddit.com/r/gatesub/new/.rss',
        canonicalUrl: 'https://www.reddit.com/r/gatesub/new/.rss',
      },
    ])
    const out = runMigration(true)
    const a = await read(ids[0])
    const b = await read(ids[1])
    assert(a.url === 'https://www.reddit.com/r/gatesub/.rss', 'case 2: first doc untouched')
    assert(b.url === 'https://www.reddit.com/r/gatesub/new/.rss', 'case 2: second doc untouched')
    assert(/COLLISION/.test(out), 'case 2: collision reported')
    assert(out.includes(String(ids[0])) && out.includes(String(ids[1])), 'case 2: both ids named')
  }

  // Case 5 — an ALREADY-CANONICAL doc plus a non-canonical twin.
  // The already-canonical doc is outside the rewrite population, so detection
  // scoped to that population would miss it as a partner and the twin's rewrite
  // would violate the unique canonicalUrl index.
  await clear()
  {
    const ids = await seed([
      { url: TARGET, canonicalUrl: TARGET },
      {
        url: 'https://www.reddit.com/r/gatesub/.rss',
        canonicalUrl: 'https://www.reddit.com/r/gatesub/.rss',
      },
    ])
    const out = runMigration(true)
    const twin = await read(ids[1])
    assert(
      twin.url === 'https://www.reddit.com/r/gatesub/.rss',
      'case 5: twin of an already-canonical doc is NOT rewritten',
    )
    assert(/COLLISION/.test(out), 'case 5: collision reported')
  }

  // Case 3 — non-listing Reddit URLs are out of scope entirely.
  await clear()
  {
    const userFeed = 'https://www.reddit.com/u/someone/.rss'
    const comments = 'https://www.reddit.com/r/gatesub/comments/abc123/slug/.rss'
    const ids = await seed([
      { url: userFeed, canonicalUrl: userFeed },
      { url: comments, canonicalUrl: comments },
    ])
    const out = runMigration(true)
    const a = await read(ids[0])
    const b = await read(ids[1])
    assert(a.url === userFeed, 'case 3: /u/ feed untouched')
    assert(b.url === comments, 'case 3: comment feed untouched')
    assert(!out.includes(userFeed), 'case 3: /u/ feed absent from the report')
    assert(!out.includes(comments), 'case 3: comment feed absent from the report')
  }

  // Anti-vacuity: the dry run must write NOTHING. Without this, every assertion
  // above would also pass against a script that never wrote at all.
  await clear()
  {
    const src = 'https://www.reddit.com/r/gatesub/new/.rss'
    const [id] = await seed([{ url: src, canonicalUrl: src }])
    runMigration(false)
    const doc = await read(id)
    assert(doc.url === src, 'dry run: nothing written')
  }
} finally {
  await clear()
  await mongo.close()
}

console.log(failures === 0 ? '\nGATE PASSED' : `\nGATE FAILED (${failures})`)
process.exit(failures === 0 ? 0 : 1)
