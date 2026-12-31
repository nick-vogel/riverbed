// The setup that gates share: the checks, the API call, and the ways to sign in (riverbed#48).
//
// It reads no lane value. `requireLane` in `lane.mjs` is the only place for those, so a gate
// calls that first and hands the two addresses over:
//
//     const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
//     const { api, signInToReader } = gateSetup({ base: BASE, mailpit: MAILPIT })
//
// ⚠ THE NAME `signInToReader` IS HOW THE READER SUITE FINDS A GATE THAT SIGNS IN HERE. The rule
// is `readerReasons` in `gate-suites.mjs`. Rename the two together.

/** How often, and how long apart, a sign-in looks for its code: ten seconds in all. */
const MAIL_TRIES = 25
const MAIL_WAIT_MS = 400

/**
 * How many checks have failed. One gate is one process, so one count is enough.
 *
 * An importer reads the current value. It cannot write it: `failures += 1` in a gate throws,
 * and `countFailure()` is what it wants.
 */
export let failures = 0

/** Count a failure that the gate prints for itself. It sets the exit code too, so a gate with no summary still fails. */
export const countFailure = () => {
  failures += 1
  process.exitCode = 1
}

export const assert = (cond, m, detail = '') => {
  const line = `${m}${detail ? ` (${detail})` : ''}`
  if (cond) return console.log(`ok: ${line}`)
  countFailure()
  console.error(`FAIL: ${line}`)
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Empty the two sign-in limiters, which earlier gates on this machine have used up. */
export const clearLoginLimits = async (mongoUrl) => {
  const { MongoClient } = await import('mongodb')
  const client = new MongoClient(mongoUrl)
  await client.connect()
  await client.db().collection('rateLimit').deleteMany({})
  await client.db().collection('authOtpCounters').deleteMany({})
  await client.close()
}

/** The calls that need an address. `mailpit` is only for the two sign-ins that read a code. */
export const gateSetup = ({ base, mailpit }) => {
  const post = (path, body) =>
    fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

  /** One Payload REST call. `json` is null when the answer is not JSON. */
  const api = async (method, path, { token, body } = {}) => {
    const res = await fetch(`${base}/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
    return { status: res.status, json: await res.json().catch(() => null) }
  }

  /** The token of a password sign-in, or null when it is refused. */
  const adminLogin = async (creds) => (await api('POST', '/users/login', { body: creds })).json?.token ?? null

  /** The code in the sign-in mail to `email`. Throws when none arrives. */
  const mailedCode = async (email) => {
    for (let i = 0; i < MAIL_TRIES; i++) {
      const search = `${mailpit}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`
      const { messages } = await fetch(search).then((r) => r.json())
      const code = (messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
      if (code) return code
      await sleep(MAIL_WAIT_MS)
    }
    throw new Error(`no sign-in code for ${email} reached ${mailpit} within ${(MAIL_TRIES * MAIL_WAIT_MS) / 1000}s`)
  }

  /** Sign in with a mailed code and no browser. Returns the answer, with the session cookie as the server set it. */
  const mailSignIn = async (email) => {
    await post('/auth/email-otp/send-verification-otp', { email, type: 'sign-in' })
    return post('/auth/sign-in/email-otp', { email, otp: await mailedCode(email) })
  }

  /** The same sign-in, as a `Cookie` header. */
  const cookieLogin = async (email) =>
    (await mailSignIn(email)).headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')

  /** Sign in with a mailed code on a Playwright `page`, and wait for `/reader`. */
  const signInToReader = async (page, email) => {
    await page.goto(`${base}/login`, { waitUntil: 'networkidle' })
    await page.fill('input[type="email"]', email)
    await page.click('button:text-is("Email me a code")')
    await page.waitForSelector('input[inputmode="numeric"]')
    await page.fill('input[inputmode="numeric"]', await mailedCode(email))
    await page.click('button:text-is("Sign in")')
    await page.waitForURL(`${base}/reader`, { timeout: 20_000 })
  }

  return { api, adminLogin, cookieLogin, mailSignIn, signInToReader }
}
