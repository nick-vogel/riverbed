// Layout coercion gate — phase 1 (article layout residue), AC 2 half (a),
// CLIENT side.
//
// `coerceLayout` used to be applied in exactly ONE place, `getReaderBootstrapFn`.
// `reader.tsx` then re-read the RAW stored preference at two more sites and
// coerced at neither: the `/api/users/me` mount effect, and `reloadPref`'s
// post-write reconcile. A retired layout value such as `'article'` is TRUTHY, so
// it sailed through both guards and `ROW_HEIGHTS[layout][…]` indexed an entry
// that no longer exists. Measured on 2026-08-21: a correct SSR first paint,
// then, about a second later, when the mount effect's read landed —
//
//   layoutPressed: "none", reader-toolbar: 0, errorBoundary: 1
//   body: "Something went wrong! | Cannot read properties of undefined (reading 'comfortable')"
//
// ⚠ A `pageerror` WATCHER CANNOT SEE THIS AND MUST NOT BE USED AS THE GATE.
// React's error boundary CATCHES the throw, so `page.on('pageerror')` stayed
// completely empty for the whole of that run while the reader was visibly dead.
// A gate built on "no page errors" passes against the broken build. Every
// assertion here is therefore POSITIVE and read off the rendered DOM: the
// toolbar is present, no error boundary is showing, and a real layout control is
// pressed.
//
// ⚠ AND IT MUST ASSERT AFTER THE MOUNT EFFECT HAS SETTLED, never on first paint.
// The SSR bootstrap already coerces, so the first paint is correct even on the
// broken build. The assertions below wait for the `/api/users/me` response the
// mount effect issues, and then for the render it triggers.
//
//   Case A — the MOUNT EFFECT. A stored `'article'` seeded by raw driver, read
//            back by the client, still renders the reader in list layout.
//   Case B — the RECONCILE. `/api/users/me` is made to answer `'article'` while
//            the user's live choice is Grid. The reader must survive it AND
//            keep Grid: when the coercion yields `null` the state is LEFT
//            UNTOUCHED rather than reset to `'list'`, so an invalid server
//            answer cannot snap a live client choice out from under the reader.
//
// Case B installs its route only AFTER a clean page load, on purpose: the mount
// effect has already run by then, so the two cases fail independently and the
// step's mutation test (revert the mount-effect coercion only) reds Case A alone.
//
// The fixture user is created per run and deleted at the end. `matrix-admin` is
// only ever used as the bootstrap token for creating the feed, and is never
// mutated: other gates depend on its recorded preference values.
import { chromium } from 'playwright'
import { MongoClient } from 'mongodb'

import { cleanupFixtures } from './_fixture-cleanup.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

// The value this whole gate is about. Hard-coded as a string rather than
// imported, because the point is that the TYPE no longer admits it: `Layout` is
// `'list' | 'grid'`, so nothing in `src/` can hand this gate the literal any
// more. It is data that a real database still holds.
const RETIRED_LAYOUT = 'article'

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
  console.error('gate-layout-coercion: cannot bootstrap admin')
  process.exit(1)
}

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()
await db.collection('rateLimit').deleteMany({})
await db.collection('authOtpCounters').deleteMany({})

const stamp = Date.now()
const PREFIX = `gate-layout-coercion-${stamp}`
const EMAIL = `${PREFIX}@riverbed.test`

// A feed with items, so the unread view is the real reading list rather than an
// empty state. The layout control renders in the unread view only.
const feedId = (
  await api('POST', '/feeds', {
    token: adminToken,
    body: { canonicalUrl: `${PREFIX}.invalid/f`, url: `https://${PREFIX}.invalid/f`, title: 'Coercion Outlet' },
  })
).json?.doc?.id
for (let i = 0; i < 6; i++) {
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: feedId,
      guidHash: `${PREFIX}-${i}`,
      title: `Coercion fixture ${i}`,
      url: `https://${PREFIX}.invalid/a${i}`,
      summary: 'A fixture article for the layout coercion gate.',
      publishedAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
    },
  })
}
assert(Boolean(feedId), 'admin fixture feed + items created')

const otpLogin = async (page, email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email)
  await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp = null
  for (let i = 0; i < 25 && !otp; i++) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(400)
  }
  if (!otp) throw new Error('gate-layout-coercion: no OTP arrived in Mailpit')
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`, { timeout: 15000 })
}

// ⚠ `serviceWorkers: 'block'`, for the same reason gate-optimistic-settings
// blocks them: `public/sw.js` is a pass-through the reader registers, and it
// re-issues requests from its own thread, which defeats both `page.route` (Case
// B rewrites a response) and the response watcher this gate settles on.
const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
const page = await ctx.newPage()

// Recorded but NEVER asserted on, and the comment is the assertion's warning
// label: the crash this gate exists for produces ZERO page errors because the
// boundary catches it. This list is diagnostic output for a failing run only.
const pageErrors = []
page.on('pageerror', (err) => pageErrors.push(String(err?.message ?? err)))

// Counts the mount effect's own read, so "the mount effect has settled" is
// waited for rather than slept through.
let meReads = 0
page.on('response', (res) => {
  if (res.url().includes('/api/users/me') && res.request().method() === 'GET') meReads += 1
})

try {
  await otpLogin(page, EMAIL)
  await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })

  const userDoc = await (async () => {
    for (let i = 0; i < 40; i++) {
      const found = await db.collection('users').findOne({ email: EMAIL })
      if (found) return found
      await sleep(250)
    }
    return null
  })()
  assert(Boolean(userDoc), 'fixture: the signed-in user has a Payload users document')
  if (!userDoc) throw new Error('gate-layout-coercion: no Payload user for the fixture email')

  const storedLayout = async () => (await db.collection('users').findOne({ _id: userDoc._id }))?.layout ?? null

  const pressedLayout = () =>
    page.evaluate(
      () =>
        ['list', 'grid'].find(
          (opt) => document.querySelector(`[data-testid="layout-${opt}"]`)?.getAttribute('aria-pressed') === 'true',
        ) ?? 'none',
    )
  const toolbarCount = () => page.locator('[data-testid="reader-toolbar"]').count()
  // TanStack Router's default error component, which is what the reader falls
  // into. Its heading is a `<strong>` with exactly this text.
  const errorBoundaryCount = () => page.locator('strong:text-is("Something went wrong!")').count()
  const boundaryText = async () =>
    (await errorBoundaryCount()) === 0
      ? 'none'
      : ((await page.locator('body').innerText()) ?? '').slice(0, 200).replace(/\s+/g, ' ')

  // Loads the reader and waits for the client's own `/api/users/me` read to land
  // AND for the render it schedules. Asserting before this point tests the SSR
  // paint, which is correct even on the broken build.
  const openReaderAndSettle = async () => {
    const before = meReads
    await page.goto(`${BASE}/reader`, { waitUntil: 'domcontentloaded' })
    for (let i = 0; i < 120 && meReads === before; i++) await sleep(50)
    const settled = meReads > before
    await sleep(1200)
    return settled
  }

  // ── Case A — the /api/users/me MOUNT EFFECT re-read.
  {
    const seed = await db.collection('users').updateOne({ _id: userDoc._id }, { $set: { layout: RETIRED_LAYOUT } })
    assert(seed.modifiedCount === 1, `A setup: the raw driver seeded layout: '${RETIRED_LAYOUT}' on the fixture user`)
    assert((await storedLayout()) === RETIRED_LAYOUT, `A setup: the database really holds '${RETIRED_LAYOUT}' before the load`)

    const settled = await openReaderAndSettle()
    assert(settled, 'A setup: the client mount effect really issued its /api/users/me read, so this is not a first-paint assertion')

    // ⚠ The database is re-read HERE, after the render, so the case cannot pass
    // because something repaired the data underneath it. What is being proven is
    // that the CLIENT coerced a value that is still stored.
    assert(
      (await storedLayout()) === RETIRED_LAYOUT,
      `A: the stored value is still '${RETIRED_LAYOUT}' at assertion time, so the client coerced rather than the data being repaired`,
    )

    const toolbars = await toolbarCount()
    const boundaries = await errorBoundaryCount()
    const pressed = await pressedLayout()
    assert(
      toolbars === 1 && boundaries === 0 && pressed === 'list',
      `a stored ${RETIRED_LAYOUT} layout still renders the reader, in list layout` +
        ` (toolbar: ${toolbars}, error boundary: ${boundaries}, pressed: ${pressed}, boundary text: ${await boundaryText()})`,
    )
  }

  // ── Case B — `reloadPref`'s post-write RECONCILE re-read.
  //
  // The reconcile is a second raw read of the same field, and it fires after
  // every accepted preference write. Rewriting the response is the only way to
  // put an invalid value in front of it: an accepted layout write leaves the
  // database holding a VALID layout by definition, so the stored-value route
  // used by Case A cannot reach this site at all.
  {
    // Back to a valid stored value first, so Case B's own page load is clean and
    // the mount effect is not what is under test here.
    await db.collection('users').updateOne({ _id: userDoc._id }, { $set: { layout: 'list' } })
    const settled = await openReaderAndSettle()
    assert(settled, 'B setup: the reader loaded cleanly on a valid stored layout')
    assert((await pressedLayout()) === 'list', 'B setup: the layout control starts on List')

    // Installed only NOW, with the mount effect already done, so a mutation to
    // the mount-effect coercion reds Case A and leaves this case alone.
    await page.route('**/api/users/me', async (route) => {
      if (route.request().method() !== 'GET') return route.continue()
      const real = await route.fetch()
      let body = await real.text()
      try {
        const j = JSON.parse(body)
        if (j?.user) j.user.layout = RETIRED_LAYOUT
        body = JSON.stringify(j)
      } catch {
        /* leave a non-JSON body alone; the assertions below will say so */
      }
      return route.fulfill({ status: real.status(), contentType: 'application/json', body })
    })

    // A real, ACCEPTED layout write. Its reconcile then reads the rewritten
    // answer. Without that read every assertion below holds untouched, so it is
    // waited for and asserted first.
    const readsBeforeClick = meReads
    await page.click('[data-testid="layout-grid"]')
    for (let i = 0; i < 120 && meReads === readsBeforeClick; i++) await sleep(50)
    assert(meReads > readsBeforeClick, 'B setup: the reconcile really re-read /api/users/me after the click')
    await sleep(1200)

    const toolbars = await toolbarCount()
    const boundaries = await errorBoundaryCount()
    const pressed = await pressedLayout()
    assert(
      toolbars === 1 && boundaries === 0,
      `B: a reconcile answering '${RETIRED_LAYOUT}' does not kill the reader` +
        ` (toolbar: ${toolbars}, error boundary: ${boundaries}, boundary text: ${await boundaryText()})`,
    )
    // The `null` decision, made visible: leave the layout state untouched. A
    // fallback to `'list'` would also survive the crash and would look fine on
    // the assertion above, and it would have snapped the user off the choice
    // they just made. This is the assertion that separates the two.
    assert(
      pressed === 'grid',
      `B: an uncoercible reconcile answer LEAVES the live choice alone — Grid is still pressed, not reset to List (pressed: ${pressed})`,
    )
    await page.unroute('**/api/users/me')
  }

  await db.collection('users').updateOne({ _id: userDoc._id }, { $set: { layout: 'list' } })
} catch (crash) {
  failures += 1
  console.error(`FAIL: the gate CRASHED before finishing — ${crash?.message ?? crash}`)
  console.error(crash?.stack ?? '')
  if (pageErrors.length) console.error(`page errors seen: ${pageErrors.join(' | ')}`)
  try {
    console.error(`page url at crash: ${page.url()}`)
    console.error(`page text at crash: ${((await page.locator('body').innerText()) ?? '').slice(0, 400).replace(/\s+/g, ' ')}`)
  } catch {
    /* the page may be gone entirely */
  }
} finally {
  await browser.close().catch(() => {})
  // Every fixture this gate makes is scoped to its own stamp, and the fixture
  // user is deleted outright, so nothing it seeded with the retired value can
  // outlive the run — including a run that crashed.
  await cleanupFixtures({ feeds: new RegExp(PREFIX), users: new RegExp(PREFIX) })
  const own = await db.collection('users').countDocuments({ email: EMAIL })
  assert(own === 0, `cleanup: this run's fixture user is gone (${own} left)`)
  // ⚠ A NOTE, DELIBERATELY NOT AN ASSERTION, and this was decided from a real
  // false failure rather than from caution. A database-wide "nobody holds the
  // retired layout" check reds on documents this gate never created: two runs
  // out of six caught a concurrent `probe-layout-<stamp>@riverbed.test` fixture
  // that another process in the same database had mid-flight, and it was gone
  // again seconds later. That is the migration script's subject, not this
  // gate's, and a gate that fails on a neighbour's in-flight fixture teaches
  // people to re-run it until it is green. The emails are NAMED so the line is
  // actionable when it does appear — the first run reported a bare count of 1
  // and there was then no way to tell whose document it was.
  const strays = await db
    .collection('users')
    .find({ layout: RETIRED_LAYOUT }, { projection: { email: 1 } })
    .toArray()
  console.log(
    strays.length === 0
      ? `note: no user in this database holds layout: '${RETIRED_LAYOUT}'`
      : `note: ${strays.length} user(s) hold layout: '${RETIRED_LAYOUT}', none of them this gate's — ${strays.map((d) => d.email).join(', ')}`,
  )
  await mongo.close()
}

if (failures > 0) {
  console.error(`gate-layout-coercion: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-layout-coercion: all assertions passed')
