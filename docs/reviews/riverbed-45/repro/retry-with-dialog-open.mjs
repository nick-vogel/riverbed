// "Try again" on a failed add, pressed while the Add feed dialog is still open on
// the import tab, against this worktree's running app and its real database.
// Usage, from the repo root: PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-45/repro/retry-with-dialog-open.mjs
// Exit 1 while the break is there, 0 once it is fixed.
import { MongoClient } from 'mongodb'
import { chromium } from 'playwright'

import { onExitCleanupFixtures } from '../../../../scripts/_fixture-cleanup.mjs'
import { mongoUrl, requireLane } from '../../../../scripts/lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const client = await new MongoClient(mongoUrl()).connect()
const db = client.db()
const tag = `retry-dialog-open-${Date.now()}`
const cleanup = onExitCleanupFixtures({ feeds: new RegExp(tag), users: new RegExp(tag) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
await db.collection('rateLimit').deleteMany({})
await db.collection('authOtpCounters').deleteMany({})

const browser = await chromium.launch()
const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 900 } })
const page = await context.newPage()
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

// Hold the folder request, so there is time to switch to the import tab.
let answerFolder
const held = new Promise((r) => (answerFolder = r))
await page.route('**/api/folders*', async (route) => {
  if (route.request().method() === 'POST') await held
  await route.continue()
})
const url = `https://${tag}.invalid/feed`
await at('add-feed-button').first().click()
await at('add-url').fill(url)
await at('add-folder-select').selectOption('__new__')
await at('new-folder-name').fill(tag)
await at('add-button').click()
await at('tab-opml').click()
answerFolder()

const retry = page.locator('[data-sonner-toast].riverbed-add-toast [data-button]')
await retry.waitFor({ timeout: 30_000 })
const openBefore = (await at('add-feed-dialog').count()) > 0
await sleep(500)
const box = await retry.boundingBox()
await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
await sleep(1000)
const saw = {
  openBefore,
  openAfter: (await at('add-feed-dialog').count()) > 0,
  address: (await at('add-url').count()) ? await at('add-url').inputValue() : null,
  toasts: await retry.count(),
}
const broken = saw.address !== url
console.log(`${broken ? 'BROKEN' : 'ok'} ${JSON.stringify(saw)}`)
await browser.close()
await cleanup()
await client.close()
process.exit(broken ? 1 : 0)
