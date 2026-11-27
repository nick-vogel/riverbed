// Phase 7 (spec Phase F) Step 3 gate: THE FAILING FEED WEARS THE MARK (AC 38).
//
// The durable half of Nick's walkthrough note. The button's failure message is
// transient again (gate-kick-failure owns that half); the per-feed signal moved
// here, to the row, where a per-feed failure belongs.
//
// What this measures, and why each part is here rather than assumed:
//
//   * THE THRESHOLD, seeded at 0 / 1 / 2 and read off BOTH surfaces. Two
//     derivation sites exist by design (the sidebar's is server-side in
//     `computeUnreadSummary`, Manage feeds' is client-side over its own fetch),
//     so checking one proves nothing about the other.
//   * THE CLEAR IS A REAL SCHEDULED POLL, not a write to the counter. Anything
//     can set a number to 0; the AC says the mark clears when the feed actually
//     comes back, so the fixture starts serving, the cycle is made to select it,
//     and the mark has to go on its own.
//   * BOTH SURFACES ARE LOAD-BEARING. A feed read to zero unread has NO sidebar
//     row (`visibleFolders` filters it), so for that feed Manage feeds is the
//     only place the mark can appear. A gate that only checked the sidebar would
//     be green on a build where a dead, fully-read feed is silent everywhere.
//   * NO FOLDER ROLLUP. A mark on a closed folder reads as the folder being
//     broken, which is not a thing. The dot DOES roll up, so this is a
//     deliberate divergence from the pattern right next to it and needs pinning.
//   * SSR FIRST PAINT, proven twice — in the raw server HTML, and with the
//     client read held open, so a build that flashed the mark in after mount
//     would fail even though its final DOM looks identical.
//   * CONTRAST, COMPUTED, IN BOTH THEMES AND AGAINST BOTH ROW BACKGROUNDS. The
//     row paints on `--sidebar` normally and `--sidebar-accent` when active, and
//     the light theme is the one where the obvious token fails — plain
//     `--warning` is measured here too, so the reason `--warning-strong` exists
//     is checkable rather than remembered. That asymmetry is the trap the dot's
//     own gate documents: a dark-mode eyeball check ships the failing value.
//
// ⚠ REQUIRES `ALLOW_LOOPBACK_FETCH=1` AND `CRON_SECRET` for the real-poll clear.
import { createServer } from 'node:http'

import AxeBuilder from '@axe-core/playwright'
import { MongoClient, ObjectId } from 'mongodb'
import { chromium } from 'playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { precondition } from './lib/precondition.mjs'
import { applyTheme, assertThemeApplied, CASCADE_HOST_SRC } from './lib/readerTheme.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
// From the environment only: run it as `pnpm gate gate-feed-health`, which
// delivers the local env to it through `scripts/with-env.mjs`, so the secret never
// goes on a command line (eng-pipeline#51, #53). Its VALUE is never logged, only whether one was found.
const CRON_SECRET = process.env.CRON_SECRET
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}
const FIXTURE_PORT = 39286
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']
// WCAG 1.4.11 Non-text Contrast. Named so the bar appears in every failure
// message: the fix is the TOKEN, never the threshold.
const NON_TEXT_CONTRAST_MIN = 3
// Transcribed from `src/lib/feedHealth.ts`, deliberately not imported. A gate
// that imports the threshold agrees with any change to it, including the change
// it exists to catch.
const THRESHOLD = 2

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

if (!CRON_SECRET) {
  console.error('gate-feed-health: CRON_SECRET is not set — the real-poll clear cannot be exercised')
  process.exit(1)
}

let adminToken = await adminLogin(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await adminLogin(ADMIN))
}
if (!adminToken) {
  console.error('gate-feed-health: cannot bootstrap admin. Is the dev server up?')
  process.exit(1)
}

// A feed that SERVES, so the recovery leg has something real to succeed against.
const fixtureAtom = () => `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Health Fixture</title>
  <link href="http://example.invalid/health/"/>
  <id>urn:riverbed:gate-feed-health</id>
  <updated>2026-07-24T00:00:00.000Z</updated>
  <entry>
    <id>urn:riverbed:gate-feed-health:0</id>
    <title>Health fixture 0</title>
    <link href="http://example.invalid/health/0"/>
    <updated>2026-07-21T00:00:00.000Z</updated>
    <summary>fixture</summary>
  </entry>
</feed>`
let fixtureHits = 0
const fixture = createServer((_req, res) => {
  fixtureHits += 1
  res.writeHead(200, { 'Content-Type': 'application/atom+xml; charset=utf-8' })
  res.end(fixtureAtom())
})
try {
  await new Promise((resolve, reject) => {
    fixture.once('error', reject)
    fixture.listen(FIXTURE_PORT, '127.0.0.1', resolve)
  })
} catch (err) {
  console.error(`gate-feed-health: could not bind 127.0.0.1:${FIXTURE_PORT} (${err.code || err.message})`)
  process.exit(1)
}
// UNIQUE PER RUN. `Feeds` dedupes on the URL, so a constant path means the
// second run's `POST /api/feeds` is rejected as a duplicate, `deadId` comes back
// undefined, and every assertion about the marked feed fails for a reason that
// has nothing to do with the mark. The fixture server answers any path.
const FIXTURE_URL = `http://127.0.0.1:${FIXTURE_PORT}/atom-${Date.now()}.xml`

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()
await db.collection('rateLimit').deleteMany({})
await db.collection('authOtpCounters').deleteMany({})

const stamp = Date.now()
const email = `gate-feedhealth-${stamp}@riverbed.test`

// FIXTURES. Four feeds, each isolating one thing:
//   healthy   — counter 0, must never wear the mark
//   blip      — counter THRESHOLD-1, the near miss that pins the boundary
//   dead      — counter THRESHOLD, the mark; also the recovery subject
//   silent    — counter THRESHOLD with NO unread items, so it has no sidebar row
// `dead` points at the SERVING fixture so leg two can actually recover it.
const makeFeed = async (slug, url) =>
  (
    await api('POST', '/feeds', {
      token: adminToken,
      body: {
        canonicalUrl: url ?? `gate-feed-health-${stamp}-${slug}.invalid/f`,
        url: url ?? `https://gate-feed-health-${stamp}-${slug}.invalid/f`,
        title: `Health ${slug}`,
      },
    })
  ).json?.doc?.id

const healthyId = await makeFeed('healthy')
const blipId = await makeFeed('blip')
const deadId = await makeFeed('dead', FIXTURE_URL)
const silentId = await makeFeed('silent')
assert(
  Boolean(healthyId && blipId && deadId && silentId),
  'four fixture feeds created (healthy / blip / dead / silent)',
)
// STOP HERE if any is missing. Every later assertion selects by feed id, so a
// missing id turns into `[data-feed-id="undefined"]`, a 30-second Playwright
// timeout, and an uncaught throw that kills the run with most assertions
// unexercised — which reads like a short pass rather than a broken setup.
if (!healthyId || !blipId || !deadId || !silentId) {
  console.error('gate-feed-health: fixture setup failed, refusing to run assertions against undefined ids')
  await new Promise((r) => fixture.close(r))
  await mongo.close()
  process.exit(1)
}

const setFailures = async (id, n) =>
  api('PATCH', `/feeds/${id}`, { token: adminToken, body: { consecutiveFailures: n } })
const setNextDueAt = async (id, iso) => api('PATCH', `/feeds/${id}`, { token: adminToken, body: { nextDueAt: iso } })

const mkItem = async (feed, slug, n) =>
  api('POST', '/items', {
    token: adminToken,
    body: {
      feed,
      guidHash: `gate-feed-health-${stamp}-${slug}-${n}`,
      title: `${slug} item ${n}`,
      url: `https://gate-feed-health-${stamp}-${slug}.invalid/${n}`,
      summary: 'fixture',
      publishedAt: `2024-03-${String((n % 27) + 1).padStart(2, '0')}T00:00:00.000Z`,
    },
  })

for (const [feed, slug] of [
  [healthyId, 'healthy'],
  [blipId, 'blip'],
  [deadId, 'dead'],
]) {
  await mkItem(feed, slug, 1)
}
// `silent` deliberately gets NO items — that is the whole case.

await setFailures(healthyId, 0)
await setFailures(blipId, THRESHOLD - 1)
await setFailures(deadId, THRESHOLD)
await setFailures(silentId, THRESHOLD)

const otpLogin = async (page) => {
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
  await page.waitForURL(`${BASE}/reader`, { timeout: 15000 })
}

// sRGB relative luminance and the WCAG contrast ratio, computed in the page from
// whatever the browser actually painted.
const CONTRAST_FN = `(a, b) => {
  const parse = (c) => {
    const m = c.match(/rgba?\\(([^)]+)\\)/)
    if (!m) return null
    const [r, g, bl] = m[1].split(',').map((x) => parseFloat(x))
    return [r, g, bl]
  }
  const lum = (rgb) => {
    const [r, g, b] = rgb.map((v) => {
      const s = v / 255
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const A = parse(a), B = parse(b)
  if (!A || !B) return null
  const la = lum(A), lb = lum(B)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}`

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
const page = await ctx.newPage()
await otpLogin(page)

const me = await (await ctx.request.get(`${BASE}/api/users/me`)).json()
const userId = String(me?.user?.id ?? '')
assert(Boolean(userId), `resolved the fixture user id (${userId})`)

// A folder, so the no-rollup case has somewhere to live. `dead` goes in it.
const folderRes = await ctx.request.post(`${BASE}/api/folders`, { data: { name: `Health folder ${stamp}` } })
const folderId = (await folderRes.json())?.doc?.id
assert(Boolean(folderId), 'fixture folder created')

for (const [feed, folder] of [
  [healthyId, null],
  [blipId, null],
  [deadId, folderId],
  [silentId, null],
]) {
  await ctx.request.post(`${BASE}/api/subscriptions`, {
    data: { feed, mode: 'triage', ...(folder ? { folder } : {}) },
  })
}

/** Is the mark present on this feed's SIDEBAR row? */
const sidebarMark = (feedId) =>
  page.locator(`[data-testid="feed-row"][data-feed-id="${feedId}"] [data-testid="feed-failing-mark"]`)
const sidebarRow = (feedId) => page.locator(`[data-testid="feed-row"][data-feed-id="${feedId}"]`)

const openReader = async () => {
  await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await sleep(1200)
  // Folders can render collapsed; the marked feed lives in one, so open every
  // folder before reading rows off the sidebar. Without this the `dead` row is
  // simply absent and every assertion about it fails for the wrong reason.
  const toggles = page.locator('[data-testid="folder-toggle"]')
  for (let i = 0; i < (await toggles.count()); i++) {
    const t = toggles.nth(i)
    if ((await t.getAttribute('aria-expanded')) === 'false') await t.click().catch(() => {})
  }
  await sleep(400)
}

await openReader()

// CASE 1 — THE THRESHOLD, on the sidebar.
assert((await sidebarRow(healthyId).count()) > 0, 'precondition: the healthy feed has a sidebar row to inspect')
assert((await sidebarRow(deadId).count()) > 0, 'precondition: the dead feed has a sidebar row to inspect')
assert((await sidebarMark(healthyId).count()) === 0, `sidebar: 0 failures wears NO mark`)
assert((await sidebarMark(blipId).count()) === 0, `sidebar: ${THRESHOLD - 1} failures (one short) wears NO mark`)
assert((await sidebarMark(deadId).count()) === 1, `sidebar: ${THRESHOLD} failures wears the mark`)

// CASE 2 — COMPOSITION. The marked row still shows its count, and the mark does
// not displace it. A mark that ate the count would pass every presence check
// above.
const deadCount = sidebarRow(deadId).locator('[data-testid="feed-unread-count"]')
const hasDeadCount = (await deadCount.count()) === 1
assert(hasDeadCount, 'composition: the marked row still renders its unread count')
if (hasDeadCount) {
  const shown = (await deadCount.innerText()).trim()
  assert(shown === '1', `composition: that count is still correct (got ${JSON.stringify(shown)})`)
}

// CASE 3 — NO FOLDER ROLLUP. The dot rolls up to the folder; the mark must not.
const folderRow = page.locator(`[data-testid="folder-row"][data-folder-id="${folderId}"]`)
assert((await folderRow.count()) > 0, 'precondition: the fixture folder has a row')
assert(
  (await folderRow.locator('[data-testid="feed-failing-mark"]').count()) === 0,
  'no folder rollup: a folder containing a marked feed wears no mark of its own',
)

// CASE 4 — ACCESSIBILITY. Not colour alone, and the icon itself is silent.
const markEl = sidebarMark(deadId).first()
// `innerText` is NOT a proxy for "what a sighted user reads": an `sr-only`
// element is clipped, not hidden, so it is still rendered text and Playwright
// returns it. The first version of this assertion used `innerText` and failed
// against a correct build. The visible text is computed by walking the row and
// skipping `sr-only` subtrees, the same way gate-kick-failure does it.
const rowName = await sidebarRow(deadId).evaluate((el) => {
  const visible = (node) => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
    if (!(node instanceof HTMLElement) && !(node instanceof SVGElement)) return ''
    if (node instanceof HTMLElement && node.className.includes?.('sr-only')) return ''
    let out = ''
    for (const child of node.childNodes) out += visible(child)
    return out
  }
  return visible(el).replace(/\s+/g, ' ').trim()
})
const rowFullText = await sidebarRow(deadId).evaluate((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim())
assert(
  /cannot be reached/i.test(rowFullText),
  `a11y: the row's accessible name carries the mark's MEANING alongside the title (got ${JSON.stringify(rowFullText)})`,
)
assert(
  !/cannot be reached/i.test(rowName),
  `a11y: and it is carried by sr-only text, not visible chrome (visible text: ${JSON.stringify(rowName)})`,
)
// GUARDED, and the guard is not cosmetic. `markEl.evaluate` on an absent mark
// waits 30 seconds and then THROWS, which kills the whole run — every later
// assertion goes unexercised and the output reads like a short pass rather than
// a broken build. Found by the threshold=3 mutant, which is exactly the build
// where the mark is absent: it crashed here instead of failing cleanly.
if ((await sidebarMark(deadId).count()) === 1) {
  const iconHidden = await markEl.evaluate((el) => {
    const svg = el.querySelector('svg')
    return svg ? svg.getAttribute('aria-hidden') : 'no-svg'
  })
  assert(iconHidden === 'true', `a11y: the icon itself is aria-hidden so it is not announced twice (got ${iconHidden})`)
} else {
  assert(false, 'a11y: no mark on the marked feed to inspect — the assertions above already say why')
}

// CASE 5 — SSR FIRST PAINT, proven twice.
//
// (a) the raw server HTML already contains the mark — no client JS involved at
//     all; (b) with the client read HELD OPEN, the mark is on screen before any
//     unread response can have landed. (b) is what catches a build that renders
//     from client state only: its final DOM is identical, so a post-settle
//     sample cannot tell the two apart.
const ssrHtml = await (await ctx.request.get(`${BASE}/reader`)).text()
assert(
  ssrHtml.includes('feed-failing-mark'),
  'SSR: the mark is present in the raw server HTML, before any client JS runs',
)

{
  let heldReads = 0
  const holdRead = async (route) => {
    heldReads += 1
    if (heldReads === 1) await sleep(4_000)
    try {
      await route.continue()
    } catch {
      /* torn down mid-sleep; not a finding */
    }
  }
  await page.route('**/app-reader/unread**', holdRead)
  await page.goto(`${BASE}/reader`, { waitUntil: 'domcontentloaded' })
  await sleep(1_000) // deep inside the held read
  const markedDuringHold = await page
    .locator(`[data-testid="feed-row"][data-feed-id="${deadId}"] [data-testid="feed-failing-mark"]`)
    .count()
  await sleep(4_200)
  await page.unroute('**/app-reader/unread**', holdRead)
  assert(heldReads > 0, `SSR: the client read was actually held (${heldReads}) — without this the window does not exist`)
  assert(markedDuringHold === 1, 'SSR: the mark is on screen while the client read is still in flight (no flash-in)')
}

// CASE 6 — MANAGE FEEDS, the second surface, INCLUDING the zero-unread feed
// that has no sidebar row at all.
await openReader()
assert(
  (await sidebarRow(silentId).count()) === 0,
  'precondition: the zero-unread feed has NO sidebar row — which is exactly why the second surface matters',
)

// SURFACE (c) — THE MAIN PANE'S SCOPE STRIP (AC 38, added 2026-08-02)
//
// The third surface, and the one that answers the question at the moment it is
// asked: while you are READING a feed. The sidebar row can be scrolled away and
// on mobile it sits behind the sidebar sheet, so surfaces (a) and (b) are both
// unreachable exactly when you are looking at the feed and wondering why it has
// gone quiet.
//
// TWO CONDITIONS, ASSERTED SEPARATELY, because they differ and conflating them
// would let either become a constant:
//   * the STRIP renders for every scope (All, a folder, a feed) — it is a scope
//     header, always on, so the action bar below it never shifts;
//   * the MARK renders only when that scope is a FAILING FEED. A folder
//     containing a marked feed shows nothing, which is the no-rollup rule.
// The folder and `All` cases are the inverse transitions: without them a build
// that always drew the mark would pass the positive case alone.
await openReader()

const strip = page.locator('[data-testid="scope-strip"]')
const stripLabel = page.locator('[data-testid="scope-strip-label"]')
const stripMark = strip.locator('[data-testid="feed-failing-mark"]')

// --- All scope -------------------------------------------------------------
assert((await strip.count()) === 1, 'strip: renders at `All` scope')
assert((await stripLabel.innerText()).trim() === 'All', `strip: names the All scope (got ${JSON.stringify((await stripLabel.innerText()).trim())})`)
assert((await stripMark.count()) === 0, 'strip: NO mark at `All` scope — no rollup')

// --- a FAILING feed --------------------------------------------------------
await sidebarRow(deadId).click()
await sleep(700)
assert((await strip.count()) === 1, 'strip: still renders with a feed scoped')
const deadLabel = (await stripLabel.innerText()).trim()
assert(deadLabel === 'Health dead', `strip: names the scoped feed (got ${JSON.stringify(deadLabel)})`)
assert((await stripMark.count()) === 1, 'strip: the MARK renders while a failing feed is the scope (AC 38 surface c)')

// The accessible meaning travels with it, not colour alone.
const stripMarkName = (await stripMark.first().innerText().catch(() => '')) || (await stripMark.first().textContent()) || ''
assert(/cannot be reached/i.test(stripMarkName), `strip: the mark carries its meaning as text (got ${JSON.stringify(stripMarkName.trim())})`)

// Contrast against the MAIN PANE's background, which is `--background` and not
// the sidebar tokens surfaces (a) and (b) are measured against.
const stripContrast = await page.evaluate(
  ({ contrastSrc }) => {
    const contrast = eval(contrastSrc)
    const el = document.querySelector('[data-testid="scope-strip"] [data-testid="feed-failing-mark"] svg')
    if (!el) return null
    // Same reasoning as the sidebar block: the glyph is stroked, so its colour
    // is `color`, and reading `backgroundColor` would measure a transparent box
    // and report a nonsense ratio that happens to pass.
    const markColor = getComputedStyle(el).color
    // The main pane paints on `--background`, NOT the sidebar tokens surfaces
    // (a) and (b) are measured against — probed from the document so a token
    // that stops being applied is caught.
    const probe = document.createElement('div')
    probe.style.backgroundColor = 'var(--background)'
    document.body.appendChild(probe)
    const bg = getComputedStyle(probe).backgroundColor
    probe.remove()
    const plainProbe = document.createElement('div')
    plainProbe.style.color = 'var(--warning)'
    document.body.appendChild(plainProbe)
    const plain = getComputedStyle(plainProbe).color
    plainProbe.remove()
    return { ratio: contrast(markColor, bg), plainRatio: contrast(plain, bg), markColor, bg }
  },
  { contrastSrc: CONTRAST_FN },
)
assert(stripContrast !== null, 'strip: the mark on the scope strip can be measured')
if (stripContrast !== null) {
  console.log(`   (strip mark ${stripContrast.markColor} on ${stripContrast.bg} → ${stripContrast.ratio.toFixed(2)}:1; plain --warning would be ${stripContrast.plainRatio.toFixed(2)}:1)`)
  assert(
    stripContrast.ratio >= NON_TEXT_CONTRAST_MIN,
    `strip: the mark clears ${NON_TEXT_CONTRAST_MIN}:1 on the main pane background (got ${stripContrast.ratio.toFixed(2)}:1)`,
  )
}

// --- a HEALTHY feed: the inverse -------------------------------------------
await sidebarRow(healthyId).click()
await sleep(700)
assert((await strip.count()) === 1, 'strip: renders with a healthy feed scoped')
assert((await stripLabel.innerText()).trim() === 'Health healthy', 'strip: names the healthy feed')
assert((await stripMark.count()) === 0, 'strip: NO mark while a HEALTHY feed is the scope')

// --- a FOLDER containing the failing feed: no rollup ------------------------
await folderRow.click()
await sleep(700)
assert((await strip.count()) === 1, 'strip: renders with a folder scoped')
assert((await stripMark.count()) === 0, 'strip: NO mark at FOLDER scope even though it contains a marked feed — no rollup')

// --- axe, with a marked scope on screen ------------------------------------
await sidebarRow(deadId).click()
await sleep(700)
{
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze()
  const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  assert(
    serious.length === 0,
    `strip: axe clean with a marked feed scoped (${serious.length ? serious.map((v) => v.id).join(', ') : 'no serious/critical violations'})`,
  )
}

await page.locator('[data-testid="manage-feeds-link"]').first().click()
await sleep(1500)
const panelMark = (feedId) =>
  page.locator(`[data-testid="sub-row"][data-feed-id="${feedId}"] [data-testid="feed-failing-mark"]`)
const panelRow = (feedId) => page.locator(`[data-testid="sub-row"][data-feed-id="${feedId}"]`)
assert((await panelRow(healthyId).count()) > 0, 'precondition: Manage feeds lists the fixture feeds')
assert((await panelMark(healthyId).count()) === 0, 'Manage feeds: 0 failures wears NO mark')
assert((await panelMark(blipId).count()) === 0, `Manage feeds: ${THRESHOLD - 1} failures (one short) wears NO mark`)
assert((await panelMark(deadId).count()) === 1, `Manage feeds: ${THRESHOLD} failures wears the mark`)
assert(
  (await panelMark(silentId).count()) === 1,
  'Manage feeds: the zero-unread dead feed wears the mark HERE, the only surface it can appear on',
)

// CASE 7 — THE CLEAR IS A REAL SCHEDULED POLL.
//
// Three preconditions, each of which silently no-ops the run if skipped:
//   * the cycle selects on `nextDueAt <= now`, so a feed whose next poll is an
//     hour out is simply not in the batch and `/run` does nothing;
//   * a claim row inside the 60s window makes the poll skip as throttled, which
//     writes no counter;
//   * the feed has to actually SERVE, or the poll fails and the counter climbs.
// The fixture serves, so a successful poll is what resets the counter to 0.
const deadKeys = [deadId, ...(ObjectId.isValid(deadId) ? [new ObjectId(deadId)] : [])]
const feedDoc = await db.collection('feeds').findOne({ _id: { $in: deadKeys.filter((k) => typeof k !== 'string') } })
const feedKey = feedDoc?._id ?? deadId
await db.collection('feedFetchClaims').deleteMany({ feed: String(feedKey) })
// ⚠ BACKDATE THROUGH THE API, NOT THROUGH MONGO. A direct `updateOne` writing an
// ISO STRING into a Date field passes silently and then never matches the due
// query, because Mongo brackets by BSON type: `{ nextDueAt: { $lte: <Date> } }`
// does not compare a string. The first version of this case did exactly that,
// reported "nextDueAt backdated" (the update really did match a document), and
// then measured zero fixture hits. Payload coerces the value on the way in.
const backdated = await setNextDueAt(deadId, new Date(Date.now() - 60 * 60_000).toISOString())
assert(backdated.status < 400, `clear: nextDueAt backdated through the API so the cycle selects this feed (${backdated.status})`)
const dueCheck = await db.collection('feeds').findOne({ _id: feedKey })
assert(
  dueCheck?.nextDueAt instanceof Date && dueCheck.nextDueAt.getTime() < Date.now(),
  `clear: and it landed as a DATE in the past, which is what the due query can actually match (got ${typeof dueCheck?.nextDueAt} ${dueCheck?.nextDueAt})`,
)

const beforeHits = fixtureHits
const runRes = await fetch(`${BASE}/api/payload-jobs/run`, { headers: { Authorization: `Bearer ${CRON_SECRET}` } })
assert(runRes.status < 400, `clear: the cron trigger was accepted (${runRes.status})`)

let cleared = null
for (let i = 0; i < 60 && cleared === null; i++) {
  const doc = await db.collection('feeds').findOne({ _id: feedKey })
  if ((doc?.consecutiveFailures ?? -1) === 0) cleared = doc
  else await sleep(500)
}
assert(cleared !== null, 'clear: a SUCCESSFUL scheduled poll reset consecutiveFailures to 0')
assert(fixtureHits > beforeHits, `clear: the poll actually fetched the feed (${beforeHits} → ${fixtureHits} fixture hits)`)

// And the mark goes, on BOTH surfaces.
await openReader()
assert((await sidebarMark(deadId).count()) === 0, 'clear: the sidebar mark is gone after the successful poll')
await page.locator('[data-testid="manage-feeds-link"]').first().click()
await sleep(1500)
assert((await panelMark(deadId).count()) === 0, 'clear: the Manage feeds mark is gone too')
assert(
  (await panelMark(silentId).count()) === 1,
  'clear: and it cleared only the feed that recovered — the other dead feed still wears its mark',
)

await ctx.close()

// CASE 8 — CONTRAST AND AXE, per theme, against BOTH backgrounds a row paints
// on. Re-seeded because case 7 healed `dead`; `silent` has no sidebar row, so
// `blip` is promoted to the mark for this leg.
await setFailures(blipId, THRESHOLD)

for (const theme of ['light', 'dark']) {
  const tctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
  const tpage = await tctx.newPage()
  const themedEmail = `gate-feedhealth-${theme}-${stamp}@riverbed.test`
  await tpage.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await tpage.fill('input[type="email"]', themedEmail)
  await tpage.click('button:text-is("Email me a code")')
  await tpage.waitForSelector('input[inputmode="numeric"]')
  let otp = null
  for (let i = 0; i < 12 && !otp; i++) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(themedEmail)}&limit=5`).then((r) => r.json())
    otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(400)
  }
  await tpage.fill('input[inputmode="numeric"]', otp)
  await tpage.click('button:text-is("Sign in")')
  await tpage.waitForURL(`${BASE}/reader`, { timeout: 15000 })
  await applyTheme({ context: tctx, page: tpage, base: BASE, theme })
  await tctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: blipId, mode: 'triage' } })
  await tpage.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await sleep(1500)

  const mark = tpage.locator('[data-testid="feed-failing-mark"]').first()
  assert((await mark.count()) > 0, `${theme}: a mark is rendered, so there is something to measure`)
  if ((await mark.count()) === 0) {
    await tctx.close()
    continue
  }

  const measured = await tpage.evaluate(
    ({ contrastSrc, cascadeSrc, min }) => {
      const contrast = eval(contrastSrc)
      // Every probe is appended INSIDE whichever element carries `data-theme`,
      // and `readerTheme.mjs` is the one place that decides which one that is. A
      // probe on `document.body` sits outside the reader root and resolves the
      // tokens <html> happens to hold, a different cascade from the one the mark
      // paints in.
      const { host: root, onReaderRoot } = eval(cascadeSrc)()
      // Nothing below measures the mark's own cascade without it, so the run
      // stops on the caller's precondition rather than throwing a raw
      // TypeError out of this realm.
      if (!onReaderRoot) return { onReaderRoot: false }
      const el = document.querySelector('[data-testid="feed-failing-mark"] svg')
      // The icon is a stroked lucide glyph, so its COLOUR is `color`, not a
      // background. Reading `backgroundColor` here would measure a transparent
      // box and report a nonsense ratio that happens to pass.
      const markColor = getComputedStyle(el).color
      // BOTH row backgrounds, read from the document rather than from memory:
      // a row paints on --sidebar normally and --sidebar-accent when active.
      const probeOf = (token) => {
        const p = document.createElement('div')
        p.style.backgroundColor = `var(${token})`
        root.appendChild(p)
        const c = getComputedStyle(p).backgroundColor
        p.remove()
        return c
      }
      const sidebar = probeOf('--sidebar')
      const accent = probeOf('--sidebar-accent')
      const plainWarning = (() => {
        const p = document.createElement('div')
        p.style.color = 'var(--warning)'
        root.appendChild(p)
        const c = getComputedStyle(p).color
        p.remove()
        return c
      })()
      return {
        onReaderRoot: true,
        markColor,
        sidebar,
        accent,
        plainWarning,
        onSidebar: contrast(markColor, sidebar),
        onAccent: contrast(markColor, accent),
        plainOnSidebar: contrast(plainWarning, sidebar),
        plainOnAccent: contrast(plainWarning, accent),
        min,
      }
    },
    { contrastSrc: CONTRAST_FN, cascadeSrc: CASCADE_HOST_SRC, min: NON_TEXT_CONTRAST_MIN },
  )
  precondition(
    measured.onReaderRoot,
    `${theme}: the reader root carrying data-theme is absent, so every probe below would resolve the wrong cascade`,
  )

  // The palette control runs BEFORE anything is judged against a threshold: the
  // ratios below are only evidence about a theme once that theme is proven to be
  // the one on screen (#120).
  await assertThemeApplied({ page: tpage, theme, assert })

  assert(
    typeof measured.onSidebar === 'number' && measured.onSidebar >= NON_TEXT_CONTRAST_MIN,
    `${theme}: the mark (${measured.markColor}) on --sidebar (${measured.sidebar}) is ${measured.onSidebar?.toFixed(2)}:1, at or above ${NON_TEXT_CONTRAST_MIN}:1`,
  )
  assert(
    typeof measured.onAccent === 'number' && measured.onAccent >= NON_TEXT_CONTRAST_MIN,
    `${theme}: the mark on --sidebar-accent (${measured.accent}), the ACTIVE row's background, is ${measured.onAccent?.toFixed(2)}:1`,
  )

  // The token that was NOT chosen, measured rather than remembered. In light
  // plain --warning must FAIL, which is the whole reason --warning-strong
  // exists; in dark it passes, and that asymmetry is why a single-theme check
  // would have shipped it.
  if (theme === 'light') {
    assert(
      measured.plainOnSidebar < NON_TEXT_CONTRAST_MIN && measured.plainOnAccent < NON_TEXT_CONTRAST_MIN,
      `light: plain --warning (${measured.plainWarning}) is ${measured.plainOnSidebar?.toFixed(2)}:1 / ${measured.plainOnAccent?.toFixed(2)}:1 here — BELOW ${NON_TEXT_CONTRAST_MIN}:1, the measured reason the mark does not use it`,
    )
  } else {
    assert(
      measured.plainOnSidebar >= NON_TEXT_CONTRAST_MIN,
      `dark: plain --warning is ${measured.plainOnSidebar?.toFixed(2)}:1 here and WOULD pass — the asymmetry that makes a single-theme check unsafe`,
    )
  }

  const results = await new AxeBuilder({ page: tpage }).withTags(TAGS).analyze()
  const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  assert(
    serious.length === 0,
    `${theme}: axe clean on a sidebar containing a marked row (${serious.length ? serious.map((v) => v.id).join(', ') : 'no serious/critical violations'})`,
  )

  await tctx.close()
}

await new Promise((r) => fixture.close(r))
await browser.close()
await mongo.close()

console.log(failures === 0 ? '\ngate-feed-health: PASS' : `\ngate-feed-health: ${failures} failure(s)`)
process.exit(failures === 0 ? 0 : 1)
