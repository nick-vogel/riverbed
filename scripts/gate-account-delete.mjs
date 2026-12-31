// Gate: ACCOUNT DELETION, phase 2 of the accounts/auth/privacy epic.
//
// Six acceptance criteria share this one command, so the gate carries
// per-criterion attribution from the start (review advisory A1):
//
//   --case=confirm    AC14  the armed confirmation (built at Step 5)
//   --case=cascade    AC12  owner-scoped cascade + waitlist    (Step 6)
//   --case=no-users-row  AC12  the waitlist, for an account with no Payload users row
//   --case=identity   AC13  Better Auth identity removed       (Step 6)
//   --case=session    AC15  session ends, email freed          (Step 6)
//   --case=isolation  AC11c two-user isolation, the proof      (Step 7)
//   --case=privilege  AC23  adminOrSelf grants nothing extra   (Step 7)
//
// `--case=<name>` is repeatable and defaults to every case when omitted. Every
// assertion message is prefixed with its owning criterion (`ok: [AC14] ...`),
// and a red run ends with a grouped summary, e.g.
// `gate-account-delete: 2 failure(s) [AC14 x2]`, so the failing criterion is
// attributable without reading the log.
//
// Harness modeled on gate-token-ux.mjs: Playwright plus a direct Mongo client,
// an otpLogin helper driving the real /login flow with the code read out of
// the Mailpit API. (gate-token-ux's own otpLogin is file-local and that module
// runs its whole gate at import time, so it cannot be imported; this is a
// deliberate copy of its shape, not a re-invention.)
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { MongoClient } from 'mongodb'
import { emptyCrossRunState, onExitCleanupFixtures } from './_fixture-cleanup.mjs'
import { userOwnedCollections, versionsCollectionForSlug } from './lib/collection-taxonomy.mjs'
import { addFeedAndWait, playwrightCall } from './lib/feed-add.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { runFromRepoRoot } from './lib/repo-root.mjs'
import { precondition } from './lib/precondition.mjs'

// Anchor every relative path (the AccountPanel source read below included) to
// THIS checkout, whatever directory the invoking shell stands in.
runFromRepoRoot()

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()

const CASES = {
  confirm: { criterion: 'AC14', run: runConfirm },
  cascade: { criterion: 'AC12', run: runCascade },
  'no-users-row': { criterion: 'AC12', run: runNoUsersRow },
  identity: { criterion: 'AC13', run: runIdentity },
  session: { criterion: 'AC15', run: runSession },
  isolation: { criterion: 'AC11c', run: runIsolation },
  privilege: { criterion: 'AC23', run: runPrivilege },
}

const requested = []
for (const arg of process.argv.slice(2)) {
  const m = arg.match(/^--case=(.+)$/)
  if (!m) {
    console.error(`gate-account-delete: unknown argument ${JSON.stringify(arg)}. Usage: node scripts/gate-account-delete.mjs [--case=<name>]...`)
    process.exit(2)
  }
  if (!(m[1] in CASES)) {
    console.error(`gate-account-delete: unknown case ${JSON.stringify(m[1])}. Known cases: ${Object.keys(CASES).join(', ')}`)
    process.exit(2)
  }
  requested.push(m[1])
}
const toRun = requested.length > 0 ? requested : Object.keys(CASES)

const failures = [] // one criterion string per failed assertion
const assertFor = (criterion) => (cond, m) => {
  if (cond) console.log(`ok: [${criterion}] ${m}`)
  else {
    failures.push(criterion)
    console.error(`FAIL: [${criterion}] ${m}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// One stamp per run; every case derives its fixture emails from it, so one
// cleanup registration covers all of them, and a parallel run's fixtures are
// out of scope. Registered BEFORE anything is seeded so the throw path is
// covered too. Case-insensitive because Step 6 mandates a mixed-case fixture
// email and both stores persist it lowercased.
const stamp = Date.now()
const cleanupRun = onExitCleanupFixtures({
  users: new RegExp(`gate-account-delete-${stamp}`, 'i'),
  // Step 6's cases seed an admin-created fixture feed named after the run, and
  // the cascade deliberately leaves it alone (shared data), so the run has to
  // take it back out itself.
  feeds: new RegExp(`gate-account-delete-${stamp}`, 'i'),
})

// `ignoreIds`: Mailpit message IDs to skip. The session case signs the SAME
// address in twice, and without this the second pass can grab the first pass's
// already-spent code the instant the search returns, before the new mail lands.
const otpLogin = async (page, email, ignoreIds = new Set()) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email)
  await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp = null
  for (let i = 0; i < 10 && !otp; i++) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (j.messages || [])
      .find((x) => /sign-in code/i.test(x.Subject) && !ignoreIds.has(x.ID))
      ?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(400)
  }
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`, { timeout: 10000 })
}

// The deletion cases must delete a POPULATED account, seeded through the same
// HTTP surfaces a reader uses, never by inserting into Mongo directly. A store
// asserted gone that never held rows would read "zero before, zero after" as a
// pass when it is an unpopulated-fixture failure, so the before-counts are
// their own assertions in every case.

const BASE_ORIGIN = new URL(BASE).origin
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// Case-insensitive exact-match: the fixture emails are DELIBERATELY mixed-case
// (a lowercase-only fixture would hide normalization misses in the email-keyed
// stores), and each store persists whatever normalization its writer applied.
const ciExact = (s) => new RegExp(`^${escapeRe(s)}$`, 'i')
// Better Auth's mongodb adapter stores ids as ObjectId while this app's own
// stores key some references as strings; match both representations.
const anyId = (id) => ({ $in: [id, String(id)] })

// Every owner-scoped Payload collection, by its REAL Mongo name, read from the
// taxonomy both cleanup tools use. A new owned collection fails the
// before-counts below until `populateOwnedStores` seeds it. A legacy collection
// is left out: the app no longer writes it, so there is nothing to seed.
const OWNED_MONGO = userOwnedCollections()
  .filter((c) => !c.legacy)
  .map((c) => c.name)

// The waitlist's version history, which holds the email as well (riverbed#151).
// Matched by that email and not by the parent row, because a history row whose
// parent is gone is exactly what the after-counts look for.
const WAITLIST_HISTORY = versionsCollectionForSlug('waitlist')
const waitlistHistoryFor = (emailLc) => ({ 'version.email': emailLc })

const ownedCounts = async (db, payloadUserId) => {
  const out = {}
  for (const coll of OWNED_MONGO) {
    out[coll] = await db.collection(coll).countDocuments({ user: anyId(payloadUserId) })
  }
  return out
}

// Auth throttles cleared per case, exactly as gate-tokens/gate-token-ux do:
// without this the second run in a window dies inside otpLogin (or 429s on the
// waitlist seed) before any assertion runs, which prints no FAIL line at all.
//
// ONLY the throttles this function is named for. The waitlist limiter used to be
// a third `deleteMany` here, and it now rides the cross-run sweep, which is a
// once-per-run call at the bottom of this file and NOT a per-case one: this
// function runs before every case, and sweeping from here would empty the
// favicon cache, the job queue and the poll-outcome singleton in the middle of
// the gate. (riverbed#152.)
const preCleanThrottles = async (db) => {
  await db.collection('rateLimit').deleteMany({})
  await db.collection('authOtpCounters').deleteMany({})
}

// One admin-created fixture feed + item per run, shared by the cases (the
// cascade proves it SURVIVES deletion, so sharing is safe and is itself part
// of the point). Admin bootstrap copied from gate-tokens.mjs.
let sharedFixture = null
const ensureSharedFixture = async () => {
  if (sharedFixture) return sharedFixture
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
  const adminLogin = async () => (await api('POST', '/users/login', { body: ADMIN })).json?.token ?? null
  let adminToken = await adminLogin()
  if (!adminToken) {
    const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
    adminToken = first.json?.token ?? (await adminLogin())
  }
  if (!adminToken) throw new Error('gate-account-delete: cannot bootstrap the matrix admin for fixture seeding')
  const feedRes = await api('POST', '/feeds', {
    token: adminToken,
    body: {
      canonicalUrl: `gate-account-delete-${stamp}.invalid/feed`,
      url: `https://gate-account-delete-${stamp}.invalid/feed`,
      title: 'Gate Account Delete Outlet',
    },
  })
  const feedId = feedRes.json?.doc?.id
  const itemRes = await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: feedId,
      guidHash: `gate-account-delete-${stamp}`,
      title: 'Gate Account Delete Article',
      url: 'https://gate-account-delete.invalid/article',
      summary: 'fixture',
      publishedAt: '2026-01-02T00:00:00.000Z',
    },
  })
  const itemId = itemRes.json?.doc?.id
  if (!feedId || !itemId) throw new Error('gate-account-delete: could not create the admin fixture feed + item')
  sharedFixture = { feedId, itemId }
  return sharedFixture
}

// Populate every owner-scoped store through the surface a reader actually
// uses. `assert` is the calling case's criterion-prefixed assert, so a seed
// that fails is a red assertion in that case, not a silent empty store.
const populateOwnedStores = async (assert, ctx, email) => {
  const { feedId, itemId } = await ensureSharedFixture()
  const seed = async (label, path, data) => {
    const res = await ctx.request.post(`${BASE}${path}`, { data })
    assert(res.status() < 300, `seed via real path: ${label} (${res.status()})`)
  }
  await seed('POST /api/subscriptions subscribes the fixture feed', '/api/subscriptions', { feed: feedId })
  await seed('POST /app-save saves the fixture item', '/app-save', { itemId, why: 'gate-account-delete fixture why-line' })
  await seed('POST /app-items/mark marks the item read', '/app-items/mark', { itemId, action: 'read' })
  await seed('POST /app-tokens creates an API token', '/app-tokens', { label: 'gate-account-delete' })
  await seed('POST /api/folders creates a folder', '/api/folders', { name: `Gate Delete ${stamp}` })
  await seed('POST /api/capture-templates creates a capture template', '/api/capture-templates', {
    body: 'custom {{title}}',
    filenamePattern: 'x-{{savedAt}}.md',
  })
  // Zero outlines on purpose: parseOpml accepts it, the import doc persists,
  // and the background job has nothing to create, so it cannot move the shared
  // feeds/items counts between the before and after snapshots.
  await seed('POST /app-feeds/import-opml stores an import doc', '/app-feeds/import-opml', {
    opml: '<opml version="1.0"><head></head><body></body></opml>',
  })
  await seed('POST /app-feeds/kick-refresh records a refresh outcome', '/app-feeds/kick-refresh', { feed: feedId })
  // The host is `.invalid`, so the add ends `failed` and creates no feed: the
  // shared counts cannot move, and the row still holds the submitted URL. Waited
  // to its end so the job cannot still be running when the account goes.
  const add = await addFeedAndWait(playwrightCall(ctx.request, BASE), `https://gate-account-delete-add-${stamp}.invalid/feed`)
  assert(add.status === 'failed', `seed via real path: POST /app-feeds/add records an add that ends failed (${add.status})`)
  await seed('POST /app-waitlist seeds a waitlist row for the same email', '/app-waitlist', { email })
}

// The kick's job writes the terminal outcome ASYNCHRONOUSLY. Waiting for it
// before deleting closes a real race: a job finishing after the cascade would
// re-create the refresh-outcomes row for a user who no longer exists, and the
// after-count would go red for a reason that is not the cascade's.
const waitKickTerminal = async (assert, db, payloadUserId) => {
  let terminal = null
  for (let i = 0; i < 60 && !terminal; i++) {
    terminal = await db.collection('refresh-outcomes').findOne({ user: anyId(payloadUserId), status: { $ne: 'pending' } })
    if (!terminal) await sleep(400)
  }
  assert(Boolean(terminal), `the kicked refresh reached a terminal outcome before deletion (${terminal?.status ?? 'still pending'})`)
}

// Drive the REAL deletion request through the panel's armed confirmation (the
// same control --case=confirm proves), then return whether the check-your-email
// state was reached. Clicks retried because a click before hydration is
// silently swallowed.
const requestDeletionViaPanel = async (page) => {
  await page.goto(`${BASE}/account`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="delete-account"]', { timeout: 10000 })
  let armed = false
  for (let i = 0; i < 15 && !armed; i++) {
    await page.click('[data-testid="delete-account-open"]', { timeout: 1000 }).catch(() => {})
    armed = await page
      .waitForSelector('[data-testid="delete-account-armed"]', { timeout: 1000 })
      .then(() => true)
      .catch(() => false)
  }
  if (!armed) return false
  await page.click('[data-testid="delete-account-confirm"]', { timeout: 5000 }).catch(() => {})
  return page
    .waitForSelector('[data-testid="delete-account-requested"]', { timeout: 10000 })
    .then(() => true)
    .catch(() => false)
}

// Pull the emailed callback link out of Mailpit for this address.
const deleteLinkFor = async (email) => {
  for (let i = 0; i < 25; i++) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=10`).then((r) => r.json())
    const msg = (j.messages || []).find((x) => /confirm deleting/i.test(x.Subject))
    if (msg) {
      const full = await fetch(`${MAILPIT}/api/v1/message/${msg.ID}`).then((r) => r.json())
      const m = (full.Text || '').match(/https?:\/\/\S*\/auth\/delete-user\/callback\S*/)
      if (m) return m[0]
    }
    await sleep(400)
  }
  return null
}

// Open the emailed link IN THE SESSION'S OWN BROWSER CONTEXT (the callback
// requires the session cookie; Step 1's finding), asserting first that the
// link targets THIS lane's app and not a sibling worktree's, and afterwards
// that Better Auth did not bounce the callback with an error redirect. The
// cascade and sweep run synchronously inside this request, so once the
// navigation settles the database state is final.
const openDeleteLink = async (assert, page, link) => {
  assert(new URL(link).origin === BASE_ORIGIN, `the emailed link targets this lane's app (${new URL(link).origin})`)
  await page.goto(link, { waitUntil: 'load' })
  // TWO failure shapes, both asserted: Better Auth reports a HANDLED failure by
  // redirecting to callbackURL with ?error=..., but a THROW inside
  // beforeDelete/afterDelete is converted by better-call into a null-bodied 500
  // with NO redirect at all (recorded in the phase file's Clarifications), so
  // the page then just sits on the callback URL. Checking only for `error=`
  // passed on exactly that mid-cascade throw, with the deletion silently
  // aborted; landing OFF the callback path is what a completed deletion looks
  // like.
  const landed = new URL(page.url())
  assert(!/[?&]error=/.test(page.url()), `the deletion callback completed without an error redirect (${page.url()})`)
  assert(
    landed.pathname !== '/auth/delete-user/callback',
    `the callback redirected to its callbackURL instead of dying on a null-bodied 500 (landed on ${landed.pathname})`,
  )
}

const PANEL_SOURCE = 'src/app/_frontend/AccountPanel.tsx'

// The REAL copy string, read out of the source file rather than retyped, so
// the browser assertion below matches what the code actually ships. One regex,
// not a parser, which is why the constant is mandated to be a single quoted
// string literal (no `+` concatenation, no template interpolation).
const readRetryNote = () => {
  const src = readFileSync(PANEL_SOURCE, 'utf8')
  const m = src.match(/export const DELETE_RETRY_NOTE =\s*(['"])((?:(?!\1).)+)\1/)
  return m ? m[2] : null
}

// The destructive control is inert until the armed confirmation completes;
// dismissing the armed state leaves every row count unchanged; and the panel
// actually RENDERS sub-requirement 5a's reassurance copy, em-dash free, from
// the armed state onward.
async function runConfirm() {
  const assert = assertFor('AC14')
  const EMAIL = `gate-account-delete-${stamp}-confirm@riverbed.test`
  const emailLc = EMAIL.toLowerCase()

  // `note` is the oracle for the three browser assertions below, which would
  // compare against `null` and read as proof if the regex stopped matching. See
  // `scripts/lib/precondition.mjs`.
  const note = readRetryNote()
  precondition(
    typeof note === 'string' && note.length > 0,
    `DELETE_RETRY_NOTE is exported from ${PANEL_SOURCE} as one quoted string literal`,
  )

  const mc = new MongoClient(MONGO)
  await mc.connect()
  const db = mc.db()
  // Clear the auth throttles first, exactly as gate-tokens/gate-token-ux do:
  // without this the second run in a window dies inside otpLogin before any
  // assertion runs, which prints no FAIL line at all.
  await db.collection('rateLimit').deleteMany({})
  await db.collection('authOtpCounters').deleteMany({})

  const browser = await chromium.launch({ headless: true })
  // `serviceWorkers: 'block'`: the reader registers /sw.js, and a worker
  // re-issuing requests from its own thread would hide them from the
  // page-level request listener this case counts deleteUser POSTs with.
  const ctx = await browser.newContext({ serviceWorkers: 'block' })
  const page = await ctx.newPage()

  // Count every POST that reaches Better Auth's delete-user endpoint. This is
  // what makes "inert" a measured claim rather than a UI reading: an unarmed
  // click that talks to the server fails here even if the panel looks right.
  let deletePosts = 0
  page.on('request', (req) => {
    try {
      if (req.method() === 'POST' && new URL(req.url()).pathname === '/auth/delete-user') deletePosts += 1
    } catch {
      /* non-URL requests (data:) are not ours */
    }
  })

  try {
    await otpLogin(page, EMAIL)
    await page.goto(`${BASE}/account`, { waitUntil: 'networkidle' })
    await page.waitForSelector('[data-testid="delete-account"]', { timeout: 10000 })

    // Baseline rows, and their non-vacuity. A store asserted unchanged must
    // actually have held rows, or "same before and after" is testimony from an
    // empty room.
    const baUser = await db.collection('user').findOne({ email: emailLc })
    const rowCounts = async () => ({
      payloadUsers: await db.collection('users').countDocuments({ email: emailLc }),
      baUsers: await db.collection('user').countDocuments({ email: emailLc }),
      sessions: baUser ? await db.collection('session').countDocuments({ userId: baUser._id }) : 0,
    })
    const before = await rowCounts()
    assert(before.payloadUsers === 1, `before-count: exactly one Payload users doc for the fixture (got ${before.payloadUsers})`)
    assert(before.baUsers === 1, `before-count: exactly one Better Auth user row for the fixture (got ${before.baUsers})`)
    assert(before.sessions >= 1, `before-count: at least one session row for the fixture (got ${before.sessions})`)

    // Pre-arm: the section offers a single control, the armed confirmation is
    // not on screen, and the reassurance copy is not yet rendered (it belongs
    // to the armed state onward, and nowhere else).
    assert(await page.isVisible('[data-testid="delete-account-open"]'), 'the delete section offers a Delete account control')
    assert(
      (await page.locator('[data-testid="delete-account-armed"]').count()) === 0,
      'the armed confirmation is not on screen before the first press',
    )
    const preArmText = (await page.textContent('[data-testid="delete-account"]')) ?? ''
    assert(!preArmText.includes(note), 'the reassurance copy is not rendered before the armed state')

    // First press ARMS. It must not talk to the server. Clicking is retried
    // because a click that lands before hydration is silently swallowed.
    // Every interaction click below carries its own short timeout and catch:
    // a broken UI must surface as a red ASSERTION in seconds, not as a
    // 30-second-per-click Playwright stall or a crash with no FAIL line.
    let armedVisible = false
    for (let i = 0; i < 15 && !armedVisible; i++) {
      await page.click('[data-testid="delete-account-open"]', { timeout: 1000 }).catch(() => {})
      armedVisible = await page
        .waitForSelector('[data-testid="delete-account-armed"]', { timeout: 1000 })
        .then(() => true)
        .catch(() => false)
    }
    assert(armedVisible, 'the first press arms the confirmation instead of deleting')
    assert(deletePosts === 0, `the destructive control is inert until armed: no POST /auth/delete-user before confirmation (saw ${deletePosts})`)
    if (!armedVisible) {
      console.error('gate-account-delete: the armed confirmation never appeared; the rest of the confirm case cannot be measured')
      return
    }

    const armedText = (await page.textContent('[data-testid="delete-account"]')) ?? ''
    assert(/cannot be undone/i.test(armedText), 'arming reveals the irreversibility')
    assert(armedText.includes(note), 'the armed panel renders DELETE_RETRY_NOTE (matched against the source literal)')
    assert(!armedText.includes('—'), 'the armed panel text contains no em-dash')

    // DISMISS. Nothing server-side may happen: no request, no row changed.
    await page.click('[data-testid="delete-account-dismiss"]', { timeout: 5000 }).catch(() => {})
    const disarmed = await page
      .waitForSelector('[data-testid="delete-account-armed"]', { state: 'detached', timeout: 5000 })
      .then(() => true)
      .catch(() => false)
    assert(disarmed, 'dismissing the armed state returns to the resting control')
    assert(deletePosts === 0, `dismissing sent nothing to the server (saw ${deletePosts} POSTs)`)
    const afterDismiss = await rowCounts()
    for (const key of Object.keys(before)) {
      assert(
        afterDismiss[key] === before[key],
        `dismissing left ${key} unchanged (${before[key]} before, ${afterDismiss[key]} after)`,
      )
    }

    // Re-arm and CONFIRM. Only now does the server hear about it, and even
    // then nothing is deleted: the flow is email-gated. The panel must say to
    // check the email and to open the link in THIS browser (the callback
    // requires the session cookie), and keep the reassurance copy on screen.
    await page.click('[data-testid="delete-account-open"]', { timeout: 5000 }).catch(() => {})
    await page.waitForSelector('[data-testid="delete-account-armed"]', { timeout: 5000 }).catch(() => {})
    await page.click('[data-testid="delete-account-confirm"]', { timeout: 5000 }).catch(() => {})
    const requestedShown = await page
      .waitForSelector('[data-testid="delete-account-requested"]', { timeout: 10000 })
      .then(() => true)
      .catch(() => false)
    assert(requestedShown, 'completing the armed confirmation reaches the check-your-email state')
    assert(deletePosts === 1, `the armed confirm is what talks to the server: exactly one POST /auth/delete-user (saw ${deletePosts})`)

    const requestedText = requestedShown ? ((await page.textContent('[data-testid="delete-account"]')) ?? '') : ''
    assert(/check your email/i.test(requestedText), 'the panel tells the user to check their email')
    assert(/in this browser/i.test(requestedText), 'the panel tells the user to open the link in this browser')
    assert(requestedText.includes(note), 'the reassurance copy stays rendered alongside the check-your-email instruction')
    assert(!requestedText.includes('—'), 'the check-your-email panel text contains no em-dash')

    // Confirming sends the deletion email; the copy's promise is real.
    let mailSeen = false
    for (let i = 0; i < 10 && !mailSeen; i++) {
      const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(EMAIL)}&limit=10`).then((r) => r.json())
      mailSeen = (j.messages || []).some((x) => /confirm deleting/i.test(x.Subject))
      if (!mailSeen) await sleep(400)
    }
    assert(mailSeen, 'confirming sends the deletion confirmation email')

    // The account is untouched until that link is opened: same rows as before.
    const afterConfirm = await rowCounts()
    for (const key of Object.keys(before)) {
      assert(
        afterConfirm[key] === before[key],
        `confirming alone deleted nothing: ${key} unchanged (${before[key]} before, ${afterConfirm[key]} after)`,
      )
    }
  } finally {
    await browser.close()
    await mc.close()
  }
}

// After deletion, zero remaining docs for the user in every owner-scoped
// collection; the waitlist row matched by the deleted email is gone (real
// collection: `waitlists`); and the shared Feeds/Items/Domains counts are
// unchanged, proving the cascade never reached shared data.
async function runCascade() {
  const assert = assertFor('AC12')
  const EMAIL = `Gate-Account-Delete-${stamp}-Cascade@Riverbed.test`
  const emailLc = EMAIL.toLowerCase()

  const mc = new MongoClient(MONGO)
  await mc.connect()
  const db = mc.db()
  await preCleanThrottles(db)

  const browser = await chromium.launch({ headless: true })
  const ctx = await browser.newContext({ serviceWorkers: 'block' })
  const page = await ctx.newPage()
  try {
    await otpLogin(page, EMAIL)
    const userDoc = await db.collection('users').findOne({ email: emailLc })
    assert(Boolean(userDoc), `signing in the mixed-case fixture created a Payload users doc under the lowercased email`)
    if (!userDoc) return
    const uid = userDoc._id

    await populateOwnedStores(assert, ctx, EMAIL)
    await waitKickTerminal(assert, db, uid)

    // Before-counts, asserted non-zero AS THEIR OWN ASSERTIONS: a store
    // asserted gone must actually have held rows.
    const before = await ownedCounts(db, uid)
    for (const coll of OWNED_MONGO) {
      assert(before[coll] > 0, `before-count: ${coll} holds ${before[coll]} row(s) for the fixture user`)
    }
    const wlBefore = await db.collection('waitlists').countDocuments({ email: emailLc })
    assert(wlBefore > 0, `before-count: waitlists holds ${wlBefore} row(s) for the lowercased fixture email`)
    const wlHistoryBefore = await db.collection(WAITLIST_HISTORY).countDocuments(waitlistHistoryFor(emailLc))
    assert(wlHistoryBefore > 0, `before-count: ${WAITLIST_HISTORY} holds ${wlHistoryBefore} row(s) for the lowercased fixture email`)

    // A PRECONDITION, not an assertion (RVBD #107, #109). "The armed confirm
    // reaches the check-your-email state" is the rule, and the section above
    // owns it. Every later section only needs the request MADE so it has
    // something to delete, so scoring it again five more times inflated the
    // total with one rule counted six times.

    // Shared-data snapshot, taken as late as possible so nothing seeded above
    // can move it between here and the after-check.
    const shared = {}
    for (const coll of ['feeds', 'items', 'domains']) {
      shared[coll] = await db.collection(coll).countDocuments({})
    }

    precondition(await requestDeletionViaPanel(page), 'fixture: the deletion request is made through the panel')
    const link = await deleteLinkFor(EMAIL)
    assert(Boolean(link), 'the deletion email carries the callback link')
    if (!link) return
    await openDeleteLink(assert, page, link)

    const after = await ownedCounts(db, uid)
    for (const coll of OWNED_MONGO) {
      assert(after[coll] === 0, `${coll}: ${before[coll]} row(s) before, ${after[coll]} after`)
    }
    const wlAfter = await db.collection('waitlists').countDocuments({ email: emailLc })
    assert(wlAfter === 0, `waitlists: ${wlBefore} row(s) before (matched by the deleted email), ${wlAfter} after`)
    const wlHistoryAfter = await db.collection(WAITLIST_HISTORY).countDocuments(waitlistHistoryFor(emailLc))
    assert(wlHistoryAfter === 0, `${WAITLIST_HISTORY}: ${wlHistoryBefore} row(s) before (matched by the deleted email), ${wlHistoryAfter} after`)
    for (const coll of ['feeds', 'items', 'domains']) {
      const now = await db.collection(coll).countDocuments({})
      assert(now === shared[coll], `shared data untouched: ${coll} count unchanged (${shared[coll]} before, ${now} after)`)
    }
  } finally {
    await browser.close()
    await mc.close()
  }
}

// An account can exist in Better Auth with no Payload users row, and it can have
// a waitlist signup. Deleting it still removes the signup and its history. The
// users row is taken out of Mongo by hand, since no real path leaves one missing
// on demand, and the page is parked first so that nothing it asks for makes the
// row again.
async function runNoUsersRow() {
  const assert = assertFor('AC12')
  const EMAIL = `Gate-Account-Delete-${stamp}-No-Users-Row@Riverbed.test`
  const emailLc = EMAIL.toLowerCase()

  const mc = new MongoClient(MONGO)
  await mc.connect()
  const db = mc.db()
  await preCleanThrottles(db)

  const browser = await chromium.launch({ headless: true })
  const ctx = await browser.newContext({ serviceWorkers: 'block' })
  const page = await ctx.newPage()
  try {
    await otpLogin(page, EMAIL)
    const seeded = await ctx.request.post(`${BASE}/app-waitlist`, { data: { email: EMAIL } })
    assert(seeded.status() < 300, `seed via real path: POST /app-waitlist seeds a waitlist row for the same email (${seeded.status()})`)
    precondition(await requestDeletionViaPanel(page), 'fixture: the deletion request is made through the panel')
    const link = await deleteLinkFor(EMAIL)
    assert(Boolean(link), 'the deletion email carries the callback link')
    if (!link) return

    await page.goto('about:blank')
    await db.collection('users').deleteOne({ email: emailLc })
    const counts = async () => ({
      users: await db.collection('users').countDocuments({ email: emailLc }),
      waitlists: await db.collection('waitlists').countDocuments({ email: emailLc }),
      history: await db.collection(WAITLIST_HISTORY).countDocuments(waitlistHistoryFor(emailLc)),
    })
    const before = await counts()
    assert(before.users === 0, 'before-count: the account has no Payload users row')
    assert(before.waitlists > 0, `before-count: waitlists holds ${before.waitlists} row(s) for the lowercased fixture email`)
    assert(before.history > 0, `before-count: ${WAITLIST_HISTORY} holds ${before.history} row(s) for the lowercased fixture email`)

    await openDeleteLink(assert, page, link)

    const after = await counts()
    assert(after.waitlists === 0, `no users row: waitlists: ${before.waitlists} row(s) before, ${after.waitlists} after`)
    assert(after.history === 0, `no users row: ${WAITLIST_HISTORY}: ${before.history} row(s) before, ${after.history} after`)
  } finally {
    await browser.close()
    await mc.close()
  }
}

// The Better Auth user, session, account and verification stores hold no rows
// for the deleted user, EACH MATCHED BY THAT STORE'S ACTUAL IDENTIFYING KEY
// (session/account key on userId; user keys on email; verification is matched by
// value === the BA user id OR the email-OTP identifier form), and the Payload
// users doc is gone. Magic-link verification rows carry neither the email nor
// the user id, so they are unmatchable residue, left to expire, and deliberately
// NOT asserted against — the recorded decision, not a guess. This case enrols no
// passkey, so the `isolation` case covers that store.
async function runIdentity() {
  const assert = assertFor('AC13')
  const EMAIL = `Gate-Account-Delete-${stamp}-Identity@Riverbed.test`
  const emailLc = EMAIL.toLowerCase()

  const mc = new MongoClient(MONGO)
  await mc.connect()
  const db = mc.db()
  await preCleanThrottles(db)

  const browser = await chromium.launch({ headless: true })
  const ctx = await browser.newContext({ serviceWorkers: 'block' })
  const page = await ctx.newPage()
  try {
    await otpLogin(page, EMAIL)
    const baUser = await db.collection('user').findOne({ email: ciExact(EMAIL) })
    assert(Boolean(baUser), 'a Better Auth user row exists for the mixed-case fixture (matched case-insensitively)')
    if (!baUser) return
    const baId = baUser._id
    const baIdStr = String(baId)
    const payloadDoc = await db.collection('users').findOne({ email: emailLc })
    assert(Boolean(payloadDoc), 'the Payload users doc exists before deletion')

    precondition(await requestDeletionViaPanel(page), 'fixture: the deletion request is made through the panel')

    // This app has no OAuth, so no real path writes an `account` row. One is
    // planted for the user, so "0 after" cannot pass on an empty store.
    await db.collection('account').insertOne({
      userId: baId,
      providerId: 'gate-account-delete',
      accountId: `gate-${stamp}`,
      createdAt: new Date(),
      updatedAt: new Date(),
    })

    // Before-counts taken AFTER the deletion request, so the delete-account
    // verification row ({ identifier: 'delete-account-<token>', value: <BA
    // user id> }) is on the books and the verification assertion cannot pass
    // against a store that never held a matchable row.
    const verFilter = { $or: [{ value: baIdStr }, { identifier: { $regex: `-otp-${escapeRe(emailLc)}$` } }] }
    const sessBefore = await db.collection('session').countDocuments({ userId: anyId(baId) })
    const verBefore = await db.collection('verification').countDocuments(verFilter)
    const acctBefore = await db.collection('account').countDocuments({ userId: anyId(baId) })
    const otpBefore = await db.collection('authOtpCounters').countDocuments({ email: emailLc })
    assert(sessBefore >= 1, `before-count: session holds ${sessBefore} row(s) keyed by userId`)
    assert(verBefore >= 1, `before-count: verification holds ${verBefore} matchable row(s) (value === BA id, or the OTP identifier form)`)
    assert(otpBefore >= 1, `before-count: authOtpCounters holds ${otpBefore} row(s) keyed by the lowercased email`)
    assert(acctBefore === 1, `before-count: account holds ${acctBefore} row(s) keyed by userId`)

    const link = await deleteLinkFor(EMAIL)
    assert(Boolean(link), 'the deletion email carries the callback link')
    if (!link) return
    await openDeleteLink(assert, page, link)

    assert((await db.collection('user').countDocuments({ email: ciExact(EMAIL) })) === 0, 'user: no row for the deleted email (case-insensitive match)')
    assert((await db.collection('user').countDocuments({ _id: baId })) === 0, 'user: the deleted BA id resolves to no row')
    assert((await db.collection('session').countDocuments({ userId: anyId(baId) })) === 0, `session: ${sessBefore} row(s) before, 0 after (keyed by userId)`)
    assert((await db.collection('account').countDocuments({ userId: anyId(baId) })) === 0, `account: ${acctBefore} row(s) before, 0 after (keyed by userId)`)
    assert(
      (await db.collection('verification').countDocuments(verFilter)) === 0,
      `verification: ${verBefore} matchable row(s) before, 0 after (value === BA id, or OTP identifier form; magic-link rows are unmatchable and not asserted)`,
    )
    assert((await db.collection('authOtpCounters').countDocuments({ email: emailLc })) === 0, `authOtpCounters: ${otpBefore} row(s) before, 0 after (keyed by the lowercased email)`)
    assert((await db.collection('users').countDocuments({ email: emailLc })) === 0, 'users: the Payload doc for the deleted email is gone')
    assert((await db.collection('users').countDocuments({ _id: payloadDoc._id })) === 0, 'users: the deleted Payload id resolves to no doc')
  } finally {
    await browser.close()
    await mc.close()
  }
}

// After deletion, GET /api/users/me no longer returns the user, and a fresh
// /login pass with the same email (registration open per src/app/auth-meta.ts)
// registers a brand-new account with no prior data.
async function runSession() {
  const assert = assertFor('AC15')
  const EMAIL = `Gate-Account-Delete-${stamp}-Session@Riverbed.test`
  const emailLc = EMAIL.toLowerCase()

  const mc = new MongoClient(MONGO)
  await mc.connect()
  const db = mc.db()
  await preCleanThrottles(db)

  const browser = await chromium.launch({ headless: true })
  const ctx1 = await browser.newContext({ serviceWorkers: 'block' })
  const page1 = await ctx1.newPage()
  let ctx2 = null
  try {
    const meta = await fetch(`${BASE}/auth-meta`)
      .then((r) => r.json())
      .catch(() => null)
    assert(meta?.registrationOpen === true, 'precondition: registration is open, so the freed email can register again')

    await otpLogin(page1, EMAIL)
    const { feedId, itemId } = await ensureSharedFixture()
    const subRes = await ctx1.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })
    assert(subRes.status() < 300, `seed via real path: the first account subscribes to the fixture feed (${subRes.status()})`)
    const saveRes = await ctx1.request.post(`${BASE}/app-save`, { data: { itemId, why: 'gate-account-delete prior-data why-line' } })
    assert(saveRes.status() < 300, `seed via real path: the first account saves the fixture item (${saveRes.status()})`)

    const firstBa = await db.collection('user').findOne({ email: ciExact(EMAIL) })
    const firstPayload = await db.collection('users').findOne({ email: emailLc })
    assert(Boolean(firstBa) && Boolean(firstPayload), 'the first account exists in both identity stores before deletion')
    if (!firstBa || !firstPayload) return
    const subsBefore = await db.collection('subscriptions').countDocuments({ user: anyId(firstPayload._id) })
    const savesBefore = await db.collection('saves').countDocuments({ user: anyId(firstPayload._id) })
    assert(subsBefore >= 1, `before-count: the first account holds ${subsBefore} subscription(s)`)
    assert(savesBefore >= 1, `before-count: the first account holds ${savesBefore} save(s)`)

    const meBefore = await ctx1.request
      .get(`${BASE}/api/users/me`)
      .then((r) => r.json())
      .catch(() => null)
    assert(meBefore?.user?.email === emailLc, 'GET /api/users/me returns the signed-in fixture before deletion')

    // Snapshot the sign-in mails already sent, so the fresh pass below cannot
    // replay the first pass's spent code.
    const priorMail = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(EMAIL)}&limit=20`).then((r) => r.json())
    const priorIds = new Set((priorMail.messages || []).map((x) => x.ID))

    precondition(await requestDeletionViaPanel(page1), 'fixture: the deletion request is made through the panel')
    const link = await deleteLinkFor(EMAIL)
    assert(Boolean(link), 'the deletion email carries the callback link')
    if (!link) return
    await openDeleteLink(assert, page1, link)

    const meAfterRes = await ctx1.request.get(`${BASE}/api/users/me`)
    let meAfter = null
    try {
      meAfter = await meAfterRes.json()
    } catch {
      /* non-JSON is also "not the user" */
    }
    assert(!meAfter?.user, `GET /api/users/me no longer returns the user after deletion (status ${meAfterRes.status()})`)

    // A fresh /login pass with the SAME email registers a brand-new account.
    ctx2 = await browser.newContext({ serviceWorkers: 'block' })
    const page2 = await ctx2.newPage()
    await otpLogin(page2, EMAIL, priorIds)
    const secondBa = await db.collection('user').findOne({ email: ciExact(EMAIL) })
    assert(Boolean(secondBa) && String(secondBa._id) !== String(firstBa._id), 'the freed email registers a brand-new Better Auth user (new id)')
    const secondPayload = await db.collection('users').findOne({ email: emailLc })
    assert(
      Boolean(secondPayload) && String(secondPayload._id) !== String(firstPayload._id),
      'the fresh account gets a brand-new Payload users doc (new id)',
    )
    const freshSubs = await ctx2.request.get(`${BASE}/api/subscriptions?limit=100`).then((r) => r.json())
    assert(freshSubs?.totalDocs === 0, `the fresh account sees no prior subscriptions (${freshSubs?.totalDocs} vs ${subsBefore} before deletion)`)
    const freshSaves = await ctx2.request.get(`${BASE}/api/saves?limit=100`).then((r) => r.json())
    assert(freshSaves?.totalDocs === 0, `the fresh account sees no prior saves (${freshSaves?.totalDocs} vs ${savesBefore} before deletion)`)
  } finally {
    await browser.close()
    await mc.close()
  }
}

// One user's row ids in one store, as sorted strings, so the intact half can
// assert survival BY IDENTITY: the same rows, not merely the same count. A
// delete-and-reseed that restored the count would still fail an id comparison.
const rowIdsIn = async (db, coll, filter) =>
  (await db.collection(coll).find(filter, { projection: { _id: 1 } }).toArray()).map((d) => String(d._id)).sort()

// The matchable-verification filter, the same scoped shape sweepAuthArtifacts
// uses: value === the BA user id (the delete-account row), or the email-OTP
// identifier form. Magic-link rows are unmatchable residue and out of scope
// here exactly as they are in the sweep.
const verificationFilterFor = (baIdStr, emailLc) => ({
  $or: [{ value: baIdStr }, { identifier: { $regex: `-otp-${escapeRe(emailLc)}$` } }],
})

// Enroll a passkey through /account's real "Add passkey" control, the WebAuthn
// ceremony completed by a CDP virtual authenticator (the same rig
// gate-d-passkey.mjs uses). This is what gives the `passkey` store a real
// non-zero row for the isolation proof; nothing is inserted into Mongo.
const enrollPasskey = async (ctx, page) => {
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  await page.goto(`${BASE}/account`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="passkey-list"]', { timeout: 10000 })
  // Click retried on a fresh poll round only, because a click that lands
  // before hydration is silently swallowed; the ceremony itself is fast under
  // automaticPresenceSimulation.
  let enrolled = false
  for (let attempt = 0; attempt < 3 && !enrolled; attempt++) {
    await page.click('[data-testid="passkey-list"] button:text-is("Add passkey")', { timeout: 2000 }).catch(() => {})
    for (let i = 0; i < 10 && !enrolled; i++) {
      enrolled = (await page.locator('[data-testid="passkey-list"] button:text-is("Remove")').count()) > 0
      if (!enrolled) await sleep(400)
    }
  }
  return enrolled
}

// THE PROOF of the AC11 family's property, and the only one: deletion removes
// exactly the deleting user's data and nobody else's. Two fixture users, A and
// B, both populated through the SAME real paths Step 6 used, in every store
// the sweep and cascade touch. Delete A. Then, per store, both halves:
//
//   gone:   every row of A's is gone, matched by that store's real key;
//   intact: every row of B's is still there, by count AND by row identity.
//
// Both halves are non-vacuous by construction: the before-counts for BOTH
// users are asserted non-zero as their own assertions first. A store where B
// had zero rows to begin with cannot testify that B's rows survived.
async function runIsolation() {
  const assert = assertFor('AC11c')
  // Mixed-case on purpose (Step 6's standing rule): a lowercase-only fixture
  // hides normalization misses in the email-keyed stores.
  const EMAIL_A = `Gate-Account-Delete-${stamp}-Isolation-A@Riverbed.test`
  const EMAIL_B = `Gate-Account-Delete-${stamp}-Isolation-B@Riverbed.test`

  const mc = new MongoClient(MONGO)
  await mc.connect()
  const db = mc.db()
  await preCleanThrottles(db)

  const browser = await chromium.launch({ headless: true })
  const ctxA = await browser.newContext({ serviceWorkers: 'block' })
  const ctxB = await browser.newContext({ serviceWorkers: 'block' })
  const pageA = await ctxA.newPage()
  const pageB = await ctxB.newPage()
  // For the finally-block residue sweep: rows outside onExitCleanupFixtures'
  // scope (it walks users/feeds only), collected as they become known.
  const residualBaIds = []
  try {
    // Populate one user through the real paths of Step 6: OTP sign-in (BA
    // user + session + authOtpCounters), a passkey enrolled through /account,
    // then populateOwnedStores' ten seeds (subscription, save, mark-read, API
    // token, folder, capture template, OPML import, kick refresh, feed add,
    // waitlist row), with the kicked refresh waited to a terminal outcome so a late
    // job cannot write into a deleted account.
    const setupUser = async (label, ctx, page, email) => {
      const a = (cond, m) => assert(cond, `user ${label}: ${m}`)
      const emailLc = email.toLowerCase()
      await otpLogin(page, email)
      const payloadDoc = await db.collection('users').findOne({ email: emailLc })
      a(Boolean(payloadDoc), 'signing in the mixed-case fixture created a Payload users doc under the lowercased email')
      const baUser = await db.collection('user').findOne({ email: ciExact(email) })
      a(Boolean(baUser), 'a Better Auth user row exists (matched case-insensitively)')
      if (!payloadDoc || !baUser) return null
      residualBaIds.push(String(baUser._id))
      a(await enrollPasskey(ctx, page), 'a passkey is enrolled through /account (real WebAuthn ceremony, virtual authenticator)')
      await populateOwnedStores(a, ctx, email)
      await waitKickTerminal(a, db, payloadDoc._id)
      return { label, email, emailLc, payloadId: payloadDoc._id, baId: baUser._id, baEmail: baUser.email }
    }

    const A = await setupUser('A', ctxA, pageA, EMAIL_A)
    const B = await setupUser('B', ctxB, pageB, EMAIL_B)
    if (!A || !B) return
    // Recorded for the mutation-control analysis: the sweep receives the BA
    // user object, so whatever normalization BA applied at signup is what the
    // sweep's own lowercasing has to cope with.
    console.log(`note: [AC11c] BA-stored emails (input was mixed-case): A=${JSON.stringify(A.baEmail)} B=${JSON.stringify(B.baEmail)}`)

    // A requests deletion TWICE through the panel; the retry is the exact
    // path DELETE_RETRY_NOTE promises is safe. Better Auth writes one
    // delete-account verification row per request and the callback consumes
    // only the opened link's row, so the second request is what leaves a row
    // that ONLY sweepAuthArtifacts can remove. Without it, the callback's own
    // consumption would shadow the sweep's verification filter and a wrong
    // filter could never be observed. B requests once and never opens the
    // link, which plants the row whose SURVIVAL the intact half asserts.
    precondition(await requestDeletionViaPanel(pageA), 'fixture: user A requests deletion through the panel (first request)')
    assert(await requestDeletionViaPanel(pageA), 'user A: a second deletion request completes (the retry the panel copy promises is safe)')
    precondition(await requestDeletionViaPanel(pageB), 'fixture: user B requests deletion through the panel, and never opens the link')

    // Everything the sweep and cascade touch, per user: the owner-scoped
    // Payload collections in OWNED_MONGO (keyed by user), the Payload users doc (by _id),
    // the three sweep stores (passkey by userId; verification by the scoped
    // matchable filter; authOtpCounters by the lowercased email), and the
    // waitlist row with its version history (by the same email). BA's own user and session rows ride along so the wrong-user
    // failure mode is visible at that layer too.
    const snapshot = async (u) => {
      const ownedIds = {}
      for (const coll of OWNED_MONGO) ownedIds[coll] = await rowIdsIn(db, coll, { user: anyId(u.payloadId) })
      return {
        ownedIds,
        usersDoc: await db.collection('users').countDocuments({ _id: u.payloadId }),
        baUser: await db.collection('user').countDocuments({ _id: u.baId }),
        sessions: await db.collection('session').countDocuments({ userId: anyId(u.baId) }),
        passkeyIds: await rowIdsIn(db, 'passkey', { userId: anyId(u.baId) }),
        verification: await db.collection('verification').countDocuments(verificationFilterFor(String(u.baId), u.emailLc)),
        authOtp: await db.collection('authOtpCounters').countDocuments({ email: u.emailLc }),
        waitlists: await db.collection('waitlists').countDocuments({ email: u.emailLc }),
        waitlistHistoryIds: await rowIdsIn(db, WAITLIST_HISTORY, waitlistHistoryFor(u.emailLc)),
      }
    }

    // Non-vacuity: BOTH users' before-counts asserted non-zero, per store, as
    // their own assertions.
    const assertPopulated = (label, s) => {
      for (const coll of OWNED_MONGO) {
        assert(s.ownedIds[coll].length > 0, `before-count: user ${label}: ${coll} holds ${s.ownedIds[coll].length} row(s) (keyed by user)`)
      }
      assert(s.usersDoc === 1, `before-count: user ${label}: the Payload users doc exists (keyed by _id)`)
      assert(s.baUser === 1, `before-count: user ${label}: the Better Auth user row exists (keyed by _id)`)
      assert(s.sessions >= 1, `before-count: user ${label}: session holds ${s.sessions} row(s) (keyed by userId)`)
      assert(s.passkeyIds.length >= 1, `before-count: user ${label}: passkey holds ${s.passkeyIds.length} row(s) (keyed by userId)`)
      assert(s.verification >= 1, `before-count: user ${label}: verification holds ${s.verification} matchable row(s) (value === BA id, or the OTP identifier form)`)
      assert(s.authOtp >= 1, `before-count: user ${label}: authOtpCounters holds ${s.authOtp} row(s) (keyed by the lowercased email)`)
      assert(s.waitlists >= 1, `before-count: user ${label}: waitlists holds ${s.waitlists} row(s) (keyed by the lowercased email)`)
      assert(s.waitlistHistoryIds.length >= 1, `before-count: user ${label}: ${WAITLIST_HISTORY} holds ${s.waitlistHistoryIds.length} row(s) (keyed by the lowercased email)`)
    }
    const beforeA = await snapshot(A)
    const beforeB = await snapshot(B)
    assertPopulated('A', beforeA)
    assertPopulated('B', beforeB)
    assert(
      beforeA.verification >= 2,
      `before-count: user A: two deletion requests left ${beforeA.verification} matchable verification rows; the callback consumes one, so at least one is the sweep's alone`,
    )

    // Delete A, through the real emailed link, in A's own session context.
    const linkA = await deleteLinkFor(EMAIL_A)
    assert(Boolean(linkA), 'user A: the deletion email carries the callback link')
    if (!linkA) return
    await openDeleteLink(assert, pageA, linkA)

    // The gone half: every row of A's is gone, per store, by that store's
    // real key.
    const afterA = await snapshot(A)
    for (const coll of OWNED_MONGO) {
      assert(
        afterA.ownedIds[coll].length === 0,
        `gone: user A: ${coll}: ${beforeA.ownedIds[coll].length} row(s) before, ${afterA.ownedIds[coll].length} after (keyed by user)`,
      )
    }
    assert(afterA.usersDoc === 0, 'gone: user A: the Payload users doc is gone (keyed by _id)')
    assert(afterA.baUser === 0, 'gone: user A: the Better Auth user row is gone (keyed by _id)')
    assert(afterA.sessions === 0, `gone: user A: session: ${beforeA.sessions} row(s) before, ${afterA.sessions} after (keyed by userId)`)
    assert(afterA.passkeyIds.length === 0, `gone: user A: passkey: ${beforeA.passkeyIds.length} row(s) before, ${afterA.passkeyIds.length} after (keyed by userId)`)
    assert(
      afterA.verification === 0,
      `gone: user A: verification: ${beforeA.verification} matchable row(s) before, ${afterA.verification} after (one consumed by the callback, the rest swept)`,
    )
    assert(afterA.authOtp === 0, `gone: user A: authOtpCounters: ${beforeA.authOtp} row(s) before, ${afterA.authOtp} after (keyed by the lowercased email)`)
    assert(afterA.waitlists === 0, `gone: user A: waitlists: ${beforeA.waitlists} row(s) before, ${afterA.waitlists} after (keyed by the lowercased email)`)
    assert(
      afterA.waitlistHistoryIds.length === 0,
      `gone: user A: ${WAITLIST_HISTORY}: ${beforeA.waitlistHistoryIds.length} row(s) before, ${afterA.waitlistHistoryIds.length} after (keyed by the lowercased email)`,
    )

    // The intact half: every row of B's is still there, by count and by
    // identity.
    const afterB = await snapshot(B)
    for (const coll of OWNED_MONGO) {
      const same = afterB.ownedIds[coll].join(',') === beforeB.ownedIds[coll].join(',')
      assert(
        same,
        `intact: user B: ${coll}: ${beforeB.ownedIds[coll].length} row(s) before, ${afterB.ownedIds[coll].length} after, same row ids (keyed by user)`,
      )
    }
    assert(afterB.usersDoc === 1, 'intact: user B: the Payload users doc survives (keyed by _id)')
    assert(afterB.baUser === 1, 'intact: user B: the Better Auth user row survives (keyed by _id)')
    assert(afterB.sessions === beforeB.sessions, `intact: user B: session: ${beforeB.sessions} row(s) before, ${afterB.sessions} after (keyed by userId)`)
    assert(
      afterB.passkeyIds.join(',') === beforeB.passkeyIds.join(','),
      `intact: user B: passkey: ${beforeB.passkeyIds.length} row(s) before, ${afterB.passkeyIds.length} after, same row ids (keyed by userId)`,
    )
    assert(
      afterB.verification === beforeB.verification,
      `intact: user B: verification: ${beforeB.verification} matchable row(s) before, ${afterB.verification} after (B's unopened delete-account row survives A's sweep)`,
    )
    assert(afterB.authOtp === beforeB.authOtp, `intact: user B: authOtpCounters: ${beforeB.authOtp} row(s) before, ${afterB.authOtp} after (keyed by the lowercased email)`)
    assert(afterB.waitlists === beforeB.waitlists, `intact: user B: waitlists: ${beforeB.waitlists} row(s) before, ${afterB.waitlists} after (keyed by the lowercased email)`)
    assert(
      afterB.waitlistHistoryIds.join(',') === beforeB.waitlistHistoryIds.join(','),
      `intact: user B: ${WAITLIST_HISTORY}: ${beforeB.waitlistHistoryIds.length} row(s) before, ${afterB.waitlistHistoryIds.length} after, same row ids (keyed by the lowercased email)`,
    )
  } finally {
    await browser.close()
    // This case's own residue sits outside onExitCleanupFixtures' scope (that
    // helper walks users/feeds only): B's surviving waitlist row and its history, both users'
    // leftover verification rows, and the authOtpCounters rows (TTL'd, but be
    // tidy). Scoped to this run's two emails and BA ids, and running on the
    // throw path too, this being a finally.
    const emails = [EMAIL_A.toLowerCase(), EMAIL_B.toLowerCase()]
    await db.collection('waitlists').deleteMany({ email: { $in: emails } }).catch(() => {})
    await db.collection(WAITLIST_HISTORY).deleteMany(waitlistHistoryFor({ $in: emails })).catch(() => {})
    await db.collection('authOtpCounters').deleteMany({ email: { $in: emails } }).catch(() => {})
    await db
      .collection('verification')
      .deleteMany({
        $or: [
          ...(residualBaIds.length ? [{ value: { $in: residualBaIds } }] : []),
          ...emails.map((e) => ({ identifier: { $regex: `-otp-${escapeRe(e)}$` } })),
        ],
      })
      .catch(() => {})
    await mc.close()
  }
}

// The epic's ONE privilege widening is Users.delete: isAdmin -> adminOrSelf.
// This case asserts it grants self-deletion and NOTHING else: with reader A's
// live session, DELETE /api/users/<idB> answers 403 (adminOrSelf resolves to a
// where-clause on A's own id, the scoped lookup misses B's doc, and Payload's
// deleteByID throws Forbidden); B's users doc and owned rows are unchanged by
// the attempt; and after A's OWN deletion completes through the real emailed
// flow (the grant the widening exists for), B can still sign in to the same
// account with all their rows.
async function runPrivilege() {
  const assert = assertFor('AC23')
  const EMAIL_A = `Gate-Account-Delete-${stamp}-Privilege-A@Riverbed.test`
  const EMAIL_B = `Gate-Account-Delete-${stamp}-Privilege-B@Riverbed.test`
  const emailALc = EMAIL_A.toLowerCase()
  const emailBLc = EMAIL_B.toLowerCase()

  const mc = new MongoClient(MONGO)
  await mc.connect()
  const db = mc.db()
  await preCleanThrottles(db)

  const browser = await chromium.launch({ headless: true })
  const ctxA = await browser.newContext({ serviceWorkers: 'block' })
  const ctxB = await browser.newContext({ serviceWorkers: 'block' })
  const pageA = await ctxA.newPage()
  const pageB = await ctxB.newPage()
  try {
    // The shared fixture first, so the admin bootstrap can never race the
    // fixture users for the first-registered-becomes-admin slot.
    const { feedId, itemId } = await ensureSharedFixture()

    // B: the target, populated through real paths so "unchanged" has rows to
    // testify about.
    await otpLogin(pageB, EMAIL_B)
    const bPayload = await db.collection('users').findOne({ email: emailBLc })
    assert(Boolean(bPayload), 'user B: signing in created a Payload users doc')
    if (!bPayload) return
    const subRes = await ctxB.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })
    assert(subRes.status() < 300, `seed via real path: B subscribes to the fixture feed (${subRes.status()})`)
    const saveRes = await ctxB.request.post(`${BASE}/app-save`, { data: { itemId, why: 'gate-account-delete privilege why-line' } })
    assert(saveRes.status() < 300, `seed via real path: B saves the fixture item (${saveRes.status()})`)
    const bSubsBefore = await rowIdsIn(db, 'subscriptions', { user: anyId(bPayload._id) })
    const bSavesBefore = await rowIdsIn(db, 'saves', { user: anyId(bPayload._id) })
    assert(bSubsBefore.length >= 1, `before-count: B holds ${bSubsBefore.length} subscription row(s)`)
    assert(bSavesBefore.length >= 1, `before-count: B holds ${bSavesBefore.length} save row(s)`)

    // A: a live READER session. The role assertion is what keeps the 403
    // meaningful: an admin A would be entitled to succeed, so the negative
    // case must run as the widened role, not the privileged one.
    await otpLogin(pageA, EMAIL_A)
    const meA = await ctxA.request
      .get(`${BASE}/api/users/me`)
      .then((r) => r.json())
      .catch(() => null)
    assert(meA?.user?.email === emailALc, 'user A holds a live session (GET /api/users/me returns A)')
    assert(meA?.user?.role === 'reader', `user A is a reader, not an admin (role: ${meA?.user?.role})`)

    // The negative half: the widening does NOT let one reader delete another.
    const delRes = await ctxA.request.delete(`${BASE}/api/users/${bPayload._id}`)
    assert(delRes.status() === 403, `with reader A's session, DELETE /api/users/<idB> returns 403 (got ${delRes.status()})`)

    // B unchanged by the attempt: users doc by _id, owned rows by identity.
    assert((await db.collection('users').countDocuments({ _id: bPayload._id })) === 1, "B's users doc is unchanged after the 403 (same _id)")
    const bSubsAfter403 = await rowIdsIn(db, 'subscriptions', { user: anyId(bPayload._id) })
    const bSavesAfter403 = await rowIdsIn(db, 'saves', { user: anyId(bPayload._id) })
    assert(
      bSubsAfter403.join(',') === bSubsBefore.join(','),
      `B's subscription rows are unchanged after the 403 (${bSubsBefore.length} before, ${bSubsAfter403.length} after, same ids)`,
    )
    assert(
      bSavesAfter403.join(',') === bSavesBefore.join(','),
      `B's save rows are unchanged after the 403 (${bSavesBefore.length} before, ${bSavesAfter403.length} after, same ids)`,
    )

    // The positive half: the same widening is what lets A's OWN deletion
    // complete (the cascade's users-doc delete runs as A with overrideAccess:
    // false, so it succeeds only because delete access is now adminOrSelf).
    // Snapshot B's mailbox first so B's later re-login cannot replay a spent
    // code.
    const priorMail = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(EMAIL_B)}&limit=20`).then((r) => r.json())
    const priorIds = new Set((priorMail.messages || []).map((x) => x.ID))

    precondition(await requestDeletionViaPanel(pageA), "fixture: A requests deletion through the panel")
    const link = await deleteLinkFor(EMAIL_A)
    assert(Boolean(link), "A's deletion email carries the callback link")
    if (!link) return
    await openDeleteLink(assert, pageA, link)
    assert((await db.collection('users').countDocuments({ email: emailALc })) === 0, "the widening's grant is real: A's own deletion completed (Payload users doc gone)")
    assert((await db.collection('user').countDocuments({ email: ciExact(EMAIL_A) })) === 0, "A's Better Auth user row is gone")

    // And B can still sign in AFTER A's deletion completed, to the SAME
    // account: same Payload doc id (a fresh registration would mint a new
    // one), owned rows still visible through B's own session.
    const ctxB2 = await browser.newContext({ serviceWorkers: 'block' })
    const pageB2 = await ctxB2.newPage()
    await otpLogin(pageB2, EMAIL_B, priorIds)
    const bPayloadAfter = await db.collection('users').findOne({ email: emailBLc })
    assert(
      Boolean(bPayloadAfter) && String(bPayloadAfter._id) === String(bPayload._id),
      'B signs in to the SAME Payload users doc after A is gone (same _id, not a fresh registration)',
    )
    const freshSubs = await ctxB2.request.get(`${BASE}/api/subscriptions?limit=100`).then((r) => r.json())
    assert(
      freshSubs?.totalDocs === bSubsBefore.length,
      `B still sees their ${bSubsBefore.length} subscription(s) through their own session (got ${freshSubs?.totalDocs})`,
    )
    const freshSaves = await ctxB2.request.get(`${BASE}/api/saves?limit=100`).then((r) => r.json())
    assert(
      freshSaves?.totalDocs === bSavesBefore.length,
      `B still sees their ${bSavesBefore.length} save(s) through their own session (got ${freshSaves?.totalDocs})`,
    )
    const bSubsFinal = await rowIdsIn(db, 'subscriptions', { user: anyId(bPayload._id) })
    assert(
      bSubsFinal.join(',') === bSubsBefore.join(','),
      `B's subscription rows survive A's completed deletion by identity (${bSubsBefore.length} before, ${bSubsFinal.length} after, same ids)`,
    )
  } finally {
    await browser.close()
    await mc.close()
  }
}

// ONCE per run, before any case: the cross-run state belongs to no case, and
// emptying it between cases would pull the favicon cache, the job queue and the
// poll-outcome singleton out from under an assertion that is mid-flight.
await emptyCrossRunState()

for (const name of toRun) {
  const c = CASES[name]
  console.log(`case: ${name} [${c.criterion}]`)
  await c.run()
}

await cleanupRun()

if (failures.length > 0) {
  const counts = new Map()
  for (const criterion of failures) counts.set(criterion, (counts.get(criterion) ?? 0) + 1)
  const grouped = [...counts.entries()].map(([criterion, n]) => `${criterion} x${n}`).join(', ')
  console.error(`gate-account-delete: ${failures.length} failure(s) [${grouped}]`)
  process.exit(1)
}
console.log('gate-account-delete: all assertions passed')
