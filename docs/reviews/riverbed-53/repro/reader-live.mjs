// The findings of this review, against this worktree's running app and its real database.
// Usage, from the repo root: PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-53/repro/reader-live.mjs [chromium|webkit] [case ...]
// Prints one line per case. Exit 1 while any chosen case is broken, 0 once all of them are fixed.
import { MongoClient } from 'mongodb'
import * as playwright from 'playwright'

import { onExitCleanupFixtures } from '../../../../scripts/_fixture-cleanup.mjs'
import { mongoUrl, requireLane } from '../../../../scripts/lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const [first, ...rest] = process.argv.slice(2)
const engine = first === 'webkit' ? 'webkit' : 'chromium'
const only = ['chromium', 'webkit'].includes(first) ? rest : [first, ...rest].filter(Boolean)
const client = await new MongoClient(mongoUrl()).connect()
const db = client.db()
const tag = `reader-live-${engine}-${Date.now()}`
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
for (const f of [0, 1]) {
  const host = `${tag}-${f}.invalid`
  const feed = (await api('/feeds', { canonicalUrl: `${host}/f`, url: `https://${host}/f`, title: `Outlet ${f}` }, token)).doc.id
  for (let i = 0; i < 5; i++) {
    const publishedAt = new Date(Date.UTC(2026, 0, 20 - f * 5 - i)).toISOString()
    await api('/items', { feed, guidHash: `${tag}-${f}-${i}`, title: `Feed ${f} article ${i}`, url: `https://${host}/${i}`, publishedAt }, token)
  }
  feeds.push(feed)
}

const browser = await playwright[engine].launch()
const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 900 } })
const page = await context.newPage()
page.setDefaultTimeout(8000)
const at = (id) => page.getByTestId(id)
const email = `${tag}@riverbed.test`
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
for (const feed of feeds) await context.request.post(`${BASE}/api/subscriptions`, { data: { feed } })
const user = await db.collection('users').findOne({ email })

const press = async (...keys) => {
  for (const key of keys) {
    await page.keyboard.press(key)
    await sleep(150)
  }
}
const selected = () => page.evaluate(() => document.querySelector('[data-item-id][aria-selected="true"]')?.textContent.match(/Feed \d article \d/)?.[0] ?? null)
const openTitle = () => page.evaluate(() => document.querySelector('[data-testid="article-sheet"]')?.textContent.match(/Feed \d article \d/)?.[0] ?? null)
const rows = () => at('unread-item').count()
const count = async () => ((await at('all-unread-count').count()) ? Number(await at('all-unread-count').textContent()) : 0)
const notices = () => page.locator('[data-sonner-toast]:not([data-removed="true"]) [data-title]').allTextContents()
const serverUnread = async () => (await (await context.request.get(`${BASE}/app-reader/unread`)).json()).totalUnread
const markAll = async () => {
  await at('mark-all-read').click()
  await sleep(100)
}
const failMarkAll = () => page.route('**/app-items/mark-all', (route) => route.fulfill({ status: 500, json: { ok: false } }))
/** Answers list reads one by one. Each entry gets the route and says what to do; past the end they go through. */
const listReads = async (...answers) => {
  await page.route('**/app-reader/unread*', async (route) => (answers.length ? answers.shift()(route) : route.continue()))
}
const refuse = (route) => route.fulfill({ status: 500, json: {} })
const pass = (route) => route.continue()
/** Reads the real answer now and delivers it, or a refusal, when let go. */
const held = (deliver) => {
  let letGo
  const gate = new Promise((r) => (letGo = r))
  const answer = async (route) => {
    const response = await route.fetch()
    await gate
    await (deliver === 'refuse' ? refuse(route) : route.fulfill({ response }))
  }
  return { answer, letGo }
}
const readThree = async () => {
  for (let i = 0; i < 3; i++) await press('j', 'm')
  await sleep(400)
}
const NOW_SHOWS = /now shows what is still unread/
const NOT_RELOADED = /could not reload/

const cases = {
  async 'arrow after a click'() {
    const saw = {}
    for (const id of ['feed-row', 'feed-row-all', 'layout-grid', 'layout-list', 'sidebar-toggle', 'nav-recently-read']) {
      await fresh()
      if (id === 'nav-recently-read') await readThree()
      await at(id).first().click()
      await sleep(500)
      await press('ArrowRight')
      saw[id] = await selected()
    }
    return [Object.values(saw).includes(null), saw]
  },
  async 'reload overtaken by a read that fails'() {
    const slow = held()
    await at('feed-row').first().click()
    await sleep(500)
    await failMarkAll()
    await listReads(slow.answer, refuse)
    await markAll()
    await at('feed-row-all').click()
    await sleep(300)
    slow.letGo()
    await sleep(700)
    const saw = { rows: await rows(), serverUnread: await serverUnread(), notices: await notices() }
    return [saw.rows === 0 && saw.notices.some((n) => NOW_SHOWS.test(n)), saw]
  },
  async 'late counts undo a mark'() {
    const slow = held()
    await at('feed-row').first().click()
    await sleep(500)
    await failMarkAll()
    await listReads(pass, slow.answer)
    await markAll()
    await at('unread-item').first().waitFor()
    await press('j', 'm')
    await sleep(500)
    slow.letGo()
    await sleep(500)
    const saw = { count: await count(), serverUnread: await serverUnread() }
    return [saw.count !== saw.serverUnread, saw]
  },
  async 'failure notice over a list that did load'() {
    const slow = held('refuse')
    await at('feed-row').first().click()
    await sleep(500)
    await failMarkAll()
    await listReads(slow.answer)
    await markAll()
    await at('feed-row-all').click()
    await at('unread-item').first().waitFor()
    slow.letGo()
    await sleep(7000)
    const saw = { rows: await rows(), count: await count(), serverUnread: await serverUnread(), notices: await notices() }
    return [saw.rows === 10 && saw.notices.some((n) => NOT_RELOADED.test(n)), saw]
  },
  async 'counts fail after a newer read brought them'() {
    const slow = held('refuse')
    await at('feed-row').first().click()
    await sleep(500)
    await failMarkAll()
    await listReads(pass, slow.answer)
    await markAll()
    await at('unread-item').first().waitFor()
    await at('feed-row-all').click()
    await sleep(500)
    slow.letGo()
    await sleep(7000)
    const saw = { rows: await rows(), count: await count(), serverUnread: await serverUnread(), notices: await notices() }
    return [saw.rows === 10 && saw.notices.some((n) => NOT_RELOADED.test(n)), saw]
  },
  async 'failure notice stays after a later read works'() {
    await failMarkAll()
    await listReads(refuse)
    await markAll()
    await sleep(400)
    await at('refresh-scope').click()
    await sleep(7000)
    const saw = { rows: await rows(), count: await count(), serverUnread: await serverUnread(), notices: await notices() }
    return [saw.rows === 10 && saw.notices.some((n) => NOT_RELOADED.test(n)), saw]
  },
  async 'only the counts fail'() {
    await at('feed-row').first().click()
    await sleep(500)
    await failMarkAll()
    await listReads(pass, refuse)
    await markAll()
    await sleep(700)
    const saw = { rows: await rows(), count: await count(), notices: await notices() }
    return [saw.rows === 5 && saw.notices.some((n) => /the list could not reload/.test(n)), saw]
  },
  async 'a letter typed in an open menu or dialog'() {
    const saw = {}
    for (const place of ['menu', 'dialog']) {
      await fresh()
      await press('j')
      const before = await serverUnread()
      if (place === 'menu') {
        await at('feed-row').first().hover()
        await at('feed-row-menu-trigger').first().click()
        await sleep(300)
        await press('ArrowDown', 'm')
      } else {
        await at('add-feed-button').first().click()
        await sleep(400)
        await at('tab-url').focus()
        await press('m')
      }
      await sleep(600)
      saw[place] = { before, after: await serverUnread() }
    }
    return [Object.values(saw).some((s) => s.after !== s.before), saw]
  },
  async 'a late mark unread turns the page'() {
    await readThree()
    await at('nav-recently-read').click()
    await at('history-item').first().waitFor()
    await at('history-item').first().click()
    await sleep(500)
    let letGo
    const gate = new Promise((r) => (letGo = r))
    await page.route('**/app-items/**', async (route) => {
      if (!route.request().url().endsWith('/open')) await gate
      await route.continue()
    })
    await press('m', 'Escape')
    await sleep(400)
    const closed = (await openTitle()) === null
    letGo()
    await sleep(1000)
    const saw = { closed, openedByItself: await openTitle() }
    return [closed && saw.openedByItself !== null, saw]
  },
  async 'counts after Undo in one feed'() {
    await at('feed-row').first().click()
    await sleep(500)
    await markAll()
    await page.locator('[data-sonner-toast] [data-button]').first().click()
    await sleep(1500)
    const saw = { rows: await rows(), count: await count(), serverUnread: await serverUnread(), notices: await notices() }
    return [saw.count !== saw.serverUnread, saw]
  },
}

async function fresh() {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await db.collection('item-states').deleteMany({ user: user._id })
  await page.evaluate(() => window.localStorage.clear())
  await page.goto(`${BASE}/reader`)
  await at('unread-item').first().waitFor()
  await at('passkey-prompt').waitFor()
  await sleep(200)
}

let broken = 0
for (const [name, run] of Object.entries(cases)) {
  if (only.length && !only.some((o) => name.includes(o))) continue
  await fresh()
  const [bad, saw] = await run().catch((error) => [true, { crashed: String(error).split('\n')[0] }])
  if (bad) broken += 1
  console.log(`${bad ? 'BROKEN' : 'ok    '} ${name}: ${JSON.stringify(saw)}`)
}
await browser.close()
await cleanup()
await client.close()
process.exit(broken ? 1 : 0)
