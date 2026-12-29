// The findings of review 7: where the last fixes meet each other, and a dialog that is open without the focus.
// Usage, from the repo root: PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-53/repro/overlap-live.mjs [chromium|webkit] [part of a case name]
// READER_URL opens the reader on another server that uses the same database and secret, to compare two versions.
// Prints one line for each case. Exit 1 while any case is broken.
import { MongoClient } from 'mongodb'
import * as playwright from 'playwright'

import { onExitCleanupFixtures } from '../../../../scripts/_fixture-cleanup.mjs'
import { mongoUrl, requireLane } from '../../../../scripts/lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const READER = process.env.READER_URL ?? BASE
const engine = process.argv.includes('webkit') ? 'webkit' : 'chromium'
const only = process.argv.slice(2).find((a) => !['chromium', 'webkit'].includes(a))
const client = await new MongoClient(mongoUrl()).connect()
const db = client.db()
const tag = `overlap-live-${engine}-${process.pid}-${Date.now()}`
const cleanup = onExitCleanupFixtures({ feeds: new RegExp(tag), users: new RegExp(tag) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const api = async (path, body, token) => {
  const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) }
  return (await fetch(`${BASE}/api${path}`, { method: 'POST', headers, body: JSON.stringify(body) })).json()
}
const { token } = await api('/users/login', { email: 'matrix-admin@riverbed.test', password: 'matrix-admin-pw-1' })
const feeds = []
for (const f of [0, 1]) {
  const host = `${tag}-${f}.invalid`
  const feed = (await api('/feeds', { canonicalUrl: `${host}/f`, url: `https://${host}/f`, title: `Outlet ${f}` }, token)).doc.id
  const _id = (await db.collection('feeds').findOne({ canonicalUrl: `${host}/f` }))._id
  await db.collection('items').insertMany(
    Array.from({ length: 5 }, (_, i) => {
      const at = new Date(Date.now() - (f * 5 + i) * 60_000)
      return { feed: _id, guidHash: `${host}-${i}`, url: `https://${host}/${i}`, title: `Feed ${f} article ${i}`, summary: 'A short summary.', publishedAt: at, extractionStatus: 'none', createdAt: at, updatedAt: at }
    }),
  )
  feeds.push(feed)
}

const browser = await playwright[engine].launch()
const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 900 } })
// The dev server covers every page with its error box when a closed page drops a request.
await context.addInitScript(() => customElements.define('vite-error-overlay', class extends HTMLElement {}))
let page = await context.newPage()
page.setDefaultTimeout(15_000)
await db.collection('rateLimit').deleteMany({})
await db.collection('authOtpCounters').deleteMany({})
const email = `${tag}@riverbed.test`
await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
await page.fill('#email', email)
await page.click('button:text-is("Email me a code")')
await page.waitForSelector('input[inputmode="numeric"]')
let otp
for (let i = 0; i < 60 && !otp; i++) {
  const found = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
  otp = (found.messages ?? []).find((m) => /sign-in code/i.test(m.Subject))?.Subject.match(/code: (\d+)/)?.[1]
  if (!otp) await sleep(150)
}
await page.fill('input[inputmode="numeric"]', otp)
await page.click('button:text-is("Sign in")')
await page.waitForURL(`${BASE}/reader`)
for (const feed of feeds) await context.request.post(`${BASE}/api/subscriptions`, { data: { feed } })
const user = (await db.collection('users').findOne({ email }))._id

const at = (id) => page.getByTestId(id)
const press = async (...keys) => {
  for (const key of keys) {
    await page.keyboard.press(key)
    await sleep(120)
  }
}
const rows = () => at('unread-item').count()
const notices = () => page.locator('[data-sonner-toast]:not([data-removed="true"]) [data-title]').allTextContents()
const undo = () => page.locator('[data-sonner-toast] [data-button]', { hasText: 'Undo' }).first()
const refuse = (route) => route.fulfill({ status: 500, json: { ok: false } })
let marks = []
const look = async () => ({
  marks: marks.length,
  ...(await page.evaluate(() => ({
    selected: document.querySelector('[data-item-id][aria-selected="true"]')?.textContent.match(/Feed \d article \d/)?.[0] ?? null,
    articleOpen: Boolean(document.querySelector('[data-testid="article-sheet"]')),
    savePrompt: document.querySelector('[data-testid="why-input"]')?.value ?? null,
    address: document.querySelector('[data-testid="add-url"]')?.value ?? null,
    focusInDialog: Boolean(document.activeElement?.closest('[role="dialog"]')),
  }))),
})
const openDialog = async (address) => {
  await at('add-feed-button').first().click()
  await page.getByRole('dialog').waitFor()
  await at('add-url').fill(address)
}
/** An add that failed while an article was read, and a click on its "Try again". */
const retryOverArticle = async () => {
  await page.route('**/app-feeds/add', refuse)
  await press('j', 'j')
  await openDialog('https://new.invalid/feed')
  await at('add-button').click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await sleep(300)
  await press('Enter')
  await at('article-sheet').waitFor()
  await sleep(500)
  await page.locator('[data-sonner-toast] [data-button]', { hasText: 'Try again' }).first().click()
  await at('add-feed-dialog').waitFor()
  await sleep(700)
}

const cases = {
  async 'late counts take the notice away from an empty list'() {
    let counts = null
    let failing = false
    let held = false
    await page.route('**/app-reader/unread*', async (route) => {
      if (failing) return refuse(route)
      if (held && !new URL(route.request().url()).search) {
        const answer = await route.fetch()
        await new Promise((go) => (counts = go))
        return route.fulfill({ response: answer }).catch(() => {})
      }
      return route.continue()
    })
    await at('feed-row').nth(0).click()
    await sleep(500)
    await at('mark-all-read').click()
    await sleep(300)
    const button = await undo().elementHandle()
    await at('feed-row').last().click()
    await sleep(500)
    held = true
    await button.click()
    for (let i = 0; i < 40 && !counts; i++) await sleep(50)
    if (!counts) throw new Error('the counts were never asked for')
    failing = true
    await page.route('**/app-items/mark-all', refuse)
    await at('mark-all-read').click()
    await sleep(700)
    const before = await notices()
    counts()
    await sleep(5000)
    const saw = { before, after: await notices(), rows: await rows(), unreadOnServer: 10 - (await db.collection('item-states').countDocuments({ user, readAt: { $ne: null } })) }
    const had = saw.before.some((n) => /could not reload/.test(n))
    if (!had) throw new Error(`no notice to lose: ${JSON.stringify(saw)}`)
    return [saw.rows === 0 && saw.unreadOnServer > 0 && !saw.after.some((n) => /could not reload/.test(n)), saw]
  },
  async 'letters while the dialog makes a folder'() {
    await page.route('**/api/folders', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      await sleep(2500)
      await refuse(route)
    })
    await press('j', 'j')
    await openDialog('https://new.invalid/feed')
    await at('add-folder-select').selectOption({ label: '＋ New folder…' })
    await at('new-folder-name').fill('News')
    await at('add-button').focus()
    await press('Enter')
    const before = await look()
    await press('m', 'j')
    const after = await look()
    return [after.marks > 0 || after.selected !== before.selected, { before, after }]
  },
  async 'Try again over an open article, then Enter'() {
    await retryOverArticle()
    const before = await look()
    await press('Enter')
    await sleep(400)
    const after = await look()
    return [!before.focusInDialog || after.articleOpen, { before, after }]
  },
  async 'Try again over an open article, then an address'() {
    await retryOverArticle()
    await page.keyboard.type('https://blog.example/feed', { delay: 40 })
    await sleep(300)
    const saw = await look()
    return [saw.savePrompt !== null || saw.marks > 0, saw]
  },
  async 'Refresh while Page Down is held, River'() {
    const host = `${tag}-big-${Date.now()}.invalid`
    const feed = (await api('/feeds', { canonicalUrl: `${host}/f`, url: `https://${host}/f`, title: 'Big outlet' }, token)).doc.id
    const _id = (await db.collection('feeds').findOne({ canonicalUrl: `${host}/f` }))._id
    await db.collection('items').insertMany(
      Array.from({ length: 300 }, (_, i) => {
        const at = new Date(Date.now() - i * 60_000)
        return { feed: _id, guidHash: `${host}-${i}`, url: `https://${host}/${i}`, title: `Big article ${i}`, summary: 'A short summary. '.repeat((i % 5) * 4 + 1), publishedAt: at, extractionStatus: 'none', createdAt: at, updatedAt: at }
      }),
    )
    await context.request.post(`${BASE}/api/subscriptions`, { data: { feed } })
    await db.collection('users').updateOne({ _id: user }, { $set: { layout: 'grid', defaultMode: 'river' } })
    const saw = { runs: 5, marked: 0, neverShown: 0 }
    for (let n = 0; n < saw.runs; n++) {
      await db.collection('item-states').deleteMany({ user })
      await page.goto(`${READER}/reader`, { waitUntil: 'load' })
      await at('unread-item').first().waitFor()
      await sleep(1000)
      marks = []
      await page.evaluate(() => {
        const shown = new Set()
        window.shown = () => [...shown]
        const look = () => {
          const list = document.querySelector('[data-testid="unread-list"]')
          if (!list) return
          const { top, bottom } = list.getBoundingClientRect()
          for (const el of list.querySelectorAll('[data-testid="unread-item"]')) {
            const box = el.getBoundingClientRect()
            if (box.bottom > top && box.top < bottom) shown.add(el.dataset.itemId)
          }
        }
        const clock = document.body.appendChild(document.createElement('div'))
        clock.style.cssText = 'position:fixed;height:1px;width:1px;visibility:hidden'
        new ResizeObserver(look).observe(clock)
        const tick = () => {
          clock.style.width = clock.style.width === '1px' ? '2px' : '1px'
          requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
        document.querySelector('[data-testid="unread-list"]').focus({ preventScroll: true })
      })
      await sleep(100)
      const refresh = sleep(250).then(() => page.evaluate(() => document.querySelector('[data-testid="refresh-scope"]').click()))
      for (let i = 0; i < 24; i++) {
        await page.keyboard.down('PageDown')
        await sleep(33)
      }
      await page.keyboard.up('PageDown')
      await refresh
      await sleep(1000)
      const shown = new Set(await page.evaluate(() => window.shown()))
      const ids = [...new Set(marks.map((m) => JSON.parse(m).itemId))]
      saw.marked += ids.length
      saw.neverShown += ids.filter((id) => !shown.has(id)).length
    }
    return [saw.neverShown > 0, saw]
  },
}

let broken = 0
for (const [name, run] of Object.entries(cases)) {
  if (only && !name.includes(only)) continue
  await page.close()
  page = await context.newPage()
  page.setDefaultTimeout(15_000)
  marks = []
  page.on('request', (r) => r.url().endsWith('/app-items/mark') && marks.push(r.postData()))
  await db.collection('item-states').deleteMany({ user })
  await db.collection('users').updateOne({ _id: user }, { $set: { layout: 'list', defaultMode: 'triage' } })
  await page.goto(`${READER}/reader`, { waitUntil: 'load' })
  await at('unread-item').first().waitFor()
  await sleep(1000)
  const [bad, saw] = await run().catch((error) => [true, { crashed: String(error).slice(0, 300) }])
  if (bad) broken += 1
  console.log(`${bad ? 'BROKEN' : 'ok    '} ${engine} ${name}: ${JSON.stringify(saw)}`)
}
await browser.close()
await cleanup()
await client.close()
process.exit(broken ? 1 : 0)
