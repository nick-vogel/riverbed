// Runs scripts/gate-mobile.mjs unchanged while every mark-read is refused.
// Run from the repo root, with this lane's Mailpit and dev server up:
//   node --import ./docs/reviews/riverbed-34/repro/refuse-marks.mjs scripts/gate-mobile.mjs
// Service workers are blocked because the reader's own worker re-issues POSTs
// past a Playwright route.
import { chromium } from 'playwright'

let refused = 0
const launch = chromium.launch.bind(chromium)
chromium.launch = async (...args) => {
  const browser = await launch(...args)
  const newContext = browser.newContext.bind(browser)
  browser.newContext = async (options) => {
    const ctx = await newContext({ ...options, serviceWorkers: 'block' })
    await ctx.addInitScript(() => {
      let last = null
      setInterval(() => {
        const label = document.querySelector('[data-testid="article-sheet"] [data-testid="mark-read-top"]')?.getAttribute('aria-label') ?? null
        if (label !== last) console.log(`[label] ${Math.round(performance.now())}ms ${last} -> ${label}`)
        last = label
      }, 10)
    })
    ctx.on('console', (m) => m.text().startsWith('[label]') && console.log(m.text()))
    await ctx.route('**/app-items/mark', (route) => {
      refused += 1
      console.log(`[refused] ${route.request().postData()}`)
      return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"refused"}' })
    })
    return ctx
  }
  return browser
}
process.on('exit', (code) => console.log(`[repro] ${refused} mark(s) refused, gate exit code ${code}`))
