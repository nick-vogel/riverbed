// Phase 4 Step 2 gate: folder/feed grouping with server-computed unread
// counts (AC 15's unread-list half), the item-states exclusion query, and
// layout persistence across reload AND across devices (AC 34).
import { isDeepStrictEqual } from 'node:util'

import { chromium } from 'playwright'
import { MongoClient, ObjectId } from 'mongodb'
import { addFeedAndWait, playwrightCall } from './lib/feed-add.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

{
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
}

const otpLogin = async (page, email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email)
  await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp = null
  for (let i = 0; i < 10 && !otp; i++) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(400)
  }
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`, { timeout: 10000 })
}

const browser = await chromium.launch({ headless: true })
const stamp = Date.now()

const ctxA = await browser.newContext()
const pA = await ctxA.newPage()
await otpLogin(pA, `gate-unread-${stamp}@riverbed.test`)

// A reader with no feeds. Mongo refuses a match on an empty list of feeds, so the
// counts must be answered without asking it.
const noFeeds = await ctxA.request.get(`${BASE}/app-reader/unread?counts=only`)
const noFeedsBody = await noFeeds.json().catch(() => null)
assert(
  isDeepStrictEqual(noFeedsBody, { ok: true, folders: [], totalUnread: 0 }),
  `the counts of a reader with no feeds are empty and not an error (${noFeeds.status()} ${JSON.stringify(noFeedsBody)?.slice(0, 80)})`,
)

// Subscribe to xkcd via the app route, then set its folder via the
// subscriptions API. Reader v2 Phase 2, Step 1 made folder a relationship;
// Step 3 switched app-reader/unread to key grouping off the relationship id
// (folderId) and expose the display name as `folderName`, not `folder`.
// Drains the background add job. Everything below reads `added.feedId` and
// `added.subscriptionId`, and an unwaited enqueue supplies neither: the
// `new ObjectId(String(added.feedId))` a few lines down throws outright on one.
const added = await addFeedAndWait(playwrightCall(ctxA.request, BASE), 'https://xkcd.com/atom.xml')
assert(added.ok, `A subscribed to xkcd (${added.status}${added.error ? `: ${added.error}` : ''})`)
assert(Boolean(added.feedId) && Boolean(added.subscriptionId), 'and the finished add reports both ids this gate reads')
const folderRes = await ctxA.request.post(`${BASE}/api/folders`, { data: { name: 'Comics' } })
assert(folderRes.status() === 201, `Comics folder created (${folderRes.status()})`)
const comicsFolder = (await folderRes.json()).doc
await ctxA.request.patch(`${BASE}/api/subscriptions/${added.subscriptionId}`, { data: { folder: comicsFolder.id } })

// This gate compares the reader's view against the feed's RAW item count, which
// only holds while the subscription is unfloored. `/app-feeds/add` now sets a
// per-subscription history floor as soon as a feed carries more than the default
// 25 items, and the `feeds` doc is shared and long-lived, so xkcd will cross that
// line from ordinary polling in a dev database that lives long enough. Clearing
// the floor keeps this gate measuring what it was written to measure (the unread
// anti-join) rather than failing spuriously on the seed limit, which
// gate-post-limit covers directly.
{
  const m = new MongoClient(MONGO)
  await m.connect()
  await m
    .db()
    .collection('subscriptions')
    .updateMany({ feed: new ObjectId(String(added.feedId)) }, { $set: { seededFrom: null } })
  await m.close()
}

// Baseline: before any item-states exist, every item on the feed is unread.
const totalItems = (await ctxA.request.get(`${BASE}/api/items?where[feed][equals]=${added.feedId}&limit=1`).then((r) => r.json())).totalDocs

let summary = await ctxA.request.get(`${BASE}/app-reader/unread`).then((r) => r.json())
const comics = summary.folders.find((f) => f.folderName === 'Comics')
assert(Boolean(comics), 'Comics folder present in the grouped summary')
const xkcdRow = comics?.feeds.find((f) => f.feedId === added.feedId)
assert(xkcdRow?.unreadCount === totalItems, `xkcd unread count matches total items before any reads (${xkcdRow?.unreadCount} == ${totalItems})`)
assert(summary.items.length === totalItems, `flat item list matches total unread (${summary.items.length} == ${totalItems})`)

// Mark one item read directly via item-states (Step 3 builds the UI for
// this; the collection + exclusion query are what Step 2 actually gates).
const oneItemId = summary.items[0].id
const stateRes = await ctxA.request.post(`${BASE}/api/item-states`, {
  data: { item: oneItemId, readAt: new Date().toISOString() },
})
assert(stateRes.status() === 201, `item-states create succeeded (${stateRes.status()})`)

summary = await ctxA.request.get(`${BASE}/app-reader/unread`).then((r) => r.json())
const xkcdAfter = summary.folders.find((f) => f.folderName === 'Comics')?.feeds.find((f) => f.feedId === added.feedId)
assert(xkcdAfter?.unreadCount === totalItems - 1, `unread count drops by 1 after marking one item read (${xkcdAfter?.unreadCount})`)
assert(!summary.items.some((i) => i.id === oneItemId), 'the read item is excluded from the flat unread list')

// Layout toggle + reload persistence (AC 34 scripted half).
await pA.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await pA.click('[data-testid="layout-grid"]')
await sleep(500)
await pA.reload({ waitUntil: 'networkidle' })
const gridPressed = await pA.getAttribute('[data-testid="layout-grid"]', 'aria-pressed')
assert(gridPressed === 'true', `grid layout persists across reload (aria-pressed=${gridPressed})`)

// Cross-device: a SECOND browser context, same user, confirm layout AND
// theme both carry over (AC 34's actual cross-device claim).
await pA.click('[data-testid="reader-theme-dark"]')
await sleep(500)

const ctxB = await browser.newContext()
const pB = await ctxB.newPage()
await otpLogin(pB, `gate-unread-${stamp}@riverbed.test`)
await pB.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
const gridPressedB = await pB.getAttribute('[data-testid="layout-grid"]', 'aria-pressed')
const themeDarkB = await pB.getAttribute('[data-testid="reader-theme-dark"]', 'aria-pressed')
assert(gridPressedB === 'true', 'second device sees the grid layout')
assert(themeDarkB === 'true', 'second device sees the dark theme override')

// Sidebar shows only unread items, grouped correctly, counts match the UI.
const folderGroups = await pA.locator('[data-testid="folder-group"]').count()
assert(folderGroups >= 1, `at least one folder group rendered (${folderGroups})`)
const feedCountText = await pA.locator('[data-testid="feed-unread-count"]').first().innerText()
assert(feedCountText === String(totalItems - 1), `sidebar count matches server count (${feedCountText})`)

// Regression test (Phase 4 review, blocking finding #1): unreadCount must
// come from a real payload.count(), not from counting off the river item
// list — that list is deliberately capped at 500, so counting off it
// silently undercounts once a feed's true unread exceeds its share of the
// cap. 501 items are bulk-inserted directly via mongo (a 501-call REST loop
// would be needlessly slow for a gate; the count query runs against the
// same collection either way) on an admin-created fixture feed, matching
// gate-extraction.mjs's fixture technique.
{
  const ADMIN = { email: 'matrix-admin@riverbed.test', password: 'matrix-admin-pw-1' }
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
  const adminLogin = async (creds) => (await api('POST', '/users/login', { body: creds })).json?.token ?? null

  let adminToken = await adminLogin(ADMIN)
  if (!adminToken) {
    const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
    adminToken = first.json?.token ?? (await adminLogin(ADMIN))
  }
  assert(Boolean(adminToken), 'admin bootstrapped for the bulk-unread fixture')

  const bulkFeed = await api('POST', '/feeds', {
    token: adminToken,
    body: {
      canonicalUrl: `gate-bulk-unread-${stamp}.invalid/feed`,
      url: `https://gate-bulk-unread-${stamp}.invalid/feed`,
      title: 'Bulk unread fixture',
    },
  })
  const bulkFeedId = bulkFeed.json?.doc?.id
  assert(Boolean(bulkFeedId), 'admin fixture feed created for the >500 unread test')

  const BULK_COUNT = 501
  const mongo = new MongoClient(MONGO)
  await mongo.connect()
  const db = mongo.db()
  await db.collection('items').insertMany(
    Array.from({ length: BULK_COUNT }, (_, i) => ({
      feed: new ObjectId(bulkFeedId),
      guidHash: `gate-bulk-unread-${stamp}-${i}`,
      title: `Bulk item ${i}`,
      publishedAt: new Date(Date.now() - i * 1000),
      extractionStatus: 'none',
    })),
  )
  await mongo.close()

  const subRes = await ctxA.request.post(`${BASE}/api/subscriptions`, { data: { feed: bulkFeedId } })
  assert(subRes.status() === 201, `A subscribed to the bulk-unread fixture feed (${subRes.status()})`)

  const bulkSummary = await ctxA.request.get(`${BASE}/app-reader/unread`).then((r) => r.json())
  const bulkRow = bulkSummary.folders.flatMap((f) => f.feeds).find((f) => f.feedId === bulkFeedId)
  assert(
    bulkRow?.unreadCount === BULK_COUNT,
    `bulk feed's unreadCount is the real total, not capped at 500 (${bulkRow?.unreadCount} == ${BULK_COUNT})`,
  )
  assert(
    bulkSummary.items.length === 500,
    `flat item list itself is capped at exactly 500 even though the count above it is not (${bulkSummary.items.length})`,
  )
  assert(
    bulkSummary.totalUnread >= BULK_COUNT,
    `totalUnread reflects the real sum across feeds, not the capped list length (${bulkSummary.totalUnread} >= ${BULK_COUNT})`,
  )

  // Manage Feeds asks for the counts alone (riverbed#132), and they have to be the
  // same ones: a badge and a row that disagree are the bug this gate exists for.
  const { ok, folders, totalUnread } = bulkSummary
  const countsAnswer = await ctxA.request.get(`${BASE}/app-reader/unread?counts=only`).then((r) => r.json())
  assert(
    isDeepStrictEqual(countsAnswer, { ok, folders, totalUnread }),
    `the counts-only answer is the whole answer without its list (keys ${Object.keys(countsAnswer)}, total ${countsAnswer.totalUnread})`,
  )

  // Reader v2 Phase 2 (scoped fetch): requesting a single feed returns ALL of
  // its unread items, not the capped global river — so a feed view shows every
  // item its badge counts (the "10 unread but only 5 shown" bug). The scoped
  // response is items-only (counts don't change on navigation), so it must NOT
  // carry the folder grouping.
  const scopedSummary = await ctxA.request.get(`${BASE}/app-reader/unread?feed=${bulkFeedId}`).then((r) => r.json())
  assert(
    scopedSummary.items.length === BULK_COUNT,
    `scoped feed fetch returns the feed's full unread, uncapped (${scopedSummary.items.length} == ${BULK_COUNT})`,
  )
  assert(
    scopedSummary.items.every((i) => i.feedId === bulkFeedId),
    "scoped feed fetch returns only that feed's items",
  )
  assert(!scopedSummary.folders, 'scoped response is items-only (no folder grouping recomputed on navigation)')
}

await browser.close()
if (failures > 0) {
  console.error(`gate-reader-unread: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-reader-unread: all assertions passed')
