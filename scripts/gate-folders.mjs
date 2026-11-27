// Reader v2 Phase 2 Step 1 gate: Folders collection CRUD, feed assignment +
// reassignment, delete-keeps-feeds (never deletes the subscription, only
// nulls its folder relationship), cross-user isolation (AC 14), and the
// migrate-folders.mjs backfill (empty/whitespace text -> ungrouped, never a
// ""-named Folder; idempotent on a second run).
import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import { MongoClient, ObjectId } from 'mongodb'
import { addFeedAndWait, playwrightCall } from './lib/feed-add.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { runFromRepoRoot } from './lib/repo-root.mjs'

// Run in THIS checkout, whatever directory the caller is standing in. Must come
// before any relative path or spawned child. See lib/repo-root.mjs.
runFromRepoRoot()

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
const meA = await ctxA.request.get(`${BASE}/api/users/me`).then((r) => r.json())
const userIdA = String(meA?.user?.id)
assert(Boolean(userIdA) && userIdA !== 'undefined', 'user A id resolved')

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
const bList = await ctxB.request.get(`${BASE}/api/folders?limit=100`).then((r) => r.json())
assert(!bList.docs?.some((d) => String(d.id) === String(privateFolder.id)), "A's folder does not appear in B's folder list")
const bPatch = await ctxB.request.patch(`${BASE}/api/folders/${privateFolder.id}`, { data: { name: 'Hijacked' } })
assert(bPatch.status() >= 400, `B cannot rename A's folder (${bPatch.status()})`)
const bDelete = await ctxB.request.delete(`${BASE}/api/folders/${privateFolder.id}`)
assert(bDelete.status() >= 400, `B cannot delete A's folder (${bDelete.status()})`)
const stillThere = await ctxA.request.get(`${BASE}/api/folders/${privateFolder.id}`)
assert(stillThere.status() === 200, "A's folder is unaffected by B's attempts")

// ---- migration: text folder -> relationship; empty/whitespace -> ungrouped; idempotent ----
const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()
const feedsCol = db.collection('feeds')
const subsCol = db.collection('subscriptions')
const foldersCol = db.collection('folders')

const legacyFeedId = (
  await feedsCol.insertOne({
    url: `https://gate-folders-legacy-${stamp}.invalid/feed`,
    canonicalUrl: `gate-folders-legacy-${stamp}.invalid/feed`,
    title: 'Legacy Migration Feed',
    createdAt: new Date(),
    updatedAt: new Date(),
  })
).insertedId
const legacySubId = (
  await subsCol.insertOne({
    user: new ObjectId(userIdA),
    feed: legacyFeedId,
    folder: 'LegacyFolder',
    createdAt: new Date(),
    updatedAt: new Date(),
  })
).insertedId

const blankFeedId = (
  await feedsCol.insertOne({
    url: `https://gate-folders-blank-${stamp}.invalid/feed`,
    canonicalUrl: `gate-folders-blank-${stamp}.invalid/feed`,
    title: 'Blank Folder Feed',
    createdAt: new Date(),
    updatedAt: new Date(),
  })
).insertedId
const blankSubId = (
  await subsCol.insertOne({
    user: new ObjectId(userIdA),
    feed: blankFeedId,
    folder: '   ',
    createdAt: new Date(),
    updatedAt: new Date(),
  })
).insertedId

execFileSync('node', ['scripts/migrate-folders.mjs'], { stdio: 'inherit' })

const legacySubAfter = await subsCol.findOne({ _id: legacySubId })
assert(legacySubAfter?.folder instanceof ObjectId, 'legacy text-folder subscription repointed to an ObjectId relationship')
const legacyFolderDoc = await foldersCol.findOne({ _id: legacySubAfter.folder })
assert(legacyFolderDoc?.name === 'LegacyFolder', `migrated Folder doc has the right name (${legacyFolderDoc?.name})`)
assert(String(legacyFolderDoc?.user) === userIdA, 'migrated Folder doc is owned by the right user')

const blankSubAfter = await subsCol.findOne({ _id: blankSubId })
assert(blankSubAfter?.folder === null, 'whitespace-only folder text migrates to ungrouped (null)')
const emptyFolderExists = await foldersCol.findOne({ user: new ObjectId(userIdA), name: '' })
assert(!emptyFolderExists, 'no ""-named Folder was created for the whitespace fixture')

const secondRun = execFileSync('node', ['scripts/migrate-folders.mjs'], { encoding: 'utf8' })
assert(/: 0 subscription\(s\) with a text folder found/.test(secondRun), 'second migration run finds zero candidates (idempotent)')

await mongo.close()
await browser.close()
if (failures > 0) {
  console.error(`gate-folders: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-folders: all assertions passed')
