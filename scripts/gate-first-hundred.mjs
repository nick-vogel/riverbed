// The page carries the first 100 articles, and the full list follows (riverbed#125). In a
// browser, against a real server and a real Mongo, with more than 500 unread.
//
//   1. The page has 100 articles for All, for a feed and for a folder, and the counts of
//      the full list.
//   2. The second read is answered and then held back while the reader scrolls, marks one
//      read by hand and moves the selection. When it lands, the list is complete, and the
//      screen, the selection, the read marks and the counts are what they were.
//   3. The second read fails, twice. Nothing leaves the screen, and the list completes
//      without a reload of the page.
//   4. Next stops at article 100 while the read is held, and goes on once it landed.
//   5. A refresh before the read lands finds nothing new.
//
// `readerKeepRead.test.tsx` holds the races one mark at a time, and `readerAnswer.test.ts`
// the rule behind them.
//
// WHAT THIS CANNOT OBSERVE. A finger on a phone: iOS can throw a scroll position away while
// the list glides. In 2 the page writes none, which is what makes it not matter there.
import { MongoClient, ObjectId } from 'mongodb'
import { chromium } from 'playwright'

import { cleanupFixtures } from './_fixture-cleanup.mjs'
import { assert, clearLoginLimits, failures, gateSetup, sleep } from './lib/gate-setup.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { precondition } from './lib/precondition.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const { api, adminLogin, signInToReader } = gateSetup({ base: BASE, mailpit: MAILPIT })
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

const RUN = `gate-first-hundred-${Date.now()}`
const PAGE = 100
/** Articles in the feed inside a folder, and in the one outside it. The first feed's are the newer ones. */
const FILED = 540
const LOOSE = 120
const ALL = FILED + LOOSE
const RIVER = 500

let token = await adminLogin(ADMIN)
if (!token) token = (await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })).json?.token
precondition(Boolean(token), 'the fixture admin can sign in')
await clearLoginLimits(mongoUrl())

const mongo = new MongoClient(mongoUrl())
await mongo.connect()

const seedFeed = async (name, count, daysBack) => {
  const host = `${RUN}-${name}.invalid`
  const made = await api('POST', '/feeds', { token, body: { canonicalUrl: `${host}/f`, url: `https://${host}/f`, title: `${name} feed` } })
  const id = made.json?.doc?.id
  precondition(Boolean(id), `the ${name} feed was created`)
  const newest = Date.now() - daysBack * 86_400_000
  await mongo
    .db()
    .collection('items')
    .insertMany(
      Array.from({ length: count }, (_, i) => {
        const at = new Date(newest - i * 60_000)
        const title = `${name} article ${String(i + 1).padStart(3, '0')}`
        return {
          feed: new ObjectId(String(id)),
          guidHash: `${RUN}-${name}-${i}`,
          title,
          url: `https://${host}/${i}`,
          summary: `Fixture prose. ${'It runs on for a while. '.repeat((i * 5) % 7)}`,
          publishedAt: at,
          createdAt: at,
          updatedAt: at,
          extractionStatus: 'none',
        }
      }),
    )
  return String(id)
}
const TITLE = /(?:filed|loose) article \d{3}/g

const runLayout = async (layout, browser, filed, loose) => {
  const say = (what) => `${layout}: ${what}`
  // The service worker sends every request again from its own thread, past the route below.
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
  const page = await ctx.newPage()
  page.setDefaultTimeout(15_000)
  await page.addInitScript(() => {
    window.__writes = []
    const { get, set } = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
    Object.defineProperty(Element.prototype, 'scrollTop', {
      configurable: true,
      get,
      set(value) {
        if (this.dataset?.testid === 'unread-list') window.__writes.push(value)
        set.call(this, value)
      },
    })
  })

  const email = `${RUN}-${layout}@riverbed.test`
  await signInToReader(page, email)
  const post = async (path, data) => {
    const res = await ctx.request.post(`${BASE}/api${path}`, { data })
    precondition(res.ok(), say(`${path} created a fixture`))
    return String((await res.json()).doc.id)
  }
  const user = String((await (await ctx.request.get(`${BASE}/api/users/me`)).json()).user.id)
  const folder = await post('/folders', { name: `Folder ${layout}`, user })
  await post('/subscriptions', { feed: filed, folder })
  await post('/subscriptions', { feed: loose })
  const prefs = await ctx.request.patch(`${BASE}/api/users/${user}`, { data: { layout, density: 'comfortable', defaultMode: 'river' } })
  precondition(prefs.ok(), say('the layout and the mode were saved'))

  // ── 1. What the page carries ─────────────────────────────────────────────────────────
  for (const [scope, query, first] of [
    ['All', '', 'filed article 001'],
    ['a feed', `?feed=${loose}`, 'loose article 001'],
    ['a folder', `?folder=${folder}`, 'filed article 001'],
  ]) {
    const html = await (await ctx.request.get(`${BASE}/reader${query}`)).text()
    const titles = new Set(html.match(TITLE))
    assert(titles.size === PAGE && titles.has(first), say(`the page for ${scope} carries its first ${PAGE} articles`), `${titles.size} found`)
  }

  // `hold` lets the server answer each read at once, and keeps the answers from the page.
  // Every one of them: a development build runs the mount effect twice.
  let plan = 'pass'
  let failed = 0
  let held = []
  await page.route('**/app-reader/unread*', async (route) => {
    if (plan === 'pass') return route.continue()
    if (plan === 'fail') {
      failed += 1
      return route.fulfill({ status: 502, body: 'no' })
    }
    held.push({ route, response: await route.fetch() })
  })
  const release = async () => {
    plan = 'pass'
    for (const { route, response } of held.splice(0)) await route.fulfill({ response })
    await sleep(400)
  }
  const marks = new Set()
  page.on('request', (r) => {
    if (r.url().includes('/app-items/mark') && r.method() === 'POST') marks.add(r.postDataJSON()?.itemId)
  })
  const open = async (next) => {
    plan = next
    held = []
    failed = 0
    await page.goto(`${BASE}/reader`, { waitUntil: 'load' })
    await page.locator('[data-testid="unread-item"]').first().waitFor()
    const sent = () => (next === 'hold' ? held.length : failed) > 0
    for (let i = 0; i < 100 && !sent(); i += 1) await sleep(50)
    precondition(sent(), say('the second read was sent'))
    await sleep(300)
  }

  const look = () =>
    page.evaluate((isList) => {
      const list = document.querySelector('[data-testid="unread-list"]')
      const box = list.getBoundingClientRect()
      const rows = [...list.querySelectorAll('[data-testid="unread-item"]')].map((el) => {
        const r = el.getBoundingClientRect()
        const content = el.querySelector('[data-swipe-surface] [role="gridcell"]') ?? el
        return {
          title: el.textContent.match(/(?:filed|loose) article \d{3}/)?.[0],
          top: Math.round(r.top - box.top),
          bottom: Math.round(r.bottom - box.top),
          read: Number(getComputedStyle(content).opacity) < 1,
          selected: el.getAttribute('aria-selected') === 'true',
          height: r.height,
        }
      })
      return {
        shown: rows.filter((r) => r.bottom > 0 && r.top < box.height),
        read: rows.filter((r) => r.read).map((r) => r.title),
        titles: rows.map((r) => r.title),
        scrollTop: Math.round(list.scrollTop),
        count: document.querySelector('[data-testid="all-unread-count"]').textContent,
        // The list renders only the rows near the screen, so its length comes from its height.
        length: isList ? Math.round(list.firstElementChild.getBoundingClientRect().height / rows[0].height) : rows.length,
      }
    }, layout === 'list')
  const screenOf = ({ shown, read, scrollTop, count }) => JSON.stringify({ shown, read, scrollTop, count })
  const wheel = async (by) => {
    const box = await page.locator('[data-testid="unread-list"]').boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    for (let done = 0; done < by; done += 300) {
      await page.mouse.wheel(0, 300)
      await sleep(120)
    }
    await sleep(500)
  }

  // ── 2. The full list lands under a reader who is at work ─────────────────────────────
  await open('hold')
  const start = await look()
  assert(start.length === PAGE, say(`the list has ${PAGE} articles while the second read is held`), `${start.length}`)
  assert(start.count === String(ALL), say('the count beside All is the full one'), start.count)
  await wheel(900)
  const byHand = (await look()).shown.find((r) => r.top > 150 && !r.read)
  precondition(Boolean(byHand), say('an unread article is on the screen'))
  const row = page.locator('[data-testid="unread-item"]', { hasText: byHand.title })
  await row.getByTestId('mark-read').click()
  await sleep(500)
  const working = await look()
  assert(!working.titles.includes(byHand.title), say('the article marked by hand left the list'))
  precondition(working.read.length >= 2, say('articles were read by scrolling'))
  precondition(Number(working.count) === ALL - marks.size, say(`each of ${marks.size} read articles was counted off`))
  const selected = working.shown.find((r) => r.selected)
  precondition(Boolean(selected), say('an article is selected'))
  await page.evaluate(() => void (window.__writes = []))
  await release()
  const landed = await look()
  assert(landed.length >= RIVER - 1, say('the list is complete once the read lands'), `${landed.length}`)
  assert(screenOf(landed) === screenOf(working), say('the screen, the position, the selection, the read marks and the counts did not move'))
  assert(!landed.titles.includes(byHand.title), say('the article marked by hand did not come back'))
  const writes = await page.evaluate(() => window.__writes)
  assert(writes.length === 0, say('the page wrote no scroll position'), JSON.stringify(writes))

  // ── 3. The second read fails, and comes later ────────────────────────────────────────
  await open('fail')
  await wheel(300)
  await page.evaluate(() => void (window.__sameDocument = true))
  const before = await look()
  for (let i = 0; i < 100 && failed < 2; i += 1) await sleep(50)
  assert(failed >= 2, say('a failed read is tried again'), `${failed} failures`)
  await sleep(200)
  const after = await look()
  assert(after.length === before.length && screenOf(after) === screenOf(before), say('a failed read takes nothing off the screen'))
  plan = 'pass'
  let healed = after
  for (let i = 0; i < 100 && healed.length <= PAGE; i += 1) {
    await sleep(100)
    healed = await look()
  }
  assert(healed.length >= RIVER, say('the list completes on its own once the server answers'), `${healed.length}`)
  assert(screenOf(healed) === screenOf(before), say('the screen is what it was before the failures'))
  assert(await page.evaluate(() => window.__sameDocument === true), say('the page was not loaded again'))

  if (layout === 'list') {
    // ── 4. Next, past the last article the page had ────────────────────────────────────
    await page.click('[data-testid="mode-triage"]')
    await sleep(500)
    await open('hold')
    await page.evaluate(() => document.querySelector('[data-testid="unread-list"]').scrollTo({ top: 1e6 }))
    await sleep(300)
    const last = (await look()).titles.at(-1)
    await page.locator('[data-testid="unread-item"]', { hasText: last }).getByText(last).click()
    const sheet = page.getByRole('dialog')
    await sheet.getByText(last).first().waitFor()
    assert(await sheet.getByTestId('next-article').isDisabled(), say(`Next stops at article ${PAGE} while the read is held`))
    await release()
    assert(await sheet.getByText(last).first().isVisible(), say('the open article stays open when the list lands'))
    assert(await sheet.getByTestId('next-article').isEnabled(), say('Next goes on once the list is complete'))
    await sheet.getByTestId('next-article').click()
    const next = last.replace(/\d{3}$/, (n) => String(Number(n) + 1).padStart(3, '0'))
    const shown = await sheet.getByText(next).first().waitFor({ timeout: 5_000 }).then(() => true, () => false)
    assert(shown, say('Next opens the article after it'), next)

    // ── 5. A refresh that overtakes the second read ────────────────────────────────────
    await open('hold')
    plan = 'pass'
    await page.click('[data-testid="refresh-scope"]')
    const toast = page.locator('[data-sonner-toast].riverbed-read-toast[data-type="success"]')
    await toast.waitFor()
    const text = (await toast.innerText()).trim()
    assert(text === 'Nothing new', say('a refresh with no new article says so'), text)
    await release()
    const refreshed = await look()
    assert(refreshed.length >= RIVER, say('the overtaken read does not shorten the list'), `${refreshed.length}`)
  }
  await ctx.close()
}

// Two browsers, because Chromium slows the timers of a page that is not in front.
const inBrowser = async (layout, filed, loose) => {
  const browser = await chromium.launch({ headless: true })
  try {
    await runLayout(layout, browser, filed, loose)
  } finally {
    await browser.close()
  }
}
try {
  const filed = await seedFeed('filed', FILED, 1)
  const loose = await seedFeed('loose', LOOSE, 10)
  const runs = await Promise.allSettled(['list', 'grid'].map((layout) => inBrowser(layout, filed, loose)))
  for (const run of runs) if (run.status === 'rejected') throw run.reason
} finally {
  await mongo.close()
  await cleanupFixtures({ feeds: new RegExp(RUN), users: new RegExp(RUN) })
}
console.log(failures === 0 ? 'gate-first-hundred: all assertions passed' : `gate-first-hundred: ${failures} failure(s)`)
