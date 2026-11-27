// Phase 2 Step 1 probe gate: passwordless registration through Better Auth
// must create Payload users docs via the hook-firing path (first = admin,
// second = reader) and the Better Auth session must resolve req.user.role
// through Payload's REST surface. Run against a FRESH database.
import { requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

const otpFor = async (email) => {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`)
  const json = await res.json()
  const msg = (json?.messages ?? []).find((m) => /sign-in code/i.test(m.Subject))
  return msg?.Subject?.match(/code: (\d+)/)?.[1]
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const passwordlessLogin = async (email) => {
  const send = await fetch(`${BASE}/auth/email-otp/send-verification-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, type: 'sign-in' }),
  })
  assert(send.ok, `${email}: OTP send accepted (${send.status})`)
  await sleep(500)
  const otp = await otpFor(email)
  assert(Boolean(otp), `${email}: OTP captured`)
  const signIn = await fetch(`${BASE}/auth/sign-in/email-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, otp }),
  })
  assert(signIn.ok, `${email}: OTP sign-in succeeded (${signIn.status})`)
  const cookie = signIn.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  assert(cookie.length > 0, `${email}: session cookie set`)
  return cookie
}

const meRole = async (cookie) => {
  const res = await fetch(`${BASE}/api/users/me`, { headers: { Cookie: cookie } })
  const json = await res.json()
  return json?.user?.role ?? null
}

const c1 = await passwordlessLogin(`probe-first-${Date.now()}@riverbed.test`)
const role1 = await meRole(c1)
assert(role1 === 'admin', `first passwordless user resolves req.user.role=admin via Payload REST (got ${role1})`)

const c2 = await passwordlessLogin(`probe-second-${Date.now()}@riverbed.test`)
const role2 = await meRole(c2)
assert(role2 === 'reader', `second passwordless user resolves role=reader (got ${role2})`)

if (failures > 0) {
  console.error(`probe-auth: ${failures} failure(s)`)
  process.exit(1)
}
console.log('probe-auth: all assertions passed')
