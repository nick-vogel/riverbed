// Reader v2 Phase 2 Step 4 gate (AC 16): per-feed hover management + Manage
// Feeds panel. Each of the four operations (rename, move to folder, refresh,
// unsubscribe) is exercised from BOTH entry points — the sidebar's
// hover-revealed affordance on /reader, and the Manage Feeds panel at
// /feeds — against separate fixture feeds so the two runs never collide.
import { chromium } from 'playwright'
import { onExitCleanupFixtures } from './_fixture-cleanup.mjs'
import { addFeedAndWait, playwrightCall } from './lib/feed-add.mjs'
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
  console.error('gate-manage-feeds: cannot bootstrap admin')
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
// Registered HERE, not at the end: a gate that throws must still clean up,
// and that is the run you repeat while debugging.
const cleanupRun = onExitCleanupFixtures({ feeds: new RegExp(`gate-manage-feeds-${stamp}`), users: new RegExp(`gate-manage-feeds-${stamp}`) })

const makeFeed = async (title) =>
  (
    await api('POST', '/feeds', {
      token: adminToken,
      body: {
        canonicalUrl: `gate-manage-feeds-${stamp}-${title}.invalid/f`,
        url: `https://gate-manage-feeds-${stamp}-${title}.invalid/f`,
        siteUrl: `https://gate-manage-feeds-${stamp}-${title}.invalid/home`,
        title,
      },
    })
  ).json?.doc?.id

const feedA = await makeFeed('sidebar-rename-move')
const feedB = await makeFeed('sidebar-unsubscribe')
const feedC = await makeFeed('panel-rename-move')
const feedD = await makeFeed('panel-unsubscribe')
assert(Boolean(feedA) && Boolean(feedB) && Boolean(feedC) && Boolean(feedD), 'four admin fixture feeds created')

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
// `serviceWorkers: 'block'`, matching gate-mark-all and for the same reason:
// the reader registers `sw.js`, a blanket `respondWith(fetch(...))` with
// `clients.claim()`, and a service worker proxying the page's fetch is on record
// in this repo as having made Playwright interception silently never fire — a
// gate went green against a build known to be broken. The two `waitForResponse`
// calls below are the exposure here.
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
const page = await ctx.newPage()

// `waitForResponse` THROWS on timeout, and a throw kills the run outright — every
// assertion after it goes unexercised, which reads as "nothing else was wrong"
// rather than "nothing else was checked". This gate has ~20 assertions after the
// first such call and is already on record as having sat silently broken for a
// whole review round, so it is the wrong place to let a timeout masquerade as a
// pass. Returns null for the caller to assert on instead of throwing.
// BOTH halves are caught, not just the wait. Guarding only `waitForResponse`
// leaves the identical crash one seam over: if `action()` throws — a missing
// selector, a Playwright click timeout — `Promise.all` rejects and the run dies
// exactly as before, with every later assertion unexercised. A click that could
// not happen is a finding, so it fails an assertion instead.
const waitForResponseOrNull = async (predicate, action, label) => {
  const [resp, actionErr] = await Promise.all([
    page.waitForResponse(predicate, { timeout: 15_000 }).catch(() => null),
    Promise.resolve()
      .then(action)
      .then(
        () => null,
        (err) => err,
      ),
  ])
  if (actionErr) console.error(`(the ${label} action itself threw: ${actionErr.message?.split('\n')[0] ?? actionErr})`)
  if (resp === null) console.error(`(no response observed for ${label} within 15s)`)
  return resp
}
const email = `gate-manage-feeds-${stamp}@riverbed.test`
await otpLogin(page, email)

const alphaFolder = (await ctx.request.post(`${BASE}/api/folders`, { data: { name: 'Alpha' } }).then((r) => r.json())).doc
assert(Boolean(alphaFolder?.id), 'Alpha folder created')

const subscribeTo = async (feed) => (await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed } }).then((r) => r.json())).doc
const subA = await subscribeTo(feedA)
const subB = await subscribeTo(feedB)
const subC = await subscribeTo(feedC)
const subD = await subscribeTo(feedD)
// The sidebar now hides fully-read feeds, so the two SIDEBAR-tested feeds need
// unread items for their rows to render (feedC/feedD are exercised in the
// Manage Feeds panel, which lists every subscribed feed regardless of unread).
const addItems = async (feed, n) => {
  for (let i = 0; i < n; i++) {
    await api('POST', '/items', {
      token: adminToken,
      body: { feed, guidHash: `gate-manage-${stamp}-${feed}-${i}`, title: `Item ${i}`, url: `https://gate-manage-${feed}.invalid/${i}`, publishedAt: '2026-05-01T00:00:00.000Z' },
    })
  }
}
await addItems(feedA, 2)
await addItems(feedB, 2)
await addItems(feedC, 2) // feedC is also dragged in the sidebar DnD test
// Two real feeds (distinct URLs so their per-(user,feed) 60s refresh rate
// limits can't collide within this run), one per entry point's refresh test.
// Both adds WAIT for their background job: the refresh tests below are keyed on
// `xkcd.feedId` and `dfFeed.feedId`, and a bare enqueue answers with neither.
const xkcd = await addFeedAndWait(playwrightCall(ctx.request, BASE), 'https://xkcd.com/atom.xml')
const dfFeed = await addFeedAndWait(playwrightCall(ctx.request, BASE), 'https://daringfireball.net')
assert(xkcd?.ok && dfFeed?.ok, `two real feeds subscribed for the refresh tests (${xkcd.status}, ${dfFeed.status})`)
assert(
  Boolean(xkcd.feedId && dfFeed.feedId),
  `and both report a feed id, which the refresh selectors below are built from (${xkcd.feedId}, ${dfFeed.feedId})`,
)

// Entry point 1: sidebar hover management, on /reader
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await sleep(500)

// Management is a context menu (a "..." trigger, sibling of the row, opening
// a portaled dropdown) — not an inline toolbar, so the menu's items are NOT
// scoped under the row in the DOM. Only one menu is open at a time, so an
// unscoped selector for its items is unambiguous once opened.
const openMenu = async (rowSel) => {
  await page.hover(rowSel, { position: { x: 8, y: 8 } })
  await page.click(`${rowSel} ~ [data-testid="feed-row-menu-trigger"]`)
}

// ---- rename (AC 16) ----
const rowA = `[data-testid="feed-row"][data-feed-id="${feedA}"]`
await openMenu(rowA)
await page.click('[data-testid="rename-feed"]')
await page.fill('[data-testid="rename-input"]', 'Renamed via Sidebar')
await page.click('[data-testid="confirm-rename"]')
await sleep(400)
assert(
  (await page.locator(rowA).innerText()).includes('Renamed via Sidebar'),
  'sidebar: feed row shows the new title after rename',
)
const subAAfterRename = await ctx.request.get(`${BASE}/api/subscriptions/${subA.id}`).then((r) => r.json())
assert(subAAfterRename.title === 'Renamed via Sidebar', `sidebar: rename persisted to the subscription (${subAAfterRename.title})`)

// ---- move to folder (AC 16) ----
await openMenu(rowA)
await page.click('[data-testid="move-folder-trigger"]')
await page.click(`[data-testid="move-folder-option"][data-folder-id="${alphaFolder.id}"]`)
await sleep(400)
const subAAfterMove = await ctx.request.get(`${BASE}/api/subscriptions/${subA.id}`).then((r) => r.json())
assert(String(subAAfterMove.folder?.id) === String(alphaFolder.id), `sidebar: move-to-folder persisted (${subAAfterMove.folder?.id})`)
assert(
  (await page.locator(`[data-testid="folder-row"][data-folder-id="${alphaFolder.id}"]`).count()) === 1,
  'sidebar: Alpha folder group now rendered',
)
assert(
  (await page.locator(`[data-testid="folder-group"]:has([data-folder-id="${alphaFolder.id}"]) ${rowA}`).count()) === 1,
  'sidebar: renamed feed now nested under the Alpha folder group',
)

// ---- new folder straight from the move submenu (create + move in one step) ----
await openMenu(rowA)
await page.click('[data-testid="move-folder-trigger"]')
await page.click('[data-testid="move-folder-new"]')
await sleep(200)
await page.fill('[data-testid="new-folder-input"]', 'Created via Menu')
const fieldsOf = (docs) => [...new Set((docs ?? []).flatMap((d) => Object.keys(d ?? {})))].sort().join()
const readerFolders = await waitForResponseOrNull(
  (r) => r.request().method() === 'GET' && new URL(r.url()).pathname === '/api/folders',
  () => page.click('[data-testid="confirm-new-folder"]'),
  'folder list after New folder',
)
const readerFolderFields = fieldsOf((await readerFolders?.json().catch(() => null))?.docs)
assert(readerFolderFields === 'id,name', `sidebar: the reader's folder list comes with names alone (${readerFolderFields})`)
await sleep(500)
const subAAfterNewFolder = await ctx.request.get(`${BASE}/api/subscriptions/${subA.id}?depth=1`).then((r) => r.json())
assert(
  subAAfterNewFolder.folder && typeof subAAfterNewFolder.folder === 'object' && subAAfterNewFolder.folder.name === 'Created via Menu',
  `sidebar: "New folder" from the move menu created the folder and moved the feed (${JSON.stringify(subAAfterNewFolder.folder?.name ?? subAAfterNewFolder.folder)})`,
)
const createdFolderId = subAAfterNewFolder.folder.id

// ---- drag-and-drop: drop a feed onto a folder to move it, onto "All" to
// ungroup. Native HTML5 DnD, so drive it with dispatched drag events (the drop
// reads its payload from a ref set on dragstart). Uses the rendered "Created
// via Menu" folder (holds feedA) as the move target; feedC is ungrouped, so it
// starts under the Unsorted bucket. ----
const dndFeedTo = async (feedId, targetSel) => {
  const row = `[data-testid="feed-row"][data-feed-id="${feedId}"]`
  await page.dispatchEvent(row, 'dragstart')
  await page.dispatchEvent(targetSel, 'dragover')
  await page.dispatchEvent(targetSel, 'drop')
  await page.dispatchEvent(row, 'dragend').catch(() => {})
  await sleep(500)
}
await dndFeedTo(feedC, `[data-testid="folder-row"][data-folder-id="${createdFolderId}"]`)
const subCDrag = await ctx.request.get(`${BASE}/api/subscriptions/${subC.id}?depth=1`).then((r) => r.json())
assert(
  String(subCDrag.folder?.id) === String(createdFolderId),
  `sidebar: dragging a feed onto a folder moved it there (${subCDrag.folder?.name ?? subCDrag.folder})`,
)
await dndFeedTo(feedC, '[data-testid="feed-row-all"]')
const subCUngrouped = await ctx.request.get(`${BASE}/api/subscriptions/${subC.id}?depth=1`).then((r) => r.json())
assert(!subCUngrouped.folder, `sidebar: dragging a feed onto "All" ungrouped it (${JSON.stringify(subCUngrouped.folder)})`)

// ---- refresh (AC 16), against a real feed ----
//
// UPDATED BY PHASE 3. The sidebar's per-feed refresh used to POST
// `/app-feeds/:id/refresh` and block on the fetch; it is now a scoped KICK to
// `/app-feeds/kick-refresh`, so the old URL never appeared, this `waitForResponse`
// hung for its full 30s and then threw — crashing the gate and taking every
// assertion after it (panel refresh, unsubscribe, the in-reader manage view)
// with it, unexercised.
//
// The SCOPE is asserted, not just the status: a kick that dropped the feed id
// would refresh the user's entire subscription list from a menu item that says
// "refresh this feed", and a status-only check could not tell the difference.
const rowXkcd = `[data-testid="feed-row"][data-feed-id="${xkcd.feedId}"]`
await openMenu(rowXkcd)
const refreshResp = await waitForResponseOrNull(
  (r) => r.url().includes('/app-feeds/kick-refresh'),
  () => page.click('[data-testid="refresh-feed-row"]'),
  'sidebar refresh-this-feed',
)
assert(refreshResp !== null, 'sidebar: the refresh-this-feed click produced a kick-refresh request at all')
const refreshJson = refreshResp ? await refreshResp.json().catch(() => null) : null
assert(
  refreshResp?.status() === 200 && refreshJson?.ok,
  `sidebar: refresh-this-feed enqueued a kick (${refreshResp?.status() ?? 'no response'}, ok=${refreshJson?.ok})`,
)
// PARSED DEFENSIVELY, because a throw here is the same crash-not-fail seam the
// `waitForResponseOrNull` work three lines above just closed. A bare
// `JSON.parse` on a malformed or truncated `postData()` capture kills the run
// and leaves ~15 later assertions unexercised, which reads as "nothing else was
// wrong" — and this gate is already on record as having sat silently broken for
// an entire review round. A body that will not parse must FAIL the scope
// assertion below, not end the file.
const kickBody = (() => {
  if (!refreshResp) return {}
  try {
    return JSON.parse(refreshResp.request().postData() ?? '{}')
  } catch {
    return { __unparseable: refreshResp.request().postData() ?? null }
  }
})()
assert(
  kickBody.feed === xkcd.feedId,
  `sidebar: the kick is SCOPED to the row's feed, not the whole subscription list (${JSON.stringify(kickBody)})`,
)

// ---- unsubscribe (AC 16) ----
const rowB = `[data-testid="feed-row"][data-feed-id="${feedB}"]`
// PRESENT FIRST, then gone. Without the before-check this is the row-absent vs
// row-hidden conflation this repo has already shipped five times: the sidebar
// hides any feed at zero unread (see the note at the top of this file), so if
// feedB's items got auto-marked the row vanishes on its own and `count() === 0`
// passes with the unsubscribe a complete no-op. The pair is what discriminates.
assert((await page.locator(rowB).count()) > 0, 'sidebar: feedB IS rendered before the unsubscribe (so its absence below means something)')
await openMenu(rowB)
await page.click('[data-testid="unsubscribe-feed"]')
await sleep(400)
assert((await page.locator(rowB).count()) === 0, 'sidebar: unsubscribed feed row is gone')
const subBGone = await ctx.request.get(`${BASE}/api/subscriptions/${subB.id}`)
assert(subBGone.status() >= 400, `sidebar: subscription B actually deleted (${subBGone.status()})`)

// Entry point 2: the Manage Feeds panel, at /feeds
const panelReads = new Map()
const notePanelRead = (r) => {
  const url = new URL(r.url())
  if (r.request().method() === 'GET') panelReads.set(url.pathname, { query: url.search, body: r.json().catch(() => null) })
}
page.on('response', notePanelRead)
await page.goto(`${BASE}/feeds`, { waitUntil: 'networkidle' })
await sleep(500)
page.off('response', notePanelRead)

// ---- the panel's reads carry what it shows and no more (riverbed#132) ----
const readBody = async (path) => (await panelReads.get(path)?.body) ?? {}
const { docs: subDocs } = await readBody('/api/subscriptions')
const { docs: folderDocs } = await readBody('/api/folders')
const countsRead = await readBody('/app-reader/unread')
assert(fieldsOf(folderDocs) === 'id,name', `panel: a folder comes with its name alone (${fieldsOf(folderDocs)})`)
assert(fieldsOf(subDocs) === 'feed,folder,id,title', `panel: a subscription comes with what its row shows (${fieldsOf(subDocs)})`)
const subFolderFields = fieldsOf(subDocs?.map((s) => s.folder))
assert(subFolderFields === 'id,name', `panel: a subscription's folder comes with its name alone (${subFolderFields})`)
const feedFields = fieldsOf(subDocs?.map((s) => s.feed)).split(',')
assert(
  !['canonicalUrl', 'etag', 'nextDueAt', 'updatedAt'].some((f) => feedFields.includes(f)),
  `panel: a feed comes without its poll record (${feedFields})`,
)
assert(
  Array.isArray(countsRead.folders) && !('items' in countsRead),
  `panel: the counts come without the articles (${panelReads.get('/app-reader/unread')?.query}, keys ${Object.keys(countsRead)})`,
)
const panelText = await page.locator(`[data-testid="sub-row"][data-feed-id="${feedC}"]`).innerText()
assert(
  panelText.startsWith('panel-rename-move\n') && panelText.includes(`gate-manage-feeds-${stamp}-panel-rename-move.invalid/home`),
  `panel: a row shows the feed's own title and its site (${JSON.stringify(panelText.slice(0, 160))})`,
)
const panelCount = await page.locator(`[data-testid="sub-row"][data-feed-id="${feedC}"] [data-testid="feed-unread-count"]`).innerText()
assert(panelCount === '2', `panel: a row shows its unread count (${panelCount})`)

// ---- rename (AC 16) ----
const panelRowC = `[data-testid="sub-row"][data-feed-id="${feedC}"]`
await page.click(`${panelRowC} [data-testid="rename-feed"]`)
await page.fill(`${panelRowC} [data-testid="rename-input"]`, 'Renamed via Panel')
await page.click(`${panelRowC} [data-testid="confirm-rename"]`)
await sleep(400)
assert((await page.locator(panelRowC).innerText()).includes('Renamed via Panel'), 'panel: row shows the new title after rename')
const subCAfterRename = await ctx.request.get(`${BASE}/api/subscriptions/${subC.id}`).then((r) => r.json())
assert(subCAfterRename.title === 'Renamed via Panel', `panel: rename persisted to the subscription (${subCAfterRename.title})`)

// ---- move to folder (AC 16) ----
await page.selectOption(`${panelRowC} [data-testid="move-folder-select"]`, alphaFolder.id)
await sleep(400)
const subCAfterMove = await ctx.request.get(`${BASE}/api/subscriptions/${subC.id}`).then((r) => r.json())
assert(String(subCAfterMove.folder?.id) === String(alphaFolder.id), `panel: move-to-folder persisted (${subCAfterMove.folder?.id})`)
assert(
  (await page.locator('[data-testid="manage-folder-group"]', { hasText: 'Alpha' }).locator(panelRowC).count()) === 1,
  'panel: renamed feed now grouped under Alpha',
)

// ---- refresh (AC 16), against a second real feed (distinct rate-limit bucket) ----
const panelRowDf = `[data-testid="sub-row"][data-feed-id="${dfFeed.feedId}"]`
const panelRefreshResp = await waitForResponseOrNull(
  (r) => r.url().includes(`/app-feeds/${dfFeed.feedId}/refresh`),
  () => page.click(`${panelRowDf} [data-testid="refresh-feed"]`),
  'panel refresh',
)
assert(panelRefreshResp !== null, 'panel: the refresh click produced a refresh request at all')
const panelRefreshJson = panelRefreshResp ? await panelRefreshResp.json().catch(() => null) : null
assert(
  panelRefreshResp?.status() === 200 && panelRefreshJson?.ok,
  `panel: refresh succeeded (${panelRefreshResp?.status() ?? 'no response'}, ok=${panelRefreshJson?.ok})`,
)

// ---- unsubscribe (AC 16) ----
const panelRowD = `[data-testid="sub-row"][data-feed-id="${feedD}"]`
await page.click(`${panelRowD} [data-testid="unsubscribe"]`)
await sleep(400)
assert((await page.locator(panelRowD).count()) === 0, 'panel: unsubscribed row is gone')
const subDGone = await ctx.request.get(`${BASE}/api/subscriptions/${subD.id}`)
assert(subDGone.status() >= 400, `panel: subscription D actually deleted (${subDGone.status()})`)

// Entry point 3: Manage Feeds as an IN-READER main-pane view (Nick 2026-07-22).
// Clicking the sidebar nav must open the panel inside the reader shell — the
// sidebar STAYS (the old <a href="/feeds"> dropped it), and it is NOT a page nav.
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await sleep(500)
await page.click('[data-testid="manage-feeds-link"]')
await sleep(500)
assert(new URL(page.url()).pathname === '/reader', `in-reader: clicking Manage feeds stays on /reader, not a page nav (${page.url()})`)
assert((await page.locator('[data-testid="manage-feeds-panel"]').count()) === 1, 'in-reader: the Manage Feeds panel renders in the main pane')
assert((await page.locator('[data-testid="feed-row-all"]').count()) === 1, 'in-reader: the sidebar stays visible (All row still present)')
assert((await page.getAttribute('[data-testid="manage-feeds-link"]', 'data-active')) === 'true', 'in-reader: the Manage feeds nav item is marked active')
assert((await page.locator('[data-testid="sub-row"]').count()) > 0, 'in-reader: the panel lists the managed feeds')
// The view survives a reload (persisted), and STILL inside the reader shell.
await page.reload({ waitUntil: 'networkidle' })
await sleep(600)
assert((await page.locator('[data-testid="manage-feeds-panel"]').count()) === 1, 'in-reader: Manage Feeds view survives a reload')
assert((await page.locator('[data-testid="feed-row-all"]').count()) === 1, 'in-reader: sidebar still present after reload')

// ---- an edit in the panel, with another feed selected (riverbed#145) ----
// The list read of one feed brings no sidebar, so the sidebar kept the old name, folder
// and feed until the next read of All.
const feedE = await makeFeed('scoped-edit')
const subE = await subscribeTo(feedE)
await addItems(feedE, 3)
await page.goto(`${BASE}/reader?feed=${feedA}`, { waitUntil: 'networkidle' })
await sleep(500)
await page.click('[data-testid="manage-feeds-link"]')
const panelRowE = `[data-testid="sub-row"][data-feed-id="${feedE}"]`
const sideRowE = `[data-testid="feed-row"][data-feed-id="${feedE}"]`
await page.waitForSelector(panelRowE)
const allCount = async () => Number(await page.locator('[data-testid="all-unread-count"]').innerText())
const allBefore = await allCount()
assert((await page.locator(sideRowE).count()) === 1, 'scoped: the sidebar lists the feed before the edits')
await page.click(`${panelRowE} [data-testid="rename-feed"]`)
await page.fill(`${panelRowE} [data-testid="rename-input"]`, 'Renamed over one feed')
await page.click(`${panelRowE} [data-testid="confirm-rename"]`)
await sleep(600)
assert((await page.getAttribute(sideRowE, 'title')) === 'Renamed over one feed', 'scoped: the sidebar shows the new name')
await page.selectOption(`${panelRowE} [data-testid="move-folder-select"]`, alphaFolder.id)
await sleep(600)
assert(
  (await page.locator(`[data-testid="folder-group"]:has([data-folder-id="${alphaFolder.id}"]) ${sideRowE}`).count()) === 1,
  'scoped: the sidebar shows the feed in its new folder',
)
await page.click(`${panelRowE} [data-testid="unsubscribe"]`)
await sleep(600)
assert((await page.locator(sideRowE).count()) === 0, 'scoped: a feed that was left is gone from the sidebar')
assert((await allCount()) === allBefore - 3, `scoped: and its articles from the total (${allBefore} to ${await allCount()})`)
assert((await ctx.request.get(`${BASE}/api/subscriptions/${subE.id}`)).status() >= 400, 'scoped: and the server has it gone')

await browser.close()
// Per-run fixture cleanup (Asana 1217096119540802). Without this every run left
// its feeds, items, subscriptions and user behind: 697 of 816 feeds in the dev
// database were dead `.invalid` fixtures on 2026-08-03, so every poll cycle was
// mostly DNS failures and any timing measured there was noise. Scoped to THIS
// run's stamp so a concurrent lane's fixtures are never touched.
await cleanupRun()

if (failures > 0) {
  console.error(`gate-manage-feeds: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-manage-feeds: all assertions passed')
