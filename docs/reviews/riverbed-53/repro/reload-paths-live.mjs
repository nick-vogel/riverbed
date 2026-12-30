// Finding 1 of review 3 on the ordinary ways a list reloads: an add that is still running, its
// last read, Refresh, a feed and back, and Recently read and back. Grid and list, River on and off, 300 and 700 unread.
// Usage, from the repo root: PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-53/repro/reload-paths-live.mjs [chromium|webkit] [part of a setup's name]
// UNFIXED=1 takes the fix out of the page as the browser loads it, and must print BROKEN.
import { MongoClient } from 'mongodb'
import * as playwright from 'playwright'

import { onExitCleanupFixtures } from '../../../../scripts/_fixture-cleanup.mjs'
import { mongoUrl, requireLane } from '../../../../scripts/lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const engine = process.argv.includes('webkit') ? 'webkit' : 'chromium'
const client = await new MongoClient(mongoUrl()).connect()
const db = client.db()
const tag = `paths-live-${engine}-${process.pid}-${Date.now()}`
const cleanup = onExitCleanupFixtures({ feeds: new RegExp(tag), users: new RegExp(tag) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const api = async (path, body, token) => {
  const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) }
  return (await fetch(`${BASE}/api${path}`, { method: 'POST', headers, body: JSON.stringify(body) })).json()
}
const { token } = await api('/users/login', { email: 'matrix-admin@riverbed.test', password: 'matrix-admin-pw-1' })
const makeFeed = async (size) => {
  const host = `${tag}-${size}.invalid`
  const feed = (await api('/feeds', { canonicalUrl: `${host}/f`, url: `https://${host}/f`, title: `Outlet ${size}` }, token)).doc.id
  const _id = (await db.collection('feeds').findOne({ canonicalUrl: `${host}/f` }))._id
  const now = Date.now()
  await db.collection('items').insertMany(
    Array.from({ length: size }, (_, i) => {
      const at = new Date(now - i * 60_000)
      return { feed: _id, guidHash: `${host}-${i}`, url: `https://${host}/${i}`, title: `${size} article ${i}`, summary: 'A short summary.', publishedAt: at, extractionStatus: 'none', createdAt: at, updatedAt: at }
    }),
  )
  return feed
}
const feedOf = { 300: await makeFeed(300), 700: await makeFeed(700) }

const browser = await playwright[engine].launch()

/** One at a time: the sign-in limit counts every request from this machine. */
let turn = Promise.resolve()
const signIn = (email) => {
  const mine = turn.then(() => signInNow(email))
  turn = mine.catch(() => {})
  return mine
}
const signInNow = async (email) => {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 900 } })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await db.collection('rateLimit').deleteMany({})
  await db.collection('authOtpCounters').deleteMany({})
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('#email', email)
  await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp
  for (let i = 0; i < 40 && !otp; i++) {
    const found = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (found.messages ?? []).find((m) => /sign-in code/i.test(m.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(250)
  }
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`)
  await page.waitForLoadState('networkidle')
  if (process.env.UNFIXED) {
    await page.route(/\/reader\.tsx/, async (route) => {
      const answer = await route.fetch()
      const body = (await answer.text()).replace(/setListReads\(\(n\) => n \+ 1\);/, '')
      await route.fulfill({ response: answer, body })
    })
  }
  return { context, page }
}

/**
 * Follows every article frame by frame. One that leaves over the top while its place in the list
 * stays the same was scrolled past. One whose place changed was moved by the list. One where the
 * place and the scroll position changed in the same frame can be either, and is left out.
 */
const follow = () => {
  const seen = { passed: new Map(), moved: new Map(), either: new Map() }
  const reads = []
  new PerformanceObserver((l) => l.getEntries().forEach((e) => e.name.includes('/app-reader/unread') && reads.push(e.responseEnd))).observe({ type: 'resource' })
  const afterRead = (at) => Math.round(Math.min(...reads.filter((r) => r <= at).map((r) => at - r)))
  window.seen = () => Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, [...v].map(([id, at]) => ({ id, afterRead: afterRead(at) }))]))
  let last = new Map()
  let lastScroll = 0
  const frame = () => {
    const list = document.querySelector('[data-testid="unread-list"]')
    const now = new Map()
    if (list) {
      const top = list.getBoundingClientRect().top
      const height = list.clientHeight
      for (const el of list.querySelectorAll('[data-testid="unread-item"]')) {
        const box = el.getBoundingClientRect()
        const place = Math.round(box.top - top + list.scrollTop)
        const above = box.bottom < top
        const id = el.dataset.itemId
        now.set(id, { place, on: !above && box.top < top + height })
        const before = last.get(id)
        if (!above || !before?.on) continue
        seen[before.place === place ? 'passed' : lastScroll === list.scrollTop ? 'moved' : 'either'].set(id, performance.now())
      }
      lastScroll = list.scrollTop
    }
    last = now
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}

const run = async ({ layout, mode, size }) => {
  const { context, page } = await signIn(`${tag}-${layout}-${mode}-${size}@riverbed.test`)
  const at = (id) => page.getByTestId(id)
  await context.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedOf[size] } })
  await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await at(`layout-${layout}`).click()
  await at(`mode-${mode}`).click()
  await page.waitForLoadState('networkidle')
  await sleep(1000)
  await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  if ((await at(`mode-${mode}`).getAttribute('aria-pressed')) !== 'true') throw new Error(`the page is not in ${mode}`)

  const marked = new Set()
  page.on('request', (r) => r.url().endsWith('/app-items/mark') && marked.add(JSON.parse(r.postData()).itemId))
  let reads = 0
  page.on('response', (r) => r.url().includes('/app-reader/unread') && (reads += 1))
  const nextRead = async (from = reads) => {
    for (let i = 0; i < 500 && reads === from; i++) await sleep(10)
    if (reads === from) throw new Error('no list read came')
  }
  /** Down by `px`, 25 for each frame. */
  const scroll = (px) =>
    page.evaluate(async (left) => {
      const list = document.querySelector('[data-testid="unread-list"]')
      for (; left > 0; left -= 25) {
        list.scrollTop += 25
        await new Promise((r) => requestAnimationFrame(r))
      }
    }, px)
  await page.evaluate(follow)

  let status = 'running'
  await page.route('**/app-feeds/add', (route) => route.fulfill({ json: { ok: true, addId: 'pending' } }))
  await page.route('**/api/feed-adds/pending', (route) => route.fulfill({ json: { status } }))
  const refresh = async () => {
    const from = reads
    await at('refresh-scope').click()
    await nextRead(from)
  }

  await scroll(700)
  await sleep(400)
  await refresh()
  await sleep(500)
  await Promise.all([scroll(1500), refresh()])
  await sleep(400)
  let from = reads
  await at('feed-row').first().click()
  await nextRead(from)
  await sleep(300)
  await scroll(500)
  from = reads
  await at('feed-row-all').click()
  await nextRead(from)
  await scroll(500)
  await at('nav-recently-read').click()
  await sleep(400)
  await at('feed-row-all').click()
  await at('unread-item').first().waitFor()
  await sleep(400)
  await scroll(300)
  from = reads
  await at('add-feed-button').first().click()
  await at('add-url').fill('https://new.invalid/feed')
  await at('add-button').click()
  await nextRead(from)
  await Promise.all([scroll(4000), nextRead()])
  await sleep(500)
  from = reads
  status = 'done'
  await nextRead(from)
  await sleep(800)

  const seen = await page.evaluate(() => window.seen())
  const missed = seen.passed.filter(({ id }) => !marked.has(id))
  await context.close()
  const known = new Set([...seen.passed, ...seen.either].map(({ id }) => id))
  const totals = {
    reads,
    passed: seen.passed.length,
    passedNotMarked: missed.length,
    ...(mode === 'river' && missed.length > 0 ? { missedMsAfterARead: missed.map((m) => m.afterRead) } : {}),
    movedByAReload: seen.moved.length,
    marked: marked.size,
    markedNotPassed: [...marked].filter((id) => !known.has(id)).length,
    either: seen.either.length,
  }
  const bad = totals.passed === 0 || (mode === 'river' ? totals.passedNotMarked + totals.markedNotPassed : totals.marked) > 0
  return { name: `${layout}, ${mode}, ${size} unread`, bad, totals }
}

const setups = []
for (const layout of ['grid', 'list']) for (const mode of ['river', 'triage']) for (const size of [300, 700]) setups.push({ layout, mode, size })
const only = process.argv.slice(2).find((a) => !['chromium', 'webkit'].includes(a))
if (only) setups.splice(0, Infinity, ...setups.filter((s) => `${s.layout}, ${s.mode}, ${s.size} unread`.includes(only)))
let broken = 0
await Promise.all(
  [0, 1, 2, 3].map(async () => {
    for (let setup = setups.shift(); setup; setup = setups.shift()) {
      const { name, bad, totals } = await run(setup).catch((error) => ({ name: JSON.stringify(setup), bad: true, totals: String(error).split('\n').slice(0, 3).join(' ') }))
      if (bad) broken += 1
      console.log(`${bad ? 'BROKEN' : 'ok    '} ${engine} ${name}: ${JSON.stringify(totals)}`)
    }
  }),
)
await browser.close()
await cleanup()
await client.close()
process.exit(broken ? 1 : 0)
