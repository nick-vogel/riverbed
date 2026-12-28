// Preload for gate-waitlist-anchor.mjs. Blocks every script on `/` once the page has
// left /demo, so the landing never hydrates and the gate's landing wait runs out.
// Needs this lane's server. From the repo root:
//   node --import ./docs/reviews/riverbed-44/repro/waitlist-no-hydration.mjs scripts/gate-waitlist-anchor.mjs
// Exit 0 means the gate did not notice that its wait never finished.
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { chromium } = createRequire(join(process.cwd(), 'package.json'))('playwright')
const launch = chromium.launch.bind(chromium)
chromium.launch = async (...args) => {
  const browser = await launch(...args)
  const newPage = browser.newPage.bind(browser)
  browser.newPage = async (...pageArgs) => {
    const page = await newPage(...pageArgs)
    let leftDemo = false
    await page.route('**/*', (route) => {
      const request = route.request()
      if (request.isNavigationRequest()) leftDemo = new URL(request.url()).pathname === '/' && page.url().includes('/demo')
      return leftDemo && request.resourceType() === 'script' ? route.abort() : route.continue()
    })
    return page
  }
  return browser
}
