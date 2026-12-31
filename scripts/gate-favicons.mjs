// Phase 2 (UI overhaul) Step 11 gate: feed favicons, domain-deduped (AC 24).
// Subscribing a real feed resolves + stores its site's favicon server-side as a
// first-party, same-origin upload keyed by registrable domain (eTLD+1); a second
// feed on the same domain reuses the one blob; the sidebar draws it, or a neutral
// glyph for a feed with none and for an icon that does not load; and a refresh past
// the TTL picks up a changed icon.
// The SSRF guard blocks loopback/private origins, so this uses REAL public
// favicons (as the suite already does with arstechnica), and simulates "the
// origin changed its icon" by repointing the stored sourceUrl for the (e) check.
import { createHash } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { chromium } from 'playwright'
import { emptyCrossRunState, onExitCleanupFixtures } from './_fixture-cleanup.mjs'
import { addFeedAndWait, playwrightCall } from './lib/feed-add.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}
// A second real public favicon, on a DIFFERENT registrable domain, for the
// refresh-change check.
const ALT_FAVICON = process.env.ALT_FAVICON || 'https://www.python.org/static/favicon.ico'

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

// Magic-byte image sniff — the SAME failure mode the binary-fetch fix exists
// for (a UTF-8-corrupted blob would fail this even though a Domains doc exists).
const isImage = (buf) => {
  if (buf.length < 4) return false
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true // PNG
  if (buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) return true // ICO
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return true // GIF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true // JPEG
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return true
  const head = buf.toString('utf8', 0, Math.min(buf.length, 256)).trimStart().toLowerCase()
  return head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))
}
const sha = (buf) => createHash('sha256').update(buf).digest('hex')
const fetchBytes = async (url) => Buffer.from(await (await fetch(url.startsWith('http') ? url : `${BASE}${url}`)).arrayBuffer())
// Poll until the static file serves a valid image (Vite's dev static middleware
// lags a beat behind a file written at runtime; the browser img load proves it
// resolves shortly after).
const fetchImageBytes = async (url, tries = 16) => {
  let buf = Buffer.alloc(0)
  for (let i = 0; i < tries; i++) {
    buf = await fetchBytes(url)
    if (isImage(buf)) return buf
    await sleep(500)
  }
  return buf
}

let adminToken = await adminLogin(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await adminLogin(ADMIN))
}
if (!adminToken) {
  console.error('gate-favicons: cannot bootstrap admin')
  process.exit(1)
}

{
  const { MongoClient } = await import('mongodb')
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  // Fresh favicon state so a prior run's Domains docs / links don't skip
  // resolution. A `domains` row is never deleted by the app and suppresses
  // revalidation for thirty days, so this gate needs that collection empty before
  // it can assert on a resolution at all. `domains` is one of the four the
  // taxonomy marks `crossRun`, and the sweep empties them. (riverbed#152.)
  await emptyCrossRunState()
  // The BACK-LINK is a different fact. `feed.domain` lives on `feeds`, which
  // holds real subscriptions and is nobody's cross-run state, so a dangling
  // pointer to a row the sweep took would make the resolver a no-op.
  await pre.db().collection('feeds').updateMany({}, { $unset: { domain: '' } })
  // Background-poll Phase 3 added an atomic per-FEED claim (60s TTL) inside
  // `fetchAndPersistFeed`. This gate subscribes the arstechnica feed — which
  // fetches immediately — and then POSTs `/app-feeds/:id/refresh` on that same
  // feed a few hundred ms later, well inside the claim window, to prove a
  // changed favicon is picked up. Without this clear the refresh is legitimately
  // claim-throttled, the favicon-change assertion fails, and it reads as a
  // favicon-pipeline regression rather than as the claim doing its job.
  // Same reason gate-refresh.mjs clears it: adjust the fixture window, never the
  // product rule.
  await pre.db().collection('feedFetchClaims').deleteMany({})
  await pre.close()
  try {
    await rm('public/favicons', { recursive: true, force: true })
    await mkdir('public/favicons', { recursive: true })
  } catch {
    /* best effort */
  }
}

const stamp = Date.now()
// Per-run fixture cleanup (Asana 1217096119540802). This is the gate the
// favicon ticket was about, and it leaked a user, a `.invalid` feed, its item
// and a subscription on every run. Registered before the body so a throw still
// cleans up.
const cleanupRun = onExitCleanupFixtures({
  feeds: new RegExp(`gate-fav-none-${stamp}`),
  users: new RegExp(`gate-fav-${stamp}@`),
})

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
// The service worker would fetch the icon itself, where `page.route` cannot refuse it.
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
const page = await ctx.newPage()
await otpLogin(page, `gate-fav-${stamp}@riverbed.test`)

// ---- (a)(b) subscribe a real feed → favicon resolved, valid image, same-origin ----
// Waits for the background add job: the favicon is resolved by the job, so a
// bare enqueue would have this gate read the sidebar before any feed row exists.
const add = await addFeedAndWait(playwrightCall(ctx.request, BASE), 'https://feeds.arstechnica.com/arstechnica/index')
assert(add.ok, `subscribed the arstechnica feed (${add.status}${add.error ? `: ${add.error}` : ''})`)
const arsFeedId = add.feedId
assert(Boolean(arsFeedId), 'and the finished add reports the feed it landed on')

const unread1 = await ctx.request.get(`${BASE}/app-reader/unread`).then((r) => r.json())
const arsRow = unread1.folders.flatMap((f) => f.feeds).find((x) => x.feedId === arsFeedId)
assert(Boolean(arsRow?.faviconUrl), `(a) the arstechnica feed row carries a faviconUrl (${arsRow?.faviconUrl})`)
assert(
  typeof arsRow?.faviconUrl === 'string' && arsRow.faviconUrl.startsWith('/') && !/^https?:\/\//i.test(arsRow.faviconUrl),
  `(b) the favicon URL is same-origin / relative (${arsRow?.faviconUrl})`,
)
const bytes1 = await fetchImageBytes(arsRow.faviconUrl)
assert(isImage(bytes1), `(a) the stored favicon bytes are a valid image (${bytes1.length}B, magic ok)`)

// ---- (c) a second feed on the same registrable domain reuses one blob ----
const add2 = await addFeedAndWait(playwrightCall(ctx.request, BASE), 'https://feeds.arstechnica.com/arstechnica/technology-lab')
assert(add2.ok, `subscribed a second arstechnica feed (${add2.status}${add2.error ? `: ${add2.error}` : ''})`)
// The domain count below is only meaningful once the SECOND feed's favicon
// phase has actually run, which is what the wait above guarantees.
assert(Boolean(add2.feedId) && add2.feedId !== arsFeedId, 'and it is a genuinely different feed on the same domain')
const domainsArs = await api('GET', `/domains?where[domain][equals]=arstechnica.com&limit=10`, { token: adminToken })
assert(
  domainsArs.json?.totalDocs === 1,
  `(c) exactly one Domains doc for arstechnica.com after two feeds on it (${domainsArs.json?.totalDocs})`,
)

// ---- (d) a feed with no resolvable favicon ----
const noFeed = (
  await api('POST', '/feeds', {
    token: adminToken,
    body: { canonicalUrl: `gate-fav-none-${stamp}.invalid/f`, url: `https://gate-fav-none-${stamp}.invalid/f`, title: 'No Favicon Outlet' },
  })
).json?.doc?.id
// Give it an UNREAD item: the sidebar surfaces a feed row only for feeds that
// have unread items (feeds render inside a folder's feed list), so a feed with
// zero items never shows a row — and its glyph would never render, which is a
// property of the feed being surfaced, NOT of the glyph itself. This item makes
// the no-favicon feed appear so assertion (d) tests a row that is really there.
await api('POST', '/items', {
  token: adminToken,
  body: {
    feed: noFeed,
    guidHash: `gate-fav-none-${stamp}`,
    title: 'No Favicon Outlet fixture item',
    url: 'https://gate-fav-none.invalid/article',
    publishedAt: '2026-01-02T00:00:00.000Z',
  },
})
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: noFeed } })
const unread2 = await ctx.request.get(`${BASE}/app-reader/unread`).then((r) => r.json())
const noRow = unread2.folders.flatMap((f) => f.feeds).find((x) => x.feedId === String(noFeed))
assert(noRow && !noRow.faviconUrl, '(d) a feed with no resolvable favicon has no faviconUrl')

// UI render check: the sidebar draws the stored icon, and the neutral glyph for the
// feed that has none (riverbed#81).
const drawnIcons = () =>
  page.evaluate(
    (feedIds) =>
      feedIds.map((id) => {
        const row = document.querySelector(`[data-testid="feed-row"][data-feed-id="${id}"]`)
        const icon = row?.querySelector('[data-testid="feed-favicon"]')
        return {
          icon: Boolean(icon?.complete && icon.naturalWidth > 0 && icon.getBoundingClientRect().width),
          glyph: Boolean(row?.querySelector('[data-testid="feed-glyph"]')?.getBoundingClientRect().width),
        }
      }),
    [String(arsFeedId), String(noFeed)],
  )
await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await sleep(400)
const drawn = await drawnIcons()
assert(drawn[0].icon && !drawn[0].glyph, `(a) the feed WITH a favicon draws it, loaded (${JSON.stringify(drawn[0])})`)
assert(drawn[1].glyph && !drawn[1].icon, `(d) the feed without one draws the neutral glyph (${JSON.stringify(drawn[1])})`)

// The page is server-rendered, so an icon can fail before React listens for it.
await page.route('**/app-favicons*', (route) => route.fulfill({ status: 404, body: '' }))
await page.reload({ waitUntil: 'networkidle' })
await sleep(400)
const [broken] = await drawnIcons()
assert(broken.glyph && !broken.icon, `(d) an icon that does not load becomes the neutral glyph (${JSON.stringify(broken)})`)
await page.unroute('**/app-favicons*')

// Manage Feeds reads its own feeds, so an icon it does not ask for is missing there alone (riverbed#132).
await page.goto(`${BASE}/feeds`, { waitUntil: 'networkidle' })
const panelIcon = page.locator(`[data-testid="sub-row"][data-feed-id="${arsFeedId}"] [data-testid="feed-favicon"]`)
const panelIconSrc = await panelIcon.getAttribute('src', { timeout: 5_000 }).catch(() => null)
assert(panelIconSrc === arsRow.faviconUrl, `(a) Manage Feeds draws the same icon (${panelIconSrc})`)

// ---- (e) refresh past the TTL picks up a changed icon ----
const arsDomainDoc = domainsArs.json.docs[0]
const beforeUrl = arsDomainDoc.url
const before = await fetchBytes(arsRow.faviconUrl)
// Simulate "the origin changed its icon": repoint sourceUrl at a different real
// favicon, age fetchedAt past the 30-day TTL, and clear the validators.
const past = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString()
await api('PATCH', `/domains/${arsDomainDoc.id}`, {
  token: adminToken,
  body: { sourceUrl: ALT_FAVICON, fetchedAt: past, etag: null, lastModified: null },
})
const refresh = await ctx.request.post(`${BASE}/app-feeds/${arsFeedId}/refresh`, { data: {} })
assert(refresh.ok(), `refresh call succeeded (${refresh.status()})`)
await sleep(500)
const updated = await api('GET', `/domains/${arsDomainDoc.id}`, { token: adminToken })
const afterUrl = updated.json?.url
const after = await fetchImageBytes(afterUrl)
assert(isImage(after), '(e) the replaced favicon bytes are still a valid image')
// The URL is re-read from the doc above, so a rename is FOLLOWED here rather
// than observed. This is the assertion that observes it. EXPECTED RED on
// `payload@4.0.0-beta.15` with local storage: Payload renames the file even though
// `revalidateDomain` passes `overwriteExistingFiles: true`. Item 20 in
// `docs/payload-v4-feedback.md`.
assert(afterUrl === beforeUrl, `(e) the favicon URL is unchanged across the replacement (${beforeUrl} → ${afterUrl})`)
assert(sha(before) !== sha(after), '(e) refresh past the TTL replaced the stored blob with the new icon (bytes changed)')

await browser.close()
await cleanupRun()
if (failures > 0) {
  console.error(`gate-favicons: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-favicons: all assertions passed')
