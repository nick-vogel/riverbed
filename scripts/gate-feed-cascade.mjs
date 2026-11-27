// Deleting a Feed cascades, and the dot it used to strand stays clearable.
//
// THE DEFECT THIS REPRODUCES. `Feeds` had no `beforeDelete` hook, so deleting a
// feed in the Payload admin left every subscription to it pointing at a document
// that no longer exists. The two surfaces that answer "is there anything new"
// then disagreed about what was in scope:
//
//   * `computeUnreadSummary` reads `sub.feed` only when it populates to an
//     OBJECT, so a dangling subscription is DROPPED — it contributes no feed to
//     the cursor's scope and no row to the sidebar.
//   * `probeNewItems` accepted a bare id as well as a populated object, so the
//     dangling feed STAYED in the probe's scope.
//
// Probe scope wider than cursor scope is the shape this project has already
// shipped and fixed twice, and it fails in the worse direction: the orphaned
// items sit above a cursor derived without them, every probe finds them, and no
// read can ever advance past them. The dot comes on and Refresh cannot clear it.
//
// WHY IT NEEDS A SECOND, LIVE FEED, which is the part that is easy to get wrong.
// With the deleted feed as the reader's ONLY subscription, `computeUnreadSummary`
// returns at its `feedIds.length === 0` guard and issues server-now as the cursor
// — which sits ahead of the orphaned items, so the dot never comes up and the
// defect is invisible. The hole only opens when a live feed remains to derive a
// real (and now too-old) cursor from. Every fixture in this repo before this one
// held a single feed per reader.
//
// A request/response gate, no browser: the disagreement is entirely server-side,
// between two endpoints, and `gate-dot` already covers what the reader renders
// from their answers. Runs in seconds.
import { MongoClient, ObjectId } from 'mongodb'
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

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

const app = async (path, token) => {
  const res = await fetch(`${BASE}${path}`, { headers: { ...(token ? { Authorization: `JWT ${token}` } : {}) } })
  let json = null
  try {
    json = await res.json()
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json }
}

const login = async (creds) => (await api('POST', '/users/login', { body: creds })).json?.token ?? null
const relId = (v) => (v && typeof v === 'object' ? String(v.id) : v == null ? '' : String(v))

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()
await db.collection('rateLimit').deleteMany({})
await db.collection('authOtpCounters').deleteMany({})

let adminToken = await login(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await login(ADMIN))
}
if (!adminToken) {
  console.error('gate-feed-cascade: cannot bootstrap admin')
  await mongo.close()
  process.exit(1)
}

const stamp = Date.now()
const READER = { email: `cascade-reader-${stamp}@riverbed.test`, password: 'cascade-reader-pw-1' }

// Declared before the handlers are armed, so `cleanup` closes over them while
// still being registered ahead of the first thing that can throw. `gate-probe`
// records the cost of the other ordering: a fixture created above the
// registration leaks with no cleanup path in this run OR any later one, since
// later runs use a new stamp.
let readerId = null
let liveFeedId = null
let doomedFeedId = null
let orphanFeedId = null
let cleanedUp = false

const cleanup = async () => {
  if (cleanedUp) return
  cleanedUp = true
  try {
    const feedOids = [liveFeedId, doomedFeedId, orphanFeedId].filter(Boolean).map((id) => new ObjectId(id))
    const readerOid = readerId ? new ObjectId(readerId) : null

    if (feedOids.length > 0) {
      const itemIds = await db.collection('items').distinct('_id', { feed: { $in: feedOids } })
      if (itemIds.length > 0) {
        await db.collection('item-states').deleteMany({ item: { $in: itemIds } })
        await db.collection('saves').deleteMany({ item: { $in: itemIds } })
      }
      await db.collection('items').deleteMany({ feed: { $in: feedOids } })
      await db.collection('subscriptions').deleteMany({ feed: { $in: feedOids } })
      await db.collection('feeds').deleteMany({ _id: { $in: feedOids } })
    }
    if (readerOid) {
      // Scoped to THIS run's reader. These are real per-user product rows, so an
      // unscoped wipe would delete another account's state as a side effect.
      await db.collection('item-states').deleteMany({ user: readerOid })
      await db.collection('saves').deleteMany({ user: readerOid })
      await db.collection('subscriptions').deleteMany({ user: readerOid })
      await db.collection('refresh-outcomes').deleteMany({ user: readerOid })
      await db.collection('users').deleteOne({ _id: readerOid })
    }
    // `matrix-admin` is deliberately never deleted: every gate bootstraps through
    // it, and removing it would leave them all unable to authenticate.
    const leftoverFeeds = feedOids.length > 0 ? await db.collection('feeds').countDocuments({ _id: { $in: feedOids } }) : 0
    const leftoverItems = feedOids.length > 0 ? await db.collection('items').countDocuments({ feed: { $in: feedOids } }) : 0
    const leftoverSubs = feedOids.length > 0 ? await db.collection('subscriptions').countDocuments({ feed: { $in: feedOids } }) : 0
    const leftoverUsers = readerOid ? await db.collection('users').countDocuments({ _id: readerOid }) : 0
    // EVERY collection this run writes is counted, not just the obvious four.
    // Counting only feeds/items/subs/users left the deletes above them unverified,
    // so a broken user-scoped cleanup would leave rows behind while this printed
    // "fixtures are gone" — the same items-only blind spot `gate-dot`'s and
    // `gate-probe`'s cleanups each had to be widened out of. `refresh-outcomes` in
    // particular is written by this gate's own kick legs and carries a unique index
    // on `user`, so a leftover row would point at a user that no longer exists.
    //
    // `feedFetchClaims` is deliberately NOT counted: the control kick writes one,
    // it carries a 60s TTL, and its id is per-stamp so it can never collide with a
    // later run.
    const leftoverStates = readerOid ? await db.collection('item-states').countDocuments({ user: readerOid }) : 0
    const leftoverSaves = readerOid ? await db.collection('saves').countDocuments({ user: readerOid }) : 0
    const leftoverOutcomes = readerOid ? await db.collection('refresh-outcomes').countDocuments({ user: readerOid }) : 0
    const residue = leftoverFeeds + leftoverItems + leftoverSubs + leftoverUsers + leftoverStates + leftoverSaves + leftoverOutcomes
    assert(
      residue === 0,
      `cleanup: this run's fixtures are gone (${leftoverItems} items, ${leftoverFeeds} feeds, ${leftoverSubs} subs, ${leftoverUsers} users, ` +
        `${leftoverStates} item-states, ${leftoverSaves} saves, ${leftoverOutcomes} refresh-outcomes left behind)`,
    )
  } catch (e) {
    // COUNTS AS A FAILURE. The residue assertion is the last statement in the
    // `try`, so an earlier throw skips the only check that would have caught it —
    // and a swallowed error would print `0 failure(s)` and exit 0 with the whole
    // fixture still in the database.
    failures += 1
    console.error(`FAIL: cleanup threw, fixtures may remain for stamp ${stamp}: ${e.message}`)
  }
}

const bail = async (label, err) => {
  console.error(`\n${label}: ${err?.message ?? err}`)
  // `finally`, so a rejecting `mongo.close()` cannot leave this function's own
  // promise unhandled — that would re-enter through `unhandledRejection` with
  // `cleanedUp` already true, skip cleanup, and never reach the exit.
  try {
    await cleanup()
    await mongo.close()
  } finally {
    console.error(`\n${failures} failure(s) — aborted before the end`)
    process.exit(1)
  }
}
process.on('unhandledRejection', (e) => void bail('gate-feed-cascade aborted (unhandled rejection)', e))
process.on('uncaughtException', (e) => void bail('gate-feed-cascade aborted (uncaught exception)', e))

// Fixtures. ASSERT EVERY ONE — this repo has twice paid for a fixture failure
// wearing a product failure's clothes, and a silently-missing subscription here
// would make the central assertion pass for the wrong reason.
//
// The reader is deliberately NOT an admin. `canReadItem` short-circuits on
// `isAdminUser`, so an admin caller would prove nothing about what a real
// subscriber's query returns. It also does not rescue us: `access/subscribed.ts`
// maps `sub.feed` to a bare id exactly as the probe did, so a real reader's
// access clause STILL admits the orphaned items. Access control is not a second
// line of defence here, which is why the scope logic has to be right.
await api('POST', '/users', { token: adminToken, body: { ...READER, name: 'Cascade Reader' } })
const readerToken = await login(READER)
const readerMe = await api('GET', '/users/me', { token: readerToken })
readerId = readerMe.json?.user?.id ? String(readerMe.json.user.id) : null
assert(Boolean(readerToken) && Boolean(readerId), `fixture: a reader exists and is logged in (${readerId})`)
assert(readerMe.json?.user?.role !== 'admin', `fixture: that reader is NOT an admin (role ${readerMe.json?.user?.role})`)

const mkFeed = async (label) => {
  const url = `https://cascade.test/${stamp}-${label}.xml`
  const res = await api('POST', '/feeds', { token: adminToken, body: { title: `cascade-${label}-${stamp}`, url, canonicalUrl: url } })
  return res.json?.doc?.id ? String(res.json.doc.id) : null
}

liveFeedId = await mkFeed('live')
doomedFeedId = await mkFeed('doomed')
assert(Boolean(liveFeedId) && Boolean(doomedFeedId), `fixture: two feeds created (live ${liveFeedId}, doomed ${doomedFeedId})`)

const subscribe = async (feedId) => {
  const res = await api('POST', '/subscriptions', { token: adminToken, body: { user: readerId, feed: feedId } })
  return res.status < 400 && relId(res.json?.doc?.user) === String(readerId) && relId(res.json?.doc?.feed) === String(feedId)
}
// Ownership, not just the status code: pointing a subscription create at a user
// id that does not exist answers 201, so `status < 400` would say "created"
// about a subscription belonging to nobody.
assert(await subscribe(liveFeedId), 'fixture: the reader is subscribed to the LIVE feed')
assert(await subscribe(doomedFeedId), 'fixture: the reader is subscribed to the DOOMED feed')

const addItem = async (feedId, label) => {
  const res = await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: feedId,
      title: `cascade ${label}`,
      guidHash: `cascade-${stamp}-${label}`,
      url: `https://cascade.test/${stamp}/${label}`,
      publishedAt: new Date().toISOString(),
    },
  })
  return res.json?.doc?.id ? String(res.json.doc.id) : null
}

// ORDER IS LOAD-BEARING: the doomed feed's item must be the NEWEST arrival, so
// that dropping its feed from the summary's scope walks the cursor BACKWARDS to
// the live feed's older item. That backwards step is the whole defect.
const liveItemId = await addItem(liveFeedId, 'live-1')
await sleep(50)
const doomedItemId = await addItem(doomedFeedId, 'doomed-1')
assert(Boolean(liveItemId) && Boolean(doomedItemId), 'fixture: one item in each feed')

// Asserted rather than assumed. Two creates in the same millisecond would leave
// the cursor unmoved by the delete, and every assertion below would pass without
// the defect ever being reachable.
{
  const [live, doomed] = await Promise.all([
    db.collection('items').findOne({ _id: new ObjectId(liveItemId) }, { projection: { createdAt: 1 } }),
    db.collection('items').findOne({ _id: new ObjectId(doomedItemId) }, { projection: { createdAt: 1 } }),
  ])
  assert(
    doomed?.createdAt > live?.createdAt,
    `fixture: the DOOMED feed holds the newest arrival (${live?.createdAt?.toISOString?.()} < ${doomed?.createdAt?.toISOString?.()})`,
  )
}

// Read state and a save, both on the doomed feed's item, so the cascade has
// dependent rows to reach and the save has something to prove it SURVIVES.
const stateRes = await api('POST', '/item-states', {
  token: readerToken,
  body: { item: doomedItemId, readAt: new Date().toISOString() },
})
assert(stateRes.status < 400 && relId(stateRes.json?.doc?.item) === String(doomedItemId), `fixture: the reader has read state on the doomed item (status ${stateRes.status})`)

const SNAPSHOT = `# cascade-${stamp}\n\nThe rendered capture, which is what a save is worth once its item is gone.`
const saveRes = await api('POST', '/saves', {
  token: readerToken,
  body: { item: doomedItemId, why: 'Saved before the feed was deleted.', renderedMarkdown: SNAPSHOT },
})
const saveId = saveRes.json?.doc?.id ? String(saveRes.json.doc.id) : null
assert(Boolean(saveId), `fixture: the reader saved the doomed item (status ${saveRes.status})`)

// A live-feed item-state too, as the control that the cascade is SCOPED. Without
// it, a hook that deleted every item-state in the database would pass every
// assertion about the doomed rows disappearing.
const liveStateRes = await api('POST', '/item-states', {
  token: readerToken,
  body: { item: liveItemId, readAt: new Date().toISOString() },
})
assert(liveStateRes.status < 400, `fixture: the reader also has read state on the LIVE item (status ${liveStateRes.status})`)

if (!readerId || !liveFeedId || !doomedFeedId || !liveItemId || !doomedItemId) {
  console.error('gate-feed-cascade: fixtures failed, every assertion below would be meaningless')
  await cleanup()
  await mongo.close()
  process.exit(1)
}

const listRead = () => app('/app-reader/unread', readerToken)
const probe = (cursor) => app(`/app-reader/probe?cursor=${encodeURIComponent(cursor)}`, readerToken)

// Precondition: the reader is settled. A read has issued a cursor and the probe
// agrees there is nothing new. Without this, "the dot is up after the delete"
// would not distinguish the defect from a dot that was already up.
const settled = await listRead()
const cursorBefore = settled.json?.cursor
assert(
  typeof cursorBefore === 'string' && !Number.isNaN(Date.parse(cursorBefore)),
  `precondition: the read issues a parseable cursor (${cursorBefore})`,
)
assert((await probe(cursorBefore)).json?.hasNew === false, 'precondition: the probe is settled before the feed is deleted')

// The delete, through the admin API — the ONLY path that reaches it. No src/
// route deletes a feed, which is why this hole survived every gate: it is
// reachable only from the Payload admin UI.
const deleted = await api('DELETE', `/feeds/${doomedFeedId}`, { token: adminToken })
assert(deleted.status < 400, `the doomed feed is deleted through the admin API (status ${deleted.status})`)
assert(
  (await db.collection('feeds').countDocuments({ _id: new ObjectId(doomedFeedId) })) === 0,
  'the feed document is really gone from the database',
)

// AC — the cascade. Nothing is left pointing at a feed that no longer exists.
{
  const subs = await db.collection('subscriptions').countDocuments({ feed: new ObjectId(doomedFeedId) })
  assert(subs === 0, `cascade: no subscription survives the feed it pointed at (${subs} left)`)

  const items = await db.collection('items').countDocuments({ feed: new ObjectId(doomedFeedId) })
  assert(items === 0, `cascade: no item survives the feed it belonged to (${items} left)`)

  const states = await db.collection('item-states').countDocuments({ item: new ObjectId(doomedItemId) })
  assert(states === 0, `cascade: no item-state survives the item it pointed at (${states} left)`)
}

// The cascade is SCOPED to the feed being deleted. Every assertion above is
// equally satisfied by a hook that empties the collections outright.
{
  const liveSubs = await db.collection('subscriptions').countDocuments({ feed: new ObjectId(liveFeedId) })
  const liveItems = await db.collection('items').countDocuments({ feed: new ObjectId(liveFeedId) })
  const liveStates = await db.collection('item-states').countDocuments({ item: new ObjectId(liveItemId) })
  assert(liveSubs === 1, `scope control: the LIVE feed's subscription is untouched (${liveSubs}, expected 1)`)
  assert(liveItems === 1, `scope control: the LIVE feed's item is untouched (${liveItems}, expected 1)`)
  assert(liveStates === 1, `scope control: the LIVE item's read state is untouched (${liveStates}, expected 1)`)
}

// SAVES ARE DELIBERATELY NOT CASCADED, and this pins that decision rather than
// leaving it to the hook's comment. `Saves` is the product's reason to exist and
// its own header records "saves survive unsubscribing from the feed they came
// from (no cascade)"; `GET /app-outbox` already serves the stored snapshot when
// an item cannot be loaded, calling out `items.delete is isAdmin` as the reason.
// Deleting a feed must not be the one path that destroys a capture.
{
  const save = await db.collection('saves').findOne({ _id: new ObjectId(saveId) })
  assert(Boolean(save), 'the save SURVIVES the deletion of the feed its item came from')
  assert(save?.renderedMarkdown === SNAPSHOT, 'and it keeps its rendered snapshot, which is what the outbox falls back to')
}

// THE ASSERTION THIS GATE EXISTS FOR: the dot stays clearable.
//
// Under the defect the cursor walks backwards here (the doomed feed leaves the
// summary's scope, taking the newest arrival with it) while the probe keeps
// asking about the orphaned item, so `hasNew` is true and NO number of reads
// moves it. Three rounds, because one true could be a transient — the defect's
// signature is that it never clears.
{
  const answers = []
  for (let i = 0; i < 3; i += 1) {
    const read = await listRead()
    const cursor = read.json?.cursor
    if (typeof cursor !== 'string') {
      answers.push('no-cursor')
      continue
    }
    answers.push((await probe(cursor)).json?.hasNew)
  }
  assert(
    answers.every((a) => a === false),
    `a deleted feed leaves no dot that Refresh cannot clear (three read+probe rounds answered ${JSON.stringify(answers)})`,
  )
}

// The reader's list still works at all, and shows exactly the live feed. A hook
// that broke the read would satisfy "no dot" by returning nothing.
{
  const after = await listRead()
  const feedIds = (after.json?.folders ?? []).flatMap((f) => (f.feeds ?? []).map((x) => x.feedId))
  assert(
    feedIds.length === 1 && feedIds[0] === String(liveFeedId),
    `the sidebar holds exactly the surviving feed after the delete (${JSON.stringify(feedIds)})`,
  )
}

// POSITIVE CONTROL. Without it every assertion above passes against a probe that
// is simply broken and answers false to everything.
{
  const settledAgain = await listRead()
  const cursorNow = settledAgain.json?.cursor
  assert(typeof cursorNow === 'string', `positive control: a settled cursor to ask against (${cursorNow})`)
  assert(Boolean(await addItem(liveFeedId, 'live-2')), 'positive control: a new arrival in the surviving feed')
  assert(
    (await probe(cursorNow)).json?.hasNew === true,
    'positive control: an arrival in the SURVIVING feed still raises the dot, so the probe is alive',
  )
  // And that one clears, which is the property the orphan destroyed.
  const cleared = await listRead()
  assert((await probe(cleared.json?.cursor)).json?.hasNew === false, 'positive control: and a read clears it')
}

// THE ROWS THE CASCADE CANNOT REACH, and the reason the probe was changed too.
//
// A `beforeDelete` hook only binds deletes that happen from now on. Riverbed has
// been live since v1.5.0, so any feed deleted in the admin before this hook
// existed has ALREADY left a dangling subscription in the production database,
// and nothing will ever go back and cascade it. Those readers keep the
// unclearable dot unless the probe stops counting a dangling subscription as
// scope — which is why `probeNewItems` now takes a populated feed object only,
// the way `computeUnreadSummary` and `floorsFromSubscriptions` always have.
//
// The feed document is removed DIRECTLY IN MONGO here, on purpose: that bypasses
// the hook and produces exactly the pre-existing state, which the API can no
// longer create. Deleting through the API would test the cascade a second time
// and this property not at all.
{
  orphanFeedId = await mkFeed('orphan')
  assert(Boolean(orphanFeedId), `fixture: a third feed, to be orphaned behind the hook's back (${orphanFeedId})`)
  assert(await subscribe(orphanFeedId), 'fixture: the reader is subscribed to it')
  const orphanItemId = await addItem(orphanFeedId, 'orphan-1')
  assert(Boolean(orphanItemId), 'fixture: and it holds the newest arrival of all')

  const before = await listRead()
  assert(
    (await probe(before.json?.cursor)).json?.hasNew === false,
    'precondition: the reader is settled while the third feed still exists',
  )

  const removed = await db.collection('feeds').deleteOne({ _id: new ObjectId(orphanFeedId) })
  assert(removed.deletedCount === 1, 'the feed document is removed directly, so no hook runs and the subscription is left dangling')
  const dangling = await db.collection('subscriptions').countDocuments({ feed: new ObjectId(orphanFeedId) })
  // THE PRECONDITION THAT GIVES THIS BLOCK TEETH. With the subscription gone, the
  // assertion below would pass against any implementation at all.
  assert(dangling === 1, `precondition: the subscription really is dangling (${dangling}, expected 1)`)

  const answers = []
  for (let i = 0; i < 3; i += 1) {
    const read = await listRead()
    const cursor = read.json?.cursor
    answers.push(typeof cursor === 'string' ? (await probe(cursor)).json?.hasNew : 'no-cursor')
  }
  assert(
    answers.every((a) => a === false),
    `a subscription that dangled BEFORE the cascade existed raises no unclearable dot either (three rounds answered ${JSON.stringify(answers)})`,
  )

  // Positive control on this block specifically, so "no dot" is not passing
  // because the dangling row broke the probe outright.
  const cursorNow = (await listRead()).json?.cursor
  assert(Boolean(await addItem(liveFeedId, 'live-3')), 'positive control: a new arrival in the surviving feed')
  assert(
    (await probe(cursorNow)).json?.hasNew === true,
    'positive control: the probe still answers true for a real arrival while a dangling subscription is present',
  )

  // AND THE REFRESH TAP, which is the half a unit test cannot prove.
  //
  // `scopeRefreshScope.test.ts` drives `runScopeRefresh` against a stubbed
  // payload whose `findByID` throws an error THIS REPO constructed, so it pins
  // the skip logic and assumes the premise: that a real Payload `findByID` on a
  // deleted document throws something `isNotFound` matches. If Payload's error
  // carried a different `name`, every one of those tests would still pass while
  // the reader saw "Could not reach some feeds" on every tap.
  //
  // The defect this covers was found in review and is the reason the branch's
  // original claim — that the probe change alone made pre-existing dangling rows
  // harmless — was wrong. `feedsInScope` reads subscriptions at depth 0, so the
  // dead id reaches the worker, and it used to be counted as a failure.
  // SCOPED TO ONE FEED AT A TIME, and the first version of this got it wrong in a
  // way worth recording: an UNSCOPED kick also covers the live fixture feed, whose
  // URL is `cascade.test` and does not resolve, so the outcome was `failed`
  // honestly — the gate reported a product defect that was really its own fixture.
  // Scoping isolates the dangling row from network noise.
  const kickAndAwait = async (body) => {
    const res = await fetch(`${BASE}/app-feeds/kick-refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `JWT ${readerToken}` },
      body: JSON.stringify(body),
    })
    const json = await res.json().catch(() => null)
    if (res.status >= 400 || !json?.jobId) return { status: res.status, terminal: null }
    for (let i = 0; i < 60; i += 1) {
      await sleep(500)
      const row = await db.collection('refresh-outcomes').findOne({ jobId: String(json.jobId) })
      if (row && row.status !== 'pending') return { status: res.status, terminal: row.status }
    }
    return { status: res.status, terminal: null }
  }

  // THE CONTROL. This feed is real and unreachable, so `failed` is the honest
  // outcome — and it establishes that `failed` is reachable at all, without which
  // the assertion below would pass against an outcome path that can only say ok.
  //
  // Its order relative to the orphan kick does NOT matter, and an earlier comment
  // here claimed it did ("run it after and the per-host spacing could throttle
  // it"). It cannot: the orphan kick's worker skips before `fetchAndPersistFeed`,
  // so it takes no per-feed claim and no per-host slot. The real way this control
  // goes `all-throttled` — failing red for the wrong reason — is anything else
  // claiming this feed inside `CLAIM_WINDOW_SECONDS`, i.e. a cron hitting the poll
  // `/run` endpoint mid-run, since a brand-new feed has no `nextDueAt` and is due
  // immediately. Nothing self-polls in dev, so that is an environmental caveat
  // rather than a flake this gate can prevent.
  const control = await kickAndAwait({ feed: String(liveFeedId) })
  assert(
    control.terminal === 'failed',
    `control: a kick on a REAL but unreachable feed does report failure, so 'failed' is reachable (${control.terminal ?? 'never terminal'})`,
  )

  // THE ASSERTION. The scope holds exactly the dangling subscription, so nothing
  // else can colour the outcome.
  const orphanKick = await kickAndAwait({ feed: String(orphanFeedId) })
  assert(orphanKick.status < 400, `the reader can kick a refresh scoped to the dangling subscription (status ${orphanKick.status})`)
  assert(
    orphanKick.terminal !== null && orphanKick.terminal !== 'failed',
    `a dangling subscription does NOT make Refresh report failure (outcome ${orphanKick.terminal ?? 'still pending after 30s'})`,
  )
}

await cleanup()
await mongo.close()

console.log(`\n${failures} failure(s)`)
process.exit(failures > 0 ? 1 : 0)
