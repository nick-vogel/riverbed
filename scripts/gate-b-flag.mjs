// Phase 2 Step 3 gate (b): REGISTRATION_OPEN posture. Run with the server
// booted in the mode named by argv[2] ('closed' | 'open'), and restart it by hand
// between modes (env is read at boot). Nothing runs these assertions.
import { MongoClient } from 'mongodb'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MODE = process.argv[2]

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const sendOtp = (email) =>
  fetch(`${BASE}/auth/email-otp/send-verification-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, type: 'sign-in' }),
  })

const otpFromMail = async (email) => {
  for (let i = 0; i < 8; i++) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`)
    const json = await res.json()
    const m = (json?.messages ?? []).find((x) => /sign-in code/i.test(x.Subject))
    if (m) return m.Subject.match(/code: (\d+)/)?.[1]
    await sleep(400)
  }
  return null
}

const signIn = async (email, otp) =>
  fetch(`${BASE}/auth/sign-in/email-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, otp }),
  })

const fullLogin = async (email) => {
  await sendOtp(email)
  const otp = await otpFromMail(email)
  if (!otp) return { delivered: false, loggedIn: false }
  const res = await signIn(email, otp)
  return { delivered: true, loggedIn: res.ok }
}

{
  const pre = new MongoClient(mongoUrl())
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
}

const meta = await fetch(`${BASE}/auth-meta`).then((r) => r.json())

if (MODE === 'closed') {
  assert(meta.registrationOpen === false, 'auth-meta reports registration closed (login page shows the banner)')
  const fresh = `gate-b-closed-${Date.now()}@riverbed.test`
  const newUser = await fullLogin(fresh)
  assert(!newUser.delivered && !newUser.loggedIn, 'closed: new address gets no mail and cannot sign in')
  // EXISTING account (created while open in an earlier gate) still logs in.
  const existing = process.env.EXISTING_EMAIL
  const back = await fullLogin(existing)
  assert(back.delivered && back.loggedIn, `closed: existing account (${existing}) still receives a code and signs in`)
  // Magic-link path must hold the same silent posture for unknown addresses.
  const mlFresh = `gate-b-ml-${Date.now()}@riverbed.test`
  const mlRes = await fetch(`${BASE}/auth/sign-in/magic-link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: mlFresh, callbackURL: '/' }),
  })
  await sleep(800)
  const mlCount = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(mlFresh)}&limit=5`).then((r) => r.json()).then((j) => (j.messages ?? []).length)
  assert(mlCount === 0, `closed: magic-link to unknown address delivers no mail (status ${mlRes.status}, indistinct from success is acceptable; distinct error is not a leak of existence when uniform)`)
} else if (MODE === 'open') {
  assert(meta.registrationOpen === true, 'auth-meta reports registration open')
  const fresh = `gate-b-open-${Date.now()}@riverbed.test`
  const newUser = await fullLogin(fresh)
  assert(newUser.delivered && newUser.loggedIn, 'open: a new address registers and signs in')
} else {
  console.error('usage: gate-b-flag.mjs closed|open')
  process.exit(1)
}

if (failures > 0) {
  console.error(`gate-b(${MODE}): ${failures} failure(s)`)
  process.exit(1)
}
console.log(`gate-b ${MODE}: assertions passed`)
