// v1.5 Phase 2 Step 2 gate: waitlist submit, normalization/dedupe (incl.
// under a genuine race, not just sequential), rate limit, direct-API
// bypass rejection, admin visibility (AC 6).
import { emptyCrossRunState } from './_fixture-cleanup.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const BASE = (await requireLane({ server: true })).base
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
  console.error('gate-waitlist: cannot bootstrap admin')
  process.exit(1)
}

// THE RATE-LIMIT ASSERTION BELOW NEEDS THE LIMITER AT ZERO. The sweep empties
// every collection that carries state from one run into the next, per the
// taxonomy's `crossRun` entries, which is where the collection and the size of
// the allowance are recorded. (riverbed#152.)
await emptyCrossRunState()

const submit = (email, headers = {}) =>
  fetch(`${BASE}/app-waitlist`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ email, sourcePage: '/' }),
  })

const stamp = Date.now()
const email = `Gate-Waitlist-${stamp}@Example.com`
const normalized = email.trim().toLowerCase()

// Valid submit stores a row.
const first = await submit(email)
const firstJson = await first.json()
assert(first.status === 200 && firstJson.ok, `valid submit succeeds (${first.status})`)
// The `already` flag must distinguish, so assert BOTH directions: a genuinely
// new signup has to come back without it, or a route that hardcoded
// `already: true` would still pass the resubmit assertion below.
assert(!firstJson.already, 'a genuinely new signup does NOT report `already`')
const rowsAfterFirst = await api('GET', `/waitlist?where[email][equals]=${normalized}&limit=10`, { token: adminToken })
assert(rowsAfterFirst.json?.docs?.length === 1, `exactly one row stored (${rowsAfterFirst.json?.docs?.length})`)
assert(rowsAfterFirst.json?.docs?.[0]?.sourcePage === '/', `sourcePage stored correctly (${rowsAfterFirst.json?.docs?.[0]?.sourcePage})`)
assert(Boolean(rowsAfterFirst.json?.docs?.[0]?.submittedAt), 'submittedAt stored')

// Invalid email rejected.
const invalid = await submit('not-an-email')
assert(invalid.status === 400, `invalid email rejected (${invalid.status})`)

// Case-variant resubmit reports success, no duplicate, and is DISTINGUISHABLE
// from a new signup. Without `already` the form replays the new-signup message
// and the confetti, which is what made a resubmit look like it had been
// accepted as new. Reuses the submits already counted above rather than adding
// requests, because the rate-limit assertion below depends on the exact count.
const caseVariant = await submit(email.toUpperCase())
const caseVariantJson = await caseVariant.json()
assert(caseVariantJson.ok, 'case-variant resubmit reports success')
assert(caseVariantJson.already === true, 'case-variant resubmit reports `already`, not a fresh success')
assert(caseVariant.status === 200, `resubmit stays a 200, not a 4xx (${caseVariant.status})`)
const rowsAfterCaseVariant = await api('GET', `/waitlist?where[email][equals]=${normalized}&limit=10`, { token: adminToken })
assert(rowsAfterCaseVariant.json?.docs?.length === 1, `count stays 1 after case-variant resubmit (${rowsAfterCaseVariant.json?.docs?.length})`)

// Genuine concurrent submits of the same normalized email — not sequential.
const raceEmail = `gate-waitlist-race-${stamp}@example.com`
const [raceA, raceB] = await Promise.all([submit(raceEmail), submit(raceEmail)])
const [raceAJson, raceBJson] = await Promise.all([raceA.json(), raceB.json()])
assert(raceAJson?.ok && raceBJson?.ok, 'both concurrent submits report success')
// Exactly one of the two creates the row; the other falls into the re-find
// path. So exactly one reports `already` — never both, never neither.
assert(
  [raceAJson, raceBJson].filter((j) => j?.already === true).length === 1,
  'exactly one of two concurrent submits reports `already`',
)
const rowsAfterRace = await api('GET', `/waitlist?where[email][equals]=${raceEmail}&limit=10`, { token: adminToken })
assert(rowsAfterRace.json?.docs?.length === 1, `concurrent submits of the same email produce exactly one row (${rowsAfterRace.json?.docs?.length})`)

// Rate limit: 5/hour/IP. Four submits above reached the limiter from this
// process's IP: the first, the case variant and the two concurrent ones. The
// invalid email is refused before it. So the next one is the 5th and still
// succeeds, and the one after is the 6th.
const rlEmail = (n) => `gate-waitlist-rl-${stamp}-${n}@example.com`
const fifth = await submit(rlEmail(1))
assert(fifth.status === 200, `5th submission within the hour from this IP still succeeds (${fifth.status})`)
const sixth = await submit(rlEmail(2))
assert(sixth.status === 429, `6th submission within the hour from this IP is refused (${sixth.status})`)

// Direct API bypass: collection's own create access is () => false.
const directCreate = await api('POST', '/waitlist', {
  token: adminToken,
  body: { email: 'bypass@example.com', submittedAt: new Date().toISOString() },
})
assert(directCreate.status === 403, `direct POST /api/waitlist is rejected even for an admin token (${directCreate.status})`)

// Admin can list entries.
const list = await api('GET', '/waitlist?limit=100', { token: adminToken })
assert(list.status === 200 && (list.json?.docs?.length ?? 0) >= 1, `admin can list waitlist entries (${list.json?.docs?.length})`)

if (failures > 0) {
  console.error(`gate-waitlist: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-waitlist: all assertions passed')
