// Phase 3 Step 4 gate: folder edit persists via the API (AC 11 — folder
// assignment is now a relationship, edited from the Step 5 add-feed/Manage
// Feeds picker rather than the retired /feeds folder-input, so this gate
// drives the API directly); unsubscribe mechanics — subscriber A drops the
// feed, A's saves survive, B unaffected (AC 31 mechanics half).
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

const otpLoginPage = async (page, email) => {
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

// A subscribes via the UI (xkcd is already a shared feed → fast reuse).
const ctxA = await browser.newContext()
const pA = await ctxA.newPage()
await otpLoginPage(pA, `gate-subs-a-${stamp}@riverbed.test`)
// `addFeedAndWait`, not a bare POST: the endpoint now answers `{ ok, addId }` as
// soon as the row exists and the subscription arrives later, from the job. The
// helper drains that job and hands back the ids this gate asserts on.
const added = await addFeedAndWait(playwrightCall(ctxA.request, BASE), 'https://xkcd.com/atom.xml')
assert(added.ok, `A subscribed to the shared feed (${added.status}${added.error ? `: ${added.error}` : ''})`)

const ctxB = await browser.newContext()
const pB = await ctxB.newPage()
await otpLoginPage(pB, `gate-subs-b-${stamp}@riverbed.test`)
const addB = await addFeedAndWait(playwrightCall(ctxB.request, BASE), 'https://xkcd.com/atom.xml')
// ⚠ THE `Boolean(added.feedId)` CONJUNCT IS NOT DECORATION. Without it this
// assertion is `undefined === undefined` the moment either side stops carrying a
// feed id, which is exactly what happened when the add became a background job:
// both sides read a field the new response no longer had, the comparison went
// permanently true, and the dedupe property stopped being tested while the gate
// still reported a pass. Requiring a REAL id makes that failure loud instead.
assert(
  addB.ok && Boolean(added.feedId) && addB.feedId === added.feedId,
  `B subscribed to the SAME shared feed doc (${added.feedId} vs ${addB.feedId})`,
)
assert(addB.reused === true, 'and the second subscribe REUSED the feed row rather than minting a second one')

// AC 11: folder edit persists (API-driven — folder is a relationship, no
// per-subscription mode any more).
const folderRes = await ctxA.request.post(`${BASE}/api/folders`, { data: { name: 'Comics' } })
assert(folderRes.status() === 201, `Comics folder created (${folderRes.status()})`)
const comicsFolder = (await folderRes.json()).doc
await ctxA.request.patch(`${BASE}/api/subscriptions/${added.subscriptionId}`, { data: { folder: comicsFolder.id } })
// The list endpoint populates relationships to depth 1 by default, so
// `folder` comes back as the full Folder doc, not the bare id.
const subA = (await ctxA.request.get(`${BASE}/api/subscriptions?limit=10`).then((r) => r.json())).docs[0]
assert(String(subA.folder?.id) === String(comicsFolder.id), `folder edit persisted (${subA.folder?.id})`)

// A saves an item from the feed (needed to prove saves survive unsubscribe).
const items = await ctxA.request.get(`${BASE}/api/items?limit=1`).then((r) => r.json())
assert(items.docs.length > 0, 'A can read items of the subscribed feed')
const save = await (
  await ctxA.request.post(`${BASE}/api/saves`, {
    data: { item: items.docs[0].id, why: 'gate-subs survival test' },
  })
).json()
assert(Boolean(save.doc?.id), 'A created a save with a why-line')

await pA.goto(`${BASE}/feeds`, { waitUntil: 'networkidle' })
await pA.click('[data-testid="unsubscribe"]')
await sleep(800)
const subsAfter = await ctxA.request.get(`${BASE}/api/subscriptions?limit=10`).then((r) => r.json())
assert(subsAfter.docs.length === 0, "A's subscription list is empty after unsubscribe")
const savesAfter = await ctxA.request.get(`${BASE}/api/saves?limit=10`).then((r) => r.json())
assert(savesAfter.docs.some((d) => String(d.id) === String(save.doc.id)), "A's save SURVIVES the unsubscribe")
const bSubs = await ctxB.request.get(`${BASE}/api/subscriptions?limit=10`).then((r) => r.json())
assert(bSubs.docs.length === 1, 'B still subscribed and unaffected')

await browser.close()
if (failures > 0) {
  console.error(`gate-subs: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-subs: all assertions passed')
