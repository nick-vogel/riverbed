// Phase 2 Step 3 gate (a): magic link AND OTP end-to-end in a real browser
// against Mailpit, plus replay safety (consumed link/OTP rejected).
import { MongoClient } from 'mongodb'
import { chromium } from 'playwright'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const latestMessage = async (email, subjectRe) => {
  for (let i = 0; i < 10; i++) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=10`)
    const json = await res.json()
    const msg = (json?.messages ?? []).find((m) => subjectRe.test(m.Subject))
    if (msg) {
      const detail = await fetch(`${MAILPIT}/api/v1/message/${msg.ID}`).then((r) => r.json())
      return { subject: msg.Subject, text: detail?.Text ?? '' }
    }
    await sleep(400)
  }
  return null
}

const meRole = async (context) => {
  const res = await context.request.get(`${BASE}/api/users/me`)
  const json = await res.json()
  return json?.user?.role ?? null
}

{
  const pre = new MongoClient(mongoUrl())
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
}

const browser = await chromium.launch({ headless: true })
const stamp = Date.now()

// --- OTP flow in the browser ---
const e1 = `gate-a-otp-${stamp}@riverbed.test`
const ctx1 = await browser.newContext()
const p1 = await ctx1.newPage()
await p1.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
await p1.fill('input[type="email"]', e1)
await p1.click('button:text-is("Email me a code")')
await p1.waitForSelector('input[inputmode="numeric"]', { timeout: 10000 })
const otpMail = await latestMessage(e1, /sign-in code/i)
const otp = otpMail?.subject.match(/code: (\d+)/)?.[1]
assert(Boolean(otp), 'OTP mail received via Mailpit')
await p1.fill('input[inputmode="numeric"]', otp)
await p1.click('button:text-is("Sign in")')
await p1.waitForURL(`${BASE}/reader`, { timeout: 10000 })
assert((await meRole(ctx1)) === 'reader', 'OTP browser flow: session live, role=reader')

// OTP replay: same code again in a fresh context
const ctxReplay = await browser.newContext()
const replayRes = await ctxReplay.request.post(`${BASE}/auth/sign-in/email-otp`, {
  data: { email: e1, otp },
})
assert(!replayRes.ok(), `consumed OTP rejected on second use (${replayRes.status()})`)

// --- magic link flow in the browser ---
const e2 = `gate-a-link-${stamp}@riverbed.test`
const ctx2 = await browser.newContext()
const p2 = await ctx2.newPage()
await p2.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
await p2.fill('input[type="email"]', e2)
await p2.click('button:text-is("Email me a sign-in link")')
await p2.waitForSelector('text=Check your email', { timeout: 10000 })
const linkMail = await latestMessage(e2, /sign-in link/i)
const url = linkMail?.text.match(/(http:\/\/[^\s]+)/)?.[1]
assert(Boolean(url), 'magic-link mail received with URL')
await p2.goto(url, { waitUntil: 'networkidle' })
assert((await meRole(ctx2)) === 'reader', 'magic-link browser flow: session live, role=reader')

// link replay in a fresh context
const ctx3 = await browser.newContext()
const p3 = await ctx3.newPage()
await p3.goto(url, { waitUntil: 'networkidle' })
assert((await meRole(ctx3)) === null, 'consumed magic link does NOT authenticate a second browser')

// no password field anywhere on the login surface
await p1.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
const pwFields = await p1.$$('input[type="password"]')
assert(pwFields.length === 0, 'no password field on the app login surface')

await browser.close()
if (failures > 0) {
  console.error(`gate-a: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-a: all assertions passed')
