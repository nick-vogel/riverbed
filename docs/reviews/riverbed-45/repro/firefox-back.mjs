// A visitor in Firefox leaves the homepage while its own files are still loading,
// comes back with Back, types an email and presses Enter before the scripts arrive.
// Runs against this worktree's running app. It writes nothing to the database.
// Needs Firefox once: pnpm exec playwright install firefox
// Usage, from the repo root: PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-45/repro/firefox-back.mjs
// Exit 1 while the break is there, 0 once it is fixed.
// `--try-fix` adds the recommended attribute to the page as it is served.
import { firefox } from 'playwright'

import { requireLane } from '../../../../scripts/lib/lane.mjs'

const { base: BASE } = await requireLane({ server: true })
const tryFix = process.argv.includes('--try-fix')
const EMAIL = 'early@example.com'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Firefox's own defaults for its back cache. Playwright turns the cache off.
const browser = await firefox.launch({
  firefoxUserPrefs: { 'browser.sessionhistory.max_total_viewers': -1, 'fission.bfcacheInParent': true },
})
const context = await browser.newContext({ serviceWorkers: 'block' })
// The dev server's hot-reload socket would keep the page out of the back cache on
// its own, and production has no such socket.
await context.addInitScript(() => {
  window.WebSocket = class {
    addEventListener() {}
    removeEventListener() {}
    send() {}
    close() {}
  }
})
const page = await context.newPage()

let visit = 'first'
let arrive
const scripts = new Promise((r) => (arrive = r))
const stillLoading = new Set()
const posts = []
await context.route('**/*', async (route) => {
  const request = route.request()
  const { pathname } = new URL(request.url())
  const type = request.resourceType()
  if (pathname === '/app-waitlist') {
    posts.push(JSON.parse(request.postData()).email)
    return route.fulfill({ json: { ok: true } })
  }
  if (visit === 'first' && ['image', 'media', 'font'].includes(type)) return void stillLoading.add(pathname)
  if (visit === 'back' && type === 'script') await scripts
  if (tryFix && type === 'document' && pathname === '/') {
    const response = await route.fetch()
    const body = (await response.text()).replaceAll('data-testid="waitlist-submit"', 'data-testid="waitlist-submit" autocomplete="off"')
    return route.fulfill({ response, body })
  }
  return route.continue().catch(() => {})
})

const field = page.getByTestId('waitlist-email').first()
const button = page.getByTestId('waitlist-submit').first()
await page.goto(`${BASE}/`, { waitUntil: 'commit' })
await page.waitForFunction(() => document.querySelector('[data-testid="waitlist-submit"]')?.disabled === false)

visit = 'away'
await page.goto(`${BASE}/login`, { waitUntil: 'load' })
await sleep(1500) // Back pressed before the login page settles stays on the login page.

visit = 'back'
await page.goBack({ waitUntil: 'commit' })
await field.waitFor()
await sleep(500)
const enabledEarly = await button.isEnabled()
await field.pressSequentially(EMAIL)
await field.press('Enter', { noWaitAfter: true })
await sleep(1000)

arrive()
await page.waitForFunction(() => document.querySelector('[data-testid="waitlist-submit"]')?.disabled === false)
const kept = (await field.inputValue()) === EMAIL
if (kept) await button.click()
await sleep(700)

const broken = !kept || posts.length !== 1
console.log(`${broken ? 'BROKEN' : 'ok'} ${JSON.stringify({ enabledEarly, kept, posts: posts.length, leftWhileLoading: stillLoading.size })}`)
await browser.close()
process.exit(broken ? 1 : 0)
