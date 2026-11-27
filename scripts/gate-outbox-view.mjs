// Phase 2 (reader-v2) Step 7 gate: the reader's Outbox view + the real
// error/retry model (AC 19). Distinct from gate-outbox-doc.mjs (which runs the
// bridge-client curl walkthrough); this drives the reader's OWN view via the
// session-authenticated GET /app-reader/outbox and asserts the derived
// pending/synced/error states, live-without-reload status flips (the view
// polls), the errored item staying in the bridge client's pending list, Retry,
// and cross-user isolation.
import { chromium } from 'playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'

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
  console.error('gate-outbox-view: cannot bootstrap admin')
  process.exit(1)
}

{
  const { MongoClient } = await import('mongodb')
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
}

const stamp = Date.now()
const feedId = (
  await api('POST', '/feeds', {
    token: adminToken,
    body: { canonicalUrl: `gate-outbox-view-${stamp}.invalid/f`, url: `https://gate-outbox-view-${stamp}.invalid/f`, title: 'Outbox View Outlet' },
  })
).json?.doc?.id
const itemIds = []
for (let i = 0; i < 2; i++) {
  const id = (
    await api('POST', '/items', {
      token: adminToken,
      body: {
        feed: feedId,
        guidHash: `gate-outbox-view-${stamp}-${i}`,
        title: `Outbox fixture ${i}`,
        url: `https://gate-outbox-view-${stamp}.invalid/${i}`,
        summary: `Fixture ${i}.`,
        publishedAt: `2026-04-0${i + 1}T00:00:00.000Z`,
      },
    })
  ).json?.doc?.id
  itemIds.push(id)
}
assert(Boolean(feedId) && itemIds.every(Boolean), 'admin fixture feed + 2 items created')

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

const bridge = (method, path, token, body) =>
  fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Token ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  })

const browser = await chromium.launch({ headless: true })

const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const pageA = await ctxA.newPage()
const emailA = `gate-outbox-view-a-${stamp}@riverbed.test`
await otpLogin(pageA, emailA)
await ctxA.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId, mode: 'triage' } })
await ctxA.request.post(`${BASE}/app-save`, { data: { itemId: itemIds[0], why: 'why for save one' } })
await ctxA.request.post(`${BASE}/app-save`, { data: { itemId: itemIds[1], why: 'why for save two' } })
const rawTokenA = (await (await ctxA.request.post(`${BASE}/app-tokens`, { data: { label: 'gate-outbox-view-a' } })).json()).token
assert(typeof rawTokenA === 'string' && rawTokenA.length > 0, 'user A minted a bridge token')

// Resolve the two save ids (newest-first) from A's own view endpoint.
const outboxA = async () => (await ctxA.request.get(`${BASE}/app-reader/outbox`).then((r) => r.json())).items
const initial = await outboxA()
const saveOne = initial.find((s) => s.why === 'why for save one')
const saveTwo = initial.find((s) => s.why === 'why for save two')
assert(Boolean(saveOne) && Boolean(saveTwo), 'both saves returned by GET /app-reader/outbox')
assert(saveOne.status === 'pending' && saveTwo.status === 'pending', 'both saves start pending')

await pageA.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
await pageA.click('[data-testid="nav-outbox"]')
await pageA.waitForSelector('[data-testid="outbox-list"]')
await sleep(400)
assert((await pageA.locator('[data-testid="outbox-item"]').count()) === 2, 'outbox view lists both saves')
assert(
  (await pageA.locator('[data-testid="outbox-item"][data-status="pending"]').count()) === 2,
  'both rows render as pending in the view',
)
assert(await pageA.locator(`[data-save-id="${saveOne.id}"]`).getByText('why for save one').count() > 0, 'a save shows its why-line')

const ackRes = await bridge('POST', `/app-outbox/${saveOne.id}/ack`, rawTokenA)
assert(ackRes.status === 200, `bridge ack returned 200 (${ackRes.status})`)
const syncedRowLeft = await pageA
  .locator(`[data-save-id="${saveOne.id}"]`)
  .waitFor({ state: 'detached', timeout: 8000 })
  .then(() => true)
  .catch(() => false)
assert(syncedRowLeft, 'a synced save leaves the outbox live (view poll, no reload)')
assert(!(await outboxA()).some((s) => s.id === saveOne.id), 'GET /app-reader/outbox no longer returns the synced save')

const errRes = await bridge('POST', `/app-outbox/${saveTwo.id}/error`, rawTokenA, { reason: 'could not write to the vault' })
assert(errRes.status === 200, `bridge error-report returned 200 (${errRes.status})`)
const saveTwoErrored = await pageA
  .locator(`[data-save-id="${saveTwo.id}"][data-status="error"]`)
  .waitFor({ timeout: 8000 })
  .then(() => true)
  .catch(() => false)
assert(saveTwoErrored, 'save two flips to error live')
assert(
  (await pageA.locator(`[data-save-id="${saveTwo.id}"] [data-testid="outbox-error-reason"]`).innerText()).includes('could not write to the vault'),
  'the error reason is shown on the row',
)

const pendingList = await bridge('GET', '/app-outbox', rawTokenA).then((r) => r.json())
assert(
  pendingList.items.some((i) => i.id === saveTwo.id),
  'errored save is still pending for the bridge client (it would retry it naturally)',
)

await pageA.locator(`[data-save-id="${saveTwo.id}"] [data-testid="outbox-retry"]`).click()
const saveTwoBackToPending = await pageA
  .locator(`[data-save-id="${saveTwo.id}"][data-status="pending"]`)
  .waitFor({ timeout: 8000 })
  .then(() => true)
  .catch(() => false)
assert(saveTwoBackToPending, 'Retry returns save two to pending')
const afterRetry = (await outboxA()).find((s) => s.id === saveTwo.id)
assert(afterRetry.status === 'pending' && !afterRetry.errorReason, 'syncError cleared server-side after Retry')

const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const emailB = `gate-outbox-view-b-${stamp}@riverbed.test`
const pageB = await ctxB.newPage()
await otpLogin(pageB, emailB)
const rawTokenB = (await (await ctxB.request.post(`${BASE}/app-tokens`, { data: { label: 'gate-outbox-view-b' } })).json()).token
const outboxB = (await ctxB.request.get(`${BASE}/app-reader/outbox`).then((r) => r.json())).items
assert(outboxB.length === 0, "user B's outbox does not include A's saves")
const bErr = await bridge('POST', `/app-outbox/${saveTwo.id}/error`, rawTokenB, { reason: 'malicious' })
assert(bErr.status === 404, `B cannot report an error on A's save (${bErr.status})`)
const stillClean = (await outboxA()).find((s) => s.id === saveTwo.id)
assert(!stillClean.errorReason, "A's save two is untouched by B's attempt")

await pageA.locator(`[data-save-id="${saveTwo.id}"] [data-testid="outbox-remove"]`).click()
assert(await pageA.locator(`[data-save-id="${saveTwo.id}"] [data-testid="outbox-remove-confirm"]`).count() > 0, 'Remove shows a confirm affordance')
await pageA.locator(`[data-save-id="${saveTwo.id}"] [data-testid="outbox-remove-cancel"]`).click()
await sleep(200)
assert((await outboxA()).some((s) => s.id === saveTwo.id), 'Cancel aborts the remove (save still present)')

await pageA.locator(`[data-save-id="${saveTwo.id}"] [data-testid="outbox-remove"]`).click()
// THE TRIGGER TIME IS TAKEN HERE (RVBD-44). This used to be a single
// point-in-time `count() >= 1` sample taken after the confirm click and the
// detached-wait below. `removeSave`'s Undo toast carries `duration: 6000`
// (reader.tsx `removeSave`), and under sweep load the confirm click, the
// detached-wait and the assertions in between can together burn more than
// 6000ms of real wall clock, so the sample landed after the toast had already
// expired on its own — a flake with no product defect behind it. Polled from
// the trigger, the same shape gate-kick-failure.mjs uses for its own toast
// band, instead of sampled once.
const removeTriggerAt = Date.now()
await pageA.locator(`[data-save-id="${saveTwo.id}"] [data-testid="outbox-remove-confirm"]`).click()
await pageA.locator(`[data-save-id="${saveTwo.id}"]`).waitFor({ state: 'detached', timeout: 8000 })
assert(!(await outboxA()).some((s) => s.id === saveTwo.id), 'Confirmed remove deletes the save')

const undo = pageA.locator('button:has-text("Undo")')
// THE BAND IS ASSERTED BY WALL CLOCK AND TRANSCRIBED FROM THE TOAST CALL SITE,
// never imported — see gate-kick-failure.mjs's header for why. The Undo
// toast's own duration is 6000ms (reader.tsx `removeSave`'s
// `toast('Removed from outbox', { duration: 6000, ... })`). CEILING_MS is the
// poll budget for the affordance to APPEAR, set comfortably under 6000 so a
// toast found right at the ceiling still has real time left before its own
// auto-dismiss; FLOOR_MS is the minimum time the affordance then has to keep
// standing before this gate clicks it.
//
// This gate cannot measure the toast's FULL lifetime the way gate-kick-failure
// measures its band (poll to disappearance) — that would consume the very
// toast the next line has to click, making the Undo restore below untestable.
// So this asserts a bounded MINIMUM instead: still present at the floor, then
// click immediately, well inside the remaining margin.
const UNDO_CEILING_MS = 5_000
const UNDO_FLOOR_MS = 500
let undoAppearedAt = null
while (Date.now() < removeTriggerAt + UNDO_CEILING_MS) {
  if ((await undo.count()) >= 1) {
    undoAppearedAt = Date.now()
    break
  }
  await sleep(50)
}
assert(undoAppearedAt !== null, 'an Undo affordance is shown after remove')

if (undoAppearedAt !== null) {
  const floorSampleIn = undoAppearedAt + UNDO_FLOOR_MS - Date.now()
  if (floorSampleIn > 0) await sleep(floorSampleIn)
  assert((await undo.count()) >= 1, `the Undo affordance is still standing ${UNDO_FLOOR_MS}ms after it appeared, and clickable`)
}

await undo.first().click()
await sleep(1200)
assert((await outboxA()).length === 1, 'Undo recreates the removed save (back in the outbox)')

// The capture BODY renders when a bridge client polls, not when the save was
// made, so the save-time "your template is broken" warning cannot see a
// template that broke afterwards. Without a read-side signal, the user's only
// clue would be default-shaped notes quietly arriving in their vault.
const setTemplate = async (body, filenamePattern) => {
  const existing = (await ctxA.request.get(`${BASE}/api/capture-templates?limit=1`).then((r) => r.json()))?.docs?.[0]
  const data = { body, filenamePattern }
  if (existing?.id) await ctxA.request.patch(`${BASE}/api/capture-templates/${existing.id}`, { data })
  else await ctxA.request.post(`${BASE}/api/capture-templates`, { data })
}
const fallbackFlag = async () => (await outboxA())[0]?.bodyTemplateFallback
const warningCount = () => pageA.locator('[data-testid="outbox-template-fallback"]').count()

assert((await fallbackFlag()) === false, 'no body-fallback flag while the template is untouched')
assert((await warningCount()) === 0, 'no fallback warning in the view while the template is fine')

// A GOOD body with a BROKEN filename pattern. This is the discriminator for
// the whole step: the old whole-template fallback replaced BOTH halves when
// either broke, so it would raise the body warning here — and would serve the
// DEFAULT body on every poll to a user whose body template is perfectly fine.
await setTemplate('{{title}}\n{{content}}\n', '{{title}}-capture.md')
await sleep(1200)
assert((await fallbackFlag()) === false, 'a broken FILENAME pattern does not flag the body as fallen back')
assert((await warningCount()) === 0, 'a broken FILENAME pattern shows no body-fallback warning')

// Now break the body half.
await setTemplate('{{nope}}\n', 'YYYY-MM-DD-capture.md')
assert((await fallbackFlag()) === true, 'a body template broken after the save is flagged by GET /app-reader/outbox')
const fallbackWarningShown = await pageA
  .locator('[data-testid="outbox-template-fallback"]')
  .first()
  .waitFor({ timeout: 8000 })
  .then(() => true)
  .catch(() => false)
assert(fallbackWarningShown, 'the fallback warning appears in the reader outbox view, live (view poll, no reload)')

// And clears when fixed.
await setTemplate('{{title}}\n{{content}}\n', 'YYYY-MM-DD-capture.md')
await pageA.locator('[data-testid="outbox-template-fallback"]').first().waitFor({ state: 'detached', timeout: 8000 })
assert((await fallbackFlag()) === false, 'the flag clears once the body template is fixed')

// The reported defect: an entry that can NEVER sync renders identically to one saved
// seconds ago, because both are just "Pending". Age is the only honest signal available
// (nothing errored — nobody collected it), so it is asserted in BOTH directions: a fresh
// save must NOT carry the notice, or it is permanent chrome rather than a signal.
//
// Seeds its OWN two saves rather than reusing the ones above, which earlier steps ack and
// remove — reusing them asserted against a row that no longer existed. Runs last because
// backdating changes `-createdAt` ordering and reordered the rows under earlier steps.
{
  const mk = async (suffix) => {
    const it = (
      await api('POST', '/items', {
        token: adminToken,
        body: {
          feed: feedId,
          guidHash: `stall-${stamp}-${suffix}`,
          title: `Stall fixture ${suffix}`,
          url: `https://stall-${stamp}.invalid/${suffix}`,
          publishedAt: new Date().toISOString(),
        },
      })
    ).json?.doc?.id
    await ctxA.request.post(`${BASE}/app-save`, { data: { itemId: it, why: `stall why ${suffix}` } })
    return it
  }
  await mk('old')
  await mk('new')
  await mk('err')
  const rows = await outboxA()
  const oldRow = rows.find((r) => r.why === 'stall why old')
  const newRow = rows.find((r) => r.why === 'stall why new')
  const errRow = rows.find((r) => r.why === 'stall why err')
  assert(Boolean(oldRow) && Boolean(newRow) && Boolean(errRow), 'precondition: all three stall fixtures are in the outbox')
  // `assert` RECORDS a failure rather than throwing, so without this the block falls
  // through into `new ObjectId(undefined)`, dies on a TypeError, and skips both the
  // cleanup below and `browser.close()` — leaking a chromium process and leaving exactly
  // the residue the cleanup exists to prevent.
  if (!oldRow || !newRow || !errRow) {
    console.error('gate-outbox-view: stall fixtures missing, skipping the stalled-notice checks')
  } else {

  const { MongoClient, ObjectId } = await import('mongodb')
  const cl = new MongoClient(MONGO)
  await cl.connect()
  const backdated = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)
  const res = await cl
    .db()
    .collection('saves')
    .updateOne({ _id: new ObjectId(oldRow.id) }, { $set: { createdAt: backdated } })
  // Old AND errored: the combination the status clause exists to separate.
  const resErr = await cl
    .db()
    .collection('saves')
    .updateOne(
      { _id: new ObjectId(errRow.id) },
      { $set: { createdAt: backdated, syncError: 'could not write to the vault' } },
    )
  await cl.close()
  assert(res.modifiedCount === 1, 'precondition: the old fixture was backdated past the stalled threshold')
  assert(resErr.modifiedCount === 1, 'precondition: the errored fixture is both backdated AND carrying a syncError')

  await pageA.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await pageA.click('[data-testid="nav-outbox"]')
  await pageA.waitForSelector('[data-testid="outbox-list"]')
  await sleep(500)
  const stalledOn = async (id) =>
    pageA.locator(`[data-testid="outbox-item"][data-save-id="${id}"] [data-testid="outbox-stalled"]`).count()
  assert((await stalledOn(oldRow.id)) === 1, 'a save pending past the threshold says it is still waiting to sync')
  assert((await stalledOn(newRow.id)) === 0, 'a save made moments ago does NOT, so the notice stays a signal')
  // The `status === 'pending'` clause, which the two assertions above do NOT reach: removing
  // it left them both green. An OLD save that has genuinely ERRORED would then render
  // "Failed: <reason>" and "Still waiting to sync" together, telling the user nothing has
  // failed directly underneath the thing that failed.
  assert((await stalledOn(errRow.id)) === 0, 'an old save that has ERRORED shows only its failure, not the waiting notice')
  assert(
    (await pageA.locator(`[data-testid="outbox-item"][data-save-id="${errRow.id}"] [data-testid="outbox-error-reason"]`).count()) === 1,
    'precondition: that errored row really is rendering its Failed reason, so the check above is not vacuous',
  )

  // Cleans up its own fixtures for HYGIENE, and for nothing stronger: leftovers
  // cannot reach a later run's assertions, because each run mints a fresh user
  // and `/app-reader/outbox` is user-scoped. Measured over five consecutive runs
  // with the cleanup disabled, which showed no interference at all. Leaving rows
  // in a shared lane database is still the wrong default.
  const cl2 = new MongoClient(MONGO)
  await cl2.connect()
  await cl2
    .db()
    .collection('saves')
    .deleteMany({ _id: { $in: [new ObjectId(oldRow.id), new ObjectId(newRow.id), new ObjectId(errRow.id)] } })
  await cl2.close()
  }
}

await browser.close()
if (failures > 0) {
  console.error(`gate-outbox-view: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-outbox-view: all assertions passed')
