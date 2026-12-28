// Phase 2 Step 3 gate (c): rate limits trip and SURVIVE a server restart.
// Modes: `trip` (default) exhausts both limits, and `pnpm gate:request` runs it.
// `verify-persist` re-checks the same identities after a restart, and nothing runs
// it: restart the dev server by hand, then `pnpm gate gate-c-limits verify-persist`.
const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MODE = process.argv[2] || 'trip'

const deliveredCount = async (email) => {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=50`)
  const json = await res.json()
  return (json?.messages ?? []).length
}
// Stable identities across both modes (state file keeps them aligned).
import { readFileSync, writeFileSync } from 'node:fs'
import { mongoUrl, requireLane } from './lib/lane.mjs'
const STATE = '/tmp/riverbed-gate-c.json'

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

const sendOtp = async (email) =>
  fetch(`${BASE}/auth/email-otp/send-verification-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, type: 'sign-in' }),
  })

const sendLink = async (email) =>
  fetch(`${BASE}/auth/sign-in/magic-link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, callbackURL: '/' }),
  })

if (MODE === 'trip') {
  // Local runs accumulate window state from earlier scripts; start clean so
  // the assertions are deterministic (restart-persistence is tested BETWEEN
  // trip and verify-persist, not against pre-test history).
  const { MongoClient } = await import('mongodb')
  const mc = new MongoClient(mongoUrl())
  await mc.connect()
  await mc.db().collection('rateLimit').deleteMany({})
  await mc.db().collection('authOtpCounters').deleteMany({})
  await mc.close()

  const otpEmail = `gate-c-otp-${Date.now()}@riverbed.test`
  writeFileSync(STATE, JSON.stringify({ otpEmail }))

  // Per-ACCOUNT OTP limit: 5/15min. The send endpoint answers 200 regardless
  // (anti-enumeration; the throw is swallowed server-side), so the assertion
  // is on DELIVERED mail: 6 requests must yield exactly 5 emails.
  for (let i = 1; i <= 6; i++) await sendOtp(otpEmail)
  await new Promise((r) => setTimeout(r, 800))
  const delivered = await deliveredCount(otpEmail)
  assert(delivered === 5, `6 OTP requests deliver exactly 5 emails (got ${delivered})`)

  // Per-IP magic-link limit: 5/hour across DIFFERENT emails.
  const linkStatuses = []
  for (let i = 1; i <= 7; i++) {
    const res = await sendLink(`gate-c-link-${Date.now()}-${i}@riverbed.test`)
    linkStatuses.push(res.status)
  }
  assert(
    linkStatuses.slice(0, 5).every((s) => s !== 429) && linkStatuses[5] === 429,
    `magic-link sends hit the IP limit on the 6th attempt and not before (${linkStatuses})`,
  )

  if (failures === 0) console.log('gate-c trip: limits engaged')
} else {
  const { otpEmail } = JSON.parse(readFileSync(STATE, 'utf8'))
  const before = await deliveredCount(otpEmail)
  assert(before === 5, `the tripped account still holds the 5 emails from the trip run (${before})`)
  await sendOtp(otpEmail)
  await new Promise((r) => setTimeout(r, 800))
  const after = await deliveredCount(otpEmail)
  assert(after === before, `after restart: tripped account gets NO new mail (${before} -> ${after})`)
  const linkAgain = await sendLink(`gate-c-persist-${Date.now()}@riverbed.test`)
  assert(linkAgain.status === 429, `after restart: IP magic-link limit still engaged (${linkAgain.status})`)
  if (failures === 0) console.log('gate-c verify-persist: counters survived the restart')
}

if (failures > 0) {
  console.error(`gate-c(${MODE}): ${failures} failure(s)`)
  process.exit(1)
}
