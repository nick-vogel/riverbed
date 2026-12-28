// Fetch-status gate — RVBD #67 / #140. The reader's list read and its session
// read must be honest about failure.
//
//   Leg A — a 500 on the MOUNT list read shows the error state with a Retry,
//           instead of a "Loading…" that never ends.
//   Leg B — Retry, with the failure removed, paints the real list.
//   Leg C — a 500 on the MOUNT current-user read does NOT navigate to /login.
//   Leg D — a 401 on the MOUNT current-user read does NOT navigate to /login.
//   Leg E — a SUCCESSFUL current-user read carrying no user DOES navigate to
//           /login, so narrowing the condition did not delete the behaviour.
//   Leg F — a SUCCESSFUL current-user read with an EMPTY body does NOT navigate
//           to /login, because an empty body says nothing about the session.
//
// RVBD #141 adds the two reads whose failure destroys the user's DATA rather
// than only their view. It extends this file rather than adding a second one
// because the OTP login and the fixture feed are the expensive part of a gate
// run, and one file pays for them once.
//
//   Leg G — a 401 on the outbox poll leaves the painted rows on the screen.
//   Leg H — and leaves an in-flight save's badge entry counted.
//   Leg I — many consecutive failed polls produce EXACTLY ONE message.
//   Leg J — one successful poll clears the report, and the next failure after
//           that recovery produces a SECOND message.
//   Leg K — a failed capture-template read leaves the fields EMPTY, does not
//           load the built-in defaults, disables Save, and shows an inline
//           error.
//   Leg L — a successful read re-enables Save and populates the editor, and a
//           saved template round-trips back into it.
//   Leg M — a REFUSED capture-template save shows no "Saved." note and shows an
//           inline error.
//
// RVBD #142 adds the four reads that failed QUIETLY: each one rendered its
// failure as a legitimate EMPTY answer, so nothing on screen said a request had
// failed and the user read the emptiness as a fact about their own account.
//
//   Leg N — a failed folders read leaves the move-to destinations on the screen
//           and says the folders could not be loaded.
//   Leg O — a failed Recently Read read leaves the reading history on the
//           screen and says so.
//   Leg P — a failed API tokens read leaves the token list on the screen, shows
//           an inline error under it, and does NOT take the capture-template
//           editor down with it.
//   Leg P2 — a REFUSED REVOKE's message survives the token reload that follows
//           it, which the first version of leg P's fix destroyed by sharing one
//           error state between the read and the actions.
//   Leg Q — a NON-JSON body on the item-content read lands the article sheet on
//           its failed state instead of leaving it on the loading skeleton, and
//           raises no toast.
//
// ⚠ THE DOCUMENT IS SERVED UNSEEDED, AND THAT IS THE WHOLE RIG.
// `getReaderBootstrapFn` seeds `initialUnread` on every authenticated
// navigation, and `loaded` starts TRUE whenever that seed is present — so with a
// seed there is no "first load" to fail and no "Loading…" to be stuck on. The
// state under test exists only when the seed is absent, which is what the server
// function returns for a request carrying no session. `serveUnseededDocument`
// fulfils the DOCUMENT from a cookieless fetch while leaving the browser's
// cookie jar alone, so the page renders unseeded and every client read the mount
// effect makes is still authenticated. That is the real shape of the bug: an SSR
// miss followed by a failed client read.
//
// ⚠ `serviceWorkers: 'block'` IS LOAD-BEARING. `public/sw.js` is a pass-through
// the reader registers, and it re-issues requests from its own thread, which
// silently defeats `page.route`. Without the block every fault below is never
// applied and this gate goes green against unfixed code.
//
// ⚠ WHERE AN ASSERTION TURNS ON A REQUEST HAVING LANDED, IT LISTENS ON
// `requestfinished`. `route.continue()` and `route.fulfill()` return as soon as
// the route is handled, not when the page has the response, so "the read has
// answered, now assert nobody navigated" needs its own axis.
import { chromium } from 'playwright'
import { MongoClient } from 'mongodb'

import { cleanupFixtures } from './_fixture-cleanup.mjs'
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
  console.error('gate-fetch-status: cannot bootstrap admin')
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
const PREFIX = `gate-fetch-status-${stamp}`

const feedId = (
  await api('POST', '/feeds', {
    token: adminToken,
    body: { canonicalUrl: `${PREFIX}.invalid/f`, url: `https://${PREFIX}.invalid/f`, title: 'Fetch Status Outlet' },
  })
).json?.doc?.id

// The count is slack on purpose: every assertion below reads "the list has rows"
// rather than a particular row, so a leg cannot consume one.
//
// ⚠ RAISED FROM THREE TO SIX BY RVBD #142, because the legs that CONSUME a row
// now outnumber the fixture. A save retires its row from the unread list and
// legs G and H make one each; leg O marks a row read, which retires another; leg
// Q opens one, and River's auto-read retires that too. Three items ran out
// partway through leg O, and the symptom was not a FAIL but a 30 second timeout
// on a list that was simply empty, which reads as a broken gate rather than as a
// gate that ran out of fixtures.
const ITEM_COUNT = 6
const itemIds = []
for (let i = 0; i < ITEM_COUNT; i++) {
  const id = (
    await api('POST', '/items', {
      token: adminToken,
      body: {
        feed: feedId,
        guidHash: `${PREFIX}-${i}`,
        title: `Status Article ${i}`,
        url: `https://${PREFIX}.invalid/a${i}`,
        summary: 'A fixture article for the fetch-status gate.',
        publishedAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
      },
    })
  ).json?.doc?.id
  itemIds.push(id)
}
precondition(Boolean(feedId) && itemIds.every(Boolean), `admin fixture feed + ${ITEM_COUNT} items created`)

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
  await page.waitForURL(`${BASE}/reader`, { timeout: 10000 })
}

const browser = await chromium.launch({ headless: true })
// See the header: without the block the reader's service worker re-issues every
// request from its own thread and none of the faults below is ever applied.
const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 }, serviceWorkers: 'block' })
const page = await ctx.newPage()
await otpLogin(page, `${PREFIX}@riverbed.test`)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })

// Everything below runs inside try/finally, for the reason the optimistic-save
// gate states in full: an unguarded Playwright call throws on a missing element,
// which would end the run with no FAIL line, no summary and no fixture cleanup,
// and a crashed gate reads as a pass to anything grepping for failures.
try {
  const emptyState = page.locator('[data-testid="empty-state"]')
  const rows = page.locator('[data-testid="unread-item"]')

  /**
   * Serve the reader DOCUMENT unseeded, so `loaded` starts false and there is a
   * first load to fail at all.
   *
   * The document is fetched from node, which carries no cookies, and the result
   * is fulfilled into the page. The BROWSER's cookie jar is untouched, so every
   * client fetch the mount effect makes is still authenticated and each leg
   * faults exactly the read it names.
   *
   * ⚠ NOT `route.continue({ headers })` WITH `cookie` DELETED. That was tried
   * first and it does not work: Playwright takes the request's cookies from the
   * browser's own jar, so the header comes back and the server seeds the page
   * anyway. The gate then went green with three rows on screen, which is the
   * opposite of what it claims to test.
   */
  const serveUnseededDocument = () =>
    page.route(`${BASE}/reader**`, async (route) => {
      if (route.request().resourceType() !== 'document') return route.fallback()
      const res = await fetch(route.request().url(), { headers: { accept: 'text/html' } })
      await route.fulfill({ status: res.status, contentType: 'text/html', body: await res.text() })
    })

  // A read faulted with a status and a body the reader cannot parse as a page.
  const faultWith = (glob, status) =>
    page.route(glob, (route) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ errors: [{ message: 'arranged failure' }] }) }))

  /**
   * Load `/reader` and resolve once the named client read has LANDED. Returns
   * whether it did, so a leg can assert that its fault was really applied.
   *
   * The wait is on `requestfinished` rather than on the route handler, because
   * fulfilling a route says the fault was applied and says nothing about the
   * page having acted on it. Every assertion here is about what the reader did
   * NEXT, so the response has to be in the page first.
   */
  const gotoReaderAwaiting = async (match) => {
    const landed = page.waitForEvent('requestfinished', { predicate: (req) => match(req.url()), timeout: 15000 }).catch(() => null)
    await page.goto(`${BASE}/reader`, { waitUntil: 'domcontentloaded' })
    const didLand = Boolean(await landed)
    await sleep(600)
    return didLand
  }

  const isUnread = (url) => url.includes('/app-reader/unread')
  const isMe = (url) => url.includes('/api/users/me')

  // ---------- Leg A: the mount list read fails ----------
  await serveUnseededDocument()
  await faultWith('**/app-reader/unread*', 500)
  await gotoReaderAwaiting(isUnread)

  assert((await emptyState.count()) === 1, 'A: a failed first load shows an empty-state surface')
  assert((await emptyState.getAttribute('data-variant')) === 'error', 'A: the surface is the NEW `error` variant, not the unused `offline` one')
  assert((await page.locator('[data-testid="empty-title"]').innerText()).trim() === 'Could not load your items.', 'A: it says the items could not be loaded')
  const retry = page.locator('[data-testid="empty-action"][data-action-id="retry"]')
  assert((await retry.count()) === 1, 'A: it offers a Retry action')
  assert((await retry.innerText()).trim() === 'Try again', 'A: the Retry action reads "Try again"')
  assert(!(await page.locator('text=Loading…').count()), 'A: the permanent "Loading…" is gone')

  // ---------- Leg B: Retry recovers ----------
  await page.unroute('**/app-reader/unread*')
  const recovered = page.waitForEvent('requestfinished', { predicate: (req) => isUnread(req.url()), timeout: 15000 }).catch(() => null)
  await retry.click()
  await recovered
  await page.waitForSelector('[data-testid="unread-item"]', { timeout: 10000 }).catch(() => null)
  assert((await rows.count()) === ITEM_COUNT, `B: Retry paints the real list (${ITEM_COUNT} rows)`)
  assert((await emptyState.count()) === 0, 'B: and the error state is gone')

  // ---------- Leg C: a 500 on the mount current-user read ----------
  //
  // The list read is faulted TOO, and deliberately: this leg asserts both halves
  // of the fix, and the error state only exists while nothing is painted. The
  // pairing is also the honest one — an outage that answers 500 to
  // `/api/users/me` is answering 500 to the list read as well.
  await faultWith('**/api/users/me*', 500)
  await faultWith('**/app-reader/unread*', 500)
  assert(await gotoReaderAwaiting(isMe), 'C: the current-user read was made, so the 500 was applied')

  assert(new URL(page.url()).pathname === '/reader', 'C: a 500 on the current-user read does NOT navigate to /login')
  assert((await emptyState.getAttribute('data-variant')) === 'error', 'C: it is reported as a failed load instead')

  // ---------- Leg D: a 401 on the mount current-user read ----------
  //
  // The status that used to prove the session had gone. It does not: the reader
  // cannot tell a real expiry from an outage answering 401, and only one of
  // those two guesses throws away the user's place in the list.
  await page.unroute('**/api/users/me*')
  await faultWith('**/api/users/me*', 401)
  assert(await gotoReaderAwaiting(isMe), 'D: the current-user read was made, so the 401 was applied')

  assert(new URL(page.url()).pathname === '/reader', 'D: a 401 on the current-user read does NOT navigate to /login')
  assert((await emptyState.getAttribute('data-variant')) === 'error', 'D: the 401 is reported as a failed load, exactly like the 500')

  // ---------- Leg E: a successful read carrying no user ----------
  //
  // The one condition that still redirects. Narrowing the rule must not delete
  // it: a server that successfully answers "there is nobody here" is the only
  // thing that ever proved a signed-out user.
  await page.unroute('**/api/users/me*')
  await page.unroute('**/app-reader/unread*')
  await page.route('**/api/users/me*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: null }) }))
  await page.goto(`${BASE}/reader`, { waitUntil: 'domcontentloaded' })
  const redirected = await page
    .waitForURL((url) => new URL(url).pathname === '/login', { timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  assert(redirected, 'E: a SUCCESSFUL current-user read carrying no user DOES navigate to /login')

  // ---------- Leg F: a successful read with an EMPTY body ----------
  //
  // The near miss of leg E, and it must go the other way. An empty 200 says
  // nothing about the session, so reading it as "there is nobody here" would be
  // the redirect bug wearing a status code nobody looks at. `jsonOrThrow`
  // resolves an empty 2xx to `null` for every other read, so `fetchCurrentUser`
  // is the one helper that refuses that value.
  await page.unroute('**/api/users/me*')
  await page.route('**/api/users/me*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '' }))
  assert(await gotoReaderAwaiting(isMe), 'F: the current-user read was made, so the empty body was served')
  assert(new URL(page.url()).pathname === '/reader', 'F: a SUCCESSFUL current-user read with an EMPTY body does NOT navigate to /login')

  // =====================================================================
  // RVBD #141: the reads whose failure destroys data
  // =====================================================================
  //
  // Every route from legs A to F comes off first, INCLUDING the document route.
  // The legs below want an ordinary, seeded reader: the unseeded rig exists to
  // make a FIRST load failable, and these legs are about failures that arrive
  // after the reader has painted, which is the state the seed produces.
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.goto(`${BASE}/reader`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="unread-item"]', { timeout: 15000 })

  /** Poll a predicate rather than sleeping a guessed interval. */
  const waitUntil = async (pred, ms = 15000) => {
    for (let i = 0; i < Math.ceil(ms / 100); i++) {
      if (await pred()) return true
      await sleep(100)
    }
    return false
  }

  // Save the first unread row, through the real prompt. `/app-save` is what puts
  // a row in the outbox at all, and the optimistic badge entry leg H needs
  // exists only for a save made this way.
  const saveFirstRow = async (why) => {
    const id = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
    const target = page.locator(`[data-testid="unread-item"][data-item-id="${id}"]`)
    // The row actions are hover-revealed on a fine pointer, and the summary
    // paragraph sits over the button until then. `gate-optimistic-save.mjs`
    // hovers first for the same reason.
    //
    // ⚠ THE MOUSE IS PARKED FIRST, and without that this is FLAKY (found while
    // adding legs N to Q). The action cluster is `pointer-events-none` until
    // `group-hover`, so an unhovered row sends the click straight through to the
    // summary paragraph underneath it. Chromium recomputes `:hover` on a mouse
    // MOVE, and `hover()` generates no move when the pointer already sits on the
    // target point, which is the state a previous leg leaves it in. The row then
    // re-renders under a stationary pointer and is never hovered at all. Parking
    // at the origin guarantees the move is real. Measured: leg G failed two runs
    // in four without this, on "the summary intercepts pointer events" and on a
    // `why-input` that never appeared.
    await page.mouse.move(0, 0)
    await target.hover()
    await target.locator('[data-testid="save"]').click()
    await target.locator('[data-testid="why-input"]').waitFor({ timeout: 5000 })
    await target.locator('[data-testid="why-input"]').fill(why)
    await target.locator('[data-testid="confirm-save"]').click()
    return id
  }

  const outboxRows = page.locator('[data-testid="outbox-list"] [data-testid="outbox-item"]')
  const outboxToast = page.locator('[data-sonner-toast].riverbed-outbox-toast')
  const badge = page.locator('[data-testid="outbox-pending-count"]')
  const badgeCount = async () => ((await badge.count()) === 0 ? 0 : Number((await badge.textContent())?.trim() || '0'))

  // The outbox fault, with a COUNTER on it. "Many consecutive failed polls
  // produce one message" is only an assertion if the run can show that many
  // polls really did fail, and a 4-second interval measured by `sleep` alone is
  // a guess about timing rather than evidence.
  let outboxFaults = 0
  const faultOutbox401 = async () => {
    outboxFaults = 0
    await page.route('**/app-reader/outbox*', (route) => {
      outboxFaults += 1
      return route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, error: 'unauthorized' }),
      })
    })
  }

  assert(Boolean(await saveFirstRow('Leg G why-line, for the outbox rows.')), 'G: a row was saved to fill the outbox')
  await page.click('[data-testid="nav-outbox"]')
  await page.waitForSelector('[data-testid="outbox-list"]', { timeout: 10000 })
  await page.waitForSelector('[data-testid="outbox-item"]', { timeout: 15000 })
  const rowsBefore = await outboxRows.count()
  assert(rowsBefore >= 1, `G: the outbox is painted before the failure (${rowsBefore} rows)`)

  // ---------- Legs G and I: the poll fails, repeatedly ----------
  //
  // The Outbox view is open, so the 4-second poll is running and no click is
  // needed to reach the failure. That is the shape of the bug: the user is
  // looking at their captures and a poll they never asked for replaces them.
  await faultOutbox401()
  // THREE, not two. "Many failed polls produce one message" has to exclude a
  // reader that reports on every OTHER failure, and two failures cannot.
  assert(await waitUntil(() => Promise.resolve(outboxFaults >= 3), 30000), `I: at least three consecutive polls failed (${outboxFaults})`)
  await sleep(600)

  assert((await outboxRows.count()) === rowsBefore, `G: a 401 on the poll leaves the painted rows on the screen (${await outboxRows.count()} of ${rowsBefore})`)
  assert((await outboxToast.count()) === 1, `I: many failed polls produce EXACTLY ONE message (${await outboxToast.count()} toasts, ${outboxFaults} failed polls)`)
  assert(
    (await outboxToast.first().innerText()).includes('Could not refresh the outbox. The list may be out of date.'),
    'G: the reader says the refresh failed, in the reviewed copy',
  )

  // ---------- Leg H: the in-flight save badge entry survives ----------
  //
  // Back on the unread view FIRST, inside the SPA, for the reason
  // `gate-optimistic-save.mjs` states: the 4-second poll runs only while the
  // Outbox view is open, and an unpredictable extra fetch would make the counted
  // window a guess. A real navigation would also cancel the `/app-save` POST
  // this leg depends on.
  //
  // The entry under test is the one the save's OWN refetch would clear. That
  // refetch is the 401, and a failed read is no evidence that a capture was
  // drained, so the entry has to survive it. Before the fix the 401 reached the
  // success handler instead: it painted an empty outbox AND cleared the entry,
  // so this badge read zero.
  await page.click('[data-testid="feed-row-all"]')
  await sleep(800)
  const badgeBefore = await badgeCount()
  assert(badgeBefore === rowsBefore, `H: the badge still counts the painted rows during the outage (${badgeBefore})`)

  const faultsBeforeSave = outboxFaults
  assert(Boolean(await saveFirstRow('Leg H why-line, for the badge entry.')), 'H: a second row was saved during the outage')
  assert(
    await waitUntil(() => Promise.resolve(outboxFaults > faultsBeforeSave), 15000),
    "H: the save's own outbox refetch ran and was refused",
  )
  await sleep(800)
  const badgeAfter = await badgeCount()
  assert(badgeAfter === badgeBefore + 1, `H: a 401 leaves the in-flight save counted (${badgeBefore} -> ${badgeAfter})`)

  // ---------- Leg J: recovery re-arms the report ----------
  //
  // A manual user action is deliberately NOT the reset. Only the server
  // answering again clears the flag, so a user who clicks around during an
  // outage does not silence it, and a NEW outage after a recovery still speaks.
  //
  // ⚠ THE FIRST TOAST IS TAGGED BEFORE THE RECOVERY, and without that this leg
  // does not test what it says. "There is one toast after the second failure" is
  // satisfied by the FIRST toast never having left, so a reader that never
  // re-arms would pass on the strength of its own stale message. The tag makes
  // the second assertion name a DIFFERENT element.
  await outboxToast.first().evaluate((el) => el.setAttribute('data-leg-j-first', '1'))
  await page.unroute('**/app-reader/outbox*')
  await page.click('[data-testid="nav-outbox"]')
  await page.waitForSelector('[data-testid="outbox-list"]', { timeout: 10000 })
  assert(await waitUntil(async () => (await outboxToast.count()) === 0, 15000), 'J: one SUCCESSFUL poll takes the failure notice down')

  const secondToast = page.locator('[data-sonner-toast].riverbed-outbox-toast:not([data-leg-j-first])')
  await faultOutbox401()
  assert(await waitUntil(() => Promise.resolve(outboxFaults >= 1), 20000), 'J: a further poll failed after the recovery')
  assert(
    await waitUntil(async () => (await secondToast.count()) === 1, 10000),
    `J: the failure after a recovery produces a SECOND, NEW message (${await secondToast.count()} new toasts, ${await outboxToast.count()} in total)`,
  )
  await page.unroute('**/app-reader/outbox*')
  await waitUntil(async () => (await outboxToast.count()) === 0, 15000)

  // ---------- Leg K: the capture-template read fails ----------
  //
  // ⚠ THE FAULT IS SCOPED TO NON-GET LATER, BUT NOT HERE. This leg wants the
  // READ to fail, so it faults every method; leg M re-routes with the method
  // check so the panel can be opened successfully and only the WRITE refused.
  const templateBody = page.locator('[data-testid="template-body"]')
  const templateFilename = page.locator('[data-testid="template-filename"]')
  const saveTemplateBtn = page.locator('[data-testid="save-template"]')
  const templateError = page.locator('[data-testid="template-error"]')
  const savedNote = page.locator('[data-testid="template-saved-note"]')

  await faultWith('**/api/capture-templates**', 500)
  await page.click('[data-testid="nav-settings"]')
  await page.waitForSelector('[data-testid="template-body"]', { timeout: 10000 })
  await sleep(900)

  assert((await templateBody.inputValue()) === '', `K: a failed read leaves the body field EMPTY (got ${JSON.stringify(await templateBody.inputValue())})`)
  assert((await templateFilename.inputValue()) === '', 'K: a failed read leaves the filename field EMPTY')
  // Named separately from "empty", because loading the DEFAULTS is the specific
  // wrong answer: an editor holding them with Save disabled is one state change
  // away from writing them over the user's own template.
  assert(!(await templateBody.inputValue()).includes('{{title}}'), 'K: the built-in defaults were NOT loaded into the editor')
  assert(await saveTemplateBtn.isDisabled(), 'K: a failed read disables Save')
  assert((await templateError.count()) === 1, 'K: a failed read shows an inline error next to the control')
  assert(
    (await templateError.innerText()).trim() === 'Could not load your saved template. Editing is disabled until it loads.',
    'K: the inline error is the reviewed copy',
  )

  // ---------- Leg L: a successful read puts the editor back in service ----------
  await page.unroute('**/api/capture-templates**')
  await page.click('[data-testid="nav-outbox"]')
  await page.click('[data-testid="nav-settings"]')
  await page.waitForSelector('[data-testid="template-body"]', { timeout: 10000 })
  await sleep(900)

  assert(await saveTemplateBtn.isEnabled(), 'L: a successful read re-enables Save')
  assert((await templateError.count()) === 0, 'L: and clears the inline error')
  assert((await templateBody.inputValue()).length > 0, 'L: and populates the editor')

  // Round-trip a template the server has actually stored, so "populates the
  // saved values" is proved against a row rather than against the defaults this
  // user would get either way.
  const MARKER = `{{title}} {{url}} ${PREFIX} {{content}}`
  await templateBody.fill(MARKER)
  await saveTemplateBtn.click()
  assert(await waitUntil(async () => (await savedNote.count()) === 1, 10000), 'L: a successful save shows the "Saved." note')

  await page.click('[data-testid="nav-outbox"]')
  await page.click('[data-testid="nav-settings"]')
  await page.waitForSelector('[data-testid="template-body"]', { timeout: 10000 })
  await sleep(900)
  assert((await templateBody.inputValue()) === MARKER, 'L: the SAVED template comes back into the editor')

  // ---------- Leg M: the capture-template save is refused ----------
  //
  // The read is allowed through, so the panel opens populated and only the write
  // is refused. That is the real shape: a session that expires, or an access
  // rule that refuses, between opening Settings and pressing Save.
  await page.route('**/api/capture-templates**', (route) =>
    route.request().method() === 'GET'
      ? route.fallback()
      : route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ errors: [{ message: 'Forbidden' }] }) }),
  )
  await templateBody.fill(`${MARKER} edited`)
  await saveTemplateBtn.click()
  await sleep(900)

  assert((await savedNote.count()) === 0, 'M: a REFUSED save shows no "Saved." note')
  assert((await templateError.count()) === 1, 'M: a refused save shows an inline error')
  assert(
    (await templateError.innerText()).trim() === 'Could not save your template. Try again.',
    'M: the refused-save error is the reviewed copy, in the same place as the read error',
  )
  // Retryable, and the copy says "Try again", so the button must still be live.
  assert(await saveTemplateBtn.isEnabled(), 'M: a refused save leaves Save enabled, because a refused save is retryable')
  await page.unroute('**/api/capture-templates**')

  // =====================================================================
  // RVBD #142: the reads that failed QUIETLY
  // =====================================================================
  //
  // The four below share one shape and it is the hardest kind to notice: each
  // failure rendered as a legitimate EMPTY answer. No folders, no reading
  // history, no tokens, no article. Nothing on screen said a request had
  // failed, so the user reads the emptiness as a fact about their own account
  // and acts on it.
  //
  // Each leg therefore asserts TWO things, and the pair is the point. First
  // that the previously painted content SURVIVES, which is what separates this
  // from a cosmetic message. Second that the failure is NAMED, which is what
  // separates it from a reader that simply does nothing.

  // A toast selected by its text. These three have no class marker of their
  // own, unlike the outbox toast: that one is COUNTED, so it needed a name a
  // selector could hold on to, and these are only ever asserted present.
  const toastSaying = (text) => page.locator('[data-sonner-toast]', { hasText: text })

  /**
   * Fault a route matched by a PREDICATE rather than by a glob.
   *
   * ⚠ THE TWO ROUTES BELOW CARRY A QUERY STRING, and that is why they do not use
   * `faultWith`. Playwright's URL globs treat `?` as a single-character
   * wildcard, so `**\/api/folders?*` is not the literal it looks like, and
   * widening it to `**\/api/folders*` would swallow `/api/folders/:id` too and
   * fault a folder RENAME this file never meant to touch. A predicate says
   * exactly what it matches.
   *
   * The returned function is what `page.unroute` needs, because unrouting by
   * predicate requires the SAME function reference that routed it.
   */
  const faultMatching = async (pred, status) => {
    const handler = (route) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ errors: [{ message: 'arranged failure' }] }) })
    await page.route(pred, handler)
    return () => page.unroute(pred, handler)
  }

  const isFoldersList = (url) => new URL(url).pathname === '/api/folders'
  const isTokensList = (url) => new URL(url).pathname === '/api/api-tokens'

  // ---------- Leg N: the folders read fails ----------
  //
  // The destination list is `allFolders`, and an EMPTY folder (one holding no
  // subscribed feed) exists in the sidebar through that state and nothing else,
  // which makes it a direct readout of it. The move-to menu is asserted too,
  // because that is the surface the ticket names and a user acts on.
  //
  // ⚠ THE SEED PAINTS FIRST, AND THAT IS THE HONEST RIG. `/reader`'s loader
  // returns `allFolders` with its bootstrap, so the menu is populated before any
  // client read runs, and `runBootstrap`'s `void loadFolders()` then
  // revalidates over it. The bug is exactly that: a failed revalidation EMPTIED
  // a menu the server had just filled correctly.
  const folderRes = await ctx.request.post(`${BASE}/api/folders`, { data: { name: `Fetch Status Folder ${stamp}` } })
  const folderId = (await folderRes.json())?.doc?.id
  precondition(Boolean(folderId), 'an empty folder exists to be a move-to destination')

  const folderRow = page.locator(`[data-testid="folder-row"][data-folder-id="${folderId}"]`)

  /**
   * Load `/reader` and land on the UNREAD list, whatever view was open last.
   *
   * ⚠ THE VIEW IS PERSISTED, AND CLICKING THE SCOPE DOES NOT BEAT IT. `reader.tsx`
   * writes `riverbed:view` to `localStorage` and HYDRATES it in a mount effect,
   * so a reload after leg M reopens on SETTINGS. The unread list paints for the
   * frame before that effect runs, which is long enough for a `waitForSelector`
   * to pass and short enough that the next line finds nothing.
   *
   * Clicking `feed-row-all` was the first fix and it is NOT sufficient: the
   * hydration effect fires after the click and puts the view straight back to
   * `settings`. Measured, with the list empty and `/app-reader/unread` returning
   * four items at the same moment. So the stored value is SET rather than
   * raced with, and the click then only has to fix the scope.
   */
  const gotoUnread = async () => {
    await page.evaluate(() => window.localStorage.setItem('riverbed:view', 'unread'))
    await page.goto(`${BASE}/reader`, { waitUntil: 'domcontentloaded' })
    await page.click('[data-testid="feed-row-all"]', { timeout: 15000 })
    await page.waitForSelector('[data-testid="unread-item"]', { timeout: 15000 })
    // ⚠ AND THEN SETTLE. The list is VIRTUALIZED (`absolute left-0 top-0` rows),
    // so a row present at `waitForSelector` is not a row that will still be the
    // same DOM node a moment later: the scope click re-renders the window and
    // every row detaches and remounts. Leg O spent a 30 second timeout on
    // "element was detached from the DOM, retrying" without this.
    await sleep(700)
  }

  /**
   * Hover a row, having first PARKED THE POINTER somewhere else.
   *
   * Same reason `saveFirstRow` parks: the row's action cluster is
   * `pointer-events-none` until `group-hover`, and Chromium recomputes `:hover`
   * on a mouse MOVE. `hover()` generates no move when the pointer already sits
   * on the target point, so a row that re-rendered under a stationary pointer is
   * never hovered and the click falls through to the summary underneath.
   */
  const hoverRow = async (locator) => {
    await page.mouse.move(0, 0)
    await locator.hover()
  }

  await gotoUnread()
  assert(await waitUntil(async () => (await folderRow.count()) === 1, 10000), 'N: the folder is painted before the failure')

  const unfaultFolders = await faultMatching(isFoldersList, 500)
  await gotoUnread()
  await sleep(900)

  assert((await folderRow.count()) === 1, 'N: a failed folders read leaves the folder in the destination list')
  assert(
    await waitUntil(async () => (await toastSaying('Could not load your folders. Try again in a moment.').count()) >= 1, 10000),
    'N: and the reader says the folders could not be loaded, in the reviewed copy',
  )

  // The move-to menu itself, which is the surface the ticket names.
  await page.locator('[data-testid="feed-row"]').first().hover()
  await page.click('[aria-label="Manage Fetch Status Outlet"]')
  await page.click('[data-testid="move-folder-trigger"]')
  const destination = page.locator(`[data-testid="move-folder-option"][data-folder-id="${folderId}"]`)
  assert(
    await waitUntil(async () => (await destination.count()) === 1, 5000),
    'N: the move-to menu still offers the folder as a destination, instead of opening empty',
  )
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await unfaultFolders()

  // ---------- Leg O: the Recently Read read fails ----------
  //
  // An item has to have been READ for the history to be non-empty at all, and
  // marking one through the list is what puts it there. Without that this leg
  // cannot tell "the rows survived" from "there were never any rows".
  const historyRows = page.locator('[data-testid="history-item"]')
  // A fresh load rather than a continuation of leg N. That leg ends inside an
  // open Radix submenu, which holds a modal overlay over the list, and Escape
  // closing it is not something this leg should have to depend on.
  await gotoUnread()
  // Named, so a fixture that ran out reads as a fixture that ran out. Without
  // it the next line waits Playwright's 30 second default on an empty list and
  // the run ends with no summary at all.
  const unreadLeft = await page.locator('[data-testid="unread-item"]').count()
  precondition(unreadLeft >= 1, `O: an unread row is left to mark read (${unreadLeft})`)
  const firstRowId = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
  const firstRow = page.locator(`[data-testid="unread-item"][data-item-id="${firstRowId}"]`)
  await hoverRow(firstRow)
  await firstRow.locator('[data-testid="mark-read"]').click()
  await sleep(900)

  await page.click('[data-testid="nav-recently-read"]')
  await page.waitForSelector('[data-testid="history-list"]', { timeout: 10000 })
  assert(await waitUntil(async () => (await historyRows.count()) >= 1, 15000), 'O: the reading history is painted before the failure')
  const historyBefore = await historyRows.count()

  // Away and back, so the view effect re-runs the read with the fault applied.
  // The state is not remounted by that, which is the whole reason the previous
  // rows are still there to be destroyed.
  await faultWith('**/app-reader/recently-read*', 401)
  await page.click('[data-testid="feed-row-all"]')
  await page.click('[data-testid="nav-recently-read"]')
  await sleep(1200)

  assert(
    (await historyRows.count()) === historyBefore,
    `O: a failed read leaves the reading history on the screen (${await historyRows.count()} of ${historyBefore})`,
  )
  assert(
    await waitUntil(async () => (await toastSaying('Could not load your reading history.').count()) >= 1, 10000),
    'O: and the reader says the history could not be loaded, in the reviewed copy',
  )
  await page.unroute('**/app-reader/recently-read*')

  // ---------- Leg P: the API tokens read fails ----------
  //
  // The worst of the four to have read as data. "No tokens" and "your token was
  // revoked" are the same screen, and it is the screen a user checks to find out
  // whether a credential is still live: an emptied list reads as "my token is
  // gone", which a user acts on by minting a replacement.
  //
  // INLINE rather than a toast, through the EXISTING `token-error` element,
  // which renders directly under the list this read fills. The panel is already
  // in front of the user, so a toast would be a second copy of a message that
  // has somewhere better to go.
  const tokenRows = page.locator('[data-testid="api-token-row"]')
  const tokenError = page.locator('[data-testid="token-error"]')

  await page.click('[data-testid="nav-settings"]')
  await page.waitForSelector('[data-testid="open-create-token"]', { timeout: 10000 })
  await page.click('[data-testid="open-create-token"]')
  await page.waitForSelector('[data-testid="token-dialog"]', { timeout: 5000 })
  await page.fill('[data-testid="new-token-label"]', `Fetch Status Token ${stamp}`)
  await page.press('[data-testid="new-token-label"]', 'Enter')
  await page.waitForSelector('[data-testid="new-token-value"]', { timeout: 10000 })
  // TWICE. The reveal step arms on the first close and closes on the second,
  // because walking away from an uncopied secret is guarded.
  await page.click('[data-testid="done-new-token"]')
  await page.click('[data-testid="done-new-token"]')
  await page.waitForSelector('[data-testid="token-dialog"]', { state: 'detached', timeout: 5000 })
  assert(await waitUntil(async () => (await tokenRows.count()) >= 1, 10000), 'P: a token is listed before the failure')
  const tokensBefore = await tokenRows.count()

  const unfaultTokens = await faultMatching(isTokensList, 500)
  await page.click('[data-testid="nav-outbox"]')
  await page.click('[data-testid="nav-settings"]')
  await page.waitForSelector('[data-testid="open-create-token"]', { timeout: 10000 })
  await sleep(1200)

  assert(
    (await tokenRows.count()) === tokensBefore,
    `P: a failed tokens read leaves the token list on the screen (${await tokenRows.count()} of ${tokensBefore})`,
  )
  assert((await tokenError.count()) === 1, 'P: a failed tokens read shows an inline error next to the list')
  assert(
    (await tokenError.innerText()).trim() === 'Could not load your tokens.',
    'P: the inline error is the reviewed copy',
  )
  // The template editor shares the panel and its own read was NOT faulted, so a
  // tokens failure must not take it down with it. `loadSettings` awaits the two
  // in sequence, so a rejection escaping the first would skip the second
  // entirely and leave the editor blank and disabled for an unrelated reason.
  assert(await saveTemplateBtn.isEnabled(), 'P: a failed tokens read leaves the capture-template editor in service')

  await unfaultTokens()
  await page.click('[data-testid="nav-outbox"]')
  await page.click('[data-testid="nav-settings"]')
  await page.waitForSelector('[data-testid="open-create-token"]', { timeout: 10000 })
  assert(await waitUntil(async () => (await tokenError.count()) === 0, 10000), 'P: a successful read takes the inline error down again')

  // ---------- Leg P2: a REFUSED REVOKE survives the reload that follows it ----------
  //
  // ⚠ THIS LEG EXISTS BECAUSE THE FIRST VERSION OF THE FIX BROKE IT. Sharing one
  // `tokenError` state between the read and the actions looked obviously right:
  // the ticket even says feeding the existing state from the read is acceptable.
  // But `revokeToken` sets the error and THEN reloads the list, so a successful
  // reload cleared the message a few hundred milliseconds after the user was
  // shown it. They are then left believing a credential is dead while it still
  // authenticates, which is the worst available failure mode for this panel and
  // is the exact defect a previous review already fixed here once.
  //
  // The read now carries its own state and `tokenError` wins where both are set.
  // A successful read is proof the READ error is stale and proof of nothing at
  // all about a revoke.
  //
  // The revoke PATCH is refused and the LIST READ is left working, which is the
  // pairing that makes the wipe possible at all.
  await page.route(
    (url) => new URL(url).pathname.startsWith('/api/api-tokens/'),
    (route) =>
      route.request().method() === 'PATCH'
        ? route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ errors: [{ message: 'Forbidden' }] }) })
        : route.fallback(),
  )
  await page.click('[data-testid="revoke-token"]')
  assert(
    await waitUntil(async () => (await tokenError.count()) === 1, 10000),
    'P2: a refused revoke reports the failure',
  )
  // The reload is what used to wipe it, so the assertion has to outlast the
  // reload rather than race it.
  await sleep(1500)
  assert((await tokenError.count()) === 1, 'P2: and the message SURVIVES the token reload that follows the revoke')
  assert(
    (await tokenError.innerText()).trim() === 'Could not revoke that token. Try again.',
    `P2: the surviving message is the REVOKE failure, not the read's (${(await tokenError.innerText()).trim()})`,
  )
  await page.unrouteAll({ behavior: 'ignoreErrors' })

  // ---------- Leg Q: the item-content read answers a NON-JSON body ----------
  //
  // The sheet was already HALF right, and the half it got wrong is the one this
  // leg arranges. A body that PARSES but carries no `status: 'ok'` already
  // degraded to the fallback. A body that does NOT parse rejected inside a
  // handler nothing awaited, so the sheet sat on its loading skeleton for the
  // rest of the session with no way out but closing it. A 500 answering an HTML
  // error page is exactly that body.
  //
  // ⚠ AND NO TOAST, asserted as its own axis. The sheet reports the failure
  // where the user is looking, so a toast would be the same message twice. That
  // is a decision the ticket makes explicitly, which makes it a thing to pin
  // rather than a thing to leave unmeasured.
  const skeleton = page.locator('[data-testid="article-skeleton"]')
  const fallback = page.locator('[data-testid="article-fallback"]')

  await gotoUnread()
  await page.route('**/app-items/*/open', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><html><body>Sign in</body></html>' }),
  )
  const toastsBeforeOpen = await page.locator('[data-sonner-toast]').count()
  const unreadForOpen = await page.locator('[data-testid="unread-item"]').count()
  precondition(unreadForOpen >= 1, `Q: an unread row is left to open (${unreadForOpen})`)
  // By id rather than by position, for the virtualization reason `gotoUnread`
  // states: `.first()` re-resolves between the resolution and the click.
  const openRowId = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
  await page.locator(`[data-testid="unread-item"][data-item-id="${openRowId}"] [data-testid="open-item"]`).click()
  await page.waitForSelector('[data-testid="article-view"]', { timeout: 10000 })

  assert(await waitUntil(async () => (await fallback.count()) === 1, 10000), 'Q: a NON-JSON body lands the sheet on its FAILED state')
  assert((await skeleton.count()) === 0, 'Q: and the loading skeleton is gone, instead of spinning for the rest of the session')
  assert(
    (await page.locator('[data-sonner-toast]').count()) <= toastsBeforeOpen,
    'Q: the article sheet raises NO toast, because it shows the failure where the user is looking',
  )
  await page.unroute('**/app-items/*/open')
} catch (crash) {
  failures += 1
  console.error(`FAIL: the gate CRASHED before finishing — ${crash?.message ?? crash}`)
  console.error(crash?.stack ?? '')
} finally {
  await browser.close().catch(() => {})
  await cleanupFixtures({ feeds: new RegExp(PREFIX), users: new RegExp(PREFIX) })
}

console.log(failures === 0 ? '\ngate-fetch-status: PASS' : `\ngate-fetch-status: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
