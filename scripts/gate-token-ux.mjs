// Gate: the API-token CREATION EXPERIENCE in the reader's Settings panel.
//
// Distinct from gate-tokens.mjs, which proves the token WORKS (authenticates
// the outbox, revokes, scopes). Nothing proved the screen you create it on is
// usable, and it was not: the create button was enabled with an empty label so
// the one-click path produced `(unlabeled)` rows, and the token appeared with
// no copy affordance at all — only a "Done, I've copied it" button confirming
// an action the UI never offered, on a value shown exactly once.
//
// The flow is now the two-step dialog every credential-issuing product
// converged on (name it, then reveal it once): see
// docs/specs/riverbed-token-creation-ux.md for the sources.
//
// These assertions are deliberately about the SCREEN. The unit tests in
// src/lib/tokenLabel.test.ts pin the suggestion string; only a browser can show
// that the dialog opens, that the button actually disables, that Escape is
// guarded while the token is uncopied, and that Copy actually reaches the
// clipboard.
import { chromium } from 'playwright'
import { MongoClient } from 'mongodb'
import { onExitCleanupFixtures } from './_fixture-cleanup.mjs'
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

const stamp = Date.now()
const EMAIL = `gate-token-ux-${stamp}@riverbed.test`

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

// Clear the auth throttles before signing in, exactly as gate-tokens.mjs does.
// Without this the gate is single-shot: the second run in a window is rate
// limited at the OTP step and dies inside otpLogin, BEFORE any assertion runs —
// which prints no `FAIL` lines at all and reads as a pass to anything grepping
// for them. A gate that cannot fail loudly is worse than no gate.
{
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
}

// Registered BEFORE anything is seeded, and it runs on the throw path too. A
// hand-rolled block at the end of the script is the wrong shape twice over: it
// misses Better Auth's `user`/`session`/`account` rows, which are the bigger
// half of the pile (measured 2,285 against 9 Payload users), and it never runs
// when an assertion throws — which is exactly the run you repeat while
// debugging.
const cleanupRun = onExitCleanupFixtures({ users: new RegExp(`gate-token-ux-${stamp}`) })

const browser = await chromium.launch({ headless: true })
// Clipboard permission has to be granted explicitly, otherwise
// navigator.clipboard.writeText rejects in headless Chromium and the gate would
// measure the permission prompt rather than the button.
//
// `serviceWorkers: 'block'` is load-bearing for the cancel-then-retry leg.
// The reader registers `/sw.js` (reader.tsx:1836) and that worker re-issues
// EVERY request, including POSTs, from its own thread —
// `event.respondWith(fetch(event.request))`. A request that originates in the
// worker never reaches `page.route`, so the interception silently did nothing
// and the leg degraded into "create fast, then cancel", which asserts nothing.
// Blocking is safe here precisely because the worker is a pure pass-through:
// nothing this gate measures depends on it.
const ctx = await browser.newContext({
  permissions: ['clipboard-read', 'clipboard-write'],
  serviceWorkers: 'block',
})
const page = await ctx.newPage()
await otpLogin(page, EMAIL)

// The reader shell renders its sidebar before React has hydrated it, so a click
// fired the instant /reader resolves lands on a button with no handler attached
// and is silently swallowed. Retry the click until the panel actually opens
// rather than sleeping a guessed interval — a fixed sleep would be both slower
// and flakier on a cold Vite dev server.
await page.waitForSelector('[data-testid="nav-settings"]')
let settingsOpen = false
for (let i = 0; i < 15 && !settingsOpen; i++) {
  await page.click('[data-testid="nav-settings"]').catch(() => {})
  settingsOpen = await page
    .waitForSelector('[data-testid="settings-panel"]', { timeout: 1000 })
    .then(() => true)
    .catch(() => false)
}
assert(settingsOpen, 'the Settings panel opens from the sidebar')
if (!settingsOpen) {
  console.error('gate-token-ux: cannot reach the settings panel')
  await browser.close()
  await cleanupRun()
  process.exit(1)
}

// 1. The settings screen offers a create BUTTON, not an inline form. The name
//    field must not exist until the dialog is open — an inline field is what
//    let a token be created without ever reading its name.
assert(await page.isVisible('[data-testid="open-create-token"]'), 'settings offers a Create token button')
assert(
  (await page.locator('[data-testid="new-token-label"]').count()) === 0,
  'no name field is present before the dialog opens',
)

await page.click('[data-testid="open-create-token"]')
const dialogOpened = await page
  .waitForSelector('[data-testid="token-dialog"]', { timeout: 5000 })
  .then(() => true)
  .catch(() => false)
assert(dialogOpened, 'the create dialog opens')
if (!dialogOpened) {
  console.error('gate-token-ux: the dialog never opened; the rest cannot be measured')
  await browser.close()
  await cleanupRun()
  process.exit(1)
}

// 2. The name is REQUIRED and the field is EMPTY, carrying only a placeholder
//    suggestion. A pre-filled name is one the user can accept without reading.
const initialValue = await page.inputValue('[data-testid="new-token-label"]')
assert(initialValue === '', `the name field opens empty (got "${initialValue}")`)
const placeholder = await page.getAttribute('[data-testid="new-token-label"]', 'placeholder')
assert((placeholder ?? '').trim().length > 0, `a name suggestion is offered as a placeholder ("${placeholder}")`)
assert(!(placeholder ?? '').includes('—'), 'the suggestion contains no em-dash (repo copy rule)')
assert(await page.isDisabled('[data-testid="create-token"]'), 'create is DISABLED until a name is typed')

// Whitespace is not a name. Without this the trim() guard could regress to a
// truthiness check and an all-spaces name would sail through.
await page.fill('[data-testid="new-token-label"]', '   ')
assert(await page.isDisabled('[data-testid="create-token"]'), 'create stays disabled for a whitespace-only name')
const LABEL = `Gate UX ${stamp}`
await page.fill('[data-testid="new-token-label"]', LABEL)
assert(await page.isEnabled('[data-testid="create-token"]'), 'create becomes enabled once a name is typed')

// 3. Enter submits — typing a name and pressing Enter is the whole interaction,
//    so it must not require reaching for the mouse.
await page.press('[data-testid="new-token-label"]', 'Enter')
const enterCreated = await page
  .waitForSelector('[data-testid="new-token-value"]', { timeout: 10000 })
  .then(() => true)
  .catch(() => false)
assert(enterCreated, 'pressing Enter in the name field creates the token')
if (!enterCreated) {
  console.error('gate-token-ux: no token was revealed; the rest cannot be measured')
  await browser.close()
  await cleanupRun()
  process.exit(1)
}

const shown = (await page.textContent('[data-testid="new-token-secret"]'))?.trim() ?? ''
assert(/^rvbd_[0-9a-f]{64}$/.test(shown), `the raw token is revealed (${shown.length} chars)`)
assert((await page.textContent('[data-testid="token-dialog"]'))?.includes(LABEL), 'the reveal step names the token it just made')
assert(
  (await page.textContent('[data-testid="token-dialog"]'))?.includes('only time'),
  'the reveal step warns that this is the only showing',
)

// 4. Leaving WITHOUT copying is guarded — closing destroys the only copy. The
//    first attempt asks, the second goes through. It must not be a hard trap.
await page.keyboard.press('Escape')
// Assert the dialog FAILS to detach, rather than that it is currently visible.
// Radix animates its exit, so an `isVisible` check immediately after Escape
// passes on a dialog that is already closing — which it did, silently, when the
// guard was mutated away (2026-08-04). The tolerance has to outlast the
// animation for the check to mean anything.
const closedOnEscape = await page
  .waitForSelector('[data-testid="token-dialog"]', { state: 'detached', timeout: 1500 })
  .then(() => true)
  .catch(() => false)
assert(!closedOnEscape, 'Escape does not close the reveal step while uncopied')
assert(await page.isVisible('[data-testid="token-close-warning"]'), 'leaving uncopied warns first')

// 5. COPY — the point of the whole task.
await page.click('[data-testid="copy-new-token"]')
const clipboard = await page.evaluate(() => navigator.clipboard.readText())
assert(clipboard === shown, 'the copy button puts the revealed token on the clipboard')
assert((await page.textContent('[data-testid="copy-new-token"]'))?.includes('Copied'), 'the copy button confirms it copied')
// Not colour or icon alone (the repo's standing a11y rule): the confirmation
// has to be readable as text by a screen reader. BOTH halves are asserted —
// the text, and that the element carrying it is a live region. Checking only
// the text let the `role`/`aria-live` attributes be stripped with the gate
// still green, which is the half that makes it reach a screen reader at all.
// Resolve through count() first. A locator that matches NOTHING throws on
// textContent/getAttribute, and a thrown gate prints no FAIL line at all — it
// dies with a stack trace that reads as "no failures" to anything grepping.
// Stripping the attributes has to be a red assertion, not a crash.
const liveRegion = page.locator('[data-testid="token-dialog"] [role="status"]')
const liveRegionCount = await liveRegion.count()
assert(liveRegionCount === 1, `the confirmation sits in a role=status element (found ${liveRegionCount})`)
const liveText = liveRegionCount ? await liveRegion.first().textContent() : null
const liveAttr = liveRegionCount ? await liveRegion.first().getAttribute('aria-live') : null
assert(liveText?.includes('Token copied to the clipboard.'), 'the copy confirmation is announced as text')
assert(liveAttr === 'polite', `the confirmation is aria-live=polite, so it is actually announced (got ${liveAttr})`)
assert(
  (await page.locator('[data-testid="token-close-warning"]').count()) === 0,
  'copying retracts the uncopied warning',
)

// 6. Once copied, Done closes in ONE press — the guard must not outstay the
//    condition it exists for.
await page.click('[data-testid="done-new-token"]')
const closedOnDone = await page
  .waitForSelector('[data-testid="token-dialog"]', { state: 'detached', timeout: 5000 })
  .then(() => true)
  .catch(() => false)
assert(closedOnDone, 'Done closes the dialog in one press once the token is copied')

// 7. The token lands in the list under its name, NOT as `(unlabeled)`, with the
//    creation date that tells two same-named devices apart.
const rows = await page.locator('[data-testid="api-token-row"]').allTextContents()
assert(rows.some((r) => r.includes(LABEL)), 'the new token is listed under its name')
assert(!rows.some((r) => r.includes('(unlabeled)')), 'no token in the list is unlabeled')
assert(rows.some((r) => r.includes(LABEL) && /created/.test(r)), 'the list row shows when the token was created')

// 8. Reopening starts clean: no stale secret from the previous run, back on the
//    name step. A dialog that reopened on a spent reveal would show a token the
//    user can no longer act on.
await page.click('[data-testid="open-create-token"]')
await page.waitForSelector('[data-testid="token-dialog"]')
assert(
  (await page.locator('[data-testid="new-token-value"]').count()) === 0,
  'reopening returns to the name step, with no stale token on screen',
)
assert((await page.inputValue('[data-testid="new-token-label"]')) === '', 'reopening clears the previous name')
await page.click('[data-testid="cancel-create-token"]')
const closedOnCancel = await page
  .waitForSelector('[data-testid="token-dialog"]', { state: 'detached', timeout: 5000 })
  .then(() => true)
  .catch(() => false)
assert(closedOnCancel, 'Cancel closes the name step')
const rowsAfterCancel = await page.locator('[data-testid="api-token-row"]').count()
assert(rowsAfterCancel === rows.length, `Cancel created no token (${rowsAfterCancel} rows, expected ${rows.length})`)

// 9. The required name is enforced on the SERVER too, not only by the disabled
//    button. A rule that lives only in the dialog is one a direct POST ignores,
//    and `(unlabeled)` rows would come straight back.
for (const [body, what] of [
  [{}, 'a missing label'],
  [{ label: '' }, 'an empty label'],
  [{ label: '   ' }, 'a whitespace-only label'],
]) {
  const res = await ctx.request.post(`${BASE}/app-tokens`, { data: body })
  assert(res.status() === 400, `POST /app-tokens rejects ${what} (${res.status()})`)
}
// A body is whatever the caller sent. A literal `null` used to reach
// `body.label` and throw, so a malformed request came back 500 rather than the
// 400 it earns. Sent as a raw string, because a JSON `null` is not an object
// Playwright can serialize from `data`.
for (const [raw, what] of [
  ['null', 'a null body'],
  ['"just-a-string"', 'a non-object body'],
  ['[]', 'an array body'],
]) {
  const res = await ctx.request.post(`${BASE}/app-tokens`, {
    headers: { 'Content-Type': 'application/json' },
    data: raw,
  })
  assert(res.status() === 400, `POST /app-tokens rejects ${what} with 400, not 500 (${res.status()})`)
}

// 10. CANCEL-THEN-RETRY on a slow create. The defect a review found in the
//     first version of the staleness guard: it asked "is the dialog closed",
//     which stops being true the moment the user reopens it, so the abandoned
//     request revealed its token into the NEW dialog under the OLD name and
//     wiped what the user was typing. The reopened dialog was also stuck on a
//     disabled "Creating…" button.
//
//     Depends on `serviceWorkers: 'block'` on the context — see the note there.
let releaseSlowCreate = () => {}
const slowCreate = new Promise((resolve) => {
  releaseSlowCreate = resolve
})
let interceptedCreate = false
await page.route('**/app-tokens', async (route) => {
  if (route.request().method() !== 'POST') return route.continue()
  interceptedCreate = true
  await slowCreate
  await route.continue()
})

await page.click('[data-testid="open-create-token"]')
await page.waitForSelector('[data-testid="token-dialog"]')
await page.fill('[data-testid="new-token-label"]', `Abandoned ${stamp}`)
await page.click('[data-testid="create-token"]')
// Prove the hold actually took. Without this the whole leg silently degrades
// into "create quickly, then cancel", which asserts nothing about staleness —
// exactly what happened when the service worker swallowed the interception.
await sleep(500)
assert(interceptedCreate, 'the slow-create interception is in effect')
assert(
  (await page.locator('[data-testid="new-token-value"]').count()) === 0,
  'the create is genuinely still in flight (no token revealed yet)',
)
// Cancel while it hangs, then immediately retry — the natural response to a
// create that appears stuck.
await page.click('[data-testid="cancel-create-token"]')
await page.waitForSelector('[data-testid="token-dialog"]', { state: 'detached', timeout: 5000 }).catch(() => {})
await page.click('[data-testid="open-create-token"]')
await page.waitForSelector('[data-testid="token-dialog"]')

// The retry dialog must be USABLE: a button still reading "Creating…" is
// disabled, so the second attempt cannot be submitted at all.
const RETRY_LABEL = `Retried ${stamp}`
await page.fill('[data-testid="new-token-label"]', RETRY_LABEL)
assert(
  await page.isEnabled('[data-testid="create-token"]'),
  'the retry dialog is submittable, not stuck on the first attempt',
)

releaseSlowCreate()
// Give the abandoned request time to land. If the guard is wrong, THIS is when
// it hijacks the dialog.
await sleep(1500)
assert(
  (await page.locator('[data-testid="new-token-value"]').count()) === 0,
  'an abandoned create does not reveal its token into the reopened dialog',
)
assert(
  (await page.inputValue('[data-testid="new-token-label"]')) === RETRY_LABEL,
  'an abandoned create does not wipe the name being typed in the reopened dialog',
)
await page.click('[data-testid="cancel-create-token"]')
await page.waitForSelector('[data-testid="token-dialog"]', { state: 'detached', timeout: 5000 }).catch(() => {})

// 11. CANCEL AND WALK AWAY — the same guard, without a reopen. Distinct from
//     leg 10 on purpose: there, EITHER generation bump (on close or on open)
//     is enough to mark the response stale, so mutating away one of them still
//     passed. Only this sequence isolates the bump on CLOSE. Without it a
//     resolved create calls setTokenStep('reveal') on a dialog the user shut,
//     which re-opens it on a secret they abandoned.
let releaseSecondCreate = () => {}
const secondSlowCreate = new Promise((resolve) => {
  releaseSecondCreate = resolve
})
let interceptedSecond = false
await page.unroute('**/app-tokens')
await page.route('**/app-tokens', async (route) => {
  if (route.request().method() !== 'POST') return route.continue()
  interceptedSecond = true
  await secondSlowCreate
  await route.continue()
})

await page.click('[data-testid="open-create-token"]')
await page.waitForSelector('[data-testid="token-dialog"]')
await page.fill('[data-testid="new-token-label"]', `Walked away ${stamp}`)
await page.click('[data-testid="create-token"]')
await sleep(500)
// Same guard as leg 10. Without it, a route that fails to engage lets the
// create finish, the reveal step appears, and the cancel click below throws
// after 30s — a crash with no FAIL line, which is the mode this gate's own
// preamble warns about.
assert(interceptedSecond, 'the walk-away interception is in effect')
await page.click('[data-testid="cancel-create-token"]')
await page.waitForSelector('[data-testid="token-dialog"]', { state: 'detached', timeout: 5000 }).catch(() => {})
releaseSecondCreate()
await sleep(1500)
assert(
  (await page.locator('[data-testid="token-dialog"]').count()) === 0,
  'a create resolving after the dialog was closed does not reopen it',
)
await page.unroute('**/app-tokens')

// 12. TWO CREATES IN FLIGHT. The abandoned one must not re-enable the button
//     that belongs to the retry. A review reproduced the duplicate this
//     otherwise produces: stale A resolves, the button flips back to "Create
//     token" while B is still running, a second click mints a SECOND token
//     named B, and both reveal into the same dialog so the secret on screen is
//     silently swapped after the user may already have copied it.
let releaseA = () => {}
let releaseB = () => {}
const holdA = new Promise((r) => {
  releaseA = r
})
const holdB = new Promise((r) => {
  releaseB = r
})
let postCount = 0
await page.route('**/app-tokens', async (route) => {
  if (route.request().method() !== 'POST') return route.continue()
  postCount += 1
  await (postCount === 1 ? holdA : holdB)
  await route.continue()
})

const DUP_LABEL = `Dup ${stamp}`
await page.click('[data-testid="open-create-token"]')
await page.waitForSelector('[data-testid="token-dialog"]')
await page.fill('[data-testid="new-token-label"]', DUP_LABEL)
await page.click('[data-testid="create-token"]')
await sleep(400)
assert(postCount === 1, `the first create is held (${postCount} POSTs seen)`)
await page.click('[data-testid="cancel-create-token"]')
await page.waitForSelector('[data-testid="token-dialog"]', { state: 'detached', timeout: 5000 }).catch(() => {})

// The retry, which is the create that now owns the button.
await page.click('[data-testid="open-create-token"]')
await page.waitForSelector('[data-testid="token-dialog"]')
await page.fill('[data-testid="new-token-label"]', DUP_LABEL)
await page.click('[data-testid="create-token"]')
await sleep(400)
assert(postCount === 2, `the retry create is held too (${postCount} POSTs seen)`)

// Release ONLY the abandoned one.
releaseA()
await sleep(1200)
assert(
  await page.isDisabled('[data-testid="create-token"]'),
  'an abandoned create does not re-enable the button while the retry is in flight',
)

releaseB()
await page.waitForSelector('[data-testid="new-token-value"]', { timeout: 10000 }).catch(() => {})
await sleep(800)
assert(postCount === 2, `no extra create was issued (${postCount} POSTs total)`)
await page.unroute('**/app-tokens')

// 13. The stale refresh must not reach beyond the token list. It runs at an
//     arbitrary moment after the user has moved on, and `loadSettings` also
//     rewrites the capture-template editor from the server — which silently
//     destroyed unsaved edits one section down.
// Copy before Done: leg 12 leaves the retry's token revealed and UNCOPIED, and
// the uncopied guard turns the first Done into a warning rather than a close.
// Clicking Done once and assuming it closed left the modal overlay up, and
// every later click hit the overlay instead of the button it named.
await page.click('[data-testid="copy-new-token"]').catch(() => {})
await page.click('[data-testid="done-new-token"]').catch(() => {})
await page.waitForSelector('[data-testid="token-dialog"]', { state: 'detached', timeout: 5000 }).catch(() => {})

let releaseLate = () => {}
const holdLate = new Promise((r) => {
  releaseLate = r
})
let interceptedLate = false
await page.route('**/app-tokens', async (route) => {
  if (route.request().method() !== 'POST') return route.continue()
  interceptedLate = true
  await holdLate
  await route.continue()
})
await page.click('[data-testid="open-create-token"]')
await page.waitForSelector('[data-testid="token-dialog"]')
await page.fill('[data-testid="new-token-label"]', `Template guard ${stamp}`)
await page.click('[data-testid="create-token"]')
await sleep(400)
assert(interceptedLate, 'the template-guard interception is in effect')
await page.click('[data-testid="cancel-create-token"]')
await page.waitForSelector('[data-testid="token-dialog"]', { state: 'detached', timeout: 5000 }).catch(() => {})

const UNSAVED = `unsaved-edit-${stamp}`
const templateBox = page.locator('[data-testid="settings-panel"] textarea').first()
const hasTemplateBox = (await templateBox.count()) > 0
assert(hasTemplateBox, 'the capture-template editor is on the settings panel')
if (hasTemplateBox) {
  await templateBox.fill(UNSAVED)
  releaseLate()
  await sleep(1800)
  assert(
    (await templateBox.inputValue()) === UNSAVED,
    'a late stale create does not overwrite unsaved capture-template edits',
  )
}
await page.unroute('**/app-tokens')

// 14. THE ESCAPE HATCH ACTUALLY OPENS. AC 7's second sentence — "a second
//     attempt closes" — was claimed as gate-verified and was verified by
//     nothing: every other leg either copies before leaving or ends with the
//     dialog still up. A review proved the gap by deleting `&& !tokenCloseArmed`
//     from the close guard, turning the reveal step into a dialog that can
//     NEVER be left uncopied, and watching the whole gate stay green.
//
//     The spec's Constraints section forbids exactly that: losing a token you
//     can reissue is a smaller harm than a dialog you cannot escape.
await page.click('[data-testid="open-create-token"]')
await page.waitForSelector('[data-testid="token-dialog"]')
await page.fill('[data-testid="new-token-label"]', `Escape hatch ${stamp}`)
await page.click('[data-testid="create-token"]')
await page.waitForSelector('[data-testid="new-token-value"]', { timeout: 10000 })

await page.keyboard.press('Escape')
await page.waitForSelector('[data-testid="token-close-warning"]', { timeout: 5000 }).catch(() => {})
assert(await page.isVisible('[data-testid="token-close-warning"]'), 'the first escape from an uncopied reveal warns')
assert(
  (await page.textContent('[data-testid="done-new-token"]'))?.includes('Close anyway'),
  'the button offers the way out in words, not only by repeating the gesture',
)
await page.keyboard.press('Escape')
const escapedUncopied = await page
  .waitForSelector('[data-testid="token-dialog"]', { state: 'detached', timeout: 5000 })
  .then(() => true)
  .catch(() => false)
assert(escapedUncopied, 'a SECOND escape closes the reveal step without copying, so it is never a hard trap')

// 15. REVOKE must not reach beyond the token list either. Same failure class as
//     leg 13, one handler away: a review reproduced it by typing in the
//     template editor and clicking Revoke on a token in the section above.
const revokeTargets = page.locator('[data-testid="revoke-token"]')
const hasRevokeTarget = (await revokeTargets.count()) > 0
assert(hasRevokeTarget, 'there is an active token to revoke')
if (hasRevokeTarget && hasTemplateBox) {
  const UNSAVED_REVOKE = `unsaved-before-revoke-${stamp}`
  await templateBox.fill(UNSAVED_REVOKE)
  await revokeTargets.first().click()
  // Wait for the revoke to land, so the refresh it triggers has happened.
  await page.waitForSelector('[data-testid="token-revoked"]', { timeout: 10000 }).catch(() => {})
  await sleep(800)
  assert(
    (await templateBox.inputValue()) === UNSAVED_REVOKE,
    'revoking a token does not overwrite unsaved capture-template edits',
  )
}

// 16. A REVOKE THAT FAILS MUST SAY SO. The handler was a bare `await fetch`
//     whose result was never read, so a refused PATCH and a successful one were
//     the same silence on screen — the worst available failure mode for a
//     credential, because the user walks away believing a token is dead while
//     it still authenticates.
//
//     Placed AFTER leg 15 on purpose. Leg 15 performs a REAL revoke and this
//     leg forces every PATCH on /api/api-tokens/:id to fail; running first, its
//     interception (or a missed `unroute`) would turn leg 15's real revoke into
//     a failure too and break an unrelated, currently-passing assertion.
//     Ordering it last makes that leak structurally impossible rather than
//     merely unlikely.
const revokeFailTargets = page.locator('[data-testid="api-token-row"]:has([data-testid="revoke-token"])')
const revokeFailCount = await revokeFailTargets.count()
assert(revokeFailCount > 0, 'there is still an active token to fail a revoke on')
if (revokeFailCount > 0) {
  const targetRow = revokeFailTargets.first()
  const targetId = await targetRow.getAttribute('data-token-id')
  const rowsBefore = await page.locator('[data-testid="api-token-row"]').count()
  const targetSel = `[data-testid="api-token-row"][data-token-id="${targetId}"]`

  let interceptedRevoke = false
  await page.route('**/api/api-tokens/**', async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue()
    interceptedRevoke = true
    // A 500 with a JSON body, which is what a refused write actually looks
    // like here. Aborting instead would only exercise the thrown-fetch branch.
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ errors: [{ message: 'forced by gate-token-ux leg 16' }] }),
    })
  })

  await page.locator(`${targetSel} [data-testid="revoke-token"]`).click()
  const errorShown = await page
    .waitForSelector('[data-testid="token-error"]', { timeout: 5000 })
    .then(() => true)
    .catch(() => false)
  // Guard the interception itself, exactly as legs 10 to 13 do: a route that
  // never engages would let the revoke SUCCEED, and every assertion below would
  // then be measuring the happy path while reading as a pass.
  assert(interceptedRevoke, 'the failing-revoke interception is in effect')
  assert(errorShown, 'a failed revoke reports the failure on screen instead of failing silently')
  const errText = errorShown ? ((await page.textContent('[data-testid="token-error"]')) ?? '').trim() : ''
  assert(
    errText === 'Could not revoke that token. Try again.',
    `the failure message is the one REVOKE_TOKEN_ERROR defines (got "${errText}")`,
  )
  assert(!errText.includes('—'), 'the failure message contains no em-dash (repo copy rule)')

  // The refresh the handler fires on every outcome has landed by now, so what
  // is on screen is the SERVER's state, not an optimistic paint.
  await sleep(800)
  const rowsAfter = await page.locator('[data-testid="api-token-row"]').count()
  assert(rowsAfter === rowsBefore, `no token row vanishes when the revoke fails (${rowsAfter}, expected ${rowsBefore})`)
  assert((await page.locator(targetSel).count()) === 1, 'the token whose revoke failed is still listed')
  assert(
    (await page.locator(`${targetSel} [data-testid="token-revoked"]`).count()) === 0,
    'the token whose revoke failed is NOT shown as revoked',
  )
  assert(
    (await page.locator(`${targetSel} [data-testid="revoke-token"]`).count()) === 1,
    'the token whose revoke failed is still revocable, so the user can retry',
  )

  // And the other half of the point: success and failure must LOOK different.
  // Same row, same click, interception lifted.
  await page.unroute('**/api/api-tokens/**')
  await page.locator(`${targetSel} [data-testid="revoke-token"]`).click()
  const nowRevoked = await page
    .waitForSelector(`${targetSel} [data-testid="token-revoked"]`, { timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  assert(nowRevoked, 'the same revoke, unblocked, marks the token revoked')
  assert(
    (await page.locator('[data-testid="token-error"]').count()) === 0,
    'a revoke that succeeds clears the previous failure message',
  )
}

await browser.close()
await cleanupRun()
if (failures > 0) {
  console.error(`gate-token-ux: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-token-ux: all assertions passed')
