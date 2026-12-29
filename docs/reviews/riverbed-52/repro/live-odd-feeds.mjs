// Odd feeds against a real server and Mongo: what is stored, and which validators are kept.
// Needs this lane's server (ALLOW_LOOPBACK_FETCH=1, CRON_SECRET=lane) and Mailpit.
// It prints what it saw. It does not judge: the review doc says which lines are findings.
import { createServer } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'

import { MongoClient, ObjectId } from 'mongodb'

import { onExitCleanupFixtures } from '../../../../scripts/_fixture-cleanup.mjs'
import { addFeedAndWait, headerCall } from '../../../../scripts/lib/feed-add.mjs'
import { mongoUrl, requireLane } from '../../../../scripts/lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const mongo = await new MongoClient(mongoUrl()).connect()
const db = mongo.db()
const stamp = Date.now()
const cleanup = onExitCleanupFixtures({
  feeds: new RegExp(`/odd-${stamp}/`),
  users: new RegExp(`^odd-[ab]-${stamp}@`),
})

const routes = {}
const asked = {}
const server = createServer(async (req, res) => {
  const name = req.url.split('/').pop()
  const route = routes[name]
  if (!route) return res.writeHead(404).end()
  ;(asked[name] ??= []).push(req.headers['if-none-match'] ?? 'no validator')
  if (route.delayMs) await sleep(route.delayMs)
  if (req.headers['if-none-match'] === route.etag) return res.writeHead(304, { ETag: route.etag }).end()
  res.writeHead(200, { 'Content-Type': route.type ?? 'text/xml', ETag: route.etag }).end(route.body)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const urlOf = (name) => `http://127.0.0.1:${server.address().port}/odd-${stamp}/${name}`

const rss = (items) =>
  `<?xml version="1.0"?><rss version="2.0"><channel><title>Odd</title><link>https://odd.example</link>${items}</channel></rss>`
const atom = (inside, attrs = '') => `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"${attrs}>${inside}</feed>`
const item = (guid, title, description = '') =>
  `<item><guid>${guid}</guid><title>${title}</title><description>${description}</description></item>`

const login = async (email) => {
  const post = (path, body) =>
    fetch(`${BASE}/auth/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  await post('email-otp/send-verification-otp', { email, type: 'sign-in' })
  let otp
  for (let i = 0; i < 20 && !otp; i++) {
    const found = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = found.messages?.find((m) => /sign-in code/i.test(m.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(300)
  }
  const res = await post('sign-in/email-otp', { email, otp })
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
}
await db.collection('rateLimit').deleteMany({})
const [a, b] = [await login(`odd-a-${stamp}@riverbed.test`), await login(`odd-b-${stamp}@riverbed.test`)]
const add = (name, cookie = a, opts = {}) => addFeedAndWait(headerCall(BASE, { Cookie: cookie }), urlOf(name), opts)
const feedOf = (name) => db.collection('feeds').findOne({ url: urlOf(name) })
const itemsOf = async (name) => {
  const feed = await feedOf(name)
  return feed ? db.collection('items').find({ feed: feed._id }).sort({ _id: 1 }).toArray() : []
}
const poll = async (names) => {
  await db.collection('feedFetchClaims').deleteMany({})
  await db.collection('feeds').updateMany({ url: { $in: names.map(urlOf) } }, { $set: { nextDueAt: new Date(0) } })
  const res = await fetch(`${BASE}/api/payload-jobs/run`, { headers: { Authorization: `Bearer ${process.env.CRON_SECRET ?? 'lane'}` } })
  const outcome = await db.collection('poll-outcomes').findOne({}, { sort: { updatedAt: -1 } })
  const { status, due, fetched, notModified, failed, newItems } = outcome ?? {}
  return JSON.stringify({ http: res.status, status, due, fetched, notModified, failed, newItems })
}
const say = (label, value) => console.log(`${label}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
const titles = async (name) => (await itemsOf(name)).map((i) => i.title)

const cafe = item('https://x.test/café', 'Café ☕')
const LATIN = 'text/xml; charset=ISO-8859-1'
Object.assign(routes, {
  label: { type: LATIN, etag: '"1"', body: Buffer.from(rss(cafe)) },
  untitled: { etag: '"1"', body: atom('<title type="text"></title><entry><title>One</title><link href="https://odd.example/1"/></entry>') },
  twice: { etag: '"1"', body: rss(item('same', 'First') + item('same', 'Again') + item('c', 'Third')) },
  refused: { etag: '"1"', body: rss(item('big', 'x'.repeat(50_000)) + item('ok', 'Fine')) },
  blank: { etag: '"1"', body: rss([1, 2, 3].map((n) => `<item><guid> </guid><link>https://odd.example/${n}</link><title>${n}</title></item>`).join('')) },
  padded: { etag: '"1"', body: atom('<title>P</title><entry><title>One</title><link href="/1"/><published>\n 2026-07-16T12:00:00Z\n</published></entry>') },
  based: { etag: '"1"', body: atom('<title>B</title><link href="https://odd.example/"/><entry xml:base="https://real.test/blog/"><title>One</title><link href="p/1"/></entry>') },
  xhtml: { etag: '"1"', body: atom('<title>X</title><entry><title type="xhtml"><div>Less is more</div></title><link href="https://odd.example/1"/></entry>') },
  race: { etag: '"1"', delayMs: 400, body: rss(item('r1', 'R1') + item('r2', 'R2')) },
  slow: { etag: '"1"', body: rss(item('s1', 'S1')) },
  sjis: { type: 'text/xml; charset=Shift_JIS', etag: '"1"', body: Buffer.concat([Buffer.from('<rss version="2.0"><channel><title>J</title><item><guid>1</guid><title>'), Buffer.from([0x93, 0xfa, 0x96, 0x7b]), Buffer.from('</title></item></channel></rss>')]) },
})

const added = Object.fromEntries(
  await Promise.all(['label', 'untitled', 'twice', 'refused', 'blank', 'padded', 'based', 'xhtml', 'slow', 'sjis'].map(async (n) => [n, await add(n)])),
)
say('adds', Object.fromEntries(Object.entries(added).map(([n, r]) => [n, r.ok ? 'ok' : r.error])))
const [ra, rb] = await Promise.all([add('race', a), add('race', b)])
say('two adds of one feed', { a: ra.ok, b: rb.ok, sameFeed: ra.feedId === rb.feedId, items: await titles('race'), etag: (await feedOf('race'))?.etag })
say('one guid twice', { titles: await titles('twice'), etag: (await feedOf('twice')).etag })
say('blank guid, three items', { titles: await titles('blank'), etag: (await feedOf('blank')).etag })
say('padded Atom date', (await itemsOf('padded')).map((i) => ({ publishedAt: i.publishedAt ?? null, url: i.url })))
say('xml:base', (await itemsOf('based')).map((i) => i.url))
say('xhtml title', (await itemsOf('xhtml')).map((i) => ({ title: i.title ?? null, url: i.url })))
say('Shift_JIS', await titles('sjis'))
say('refused item, after the add', { titles: await titles('refused'), etag: (await feedOf('refused')).etag ?? null })

say('poll: nothing changed', await poll(['twice', 'refused', 'slow']))
say('  validators sent', { twice: asked.twice, refused: asked.refused, slow: asked.slow })
say('  refused feed etag', (await feedOf('refused')).etag ?? null)

say('wrong label, before', await titles('label'))
const [head] = rss(cafe + item('2', 'Two', 'cut')).split('cut</description>')
routes.label = { type: LATIN, etag: '"2"', body: Buffer.concat([Buffer.from(`${head}cut`), Buffer.from([0xc3]), Buffer.from('</description></item></channel></rss>')]) }
say('wrong label, poll with one cut character', await poll(['label']))
say('  items now', (await itemsOf('label')).map((i) => [i.title, i.guid]))

routes.slow = { etag: '"2"', body: rss(item('s1', 'S1') + item('s2', 'S2') + item('big', 'x'.repeat(50_000))) }
await db.collection('feedFetchClaims').deleteMany({})
const refresh = await fetch(`${BASE}/app-feeds/${added.slow.feedId}/refresh`, { method: 'POST', headers: { Cookie: a } })
say('manual refresh with one refused item', { answer: await refresh.json(), titles: await titles('slow'), etag: (await feedOf('slow')).etag })
routes.slow.body = rss(item('s1', 'S1') + item('s2', 'S2') + item('big', 'Now short'))
await poll(['slow'])
say('  after the publisher fixes it', { titles: await titles('slow'), etag: (await feedOf('slow')).etag, validatorsSent: asked.slow.slice(-2) })

routes.slow = { etag: '"3"', delayMs: 2500, body: rss(item('s9', 'Orphan')) }
routes.twice = { etag: '"2"', body: rss(item('t9', 'Still polled')) }
const cycle = poll(['slow', 'twice'])
await sleep(1200)
await db.collection('feeds').deleteOne({ _id: new ObjectId(added.slow.feedId) })
say('feed deleted during its fetch', await cycle)
say('  the other feed', await titles('twice'))
say('  items left on the deleted feed', await db.collection('items').countDocuments({ feed: new ObjectId(added.slow.feedId), title: 'Orphan' }))

await db.collection('items').deleteMany({ feed: new ObjectId(added.slow.feedId) })
await db.collection('subscriptions').deleteMany({ feed: new ObjectId(added.slow.feedId) })
server.close()
server.closeAllConnections()
await mongo.close()
await cleanup()
