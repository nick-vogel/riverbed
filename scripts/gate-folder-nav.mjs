// Reader v2 Phase 2 Step 3 gate (AC 15): folder navigation. Fixtures: 2
// folders (each with a feed) + one ungrouped feed. Clicking a folder in the
// sidebar filters the reading view to just that folder's feeds; clicking a
// single feed still filters to that feed; per-feed and per-folder unread
// counts shown in the sidebar match the real unread totals. Also covers the
// Step 3 fix to app-reader/unread's zero-feeds branch: a user with no
// subscriptions gets `totalUnread: 0`, not a missing field.
import { chromium } from 'playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'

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
  console.error('gate-folder-nav: cannot bootstrap admin')
  process.exit(1)
}

{
  const { MongoClient } = await import('mongodb')
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
}

const stamp = Date.now()
const makeFeed = async (title) =>
  (
    await api('POST', '/feeds', {
      token: adminToken,
      body: { canonicalUrl: `gate-folder-nav-${stamp}-${title}.invalid/f`, url: `https://gate-folder-nav-${stamp}-${title}.invalid/f`, title },
    })
  ).json?.doc?.id

const makeItems = async (feed, tag, count) => {
  for (let i = 0; i < count; i++) {
    await api('POST', '/items', {
      token: adminToken,
      body: {
        feed,
        guidHash: `gate-folder-nav-${stamp}-${tag}-${i}`,
        title: `${tag} fixture ${i}`,
        url: `https://gate-folder-nav.invalid/${tag}/${i}`,
        summary: `Fixture ${i}.`,
        publishedAt: `2026-05-0${i + 1}T00:00:00.000Z`,
      },
    })
  }
}

// News (2 items) and Design (3 items) each get their own folder; Loose (1
// item) stays ungrouped.
const newsFeed = await makeFeed('News Outlet')
const designFeed = await makeFeed('Design Outlet')
const looseFeed = await makeFeed('Loose Outlet')
await makeItems(newsFeed, 'news', 2)
await makeItems(designFeed, 'design', 3)
await makeItems(looseFeed, 'loose', 1)
assert(Boolean(newsFeed) && Boolean(designFeed) && Boolean(looseFeed), 'admin fixture feeds + items created')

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

const ctxZero = await browser.newContext()
const pZero = await ctxZero.newPage()
await otpLogin(pZero, `gate-folder-nav-zero-${stamp}@riverbed.test`)
const zeroSummary = await ctxZero.request.get(`${BASE}/app-reader/unread`).then((r) => r.json())
assert(zeroSummary.ok === true, 'zero-feeds response is ok')
assert(Array.isArray(zeroSummary.folders) && zeroSummary.folders.length === 0, 'zero-feeds response has an empty folders array')
assert(Array.isArray(zeroSummary.items) && zeroSummary.items.length === 0, 'zero-feeds response has an empty items array')
assert(zeroSummary.totalUnread === 0, `zero-feeds response carries totalUnread: 0 (got ${JSON.stringify(zeroSummary.totalUnread)})`)

const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const page = await ctx.newPage()
const email = `gate-folder-nav-${stamp}@riverbed.test`
await otpLogin(page, email)

const newsFolder = (await ctx.request.post(`${BASE}/api/folders`, { data: { name: 'News' } }).then((r) => r.json())).doc
const designFolder = (await ctx.request.post(`${BASE}/api/folders`, { data: { name: 'Design' } }).then((r) => r.json())).doc
assert(Boolean(newsFolder?.id) && Boolean(designFolder?.id), 'News + Design folders created')

const subscribe = async (feed, folder) => {
  const sub = (await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed } }).then((r) => r.json())).doc
  if (folder) await ctx.request.patch(`${BASE}/api/subscriptions/${sub.id}`, { data: { folder } })
  return sub
}
await subscribe(newsFeed, newsFolder.id)
await subscribe(designFeed, designFolder.id)
await subscribe(looseFeed, null)

await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await sleep(500)

// The unread count sits INSIDE the row button, as an in-flow column, so the
// title truncates before it and the whole row is one full-width highlight.
// That is why these are descendant queries and not sibling-combinator ones.
const feedCount = (feedId) => page.locator(`[data-testid="feed-row"][data-feed-id="${feedId}"] [data-testid="feed-unread-count"]`).innerText()
assert((await feedCount(newsFeed)) === '2', `News feed shows unread count 2 (${await feedCount(newsFeed)})`)
assert((await feedCount(designFeed)) === '3', `Design feed shows unread count 3 (${await feedCount(designFeed)})`)
assert((await feedCount(looseFeed)) === '1', `ungrouped Loose feed shows unread count 1 (${await feedCount(looseFeed)})`)

const folderCount = (folderId) =>
  page.locator(`[data-testid="folder-row"][data-folder-id="${folderId}"] [data-testid="folder-unread-count"]`).innerText()
assert((await folderCount(newsFolder.id)) === '2', `News folder shows unread count 2 (${await folderCount(newsFolder.id)})`)
assert((await folderCount(designFolder.id)) === '3', `Design folder shows unread count 3 (${await folderCount(designFolder.id)})`)

const totalUnreadText = await page.locator('[data-testid="feed-row-all"] ~ .tabular-nums').innerText()
assert(totalUnreadText === '6', `"All" shows the sum across every feed (2+3+1=6, got ${totalUnreadText})`)

await page.click(`[data-testid="folder-row"][data-folder-id="${newsFolder.id}"]`)
await sleep(400)
const newsVisibleTitles = await page.locator('[data-testid="unread-item"] [data-testid="open-item"]').allInnerTexts()
assert(newsVisibleTitles.length === 2 && newsVisibleTitles.every((t) => t.startsWith('news fixture')), `News folder view shows only its 2 items (${JSON.stringify(newsVisibleTitles)})`)
assert(
  (await page.getAttribute(`[data-testid="folder-row"][data-folder-id="${newsFolder.id}"]`, 'aria-pressed')) === 'true',
  'News folder row is marked active',
)

await page.click(`[data-testid="folder-row"][data-folder-id="${designFolder.id}"]`)
await sleep(400)
const designVisibleTitles = await page.locator('[data-testid="unread-item"] [data-testid="open-item"]').allInnerTexts()
assert(
  designVisibleTitles.length === 3 && designVisibleTitles.every((t) => t.startsWith('design fixture')),
  `Design folder view shows only its 3 items (${JSON.stringify(designVisibleTitles)})`,
)

// Click the row's left edge (favicon/title), not its default center: Step 4's
// hover-management cluster (AC 16) sits over the row's right side and a real
// mouse move-to-click triggers its :hover reveal, same as gate-toggle.mjs's
// Recently Read row click.
await page.click(`[data-testid="feed-row"][data-feed-id="${looseFeed}"]`, { position: { x: 8, y: 8 } })
await sleep(400)
const looseVisibleTitles = await page.locator('[data-testid="unread-item"] [data-testid="open-item"]').allInnerTexts()
assert(
  looseVisibleTitles.length === 1 && looseVisibleTitles[0].startsWith('loose fixture'),
  `single-feed filter still shows only that feed's item (${JSON.stringify(looseVisibleTitles)})`,
)

await page.click('[data-testid="feed-row-all"]')
await sleep(400)
const allVisibleTitles = await page.locator('[data-testid="unread-item"] [data-testid="open-item"]').allInnerTexts()
assert(allVisibleTitles.length === 6, `"All" clears the folder/feed filter and shows every item (${allVisibleTitles.length} == 6)`)

// AC 15's collapse control. Folding a folder must not change the reading-view
// filter, and nothing below asserts that: this leg drives the chevron only.
const newsFeedRow = `[data-testid="feed-row"][data-feed-id="${newsFeed}"]`
const newsToggle = `[data-testid="folder-row"][data-folder-id="${newsFolder.id}"] ~ [data-testid="folder-toggle"]`
assert(await page.locator(newsFeedRow).isVisible(), 'folder feeds start expanded (feed row visible)')
assert((await page.getAttribute(newsToggle, 'aria-expanded')) === 'true', 'folder toggle starts aria-expanded=true')
await page.click(newsToggle)
await sleep(250)
assert(!(await page.locator(newsFeedRow).isVisible()), 'collapsing the folder hides its feed rows')
assert((await page.getAttribute(newsToggle, 'aria-expanded')) === 'false', 'collapsed folder toggle is aria-expanded=false')
await page.click(newsToggle)
await sleep(250)
assert(await page.locator(newsFeedRow).isVisible(), 'expanding the folder shows its feed rows again')

const archiveFeed = await makeFeed('Archive Outlet') // no items => 0 unread
const archiveFolder = (await ctx.request.post(`${BASE}/api/folders`, { data: { name: 'Archive' } }).then((r) => r.json())).doc
await subscribe(archiveFeed, archiveFolder.id)
await page.reload({ waitUntil: 'networkidle' })
await sleep(500)
await page.click(`[data-testid="folder-row"][data-folder-id="${archiveFolder.id}"]`)
await sleep(400)
assert((await page.locator('[data-testid="folder-detail"]').count()) > 0, 'clicking an all-read folder opens the folder detail (not a dead-end list)')
assert(
  (await page.locator(`[data-testid="folder-detail-feed"][data-feed-id="${archiveFeed}"]`).count()) > 0,
  "folder detail lists the folder's read feed (hidden from the sidebar)",
)
assert((await page.locator('[data-testid="folder-detail-add"]').count()) > 0, 'folder detail offers an Add feed action')

await browser.close()
if (failures > 0) {
  console.error(`gate-folder-nav: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-folder-nav: all assertions passed')
