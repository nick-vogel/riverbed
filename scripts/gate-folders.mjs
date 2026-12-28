// Reader v2 Phase 2 Step 1 gate: Folders collection CRUD, feed assignment +
// reassignment, delete-keeps-feeds (never deletes the subscription, only
// nulls its folder relationship), and cross-user isolation (AC 14).
import { chromium } from 'playwright'
import { MongoClient } from 'mongodb'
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
await otpLogin(pA, `gate-folders-a-${stamp}@riverbed.test`)

const ctxB = await browser.newContext()
const pB = await ctxB.newPage()
await otpLogin(pB, `gate-folders-b-${stamp}@riverbed.test`)

// ---- create ----
const techRes = await ctxA.request.post(`${BASE}/api/folders`, { data: { name: 'Tech' } })
assert(techRes.status() === 201, `Tech folder created (${techRes.status()})`)
const tech = (await techRes.json()).doc

// ---- rename ----
const renameRes = await ctxA.request.patch(`${BASE}/api/folders/${tech.id}`, { data: { name: 'Technology' } })
assert(renameRes.status() === 200, `Tech renamed (${renameRes.status()})`)
const renamed = await ctxA.request.get(`${BASE}/api/folders/${tech.id}`).then((r) => r.json())
assert(renamed?.name === 'Technology', `rename persisted (${renamed?.name})`)

// ---- assign a feed ----
// The add is a background job now, so this waits for the `feed-adds` doc to
// reach a terminal status before reading a subscription id off it. Without the
// wait every `/api/subscriptions/${added.subscriptionId}` below is a request to
// `/api/subscriptions/undefined`.
const added = await addFeedAndWait(playwrightCall(ctxA.request, BASE), 'https://xkcd.com/atom.xml')
assert(added.ok, `A subscribed to xkcd (${added.status}${added.error ? `: ${added.error}` : ''})`)
assert(Boolean(added.subscriptionId), 'and the finished add reports the subscription it created')
await ctxA.request.patch(`${BASE}/api/subscriptions/${added.subscriptionId}`, { data: { folder: tech.id } })
// GET /api/subscriptions/:id populates relationships to depth 1 by default,
// so `folder` comes back as the full Folder doc, not the bare id.
let sub = (await ctxA.request.get(`${BASE}/api/subscriptions/${added.subscriptionId}`).then((r) => r.json()))
assert(String(sub.folder?.id) === String(tech.id), `feed assigned to Technology (${sub.folder?.id})`)

// ---- reassign to a second folder ----
const newsRes = await ctxA.request.post(`${BASE}/api/folders`, { data: { name: 'News' } })
const news = (await newsRes.json()).doc
await ctxA.request.patch(`${BASE}/api/subscriptions/${added.subscriptionId}`, { data: { folder: news.id } })
sub = await ctxA.request.get(`${BASE}/api/subscriptions/${added.subscriptionId}`).then((r) => r.json())
assert(String(sub.folder?.id) === String(news.id), `feed reassigned to News (${sub.folder?.id})`)

// ---- delete never deletes feeds: it nulls the subscription's folder ----
const deleteRes = await ctxA.request.delete(`${BASE}/api/folders/${news.id}`)
assert(deleteRes.status() === 200, `News folder deleted (${deleteRes.status()})`)
sub = await ctxA.request.get(`${BASE}/api/subscriptions/${added.subscriptionId}`).then((r) => r.json())
assert(sub && sub.id, 'the subscription itself SURVIVES the folder delete')
assert(!sub.folder, `deleted folder's feed returns to ungrouped (folder=${JSON.stringify(sub.folder)})`)
const deletedFolderRes = await ctxA.request.get(`${BASE}/api/folders/${news.id}`)
assert(deletedFolderRes.status() === 404, `the Folder doc itself is actually gone (${deletedFolderRes.status()})`)

// ---- cross-user isolation: B cannot see or mutate A's folder ----
const privateRes = await ctxA.request.post(`${BASE}/api/folders`, { data: { name: 'Private' } })
const privateFolder = (await privateRes.json()).doc
const bGet = await ctxB.request.get(`${BASE}/api/folders/${privateFolder.id}`)
assert(bGet.status() >= 400, `B cannot read A's folder by id (${bGet.status()})`)
// B gets a folder too, so an error body or an empty list cannot read as privacy.
const bOwnRes = await ctxB.request.post(`${BASE}/api/folders`, { data: { name: 'B own' } })
const bOwn = (await bOwnRes.json()).doc
const bList = await ctxB.request.get(`${BASE}/api/folders?limit=100`).then((r) => r.json())
const bListed = (bList.docs ?? []).map((d) => String(d.id))
assert(
  bListed.length === 1 && bListed[0] === String(bOwn?.id),
  `B's folder list holds B's own folder and nothing of A's (${bListed.length} listed)`,
)
const bPatch = await ctxB.request.patch(`${BASE}/api/folders/${privateFolder.id}`, { data: { name: 'Hijacked' } })
assert(bPatch.status() >= 400, `B cannot rename A's folder (${bPatch.status()})`)
const bDelete = await ctxB.request.delete(`${BASE}/api/folders/${privateFolder.id}`)
assert(bDelete.status() >= 400, `B cannot delete A's folder (${bDelete.status()})`)
const stillThere = await ctxA.request.get(`${BASE}/api/folders/${privateFolder.id}`)
assert(stillThere.status() === 200, "A's folder is unaffected by B's attempts")

await browser.close()
if (failures > 0) {
  console.error(`gate-folders: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-folders: all assertions passed')
