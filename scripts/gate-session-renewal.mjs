// riverbed#139: a request that renews the session also sends the renewed cookie, so a
// reader who comes back at least once a week stays signed in.
//
// Better Auth keeps a session for 7 days and renews it on use, at most once a day. This
// gate moves a session row back in time, asks the real routes, and reads the row and the
// `Set-Cookie` header.
//
// THE SUITE AND CI CHECK HTTP ONLY, because the server has one `APP_URL`. The gate compares
// the cookie with the one from the sign-in, so it holds for https too. To check that by hand,
// build, and start `.output/server/index.mjs` on this lane's port with the environment that
// `gate-production-boot.mjs` gives it, but with `APP_URL=https://riverbed.test`. Then run:
//
//   APP_URL=https://riverbed.test pnpm gate gate-session-renewal
//
// The traffic stays on http, so no certificate is needed. Not the dev server: Vite answers
// 403 to a POST whose `Origin` is not its own address, so the sign-out never reaches the app.
import { MongoClient } from 'mongodb'
import { onExitCleanupFixtures } from './_fixture-cleanup.mjs'
import { assert, clearLoginLimits, failures, gateSetup } from './lib/gate-setup.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const { adminLogin, mailSignIn } = gateSetup({ base: BASE, mailpit: MAILPIT })
/** The origin the server believes it has. It decides the `Secure` flag and the origin check. */
const ORIGIN = process.env.APP_URL || BASE

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const SESSION_LENGTH = 7 * DAY
/** How far a renewed `expiresAt` may be from now plus 7 days. */
const SLACK = 60 * 1000

/** Each route that signs its caller in from the cookie, and how it answers without a session. */
const PRIVATE = [
  // The page itself answers 200 to everybody. Its first paint carries the caller's list, or none.
  { path: '/reader', refuses: async (res) => /\bunread:null\b/.test(await res.text()) },
  { path: '/app-reader/unread', refuses: async (res) => res.status === 401 },
  { path: '/api/users/me', refuses: async (res) => (await res.json()).user === null },
  { path: '/admin', refuses: async (res) => /\/admin\/login/.test(res.headers.get('location') ?? '') },
]
const PUBLIC = ['/login', '/blog', '/demo']

const mongo = new MongoClient(mongoUrl())
await mongo.connect()
const db = mongo.db()
const sessions = db.collection('session')
await clearLoginLimits(mongoUrl())

const stamp = Date.now()
const cleanupRun = onExitCleanupFixtures({ users: new RegExp(`^gate-renewal-[abc]-${stamp}@`) })

const get = (path, cookie) =>
  fetch(`${BASE}${path}`, { headers: cookie ? { Cookie: cookie } : {}, redirect: 'manual' })

/** The session cookies an answer sets: the whole pair, and its attributes in one order and one case. */
const sessionCookies = (res) =>
  res.headers
    .getSetCookie()
    .map((line) => line.split(';').map((part) => part.trim()))
    .filter(([pair]) => /^(__Secure-)?better-auth\.session_token=/.test(pair))
    .map(([pair, ...attributes]) => ({ pair, attributes: attributes.map((a) => a.toLowerCase()).sort().join('; ') }))

/** Sign in, and return the cookie as the server set it, with the row it belongs to. */
const signIn = async (email) => {
  const cookies = sessionCookies(await mailSignIn(email))
  if (cookies.length !== 1) throw new Error(`the sign-in of ${email} set ${cookies.length} session cookies`)
  const [cookie] = cookies
  // The value is `<token>.<signature>`, and the token is the key of the row.
  const token = decodeURIComponent(cookie.pair.slice(cookie.pair.indexOf('=') + 1)).split('.')[0]
  const row = await sessions.findOne({ token })
  if (!row) throw new Error(`no session row for the sign-in of ${email}`)
  return { cookie, row }
}

/** Put the row back as it was `ms` after its last renewal, also when the app has deleted it. */
const age = (row, ms) =>
  sessions.replaceOne(
    { _id: row._id },
    { ...row, updatedAt: new Date(Date.now() - ms), expiresAt: new Date(Date.now() - ms + SESSION_LENGTH) },
    { upsert: true },
  )
const expiry = async (row) => (await sessions.findOne({ _id: row._id }))?.expiresAt.getTime() ?? null
const isRenewed = (expiresAt) => expiresAt !== null && Math.abs(expiresAt - Date.now() - SESSION_LENGTH) < SLACK

const signOut = (cookie) =>
  fetch(`${BASE}/auth/sign-out`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: ORIGIN },
    body: '{}',
  })

const FIRST = `gate-renewal-a-${stamp}@riverbed.test`
const { cookie: signedIn, row } = await signIn(FIRST)
// `/admin` sends a reader away, so this one is an admin. The other routes do not care.
await db.collection('users').updateOne({ email: FIRST }, { $set: { role: 'admin' } })
const isHttps = ORIGIN.startsWith('https:')
assert(
  signedIn.pair.startsWith('__Secure-') === isHttps && /\bsecure\b/.test(signedIn.attributes) === isHttps,
  `the sign-in cookie fits ${new URL(ORIGIN).protocol}//`,
  signedIn.attributes,
)
assert(
  signedIn.attributes.includes(`max-age=${SESSION_LENGTH / 1000}`),
  'the sign-in cookie lasts 7 days, so a renewed one with the same attributes does too',
)

// ---- a session that is due ----
for (const { path, refuses } of PRIVATE) {
  await age(row, 2 * DAY)
  const res = await get(path, signedIn.pair)
  const cookies = sessionCookies(res)
  assert(!(await refuses(res)) && res.status === 200, `${path} knows a session last renewed 2 days ago`, String(res.status))
  assert(isRenewed(await expiry(row)), `${path} renews the row for 7 days from now`)
  assert(cookies.length === 1, `${path} sends the renewed cookie, once`, String(cookies.length))
  assert(
    cookies[0]?.pair === signedIn.pair && cookies[0]?.attributes === signedIn.attributes,
    `${path} sends it with the name, value and attributes from the sign-in`,
    cookies[0]?.attributes ?? 'no cookie',
  )
}

await age(row, 2 * DAY)
const together = await Promise.all(Array.from({ length: 20 }, () => get('/app-reader/unread', signedIn.pair)))
assert(
  together.every((res) => res.status === 200) && isRenewed(await expiry(row)),
  '20 requests at once with a session that is due all succeed',
  [...new Set(together.map((res) => res.status))].join(','),
)

// ---- a session that is not due, and the public pages ----
for (const { path, refuses } of PRIVATE) {
  await age(row, 23 * HOUR)
  const before = await expiry(row)
  const res = await get(path, signedIn.pair)
  assert(!(await refuses(res)) && res.status === 200, `${path} knows a session renewed 23 hours ago`, String(res.status))
  assert(
    res.headers.getSetCookie().length === 0 && (await expiry(row)) === before,
    `${path} sets no cookie and leaves the row alone when the session is not due`,
  )
}
for (const path of PUBLIC) {
  await age(row, 2 * DAY)
  for (const [who, cookie] of [['a visitor', null], ['a reader whose session is due', signedIn.pair]]) {
    const res = await get(path, cookie)
    assert(res.status === 200 && res.headers.getSetCookie().length === 0, `${path} sets no cookie for ${who}`, String(res.status))
  }
}

// ---- more than 7 days away ----
for (const { path, refuses } of PRIVATE) {
  await age(row, 8 * DAY)
  const res = await get(path, signedIn.pair)
  const live = sessionCookies(res).filter((c) => !c.attributes.includes('max-age=0'))
  assert(await refuses(res), `${path} refuses a session last renewed 8 days ago`, String(res.status))
  assert(live.length === 0 && !isRenewed(await expiry(row)), `${path} does not renew it`)
}

// ---- signing out ----
/** Every private route refuses this cookie, and asking has not brought the row back. */
const assertDead = async (pair, sessionRow, when) => {
  for (const { path, refuses } of PRIVATE) assert(await refuses(await get(path, pair)), `${path} refuses the old cookie ${when}`)
  assert((await expiry(sessionRow)) === null, `the session row is gone ${when}`)
}

// A request sent before the sign-out, whose answer the browser reads after it: the answer
// puts the old cookie back in the browser. The sign-out must still hold.
await age(row, 2 * DAY)
const [late] = sessionCookies(await get('/app-reader/unread', signedIn.pair))
assert(late?.pair === signedIn.pair, 'the late answer carries the renewed cookie, so the next checks mean something')
const out = await signOut(signedIn.pair)
assert(
  out.ok && sessionCookies(out).every((c) => c.attributes.includes('max-age=0')) && sessionCookies(out).length === 1,
  'the sign-out clears the cookie',
  String(out.status),
)
await assertDead(late?.pair ?? signedIn.pair, row, 'after the sign-out and a late answer')

// The same with the requests and the sign-out in the air together.
const second = await signIn(`gate-renewal-b-${stamp}@riverbed.test`)
await age(second.row, 2 * DAY)
const [outTogether] = await Promise.all([
  signOut(second.cookie.pair),
  ...Array.from({ length: 10 }, () => get('/app-reader/unread', second.cookie.pair)),
])
assert(outTogether.ok, 'a sign-out among 10 renewing requests succeeds', String(outTogether.status))
await assertDead(second.cookie.pair, second.row, 'after a sign-out among 10 renewing requests')

// "Log out" in the admin panel, which is Payload's own route.
const adminLogOut = (cookie) => fetch(`${BASE}/api/users/logout`, { method: 'POST', headers: { Cookie: cookie } })
const third = await signIn(`gate-renewal-c-${stamp}@riverbed.test`)
await age(third.row, 2 * DAY)
const adminOut = await adminLogOut(third.cookie.pair)
assert(
  adminOut.ok && sessionCookies(adminOut).length === 1 && sessionCookies(adminOut)[0].attributes.includes('max-age=0'),
  'the admin panel log out clears the cookie of a session that is due, and renews none',
  `${adminOut.status}, ${sessionCookies(adminOut).map((c) => c.attributes).join(' | ') || 'no session cookie'}`,
)
await assertDead(third.cookie.pair, third.row, 'after the admin panel log out')

const password = await adminLogin({
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
})
assert(Boolean(password), 'the admin signs in with a password')
const passwordOut = await adminLogOut(`payload-token=${password}`)
const passwordCookies = passwordOut.headers.getSetCookie()
assert(
  passwordOut.ok && passwordCookies.length === 1 && passwordCookies[0].startsWith('payload-token=;'),
  'the log out of a password sign-in clears the password cookie and sets no other',
  `${passwordOut.status}, ${passwordCookies.map((c) => c.split('=')[0]).join(',')}`,
)

await cleanupRun()
await mongo.close()
console.log(failures === 0 ? 'gate-session-renewal: PASS' : `gate-session-renewal: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
