// River when the list scrolls more than a screen between two looks of the browser: the End key, jumps, a wheel
// turned fast, and a thumb flick on a phone with a slow processor. Every card that was on screen and is now above
// it, by scrolling alone, must be marked. The last case is the opposite: the list reloads while it scrolls, and
// no card may be marked that the scroll never went past. fast-scroll-fix.patch holds the change and its unit tests.
// Usage, from the repo root: PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-53/repro/fast-scroll-live.mjs [chromium|webkit] [part of a case name]
// BEFORE=1 puts the rule from before commit 8094f20 back into the page as the browser loads it. FIXED=1 puts in the change that review 5 recommends.
// REPEAT=8 runs each case 8 times, since a miss depends on timing. The phone cases need Chromium.
// A reload can also leave a card unread that was passed (review 4, finding 2), so that case does not judge 'missed'.
// Prints one line for each case. Exit 1 while any case is broken.
import { MongoClient } from 'mongodb'
import * as playwright from 'playwright'

import { onExitCleanupFixtures } from '../../../../scripts/_fixture-cleanup.mjs'
import { mongoUrl, requireLane } from '../../../../scripts/lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const engine = process.argv.includes('webkit') ? 'webkit' : 'chromium'
const only = process.argv.slice(2).find((a) => !['chromium', 'webkit'].includes(a))
const client = await new MongoClient(mongoUrl()).connect()
const db = client.db()
const tag = `fast-scroll-live-${engine}-${process.pid}-${Date.now()}`
const cleanup = onExitCleanupFixtures({ feeds: new RegExp(tag), users: new RegExp(tag) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const api = async (path, body, token) => {
  const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) }
  return (await fetch(`${BASE}/api${path}`, { method: 'POST', headers, body: JSON.stringify(body) })).json()
}
const { token } = await api('/users/login', { email: 'matrix-admin@riverbed.test', password: 'matrix-admin-pw-1' })
const host = `${tag}.invalid`
const feed = (await api('/feeds', { canonicalUrl: `${host}/f`, url: `https://${host}/f`, title: 'Outlet' }, token)).doc.id
const feedId = (await db.collection('feeds').findOne({ canonicalUrl: `${host}/f` }))._id
await db.collection('items').insertMany(
  Array.from({ length: 300 }, (_, i) => {
    const at = new Date(Date.now() - i * 60_000)
    return { feed: feedId, guidHash: `${host}-${i}`, url: `https://${host}/${i}`, title: `Article ${i} ${'long words here '.repeat(i % 9)}`, summary: 'A short summary. '.repeat((i % 5) * 4 + 1), publishedAt: at, extractionStatus: 'none', createdAt: at, updatedAt: at }
  }),
)

const swap = (body, from, to) => {
  if (!body.includes(from)) throw new Error(`the page no longer holds ${from}`)
  return body.replace(from, () => to)
}
const strict = (body) => swap(body, 'box.bottom >= screenBox.top', 'box.bottom > screenBox.top')
const before = (body) => strict(swap(body, '(seen.get(id) ?? Infinity) < list.scrollTop', 'seen.has(id)'))
const fixed = (body) =>
  [
    ['const report = (entries) =>', 'const report = (entries, reshaping = false) =>'],
    ['if (!seen.has(id)) seen.set(id, bottom + list.scrollTop)', 'if (!seen.has(id)) seen.set(id, (reshaping || !entry.target.isConnected ? bottom : entry.target.getBoundingClientRect().bottom - list.getBoundingClientRect().top) + list.scrollTop)'],
    ['report(observer.takeRecords())', 'report(observer.takeRecords(), true)'],
    ['!seen.has(id) && bottom < list.scrollTop', '!seen.has(id) && bottom <= list.scrollTop'],
  ].reduce((b, [from, to]) => swap(b, from, to), strict(body))
const change = process.env.BEFORE ? before : process.env.FIXED ? fixed : null

const browser = await playwright[engine].launch()
const signIn = async (email) => {
  const context = await browser.newContext({ serviceWorkers: 'block' })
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
  await context.request.post(`${BASE}/api/subscriptions`, { data: { feed } })
  const cookies = await context.cookies()
  await context.close()
  return { email, cookies, user: (await db.collection('users').findOne({ email }))._id }
}

/** Looks at the end of each frame. A card on screen a frame ago whose bottom edge the scroll position has gone past was passed. */
const follow = () => {
  const passed = new Set()
  const reached = new Set()
  window.passed = () => ({ passed: [...passed], reached: [...reached] })
  let last = new Map()
  const look = () => {
    const list = document.querySelector('[data-testid="unread-list"]')
    if (!list) return
    const { top, bottom } = list.getBoundingClientRect()
    for (const [id, place] of last) {
      if (list.scrollTop > place + 1) passed.add(id)
      if (list.scrollTop >= place) reached.add(id)
    }
    last = new Map()
    for (const el of list.querySelectorAll('[data-testid="unread-item"]')) {
      const box = el.getBoundingClientRect()
      if (box.bottom >= top && box.top <= bottom) last.set(el.dataset.itemId, box.bottom - top + list.scrollTop)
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
}
const scroll = (page, step, times) =>
  page.evaluate(
    async ([px, n]) => {
      for (let i = 0; i < n; i++) {
        document.querySelector('[data-testid="unread-list"]').scrollTop += px
        await new Promise((r) => requestAnimationFrame(r))
      }
    },
    [step, times],
  )
const press = async (page, key) => {
  await page.getByTestId('unread-list').evaluate((l) => l.focus({ preventScroll: true }))
  await page.keyboard.press(key)
  await sleep(1200)
}
const flick = async (page, speed, times, pause) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  for (let i = 0; i < times; i++) {
    await cdp.send('Input.synthesizeScrollGesture', { x: 195, y: 650, yDistance: -450, speed, gestureSourceType: 'touch', preventFling: false })
    await sleep(pause)
  }
  await sleep(1000)
}
const DESK = { viewport: { width: 1280, height: 900 } }
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }
const cases = {
  'steady scroll': { at: DESK, go: (p) => scroll(p, 25, 160) },
  'End key': { at: DESK, go: async (p) => { await scroll(p, 20, 20); await press(p, 'End') } },
  'End, Home, then steady scroll': { at: DESK, go: async (p) => { await press(p, 'End'); await press(p, 'Home'); await scroll(p, 25, 40) } },
  'jumps of 760 pixels': { at: DESK, go: (p) => scroll(p, 760, 6) },
  'fast wheel': { at: DESK, go: async (p) => { await p.mouse.move(640, 450); for (let i = 0; i < 14; i++) { await p.mouse.wheel(0, 600); await sleep(40) } } },
  'reloads while scrolling, condensed list': { at: DESK, layout: 'list', reloads: true, go: async (p) => { await scroll(p, 12, 30); let on = true; const again = (async () => { while (on) { await p.evaluate(() => document.querySelector('[data-testid="refresh-scope"]').click()); await sleep(700) } })(); await scroll(p, 12, 190); on = false; await again } },
  'thumb flicks on a slow phone': { at: PHONE, phone: true, go: (p) => flick(p, 2500, 6, 500) },
  'hard thumb flicks on a slow phone': { at: PHONE, phone: true, go: (p) => flick(p, 6000, 5, 120) },
}
const run = async ({ email, cookies, user }, { at, go, layout = 'grid', reloads }) => {
  await db.collection('item-states').deleteMany({ user })
  await db.collection('users').updateOne({ email }, { $set: { layout, density: 'condensed', defaultMode: 'river' } })
  const context = await browser.newContext({ serviceWorkers: 'block', ...at })
  try {
    await context.addCookies(cookies)
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    let changed = !change
    if (change) {
      await page.route(/\/reader\.tsx/, async (route) => {
        const answer = await route.fetch()
        const body = await answer.text()
        const ours = body.includes('seenBottomRef')
        changed ||= ours
        await route.fulfill({ response: answer, body: ours ? change(body) : body })
      })
    }
    const marked = new Set()
    page.on('request', (r) => r.url().endsWith('/app-items/mark') && marked.add(JSON.parse(r.postData()).itemId))
    await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
    await page.getByTestId('unread-item').first().waitFor()
    if (!changed) throw new Error('the page was not changed')
    await page.evaluate(follow)
    await sleep(100)
    await go(page)
    await sleep(600)
    const { passed, reached } = await page.evaluate(() => window.passed())
    const missed = passed.filter((id) => !marked.has(id)).length
    const markedWrongly = [...marked].filter((id) => !reached.includes(id)).length
    return { bad: passed.length === 0 || markedWrongly > 0 || (missed > 0 && !reloads), scrolledPast: passed.length, missed, markedWrongly }
  } finally {
    await context.close()
  }
}

let broken = 0
const queue = Object.entries(cases)
  .filter(([name, c]) => (!only || name.includes(only)) && (engine === 'chromium' || !c.phone))
  .flatMap((c) => Array(Number(process.env.REPEAT ?? 1)).fill(c))
const readers = [await signIn(`${tag}-0@riverbed.test`), await signIn(`${tag}-1@riverbed.test`)]
await Promise.all(
  readers.map(async (who) => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { bad, ...saw } = await run(who, next[1]).catch((error) => ({ bad: true, crashed: String(error).split('\n').slice(0, 3).join(' ') }))
      if (bad) broken += 1
      console.log(`${bad ? 'BROKEN' : 'ok    '} ${engine} ${next[0]}: ${JSON.stringify(saw)}`)
    }
  }),
)
await browser.close()
await cleanup()
await client.close()
process.exit(broken ? 1 : 0)
