// Phase 2 step 9 gate (AC 15): scripts/migrate-capture-templates.mjs moves
// untouched rows onto the new default, flags customized content-less ones
// instead of rewriting them, leaves customized rows that already have
// {{content}} entirely alone, and is IDEMPOTENT — including not re-raising a
// nudge the user has already dismissed.
//
// The UI half is what makes this AC 15 rather than a logging script: a
// migration that only printed a list would satisfy every database assertion
// here while the user was never told anything.
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { MongoClient, ObjectId } from 'mongodb'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { runFromRepoRoot } from './lib/repo-root.mjs'

// Run in THIS checkout, whatever directory the caller is standing in. Must come
// before any relative path or spawned child. See lib/repo-root.mjs.
runFromRepoRoot()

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

const defaultsSrc = readFileSync('src/lib/captureDefaults.ts', 'utf8')
const grab = (name) => new RegExp(`export const ${name} = \`([\\s\\S]*?)\``).exec(defaultsSrc)[1]
const DEFAULT_BODY = grab('DEFAULT_BODY_TEMPLATE')
const LEGACY_BODY = grab('LEGACY_DEFAULT_BODY_TEMPLATE')

const CUSTOM_NO_CONTENT = '{{title}}\nmy own notes format\nwhy: {{why}}\n'
const CUSTOM_WITH_CONTENT = '{{title}}\n{{content}}\nwhy: {{why}}\n'

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()
await db.collection('rateLimit').deleteMany({})
await db.collection('authOtpCounters').deleteMany({})

const stamp = Date.now()
const tpls = db.collection('capture-templates')

// Four users, one row each — `user` is unique on capture-templates, so the
// four cases cannot share an owner.
const mkUser = async (tag) => {
  const res = await db.collection('users').insertOne({
    email: `gate-mig-${tag}-${stamp}@riverbed.test`,
    role: 'reader',
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  return res.insertedId
}

const rowIds = {}
const stage = async (tag, body, extra = {}) => {
  const user = await mkUser(tag)
  const res = await tpls.insertOne({
    user,
    body,
    filenamePattern: 'YYYY-MM-DD-capture.md',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...extra,
  })
  rowIds[tag] = res.insertedId
  return res.insertedId
}

await stage('untouched', LEGACY_BODY)
await stage('customized', CUSTOM_NO_CONTENT)
await stage('hasContent', CUSTOM_WITH_CONTENT)
await stage('dismissed', CUSTOM_NO_CONTENT, { contentTokenNudge: false })

assert(Object.keys(rowIds).length === 4, 'four fixture rows staged')

const row = async (tag) => tpls.findOne({ _id: rowIds[tag] })

// Sanity: the fixtures are genuinely distinct before anything runs, or the
// assertions below could pass without the migration doing anything.
assert((await row('untouched')).body === LEGACY_BODY, 'fixture 1 starts on the legacy default')
assert((await row('untouched')).body !== DEFAULT_BODY, 'fixture 1 does NOT start on the new default')
assert((await row('dismissed')).contentTokenNudge === false, 'fixture 4 starts with the nudge dismissed')

const runMigration = (label) => {
  const out = execSync('node scripts/migrate-capture-templates.mjs', { cwd: process.cwd(), env: process.env }).toString()
  console.log(`\n--- migration run ${label} ---\n${out.trim()}\n`)
  return out
}

// ---------------------------------------------------------------- run one ---
runMigration(1)

assert((await row('untouched')).body === DEFAULT_BODY, 'row 1 (untouched) rewritten to the new default')
assert((await row('untouched')).contentTokenNudge === undefined, 'row 1 was not also nudged (it did not need to be)')

assert((await row('customized')).body === CUSTOM_NO_CONTENT, 'row 2 (customized) NOT rewritten — the user’s work is left alone')
assert((await row('customized')).contentTokenNudge === true, 'row 2 flagged for the nudge')

assert((await row('hasContent')).body === CUSTOM_WITH_CONTENT, 'row 3 (already has {{content}}) not rewritten')
assert((await row('hasContent')).contentTokenNudge === undefined, 'row 3 not flagged')

assert((await row('dismissed')).contentTokenNudge === false, 'row 4 still dismissed after the first run')

// ---------------------------------------------------------------- run two ---
// The assertion that catches a non-idempotent migration. Phase 3 runs this
// against production and a partial failure means someone re-runs it.
runMigration(2)

assert((await row('untouched')).body === DEFAULT_BODY, 'row 1 unchanged by the second run')
assert((await row('customized')).body === CUSTOM_NO_CONTENT, 'row 2 still not rewritten by the second run')
assert((await row('customized')).contentTokenNudge === true, 'row 2 nudge unchanged by the second run')
assert((await row('hasContent')).contentTokenNudge === undefined, 'row 3 still not flagged after the second run')
assert(
  (await row('dismissed')).contentTokenNudge === false,
  'row 4 STILL dismissed after the second run (a dismissed nudge is never re-raised)',
)

// ------------------------------------------------------------- the UI half ---
// A real user, a real row, the real Settings screen.
const browser = await chromium.launch({ headless: true })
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

const openSettings = async (page) => {
  await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await page.click('[data-testid="nav-settings"]')
  await page.waitForSelector('[data-testid="template-body"]', { timeout: 8000 })
  await sleep(400)
}

// A user whose row is the FLAGGED case.
const uiEmail = `gate-mig-ui-${stamp}@riverbed.test`
const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const pageA = await ctxA.newPage()
await otpLogin(pageA, uiEmail)
const uiUser = await db.collection('users').findOne({ email: uiEmail })
const uiRow = await tpls.insertOne({
  user: uiUser._id,
  body: CUSTOM_NO_CONTENT,
  filenamePattern: 'YYYY-MM-DD-capture.md',
  createdAt: new Date(),
  updatedAt: new Date(),
})
runMigration('ui')
assert((await tpls.findOne({ _id: uiRow.insertedId })).contentTokenNudge === true, 'the UI fixture row was flagged')

await openSettings(pageA)
assert((await pageA.locator('[data-testid="content-token-nudge"]').count()) === 1, 'Settings RENDERS the nudge for a flagged row')

// ...and not for a row that was rewritten (row-1 case) or already has the token.
const cleanEmail = `gate-mig-clean-${stamp}@riverbed.test`
const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const pageB = await ctxB.newPage()
await otpLogin(pageB, cleanEmail)
const cleanUser = await db.collection('users').findOne({ email: cleanEmail })
await tpls.insertOne({
  user: cleanUser._id,
  body: LEGACY_BODY,
  filenamePattern: 'YYYY-MM-DD-capture.md',
  createdAt: new Date(),
  updatedAt: new Date(),
})
runMigration('clean')
await openSettings(pageB)
assert(
  (await pageB.locator('[data-testid="content-token-nudge"]').count()) === 0,
  'Settings does NOT render the nudge for a row the migration rewrote',
)

// Dismissal clears the flag, so it is not permanent furniture.
await pageA.locator('[data-testid="nudge-dismiss"]').click()
await sleep(800)
assert((await pageA.locator('[data-testid="content-token-nudge"]').count()) === 0, 'dismissing hides the nudge')
assert(
  (await tpls.findOne({ _id: uiRow.insertedId })).contentTokenNudge === false,
  'dismissing PERSISTS: the flag is cleared server-side',
)

await openSettings(pageA)
assert((await pageA.locator('[data-testid="content-token-nudge"]').count()) === 0, 'the nudge stays gone after a reload')

// And a re-run of the migration does not bring it back — the whole point of
// the three-state flag.
runMigration(3)
await openSettings(pageA)
assert(
  (await tpls.findOne({ _id: uiRow.insertedId })).contentTokenNudge === false,
  'a migration re-run does NOT re-raise the dismissed nudge',
)
assert((await pageA.locator('[data-testid="content-token-nudge"]').count()) === 0, 'and Settings still does not show it')

await browser.close()
await mongo.close()

if (failures > 0) {
  console.error(`gate-capture-migration: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-capture-migration: all assertions passed')
