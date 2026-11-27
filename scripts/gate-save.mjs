// Phase 5 Step 2 gate: save-with-required-why (AC 21), the triage-keep half
// of AC 16 (save removes the item from the unread view AND clears any pin),
// and Saves idempotency (unique (user, item) index; a second save updates
// rather than duplicates, never resurrecting an acked entry to pending).
import { chromium } from 'playwright'
import { MongoClient, ObjectId } from 'mongodb'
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
  console.error('gate-save: cannot bootstrap admin')
  process.exit(1)
}

{
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
}

const stamp = Date.now()

const feedRes = await api('POST', '/feeds', {
  token: adminToken,
  body: {
    canonicalUrl: `gate-save-${stamp}.invalid/feed`,
    url: `https://gate-save-${stamp}.invalid/feed`,
    title: 'Gate Save Outlet',
  },
})
const feedId = feedRes.json?.doc?.id
const itemRes = await api('POST', '/items', {
  token: adminToken,
  body: {
    feed: feedId,
    guidHash: `gate-save-${stamp}`,
    title: 'The Gate Save Article',
    url: 'https://gate-save.invalid/article',
    summary: 'A fixture article for the save gate.',
    publishedAt: '2026-01-02T00:00:00.000Z',
  },
})
const itemId = itemRes.json?.doc?.id
precondition(Boolean(feedId) && Boolean(itemId), 'admin fixture feed + item created')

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
const ctx = await browser.newContext()
const page = await ctx.newPage()
await otpLogin(page, `gate-save-${stamp}@riverbed.test`)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })

// Empty why is rejected before any write.
const empty = await ctx.request.post(`${BASE}/app-save`, { data: { itemId, why: '   ' } })
assert(empty.status() === 400, `empty why rejected (${empty.status()})`)
const statesAfterEmpty = await ctx.request.get(`${BASE}/api/item-states?limit=200`).then((r) => r.json())
assert(!statesAfterEmpty.docs.some((d) => String(typeof d.item === 'object' ? d.item.id : d.item) === String(itemId)), 'empty why created no item-states row')

// A fresh save: exactly one item-states row (read, unpinned) and one Saves
// row (ackedAt null, markdown carries title/URL/source-date/why).
const saveRes = await ctx.request.post(`${BASE}/app-save`, { data: { itemId, why: 'This is why it matters.' } })
const saveJson = await saveRes.json()
assert(saveRes.status() === 200 && saveJson.ok, `save succeeded (${saveRes.status()})`)
assert(Boolean(saveJson.state?.readAt), 'save sets readAt, same as an explicit mark-read')

const statesAfterSave = await ctx.request.get(`${BASE}/api/item-states?limit=200`).then((r) => r.json())
const stateRows = statesAfterSave.docs.filter((d) => String(typeof d.item === 'object' ? d.item.id : d.item) === String(itemId))
assert(stateRows.length === 1, `exactly one item-states row for this item (${stateRows.length})`)

const savesAfterSave = await ctx.request.get(`${BASE}/api/saves?limit=200`).then((r) => r.json())
const saveRows = savesAfterSave.docs.filter((d) => String(typeof d.item === 'object' ? d.item.id : d.item) === String(itemId))
assert(saveRows.length === 1, `exactly one saves row for this item (${saveRows.length})`)
const saveDoc = saveRows[0]
assert(!saveDoc.ackedAt, 'fresh save has ackedAt null (pending)')
// The HEADER BLOCK, key by key — not merely "the values appear somewhere".
// The old form of this assertion checked only that title/URL/source/why were
// present, which the pre-capture-format render also satisfied, so it passed
// green with this whole feature broken.
const md = saveDoc.renderedMarkdown ?? ''
assert(md.startsWith('title: The Gate Save Article\n'), 'renderedMarkdown opens with the title: header line')
assert(md.includes('\nurl: https://gate-save.invalid/article\n'), 'header carries the url: line')
assert(md.includes('\nsource: Gate Save Outlet\n'), 'header carries the source: line')
assert(md.includes('\npublished: 2026-01-02\n'), 'header carries the published: line')
assert(md.includes('\nwhy: This is why it matters.\n'), 'header carries the why: line')
assert(!/\{\{\s*[a-zA-Z]+\s*\}\}/.test(md), 'no unsubstituted tokens survive into the capture')
// This fixture's URL is `.invalid`, so the fetch genuinely fails. Assert that
// path DELIBERATELY rather than tripping over it: the capture must say so
// rather than silently claiming the article is present.
assert(md.includes('\nextraction: failed\n'), 'header reports extraction: failed for an unreachable URL, honestly')
assert(
  !md.includes('extraction: ok'),
  'a failed extraction never reports ok (the state that would lie to a template author)',
)
assert(Boolean(saveDoc.suggestedFilename), `suggestedFilename rendered (${saveDoc.suggestedFilename})`)

// AC 16 triage-keep half: the item leaves the unread flat list.
const unread = await ctx.request.get(`${BASE}/app-reader/unread`).then((r) => r.json())
assert(!unread.items.some((i) => i.id === itemId), 'saved item excluded from the unread flat list')

// Idempotency: a rapid second save (double-click simulation) produces
// exactly one saves row, not two.
await Promise.all([
  ctx.request.post(`${BASE}/app-save`, { data: { itemId, why: 'Double click attempt A' } }),
  ctx.request.post(`${BASE}/app-save`, { data: { itemId, why: 'Double click attempt B' } }),
])
const savesAfterDouble = await ctx.request.get(`${BASE}/api/saves?limit=200`).then((r) => r.json())
const doubleRows = savesAfterDouble.docs.filter((d) => String(typeof d.item === 'object' ? d.item.id : d.item) === String(itemId))
assert(doubleRows.length === 1, `double-submit still produces exactly one saves row (${doubleRows.length})`)

// Simulate a bridge client having already acked this entry, then save again
// (an edit) — renderedMarkdown updates, ackedAt is left untouched (not
// resurrected to pending).
const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()
const ackedAt = new Date().toISOString()
await db.collection('saves').updateOne({ _id: new ObjectId(doubleRows[0].id) }, { $set: { ackedAt } })

const editRes = await ctx.request.post(`${BASE}/app-save`, { data: { itemId, why: 'Edited after ack.' } })
assert((await editRes.json()).ok, 'editing an already-acked save still succeeds')
const savedAfterEdit = await db.collection('saves').findOne({ _id: new ObjectId(doubleRows[0].id) })
assert(savedAfterEdit.renderedMarkdown.includes('Edited after ack.'), 'renderedMarkdown updated by the edit')
assert(new Date(savedAfterEdit.ackedAt).getTime() === new Date(ackedAt).getTime(), 'ackedAt left untouched by the edit — not resurrected to pending')

// AC 23 regression: a broken template must fall back AND the user must
// visibly see that it fell back — not just have the save silently succeed
// as if their custom template rendered (Phase 5 code review finding).
await ctx.request.post(`${BASE}/api/capture-templates`, { data: { body: '{{bogus}}', filenamePattern: 'YYYY-capture.md' } })

const itemRes2 = await api('POST', '/items', {
  token: adminToken,
  body: {
    feed: feedId,
    guidHash: `gate-save-broken-${stamp}`,
    title: 'A second gate-save article',
    url: 'https://gate-save.invalid/second-article',
    summary: 'A second fixture article, for the broken-template case.',
    publishedAt: '2026-01-03T00:00:00.000Z',
  },
})
const itemId2 = itemRes2.json?.doc?.id
precondition(Boolean(itemId2), 'second fixture item created for the broken-template case')

const brokenSaveRes = await ctx.request.post(`${BASE}/app-save`, { data: { itemId: itemId2, why: 'Saved with a broken template.' } })
const brokenSaveJson = await brokenSaveRes.json()
assert(brokenSaveJson.ok && brokenSaveJson.save?.usedFallbackTemplate === true, 'API response flags usedFallbackTemplate when the custom template is broken')

// A THIRD fixture item, untouched, for the UI-driven check below — item2 is
// already saved (and gone from the unread view) by the API call above.
const itemRes3 = await api('POST', '/items', {
  token: adminToken,
  body: {
    feed: feedId,
    guidHash: `gate-save-broken-ui-${stamp}`,
    title: 'A third gate-save article',
    url: 'https://gate-save.invalid/third-article',
    summary: 'A third fixture article, for the UI-driven broken-template check.',
    publishedAt: '2026-01-04T00:00:00.000Z',
  },
})
const itemId3 = itemRes3.json?.doc?.id
precondition(Boolean(itemId3), 'third fixture item created for the UI-driven broken-template case')

// A FOURTH item, for the reader-v4 Enter-to-submit check on the why-input.
const itemId4 = (await api('POST', '/items', {
  token: adminToken,
  body: { feed: feedId, guidHash: `gate-save-enter-${stamp}`, title: 'A fourth gate-save article', url: 'https://gate-save.invalid/fourth-article', summary: 'A fourth fixture article, for the Enter-to-submit check.', publishedAt: '2026-01-05T00:00:00.000Z' },
})).json?.doc?.id
precondition(Boolean(itemId4), 'fourth fixture item created for the Enter-to-submit case')

// Drive the actual UI to confirm the warning banner renders, not just the API field.
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await page.click('[data-testid="feed-row-all"]')
await sleep(300)
const feedRowSel = `[data-testid="feed-row"][data-feed-id="${feedId}"]`
// Left edge, not default center: Step 4's hover-management cluster (AC 16)
// sits over the row's right side.
await page.click(feedRowSel, { position: { x: 8, y: 8 } })
await sleep(300)
const secondItemLocator = page.locator(`[data-testid="unread-item"][data-item-id="${itemId3}"]`)
// ⚠ Hover the row before clicking a per-row action. The reader reveals those
// actions on hover (the Feedly/Gmail pattern), so until the pointer is on the row
// the row's summary paragraph sits over the save button and the click times out.
//
// This gate was CRASHING here, not failing — an unguarded Playwright click throws,
// which ends the run and leaves every assertion below unexercised while the output
// reads as "26 ok, nothing wrong". Confirmed PRE-EXISTING on 2026-08-03 by running
// this gate against the unmodified branch point in the second checkout: it fails
// there identically, so it is not a v1.5 phase 5 regression.
await secondItemLocator.hover()
await secondItemLocator.locator('[data-testid="save"]').click()
await sleep(200)
await secondItemLocator.locator('[data-testid="why-input"]').fill('Saved with a broken template, via the UI.')
await secondItemLocator.locator('[data-testid="confirm-save"]').click()
await sleep(400)
const warningVisible = await page.locator('[data-testid="template-fallback-warning"]').isVisible().catch(() => false)
assert(warningVisible, 'the fallback-template warning banner is visible after a save that fell back (AC 23)')

// ---------- reader-v4: Enter on the why-input submits the save ----------
const enterItem = page.locator(`[data-testid="unread-item"][data-item-id="${itemId4}"]`)
await enterItem.hover()
await enterItem.locator('[data-testid="save"]').click()
await sleep(200)
await enterItem.locator('[data-testid="why-input"]').fill('Saved by pressing Enter.')
await enterItem.locator('[data-testid="why-input"]').press('Enter')
await sleep(500)
const savesAfterEnter = await ctx.request.get(`${BASE}/api/saves?where[item][equals]=${itemId4}&depth=0`).then((r) => r.json())
assert((savesAfterEnter?.docs?.length ?? 0) === 1, '(reader-v4) Enter on the why-input created the save')
assert((await page.locator(`[data-testid="unread-item"][data-item-id="${itemId4}"] [data-testid="save-prompt"]`).count()) === 0, '(reader-v4) the save prompt closed after Enter')

// Phase 2 step 6: extraction at save, the guarded cache write, the
// `saves.item` write constraint, and truncation of the stored snapshot.

// Restore a sane template first — the AC 23 block above deliberately leaves a
// BROKEN one in place, and everything below asserts on rendered body content.
const setTemplate = async (body, filenamePattern = 'YYYY-MM-DD-capture.md') => {
  const existing = (await ctx.request.get(`${BASE}/api/capture-templates?limit=1`).then((r) => r.json()))?.docs?.[0]
  const data = { body, filenamePattern }
  if (existing?.id) await ctx.request.patch(`${BASE}/api/capture-templates/${existing.id}`, { data })
  else await ctx.request.post(`${BASE}/api/capture-templates`, { data })
}
await setTemplate('title: {{title}}\nextraction: {{extraction}}\nwhy: {{why}}\n\n{{content}}\n')

const mkItem = async (guid, url) =>
  (
    await api('POST', '/items', {
      token: adminToken,
      body: {
        feed: feedId,
        guidHash: `${guid}-${stamp}`,
        title: `Fixture ${guid}`,
        url,
        summary: 'Fixture summary.',
        publishedAt: '2026-02-01T00:00:00.000Z',
        extractionStatus: 'none',
      },
    })
  ).json?.doc?.id

const saveOf = async (id) =>
  (await ctx.request.get(`${BASE}/api/saves?where[item][equals]=${id}&depth=0`).then((r) => r.json()))?.docs?.[0]

// ---- extraction happens at save, and is cached on the item ----
//
// NETWORK-DEPENDENT, following the precedent gate-extraction.mjs already sets
// (it fetches en.wikipedia.org). The dev SSRF guard rejects 127.0.0.0/8, so a
// locally-served fixture was unreachable by the app and a real URL was the only
// way to exercise a real fetch.
//
// Phase 5 added a loopback-ONLY escape hatch to `isForbiddenIp`, gated on BOTH
// `ALLOW_LOOPBACK_FETCH=1` AND a non-production NODE_ENV (see gate-refresh.mjs),
// so a local fixture IS reachable now for a gate that opts into it. Left on the
// live URL here on purpose: this assertion is about the extraction pipeline, not
// about feed fetching, and switching it would make the gate depend on a dev-server
// env var for no gain.
const reachableId = await mkItem('gate-save-extract', 'https://en.wikipedia.org/wiki/RSS')
const tExtract = Date.now()
const extractRes = await ctx.request.post(`${BASE}/app-save`, { data: { itemId: reachableId, why: 'Saved to exercise extraction.' } })
const extractElapsed = Date.now() - tExtract
assert(extractRes.status() === 200, `save of an unopened item with a reachable URL returns 200 (${extractRes.status()})`)

const itemAfterExtract = await db.collection('items').findOne({ _id: new ObjectId(reachableId) })
assert(itemAfterExtract?.extractionStatus === 'ok', `the save populated items.extractionStatus (${itemAfterExtract?.extractionStatus})`)
assert(
  typeof itemAfterExtract?.extractedHtml === 'string' && itemAfterExtract.extractedHtml.length > 200,
  `the save populated items.extractedHtml (${itemAfterExtract?.extractedHtml?.length ?? 0} chars)`,
)
const extractSave = await saveOf(reachableId)
assert(extractSave?.renderedMarkdown?.includes('extraction: ok'), 'the capture reports extraction: ok')
assert(
  (extractSave?.renderedMarkdown?.length ?? 0) > 2000,
  `the capture body carries real article prose (${extractSave?.renderedMarkdown?.length ?? 0} chars)`,
)

// ---- a URL that cannot be fetched: 200, within budget, failure cached ----
const unreachableId = await mkItem('gate-save-unreachable', 'https://gate-save.invalid/never-resolves')
const tFail = Date.now()
const failRes = await ctx.request.post(`${BASE}/app-save`, { data: { itemId: unreachableId, why: 'Saved despite a dead URL.' } })
const failElapsed = Date.now() - tFail
assert(failRes.status() === 200, `a save whose URL cannot be fetched still returns 200 (${failRes.status()})`)
// The bound is 5s on the extraction attempt; allow generous room for the rest
// of the request. What this rules out is the ~42s worst case a per-hop fetch
// timeout permits.
assert(failElapsed < 20_000, `the failing save returned within the budget (${failElapsed}ms)`)
const itemAfterFail = await db.collection('items').findOne({ _id: new ObjectId(unreachableId) })
assert(itemAfterFail?.extractionStatus === 'failed', 'the failure is cached on the item, so a later read does not retry it')

// ---- the write constraint on saves.item ----
//
// This is what makes GET /app-outbox's overrideAccess item read sound: without
// it anyone could point a save at an item from a feed they never subscribed to
// and read its full extracted content out of the outbox.
const otherFeedId = (
  await api('POST', '/feeds', {
    token: adminToken,
    body: { canonicalUrl: `gate-save-foreign-${stamp}.invalid/feed`, url: `https://gate-save-foreign-${stamp}.invalid/feed`, title: 'Never Subscribed Outlet' },
  })
).json?.doc?.id
const mkForeign = async (n) =>
  (
    await api('POST', '/items', {
      token: adminToken,
      body: { feed: otherFeedId, guidHash: `gate-save-foreign-${n}-${stamp}`, title: `A foreign article ${n}`, url: `https://gate-save-foreign.invalid/${n}`, summary: 'x', publishedAt: '2026-02-02T00:00:00.000Z' },
    })
  ).json?.doc?.id

const foreignItemId = await mkForeign('create')
// A SECOND foreign item, used only by the re-pointing check below and never
// planted. Sharing one item across both checks makes the update half
// undiscriminating: with the constraint removed the create half SUCCEEDS,
// which leaves a (user, item) row that then makes the unique index reject the
// re-point with a 400 — so the assertion passes for the wrong reason and the
// gate reports the constraint working while it is entirely absent. Found by
// mutation-testing this gate, not by reading it.
const foreignItemId2 = await mkForeign('repoint')
precondition(Boolean(foreignItemId) && Boolean(foreignItemId2), 'fixture items on a never-subscribed feed created')

const plant = await ctx.request.post(`${BASE}/api/saves`, { data: { item: foreignItemId, why: 'planted' } })
assert(plant.status() >= 400, `POST /api/saves naming an item from a never-subscribed feed is rejected (${plant.status()})`)
assert(
  (await db.collection('saves').countDocuments({ item: new ObjectId(foreignItemId) })) === 0,
  'no saves row was written for the foreign item',
)

// Re-pointing an EXISTING row is the half a create-only guard would miss.
const ownSave = await saveOf(unreachableId)
const repoint = await ctx.request.patch(`${BASE}/api/saves/${ownSave.id}`, { data: { item: foreignItemId2 } })
assert(repoint.status() >= 400, `PATCH /api/saves/:id re-pointing item to an unreadable id is rejected (${repoint.status()})`)
const afterRepoint = await db.collection('saves').findOne({ _id: new ObjectId(ownSave.id) })
assert(String(afterRepoint.item) === String(unreachableId), 'the save still points at its original item')

// ...while an update that OMITS item must still work, or ack breaks.
const patchNoItem = await ctx.request.patch(`${BASE}/api/saves/${ownSave.id}`, { data: { why: 'edited without touching item' } })
assert(patchNoItem.status() === 200, `PATCH /api/saves/:id omitting item still succeeds (${patchNoItem.status()})`)
assert(
  (await db.collection('saves').findOne({ _id: new ObjectId(ownSave.id) })).why === 'edited without touching item',
  'the item-less PATCH actually applied',
)

// A PATCH re-stating the SAME item is not a re-pointing and must pass.
const patchSameItem = await ctx.request.patch(`${BASE}/api/saves/${ownSave.id}`, { data: { item: unreachableId, why: 'same item restated' } })
assert(patchSameItem.status() === 200, `PATCH re-stating the same item still succeeds (${patchSameItem.status()})`)

// ---- over-cap: truncation, and the cache write that must not fail the save ----
//
// One real fixture covers both. Measured 2026-07-25: this page extracts to
// ~1,340,000 chars of HTML — genuinely OVER items.extractedHtml's 1,000,000
// cap, so the cache write really does throw — and converts to ~777,000 chars
// of markdown, so a template naming {{content}} twice renders past
// saves.renderedMarkdown's cap and would 500 the save without truncation.
const CAP = 1_000_000
await setTemplate('title: {{title}}\n\n{{content}}\n\n{{content}}\n')
const hugeId = await mkItem('gate-save-huge', 'https://en.wikipedia.org/wiki/List_of_Latin_phrases_(full)')
const hugeRes = await ctx.request.post(`${BASE}/app-save`, { data: { itemId: hugeId, why: 'An article larger than both caps.' } })
assert(hugeRes.status() === 200, `an over-cap article still saves: HTTP 200 (${hugeRes.status()})`)

const hugeSave = await saveOf(hugeId)
const hugeItem = await db.collection('items').findOne({ _id: new ObjectId(hugeId) })
const hugeLen = hugeSave?.renderedMarkdown?.length ?? 0

// Anti-vacuity: the fixture must be genuinely over BOTH caps, or the two
// assertions below pass against a small article that never exercised either
// guard. An untruncated render of this fixture is ~1.55M, so anything at or
// just under the cap proves truncation actually fired.
assert(hugeLen > CAP * 0.9, `the over-cap fixture really is large (${hugeLen} chars stored)`)

// truncation: within the cap, and carrying the marker.
assert(hugeLen <= CAP, `stored renderedMarkdown is within the cap (${hugeLen} <= ${CAP})`)
assert(
  hugeSave?.renderedMarkdown?.includes('[Truncated. Full article at'),
  'the truncated capture carries the truncation marker pointing at the source',
)

// The extraction is CACHED, clamped to what the item field can hold.
//
// This assertion previously required the opposite ("NOT cached, 0 chars"),
// encoding the behavior a review found to be a real defect: an unstored
// over-cap extraction leaves the item at `extractionStatus: 'none'`, so every
// later outbox poll re-renders the entry from the item, finds no article, and
// serves a header-only capture claiming extraction was never attempted —
// permanently, since re-extracting yields the same over-cap result. Clamping
// keeps the article and keeps the entry self-healing.
assert(
  hugeItem?.extractionStatus === 'ok',
  `the over-cap extraction is recorded honestly as ok (${hugeItem?.extractionStatus})`,
)
assert(
  (hugeItem?.extractedHtml?.length ?? 0) > 1000 && (hugeItem?.extractedHtml?.length ?? 0) <= 1_000_000,
  `the over-cap extraction IS cached, clamped within the item cap (${hugeItem?.extractedHtml?.length ?? 0} chars)`,
)
assert(
  hugeItem?.extractedHtml?.includes('[Truncated. Full article at'),
  'the clamped HTML degrades visibly, carrying a marker naming the source',
)

console.log(
  `\n  [timing] extraction save ${extractElapsed}ms · failing-URL save ${failElapsed}ms · ` +
    `over-cap: ${hugeItem?.extractedHtml?.length ?? 0} chars cached, ${hugeLen} chars stored`,
)

await mongo.close()
await browser.close()
if (failures > 0) {
  console.error(`gate-save: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-save: all assertions passed')
