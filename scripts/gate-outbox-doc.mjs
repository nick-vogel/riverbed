// Phase 5 Step 5 gate: docs/outbox-api.md's curl walkthrough, run VERBATIM
// (extracted straight from the doc's own ```bash fence, TOKEN/BASE
// substituted) against a live server with a real token and a real pending
// entry — this is the actual AC 25 verify text ("run the walkthrough
// verbatim on a fresh token"), not a reimplementation that could drift from
// what the doc says.
import { chromium } from 'playwright'
import { MongoClient } from 'mongodb'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { runFromRepoRoot } from './lib/repo-root.mjs'
import { precondition } from './lib/precondition.mjs'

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

const api = async (method, path_, { token, body } = {}) => {
  const res = await fetch(`${BASE}/api${path_}`, {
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
  console.error('gate-outbox-doc: cannot bootstrap admin')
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

const feedRes = await api('POST', '/feeds', {
  token: adminToken,
  body: { canonicalUrl: `gate-outbox-doc-${stamp}.invalid/feed`, url: `https://gate-outbox-doc-${stamp}.invalid/feed`, title: 'Gate Outbox Doc Outlet' },
})
const feedId = feedRes.json?.doc?.id
const itemRes = await api('POST', '/items', {
  token: adminToken,
  body: {
    feed: feedId,
    guidHash: `gate-outbox-doc-${stamp}`,
    title: 'Gate Outbox Doc Article',
    url: 'https://gate-outbox-doc.invalid/article',
    summary: 'fixture',
    publishedAt: '2026-01-02T00:00:00.000Z',
  },
})
const itemId = itemRes.json?.doc?.id
precondition(Boolean(feedId) && Boolean(itemId), 'admin fixture feed + item created')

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
const ctx = await browser.newContext()
const page = await ctx.newPage()
await otpLogin(page, `gate-outbox-doc-${stamp}@riverbed.test`)
await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })
await ctx.request.post(`${BASE}/app-save`, { data: { itemId, why: 'gate-outbox-doc fixture why-line' } })

const tokenRes = await ctx.request.post(`${BASE}/app-tokens`, { data: { label: 'gate-outbox-doc' } })
const rawToken = (await tokenRes.json()).token
assert(typeof rawToken === 'string' && rawToken.length > 0, 'fresh token created for the walkthrough')
await browser.close()

// Extract the walkthrough VERBATIM from the doc's own ```bash fence.
const docPath = new URL('../docs/outbox-api.md', import.meta.url).pathname
const doc = readFileSync(docPath, 'utf8')
const fenceMatch = doc.match(/```bash\n([\s\S]*?)```/)
assert(Boolean(fenceMatch), 'docs/outbox-api.md has a ```bash walkthrough fence')

let script = fenceMatch[1]
script = script.replace('TOKEN="<paste your token here>"', `TOKEN="${rawToken}"`)
script = script.replace(
  'BASE="https://your-riverbed-instance.example"   # or http://localhost:3000 in dev',
  `BASE="${BASE}"`,
)
script = `set -e\n${script}`

const scriptPath = path.join(tmpdir(), `gate-outbox-doc-${stamp}.sh`)
writeFileSync(scriptPath, script, { mode: 0o700 })

let output = ''
try {
  output = execFileSync('bash', [scriptPath], { encoding: 'utf8' })
  console.log(output)
} catch (err) {
  failures += 1
  console.error(`FAIL: walkthrough script exited non-zero: ${err.message}`)
  console.error(err.stdout || '')
}
unlinkSync(scriptPath)

// Phase 2 step 10: the token-scope paragraph.
//
// Read-time rendering made the old wording FALSE — it promised a token "cannot
// read or write any other collection (feeds, subscriptions, capture templates,
// etc.)", while an outbox request now performs server-side reads of items,
// feeds and capture-templates on the user's behalf. Mechanized rather than
// re-read, because human judgment is precisely what let that sentence survive
// a full v1 review unchallenged.
//
// Whitespace is NORMALIZED before matching. The phrase "capture templates" is
// unhyphenated and straddles a line wrap in the source, so a literal match
// against the raw file fails against correct text — the trap the plan called
// out by name.
{
  const docRaw = readFileSync('docs/outbox-api.md', 'utf8')
  const doc = docRaw.replace(/\s+/g, ' ')

  assert(
    !/cannot read or write any other collection/i.test(doc),
    'the token-scope paragraph no longer claims the token reads no other collection',
  )
  for (const collection of ['items', 'feeds', 'capture templates']) {
    assert(
      new RegExp(`server-side reads of[^.]*\\b${collection}\\b`, 'i').test(doc),
      `the doc names ${collection} among the reads an outbox request performs`,
    )
  }
  assert(/rendered WHEN YOU POLL|rendered at read time/i.test(doc), 'the doc states renderedMarkdown is rendered at poll time')
  assert(/at save time and never changes/i.test(doc), 'the doc states suggestedFilename is fixed at save time')
  // Read the limit out of the ROUTE rather than hardcoding it here: the
  // previous version asserted a literal "200", which silently went stale the
  // moment the route's own limit changed. Now the doc and the code have to
  // agree, which is the property actually worth gating.
  const routeSrc = readFileSync('src/app/app-outbox.ts', 'utf8')
  const pageLimit = /const PAGE_LIMIT = (\d+)/.exec(routeSrc)?.[1]
  assert(Boolean(pageLimit), 'PAGE_LIMIT is readable from src/app/app-outbox.ts')
  assert(
    new RegExp(`at most ${pageLimit}\\s*entries`, 'i').test(doc),
    `the doc documents the route's real page limit (${pageLimit})`,
  )
  // Every returned entry is rendered live, so the doc must not describe a tail
  // served from stored snapshots.
  assert(
    !/first \d+ entries|remaining entries serve|tail .*snapshot/i.test(doc),
    'the doc does not describe a partially-rendered page',
  )
  assert(/oldest first/i.test(doc), 'the doc documents drain order')
  assert(/falls back to the snapshot/i.test(doc), 'the doc documents the snapshot fallback')
  for (const state of ['ok', 'empty', 'failed', 'none']) {
    assert(new RegExp(`\`${state}\``).test(docRaw), `the doc documents the '${state}' extraction state`)
  }
  assert(/header block of plain `key: value` lines/i.test(docRaw), 'the doc describes the header block (and that it is not YAML)')

  // AC 19 — the doc used to promise "values are substituted verbatim" full stop,
  // which line-break collapsing makes false. Mechanized rather than left to human
  // re-reading: that is exactly what let the stale token-scope claim survive a
  // full v1 review. Whitespace-normalized first, because the doc hard-wraps and a
  // literal grep would fail across the line break.
  const flat = docRaw.replace(/\s+/g, ' ')
  assert(flat.includes('substituted verbatim'), 'the doc still describes verbatim substitution')
  {
    // Scoped to the ONE list item containing the claim. Split the raw doc on
    // real list items BEFORE flattening: a substring guess on the flattened
    // text is what the previous two attempts got wrong (a fixed 500-char
    // window, then ' - `', which misses this doc's bold-wrapped '- **`'
    // bullets entirely and lands on the bullet after next). The point of this
    // assertion is that the qualification sits in the SAME item as the claim,
    // so the boundary has to be exact or it asserts nothing.
    const bullet = docRaw
      .split(/^\s*- /m)
      .map((b) => b.replace(/\s+/g, ' '))
      .find((b) => b.includes('substituted verbatim'))
    const para = bullet ?? ''
    assert(/line break/i.test(para), 'the "substituted verbatim" claim is QUALIFIED for line breaks in the same passage')
    for (const token of ['title', 'source', 'url']) {
      assert(new RegExp(`\\b${token}\\b`).test(para), `the line-break qualification names ${token}`)
    }
  }
}

assert(output.includes('"ok": true') && output.includes('"items"'), 'step 1 (list) returned the documented shape')
assert(output.includes('Gate Outbox Doc Article') && output.includes('gate-outbox-doc fixture why-line'), 'step 2 (write to disk) captured the real renderedMarkdown')
assert(/\[\s*\]/.test(output), 'step 4 (list after ack) shows the entry gone, matching the doc\'s documented `[]`')
// Steps 3 and 5 both print `{ "ok": true }` / `200`; step 6 prints 401 or 403 last.
const trailingCodes = output.trim().split('\n').slice(-2)
assert(trailingCodes[0] === '200', `step 5 (re-ack) printed the documented 200 (got ${trailingCodes[0]})`)
assert(['401', '403'].includes(trailingCodes[1]), `step 6 (negative auth) printed 401/403 as documented (got ${trailingCodes[1]})`)

if (failures > 0) {
  console.error(`gate-outbox-doc: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-outbox-doc: all assertions passed')
