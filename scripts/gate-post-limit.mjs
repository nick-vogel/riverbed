// Gate: the post-per-feed seed limit holds on EVERY path that can add a feed.
//
// Adding a feed used to ingest every entry its XML exposed. This proves the cap
// is applied on the single-URL path, the page-URL autodiscovery path, and each
// row of an OPML import, and that the choice survives the OPML background job.
//
// RVBD-37: this used to hit two live publisher feeds (Ars Technica, Daring
// Fireball) over the real network and assert exact item counts against them.
// Publishers decide how many items their feeds carry, so those counts drift —
// two assertions ("omitting postLimit falls back to the default of 25" and
// "postLimit 10000 is clamped to the default, not honoured") were failing for
// exactly that reason while the product was correct. It now serves two local
// fixture feeds instead, using the loopback pattern from gate-kick-quiet.mjs: a
// plain `http.createServer` on 127.0.0.1, closed in a `finally` so a thrown
// assertion still tears it down. Two things still make the assertions honest
// rather than vacuous:
//
//   1. Feeds are SHARED and deduped by canonicalUrl, and only a NEW feed doc
//      seeds. Re-adding an already-present feed reuses it and ingests nothing,
//      so every case here purges the feed doc and its items first. Without that
//      purge this gate would assert against a previous run's leftovers and pass
//      no matter what the code did.
//   2. A cap can only be observed when the feed actually carries more entries
//      than the cap. The fixtures below are sized deliberately (see
//      FIXTURE_ITEM_COUNT) so that guarantee holds by construction instead of
//      by hoping a publisher's live feed stays large — which removes the need
//      for the old liveEntryCount()/skip machinery entirely: a skip was only
//      ever a workaround for a live feed being too small, and a local fixture
//      of a known, fixed size can never be too small.
//
// ⚠ REQUIRES `ALLOW_LOOPBACK_FETCH=1` ON THE DEV SERVER (like gate-kick-quiet
// and gate-refresh). Without it the fixture fetch is rejected as an SSRF target
// and every add fails with "forbidden target: 127.0.0.1".
import { createServer } from 'node:http'

import { MongoClient, ObjectId } from 'mongodb'
import { addFeedAndWait, headerCall } from './lib/feed-add.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const BASE = (await requireLane({ server: true })).base
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

// --- fixture feed server -----------------------------------------------------
//
// Two feeds, comfortably larger than the default cap of 25 so the fixtures can
// prove all three thresholds this gate cares about: a cap of 10, the default of
// 25, and that 10000 clamps down to 25 rather than being honoured. 40 items
// gives each of those a clear margin (30 items of headroom over the default,
// not a boundary value), and each item gets a distinct `<updated>` date so the
// seed floor's ranking logic is exercised on real ordering rather than tied
// timestamps.
const FIXTURE_PORT = 39291
const FIXTURE_ITEM_COUNT = 40

const fixtureAtom = (feedId, title, count) => `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>${title}</title>
  <link href="http://example.invalid/${feedId}/"/>
  <id>urn:riverbed:${feedId}</id>
  <updated>2026-07-24T00:00:00.000Z</updated>${Array.from(
    { length: count },
    (_, i) => `
  <entry>
    <id>urn:riverbed:${feedId}:${i}</id>
    <title>${title} fixture ${i}</title>
    <link href="http://example.invalid/${feedId}/${i}"/>
    <updated>${new Date(Date.UTC(2026, 0, 1 + i)).toISOString()}</updated>
    <summary>fixture ${i}</summary>
  </entry>`,
  ).join('')}
</feed>`

const ARS_PATH = '/fixtures/large-a.xml'
const DF_PATH = '/fixtures/large-b.xml'

const fixture = createServer((req, res) => {
  const path = (req.url || '').split('?')[0]
  if (path === ARS_PATH) {
    res.writeHead(200, { 'Content-Type': 'application/atom+xml; charset=utf-8' })
    res.end(fixtureAtom('gate-post-limit-a', 'Post Limit Fixture A', FIXTURE_ITEM_COUNT))
    return
  }
  if (path === DF_PATH) {
    res.writeHead(200, { 'Content-Type': 'application/atom+xml; charset=utf-8' })
    res.end(fixtureAtom('gate-post-limit-b', 'Post Limit Fixture B', FIXTURE_ITEM_COUNT))
    return
  }
  res.writeHead(404)
  res.end()
})
try {
  await new Promise((resolve, reject) => {
    fixture.once('error', reject)
    fixture.listen(FIXTURE_PORT, '127.0.0.1', resolve)
  })
} catch (err) {
  console.error(`gate-post-limit: could not bind 127.0.0.1:${FIXTURE_PORT} (${err.code || err.message})`)
  process.exit(1)
}
const ARS = `http://127.0.0.1:${FIXTURE_PORT}${ARS_PATH}`
const DF = `http://127.0.0.1:${FIXTURE_PORT}${DF_PATH}`

const api = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json = null
  try {
    json = await res.json()
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json }
}

// An add can fail for a reason that has nothing to do with the cap: the app
// fetches the publisher live, and this gate hits the same host three times in
// about ten seconds. A transient failure there was reported as a hard FAIL and
// made "gate-post-limit green" non-reproducible (one spurious failure in two
// runs). Retry once, then let the caller's assertion speak.
//
// ⚠ THIS WAITS FOR THE BACKGROUND JOB, and every assertion in this file depends
// on that. The seeding IS the thing under test here, and seeding now happens
// inside the `addFeed` job rather than inside the request, so `itemsForFeed(...)`
// called straight after a bare enqueue counts whatever the job has managed to
// insert so far — usually zero. A cap assertion against a partially-seeded feed
// is not a weaker test, it is a different and meaningless one.
//
// `ok` from the helper means the `feed-adds` doc reached `done`, so the retry
// below still triggers on exactly what it used to: an add that did not work.
const addFeedWithRetry = async (token, body) => {
  const call = headerCall(BASE, { Authorization: `JWT ${token}` })
  let res = await addFeedAndWait(call, body.url, { postLimit: body.postLimit })
  if (!res.ok) {
    await new Promise((r) => setTimeout(r, 3000))
    res = await addFeedAndWait(call, body.url, { postLimit: body.postLimit })
  }
  return res
}

const appPost = async (path, token, body) => {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `JWT ${token}` },
    body: JSON.stringify(body),
  })
  let json = null
  try {
    json = await res.json()
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json }
}

// Like appPost but never throws, for the pairing probe that runs before the
// server is known to be the right one.
const appPostSafe = async (path, token, body) => {
  try {
    return await appPost(path, token, body)
  } catch {
    return null
  }
}

const adminLogin = async (creds) => (await api('POST', '/users/login', { body: creds })).json?.token ?? null
let adminToken = await adminLogin(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await adminLogin(ADMIN))
}
if (!adminToken) {
  console.error('gate-post-limit: cannot bootstrap admin')
  process.exit(1)
}

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()

// Everything from here on touches the fixture server and/or Mongo, so both are
// torn down in `finally` — including when an assertion helper's caller throws
// (a rejected fetch, a malformed response) rather than merely failing an
// `assert()`, which never throws by design.
try {
// THE PAIRING PROBE THAT USED TO LIVE HERE HAS MOVED, and this note is what is
// left of it. This is the only gate that does wholesale deleteMany on
// feeds/items/subscriptions, so it was the first place the incident was defended
// against: a bare run from a worktree on :3001 wiped that lane's fixtures and left
// a stray subscription in the neighbouring project's database, because BASE_URL
// and MONGODB_URL defaulted independently and nothing checked that they agreed.
//
// The probe it grew — write an empty OPML through the server, read the resulting
// document back out of the Mongo connection — is now `lib/lane.mjs`, and the
// `requireLane({ server: true })` at the top of this file runs it before anything
// below executes. Keeping a second copy here would mean two probes that can
// disagree, and one of this feature's premises is that two sources of truth about
// one lane is the defect, not the defence.

// Remove the shared feed doc and its items so the next add is a genuine first
// add that actually seeds.
const purgeFeed = async (matcher) => {
  const feeds = await db.collection('feeds').find({ $or: [{ url: matcher }, { canonicalUrl: matcher }] }).toArray()
  for (const f of feeds) {
    await db.collection('items').deleteMany({ feed: f._id })
    await db.collection('subscriptions').deleteMany({ feed: f._id })
    await db.collection('feeds').deleteOne({ _id: f._id })
  }
  return feeds.length
}

const itemsForFeed = async (matcher) => {
  const feeds = await db.collection('feeds').find({ $or: [{ url: matcher }, { canonicalUrl: matcher }] }).toArray()
  let n = 0
  for (const f of feeds) n += await db.collection('items').countDocuments({ feed: f._id })
  return n
}

// --- single-URL path --------------------------------------------------------
console.log(`(fixture A serves ${FIXTURE_ITEM_COUNT} entries)`)

await purgeFeed(/large-a/)
{
  const added = await addFeedWithRetry(adminToken, { url: ARS, postLimit: 10 })
  assert(added.ok, `single-URL add succeeds (${added.status}${added.error ? `: ${added.error}` : ''})`)
  const n = await itemsForFeed(/large-a/)
  assert(n === 10, `single-URL add with postLimit 10 seeds exactly 10 of ${FIXTURE_ITEM_COUNT} entries (got ${n})`)
}

// --- the cap SURVIVES a poll, and applies to an already-known feed ----------
// Two failures the item-count assertions above cannot see, because both happen
// after the add returns:
//
//   1. The poll loop re-inserts every entry the publisher still exposes, so a
//      capped seed refills from their backlog on the next non-304 fetch.
//   2. A feed already in the shared collection is never re-seeded, so the
//      chosen limit had no effect at all for it.
//
// Both are about what the READER shows, not what was ingested, so these assert
// through /app-reader/unread rather than counting rows.
const readerSummary = async (token, query = '') => {
  const res = await fetch(`${BASE}/app-reader/unread${query}`, { headers: { Authorization: `JWT ${token}` } })
  return res.json().catch(() => ({}))
}

const findFeed = (json, matcher) =>
  (json.folders ?? [])
    .flatMap((f) => f.feeds ?? [])
    .find((f) => matcher.test(f.feedUrl || '') || matcher.test(f.feedTitle || ''))

const feedUnreadCount = async (token, matcher) => {
  const feed = findFeed(await readerSummary(token), matcher)
  return feed ? feed.unreadCount : null
}

// The COUNT and the LIST are two different queries: the sidebar badge comes from
// per-feed `payload.count`, the river's articles from a single scoped find. Only
// the list goes through `feedScopeWithFloors`, so asserting the badge alone
// leaves the article list free to show the publisher's whole backlog under a
// badge reading 10. Every floor case checks both.
const feedListedItems = async (token, matcher) => {
  const feed = findFeed(await readerSummary(token), matcher)
  if (!feed) return null
  const scoped = await readerSummary(token, `?feed=${encodeURIComponent(feed.feedId)}`)
  return Array.isArray(scoped.items) ? scoped.items.length : null
}

// Make the next fetch a real 200 rather than a 304. `addFeedForUser` stores the
// etag/lastModified it just saw, so an immediate refresh is conditional and
// re-ingests nothing — which would make the poll assertion below vacuous.
const forceFullRefetch = async (matcher) => {
  await db
    .collection('feeds')
    .updateMany({ canonicalUrl: matcher }, { $unset: { etag: '', lastModified: '' }, $set: { nextDueAt: new Date(0) } })
  await db.collection('manualRefreshLimits').deleteMany({})
}

{
  await purgeFeed(/large-a/)
  await addFeedWithRetry(adminToken, { url: ARS, postLimit: 10 })
  const beforePoll = await feedUnreadCount(adminToken, /large-a/)
  assert(beforePoll === 10, `reader shows 10 immediately after a capped add (got ${beforePoll})`)

  // Force the exact refill the poll loop performs.
  const feedDoc = await db.collection('feeds').findOne({ canonicalUrl: /large-a/ })
  await forceFullRefetch(/large-a/)
  await fetch(`${BASE}/app-feeds/${feedDoc._id}/refresh`, {
    method: 'POST',
    headers: { Authorization: `JWT ${adminToken}` },
  })
  await new Promise((r) => setTimeout(r, 2500))
  const ingested = await itemsForFeed(/large-a/)
  const afterPoll = await feedUnreadCount(adminToken, /large-a/)
  assert(
    ingested > 10,
    `precondition: the refresh really did re-ingest the fixture's backlog, so the next assertion is not vacuous (${ingested} rows)`,
  )
  assert(afterPoll === 10, `a later poll does NOT resurface declined history (badge still shows 10, got ${afterPoll})`)
  const listedAfterPoll = await feedListedItems(adminToken, /large-a/)
  assert(
    listedAfterPoll === 10,
    `the ARTICLE LIST is floored too, not just the badge (listed ${listedAfterPoll} of ${ingested} rows)`,
  )

  // Mark all read must act on what the user was SHOWN. Marking the floored-out
  // backlog would report "10 marked" from the client's floored count while
  // stamping every row read, flooding Recently Read with articles the user
  // declined and never saw.
  const markRes = await fetch(`${BASE}/app-items/mark-all`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `JWT ${adminToken}` },
    body: JSON.stringify({ feed: findFeed(await readerSummary(adminToken), /large-a/)?.feedId }),
  })
  const marked = await markRes.json().catch(() => ({}))
  assert(
    (marked.markedIds?.length ?? -1) === 10,
    `mark-all marks only the items above the floor, not the whole backlog (marked ${marked.markedIds?.length} of ${ingested} rows)`,
  )
  // Undo it, or every assertion after this one measures a fully-read feed.
  await fetch(`${BASE}/app-items/mark-all`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `JWT ${adminToken}` },
    body: JSON.stringify({ action: 'undo', itemIds: marked.markedIds ?? [] }),
  })
  const restored = await feedUnreadCount(adminToken, /large-a/)
  assert(restored === 10, `precondition: the mark-all undo restored the feed for the cases below (got ${restored})`)

  // Re-subscribing to a feed that ALREADY exists: nothing is seeded, so the
  // limit can only come from the subscriber's own floor.
  await db.collection('subscriptions').deleteMany({ feed: feedDoc._id })
  const readd = await addFeedWithRetry(adminToken, { url: ARS, postLimit: 10 })
  assert(readd.ok, `re-subscribing to an existing feed succeeds (${readd.status}${readd.error ? `: ${readd.error}` : ''})`)
  const reusedRows = await itemsForFeed(/large-a/)
  const reusedVisible = await feedUnreadCount(adminToken, /large-a/)
  assert(
    reusedRows > 10,
    `precondition: the existing feed still holds more than the limit, so the next assertion is not vacuous (${reusedRows} rows)`,
  )
  assert(reusedVisible === 10, `an already-known feed still honours the chosen limit (got ${reusedVisible} of ${reusedRows})`)

  // An UNDATED item on a floored feed must remain visible. A Mongo range
  // comparison matches neither null nor a missing field, so a bare
  // `publishedAt >= floor` hides every undated item — 94 of them in the real
  // corpus, and an RSS feed is free to omit a date entirely. They are excluded
  // from the floor's ranking precisely because they cannot be ordered, so
  // hiding them is the opposite of what the floor is for.
  const beforeUndated = await feedUnreadCount(adminToken, /large-a/)
  await db.collection('items').insertOne({
    feed: feedDoc._id,
    guidHash: `gate-post-limit-undated-${Date.now()}`,
    title: 'Undated fixture item',
    url: 'https://gate-post-limit.invalid/undated',
    extractionStatus: 'none',
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  const afterUndated = await feedUnreadCount(adminToken, /large-a/)
  assert(
    afterUndated === beforeUndated + 1,
    `an item with no publishedAt is not hidden by the floor (${beforeUndated} -> ${afterUndated})`,
  )
}

// --- default when the caller names no limit ---------------------------------
console.log(`(fixture B serves ${FIXTURE_ITEM_COUNT} entries)`)

await purgeFeed(/large-b/)
{
  const added = await addFeedWithRetry(adminToken, { url: DF })
  assert(added.ok, `add with NO postLimit succeeds (${added.status}${added.error ? `: ${added.error}` : ''})`)
  const n = await itemsForFeed(/large-b/)
  assert(n === 25, `omitting postLimit falls back to the default of 25 (got ${n} of ${FIXTURE_ITEM_COUNT})`)
}

// --- a caller cannot ask for an unbounded seed ------------------------------
// Deliberately uses the LARGER feed. On a feed with fewer than 25 entries this
// assertion cannot fail: "clamped to 25" and "not clamped at all" both seed
// everything, so it would pass against a route that honoured 10000 verbatim.
// It needs a feed carrying more than the default to tell those apart, which is
// why FIXTURE_ITEM_COUNT (40) is deliberately larger than 25.
{
  await purgeFeed(/large-b/)
  const added = await addFeedWithRetry(adminToken, { url: DF, postLimit: 10000 })
  assert(added.ok, `add with an out-of-range postLimit still succeeds (${added.status}${added.error ? `: ${added.error}` : ''})`)
  const n = await itemsForFeed(/large-b/)
  assert(n === 25, `postLimit 10000 is clamped to the default, not honoured (got ${n} of ${FIXTURE_ITEM_COUNT})`)
}

// --- OPML path, including that the choice survives the background job -------
{
  await purgeFeed(/large-a/)
  const opml = `<?xml version="1.0"?><opml version="1.0"><head><title>gate</title></head><body><outline text="News"><outline type="rss" text="Ars" xmlUrl="${ARS}"/></outline></body></opml>`
  const started = await appPost('/app-feeds/import-opml', adminToken, { opml, postLimit: 10 })
  assert(started.json?.ok === true, `OPML import accepted (${started.status})`)
  const importId = started.json?.importId

  // The uploader's choice has to survive the request, because the import runs
  // as a background job that reads it back off the doc.
  const doc = await api('GET', `/opml-imports/${importId}`, { token: adminToken })
  assert(doc.json?.postLimit === 10, `the import doc stores the chosen postLimit (got ${doc.json?.postLimit})`)

  let done = false
  for (let i = 0; i < 60 && !done; i++) {
    const d = await api('GET', `/opml-imports/${importId}`, { token: adminToken })
    done = d.json?.status === 'done'
    if (!done) await new Promise((r) => setTimeout(r, 1000))
  }
  assert(done, 'OPML import job completed')
  const n = await itemsForFeed(/large-a/)
  assert(n === 10, `each OPML row honours the chosen postLimit of 10 (got ${n} of ${FIXTURE_ITEM_COUNT})`)
}
} finally {
  await mongo.close()
  await new Promise((r) => fixture.close(r))
}

if (failures > 0) {
  console.error(`gate-post-limit: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-post-limit: all assertions passed')
