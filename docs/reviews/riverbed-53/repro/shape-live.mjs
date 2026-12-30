// River while the page changes shape: a dragged window, a turned phone, the sidebar, grid and list,
// density, text size, and cards that grow late, at rest and while scrolling, with River on and off.
// Every card is followed frame by frame. Exactly the cards that were scrolled past must be marked.
// Usage, from the repo root: PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-53/repro/shape-live.mjs [chromium|webkit] [part of a case name]
// 'cost' as a case name prints what a dragged window costs with 500 cards, and gives no verdict.
// REPEAT=8 runs each case 8 times, since a miss while scrolling depends on timing.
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
const tag = `shape-live-${engine}-${process.pid}-${Date.now()}`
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

const browser = await playwright[engine].launch()
/** One at a time: the sign-in limit counts every request from this machine. */
let turn = Promise.resolve()
const signIn = (n, feed) => {
  const mine = turn.then(() => signInNow(`${tag}-${n}@riverbed.test`, feed))
  turn = mine.catch(() => {})
  return mine
}
const signInNow = async (email, feed) => {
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
  for (let i = 0; i < 60 && !otp; i++) {
    const found = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (found.messages ?? []).find((m) => /sign-in code/i.test(m.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(150)
  }
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`)
  await context.request.post(`${BASE}/api/subscriptions`, { data: { feed } })
  return { page, email, user: (await db.collection('users').findOne({ email }))._id }
}

/**
 * Looks at the end of each frame, after layout, as the page's own observers do. For a card that was
 * on screen a frame ago and is over the top edge now:
 * `passed`: the scrolling alone would have taken it over. `moved`: the page alone would have.
 * `both`: it took the two together, so either answer is fair. `edge`: within a pixel.
 */
const follow = () => {
  const sets = { passed: new Set(), moved: new Set(), both: new Set(), edge: new Set() }
  window.followed = () => Object.fromEntries(Object.entries(sets).map(([k, v]) => [k, [...v]]))
  let last = new Map()
  let lastScroll = 0
  const look = () => {
    const list = document.querySelector('[data-testid="unread-list"]')
    const now = new Map()
    if (list) {
      const { top, bottom } = list.getBoundingClientRect()
      const { scrollTop } = list
      for (const el of list.querySelectorAll('[data-testid="unread-item"]')) {
        const box = el.getBoundingClientRect()
        now.set(el.dataset.itemId, { place: box.bottom - top + scrollTop, over: box.bottom < top, on: box.bottom >= top && box.top <= bottom })
      }
      for (const [id, before] of last) {
        const after = now.get(id)
        if (!before.on || (after && !after.over)) continue
        if (Math.abs(scrollTop - before.place) < 1) sets.edge.add(id)
        else if (scrollTop > before.place) sets.passed.add(id)
        else if (after && after.place >= lastScroll) sets.both.add(id)
        else sets.moved.add(id)
      }
      lastScroll = scrollTop
    }
    last = now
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
/** Down by `px`, 25 for each frame. With `grow`, a 160 px block lands in a card every 12 frames, above the screen and on it by turns, as a late picture would. */
const scroll = (page, px, grow = false) =>
  page.evaluate(
    async ([left, grows]) => {
      const list = document.querySelector('[data-testid="unread-list"]')
      for (let n = 0; left > 0; left -= 25, n += 1) {
        list.scrollTop += 25
        if (grows && n % 12 === 0) {
          const { top } = list.getBoundingClientRect()
          const cards = [...list.querySelectorAll('[data-testid="unread-item"]')]
          const first = cards.findIndex((el) => el.getBoundingClientRect().bottom >= top)
          const picture = document.createElement('div')
          picture.style.height = '160px'
          cards[Math.max(0, first + [-1, 0, 2, -4][(n / 12) % 4])].firstElementChild.prepend(picture)
        }
        await new Promise((r) => requestAnimationFrame(r))
      }
    },
    [px, grow],
  )
const drag = async (page, from, to, height, step = 20) => {
  for (let w = from; w !== to; w += Math.sign(to - from) * Math.min(step, Math.abs(to - w))) await page.setViewportSize({ width: w, height })
  await page.setViewportSize({ width: to, height })
}
const press = (page, id) => page.getByTestId(id).first().click()
const textSize = (page, px) => page.evaluate((size) => (document.documentElement.style.fontSize = `${size}px`), px)

const DESK = [1280, 900]
const PHONE = [390, 844]
const TABLET = [768, 1024]
const cases = {
  'window dragged wider and back': { at: [700, 900], go: async (p) => { await drag(p, 700, 1280, 900); await sleep(200); await drag(p, 1280, 700, 900) } },
  'window dragged while scrolling': { at: [700, 900], go: async (p) => { await Promise.all([scroll(p, 2500), drag(p, 700, 1280, 900)]); await Promise.all([scroll(p, 2500), drag(p, 1280, 700, 900)]) } },
  'window in one jump': { at: [700, 900], go: (p) => p.setViewportSize({ width: 1280, height: 900 }) },
  'phone turned and back': { at: PHONE, go: async (p) => { await p.setViewportSize({ width: 844, height: 390 }); await sleep(400); await p.setViewportSize({ width: 390, height: 844 }) } },
  'phone turned while scrolling': { at: PHONE, go: (p) => Promise.all([scroll(p, 2000), sleep(150).then(() => p.setViewportSize({ width: 844, height: 390 }))]) },
  'sidebar closed and opened': { at: [1100, 900], go: async (p) => { for (let i = 0; i < 2; i++) { await p.keyboard.press('ControlOrMeta+b'); await sleep(500) } } },
  'sidebar while scrolling': { at: [1100, 900], go: (p) => Promise.all([scroll(p, 2500), sleep(150).then(() => p.keyboard.press('ControlOrMeta+b'))]) },
  'grid to list and back, phone': { at: PHONE, go: async (p) => { await press(p, 'layout-list'); await sleep(500); await press(p, 'layout-grid') } },
  'grid to list and back, tablet': { at: TABLET, go: async (p) => { await press(p, 'layout-list'); await sleep(500); await press(p, 'layout-grid') } },
  'grid to list, then up and down': { at: PHONE, go: async (p) => { await press(p, 'layout-list'); await sleep(400); await scroll(p, 600); await up(p, 1200) } },
  'grid to list, then down and up': { at: PHONE, go: async (p) => { await press(p, 'layout-list'); await sleep(400); await scroll(p, 2500); await up(p, 3500) } },
  'list density twice, down between, then up': { at: DESK, layout: 'list', density: 'full', go: async (p) => { await press(p, 'density-condensed'); await sleep(300); await scroll(p, 2500); await press(p, 'density-full'); await sleep(300); await up(p, 3500) } },
  'list density': { at: DESK, layout: 'list', density: 'full', go: async (p) => { for (const d of ['condensed', 'full', 'comfortable', 'condensed']) { await press(p, `density-${d}`); await sleep(300) } } },
  'list density, then up and down': { at: DESK, layout: 'list', density: 'full', go: async (p) => { await press(p, 'density-condensed'); await sleep(300); await up(p, 900) } },
  'list window dragged while scrolling': { at: [700, 900], layout: 'list', go: (p) => Promise.all([scroll(p, 2500), drag(p, 700, 1280, 900)]) },
  'text size': { at: DESK, go: async (p) => { for (const px of [12, 20, 24, 14, 10, 16]) { await textSize(p, px); await sleep(200) } } },
  'text size while scrolling': { at: DESK, go: (p) => Promise.all([scroll(p, 2500), (async () => { for (const px of [15, 14, 13, 12, 13, 18, 11]) { await sleep(120); await textSize(p, px) } })()]) },
  'cards grow while scrolling': { at: DESK, go: (p) => scroll(p, 5000, true) },
  'cards grow while scrolling, phone': { at: PHONE, go: (p) => scroll(p, 5000, true) },
}
const up = (page, px) =>
  page.evaluate(async (left) => {
    const list = document.querySelector('[data-testid="unread-list"]')
    for (; left > 0; left -= 25) {
      list.scrollTop -= 25
      await new Promise((r) => requestAnimationFrame(r))
    }
  }, px)

const run = async ({ page, email, user }, { at, layout = 'grid', density = 'comfortable', go }, mode) => {
  await page.goto('about:blank')
  await db.collection('item-states').deleteMany({ user })
  await db.collection('users').updateOne({ email }, { $set: { layout, density, defaultMode: mode } })
  await page.setViewportSize({ width: at[0], height: at[1] })
  await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await page.getByTestId('unread-item').first().waitFor()
  const marked = new Set()
  const onRequest = (r) => r.url().endsWith('/app-items/mark') && marked.add(JSON.parse(r.postData()).itemId)
  page.on('request', onRequest)
  await page.evaluate(follow)
  await scroll(page, 1500)
  await sleep(200)
  const before = marked.size
  await go(page)
  await sleep(300)
  await scroll(page, 600)
  await sleep(400)
  const { passed, moved, both, edge } = await page.evaluate(() => window.followed())
  page.off('request', onRequest)
  const known = new Set([...passed, ...both, ...edge])
  const missed = mode === 'river' ? passed.filter((id) => !marked.has(id)).length : 0
  const wrong = [...marked].filter((id) => mode !== 'river' || !known.has(id)).length
  return { bad: passed.length === 0 || missed + wrong > 0, scrolledPast: passed.length, movedByThePage: moved.length, both: both.length, edge: edge.length, markedBeforeTheChange: before, marked: marked.size, missed, markedWrongly: wrong }
}

/** 500 cards, dragged 580 px in steps of 10. Counts the time inside the page's own observer callbacks, and the frames. */
const cost = async (slow) => {
  const who = await signIn(`cost-${slow}`, await makeFeed(900 + slow))
  const { page, email } = who
  await page.addInitScript(() => {
    window.spent = { size: [], sight: [] }
    for (const [name, into] of [['ResizeObserver', 'size'], ['IntersectionObserver', 'sight']]) {
      const Real = window[name]
      window[name] = class extends Real {
        constructor(callback, options) {
          super((entries, self) => {
            const from = performance.now()
            callback(entries, self)
            window.spent[into].push([performance.now() - from, entries[0]?.target?.dataset?.testid])
          }, options)
        }
      }
    }
  })
  await db.collection('users').updateOne({ email }, { $set: { layout: 'grid', defaultMode: 'river' } })
  await page.setViewportSize({ width: 700, height: 900 })
  await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await scroll(page, 1500)
  if (slow > 1) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: slow })
  await page.evaluate(() => {
    window.spent.size.length = 0
    window.frames_ = []
    let last = performance.now()
    const frame = (at) => { window.frames_.push(at - last); last = at; requestAnimationFrame(frame) }
    requestAnimationFrame(frame)
  })
  for (let i = 0; i < 3; i++) { await drag(page, 700, 1280, 900, 10); await drag(page, 1280, 700, 900, 10) }
  const { size, frames, cards } = await page.evaluate(() => ({ size: window.spent.size.filter(([, id]) => id === 'grid').map(([ms]) => ms), frames: window.frames_, cards: document.querySelectorAll('[data-testid="unread-item"]').length }))
  await page.context().close()
  const at = (list, q) => Number([...list].sort((a, b) => a - b)[Math.floor(q * (list.length - 1))]?.toFixed(2))
  return { cards, slowedTimes: slow, sizeReports: size.length, msEach: { p50: at(size, 0.5), p95: at(size, 0.95), max: at(size, 1) }, frames: frames.length, msFrame: { p50: at(frames, 0.5), p95: at(frames, 0.95) } }
}

let broken = 0
if (only === 'cost') {
  for (const slow of engine === 'chromium' ? [1, 4] : [1]) console.log(`cost   ${engine}: ${JSON.stringify(await cost(slow))}`)
} else {
  const queue = Object.entries(cases).flatMap(([name, c]) => ['river', 'triage'].map((mode) => [`${name}, ${mode}`, c, mode])).filter(([name]) => !only || name.includes(only)).flatMap((c) => Array(Number(process.env.REPEAT ?? 1)).fill(c))
  const feed = await makeFeed(300)
  await Promise.all(
    [0, 1, 2, 3].slice(0, queue.length).map(async (n) => {
      const who = await signIn(n, feed)
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { bad, ...saw } = await run(who, next[1], next[2]).catch((error) => ({ bad: true, crashed: String(error).split('\n').slice(0, 3).join(' ') }))
        if (bad) broken += 1
        console.log(`${bad ? 'BROKEN' : 'ok    '} ${engine} ${next[0]}: ${JSON.stringify(saw)}`)
      }
    }),
  )
}
await browser.close()
await cleanup()
await client.close()
process.exit(broken ? 1 : 0)
