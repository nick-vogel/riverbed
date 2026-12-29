// The breaks of review 3, against this worktree's running app and its real database.
// Usage, from the repo root: PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-53/repro/adversarial-live.mjs [chromium|webkit] [case ...]
// Prints one line per case. Exit 1 while any chosen case is broken.
import { MongoClient } from 'mongodb'
import * as playwright from 'playwright'

import { onExitCleanupFixtures } from '../../../../scripts/_fixture-cleanup.mjs'
import { mongoUrl, requireLane } from '../../../../scripts/lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const args = process.argv.slice(2)
const engine = args.includes('webkit') ? 'webkit' : 'chromium'
const only = args.filter((a) => !['chromium', 'webkit'].includes(a))
const client = await new MongoClient(mongoUrl()).connect()
const db = client.db()
const tag = `adv-live-${engine}-${process.pid}-${Date.now()}`
const cleanup = onExitCleanupFixtures({ feeds: new RegExp(tag), users: new RegExp(tag) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
await db.collection('rateLimit').deleteMany({})
await db.collection('authOtpCounters').deleteMany({})

const admin = { email: 'matrix-admin@riverbed.test', password: 'matrix-admin-pw-1' }
const api = async (path, body, token) => {
  const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) }
  return (await fetch(`${BASE}/api${path}`, { method: 'POST', headers, body: JSON.stringify(body) })).json()
}
const { token } = await api('/users/login', admin)
const feeds = []
const titleOf = {}
for (const f of [0, 1]) {
  const host = `${tag}-${f}.invalid`
  const feed = (await api('/feeds', { canonicalUrl: `${host}/f`, url: `https://${host}/f`, title: `Outlet ${f}` }, token)).doc.id
  for (let i = 0; i < 5; i++) {
    const publishedAt = new Date(Date.UTC(2026, 0, 20 - f * 5 - i)).toISOString()
    const made = await api('/items', { feed, guidHash: `${tag}-${f}-${i}`, title: `Feed ${f} article ${i}`, url: `https://${host}/${i}`, publishedAt }, token)
    titleOf[made.doc.id] = `Feed ${f} article ${i}`
  }
  feeds.push(feed)
}

const browser = await playwright[engine].launch()
const context = await browser.newContext({
  serviceWorkers: 'block',
  viewport: { width: 1280, height: 900 },
})
const email = `${tag}@riverbed.test`
const page = await context.newPage()
const at = (id) => page.getByTestId(id)
{
  page.setDefaultTimeout(8000)
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('#email', email)
  await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp
  for (let i = 0; i < 20 && !otp; i++) {
    const found = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (found.messages ?? []).find((m) => /sign-in code/i.test(m.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(300)
  }
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`)
  await page.waitForLoadState('networkidle')
}
for (const feed of feeds) await context.request.post(`${BASE}/api/subscriptions`, { data: { feed } })
const user = await db.collection('users').findOne({ email })

const press = async (...keys) => {
  for (const key of keys) {
    await page.keyboard.press(key)
    await sleep(150)
  }
}
const open = () =>
  page.evaluate(() => {
    const el = document.querySelector('[data-testid="article-sheet"]')
    if (!el) return null
    const all = el.textContent
    return { title: all.match(/Feed \d article \d/)?.[0] ?? null, body: all.match(/BODY (Feed \d article \d)/)?.[1] ?? (el.querySelector('[data-testid="article-skeleton"]') ? 'loading' : 'other') }
  })
const rows = () => at('unread-item').count()
const count = async () => ((await at('all-unread-count').count()) ? Number(await at('all-unread-count').first().textContent()) : 0)
const notices = () => page.locator('[data-sonner-toast]:not([data-removed="true"]) [data-title]').allTextContents()
const serverUnread = async () => (await (await context.request.get(`${BASE}/app-reader/unread`)).json()).totalUnread
const state = async () => ({ rows: await rows(), count: await count(), serverUnread: await serverUnread(), notices: await notices() })
const bodyOf = (id) => ({ json: { status: 'ok', html: `<p>BODY ${titleOf[id]}</p>` } })
/** Answers every article with its own title as the text. */
const opens = () => page.route('**/app-items/*/open', (route) => route.fulfill(bodyOf(route.request().url().match(/app-items\/([^/]+)\/open/)[1])))
/** One more feed with `size` unread articles, newest first in the list. */
const bigFeed = async (size) => {
  const host = `${tag}-big-${size}-${Date.now()}.invalid`
  const feed = (await api('/feeds', { canonicalUrl: `${host}/f`, url: `https://${host}/f`, title: 'Big outlet' }, token)).doc.id
  const _id = (await db.collection('feeds').findOne({ canonicalUrl: `${host}/f` }))._id
  const now = Date.now()
  await db.collection('items').insertMany(
    Array.from({ length: size }, (_, i) => {
      const at = new Date(now - i * 60_000)
      return { feed: _id, guidHash: `${host}-${i}`, url: `https://${host}/${i}`, title: `Big article ${i}`, summary: 'A short summary.', publishedAt: at, extractionStatus: 'none', createdAt: at, updatedAt: at }
    }),
  )
  await context.request.post(`${BASE}/api/subscriptions`, { data: { feed } })
  return _id
}

const cases = {
  async 'mark all works slowly, All opened meanwhile'() {
    await page.route('**/app-items/mark-all', async (route) => {
      await sleep(700)
      await route.continue()
    })
    await at('feed-row').first().click()
    await sleep(400)
    await at('mark-all-read').click()
    await at('feed-row-all').click()
    await sleep(2500)
    const saw = await state()
    return [saw.rows !== saw.serverUnread || saw.count !== saw.serverUnread, saw]
  },
  async 'mark all works slowly, Refresh meanwhile'() {
    await page.route('**/app-items/mark-all', async (route) => {
      await sleep(700)
      await route.continue()
    })
    await at('mark-all-read').click()
    await at('refresh-scope').click()
    await sleep(2500)
    const saw = await state()
    return [saw.rows !== saw.serverUnread || saw.count !== saw.serverUnread, saw]
  },
  async 'mark all: the answer is lost, the server still does it'() {
    await page.route('**/app-items/mark-all', async (route) => {
      const { url, method, postData } = { url: route.request().url(), method: route.request().method(), postData: route.request().postData() }
      const later = sleep(600).then(() => context.request.fetch(url, { method, data: JSON.parse(postData) }))
      await route.abort()
      await later
    })
    await at('mark-all-read').click()
    await sleep(2000)
    const saw = await state()
    return [saw.rows !== saw.serverUnread && saw.notices.some((n) => /now shows what is still unread/.test(n)), saw]
  },
  async 'row marks in flight when a mark all fails'() {
    await page.route('**/app-items/mark', async (route) => {
      await sleep(600)
      await route.continue()
    })
    await page.route('**/app-items/mark-all', (route) => route.fulfill({ status: 500, json: {} }))
    await press('j', 'm', 'm')
    await at('mark-all-read').click()
    await sleep(2500)
    const saw = await state()
    return [saw.rows !== saw.serverUnread || saw.count !== saw.serverUnread, saw]
  },
  async 'row marks fail after a mark all failed'() {
    await page.route('**/app-items/mark', async (route) => {
      await sleep(900)
      await route.fulfill({ json: { ok: false } })
    })
    await page.route('**/app-items/mark-all', (route) => route.fulfill({ status: 500, json: {} }))
    await press('j', 'm', 'm')
    await at('mark-all-read').click()
    await sleep(2500)
    const saw = await state()
    return [saw.rows !== saw.serverUnread || saw.count !== saw.serverUnread, saw]
  },
  async 'Enter held on Try again'() {
    let adds = 0
    await page.route('**/app-feeds/add', (route) => (adds++, route.fulfill({ status: 500, json: { ok: false, error: 'No feed there.' } })))
    await at('add-feed-button').first().click()
    await at('add-url').fill('https://nope.invalid/feed')
    await at('add-button').click()
    await page.locator('[data-sonner-toast] [data-button]').first().waitFor()
    await sleep(500)
    await page.locator('[data-sonner-toast] [data-button]').first().focus()
    for (let i = 0; i < 12; i++) {
      await page.keyboard.down('Enter')
      await sleep(i ? 35 : 500)
    }
    await page.keyboard.up('Enter')
    await sleep(500)
    const saw = { adds, dialog: await at('add-feed-dialog').count(), notices: await notices() }
    return [adds > 2, saw]
  },
  async 'articles on screen marked read by a reload'() {
    const saw = {}
    for (const [layout, how, size] of [['grid', 'mark all fails', 700], ['grid', 'add a feed', 700], ['grid', 'add a feed', 300], ['list', 'add a feed', 700]]) {
      const extra = await bigFeed(size)
      await fresh()
      await at(`layout-${layout}`).click()
      await sleep(300)
      const marked = []
      page.on('request', (r) => r.url().endsWith('/app-items/mark') && marked.push(JSON.parse(r.postData()).itemId))
      let released = false
      if (how === 'mark all fails') {
        await page.route('**/app-items/mark-all', async (route) => {
          while (!released) await sleep(30)
          await route.fulfill({ status: 500, json: {} })
        })
        await at('feed-row').filter({ hasText: 'Outlet 0' }).first().click()
        await sleep(400)
        await at('mark-all-read').click()
        await at('feed-row-all').click()
        await sleep(900)
      } else {
        await page.route('**/app-feeds/add', (route) => route.fulfill({ json: { ok: true, addId: 'pending' } }))
        await page.route('**/api/feed-adds/pending', (route) => route.fulfill({ json: { status: 'running' } }))
      }
      const box = await at('unread-list').boundingBox()
      await page.mouse.move(box.x + 300, box.y + 300)
      for (let i = 0; i < 20; i++) {
        await page.mouse.wheel(0, 100)
        await sleep(50)
      }
      await sleep(900)
      const onScreen = () =>
        page.evaluate(() => {
          const list = document.querySelector('[data-testid="unread-list"]').getBoundingClientRect()
          const seen = (el) => el.getBoundingClientRect().bottom > list.top + 5 && el.getBoundingClientRect().top < list.bottom - 5
          return [...document.querySelectorAll('[data-testid="unread-item"]')].filter(seen).map((el) => el.dataset.itemId)
        })
      const before = await onScreen()
      const scrolledPast = marked.length
      if (how === 'mark all fails') released = true
      else {
        await at('add-feed-button').first().click()
        await at('add-url').fill('https://new.invalid/feed')
        await at('add-button').click()
      }
      await sleep(how === 'mark all fails' ? 2000 : 7000)
      const late = marked.slice(scrolledPast)
      const stored = await db.collection('item-states').countDocuments({ user: user._id, readAt: { $ne: null } })
      saw[`${layout}, ${how}, ${size} unread`] = { scrolledPast, onScreen: before.length, markedWithoutScrolling: late.length, ofThoseOnScreen: late.filter((id) => before.includes(id)).length, storedAsRead: stored }
      page.removeAllListeners('request')
      await db.collection('subscriptions').deleteMany({ user: user._id, feed: extra })
      await page.goto(`${BASE}/reader`)
    }
    return [Object.values(saw).some((s) => s.markedWithoutScrolling > 0), saw]
  },
  async 'a reload lands while a marked article is open'() {
    let released = false
    await page.route('**/app-items/mark-all', async (route) => {
      while (!released) await sleep(30)
      await route.fulfill({ status: 500, json: {} })
    })
    await opens()
    await at('feed-row').first().click()
    await sleep(500)
    await at('mark-all-read').click()
    await at('feed-row-all').click()
    await sleep(700)
    await press('j', 'j', 'Enter', 'm')
    await sleep(500)
    const before = await open()
    released = true
    await sleep(1200)
    await press('ArrowRight')
    await sleep(400)
    const saw = { before, afterRight: await open(), next: await at('next-article').first().isDisabled(), rows: await rows() }
    return [saw.afterRight?.title === before?.title, saw]
  },
  async 'mark all over 5,000 articles'() {
    const extra = await bigFeed(5200)
    await fresh()
    const before = await serverUnread()
    await at('mark-all-read').click()
    await sleep(2500)
    const saw = { before, ...(await state()) }
    await db.collection('subscriptions').deleteMany({ user: user._id, feed: extra })
    return [saw.count !== saw.serverUnread, saw]
  },
}

async function fresh() {
  page.setDefaultTimeout(8000)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await db.collection('item-states').deleteMany({ user: user._id })
  await page.goto(`${BASE}/reader`)
  await page.evaluate(() => window.localStorage.clear())
  await page.goto(`${BASE}/reader`)
  await at('unread-item').first().waitFor()
  await sleep(500)
}

let broken = 0
for (const [name, run] of Object.entries(cases)) {
  if (only.length && !only.some((o) => name.includes(o))) continue
  const at0 = Date.now()
  await fresh()
  const [bad, saw] = await run().catch((error) => [true, { crashed: String(error).split('\n').slice(0, 3).join(' ') }])
  if (bad) broken += 1
  console.log(`${bad ? 'BROKEN' : 'ok    '} ${engine} ${name} (${((Date.now() - at0) / 1000).toFixed(1)}s): ${JSON.stringify(saw)}`)
}
await browser.close()
await cleanup()
await client.close()
process.exit(broken ? 1 : 0)
