// Phase 2 Steps 1-2 gate: the new-items probe and the server-issued cursor
// (spec AC 6, AC 7).
//
// WHY ONE GATE FOR TWO STEPS. Step 1's own gate asserts "false again after the
// list is read", which is only true if a list read issues an ADVANCED cursor —
// Step 2's work. The two are one contract: a probe asks, a read advances. Gating
// them separately would mean Step 1's gate could only pass by stubbing the very
// thing Step 2 exists to build.
//
// This is a request/response gate and needs no browser. The polling behaviour
// (cadence, hidden tab, acceleration) is `gate-probe-poll.mjs`, which does.
import { MongoClient, ObjectId } from 'mongodb'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { precondition } from './lib/precondition.mjs'

const BASE = (await requireLane({ server: true })).base
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}
const OTHER = { email: 'probe-other@riverbed.test', password: 'probe-other-pw-1' }

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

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
  const res = await fetch(`${BASE}${path}`, {
    headers: { ...(token ? { Authorization: `JWT ${token}` } : {}) },
  })
  let json = null
  try {
    json = await res.json()
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json }
}

const login = async (creds) => (await api('POST', '/users/login', { body: creds })).json?.token ?? null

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
  console.error('gate-probe: cannot bootstrap admin')
  process.exit(1)
}

// A second, non-admin user who subscribes to NOTHING — the negative control for
// scoping. Created through the API so it is a real user with real access rules,
// not a Mongo insert that might skip a hook.
let otherToken = await login(OTHER)
if (!otherToken) {
  await api('POST', '/users', { token: adminToken, body: { ...OTHER, name: 'Probe Other' } })
  otherToken = await login(OTHER)
}
if (!otherToken) {
  console.error('gate-probe: cannot bootstrap the second user')
  process.exit(1)
}

const me = await api('GET', '/users/me', { token: adminToken })
const adminId = String(me.json?.user?.id)

// Fixtures. Two feeds: one plain, one the admin subscribes to with a
// `seededFrom` floor, so the floor assertion has something to bite on.
const stamp = Date.now()
// `canonicalUrl` is required and is what Feeds dedupe on, so it must be unique
// per fixture feed or the second create silently reuses the first.
const mk = async (title, url) =>
  (await api('POST', '/feeds', { token: adminToken, body: { title, url, canonicalUrl: url } })).json?.doc?.id

// Declared BEFORE the handlers are armed, and assigned after, so `cleanup` closes
// over them while still being registered ahead of the first thing that can throw.
// A review caught the earlier ordering: the two feeds were created above the
// registration, so a throwing second `mk()` — or the `process.exit(1)` below when
// only one of them failed — leaked a feed with no cleanup path in this run OR any
// later one, since later runs use a new stamp.
let cleanedUp = false
let folderIdForCleanup = null
let feedId = null
let flooredFeedId = null
// Cleanup — and it MUST survive a crash, not just a clean finish.
//
// This gate seeds far more than any other: 1,500 items, 500 item-states and 30
// feeds for the cost fixture, plus two feeds, a second user, a folder and a
// handful of items. It is also the FASTEST gate here, so it gets run constantly —
// a single mutation pass runs it a dozen times.
//
// Left behind, that took the dev database from ~1,600 items to over 20,000 in one
// day, at which point `gate-dot` and `gate-cursor-clock` began failing in ways
// that impersonated product defects and cost a session to diagnose. The residue
// WAS the bug.
//
// Written as a function with error handlers rather than as top-level statements,
// because a top-level throw in a module skips everything below it: `api()` and
// `app()` wrap only `res.json()` in a `try`, never the `fetch` itself, so one
// dev-server restart or connection reset aborts the module with the whole fixture
// still in the database. The sibling `gate-dot` was made crash-safe one commit
// earlier and this file — seeding three times as much — was left unguarded, which
// is the gap a review caught.
const cleanup = async () => {
  if (cleanedUp) return
  cleanedUp = true
  try {
    if (folderIdForCleanup) await db.collection('folders').deleteOne({ _id: new ObjectId(folderIdForCleanup) })
    await db.collection('items').deleteMany({ guidHash: { $regex: `probe-.*-${stamp}` } })
    // PER-ID, not `feedId && flooredFeedId`. The conjunction skipped BOTH deletes
    // when only one feed had been created, which is precisely the partial-fixture
    // case the handlers above were moved up to catch: the first `mk()` succeeds,
    // the second returns no id (a `canonicalUrl` collision 400) or throws, and
    // `probe-feed-<stamp>` survives with no cleanup path in this run or any later
    // one, since later runs use a new stamp. Arming the handlers earlier was
    // necessary and not sufficient.
    const own = [feedId, flooredFeedId].filter(Boolean).map((id) => new ObjectId(id))
    if (own.length > 0) {
      await db.collection('subscriptions').deleteMany({ feed: { $in: own } })
      await db.collection('feeds').deleteMany({ _id: { $in: own } })
    }
    // The second user and its own feed, which earlier rounds recorded as a leak:
    // that user is stamp-LESS, so a run killed between seeding its feed and
    // cleanup left an item behind that poisons the NEXT run's negative control
    // into a false SECURITY failure.
    const otherFeeds = (await db.collection('feeds').find({ title: { $regex: `^probe-other-${stamp}$` } }, { projection: { _id: 1 } }).toArray()).map((f) => f._id)
    if (otherFeeds.length > 0) {
      await db.collection('items').deleteMany({ feed: { $in: otherFeeds } })
      await db.collection('subscriptions').deleteMany({ feed: { $in: otherFeeds } })
      await db.collection('feeds').deleteMany({ _id: { $in: otherFeeds } })
    }
    // Scoped to THIS run's users. An unscoped `deleteMany({})` sat here, and
    // Phase 3 makes these rows real per-user product state.
    const runUserIds = (
      await db
        .collection('users')
        .find({ email: { $regex: `-${stamp}@riverbed\\.test$` } }, { projection: { _id: 1 } })
        .toArray()
    ).map((u) => u._id)
    // The admin's row is the one this run actually INSERTS, and it is stamp-less
    // (`matrix-admin@riverbed.test`), so the stamp regex above misses it. A crash
    // between the insert and its delete would otherwise leave a stale
    // `all-throttled` outcome on the account every gate authenticates as, which
    // `readOutcome` then surfaces on every later probe.
    const outcomeOwners = [...runUserIds, ...(adminId ? [new ObjectId(adminId)] : [])]
    if (outcomeOwners.length > 0) await db.collection('refresh-outcomes').deleteMany({ user: { $in: outcomeOwners } })

    const costUserIds = (await db.collection('users').find({ email: { $regex: `^probe-cost-${stamp}@` } }, { projection: { _id: 1 } }).toArray()).map((u) => u._id)
    const costFeedIds = (await db.collection('feeds').find({ title: { $regex: `^probe-cost-${stamp}-` } }, { projection: { _id: 1 } }).toArray()).map((f) => f._id)
    if (costFeedIds.length > 0) await db.collection('items').deleteMany({ feed: { $in: costFeedIds } })
    if (costUserIds.length > 0) {
      await db.collection('item-states').deleteMany({ user: { $in: costUserIds } })
      await db.collection('subscriptions').deleteMany({ user: { $in: costUserIds } })
    }
    if (costFeedIds.length > 0) await db.collection('feeds').deleteMany({ _id: { $in: costFeedIds } })
    if (costUserIds.length > 0) await db.collection('users').deleteMany({ _id: { $in: costUserIds } })

    // `matrix-admin` is deliberately never deleted: every gate bootstraps through
    // it, and removing it would leave them all unable to authenticate.
    // Counts FEEDS and SUBSCRIPTIONS too, not just items. The items-only version
    // passed while a feed and its subscription survived, so the one assertion
    // meant to catch residue was blind to the exact residue class the per-id fix
    // above exists for.
    const leftoverItems = await db.collection('items').countDocuments({ guidHash: { $regex: `probe-.*-${stamp}` } })
    const leftoverFeeds = await db.collection('feeds').countDocuments({ title: { $regex: `-${stamp}$|^probe-cost-${stamp}-|^probe-other-${stamp}$` } })
    const leftoverSubs = own.length > 0 ? await db.collection('subscriptions').countDocuments({ feed: { $in: own } }) : 0
    const leftoverFolders = await db.collection('folders').countDocuments({ name: { $regex: `^probe-folder-${stamp}$` } })
    const residue = leftoverItems + leftoverFeeds + leftoverSubs + leftoverFolders
    assert(
      residue === 0,
      `cleanup: this run's fixtures are gone (${leftoverItems} items, ${leftoverFeeds} feeds, ${leftoverSubs} subs, ${leftoverFolders} folders left behind)`,
    )
  } catch (e) {
    // COUNTS AS A FAILURE, and that is not cosmetic. Wrapping cleanup in a try
    // made it quieter than the unguarded version it replaced: a throw used to
    // reject the module and exit non-zero, whereas swallowing it here would print
    // `0 failure(s)` and exit 0 with the whole fixture still in the database —
    // reporting the 2026-07-28 residue condition as a pass. The `leftover`
    // assertion above is the last statement in the `try`, so an earlier throw
    // skips the one check that would have caught it.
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
process.on('unhandledRejection', (e) => void bail('gate-probe aborted (unhandled rejection)', e))
process.on('uncaughtException', (e) => void bail('gate-probe aborted (uncaught exception)', e))

feedId = await mk(`probe-feed-${stamp}`, `https://probe.test/${stamp}.xml`)
flooredFeedId = await mk(`probe-floored-${stamp}`, `https://probe.test/${stamp}-floored.xml`)
if (!feedId || !flooredFeedId) {
  console.error('gate-probe: fixture feeds not created')
  await cleanup()
  await mongo.close()
  process.exit(1)
}

const FLOOR = '2026-06-01T00:00:00.000Z'
const plainSub = await api('POST', '/subscriptions', { token: adminToken, body: { user: adminId, feed: feedId } })
const flooredSub = await api('POST', '/subscriptions', {
  token: adminToken,
  body: { user: adminId, feed: flooredFeedId, seededFrom: FLOOR },
})
// ASSERT THE FIXTURE, do not assume it. The first run of this gate reported a
// product failure ("an item below the floor raised the dot") that was really a
// fixture failure: the floored subscription had not been created, so there was
// no floor to respect. A fixture that fails silently turns every assertion
// downstream of it into a lie in one direction or the other.
assert(plainSub.status < 400, `fixture: plain subscription created (status ${plainSub.status})`)
assert(
  flooredSub.status < 400 && flooredSub.json?.doc?.seededFrom === FLOOR,
  `fixture: floored subscription created WITH seededFrom=${FLOOR} (status ${flooredSub.status}, got ${flooredSub.json?.doc?.seededFrom ?? JSON.stringify(flooredSub.json?.errors)})`,
)

const addItem = async (feed, guid, publishedAt) =>
  (
    await api('POST', '/items', {
      token: adminToken,
      body: { feed, title: guid, guidHash: guid, url: `https://probe.test/${guid}`, publishedAt },
    })
  ).json?.doc?.id

const probe = async (cursor, token = adminToken, extra = '') =>
  app(`/app-reader/probe?cursor=${encodeURIComponent(cursor)}${extra}`, token)
const listRead = async (token = adminToken) => app('/app-reader/unread', token)

// AC 7 — the list read issues a cursor
const firstRead = await listRead()
const cursor0 = firstRead.json?.cursor
assert(typeof cursor0 === 'string' && !Number.isNaN(Date.parse(cursor0)), `list read issues a parseable cursor (${cursor0})`)

// AC 6 — nothing new
const quiet = await probe(cursor0)
assert(quiet.status === 200 && quiet.json?.hasNew === false, 'probe reports hasNew=false when nothing has arrived')

// Exact shape with no kick outstanding. Pinned as a SET, not a subset: a gate
// that merely allows extra keys would pass if someone added a count, which the
// spec cuts on purpose.
{
  const keys = Object.keys(quiet.json ?? {}).sort()
  assert(
    JSON.stringify(keys) === JSON.stringify(['cursor', 'hasNew', 'ok']),
    `probe response is exactly {ok,hasNew,cursor} with no kick outstanding (got ${JSON.stringify(keys)})`,
  )
}

// AC 6 — one server-side insert flips it
const newItemId = await addItem(feedId, `probe-new-${stamp}`, new Date().toISOString())
assert(Boolean(newItemId), 'fixture: an item was inserted server-side')

const afterInsert = await probe(cursor0)
assert(afterInsert.json?.hasNew === true, 'probe reports hasNew=true after ONE item is inserted')

// The probe must NOT advance its own cursor: if it did, the dot would clear
// itself on the next poll while the user watched, having read nothing.
assert(afterInsert.json?.cursor === cursor0, 'probe echoes the cursor unchanged rather than advancing it')

// Repeat probes keep reporting it — the dot persists until a READ.
const repeat = await probe(afterInsert.json.cursor)
assert(repeat.json?.hasNew === true, 'a second probe still reports hasNew=true (the dot does not self-clear)')

// AC 7 — the read advances the cursor, and that is what clears it
const secondRead = await listRead()
const cursor1 = secondRead.json?.cursor
assert(typeof cursor1 === 'string' && cursor1 > cursor0, `list read advances the cursor (${cursor0} -> ${cursor1})`)

// "Advanced" is not enough, and a mutation run is what showed it: replacing the
// derivation with server-now still ADVANCES the cursor, so the assertion above
// passed against it. Server-now is the dangerous form — an item whose write
// commits after the query ran but whose `createdAt` predates the stamp would sit
// below the cursor forever and never raise the dot.
//
// So the cursor must equal the newest ARRIVAL, to the millisecond.
{
  const newestArrival = await db
    .collection('items')
    .find({ feed: new ObjectId(feedId) })
    .sort({ createdAt: -1 })
    .limit(1)
    .next()
  const expected = newestArrival?.createdAt?.toISOString?.() ?? null
  assert(
    Boolean(expected) && cursor1 === expected,
    `AC 7: the cursor IS the newest arrival, not server-now (${cursor1} vs newest ${expected})`,
  )
}

const afterRead = await probe(cursor1)
assert(afterRead.json?.hasNew === false, 'probe reports hasNew=false again once the list has been read')

// AC 6 — scoping: a non-subscriber sees nothing for someone else's feed
const foreign = await probe('1970-01-01T00:00:00.000Z', otherToken)
assert(
  foreign.status === 200 && foreign.json?.hasNew === false,
  'a user subscribed to nothing gets hasNew=false even from the epoch',
)
// The SCOPED negative control needs a user who is subscribed to SOMETHING,
// which is not obvious and was got wrong here.
//
// With OTHER subscribed to nothing, `probeNewItems` returns at its
// `feedIds.length === 0` guard before the scope-narrowing branch is ever
// reached — so this assertion was a duplicate of the one above and could not
// fail. Proven by mutation during review: relaxing the scope guard to
// `if (scopeFeed)`, which would let any caller scope to any feed id, left this
// gate at 25/25 green.
//
// So OTHER now gets a feed of its own and scopes to the ADMIN's feed. The
// narrowing branch runs, and the assertion is about what it says it is about.
const otherUrl = `https://probe.test/${stamp}-other.xml`
const otherFeedId = await mk(`probe-other-${stamp}`, otherUrl)
const otherMe = await api('GET', '/users/me', { token: otherToken })
const otherId = otherMe.json?.user?.id ? String(otherMe.json.user.id) : null
const otherSub = await api('POST', '/subscriptions', { token: adminToken, body: { user: otherId, feed: otherFeedId } })
const otherSubUser = otherSub.json?.doc?.user
assert(
  otherSub.status < 400 && String(typeof otherSubUser === 'object' && otherSubUser ? otherSubUser.id : otherSubUser) === otherId,
  `fixture: the second user is subscribed to a feed of their OWN (status ${otherSub.status}) — without this, the assertion below cannot fail`,
)
// OTHER's own feed is EMPTY at this point, and that is what gives the next
// assertion its teeth.
//
// An unknown `?feed=` does NOT return nothing — it falls back to the caller's
// own feeds, deliberately, because `computeUnreadSummary` does exactly the same
// (`gate-scope-persist.mjs` pins "bad ?feed id falls back to All" for the list)
// and the probe must not disagree with the list about what is in view. So the
// property worth asserting is not "returns nothing" but "cannot see THAT feed's
// items". With OTHER's own feed empty, the admin's feed full, and OTHER scoping
// to the admin's feed, the two answers are distinguishable: false means the
// scope was correctly ignored, true means the foreign feed leaked.
const foreignScoped = await probe('1970-01-01T00:00:00.000Z', otherToken, `&feed=${feedId}`)
assert(
  foreignScoped.json?.hasNew === false,
  "a subscribed user scoping to ANOTHER user's feed cannot see that feed's items (the scope falls back to their own, which are empty)",
)

// Only now give OTHER something of its own, so the assertion above could not
// have passed merely because this user can never see anything at all.
assert(
  Boolean(await addItem(otherFeedId, `probe-other-item-${stamp}`, new Date().toISOString())),
  "fixture: an item now exists in the second user's OWN feed",
)
const ownScoped = await probe('1970-01-01T00:00:00.000Z', otherToken, `&feed=${otherFeedId}`)
assert(ownScoped.json?.hasNew === true, 'positive control: that same user DOES see their OWN feed at the epoch')

// Positive control: the SAME epoch cursor DOES raise it for the owner, so the
// two assertions above cannot be passing merely because the query is broken.
const ownerEpoch = await probe('1970-01-01T00:00:00.000Z')
assert(ownerEpoch.json?.hasNew === true, 'positive control: the owner DOES see items from an epoch cursor')

// AC 6 — an item below a subscription's floor never raises the dot
const belowId = await addItem(flooredFeedId, `probe-below-${stamp}`, '2020-01-01T00:00:00.000Z')
assert(Boolean(belowId), 'fixture: an item below the floor was inserted')
const readBeforeFloorTest = await listRead()
const cursorF = readBeforeFloorTest.json?.cursor

const belowProbe = await probe(cursorF, adminToken, `&feed=${flooredFeedId}`)
assert(belowProbe.json?.hasNew === false, 'an item published BELOW the subscription floor does not raise the dot')

// Positive control on the same feed: above the floor, it does.
await addItem(flooredFeedId, `probe-above-${stamp}`, new Date().toISOString())
const aboveProbe = await probe(cursorF, adminToken, `&feed=${flooredFeedId}`)
assert(aboveProbe.json?.hasNew === true, 'positive control: an item ABOVE the floor on the same feed does raise it')

// AC 6 — the query shape. The whole point of a separate endpoint is that it does
// NOT build `computeUnreadSummary`'s whole-history read-state exclusion.
//
// ⚠ THE EXCLUSION RULE IS NO LONGER GRADED FROM SOURCE (RVBD #106). The assertion
// that stood here grepped `newItemsProbe.ts` for `not_in`, which states the shape
// of the code rather than the behaviour of the product. The same rule IS
// observable: an item the caller has already read, published after the caller's
// cursor, must still raise the dot. Any whole-history read-state exclusion makes
// it false, whatever spelling it arrives in. That observation lives in the cost
// block below, where a reader with 500 real `item-states` rows already exists to
// make it non-vacuous, and it is the stronger instrument for the rule.
//
// TWO STRUCTURAL ASSERTIONS REMAIN, DELIBERATELY, and both hold the same kind of
// rule: a COST that the endpoint's response cannot report.
//
// `payload.count` is a per-feed fan-out, and a fan-out is a cost rather than an
// outcome: the endpoint returns byte-identical JSON with it and without it, so no
// browser and no API response can state its absence.
//
// `collection: 'item-states'` is that argument one step further in, and it is why
// the behavioural assertion below does NOT discharge this half. Touching
// `item-states` costs a second collection query, and for a reader with a large
// acted set it costs loading that whole set — the work AC 6 says this endpoint
// exists to avoid. A probe that READS those rows without EXCLUDING on them
// returns the identical `{ hasNew }` body, so the behavioural assertion, which
// only ever sees an exclusion, is blind to it by construction. The timing
// comparison in the cost block bounds the TOTAL but cannot name which mechanism
// spent it, and a 30-feed / 1,500-item fixture is small enough that either read
// could hide inside the margin. Source is the only instrument for either.
{
  const raw = await (await import('node:fs/promises')).readFile('src/lib/newItemsProbe.ts', 'utf8')
  // Strip comments before scanning. The first version of this check failed on
  // the module's OWN prose explaining why it avoids `not_in` — a scan over
  // source text grades the comments, which is not what "the query shape" means.
  const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  // A precondition (`scripts/lib/precondition.mjs`) because the stripper is the
  // gate's own tool: on an over-eager strip the two assertions below scan an
  // empty string and pass vacuously.
  precondition(code.includes("collection: 'items'"), "the comment-stripper left real code behind (collection: 'items')")
  assert(!code.includes('payload.count'), 'the probe module never runs a per-feed count fan-out')
  assert(!code.includes("collection: 'item-states'"), 'the probe module never queries item-states')
}

// AC 6 — the outcome slot appears only when a kick is outstanding
{
  // Scoped to the caller, not `{}`. Both preconditions here only need THIS user's
  // row absent, and Phase 3 makes these rows real per-user product state — a
  // gate that wipes the collection would delete another account's outstanding
  // outcome as a side effect of asserting something about this one.
  const mine = { user: new ObjectId(adminId) }
  await db.collection('refresh-outcomes').deleteMany(mine)
  const withoutRow = await probe(cursor1)
  assert(!('outcome' in (withoutRow.json ?? {})), 'no outcome field when no kick is outstanding')

  // Written directly, because the collection refuses every user-facing write —
  // only the job writes it, with overrideAccess. That is the access rule, so the
  // gate must not route around it through the API.
  await db.collection('refresh-outcomes').insertOne({
    user: new ObjectId(adminId),
    status: 'all-throttled',
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  const withRow = await probe(cursor1)
  assert(withRow.json?.outcome === 'all-throttled', 'the outcome field surfaces the row’s status when a kick is outstanding')
  const keys = Object.keys(withRow.json ?? {}).sort()
  assert(
    JSON.stringify(keys) === JSON.stringify(['cursor', 'hasNew', 'ok', 'outcome']),
    `shape with a kick outstanding is exactly {ok,hasNew,cursor,outcome} (got ${JSON.stringify(keys)})`,
  )
  await db.collection('refresh-outcomes').deleteMany(mine)
}

// AC 6 — recorded cost, AT THE REFERENCE FIXTURE AND AS A REAL READER.
//
// A first version measured this as the ADMIN on whatever the dev database
// happened to hold, and a review showed the number was meaningless in both
// directions:
//
//   * The admin had ZERO `item-states`, and `computeUnreadSummary` skips its
//     `id: { not_in: [...] }` clause entirely when the acted set is empty
//     (`unreadSummary.ts`). So the expensive half — the whole reason this
//     endpoint exists — was ABSENT from the baseline it was being compared
//     against.
//   * The admin is `isAdminUser`, so `canReadItem` short-circuits and neither
//     call paid the access-control subscription lookup a real reader pays.
//
// So it now builds AC 11's reference fixture (30 feeds, 1,500 items, 500 read)
// for a NON-admin reader and measures both calls as that reader. The comparison
// is finally between the two things the AC is about.
{
  const COST = { feeds: 30, items: 1500, read: 500 }
  const costUser = { email: `probe-cost-${stamp}@riverbed.test`, password: 'probe-cost-pw-1' }
  await api('POST', '/users', { token: adminToken, body: { ...costUser, name: 'Probe Cost' } })
  const costToken = await login(costUser)
  const costMe = await api('GET', '/users/me', { token: costToken })
  const costId = costMe.json?.user?.id ? String(costMe.json.user.id) : null
  assert(Boolean(costToken) && Boolean(costId), 'fixture: a NON-admin reader for the cost measurement')
  assert(costMe.json?.user?.role !== 'admin', `fixture: that reader is not an admin (role ${costMe.json?.user?.role})`)

  const costFeedIds = []
  for (let i = 0; i < COST.feeds; i += 1) {
    const u = `https://probe-cost.test/${stamp}-${i}.xml`
    const id = await mk(`probe-cost-${stamp}-${i}`, u)
    if (id) costFeedIds.push(String(id))
  }
  for (const id of costFeedIds) await api('POST', '/subscriptions', { token: adminToken, body: { user: costId, feed: id } })
  assert(costFeedIds.length === COST.feeds, `fixture: ${costFeedIds.length} feeds for the cost reader (expected ${COST.feeds})`)

  const base = Date.now() - 60 * 86_400_000
  const inserted = await db.collection('items').insertMany(
    Array.from({ length: COST.items }, (_, i) => ({
      feed: new ObjectId(costFeedIds[i % COST.feeds]),
      guidHash: `probe-cost-${stamp}-${i}`,
      title: `Probe cost item ${i}`,
      url: `https://probe-cost.test/${stamp}/${i}`,
      publishedAt: new Date(base + i * 60_000),
      createdAt: new Date(base + i * 60_000),
      updatedAt: new Date(base + i * 60_000),
      extractionStatus: 'none',
    })),
  )
  const costItemIds = Object.values(inserted.insertedIds)
  await db.collection('item-states').insertMany(
    costItemIds.slice(0, COST.read).map((id) => ({
      user: new ObjectId(costId),
      item: id,
      readAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
  )
  const readRows = await db.collection('item-states').countDocuments({ user: new ObjectId(costId) })
  assert(costItemIds.length === COST.items, `fixture: ${costItemIds.length} items seeded (expected ${COST.items})`)
  // THE assertion that keeps the baseline honest: with no read state the summary
  // skips its expensive clause and the comparison is against a strawman.
  assert(readRows === COST.read, `fixture: ${readRows} items are READ, so the summary pays its not_in clause (expected ${COST.read})`)

  const costCursor = (await listRead(costToken)).json?.cursor
  assert(typeof costCursor === 'string', 'fixture: the cost reader has a server-issued cursor')

  // One of each per turn, so a slow moment on the machine hits both, and the
  // fastest of each, because other work only ever adds time.
  const timed = async (fn) => {
    const t0 = performance.now()
    await fn()
    return performance.now() - t0
  }
  let probeMs = Infinity
  let summaryMs = Infinity
  for (let i = 0; i < 15; i += 1) {
    probeMs = Math.min(probeMs, await timed(() => probe(costCursor, costToken)))
    summaryMs = Math.min(summaryMs, await timed(() => listRead(costToken)))
  }

  // Queries are counted in every collection, documents and index keys only in the two
  // large ones: what a request reads of the small ones follows how many rows other
  // gates left there. Mongo books a $lookup to the collection the pipeline starts
  // from, so the pipeline is searched too.
  const profile = db.collection('system.profile')
  const large = ['items', 'item-states']
  const touches = (op, name) =>
    op.ns === `${db.databaseName}.${name}` || JSON.stringify(op.command?.pipeline ?? []).includes(`"from":"${name}"`)
  const costOf = async (fn) => {
    await db.command({ profile: 0 })
    await profile.drop()
    await db.command({ planCacheClear: 'items' })
    await db.command({ profile: 2 })
    try {
      await fn()
    } finally {
      await db.command({ profile: 0 })
    }
    const all = await profile.find().toArray()
    const ops = all.filter((op) => large.some((name) => touches(op, name)))
    return {
      queries: all.length,
      largeQueries: ops.length,
      reads: ops.reduce((n, op) => n + (op.docsExamined ?? 0) + (op.keysExamined ?? 0), 0),
    }
  }
  const {
    queries: probeQueries,
    largeQueries: probeLargeQueries,
    reads: probeReads,
  } = await costOf(() => probe(costCursor, costToken))
  const { reads: summaryReads } = await costOf(() => listRead(costToken))
  await profile.drop()

  console.log(
    `cost @ reference fixture (${COST.feeds} feeds / ${COST.items} items / ${COST.read} read, non-admin): ` +
      `probe ${probeMs.toFixed(1)}ms, ${probeReads} reads | summary read ${summaryMs.toFixed(1)}ms, ${summaryReads} reads`,
  )
  assert(probeMs < summaryMs, `the probe is cheaper than the summary read it replaces (${probeMs.toFixed(1)}ms < ${summaryMs.toFixed(1)}ms)`)
  // The margin is on reads, because they do not change with the load on the machine
  // and times do (riverbed#73). A twentieth is less than one pass over the read states.
  assert(
    probeReads < summaryReads / 20,
    `and cheaper by a real margin, not a hair (${probeReads} item and read-state reads, under a twentieth of the summary's ${summaryReads})`,
  )
  assert(probeLargeQueries === 1, `the probe asks the items once and the read states never (${probeLargeQueries} queries)`)
  assert(probeQueries < COST.feeds, `the probe runs no query per feed (${probeQueries} queries for ${COST.feeds} feeds)`)

  // AC 6, the read-state half of the query shape, as a real observation (RVBD
  // #106). THIS READER IS THE RIGHT PLACE FOR IT: `computeUnreadSummary` skips
  // its `not_in` clause entirely when the acted set is empty, so the admin, with
  // zero `item-states`, cannot tell the two shapes apart. This reader has 500
  // rows, so the exclusion is live for them.
  //
  // The item is published AFTER the cursor and is marked READ before the probe.
  // A probe that excludes read items whole-history answers false; a probe that
  // asks only "has anything arrived since your cursor" answers true.
  const readNewId = new ObjectId()
  await db.collection('items').insertOne({
    _id: readNewId,
    feed: new ObjectId(costFeedIds[0]),
    guidHash: `probe-cost-readnew-${stamp}`,
    title: 'Probe cost item, arrived after the cursor and already read',
    url: `https://probe-cost.test/${stamp}/readnew`,
    publishedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    extractionStatus: 'none',
  })
  await db.collection('item-states').insertOne({
    user: new ObjectId(costId),
    item: readNewId,
    readAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  const readRowsAfter = await db.collection('item-states').countDocuments({ user: new ObjectId(costId), item: readNewId })
  precondition(readRowsAfter === 1, 'the post-cursor item carries a read row for the cost reader')
  const readNewProbe = await probe(costCursor, costToken)
  assert(
    readNewProbe.json?.hasNew === true,
    'an ALREADY-READ item published after the cursor still raises the dot (the probe applies no whole-history read-state exclusion)',
  )
}

// A missing or unparseable cursor is refused rather than defaulted. Defaulting
// to now would make every arrival before the request invisible forever;
// defaulting to the epoch would make everything read as new.
{
  const bare = await app('/app-reader/probe', adminToken)
  assert(bare.status === 400, 'a probe with no cursor is refused (400), not defaulted')
  const junk = await probe('not-a-date')
  assert(junk.status === 400, 'a probe with an unparseable cursor is refused (400)')
  const anon = await app(`/app-reader/probe?cursor=${encodeURIComponent(cursor1)}`)
  assert(anon.status === 401, 'an unauthenticated probe is refused (401)')
}

// AC 6/10 — the scope params actually NARROW, and `?folder=` at all
//
// (AC 6's "scoped to the caller's subscriptions" clause plus AC 10's
// clear-on-read. Labelled AC 9/10 at first, which was wrong: AC 9 is the dot's
// appearance and accessible name and has nothing to do with the scope params.)
//
// A review walked every existing scope assertion in this file against the mutant
// "delete the narrowing branch so the probe ignores ?feed and ?folder entirely"
// and found ALL FOUR survive it:
//
//   - the foreign-feed assertion passes because OTHER's own feeds are empty at
//     that point, so the fallback answers false either way
//   - the own-feed control passes because OTHER's feed IS the fallback
//   - both floor assertions take their cursor AFTER the below-floor insert, so
//     they read false-then-true whether or not the scope is applied
//
// And `?folder=` was sent to this endpoint by NO gate at all — the ungrouped
// branch had zero coverage anywhere, while every module compared against its own
// private copy of the sentinel. If two of those diverged, the probe's feed set
// differed from the list's in a folder view, which is exactly the
// probe-scope-vs-list-scope disagreement this phase has already shipped and fixed
// twice. (The copies are gone: `src/lib/ungroupedFolder.ts` now exports the one
// definition and `unreadSummary.test.ts` fails if a module declares another. The
// coverage this block adds is still the reason the branch is exercised at all.)
//
// What gives these teeth: put the ONLY new arrival in a feed OUTSIDE the scope
// being asked about. Then scoped and unscoped have DIFFERENT answers, and an
// implementation that ignores the param cannot fake it.
//
// **These assertions have teeth BECAUSE the caller is the admin, and that is
// load-bearing rather than incidental.** `canReadItem` short-circuits on
// `isAdminUser`, so the narrowing branch is the ONLY filter standing between the
// probe and every item in the database — which is exactly what makes a failure to
// narrow observable here. Move this block to a non-admin reader and the three
// negative assertions would pass for the wrong reason, because access control
// would independently constrain the query to subscribed feeds. This is the
// inverse of the lesson round 1 recorded about the `probe-other` control, where
// the double constraint is what HID a vacuous assertion.
//
// Note what this block does NOT prove, which used to be a live risk and is now a
// bounded one: these assertions exercise the PROBE's narrowing only, so a change
// in the list, mark-all or the bootstrap leaves all 15 of them green. They no
// longer drift on the sentinel's VALUE — every module imports it from
// `src/lib/ungroupedFolder.ts` and a unit test refuses a second declaration — but
// nothing here would catch one of them narrowing on the wrong FIELD.
{
  // A folder holding ONE of the admin's two feeds. The other stays ungrouped, so
  // `__ungrouped__` has something real to select.
  const folderRes = await api('POST', '/folders', { token: adminToken, body: { name: `probe-folder-${stamp}`, user: adminId } })
  const folderId = folderRes.json?.doc?.id ? String(folderRes.json.doc.id) : null
  // Handed to `cleanup` immediately, so a throw anywhere in this block still
  // removes it rather than relying on reaching the end.
  folderIdForCleanup = folderId
  assert(Boolean(folderId), `fixture: a folder was created (status ${folderRes.status})`)

  const plainSubId = plainSub.json?.doc?.id ? String(plainSub.json.doc.id) : null
  const moved = plainSubId
    ? await api('PATCH', `/subscriptions/${plainSubId}`, { token: adminToken, body: { folder: folderId } })
    : { status: 500, json: null }
  const movedFolder = moved.json?.doc?.folder
  assert(
    moved.status < 400 && String(typeof movedFolder === 'object' && movedFolder ? movedFolder.id : movedFolder) === String(folderId),
    `fixture: the plain feed's subscription is IN that folder (status ${moved.status})`,
  )

  if (folderId && plainSubId && moved.status < 400) {
    // --- ?feed= narrows ---
    const readS = await listRead()
    const cursorS = readS.json?.cursor
    assert(typeof cursorS === 'string', `fixture: a cursor to scope against (${cursorS})`)
    assert(
      (await probe(cursorS)).json?.hasNew === false,
      'precondition: nothing is newer than that cursor unscoped, so a later true means THIS arrival',
    )
    assert(
      Boolean(await addItem(feedId, `probe-scope-plain-${stamp}`, new Date().toISOString())),
      'fixture: the only new arrival is in the PLAIN (foldered) feed',
    )

    // THE ASSERTION. Ignore the scope param and this reads true, because `feedId`
    // is in the caller's own feed set and that set is what the fallback returns.
    assert(
      (await probe(cursorS, adminToken, `&feed=${flooredFeedId}`)).json?.hasNew === false,
      '?feed= NARROWS: an arrival in a DIFFERENT subscribed feed does not raise the dot for this one',
    )
    assert(
      (await probe(cursorS, adminToken, `&feed=${feedId}`)).json?.hasNew === true,
      'positive control: that same arrival DOES raise it when scoped to its own feed',
    )

    // --- ?folder= narrows, and __ungrouped__ resolves ---
    const cursorF2 = (await listRead()).json?.cursor
    assert(
      (await probe(cursorF2)).json?.hasNew === false,
      'precondition: the folder checks start from a settled cursor',
    )
    assert(
      Boolean(await addItem(feedId, `probe-scope-folder-${stamp}`, new Date().toISOString())),
      'fixture: a new arrival in the FOLDERED feed',
    )
    assert(
      (await probe(cursorF2, adminToken, `&folder=__ungrouped__`)).json?.hasNew === false,
      '?folder=__ungrouped__ NARROWS: an arrival in a FOLDERED feed does not raise the dot for the ungrouped view',
    )
    assert(
      (await probe(cursorF2, adminToken, `&folder=${folderId}`)).json?.hasNew === true,
      "positive control: that arrival DOES raise it when scoped to the arrival's own folder",
    )

    // The mirror, so neither folder assertion can pass by always answering the
    // same way regardless of which folder was asked about.
    const cursorU = (await listRead()).json?.cursor
    assert(
      (await probe(cursorU)).json?.hasNew === false,
      'precondition: the mirror starts from a settled cursor too, like its two siblings above',
    )
    assert(
      Boolean(await addItem(flooredFeedId, `probe-scope-ungrouped-${stamp}`, new Date().toISOString())),
      'fixture: a new arrival in the UNGROUPED feed',
    )
    assert(
      (await probe(cursorU, adminToken, `&folder=${folderId}`)).json?.hasNew === false,
      '?folder= NARROWS the other way: an UNGROUPED arrival does not raise the dot for the folder view',
    )
    assert(
      (await probe(cursorU, adminToken, `&folder=__ungrouped__`)).json?.hasNew === true,
      'positive control: the ungrouped view DOES see its own arrival',
    )
  }

}

await cleanup()
await mongo.close()

console.log(`\n${failures} failure(s)`)
process.exit(failures === 0 ? 0 : 1)
