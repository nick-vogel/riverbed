// The findings of re-check 2, against this worktree's running app and its real database.
// Usage, from the repo root: PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-53/repro/recheck-live.mjs [chromium|webkit] [case ...]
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
const tag = `recheck-live-${engine}-${Date.now()}`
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
const notices = () => page.locator('[data-sonner-toast]:not([data-removed="true"]) [data-title]').allTextContents()
const readThree = async () => {
  for (let i = 0; i < 3; i++) await press('j', 'm')
  await sleep(400)
}
const failMarkAll = () => page.route('**/app-items/mark-all', (route) => route.fulfill({ status: 500, json: { ok: false } }))
const slowReads = (ms) =>
  page.route('**/app-reader/unread*', async (route) => {
    await sleep(ms)
    await route.continue().catch(() => {})
  })
const openDialog = async () => {
  await at('add-feed-button').first().click()
  await page.getByRole('dialog').waitFor()
}
/** An add that the server is still working on, so the page reads the list every two seconds. */
const addFeedSlowly = async () => {
  await page.route('**/app-feeds/add', (route) => route.fulfill({ json: { ok: true, addId: 'pending' } }))
  await page.route('**/api/feed-adds/pending', (route) => route.fulfill({ json: { status: 'running' } }))
  await openDialog()
  await page.getByRole('textbox', { name: 'Feed or site URL' }).fill('https://new.invalid/feed')
  await page.getByRole('button', { name: 'Subscribe' }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
}
/** Every notice shown until one matches, with the wait and whether the list had rows by then. */
const watch = async (until, ms) => {
  const from = Date.now()
  const seen = []
  let rowsAfter = null
  while (Date.now() - from < ms) {
    if (rowsAfter === null && (await rows())) rowsAfter = Date.now() - from
    for (const n of await notices()) if (!seen.includes(n)) seen.push(n)
    if (seen.some((n) => until.test(n))) break
    await sleep(50)
  }
  return { rowsAfter, endedAfter: Date.now() - from, rows: await rows(), seen }
}

const cases = {
  async 'Undo while a feed is added'() {
    await at('feed-row').first().click()
    await sleep(500)
    await addFeedSlowly()
    await slowReads(1500)
    await at('mark-all-read').click()
    await page.locator('[data-sonner-toast] [data-button]').first().click()
    const saw = await watch(/^Restored/, 14_000)
    return [saw.rows === 5 && !saw.seen.includes('Restored'), saw]
  },
  async 'Refresh during the reload'() {
    await at('feed-row').first().click()
    await sleep(500)
    await failMarkAll()
    await slowReads(600)
    await at('mark-all-read').click()
    await sleep(300)
    await at('refresh-scope').click()
    const saw = await watch(/now shows what is still unread/, 6000)
    return [!saw.seen.some((n) => /new item|Nothing new/.test(n)), saw]
  },
  async 'an arrow in the Add feed dialog'() {
    await press('j')
    const before = await selected()
    await openDialog()
    await page.getByRole('button', { name: 'Cancel' }).focus()
    await press('ArrowRight')
    const saw = { before, after: await selected(), focusInDialog: await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))) }
    return [saw.before !== saw.after, saw]
  },
  async 'focus after an arrow on a clicked button'() {
    const saw = {}
    for (const place of ['list', 'grid', 'recently-read']) {
      await fresh()
      if (place === 'grid') await at('layout-grid').click()
      if (place === 'recently-read') await readThree()
      await at(place === 'recently-read' ? 'nav-recently-read' : 'feed-row').first().click()
      await sleep(600)
      const focus = () =>
        page.evaluate(() => {
          const el = document.activeElement
          const pointed = el.getAttribute('aria-activedescendant')
          return [el.dataset.testid ?? el.tagName, el.getAttribute('role'), pointed && Boolean(document.getElementById(pointed)), getComputedStyle(el).outlineStyle].join(' ')
        })
      const clicked = await focus()
      await press('ArrowRight', 'ArrowRight')
      const picked = await selected()
      const list = await focus()
      await press('Enter')
      await sleep(500)
      saw[place] = { clicked, list, picked, opened: await openTitle() }
    }
    return [Object.values(saw).some((s) => !s.picked || s.opened !== s.picked), saw]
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
