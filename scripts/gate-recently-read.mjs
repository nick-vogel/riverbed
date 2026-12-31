// Reader v3 Phase 1 gate — Recently Read cap + pager (AC 5-6).
//   (5) Recently Read shows at most the 100 most-recently-read items (by readAt
//       desc, then item id desc), read from an index; older reads age out of
//       the VIEW but keep their item-states doc (still read in the API).
//   (6) reader-v4 item 4: opening an item from Recently Read IS pageable — it
//       walks the history list, so the prev/next pager is present and
//       ArrowLeft/Right navigate through it. Opening from an unread scope pages
//       through the reading list, as before.
import { chromium } from 'playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { precondition } from './lib/precondition.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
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
const adminLogin = async (creds) => (await api('POST', '/users/login', { body: creds })).json?.token ?? null

let adminToken = await adminLogin(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await adminLogin(ADMIN))
}
if (!adminToken) {
  console.error('gate-recently-read: cannot bootstrap admin')
  process.exit(1)
}

const { MongoClient } = await import('mongodb')
const clearLimits = async () => {
  const c = new MongoClient(MONGO)
  await c.connect()
  await c.db().collection('rateLimit').deleteMany({})
  await c.db().collection('authOtpCounters').deleteMany({})
  await c.close()
}
await clearLimits()

const stamp = Date.now()
const mkFeed = async (slug, title) =>
  (
    await api('POST', '/feeds', {
      token: adminToken,
      body: { canonicalUrl: `rr-${slug}-${stamp}.invalid/f`, url: `https://rr-${slug}-${stamp}.invalid/f`, title },
    })
  ).json?.doc?.id

// feedRR: 105 items we will mark read (Recently Read cap test).
// feedUN: a few unread items (pager-works-from-unread test).
const feedRR = await mkFeed('read', 'RR Read Outlet')
const feedUN = await mkFeed('unread', 'RR Unread Outlet')
const N_READ = 105
const rrItemIds = []
for (let i = 0; i < N_READ; i++) {
  const id = (
    await api('POST', '/items', {
      token: adminToken,
      body: {
        feed: feedRR,
        guidHash: `rr-read-${stamp}-${i}`,
        title: `RRRead ${String(i).padStart(3, '0')}`,
        url: `https://rr-read.invalid/${i}`,
        publishedAt: `2026-01-01T00:00:00.000Z`,
      },
    })
  ).json?.doc?.id
  rrItemIds.push(id)
}
// The three unread items are CAPTURED, not fired and forgotten. The
// precondition below names them, and a name that claims coverage the check does
// not have is worse than no check: the pager-works-from-unread block reads this
// feed, so three silently-rejected creates would leave that block measuring an
// empty list while this line still said the fixture was built.
const rrUnreadIds = []
for (let i = 0; i < 3; i++) {
  const id = (
    await api('POST', '/items', {
      token: adminToken,
      body: {
        feed: feedUN,
        guidHash: `rr-unread-${stamp}-${i}`,
        title: `RRUnread ${i}`,
        url: `https://rr-unread.invalid/${i}`,
        publishedAt: `2026-02-0${i + 1}T00:00:00.000Z`,
      },
    })
  ).json?.doc?.id
  rrUnreadIds.push(id)
}
precondition(
  rrItemIds.length === N_READ && rrItemIds.every(Boolean) && rrUnreadIds.length === 3 && rrUnreadIds.every(Boolean),
  `${N_READ} read-fixture items + 3 unread-fixture items created (read ${rrItemIds.filter(Boolean).length}/${N_READ}, unread ${rrUnreadIds.filter(Boolean).length}/3)`,
)

const otpLogin = async (page, email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email)
  await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp = null
  for (let i = 0; i < 12 && !otp; i++) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(400)
  }
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`, { timeout: 10000 })
}

const email = `rr-${stamp}@riverbed.test`
const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
await otpLogin(page, email)
const userId = (await ctx.request.get(`${BASE}/api/users/me`).then((r) => r.json()))?.user?.id
assert(Boolean(userId), 'resolved test user id')
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedRR } })
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedUN } })

// Seed read state directly (admin) with DISTINCT readAt so aging-out is
// deterministic: item i read at base + i minutes, so i=0 is the OLDEST.
const base = 1_760_000_000_000
for (let i = 0; i < N_READ; i++) {
  await api('POST', '/item-states', {
    token: adminToken,
    body: { user: userId, item: rrItemIds[i], readAt: new Date(base + i * 60_000).toISOString() },
  })
}

// ---------- AC 5: Recently Read capped at 100, oldest aged out but still read ----------
const rr = await ctx.request.get(`${BASE}/app-reader/recently-read`).then((r) => r.json())
assert(rr.items.length === 100, `(5) Recently Read returns exactly 100 items (got ${rr.items.length})`)
const oldestId = rrItemIds[0]
assert(!rr.items.some((i) => i.id === oldestId), '(5) the oldest read item is aged out of the view')
assert(rr.items.some((i) => i.id === rrItemIds[N_READ - 1]), '(5) the newest read item is present')
// Asked as the ROW'S OWNER, not as the admin. This read used the admin token
// until 2026-08-03, when `ownerOnly` stopped returning a bare `true` for admins
// (the tenancy fix, Asana 1217000511705239): the admin is row-scoped now, so
// the same query answers zero docs and the assertion reds while the behaviour
// it tests is perfectly intact. The owner is who the claim is about anyway —
// "the state survives the view's 100-row cap" is a statement about the reader's
// own data.
const stateForOldest = await ctx.request
  .get(`${BASE}/api/item-states?where[item][equals]=${oldestId}&where[user][equals]=${userId}&limit=1`)
  .then((r) => r.json())
  .catch(() => null)
assert(
  Boolean(stateForOldest?.docs?.[0]?.readAt),
  '(5) the aged-out item still has a read item-state in the API (nothing deleted)',
)

// (5b) a batch larger than the view, all read at the EXACT same readAt: the view is
// its 100 newest articles, newest item id first. The states are stored newest
// article first, so a sort by state id lists the batch the other way round and
// keeps the wrong 100.
const N_BATCH = 120
const batchAt = new Date(base + 500 * 60_000).toISOString()
const batchIds = await Promise.all(
  Array.from({ length: N_BATCH }, (_, t) =>
    api('POST', '/items', {
      token: adminToken,
      body: { feed: feedRR, guidHash: `rr-batch-${stamp}-${t}`, title: `RRBatch ${t}`, url: `https://rr-batch.invalid/${t}`, publishedAt: '2026-03-01T00:00:00.000Z' },
    }).then((r) => r.json?.doc?.id),
  ),
)
precondition(batchIds.every(Boolean), `${N_BATCH} batch items created (got ${batchIds.filter(Boolean).length})`)
const newestFirst = [...batchIds].sort().reverse()
const batchStateIds = []
for (const item of newestFirst) {
  const { json } = await api('POST', '/item-states', { token: adminToken, body: { user: userId, item, readAt: batchAt } })
  batchStateIds.push(json?.doc?.id)
}
precondition(
  batchStateIds.every((id, i) => id && (i === 0 || id > batchStateIds[i - 1])),
  `${N_BATCH} batch states created, their ids running against the item ids`,
)

// The query the server really sends, from this database's own profiler.
const mongo = await new MongoClient(MONGO).connect()
const db = mongo.db()
const { was: profileLevel } = await db.command({ profile: 2 })
let rr2
try {
  rr2 = await ctx.request.get(`${BASE}/app-reader/recently-read`).then((r) => r.json())
} finally {
  await db.command({ profile: profileLevel })
}
const stateReads = await db
  .collection('system.profile')
  .find({ ns: `${db.databaseName}.item-states`, op: 'query', 'command.limit': 100 })
  .toArray()
// Left behind, it would answer for the next run too.
if (profileLevel === 0) await db.collection('system.profile').drop()
await mongo.close()

const inBatch = rr2.items.map((i) => i.id)
assert(
  inBatch.join(',') === newestFirst.slice(0, 100).join(','),
  `(5b) a batch of ${N_BATCH} read at one moment shows its 100 newest articles, newest first`,
)
assert(
  stateReads.length === 1 && stateReads[0].keysExamined <= 101 && !stateReads[0].hasSortStage,
  `(5c) the read of ${N_READ + N_BATCH} states examines at most 101 index keys and sorts nothing ` +
    `(${JSON.stringify(stateReads.map((o) => ({ plan: o.planSummary, keys: o.keysExamined, sorts: Boolean(o.hasSortStage) })))})`,
)

// ---------- AC 6 (reader-v4 item 4): Recently Read pages through the history
// list; the unread scope pages through the reading list ----------
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
const notNow = page.locator('[data-testid="passkey-prompt"] button:text-is("Not now")')
if (await notNow.count()) {
  await notNow.click()
  await sleep(250)
}
// Recently Read view, open the first history item.
await page.click('[data-testid="nav-recently-read"]')
await page.waitForSelector('[data-testid="history-item"]')
await page.locator('[data-testid="history-item"]').first().click()
await page.waitForSelector('[data-testid="article-sheet"]', { timeout: 5000 })
await sleep(600)
const pagerCount = async () =>
  (await page.locator('[data-testid="prev-article"]').count()) +
  (await page.locator('[data-testid="next-article"]').count()) +
  (await page.locator('[data-testid="prev-article-bottom"]').count()) +
  (await page.locator('[data-testid="next-article-bottom"]').count())
assert((await pagerCount()) > 0, '(6) the prev/next pager IS present when opened from Recently Read (pageable history)')
const sheetItemId = () => page.locator('[data-testid="article-sheet"]').getAttribute('data-item-id').catch(() => null)
// The exact next id, not "a different one": `sheetItemId` answers null once the
// sheet has closed, and null is different too.
await page.keyboard.press('ArrowRight')
await sleep(500)
const pagedTo = await sheetItemId()
assert(pagedTo === rr2.items[1].id, `(6) ArrowRight pages to the next article WITHIN Recently Read (${pagedTo}, expected ${rr2.items[1].id})`)
await page.keyboard.press('Escape')
await sleep(300)

// Unread scope: select the unread feed, open its first item, pager should work.
await page.click(`[data-testid="feed-row"][data-feed-id="${feedUN}"]`)
await sleep(500)
await page.locator('[data-testid="unread-item"]').first().click()
await sleep(700)
assert((await page.locator('[data-testid="next-article"]').count()) >= 1, '(6) pager IS present when opened from an unread scope')
await page.keyboard.press('ArrowRight')
await sleep(600)
// Newest first, so the sheet opened on the last item created.
const pagedToU = await sheetItemId()
assert(pagedToU === rrUnreadIds[1], `(6) ArrowRight pages to the next article from an unread scope (${pagedToU}, expected ${rrUnreadIds[1]})`)
await page.keyboard.press('Escape'); await sleep(300)

// ---------- reader-v4 item 3: a Recently-Read-opened sheet's toggle reads
// "Mark unread" (the item is read; its state is seeded on open) ----------
await page.click('[data-testid="nav-recently-read"]')
await page.waitForSelector('[data-testid="history-item"]')
await page.locator('[data-testid="history-item"]').first().click()
await page.waitForSelector('[data-testid="article-sheet"]'); await sleep(500)
assert((await page.locator('[data-testid="mark-read-top"]').getAttribute('aria-label')) === 'Mark unread', '(item 3) the RR sheet toggle shows "Mark unread", not "Mark read"')
await page.keyboard.press('Escape'); await sleep(300)

// ---------- reader-v4: keyboard nav works IN the Recently Read list ----------
// j selects the first history row (highlight), o opens it as a history sheet.
await page.keyboard.press('j'); await sleep(300)
assert((await page.locator('[data-testid="history-item"][aria-selected="true"]').count()) === 1, '(kbd) j selects a Recently Read row (aria-selected)')
const selId = await page.locator('[data-testid="history-item"][aria-selected="true"]').first().getAttribute('data-item-id')
await page.keyboard.press('o'); await sleep(500)
assert((await page.locator('[data-testid="article-sheet"]').count()) === 1, '(kbd) o opens the selected Recently Read item into the sheet')
assert((await page.locator('[data-testid="article-sheet"]').getAttribute('data-item-id')) === selId, '(kbd) the opened item is the one that was selected')
assert((await page.locator('[data-testid="prev-article"]').count()) + (await page.locator('[data-testid="next-article"]').count()) > 0, '(kbd) the keyboard-opened RR sheet is pageable (history sourced)')

await browser.close()
if (failures > 0) {
  console.error(`gate-recently-read: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-recently-read: all assertions passed')
