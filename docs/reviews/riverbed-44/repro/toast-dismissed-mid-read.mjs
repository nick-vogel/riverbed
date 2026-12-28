// Runs gate-read-answers.mjs's own `settledToastText`, cut from its source, on a bare
// page whose loading toast is dismissed right after the helper counts it.
// Needs no server. From the repo root:
//   node docs/reviews/riverbed-44/repro/toast-dismissed-mid-read.mjs
// Exit 0 means the helper answered null, which is its documented answer. Exit 1 means it threw.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const root = process.cwd()
const { chromium } = createRequire(join(root, 'package.json'))('playwright')
const source = readFileSync(join(root, 'scripts/gate-read-answers.mjs'), 'utf8')
const helper = /const settledToastText = (async [\s\S]*?\n\})\nconst waitToastGone/.exec(source)[1]

const browser = await chromium.launch()
const page = await browser.newPage()
page.setDefaultTimeout(1500)
await page.setContent('<li data-sonner-toast class="riverbed-read-toast" data-type="loading">Refreshing</li>')
await page.evaluate(() => {
  setTimeout(() => document.querySelector('li')?.remove(), 200)
})
const dismissedAfterCount = {
  evaluate: (fn) => page.evaluate(fn),
  locator: (selector) => ({
    first: () => {
      const toast = page.locator(selector).first()
      return {
        count: async () => {
          const n = await toast.count()
          await page.evaluate(() => document.querySelector('li')?.remove())
          return n
        },
        getAttribute: (name) => toast.getAttribute(name),
        textContent: () => toast.textContent(),
      }
    },
  }),
}
const settledToastText = new Function('page', 'sleep', `return ${helper}`)(
  dismissedAfterCount,
  (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
)
const outcome = await settledToastText(3000).then(
  (text) => `answered ${JSON.stringify(text)}`,
  (err) => `threw: ${String(err.message).split('\n')[0]}`,
)
console.log(outcome)
await browser.close()
process.exit(outcome === 'answered null' ? 0 : 1)
