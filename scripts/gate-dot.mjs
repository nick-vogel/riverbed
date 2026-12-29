// Phase 2 Step 4 gate: the new-items dot (spec AC 9, AC 10).
//
// A browser gate, because the deliverable is a rendered affordance and its
// accessible name — neither of which a request/response gate can see.
// `gate-probe.mjs` already covers the endpoint's answers; this covers what the
// reader does with them.
//
// AC 9 says the dot appears "within one cadence" of a server-side insert, and the
// steady cadence is two minutes in the source. The gate covers those two minutes, and
// every other stretch of polling, on the page's own clock (`lib/page-clock.mjs`). The
// app's timers and the gate's wait both run on it, so they cannot come apart, and the
// real cadence is asserted without a real wait. The assertions that are NOT about
// cadence (clear, no-reappearance, reappear-on-new) use the dev acceleration seam,
// which makes them stronger rather than weaker: five probes in fifteen seconds of page
// time is more evidence than one probe in two minutes.
import { MongoClient, ObjectId } from 'mongodb'
import { chromium } from 'playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { pageClock } from './lib/page-clock.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

// Must match STEADY_MS in useNewItemsProbe.ts. The clock makes this wait short, so
// there is never a reason to lower the number.
const STEADY_MS = 120_000
// Slack for React's paint and the one-second steps the gate looks in. The assertion is
// "within one cadence", not "at exactly one cadence". A slow machine needs no more than
// this, because page time stands still while a probe is in flight.
const CADENCE_SLACK_MS = 5_000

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

const login = async (creds) => (await api('POST', '/users/login', { body: creds })).json?.token ?? null

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()
await db.collection('rateLimit').deleteMany({})
await db.collection('authOtpCounters').deleteMany({})

let adminToken = await login(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await login(ADMIN))
}
if (!adminToken) {
  console.error('gate-dot: cannot bootstrap admin')
  await mongo.close()
  process.exit(1)
}

const stamp = Date.now()
const READER_EMAIL = `gate-dot-${stamp}@riverbed.test`

const browser = await chromium.launch()
const ctx = await browser.newContext()
const page = await ctx.newPage()

// Count probe requests, so an assertion that the dot stayed away can prove the
// poll was actually running while it stayed away. Without this, "no dot after
// 15 seconds" passes identically against a loop that has stopped entirely.
const probeHits = []
page.on('request', (r) => {
  if (r.url().includes('/app-reader/probe')) probeHits.push(Date.now())
})
const probesSince = (t0) => probeHits.filter((t) => t >= t0).length

// Riverbed is passwordless: `/login` offers a magic link, an email code and a
// passkey, and no password field at all.
const otpLogin = async (email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email)
  await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp = null
  for (let i = 0; i < 20 && !otp; i += 1) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(400)
  }
  if (!otp) throw new Error('gate-dot: no OTP arrived in Mailpit')
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`, { timeout: 20_000 })
}

await otpLogin(READER_EMAIL)

// Fixtures — a feed the reader is subscribed to, with something already in it.
//
// ASSERT EVERY FIXTURE. `gate-probe`'s first run reported a product failure that
// was really a fixture failure, and a silently-missing subscription here would
// make "no dot" pass for the wrong reason in three separate places.
const users = await api('GET', `/users?where[email][equals]=${encodeURIComponent(READER_EMAIL)}&limit=1`, {
  token: adminToken,
})
const readerId = users.json?.docs?.[0]?.id ? String(users.json.docs[0].id) : null
assert(Boolean(readerId), `fixture: the OTP user resolves to an id (${readerId})`)

const feedUrl = `https://dot.test/${stamp}.xml`
const feed = await api('POST', '/feeds', {
  token: adminToken,
  body: { title: `dot-feed-${stamp}`, url: feedUrl, canonicalUrl: feedUrl },
})
const feedId = feed.json?.doc?.id ? String(feed.json.doc.id) : null
assert(Boolean(feedId), `fixture: feed created (status ${feed.status})`)

const sub = await api('POST', '/subscriptions', { token: adminToken, body: { user: readerId, feed: feedId } })
// Checks OWNERSHIP, not just the status code, and a mutation run is why.
// Pointing this create at a user id that does not exist returns 201 — Payload
// does not refuse a dangling relationship here — so `status < 400` said "fixture
// created" about a subscription belonging to nobody. The gate still failed, five
// assertions later and blaming the dot, which is exactly the fixture-failure-
// wearing-a-product-failure's-clothes this repo keeps paying for.
const relId = (v) => (v && typeof v === 'object' ? String(v.id) : v == null ? '' : String(v))
const subOwner = relId(sub.json?.doc?.user)
const subFeed = relId(sub.json?.doc?.feed)
assert(
  sub.status < 400 && subOwner === String(readerId) && subFeed === String(feedId),
  `fixture: subscription created FOR THIS READER on this feed (status ${sub.status}, user ${subOwner || 'none'}, feed ${subFeed || 'none'})`,
)

if (!readerId || !feedId || sub.status >= 400 || subOwner !== String(readerId)) {
  console.error('gate-dot: fixtures failed, every assertion below would be meaningless')
  await browser.close()
  await mongo.close()
  process.exit(1)
}

const addItem = async (label) => {
  const res = await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: feedId,
      title: label,
      guidHash: `${label}-${stamp}`,
      url: `https://dot.test/${label}-${stamp}`,
      publishedAt: new Date().toISOString(),
    },
  })
  return res.status < 400
}

// Seed one item so the reader has a feed row (the Refresh toolbar renders only
// when `folders.length > 0`) and a non-empty first read to derive a cursor from.
assert(await addItem('seed'), 'fixture: seed item created')

// Cleanup, defined here so it exists before anything can throw.
//
// A gate that seeds bulk data and leaves it behind is a defect in the gate: this
// phase already lost a session to fixture residue that pushed the dev database
// past 20,000 items, at which point the browser gates degraded and failed in ways
// that impersonated product defects. This gate now seeds 507 items, so leaving
// them is not a housekeeping preference.
//
// Every `waitForFunction` and `click` below throws on timeout, and a top-level
// throw in a module skips any cleanup written at the bottom — a review caught
// exactly that. So cleanup runs from the error handlers too, and is idempotent.
//
// Scoped to THIS run's ids so a concurrent lane's fixtures are never touched.
// `matrix-admin` is deliberately never deleted: every gate bootstraps through it,
// and removing it would leave them all unable to authenticate.
let cleanedUp = false
const cleanup = async () => {
  if (cleanedUp) return
  cleanedUp = true
  try {
    const readerOid = readerId ? new ObjectId(readerId) : null
    // The reader is torn down even when there is NO feed. `if (!feedId) return`
    // sat here and abandoned an already-created OTP user, which is the partial
    // fixture this gate can actually produce: the login succeeds, the feed create
    // fails, and the user was left behind with no cleanup path in any later run.
    if (!feedId) {
      if (readerOid) {
        await db.collection('refresh-outcomes').deleteMany({ user: readerOid })
        await db.collection('users').deleteOne({ _id: readerOid })
      }
      return
    }
    const feedOid = new ObjectId(feedId)
    const itemIds = await db.collection('items').distinct('_id', { feed: feedOid })
    await db.collection('item-states').deleteMany({ item: { $in: itemIds } })
    await db.collection('items').deleteMany({ feed: feedOid })
    await db.collection('subscriptions').deleteMany({ feed: feedOid })
    await db.collection('feeds').deleteOne({ _id: feedOid })
    if (readerOid) {
      await db.collection('refresh-outcomes').deleteMany({ user: readerOid })
      await db.collection('users').deleteOne({ _id: readerOid })
    }
    // Counts the feed, the subscription and the reader too, not just items. The
    // items-only version would pass while the feed and user survived, which is the
    // residue class the early-exit path below can produce.
    const leftoverItems = await db.collection('items').countDocuments({ feed: feedOid })
    const leftoverFeeds = await db.collection('feeds').countDocuments({ _id: feedOid })
    const leftoverSubs = await db.collection('subscriptions').countDocuments({ feed: feedOid })
    const leftoverUsers = readerOid ? await db.collection('users').countDocuments({ _id: readerOid }) : 0
    const residue = leftoverItems + leftoverFeeds + leftoverSubs + leftoverUsers
    assert(
      residue === 0,
      `cleanup: this run's fixtures are gone (${leftoverItems} items, ${leftoverFeeds} feeds, ${leftoverSubs} subs, ${leftoverUsers} users left behind)`,
    )
  } catch (e) {
    // COUNTS AS A FAILURE. Swallowing it would make this quieter than the
    // unguarded cleanup it replaced: a throw used to reject the module and exit
    // non-zero, where a bare `console.error` prints `0 failure(s)` and exits 0
    // with all 507 fixtures still in the database — reporting the exact residue
    // condition that cost a session on 2026-07-28 as a pass. The `leftover`
    // assertion above is the last statement in the `try`, so an earlier throw
    // skips the only check that would have caught it.
    failures += 1
    console.error(`FAIL: cleanup threw, fixtures may remain for feed ${feedId}: ${e.message}`)
  }
}

// A throw anywhere below lands here rather than skipping cleanup entirely.
const bail = async (label, err) => {
  console.error(`\n${label}: ${err?.message ?? err}`)
  // `finally`, so a rejecting close cannot leave this function's own promise
  // unhandled — that would re-enter via `unhandledRejection` with `cleanedUp`
  // already true, skip cleanup, and never reach the exit.
  try {
    await cleanup()
    try {
      await browser.close()
    } catch {
      /* already closed */
    }
    await mongo.close()
  } finally {
    console.error(`\n${failures} failure(s) — aborted before the end`)
    process.exit(1)
  }
}
process.on('unhandledRejection', (e) => void bail('gate-dot aborted (unhandled rejection)', e))
process.on('uncaughtException', (e) => void bail('gate-dot aborted (uncaught exception)', e))

const clock = await pageClock(page, { path: '/app-reader/probe' })
/** Let the page poll through `ms` of its own time. */
const poll = async (ms) => {
  await clock.hold()
  await clock.advance(ms)
  await clock.release()
}

await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await sleep(1500)

const refreshBtn = page.getByTestId('refresh-scope')
const dot = page.getByTestId('new-items-dot')
// Playwright computes the real accessible name for a role selector, so this is
// an accname assertion and not a text search: it fails if the sr-only span goes
// away, and it would fail identically if the dot were colour-alone.
const namedRefresh = page.getByRole('button', { name: /New items available/i })

const refreshPresent = await refreshBtn.isVisible()
assert(refreshPresent, 'the Refresh control is present (the dot has somewhere to live)')

// The seam has to exist or the three accelerated assertions below are all
// vacuous — they would "pass" by never triggering a probe.
{
  const present = await page.evaluate(() => typeof window.__riverbedAccelerateProbe === 'function')
  assert(present, 'dev test seam __riverbedAccelerateProbe is exposed (accelerated assertions are reachable)')
  if (!present) {
    await browser.close()
    await mongo.close()
    process.exit(1)
  }
}

// Baseline. Forced through a REAL probe rather than asserted at t=0, when no
// probe has run yet — "no dot before anything has been asked" is not evidence.
{
  const t0 = Date.now()
  await page.evaluate(() => window.__riverbedAccelerateProbe())
  await poll(8000)
  assert(probesSince(t0) >= 1, `baseline: at least one probe actually ran (${probesSince(t0)})`)
  assert(!(await dot.isVisible()), 'no dot when nothing has arrived since the read')
  assert((await namedRefresh.count()) === 0, 'the Refresh control carries no new-items name when there is no dot')
  await page.evaluate(() => window.__riverbedResetProbeAcceleration())
}

// AC 9 — appears within one cadence of a server-side insert. At the real
// cadence; see the header.
{
  await sleep(500)
  assert(await addItem('arrival-1'), 'fixture: arrival-1 inserted server-side')
  console.log(`waiting up to ${(STEADY_MS + CADENCE_SLACK_MS) / 1000}s of page time for the dot at the real steady cadence…`)
  let appeared = null
  await clock.hold()
  for (let waited = 0; waited < STEADY_MS + CADENCE_SLACK_MS && appeared === null; waited += 1000) {
    await clock.advance(1000)
    if (await dot.isVisible()) appeared = waited + 1000
  }
  await clock.release()
  // The message is the SAME either way, on purpose. An earlier version said
  // "the dot appeared 119s after…" on success and something else on failure,
  // which made the mutation harness unable to match one assertion across both
  // outcomes — the evidence trail has to survive the thing being broken.
  assert(
    appeared !== null,
    `AC 9: the dot appears within one cadence of a server-side insert ` +
      `(${appeared === null ? `never appeared in ${(STEADY_MS + CADENCE_SLACK_MS) / 1000}s` : `${appeared / 1000}s`})`,
  )
}

// Everything below reads the dot element, so establish it EXISTS as its own
// assertion first and gate the reads on it.
//
// This is not defensive noise: a mutation run proved it. With the dot removed
// entirely, `dot.evaluate()` threw on the missing element and killed the whole
// run at this line, so the four assertions after it never executed and could not
// be shown to bite. A gate has to keep reporting when the thing is broken —
// that is the only condition it exists for.
const dotCount = await dot.count()
assert(dotCount === 1, `AC 9: exactly one dot element is present (${dotCount})`)

// AC 9 — an accessible name, not colour alone.
assert((await namedRefresh.count()) === 1, 'AC 9: the dot carries an accessible name on the Refresh control')

// AC 9 — "on the Refresh control", literally. The dot being a DESCENDANT of the
// button is what makes it read as that control's state rather than as a loose
// mark near it, and it is also what folds the sr-only text into the button's
// accessible name.
{
  const inside = dotCount === 1 ? await refreshBtn.locator('[data-testid="new-items-dot"]').count() : 0
  assert(inside === 1, `AC 9: the dot lives inside the Refresh control (${inside})`)
}

// AC 9 — "a dot, no number". The probe asks whether, never how many, so a count
// would be information the endpoint deliberately does not buy.
{
  // `textContent()` auto-waits and THROWS on a missing element — the last
  // unguarded read in this gate, and a mutation run that removed the toolbar
  // proved it killed the run here, five assertions short of the end. Every read
  // of a possibly-absent element in this file is guarded for that reason.
  const label = refreshPresent ? (((await refreshBtn.textContent()) ?? '').trim()) : ''
  assert(refreshPresent && !/\d/.test(label), `AC 9: the Refresh control carries no count while the dot is up ("${label}")`)
}

// AC 9 — and it is actually orange. Asserted by channel ordering rather than a
// hex, so a brand-token tweak does not fail the gate while a dot rendered in the
// wrong colour still does. Both themes' ember values are warm (light #d5772c,
// dark #e68a45), so this holds in either.
{
  const bg = dotCount === 1 ? await dot.evaluate((el) => getComputedStyle(el).backgroundColor) : null
  const [r, g, b] = (bg?.match(/\d+/g) || []).map(Number)
  assert(
    Number.isFinite(r) && r > g && g > b && r >= 160,
    `AC 9: the dot renders orange (${bg ?? 'no dot to read'} — expects r > g > b, warm)`,
  )
}

// AC 10 — clears when the list is re-read.
{
  // Guarded on the control existing, for the same reason the dot reads are:
  // with no Refresh control to click, an unguarded `click()` times out and
  // throws, and the run dies before it can REPORT that the tap never happened.
  // A gate that crashes instead of failing has stopped being evidence.
  if (refreshPresent) {
    await refreshBtn.click()
    // Wait for the button to come out of its refreshing state rather than
    // guessing a duration.
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="refresh-scope"]')?.hasAttribute('disabled'),
      undefined,
      { timeout: 60_000 },
    )
    await sleep(1000)
  }
  assert(refreshPresent && !(await dot.isVisible()), 'AC 10: the dot clears when the list is re-read')
  assert(refreshPresent && (await namedRefresh.count()) === 0, 'AC 10: the accessible name goes with it')
}

// AC 10 — and does not come back on its own. Accelerated, so this is five
// probes' worth of evidence rather than one.
{
  const t0 = Date.now()
  await page.evaluate(() => window.__riverbedAccelerateProbe())
  await poll(15_000)
  const probes = probesSince(t0)
  assert(probes >= 3, `AC 10: the poll was live throughout the no-reappearance window (${probes} probes)`)
  assert(!(await dot.isVisible()), `AC 10: the dot does not reappear on its own (${probes} probes, no dot)`)
}

// Positive control. Without it, everything above passes against a dot that is
// simply broken and never renders at all.
{
  assert(await addItem('arrival-2'), 'fixture: arrival-2 inserted server-side')
  let back = false
  await clock.hold()
  for (let i = 0; i < 20 && !back; i += 1) {
    await clock.advance(1000)
    back = await dot.isVisible()
  }
  await clock.release()
  assert(back, 'positive control: a SECOND arrival raises the dot again, so the clear was not permanent')
  assert((await namedRefresh.count()) === 1, 'positive control: and it carries its accessible name again')
  await page.evaluate(() => window.__riverbedResetProbeAcceleration())
}

// AC 10 regression: READING the newest item must not resurrect the dot.
//
// This is here because the defect it guards shipped. The cursor used to be
// derived from the items the list RETURNED, and the list excludes read items
// while the probe does not — so reading the newest item moved the cursor
// BACKWARDS, the probe then found that same item again, and the dot stuck on
// permanently with Refresh unable to clear it.
//
// Every fixture in this phase, including the block above, left the newest item
// unread, which is the one shape where the bug cannot appear. That is why five
// gates and 41 mutants all missed it. The mark below is the whole point of this
// block: it is the state a reader is in within seconds of scrolling, because
// River auto-marks as you go.
{
  // Refresh first, so the dot is down and the cursor is current.
  if (refreshPresent) {
    await refreshBtn.click()
    await page.waitForFunction(() => !document.querySelector('[data-testid="refresh-scope"]')?.hasAttribute('disabled'), undefined, {
      timeout: 60_000,
    })
  }
  await sleep(1000)
  assert(!(await dot.isVisible()), 'regression precondition: the dot is down before anything is marked read')

  // Mark the NEWEST item read, through the same endpoint the reader's own
  // auto-mark uses, with the page's session.
  const marked = await page.evaluate(async () => {
    const list = await fetch('/app-reader/unread', { credentials: 'include' }).then((r) => r.json())
    const items = list?.items ?? []
    if (!items.length) return { ok: false, reason: 'no items to mark' }
    const newest = items.reduce((a, b) => (a.createdAt > b.createdAt ? a : b))
    const res = await fetch('/app-items/mark', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemId: newest.id, action: 'read' }),
    })
    return { ok: res.ok, title: newest.title, before: list.cursor }
  })
  assert(marked.ok, `fixture: the newest item was marked read (${marked.title ?? marked.reason})`)

  // Re-read. Under the defect this is where the cursor went backwards.
  if (refreshPresent) {
    await refreshBtn.click()
    await page.waitForFunction(() => !document.querySelector('[data-testid="refresh-scope"]')?.hasAttribute('disabled'), undefined, {
      timeout: 60_000,
    })
  }
  await sleep(1000)
  const after = await page.evaluate(() => fetch('/app-reader/unread', { credentials: 'include' }).then((r) => r.json()))
  assert(
    typeof after?.cursor === 'string' && typeof marked.before === 'string' && after.cursor >= marked.before,
    `AC 10: reading the newest item does not move the cursor BACKWARDS (${marked.before} -> ${after?.cursor})`,
  )

  // And the dot stays down across several real probes, not just one tick.
  const t0 = Date.now()
  await page.evaluate(() => window.__riverbedAccelerateProbe())
  await poll(15_000)
  const probes = probesSince(t0)
  assert(probes >= 3, `AC 10: the poll was live while checking the read case (${probes} probes)`)
  assert(
    !(await dot.isVisible()),
    `AC 10: reading the newest item does not resurrect the dot (${probes} probes, no dot)`,
  )

  // Positive control again: the read case must not have broken arrival either.
  assert(await addItem('arrival-3'), 'fixture: arrival-3 inserted server-side')
  let raised = false
  await clock.hold()
  for (let i = 0; i < 20 && !raised; i += 1) {
    await clock.advance(1000)
    raised = await dot.isVisible()
  }
  await clock.release()
  assert(raised, 'positive control: an arrival AFTER a read still raises the dot')
  await page.evaluate(() => window.__riverbedResetProbeAcceleration())
}

// AC 9/10 regression: the dot must not announce an item the river cannot show.
//
// The second defect of this kind, and it hid in the same blind spot as the first.
// The cursor tracks ARRIVAL (`createdAt`, unbounded); the list is ordered by
// PUBLICATION and capped at 500. So for a reader past the cap, an arrival that is
// UNDATED (Mongo sorts null/missing last under `-publishedAt`, and 94 items in
// the real corpus carry no date) or backdated below the cap's edge would raise
// the dot, and the tap that dismissed it advanced the cursor past it — the item
// was never shown and never announced again.
//
// Every other fixture in this phase holds a handful of items, so the cap never
// binds and the bug cannot appear. This block exists to BE that shape: it is the
// only place the 500-item window is real. The floor is asserted as a precondition
// rather than assumed, because with no floor issued the whole block would pass
// for the wrong reason.
const WINDOW_ITEMS = 505
{
  // Fill past the cap with DATED items, newest first by an hour each, all
  // comfortably inside "recent" so they occupy the whole window.
  const base = Date.now() - WINDOW_ITEMS * 3_600_000
  const inserted = await db.collection('items').insertMany(
    Array.from({ length: WINDOW_ITEMS }, (_, i) => ({
      feed: new ObjectId(feedId),
      guidHash: `dot-window-${stamp}-${i}`,
      title: `Window filler ${i}`,
      url: `https://dot.test/window/${stamp}/${i}`,
      publishedAt: new Date(base + i * 3_600_000),
      createdAt: new Date(base + i * 3_600_000),
      updatedAt: new Date(base + i * 3_600_000),
      extractionStatus: 'none',
    })),
  )
  // Counted, not retained: cleanup finds this run's items by `feed`, so keeping
  // the id list around would be a second, drifting source of truth for the same
  // set.
  const seededCount = Object.values(inserted.insertedIds).length
  assert(seededCount === WINDOW_ITEMS, `fixture: ${seededCount} items seeded past the cap (expected ${WINDOW_ITEMS})`)

  // A read now issues both halves of the pair. THE PRECONDITION: the cap has to
  // have bound, or there is no floor and nothing below is evidence about it.
  await refreshBtn.click()
  await page.waitForFunction(() => !document.querySelector('[data-testid="refresh-scope"]')?.hasAttribute('disabled'), undefined, {
    timeout: 60_000,
  })
  await sleep(1000)
  const read = await page.evaluate(() => fetch('/app-reader/unread', { credentials: 'include' }).then((r) => r.json()))
  assert(
    (read?.items?.length ?? 0) === 500,
    `precondition: the list is capped at 500, so a window really exists (${read?.items?.length} items)`,
  )
  assert(
    typeof read?.windowFloor === 'string' && !Number.isNaN(Date.parse(read.windowFloor)),
    `precondition: the capped read issues a window floor (${read?.windowFloor})`,
  )
  assert(!(await dot.isVisible()), 'precondition: the dot is down after that read')

  // The item the defect lost: it ARRIVES now (so it is newer than the cursor)
  // but carries no publication date, so the river will not show it while the cap
  // binds. Inserted through Mongo because the REST API requires publishedAt.
  const undatedIns = await db.collection('items').insertOne({
    feed: new ObjectId(feedId),
    guidHash: `dot-undated-${stamp}`,
    title: `Undated arrival ${stamp}`,
    url: `https://dot.test/undated/${stamp}`,
    publishedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    extractionStatus: 'none',
  })
  assert(Boolean(undatedIns.insertedId), 'fixture: an UNDATED item arrived after the read')

  // Confirm the river really cannot show it, so "no dot" is the honest answer
  // rather than a filter hiding something the user could otherwise have reached.
  const visible = await page.evaluate(
    (t) => fetch('/app-reader/unread', { credentials: 'include' }).then((r) => r.json()).then((j) => (j?.items ?? []).some((i) => i.title === t)),
    `Undated arrival ${stamp}`,
  )
  assert(!visible, 'control: the river does NOT show the undated item while the cap binds')

  // THE OTHER HALF OF THE DEFECT, and the half that proves the floor's VALUE is
  // doing work rather than merely its existence.
  //
  // A review caught this missing: with only the undated case asserted, replacing
  // the range clause with `{ publishedAt: { exists: true } }` passes every
  // assertion in this block — the undated arrival is still excluded, the
  // in-window arrival still raises the dot — while a reader past the cap gets a
  // dot for a BACKDATED arrival, taps it, and loses the item exactly as before.
  // Nothing was testing that the floor is compared against, only that one exists.
  //
  // This item is dated BELOW the floor, so the river cannot show it while the cap
  // binds, and it arrives NOW so it is newer than the cursor. It is the shape a
  // publisher backdating an entry produces.
  const belowFloor = new Date(Date.parse(read.windowFloor) - 3_600_000)
  const backdatedIns = await db.collection('items').insertOne({
    feed: new ObjectId(feedId),
    guidHash: `dot-backdated-${stamp}`,
    title: `Backdated arrival ${stamp}`,
    url: `https://dot.test/backdated/${stamp}`,
    publishedAt: belowFloor,
    createdAt: new Date(),
    updatedAt: new Date(),
    extractionStatus: 'none',
  })
  assert(Boolean(backdatedIns.insertedId), `fixture: a BACKDATED item arrived after the read (publishedAt ${belowFloor.toISOString()}, floor ${read.windowFloor})`)

  const backdatedVisible = await page.evaluate(
    (t) => fetch('/app-reader/unread', { credentials: 'include' }).then((r) => r.json()).then((j) => (j?.items ?? []).some((i) => i.title === t)),
    `Backdated arrival ${stamp}`,
  )
  assert(!backdatedVisible, 'control: the river does NOT show the backdated item either, so silence is the honest answer')

  const t0 = Date.now()
  await page.evaluate(() => window.__riverbedAccelerateProbe())
  await poll(15_000)
  const probes = probesSince(t0)
  assert(probes >= 3, `AC 9: the poll was live while checking the out-of-window arrivals (${probes} probes)`)
  // THE ASSERTION, now covering BOTH out-of-window shapes at once — the undated
  // item and the backdated one are both sitting above the cursor and below the
  // window. Under the defect the dot is up here, and the next tap clears it
  // forever without ever showing either.
  assert(
    !(await dot.isVisible()),
    `AC 10: an arrival the river cannot show does NOT raise the dot, undated OR backdated (${probes} probes, no dot)`,
  )

  // Positive control, and it is what stops the assertion above from passing
  // because the floor swallowed everything: an arrival INSIDE the window still
  // raises the dot.
  await db.collection('items').insertOne({
    feed: new ObjectId(feedId),
    guidHash: `dot-in-window-${stamp}`,
    title: `In-window arrival ${stamp}`,
    url: `https://dot.test/in-window/${stamp}`,
    publishedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    extractionStatus: 'none',
  })
  let raisedInWindow = false
  await clock.hold()
  for (let i = 0; i < 25 && !raisedInWindow; i += 1) {
    await clock.advance(1000)
    raisedInWindow = await dot.isVisible()
  }
  await clock.release()
  assert(raisedInWindow, 'positive control: an arrival INSIDE the window still raises the dot')
  await page.evaluate(() => window.__riverbedResetProbeAcceleration())
}

// AC 11: a FAILED read must not wedge the Refresh control.
//
// `loadUnread` is a bare fetch-then chain with no catch of its own, so offline, a
// 502 or a non-JSON body all reject. Without the handler in `refreshScope` the
// button stays `disabled` and the loading toast spins forever, recoverable only
// by a reload — and that matters more now than it used to, because this tap is
// the only thing that clears the dot.
//
// The handler shipped with nothing exercising it: a review found `grep` for the
// error string hitting only the source. Blocking the endpoint is how two other
// gates already reach failure paths the product cannot be asked to produce.
{
  let blocked = 0
  await ctx.route('**/app-reader/unread*', (route) => {
    blocked += 1
    return route.abort()
  })

  await refreshBtn.click()
  // The whole point: it comes BACK. A wedged button never re-enables.
  let recovered = false
  try {
    await page.waitForFunction(() => !document.querySelector('[data-testid="refresh-scope"]')?.hasAttribute('disabled'), undefined, {
      timeout: 20_000,
    })
    recovered = true
  } catch {
    recovered = false
  }
  assert(blocked > 0, `control: the list endpoint really was blocked for this check (${blocked} aborted)`)
  assert(recovered, 'AC 11: a failed read re-enables the Refresh control instead of wedging it')
  // The toast can paint a few milliseconds after the button comes back, so this waits
  // for it instead of looking once.
  const said = await page
    .getByText('Could not refresh, try again')
    .first()
    .waitFor({ state: 'visible', timeout: 2000 })
    .then(() => true)
    .catch(() => false)
  assert(said, 'AC 11: and it says so, rather than leaving the loading toast spinning')

  await ctx.unroute('**/app-reader/unread*')

  // Prove the control is genuinely usable again, not merely un-disabled.
  //
  // The first version of this asserted `true` and waited on a predicate that was
  // ALREADY satisfied at click time — the button had just been re-enabled and
  // asserted so two lines above — so `waitForFunction` returned on its first poll
  // without the read having happened at all. A review caught it. It was the one
  // assertion in this block that could not fail, which is the same vacuity the
  // phase has now paid for four times.
  //
  // So: wait for a real 200 from the endpoint, and check what a working read is
  // actually FOR — the dot, which is up from the in-window arrival above and
  // which only a successful read can clear.
  // Precondition, so the dot assertion below is not CONDITIONALLY vacuous: the
  // dot has to be UP going in, or "the recovered read cleared it" would also pass
  // against a mutation that cleared it on the FAILED read. The in-window arrival
  // above raised it, and a failed read must not have cleared it.
  assert(await dot.isVisible(), 'precondition: the dot is still up after the FAILED read, so clearing it below means something')

  const okReads = []
  const onRead = (res) => {
    if (res.url().includes('/app-reader/unread') && res.status() === 200) okReads.push(res.url())
  }
  page.on('response', onRead)
  await refreshBtn.click()
  for (let i = 0; i < 80 && okReads.length === 0; i += 1) await sleep(500)
  page.off('response', onRead)
  assert(okReads.length > 0, `AC 11: a real read actually completed after the failed one (${okReads.length} × 200)`)

  const afterRecovery = await page.evaluate(() =>
    fetch('/app-reader/unread', { credentials: 'include' }).then((r) => r.json()),
  )
  assert(
    Array.isArray(afterRecovery?.items) && afterRecovery.items.length > 0,
    `AC 11: and it returned the list rather than an empty body (${afterRecovery?.items?.length} items)`,
  )
  await sleep(1000)
  assert(!(await dot.isVisible()), 'AC 11: and the recovered read cleared the dot, which is what a read is for')
}

await browser.close()
await cleanup()
await mongo.close()

console.log(`\n${failures} failure(s)`)
process.exit(failures > 0 ? 1 : 0)
