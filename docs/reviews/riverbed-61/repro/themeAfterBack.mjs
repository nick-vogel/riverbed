// Firefox restores a page from its Back cache with the theme it had before.
// Needs this lane's server. Exit 1 while the restored page is on the old theme.
//
//   node docs/reviews/riverbed-61/repro/themeAfterBack.mjs            this branch
//   node docs/reviews/riverbed-61/repro/themeAfterBack.mjs --as-main  without followThemeOfOtherTabs, as on main
//
// The page posts its own state, because Playwright loses hold of a restored Firefox page.
// The dev server's WebSocket is stubbed, because an open socket can keep a page out of the cache.
import http from 'node:http'
import { firefox } from 'playwright'
import { baseUrl } from '../../../../scripts/lib/lane.mjs'

const BASE = baseUrl()
const asMain = process.argv.includes('--as-main')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const reports = []
const inbox = http.createServer((req, res) => {
  let body = ''
  req.on('data', (d) => (body += d))
  req.on('end', () => {
    reports.push(JSON.parse(body))
    res.end()
  })
})
await new Promise((r) => inbox.listen(0, r))

const browser = await firefox.launch({
  firefoxUserPrefs: { 'fission.bfcacheInParent': true, 'browser.sessionhistory.max_total_viewers': 8 },
})
const context = await browser.newContext({ colorScheme: 'light', viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
if (asMain)
  await context.route('**/src/providers/Theme/shared.ts*', async (route) => {
    const response = await route.fetch()
    const code = await response.text()
    const body = code.replace(/export function followThemeOfOtherTabs\(\) \{/, '$& return () => {};')
    if (body === code) throw new Error('followThemeOfOtherTabs not found')
    await route.fulfill({ response, body })
  })
await context.addInitScript((port) => {
  window.WebSocket = class extends EventTarget {
    close() {}
    send() {}
  }
  addEventListener('pageshow', (e) =>
    setTimeout(() => {
      if (location.pathname !== '/') return
      const state = {
        restored: e.persisted,
        stored: localStorage.getItem('payload-theme'),
        page: document.documentElement.dataset.theme,
        switch: document.querySelector('[data-testid=theme-toggle] [aria-pressed=true]')?.dataset.testid,
        video: document.querySelector('main video')?.currentSrc.split('/').pop(),
      }
      fetch(`http://localhost:${port}`, { method: 'POST', mode: 'no-cors', body: JSON.stringify(state) })
    }, 1500),
  )
}, inbox.address().port)

const page = await context.newPage()
await page.goto(`${BASE}/`, { waitUntil: 'load' })
await sleep(2200)
await page.evaluate(() => void (location.href = '/faq')).catch(() => {})
await page.waitForURL(`${BASE}/faq`)
await sleep(1000)
await page.click('[data-testid=theme-dark]')
await sleep(300)
await page.evaluate(() => history.back()).catch(() => {})
await sleep(4000)
await browser.close()
inbox.close()

const back = reports.findLast((r) => r.restored)
console.log(asMain ? 'as main' : 'branch', JSON.stringify(back ?? 'the page was not restored from the cache'))
process.exit(back?.page === 'dark' ? 0 : 1)
