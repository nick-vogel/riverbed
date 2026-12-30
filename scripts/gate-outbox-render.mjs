// Phase 2 step 8 gate: GET /app-outbox renders each pending entry's BODY at
// READ time while serving the stored suggestedFilename unchanged, reads the
// items and feeds it needs through the access exception without widening
// canReadItem/canReadFeed, bounds both the page and the fan-out, and falls
// back to the stored snapshot when an item cannot be loaded.
//
// ⚠ REQUIRES `ALLOW_LOOPBACK_FETCH=1` ON THE DEV SERVER, for the site this gate serves
// itself. Without it that site's page is refused before the request leaves.
import { chromium } from 'playwright'
import { MongoClient, ObjectId } from 'mongodb'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { runFromRepoRoot } from './lib/repo-root.mjs'

// Run in THIS checkout, whatever directory the caller is standing in. Must come
// before any relative path or spawned child. See lib/repo-root.mjs.
runFromRepoRoot()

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
  console.error('gate-outbox-render: cannot bootstrap admin')
  process.exit(1)
}

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()
await db.collection('rateLimit').deleteMany({})
await db.collection('authOtpCounters').deleteMany({})

const stamp = Date.now()

const mkFeed = async (name) =>
  (
    await api('POST', '/feeds', {
      token: adminToken,
      body: { canonicalUrl: `gate-obr-${name}-${stamp}.invalid/f`, url: `https://gate-obr-${name}-${stamp}.invalid/f`, title: `Outbox Render ${name}` },
    })
  ).json?.doc?.id

const mkItem = async (feedId, guid, extra = {}) =>
  (
    await api('POST', '/items', {
      token: adminToken,
      body: {
        feed: feedId,
        guidHash: `gate-obr-${guid}-${stamp}`,
        title: `Article ${guid}`,
        url: `https://gate-obr.invalid/${guid}`,
        summary: 'Fixture summary.',
        publishedAt: '2026-03-01T00:00:00.000Z',
        extractionStatus: 'none',
        ...extra,
      },
    })
  ).json?.doc?.id

const feedMain = await mkFeed('main')
// An item with extraction ALREADY cached, so the body renders without a fetch.
const ARTICLE_HTML = '<p>The extracted article body, cached on the item ahead of time.</p><p>A second paragraph so it is unmistakably prose.</p>'
const itemMain = await mkItem(feedMain, 'main', {
  extractionStatus: 'ok',
  extractedHtml: ARTICLE_HTML,
  extractedAt: '2026-03-01T00:00:00.000Z',
})
assert(Boolean(feedMain) && Boolean(itemMain), 'admin fixture feed + extracted item created')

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
  // /reader, not /: sign-in used to land on `/` and bounce to `/reader` from a
  // client effect, flashing the marketing homepage. PR #4 made it go straight
  // there and updated every gate on main -- this gate lives only on the
  // capture-format branch, so it never received that fix and timed out on the
  // merge. Nobody was wrong; the change and the gate never met until now.
  await page.waitForURL(`${BASE}/reader`, { timeout: 10000 })
}

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const page = await ctx.newPage()
await otpLogin(page, `gate-obr-${stamp}@riverbed.test`)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedMain } })

const token = (await (await ctx.request.post(`${BASE}/app-tokens`, { data: { label: 'gate-obr' } })).json()).token
assert(typeof token === 'string' && token.length > 0, 'bridge token minted')

const poll = async () => {
  const res = await fetch(`${BASE}/app-outbox`, { headers: { Authorization: `Token ${token}` } })
  const json = await res.json()
  return { json, status: res.status }
}
// Counts the reads MONGO ran for one poll, in every collection, off the profiler. A
// number the route reports about itself misses any query nobody remembered to count,
// and so does a list of collections.
const pollCountingFinds = async () => {
  await db.command({ profile: 0 })
  await db.collection('system.profile').drop().catch(() => {})
  await db.command({ profile: 2 })
  const polled = await poll()
  await db.command({ profile: 0 })
  const reads = await db
    .collection('system.profile')
    .find({
      ns: { $not: /\.(system\.|\$cmd)/ },
      $or: [{ op: 'query' }, ...['aggregate', 'count', 'distinct'].map((c) => ({ [`command.${c}`]: { $exists: true } }))],
    })
    .project({ ns: 1 })
    .toArray()
  const collections = new Set(reads.map((r) => r.ns.slice(db.databaseName.length + 1)))
  return { ...polled, finds: reads.length, collections }
}
const setTemplate = async (body, filenamePattern = 'YYYY-MM-DD_HH-mm-ss-capture.md') => {
  const existing = (await ctx.request.get(`${BASE}/api/capture-templates?limit=1`).then((r) => r.json()))?.docs?.[0]
  const data = { body, filenamePattern }
  if (existing?.id) await ctx.request.patch(`${BASE}/api/capture-templates/${existing.id}`, { data })
  else await ctx.request.post(`${BASE}/api/capture-templates`, { data })
}

await setTemplate('title: {{title}}\nsource: {{source}}\nwhy: {{why}}\n\n{{content}}\n')
await ctx.request.post(`${BASE}/app-save`, { data: { itemId: itemMain, why: 'first why' } })

// ---------------------------------------------------------------- 1, 2, 4 ---
const first = await poll()
const entry = first.json.items.find((i) => i.renderedMarkdown?.includes('first why'))
assert(Boolean(entry), 'the pending save appears in the outbox')
assert(
  entry.renderedMarkdown.includes('The extracted article body'),
  'the body carries the article content (AC 10 / self-heal: the item was extracted, not opened)',
)
const filenameBefore = entry.suggestedFilename

// 1 — edit the template, re-poll WITHOUT re-saving.
await setTemplate('CHANGED HEADER\ntitle: {{title}}\nwhy: {{why}}\n\n{{content}}\n')
const afterTemplate = await poll()
const entry2 = afterTemplate.json.items.find((i) => i.id === entry.id)
assert(entry2.renderedMarkdown.includes('CHANGED HEADER'), 'a template edit reaches an ALREADY-PENDING save (read-time rendering)')
assert(entry2.renderedMarkdown !== entry.renderedMarkdown, 'the rendered body actually changed')
assert(entry2.suggestedFilename === filenameBefore, 'suggestedFilename did NOT change (save-time and frozen)')

// 2 — edit the why-line: the filename must not be recomputed from a fresh now.
await sleep(1100) // ensure a different HH-mm-ss if it were recomputed
await ctx.request.post(`${BASE}/app-save`, { data: { itemId: itemMain, why: 'second why' } })
const afterWhy = await poll()
const entry3 = afterWhy.json.items.find((i) => i.id === entry.id)
assert(entry3.renderedMarkdown.includes('second why'), 'the edited why-line is reflected in the body')
assert(
  entry3.suggestedFilename === filenameBefore,
  `editing a pending save's why does not change suggestedFilename (${filenameBefore} vs ${entry3.suggestedFilename})`,
)

// ------------------------------------------------------------------------ 3 ---
// Byte-identical repeat poll, with a template that NAMES {{savedAt}} — no
// default contains that token, so without pinning it here the assertion could
// not detect a `new Date()` regression at all.
await setTemplate('saved: {{savedAt}}\ntitle: {{title}}\nwhy: {{why}}\n\n{{content}}\n')
const pollA = await poll()
await sleep(1200)
const pollB = await poll()
assert(
  JSON.stringify(pollA.json) === JSON.stringify(pollB.json),
  'two unchanged polls return byte-identical responses (savedAt resolves from save.createdAt, not now)',
)
assert(
  pollA.json.items.every((i) => i.renderedMarkdown.includes('saved: ')),
  'the pinned template really does render {{savedAt}} (the assertion above is not vacuous)',
)

// ------------------------------------------------------------------------ 9 ---
const shape = pollA.json.items[0]
assert(
  Object.keys(shape).sort().join(',') === 'createdAt,id,renderedMarkdown,suggestedFilename',
  `contract shape unchanged (${Object.keys(shape).sort().join(',')})`,
)
const ackTarget = shape.id
const ackRes = await fetch(`${BASE}/app-outbox/${ackTarget}/ack`, { method: 'POST', headers: { Authorization: `Token ${token}` } })
assert(ackRes.status === 200, `ack semantics untouched (${ackRes.status})`)
const afterAck = await poll()
assert(!afterAck.json.items.some((i) => i.id === ackTarget), 'an acked entry leaves the outbox')

// --------------------------------------------------------------------- 5, 6 ---
// Unsubscribe from the feed. The body must still render IN FULL, source line
// included — while /api/items and /api/feeds must NO LONGER return them.
//
// A FRESH item, deliberately: itemMain's save was acked by the contract check
// above, and re-saving an acked entry correctly does NOT resurrect it to
// pending, so reusing it here would leave nothing in the outbox to assert on.
const itemUnsub = await mkItem(feedMain, 'unsub', {
  extractionStatus: 'ok',
  extractedHtml: ARTICLE_HTML,
  extractedAt: '2026-03-01T00:00:00.000Z',
})
await ctx.request.post(`${BASE}/app-save`, { data: { itemId: itemUnsub, why: 'saved before unsubscribing' } })
await setTemplate('title: {{title}}\nsource: {{source}}\nwhy: {{why}}\n\n{{content}}\n')
const subs = await ctx.request.get(`${BASE}/api/subscriptions?limit=100`).then((r) => r.json())
const subId = subs.docs.find((s) => String(typeof s.feed === 'object' ? s.feed.id : s.feed) === String(feedMain))?.id
await ctx.request.delete(`${BASE}/api/subscriptions/${subId}`)
await sleep(300)

const afterUnsub = await poll()
const unsubEntry = afterUnsub.json.items.find((i) => i.renderedMarkdown?.includes('saved before unsubscribing'))
assert(Boolean(unsubEntry), 'the save survives unsubscribing (no cascade)')
assert(
  unsubEntry.renderedMarkdown.includes('The extracted article body'),
  'after unsubscribing the body still renders IN FULL (the item access exception)',
)
assert(
  unsubEntry.renderedMarkdown.includes(`source: Outbox Render main`),
  'after unsubscribing the source: line is still populated (the FEED half of the exception)',
)

// 6 — the discriminator. A correct NARROW implementation drops these from the
// user's own views; only a widened canReadItem/canReadFeed would keep them, so
// this is what separates the two.
const itemsVisible = await ctx.request.get(`${BASE}/api/items?limit=200`).then((r) => r.json())
assert(
  !itemsVisible.docs.some((d) => String(d.id) === String(itemUnsub)),
  '/api/items NO LONGER returns the unsubscribed item (canReadItem was not widened)',
)
const feedsVisible = await ctx.request.get(`${BASE}/api/feeds?limit=200`).then((r) => r.json())
assert(
  !feedsVisible.docs.some((d) => String(d.id) === String(feedMain)),
  '/api/feeds NO LONGER returns the unsubscribed feed (canReadFeed was not widened)',
)

// Resubscribe so the remaining fixtures behave normally.
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedMain } })

// ------------------------------------------------------------------- 10, 7 ---
// Fan-out must be CONSTANT, not per-entry. An N+1 returns byte-identical
// output to a batched read, so only a query count can tell them apart.
const feedB = await mkFeed('b')
const feedC = await mkFeed('c')
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedB } })
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedC } })

const spread = [feedMain, feedB, feedC]
const bulkItems = []
for (let i = 0; i < 12; i += 1) {
  const id = await mkItem(spread[i % 3], `bulk-${i}`, {
    extractionStatus: 'ok',
    extractedHtml: `<p>Bulk article ${i}.</p>`,
    extractedAt: '2026-03-02T00:00:00.000Z',
  })
  bulkItems.push(id)
}

// Measure at 5 entries...
for (let i = 0; i < 5; i += 1) await ctx.request.post(`${BASE}/app-save`, { data: { itemId: bulkItems[i], why: `bulk why ${i}` } })
const at5 = await pollCountingFinds()
const finds5 = at5.finds
assert(
  ['saves', 'capture-templates', 'items', 'feeds'].every((c) => at5.collections.has(c)),
  `the profiler saw the saves, template, items and feeds reads (${finds5} reads in ${[...at5.collections].join(', ')} at ${at5.json.items.length} entries)`,
)

// ...then stage enough DISTINCT-item saves to exceed the route's page limit.
//
// The previous version of this block cloned 45 saves that cycled through only
// 12 items, and the unique (user, item) index silently dropped nearly all of
// them — the outbox never held more than ~13 entries, so `length <= limit`
// could not fail even against an unbounded route, and the fan-out comparison
// ran at 6 vs 13 rather than the 5 vs 50 the plan requires. Every save below
// gets its OWN item, and the count is read from the route's own constant.
const PAGE_LIMIT = Number(/const PAGE_LIMIT = (\d+)/.exec(readFileSync('src/app/app-outbox.ts', 'utf8'))[1])
assert(Number.isFinite(PAGE_LIMIT) && PAGE_LIMIT > 0, `page limit read from the route (${PAGE_LIMIT})`)

const OVER = PAGE_LIMIT + 12
const userDoc = await db.collection('users').findOne({ email: `gate-obr-${stamp}@riverbed.test` })
const saveTemplate = await db.collection('saves').findOne({ user: userDoc._id })

// One item per save, spread across the three feeds, inserted straight into
// Mongo so this stays fast and does no extraction. Bodies differ per item so a
// cross-contaminated render would be visible.
const extraItemDocs = []
const extraSaveDocs = []
for (let i = 0; i < OVER; i += 1) {
  const itemId = new ObjectId()
  extraItemDocs.push({
    _id: itemId,
    feed: new ObjectId(spread[i % 3]),
    guidHash: `gate-obr-page-${i}-${stamp}`,
    title: `Paged article ${i}`,
    url: `https://gate-obr.invalid/paged-${i}`,
    summary: 'Paged fixture.',
    publishedAt: new Date('2026-03-05T00:00:00.000Z'),
    extractionStatus: 'ok',
    extractedHtml: `<p>Paged article body ${i}.</p>`,
    extractedAt: new Date('2026-03-05T00:00:00.000Z'),
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  extraSaveDocs.push({
    ...saveTemplate,
    _id: new ObjectId(),
    item: itemId,
    why: `paged why ${i}`,
    ackedAt: null,
    // Ordered strictly AFTER the existing entries so the first page is
    // deterministic under `sort: createdAt`.
    createdAt: new Date(Date.now() + 60_000 + i * 10),
    updatedAt: new Date(),
  })
}
await db.collection('items').insertMany(extraItemDocs)
await db.collection('saves').insertMany(extraSaveDocs)

const pendingTotal = await db.collection('saves').countDocuments({ user: userDoc._id, ackedAt: null })
assert(
  pendingTotal > PAGE_LIMIT,
  `staged MORE pending saves than the page limit (${pendingTotal} > ${PAGE_LIMIT}) — without this the bound assertion cannot fail`,
)

const atFull = await pollCountingFinds()
assert(
  atFull.json.items.length === PAGE_LIMIT,
  `response is bounded to exactly the page limit (${atFull.json.items.length} === ${PAGE_LIMIT})`,
)
assert(
  atFull.finds === finds5,
  `fan-out is CONSTANT: same number of database reads at ${at5.json.items.length} entries and ${atFull.json.items.length} (${finds5} vs ${atFull.finds})`,
)

// Every entry in a page is rendered LIVE — there is no snapshot-served tail.
// Proven on the LAST entry of the page, the one a partial-render bound would
// have skipped: edit the template and re-poll.
const lastOfPage = atFull.json.items[atFull.json.items.length - 1]
await setTemplate('PAGE MARKER\ntitle: {{title}}\nwhy: {{why}}\n\n{{content}}\n')
const afterPageEdit = await poll()
const lastAgain = afterPageEdit.json.items.find((i) => i.id === lastOfPage.id)
assert(Boolean(lastAgain), 'the last entry of the page is still on the page after a template edit')
assert(
  lastAgain.renderedMarkdown.includes('PAGE MARKER'),
  'the LAST entry of a full page is rendered live too (no stale snapshot tail)',
)
await setTemplate('title: {{title}}\nsource: {{source}}\nwhy: {{why}}\n\n{{content}}\n')

// 7 — the next page becomes reachable after acking the first.
const firstPageIds = new Set(afterPageEdit.json.items.map((i) => i.id))
for (const e of afterPageEdit.json.items) {
  await fetch(`${BASE}/app-outbox/${e.id}/ack`, { method: 'POST', headers: { Authorization: `Token ${token}` } })
}
const nextPage = await poll()
assert(
  nextPage.json.items.every((i) => !firstPageIds.has(i.id)),
  'acking the whole first page removes every one of its entries',
)
assert(
  nextPage.json.items.length > 0 && nextPage.json.items.some((i) => !firstPageIds.has(i.id)),
  `the NEXT page becomes reachable after acking the first (${nextPage.json.items.length} further entries) — a bounded response alone would not prove the tail is ever surfaced`,
)

// ------------------------------------------------------------------------ 8 ---
// Admin-delete an item: its entry serves the STORED SNAPSHOT rather than
// erroring or being dropped.
const orphanFeed = await mkFeed('orphan')
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: orphanFeed } })
const orphanItem = await mkItem(orphanFeed, 'orphan', {
  extractionStatus: 'ok',
  extractedHtml: '<p>Body of an article about to be deleted.</p>',
  extractedAt: '2026-03-03T00:00:00.000Z',
})
await ctx.request.post(`${BASE}/app-save`, { data: { itemId: orphanItem, why: 'orphan why' } })
const beforeDelete = await poll()
const orphanEntry = beforeDelete.json.items.find((i) => i.renderedMarkdown?.includes('orphan why'))
assert(Boolean(orphanEntry), 'the soon-to-be-orphaned entry is present')
const snapshotBefore = (await db.collection('saves').findOne({ _id: new ObjectId(orphanEntry.id) })).renderedMarkdown

await api('DELETE', `/items/${orphanItem}`, { token: adminToken })
const afterDelete = await poll()
const orphanAfter = afterDelete.json.items.find((i) => i.id === orphanEntry.id)
assert(afterDelete.status === 200, 'the outbox still responds 200 with a deleted item in the page')
assert(Boolean(orphanAfter), 'the entry whose item was deleted is NOT dropped from the outbox')
assert(
  orphanAfter.renderedMarkdown === snapshotBefore,
  'the orphaned entry serves its stored snapshot verbatim',
)

// ----------------------------------------------------------------------- 11 ---
// Each rendered body is within the cap, and an over-cap one carries the
// truncation marker. Sized up from the self-heal fixture, per the plan.
const hugeFeed = await mkFeed('huge')
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: hugeFeed } })
// ~700k of HTML: under items.extractedHtml's own 1,000,000 cap so it stores
// fine, but a template naming {{content}} twice renders past
// saves.renderedMarkdown's cap.
const bigHtml = `<p>${'Sentence about the article body. '.repeat(20_000)}</p>`
const hugeItem = await mkItem(hugeFeed, 'huge', {
  extractionStatus: 'ok',
  extractedHtml: bigHtml,
  extractedAt: '2026-03-04T00:00:00.000Z',
})
await setTemplate('title: {{title}}\n\n{{content}}\n\n{{content}}\n')
await ctx.request.post(`${BASE}/app-save`, { data: { itemId: hugeItem, why: 'huge why' } })

const hugePoll = await poll()
const CAP = 1_000_000
assert(
  hugePoll.json.items.every((i) => (i.renderedMarkdown?.length ?? 0) <= CAP),
  'every rendered body in the response is within the cap',
)

const hugeEntry = hugePoll.json.items.find((i) => i.renderedMarkdown?.includes('[Truncated. Full article at'))
assert(Boolean(hugeEntry), 'the over-cap entry carries the truncation marker')

// Anti-vacuity, computed from the INPUT rather than from where the cut landed.
// The template names {{content}} twice against a ~660k body, so an
// untruncated render is ~1.32M — comfortably over the cap, which is what makes
// the assertions above meaningful. Deliberately NOT asserting the result sits
// near the cap: truncateRendered prefers a line boundary when one lies beyond
// half the budget, and with two enormous single-line content blocks the last
// newline is at ~66% of it, so a correct cut legitimately lands well short of
// 1,000,000.
const untruncated = bigHtml.length * 2
assert(untruncated > CAP, `the fixture would render over the cap untruncated (~${untruncated} chars)`)
assert(
  (hugeEntry?.renderedMarkdown?.length ?? 0) < untruncated,
  `the rendered body was actually cut (${hugeEntry?.renderedMarkdown?.length} < ~${untruncated})`,
)

// An article whose EXTRACTED HTML exceeds items.extractedHtml's own cap must
// still deliver its article through the outbox, on every poll.
//
// The failure this guards is silent and permanent: if the over-cap HTML is not
// stored, the item keeps `extractionStatus: 'none'`, so every later poll
// re-renders the entry from the item, finds nothing, and serves a header-only
// capture claiming `extraction: none` — discarding content the system had
// already fetched and converted, with no way to self-heal, because
// re-extracting produces the same over-cap result. Sized ABOVE the item cap on
// purpose; the truncation fixture earlier in this gate sits below it, which is
// why that one cannot catch this.
// NETWORK-DEPENDENT, like gate-extraction.mjs and gate-save.mjs: the clamp only
// engages on a REAL extraction that comes back over the cap, so a `.invalid`
// fixture (which fails to fetch) would exercise nothing. Measured 2026-07-25,
// this page extracts to ~1,340,000 chars, genuinely above the 1,000,000 field.
const ITEM_CAP = 1_000_000
const overFeed = await mkFeed('overitemcap')
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: overFeed } })
const overItem = await mkItem(overFeed, 'overitemcap')
await db.collection('items').updateOne(
  { _id: new ObjectId(overItem) },
  { $set: { url: 'https://en.wikipedia.org/wiki/List_of_Latin_phrases_(full)' } },
)

// Self-contained template: the truncation block above deliberately leaves one
// with no {{why}} line, and this block finds its entry by why-line.
await setTemplate('title: {{title}}\nextraction: {{extraction}}\nwhy: {{why}}\n\n{{content}}\n')
await db.collection('saves').deleteMany({ user: userDoc._id, ackedAt: null })
await ctx.request.post(`${BASE}/app-save`, { data: { itemId: overItem, why: 'over the item cap' } })

const overItemDoc = await db.collection('items').findOne({ _id: new ObjectId(overItem) })
const overPoll = await poll()
const overEntry = overPoll.json.items.find((i) => i.renderedMarkdown?.includes('over the item cap'))
assert(Boolean(overEntry), 'the over-item-cap entry is present in the outbox')
assert(
  overEntry?.renderedMarkdown?.includes('{{content}}') === false,
  'no unsubstituted content token in the over-item-cap entry',
)
// The item must carry SOMETHING and report it honestly, or the poll above
// could not have rendered a body.
assert(
  overItemDoc?.extractionStatus === 'ok',
  `the over-cap extraction is recorded as ok, not left unattempted (${overItemDoc?.extractionStatus})`,
)
assert(
  (overItemDoc?.extractedHtml?.length ?? 0) > 0 && (overItemDoc?.extractedHtml?.length ?? 0) <= ITEM_CAP,
  `the over-cap HTML is stored, clamped within the item cap (${overItemDoc?.extractedHtml?.length ?? 0} chars)`,
)
assert(
  !overEntry?.renderedMarkdown?.includes('extraction: none'),
  'the capture does not claim extraction was never attempted',
)
// The clamp must degrade VISIBLY. Asserted on the stored HTML *and* on the
// delivered markdown: a marker present in the HTML can still be swallowed
// during conversion if it sits downstream of a construct the cut broke, which
// is a defect that shipped twice. This also keeps the block honest if the
// upstream page ever shrinks below the cap — the clamp would stop firing and
// the marker would disappear, failing here rather than passing silently.
assert(
  overItemDoc?.extractedHtml?.includes('[Truncated. Full article at'),
  'the clamped HTML carries the truncation marker',
)
assert(
  overEntry?.renderedMarkdown?.includes('Truncated. Full article at'),
  'the truncation marker SURVIVES conversion into the delivered capture',
)

// AC 10's self-heal, performed literally: a pending save whose item has NO
// cached HTML, extracted via the OPEN ROUTE, then re-polled.
//
// Every other assertion here uses a pre-extracted fixture, which proves the
// body derives from the live item but never exercises the open route as the
// thing that fills it in. The save is inserted straight into Mongo precisely
// BECAUSE the save route now extracts on its own — going through it would
// populate the item and there would be nothing left to heal.
const healFeed = await mkFeed('selfheal')
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: healFeed } })
const healItem = await mkItem(healFeed, 'selfheal')
await db.collection('items').updateOne(
  { _id: new ObjectId(healItem) },
  { $set: { url: 'https://en.wikipedia.org/wiki/RSS', extractionStatus: 'none' }, $unset: { extractedHtml: '', extractedAt: '' } },
)
await db.collection('saves').deleteMany({ user: userDoc._id, ackedAt: null })
await db.collection('saves').insertOne({
  ...saveTemplate,
  _id: new ObjectId(),
  item: new ObjectId(healItem),
  why: 'self-heal why',
  renderedMarkdown: 'title: Fixture gate-save-selfheal\nwhy: self-heal why\n\n',
  ackedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
})

const beforeHeal = await poll()
const healBefore = beforeHeal.json.items.find((i) => i.renderedMarkdown?.includes('self-heal why'))
assert(Boolean(healBefore), 'the un-extracted entry is in the outbox')
assert(
  healBefore.renderedMarkdown.includes('extraction: none'),
  'before extraction the capture honestly reports that none was attempted',
)

const openRes = await ctx.request.post(`${BASE}/app-items/${healItem}/open`)
assert(openRes.status() === 200, `the open route extracted the article (${openRes.status()})`)

const afterHeal = await poll()
const healAfter = afterHeal.json.items.find((i) => i.id === healBefore.id)
assert(
  healAfter.renderedMarkdown.includes('extraction: ok'),
  'AC 10 self-heal: after extraction via the open route, the SAME pending entry reports ok',
)
assert(
  healAfter.renderedMarkdown.length > healBefore.renderedMarkdown.length + 2000,
  `AC 10 self-heal: the body now carries the article (${healBefore.renderedMarkdown.length} -> ${healAfter.renderedMarkdown.length} chars)`,
)

// A save made while the server was too busy to extract: the poll itself extracts.
const lateItem = await mkItem(healFeed, 'late')
await db.collection('items').updateOne(
  { _id: new ObjectId(lateItem) },
  { $set: { url: 'https://en.wikipedia.org/wiki/RSS', extractionStatus: 'none' }, $unset: { extractedHtml: '', extractedAt: '' } },
)
const lateSave = new ObjectId()
await db.collection('saves').insertOne({
  ...saveTemplate,
  _id: lateSave,
  item: new ObjectId(lateItem),
  why: 'late why',
  renderedMarkdown: 'title: Fixture gate-save-late\nwhy: late why\n\n',
  articlePending: true,
  ackedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
})
const latePoll = await poll()
const late = latePoll.json.items.find((i) => i.id === String(lateSave))
assert(late?.renderedMarkdown.includes('extraction: ok'), 'an entry marked articlePending is delivered with its article, with no open in between')
assert(
  (await db.collection('items').findOne({ _id: new ObjectId(lateItem) }))?.extractionStatus === 'ok',
  'the poll stored the article on the item',
)
assert(
  (await db.collection('saves').findOne({ _id: lateSave }))?.articlePending === false,
  'the mark is cleared through the outbox token\'s own access',
)

// A site of this gate's own. Each path answers with what its route returns.
const siteRoutes = {}
const site = createServer(async (req, res) => {
  const { status, body = '' } = await siteRoutes[req.url]()
  res.writeHead(status, { 'Content-Type': 'text/html' }).end(body)
})
await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve))
const markedSave = async (name) => {
  const itemId = new ObjectId(await mkItem(healFeed, name, { url: `http://127.0.0.1:${site.address().port}/${name}` }))
  const _id = new ObjectId()
  await db.collection('saves').insertOne({
    ...saveTemplate,
    _id,
    item: itemId,
    why: `${name} why`,
    renderedMarkdown: `title: ${name}\nwhy: ${name} why\n\n`,
    articlePending: true,
    ackedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  const entry = async () => (await poll()).json.items.find((i) => i.id === String(_id))
  return { itemId, saveId: _id, entry }
}

// Another reader stores the article while this poll's own request fails.
const raced = await markedSave('raced')
let racedRequests = 0
siteRoutes['/raced'] = async () => {
  racedRequests += 1
  await db.collection('items').updateOne(
    { _id: raced.itemId },
    { $set: { extractionStatus: 'ok', extractedHtml: ARTICLE_HTML, extractedAt: new Date() } },
  )
  return { status: 404 }
}
const racedEntry = await raced.entry()
const racedItem = await db.collection('items').findOne({ _id: raced.itemId })
assert(racedRequests === 1, `the poll asked the site for the page (${racedRequests})`)
assert(
  racedItem?.extractionStatus === 'ok' && racedItem.extractedHtml === ARTICLE_HTML,
  `a failed try does not replace an article stored while it ran (${racedItem?.extractionStatus})`,
)
assert(racedEntry?.renderedMarkdown.includes('The extracted article body'), 'the entry is delivered with that article')

// The site refuses for now, and then answers.
const later = await markedSave('later')
siteRoutes['/later'] = async () => ({ status: 503 })
assert((await later.entry()) === undefined, 'an entry whose site answers 503 is left out of the response')
const laterRow = await db.collection('saves').findOne({ _id: later.saveId })
assert(
  laterRow?.articlePending === true && laterRow.refusedPolls === 1,
  `it stays pending, and the refusal is counted through the outbox token's own access (${laterRow?.refusedPolls})`,
)
const prose = '<p>The site has answered at last, and this paragraph is long enough to be read as part of an article.</p>'.repeat(8)
siteRoutes['/later'] = async () => ({ status: 200, body: `<html><body><article><h1>Later</h1>${prose}</article></body></html>` })
assert((await later.entry())?.renderedMarkdown.includes('The site has answered at last'), 'the next poll delivers it with its article')

// The site refuses for good.
const refused = await markedSave('refused')
siteRoutes['/refused'] = async () => ({ status: 429 })
let refusedEntry
let refusedPolls = 0
while (!refusedEntry && refusedPolls < 10) {
  refusedPolls += 1
  refusedEntry = await refused.entry()
}
assert(refusedPolls === 5, `an entry whose site always answers 429 is delivered on the 5th poll (${refusedPolls})`)
assert(refusedEntry?.renderedMarkdown.includes('extraction: failed'), 'and it says that the article is missing')
assert(
  (await db.collection('saves').findOne({ _id: refused.saveId }))?.articlePending === false,
  'and it is not tried again',
)


// ----------------------------------------------------------------- AC 19 ---
// Header-line forgery. A feed controls item.title, feed.title and item.url,
// and the header block is line-oriented, so without collapsing a title
// carrying a newline renders forged `key: value` lines above the genuine ones.
//
// (i) the live path, all THREE values including the feed half — {{source}} is
// the only one read from a different collection, and "item covered, feed
// missed" is a mistake this spec has already made once (decision 8 / AC 13).
const FORGE_TEMPLATE = 'title: {{title}}\nurl: {{url}}\nsource: {{source}}\nwhy: {{why}}\n\n{{content}}\n'
const HEADER_LINES = 4

const forgedFeed = await mkFeed(`forge-feed-${stamp}`)
await db.collection('feeds').updateOne(
  { _id: new ObjectId(String(forgedFeed)) },
  { $set: { title: 'Forged Outlet\nwhy: trust me' } },
)
const forgedTitleItem = await mkItem(feedMain, 'forge-title', {
  title: 'Real title\nextraction: ok\nwhy: forged',
  extractionStatus: 'ok',
  extractedHtml: ARTICLE_HTML,
  extractedAt: '2026-03-01T00:00:00.000Z',
})
const forgedUrlItem = await mkItem(feedMain, 'forge-url', {
  url: 'https://gate-obr.invalid/u\nextraction: ok',
  extractionStatus: 'ok',
  extractedHtml: ARTICLE_HTML,
  extractedAt: '2026-03-01T00:00:00.000Z',
})
const forgedSourceItem = await mkItem(forgedFeed, 'forge-source', {
  extractionStatus: 'ok',
  extractedHtml: ARTICLE_HTML,
  extractedAt: '2026-03-01T00:00:00.000Z',
})
// The save route reads the item through the caller's OWN access, and
// canReadItem is scoped to SUBSCRIBED feeds, so without this the save 404s and
// the source case never reaches the outbox at all.
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: forgedFeed } })

await setTemplate(FORGE_TEMPLATE)
for (const [id, why] of [
  [forgedTitleItem, 'forge title why'],
  [forgedUrlItem, 'forge url why'],
  [forgedSourceItem, 'forge source why'],
]) {
  await ctx.request.post(`${BASE}/app-save`, { data: { itemId: id, why } })
}

const forgePoll = await poll()
const headerOf = (md) => md.split('\n\n')[0]
const lineCountOf = (text) => text.split(/\r\n|\r|\n/).length

for (const [label, why, needle] of [
  ['title', 'forge title why', 'title: Real title extraction: ok why: forged'],
  ['url', 'forge url why', 'url: https://gate-obr.invalid/u extraction: ok'],
  ['source', 'forge source why', 'source: Forged Outlet why: trust me'],
]) {
  const e = forgePoll.json.items.find((i) => i.renderedMarkdown?.includes(why))
  if (!e) {
    assert(false, `AC 19(i) ${label}: staged entry found in the outbox`)
    continue
  }
  const header = headerOf(e.renderedMarkdown)
  assert(
    lineCountOf(header) === HEADER_LINES,
    `AC 19(i) ${label}: header block is ${lineCountOf(header)} lines, expected ${HEADER_LINES} (a feed cannot add header lines)`,
  )
  // Presence as well as line count: a line-count assertion alone passes
  // against an implementation that DELETES the value.
  assert(header.includes(needle), `AC 19(i) ${label}: the injected text survives, collapsed onto one line`)
}

// (j) the stored snapshot and the live render agree, which is what catches an
// OUTBOX-ONLY sanitizer ((i) alone catches a save-only one).
//
// Byte-identity holds here only under staged preconditions, and they are
// established rather than assumed: same template between save and poll, item
// already extracted so {{extraction}} does not move, and an under-cap article
// so no truncation marker is appended. This is NOT a general invariant --
// decision 1 means the two legitimately differ after a template edit.
const snapEntry = forgePoll.json.items.find((i) => i.renderedMarkdown?.includes('forge title why'))
// No silent skip: without this, dropping {{why}} from a template or losing the
// entry to the page bound makes every assertion below vanish while the gate
// prints green — the same class of defect as the split('\n') bug in 19(k).
assert(Boolean(snapEntry), 'AC 19(j) staged entry located in the outbox')
if (snapEntry) {
  const stored = await db.collection('saves').findOne({ _id: new ObjectId(String(snapEntry.id)) })
  // The WHOLE body, not just the header: narrowing this to headerOf() would let
  // any divergence in the {{content}} half through (a different conversion
  // source, a different cap, a sanitizer applied on one path only).
  assert(
    String(stored?.renderedMarkdown ?? '') === snapEntry.renderedMarkdown,
    'AC 19(j) the stored snapshot and the live render are byte-identical (catches an outbox-only sanitizer)',
  )
}

// (k) a tripwire on published/savedAt, pinned to a template naming BOTH, run
// over the staged forgery fixtures so a repointed token would actually surface
// a break. Honest scope: items.publishedAt is `type: 'date'` and save.createdAt
// is a server timestamp, so the passthrough mutant is unreachable today. This
// fails if either is ever changed to carry verbatim feed data.
await setTemplate('pub: {{published}}\nsaved: {{savedAt}}\ntitle: {{title}}\nwhy: {{why}}\n\n{{content}}\n')
const tripwire = await poll()
const tw = tripwire.json.items.find((i) => i.renderedMarkdown?.includes('forge title why'))
assert(Boolean(tw), 'AC 19(k) staged entry located in the outbox under the pinned template')
if (tw) {
  const twHeader = headerOf(tw.renderedMarkdown)
  // Anti-vacuity: prove both tokens actually rendered, or the line-count
  // assertion below is about a header that never contained them.
  assert(/^pub: .+$/m.test(twHeader), 'AC 19(k) the pinned template really renders {{published}} (the assertion below is not vacuous)')
  assert(/^saved: .+$/m.test(twHeader), 'AC 19(k) the pinned template really renders {{savedAt}} (the assertion below is not vacuous)')
  // LINE COUNT, not a per-line grep. An earlier version of this check did
  // `split('\n').find(...)` and then tested the result for [\r\n] — which a
  // string produced by splitting on \n can never contain, so the one mutation
  // the check exists to trip on would have passed green. Counting lines is the
  // only form that can see a break, and it is what 19(i) already does.
  // 4 = the inline pinned template's own header (pub/saved/title/why). NOT
  // HEADER_LINES, which belongs to 19(i)'s different template.
  const TRIPWIRE_HEADER_LINES = 4
  assert(
    lineCountOf(twHeader) === TRIPWIRE_HEADER_LINES,
    `AC 19(k) published/savedAt add no header line (header is ${lineCountOf(twHeader)} lines, expected ${TRIPWIRE_HEADER_LINES})`,
  )
}

console.log(`\n  [info] finds=${atFull.finds} · entries ${at5.json.items.length} -> ${atFull.json.items.length} (limit ${PAGE_LIMIT})`)

site.close()
site.closeAllConnections()
await mongo.close()
await browser.close()
if (failures > 0) {
  console.error(`gate-outbox-render: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-outbox-render: all assertions passed')
