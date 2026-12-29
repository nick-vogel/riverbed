// Review 4. Hostile feeds in the real poll cycle, with an ordinary feed due beside each one, then
// what the app does with a long `//` link. It prints what it saw and does not judge.
// Needs this lane's server (ALLOW_LOOPBACK_FETCH=1, CRON_SECRET=lane) and Mailpit. Start the server
// with NODE_OPTIONS=--max-old-space-size=1024, so that a body that uses gigabytes kills it.
// Each hostile item repeats one link the feed already holds, so Mongo sees one new item per feed.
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
const cleanup = onExitCleanupFixtures({ feeds: new RegExp(`/hostile-${stamp}/`), users: new RegExp(`^hostile-${stamp}@`) })

const routes = {}
const server = createServer((req, res) => {
  const body = routes[req.url.split('/').pop()]
  if (!body) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': 'text/xml' }).end(body)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const urlOf = (name) => `http://127.0.0.1:${server.address().port}/hostile-${stamp}/${name}`

const email = `hostile-${stamp}@riverbed.test`
const auth = (path, body) =>
  fetch(`${BASE}/auth/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
await auth('email-otp/send-verification-otp', { email, type: 'sign-in' })
let otp
for (let i = 0; i < 20 && !otp; i++) {
  const found = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
  otp = found.messages?.find((m) => /sign-in code/i.test(m.Subject))?.Subject.match(/code: (\d+)/)?.[1]
  if (!otp) await sleep(300)
}
const Cookie = (await auth('sign-in/email-otp', { email, otp })).headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')

const distinct = (n) => Array.from({ length: n }, (_, i) => String.fromCodePoint(0x4e00 + ((i * 7919) % 20000))).join('')
const item = (link) => `<item><link>${link}</link></item>`
const rss = (site, items) => `<rss version="2.0"><channel><title>x</title><link>${site}</link>${items}</channel></rss>`
const slowHost = `https://${distinct(82)}/${'a'.repeat(700)}/`
const hostile = {
  site39k: ['a', 180_000, `https://x.example/${'a'.repeat(39_000)}/`],
  site: ['a', 90_000, `https://x.example/${'a'.repeat(2_400_000)}/`],
  host: [`http://${distinct(5_000)}/`, 319, 'https://x.example/'],
  slowBase: ['a', 175_000, slowHost],
  slowLinks: [`//${distinct(256)}`, 6_000, 'https://x.example/'],
}
for (const [name, [link]] of Object.entries(hostile)) routes[name] = rss('https://x.example/', item(link))
routes.ordinary = rss('https://odd.example/', item('/posts/0'))
const slug = encodeURIComponent('भारत-के-प्रधानमंत्री-ने-नई-शिक्षा-नीति-पर-दिया-बड़ा-बयान')
const slugLink = `//127.0.0.1:${server.address().port}/hostile-${stamp}/${slug}`
routes.long = rss('http://odd.example/', item(slugLink) + item(`//127.0.0.1:${server.address().port}/hostile-${stamp}/short`))
routes[slug] = routes.short = `<html><body><article><h1>Story</h1><p>${'The whole article, in full sentences. '.repeat(40)}</p></article></body></html>`

const call = headerCall(BASE, { Cookie })
const added = {}
for (const name of [...Object.keys(hostile), 'ordinary', 'long']) added[name] = await addFeedAndWait(call, urlOf(name))
console.log('adds', JSON.stringify(Object.fromEntries(Object.entries(added).map(([n, r]) => [n, r.ok ? 'ok' : r.error]))))
const itemsOf = (name) => db.collection('items').find({ feed: new ObjectId(added[name].feedId) }).sort({ _id: 1 }).toArray()

let post = 0
for (const [name, [link, count, site]] of Object.entries(hostile)) {
  routes[name] = rss(site, item(link).repeat(count) + item('new'))
  routes.ordinary = rss('https://odd.example/', item(`/posts/${++post}`))
  await db.collection('feedFetchClaims').deleteMany({})
  await db.collection('feeds').updateMany({ url: { $in: [urlOf(name), urlOf('ordinary')] } }, { $set: { nextDueAt: new Date(0) } })
  let slowest = 0
  let done = false
  const pings = (async () => {
    while (!done) {
      const at = performance.now()
      await fetch(`${BASE}/api/feed-adds?limit=1`).then((r) => r.arrayBuffer()).catch(() => (slowest = Infinity))
      slowest = Math.max(slowest, performance.now() - at)
      await sleep(50)
    }
  })()
  const started = performance.now()
  const http = await fetch(`${BASE}/api/payload-jobs/run`, { headers: { Authorization: 'Bearer lane' } }).then((r) => r.status, String)
  const ms = Math.round(performance.now() - started)
  done = true
  await pings
  const feed = await db.collection('feeds').findOne({ url: urlOf(name) })
  const outcome = await db.collection('poll-outcomes').findOne({}, { sort: { updatedAt: -1 } })
  const { status, due, fetched, failed, newItems } = outcome ?? {}
  console.log(name, JSON.stringify({
    bodyMB: +(Buffer.byteLength(routes[name]) / 2 ** 20).toFixed(2), http, ms, slowestOtherRequestMs: Math.round(slowest), status, due, fetched, failed, newItems,
    hostileRescheduled: feed.nextDueAt > new Date(), hostileNew: (await itemsOf(name)).at(-1).url.slice(0, 60), ordinaryNew: (await itemsOf('ordinary')).at(-1).url,
  }))
}

for (const { _id, url } of await itemsOf('long')) {
  const opened = await call('POST', `/app-items/${_id}/open`)
  const saved = await call('POST', '/app-save', { itemId: String(_id), why: 'test' })
  const save = await db.collection('saves').findOne({ item: _id })
  const link = save?.renderedMarkdown?.match(/\S*127\.0\.0\.1\S*/)?.[0]
  console.log(`link of ${url.length} characters`, JSON.stringify({ stored: `${url.slice(0, 40)}...`, open: opened?.status ?? opened, saved: saved?.ok ?? saved, linkInMarkdown: link?.slice(0, 50) }))
}

server.close()
server.closeAllConnections()
await mongo.close()
await cleanup()
