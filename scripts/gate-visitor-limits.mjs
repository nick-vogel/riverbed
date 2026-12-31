// The limits on signing in and on the waitlist are counted per visitor, and hold for their
// whole window. `src/lib/clientIp.ts` decides which of a request's addresses counts.
//
// The two route handlers run in this process, with the real Better Auth, Payload and Mongo,
// so this gate can stop the clock and move it. The dev server cannot be asked: Nitro answers
// 403 there to a request with a proxy's headers. It is still declared, because that proof
// creates the admin of an empty database, who has to be the first user in it.
//
// The addresses are the ones reserved for documentation, and one of Cloudflare's. The
// allowance of this machine, which every other gate signs in with, is not used.
import { mock } from 'node:test'

import { MongoClient } from 'mongodb'
import { createServer } from 'vite'

import { devEnv } from './lib/dev-launch.mjs'
import { assert, failures, sleep } from './lib/gate-setup.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { REPO_ROOT, runFromRepoRoot } from './lib/repo-root.mjs'

await requireLane({ server: true })
const MONGO = mongoUrl()
runFromRepoRoot()
Object.assign(process.env, devEnv(), { MONGODB_URL: MONGO, REGISTRATION_OPEN: 'true' })

const vite = await createServer({
  configFile: 'vitest.config.ts',
  resolve: { alias: [{ find: '@payload-config', replacement: `${REPO_ROOT}/src/payload.config.ts` }] },
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  appType: 'custom',
  logLevel: 'error',
})
const handlersOf = async (file) => (await vite.ssrLoadModule(file)).Route.options.server.handlers
const auth = await handlersOf('/src/app/auth.$.ts')
const waitlist = await handlersOf('/src/app/app-waitlist.ts')

const CLOUDFLARE = '173.245.48.1'
const LINK = '/auth/sign-in/magic-link'
const WAITLIST = '/app-waitlist'
const SESSION = '/auth/get-session'
const SEND_CODE = '/auth/email-otp/send-verification-otp'
const SIGN_IN = '/auth/sign-in/email-otp'
const STAMP = Date.now()
const EMAIL = `gate-visitor-limits-${STAMP}@riverbed.test`

const throughCloudflare = (visitor) => ({ 'x-forwarded-for': CLOUDFLARE, 'cf-connecting-ip': visitor })
/** A request with these hops, and `extra` headers. */
const withHops = (address, extra = {}) => ({ 'x-forwarded-for': address, ...extra })

const GETS = [SESSION, '/auth/magic-link/verify']
const ask = async (path, headers, body = { email: EMAIL }) => {
  const method = GETS.includes(path) ? 'GET' : 'POST'
  const request = new Request(`${process.env.APP_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: method === 'GET' ? undefined : JSON.stringify(body),
  })
  const handlers = path === WAITLIST ? waitlist : auth
  const res = await handlers[method]({ request })
  return { status: res.status, retryAfter: Number(res.headers.get('x-retry-after')) }
}
/** The statuses of `n` requests, one after the other. The two functions get the number of the request. */
const statuses = async (n, path, headersOf, bodyOf = () => undefined) => {
  const seen = []
  for (let i = 0; i < n; i++) seen.push((await ask(path, headersOf(i), bodyOf(i))).status)
  return seen
}
const FIVE_THEN_REFUSED = [200, 200, 200, 200, 200, 429].join()
const allowsFive = (seen, m) => assert(seen.join() === FIVE_THEN_REFUSED, m, seen.join())

const client = await new MongoClient(MONGO).connect()
const db = client.db()
const OURS = /^(173\.245\.48\.|192\.0\.2\.|198\.51\.100\.|2001:0?db8:)/i
const removeCounts = async () => {
  await db.collection('rateLimit').deleteMany({ key: OURS })
  await db.collection('waitlistLimits').deleteMany({ ip: OURS })
}

try {
  await removeCounts()

  const counts = db.collection('rateLimit')
  await counts.dropIndex('key_1').catch(() => {})
  const key = '192.0.2.60|/sign-in/magic-link'
  await counts.insertMany([1, 5, 2].map((count) => ({ key, count, lastRequest: Date.now() })))
  const { status: full } = await ask(LINK, throughCloudflare('192.0.2.60'))
  const kept = (await counts.find({ key }).toArray()).map((row) => row.count)
  assert(full === 429 && kept.join() === '5', 'three rows for one key become the fullest one', `${full}, ${kept}`)
  const together = await Promise.all(
    Array.from({ length: 10 }, () => ask(LINK, throughCloudflare('192.0.2.61'))),
  )
  const sent = together.filter(({ status }) => status === 200).length
  const refused = together.filter(({ status }) => status === 429).length
  const { status: next } = await ask(LINK, throughCloudflare('192.0.2.61'))
  assert(
    sent === 5 && refused === 5 && next === 429,
    'ten requests at the same time: five sign-in links, and no more after them',
    `${sent} sent, ${refused} refused, then ${next}`,
  )
  await removeCounts()

  // --- the window ------------------------------------------------------------
  mock.timers.enable({ apis: ['Date'], now: STAMP })
  const first = throughCloudflare('192.0.2.1')
  await ask(SESSION, first)
  allowsFive(await statuses(6, LINK, () => first), 'five sign-in links an hour, and no sixth')
  for (const [seconds, name] of [
    [61, '61 seconds'],
    [59 * 60, '59 minutes'],
  ]) {
    mock.timers.setTime(STAMP + seconds * 1000)
    // Better Auth removes old rows after a request like this one, in the background.
    await ask(SESSION, first)
    await sleep(300)
    const { status, retryAfter } = await ask(LINK, first)
    assert(
      status === 429 && retryAfter === 3600 - seconds,
      `no sixth link ${name} later, after another auth request`,
      `${status}, ${retryAfter}s left`,
    )
  }
  mock.timers.setTime(STAMP + 3600 * 1000 + 1)
  const after = await ask(LINK, first)
  assert(after.status === 200, 'a sixth link once the hour is over', String(after.status))
  mock.timers.reset()
  await removeCounts()

  // --- who is counted --------------------------------------------------------
  for (const [path, name] of [
    [LINK, 'sign-in links'],
    [WAITLIST, 'waitlist'],
  ]) {
    for (let visitor = 1; visitor <= 6; visitor++) {
      const seen = await statuses(6, path, () => throughCloudflare(`192.0.2.${visitor}`))
      allowsFive(seen, `${name}: visitor ${visitor} of 6 behind one Cloudflare address has their own five`)
    }
    allowsFive(
      await statuses(6, path, (i) => withHops('198.51.100.1', { 'cf-connecting-ip': `192.0.2.${10 + i}` })),
      `${name}: counted by the last hop, when that is not Cloudflare`,
    )
    allowsFive(
      await statuses(6, path, (i) => withHops(`192.0.2.${20 + i}, ${CLOUDFLARE}, 198.51.100.2`)),
      `${name}: counted by the last hop, whatever the earlier ones are`,
    )
    allowsFive(
      await statuses(6, path, (i) => withHops('198.51.100.3', { 'x-riverbed-client-ip': `192.0.2.${30 + i}` })),
      `${name}: counted by the header the server sets, not by one in the request`,
    )
    allowsFive(
      await statuses(6, path, (i) => throughCloudflare(`2001:db8:0:1::${i + 1}`)),
      `${name}: one IPv6 /64 has one allowance`,
    )
    const nextNetwork = await ask(path, throughCloudflare('2001:db8:0:2::1'))
    assert(nextNetwork.status === 200, `${name}: the next /64 has its own`, String(nextNetwork.status))
  }

  // --- each route -------------------------------------------------------------
  // The first three are ours, and the rest are Better Auth's own. Each request has its own
  // email, because the codes for one email have a limit of their own.
  await removeCounts()
  const reader = throughCloudflare('192.0.2.40')
  mock.timers.enable({ apis: ['Date'], now: STAMP })
  for (const [path, max, seconds] of [
    [LINK, 5, 3600],
    [SIGN_IN, 5, 3600],
    [SEND_CODE, 15, 900],
    [SESSION, 100, 10],
    ['/auth/sign-out', 100, 10],
    ['/auth/passkey/verify-authentication', 100, 10],
    ['/auth/magic-link/verify', 5, 60],
    ['/auth/email-otp/check-verification-otp', 3, 60],
    ['/auth/send-verification-email', 3, 60],
    ['/auth/sign-in/social', 3, 10],
    ['/auth/change-email', 3, 10],
  ]) {
    const bodyOf = (i) => ({ email: `gate-visitor-limits-${STAMP}-route-${i}@riverbed.test` })
    const allowed = (await statuses(max, path, () => reader, bodyOf)).filter((s) => s !== 429).length
    const { status, retryAfter } = await ask(path, reader)
    assert(
      allowed === max && status === 429 && retryAfter === seconds,
      `${path} allows ${max} in ${seconds} seconds, and no more`,
      `${allowed} allowed, then ${status}, ${retryAfter}s left`,
    )
  }
  mock.timers.reset()

  // --- the address on the session --------------------------------------------
  await removeCounts()
  for (const [i, [name, headers, expected]] of [
    ['through Cloudflare: the visitor', throughCloudflare('192.0.2.50'), '192.0.2.50'],
    ['through Cloudflare over IPv6: the /64', throughCloudflare('2001:db8:0:3::1'), '2001:0db8:0000:0003:0000:0000:0000:0000'],
    ['with another last hop: that hop', withHops('198.51.100.50', { 'cf-connecting-ip': '192.0.2.51' }), '198.51.100.50'],
  ].entries()) {
    const email = `gate-visitor-limits-${STAMP}-${i}@riverbed.test`
    await ask(SEND_CODE, headers, { email, type: 'sign-in' })
    const sent = await db.collection('verification').findOne({ identifier: `sign-in-otp-${email}` })
    await ask(SIGN_IN, headers, { email, otp: sent?.value.split(':')[0] })
    const user = await db.collection('user').findOne({ email })
    const session = user && (await db.collection('session').findOne({ userId: user._id }))
    assert(session?.ipAddress === expected, `the session holds the address, ${name}`, String(session?.ipAddress))
  }
} finally {
  mock.timers.reset()
  await removeCounts()
  await client.close()
  await vite.close()
}

if (failures > 0) {
  console.error(`gate-visitor-limits: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-visitor-limits: all assertions passed')
// The database connections of the two routes are still open.
process.exit(0)
