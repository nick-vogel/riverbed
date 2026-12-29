// Cards on screen that move above it because the page changes shape: a wider window, a turned phone,
// or grid to list. Nothing scrolls after the change, so River must mark nothing. 300 unread, no reload.
// Usage, from the repo root: PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-53/repro/reflow-live.mjs [chromium|webkit] [part of a case name]
// BEFORE=1 takes commit 95b181f out of the page as the browser loads it. FIXED=1 puts in the change that review 4 recommends.
// The case 'reloads while scrolling' is a count, not a verdict, and runs only when named: articles scrolled past in the list layout, 900 unread, that were never marked.
// Prints one line for each case. Exit 1 while any chosen case is broken.
import { MongoClient } from 'mongodb'
import * as playwright from 'playwright'

import { onExitCleanupFixtures } from '../../../../scripts/_fixture-cleanup.mjs'
import { mongoUrl, requireLane } from '../../../../scripts/lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const engine = process.argv.includes('webkit') ? 'webkit' : 'chromium'
const only = process.argv.slice(2).filter((a) => !['chromium', 'webkit'].includes(a))
const client = await new MongoClient(mongoUrl()).connect()
const db = client.db()
const tag = `reflow-live-${engine}-${process.pid}-${Date.now()}`
const cleanup = onExitCleanupFixtures({ feeds: new RegExp(tag), users: new RegExp(tag) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const api = async (path, body, token) => {
  const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) }
  return (await fetch(`${BASE}/api${path}`, { method: 'POST', headers, body: JSON.stringify(body) })).json()
}
const { token } = await api('/users/login', { email: 'matrix-admin@riverbed.test', password: 'matrix-admin-pw-1' })
const makeFeed = async (size) => {
  const host = `${tag}-${size}.invalid`
  const feed = (await api('/feeds', { canonicalUrl: `${host}/f`, url: `https://${host}/f`, title: 'Outlet' }, token)).doc.id
  const _id = (await db.collection('feeds').findOne({ canonicalUrl: `${host}/f` }))._id
  await db.collection('items').insertMany(
    Array.from({ length: size }, (_, i) => {
      const at = new Date(Date.now() - i * 60_000)
      return { feed: _id, guidHash: `${host}-${i}`, url: `https://${host}/${i}`, title: `Article ${i} ${'long words here '.repeat(i % 9)}`, summary: 'A short summary. '.repeat((i % 5) * 4 + 1), publishedAt: at, extractionStatus: 'none', createdAt: at, updatedAt: at }
    }),
  )
  return feed
}

const swap = (body, from, to) => {
  if (!from.test(body)) throw new Error(`the page no longer holds ${from}`)
  return body.replace(from, () => to)
}
const before = (body) =>
  [
    [/setListReads\(\(n\) => n \+ 1\);/, ''],
    [/useIsomorphicLayoutEffect\(\(\) => \{(?=\s*if \(!scrollRef\.current\) return;)/, 'useEffect(() => {'],
    [/if \(box\.bottom > screenBox\.top && box\.top < screenBox\.bottom\) wasVisibleRef\.current\.set\([^;]*;/, ''],
  ].reduce((b, [from, to]) => swap(b, from, to), body)
const fixed = (body) =>
  [
    [/const observer = new IntersectionObserver\(\(entries\) => \{\s*if \(observerRef\.current !== observer\) return;/, 'const report = (entries) => {'],
    [/\}, \{\s*root: scrollRef\.current,\s*threshold: 0\s*\}\);\s*observerRef\.current = observer;/, `};
      const observer = new IntersectionObserver((entries) => { if (observerRef.current === observer) report(entries) }, { root: scrollRef.current, threshold: 0 });
      observerRef.current = observer;`],
    [/const screenBox = scrollRef\.current\.getBoundingClientRect\(\);[\s\S]*?return \(\) => \{\s*observer\.disconnect\(\);/, `const list = scrollRef.current;
      const recordOnScreen = () => {
        wasVisibleRef.current.clear();
        const screenBox = list.getBoundingClientRect();
        list.querySelectorAll('[data-item-id]').forEach((el) => {
          const box = el.getBoundingClientRect();
          if (box.bottom > screenBox.top && box.top < screenBox.bottom) wasVisibleRef.current.set(el.dataset.itemId, true);
        });
      };
      recordOnScreen();
      list.querySelectorAll('[data-item-id]').forEach((el) => observer.observe(el));
      const content = list.firstElementChild;
      const sizeOf = () => content?.offsetWidth + ' ' + content?.offsetHeight;
      let size = sizeOf();
      const resized = new ResizeObserver(() => {
        if (sizeOf() === size) return;
        size = sizeOf();
        report(observer.takeRecords());
        recordOnScreen();
      });
      if (content) resized.observe(content);
      return () => { resized.disconnect(); observer.disconnect();`],
  ].reduce((b, [from, to]) => swap(b, from, to), body)
const change = process.env.BEFORE ? before : process.env.FIXED ? fixed : null

const browser = await playwright[engine].launch()
/** One at a time: the sign-in limit counts every request from this machine. */
let turn = Promise.resolve()
const signIn = (...args) => {
  const mine = turn.then(() => signInNow(...args))
  turn = mine.catch(() => {})
  return mine
}
const signInNow = async (email, [width, height], feed, layout = 'grid') => {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width, height } })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await db.collection('rateLimit').deleteMany({})
  await db.collection('authOtpCounters').deleteMany({})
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
  await page.waitForLoadState('networkidle')
  await context.request.post(`${BASE}/api/subscriptions`, { data: { feed } })
  await db.collection('users').updateOne({ email }, { $set: { layout, defaultMode: 'river' } })
  if (change) {
    await page.route(/\/reader\.tsx/, async (route) => {
      const answer = await route.fetch()
      const body = await answer.text()
      await route.fulfill({ response: answer, body: body.includes('wasVisibleRef') ? change(body) : body })
    })
  }
  await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await page.getByTestId('unread-item').first().waitFor()
  await sleep(500)
  return { context, page }
}

const cases = {
  'window from 700 to 1280 wide': { from: [700, 900], to: [1280, 900], scroll: 1500 },
  'window from 1100 to 1280 wide': { from: [1100, 900], to: [1280, 900], scroll: 1500 },
  'phone turned on its side': { from: [390, 844], to: [844, 390], scroll: 1500 },
  'grid to list on a phone': { from: [390, 844], scroll: 1000 },
  'grid to list on a tablet': { from: [768, 1024], scroll: 1000 },
}
const run = async ({ from, to, scroll }, n) => {
  const feed = await feedOf300
  const email = `${tag}-${n}@riverbed.test`
  const { context, page } = await signIn(email, from, feed)
  const marked = []
  page.on('request', (r) => r.url().endsWith('/app-items/mark') && marked.push(JSON.parse(r.postData()).itemId))
  await page.evaluate(async (left) => {
    const list = document.querySelector('[data-testid="unread-list"]')
    for (; left > 0; left -= 25) {
      list.scrollTop += 25
      await new Promise((r) => requestAnimationFrame(r))
    }
  }, scroll)
  await sleep(600)
  const onScreen = await page.evaluate(() => {
    const list = document.querySelector('[data-testid="unread-list"]')
    const { top, bottom } = list.getBoundingClientRect()
    const shown = (el) => el.getBoundingClientRect().bottom > top && el.getBoundingClientRect().top < bottom
    return [...list.querySelectorAll('[data-testid="unread-item"]')].filter(shown).map((el) => el.dataset.itemId)
  })
  const passed = marked.length
  if (to) await page.setViewportSize({ width: to[0], height: to[1] })
  else await page.getByTestId('layout-list').first().click()
  await sleep(1200)
  const late = marked.slice(passed)
  const user = await db.collection('users').findOne({ email })
  const storedAsRead = await db.collection('item-states').countDocuments({ user: user._id, readAt: { $ne: null } })
  await context.close()
  return { scrolledPast: passed, onScreen: onScreen.length, markedWithoutScrolling: late.length, ofThoseOnScreen: late.filter((id) => onScreen.includes(id)).length, storedAsRead }
}

const feedOf300 = makeFeed(300)

/** 9,000 px in steps of 22 a frame, with a Refresh every 450 ms. The list layout, where a row is 104 px high. */
const missed = async () => {
  const { context, page } = await signIn(`${tag}-missed@riverbed.test`, [1280, 900], await makeFeed(900), 'list')
  const marked = new Set()
  page.on('request', (r) => r.url().endsWith('/app-items/mark') && marked.add(JSON.parse(r.postData()).itemId))
  const passed = await page.evaluate(async () => {
    const list = () => document.querySelector('[data-testid="unread-list"]')
    const passed = new Set()
    let last = new Map()
    let on = true
    const look = () => {
      const { top, bottom } = list().getBoundingClientRect()
      const now = new Map()
      for (const el of list().querySelectorAll('[data-testid="unread-item"]')) {
        const box = el.getBoundingClientRect()
        const place = Math.round(box.top - top + list().scrollTop)
        now.set(el.dataset.itemId, { place, shown: box.bottom >= top && box.top < bottom })
        const before = last.get(el.dataset.itemId)
        if (before?.shown && before.place === place && box.bottom < top) passed.add(el.dataset.itemId)
      }
      last = now
      if (on) requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
    const again = setInterval(() => document.querySelector('[data-testid="refresh-scope"]').click(), 450)
    for (let left = 9000; left > 0; left -= 22) {
      list().scrollTop += 22
      await new Promise((r) => requestAnimationFrame(r))
    }
    clearInterval(again)
    await new Promise((r) => setTimeout(r, 1000))
    on = false
    return [...passed]
  })
  await context.close()
  return { scrolledPast: passed.length, neverMarked: passed.filter((id) => !marked.has(id)).length }
}
if (only.some((o) => 'reloads while scrolling'.includes(o))) console.log(`count  ${engine} reloads while scrolling: ${JSON.stringify(await missed())}`)

const queue = Object.entries(cases).filter(([name]) => !only.length || only.some((o) => name.includes(o)))
let broken = 0
let n = 0
await Promise.all(
  [0, 1, 2].map(async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const saw = await run(next[1], n++).catch((error) => ({ crashed: String(error).split('\n').slice(0, 3).join(' ') }))
      const bad = saw.crashed || saw.markedWithoutScrolling > 0
      if (bad) broken += 1
      console.log(`${bad ? 'BROKEN' : 'ok    '} ${engine} ${next[0]}: ${JSON.stringify(saw)}`)
    }
  }),
)
await browser.close()
await cleanup()
await client.close()
process.exit(broken ? 1 : 0)
