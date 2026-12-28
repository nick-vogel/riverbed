import { chromium } from 'playwright'

const browser = await chromium.launch()
const page = await browser.newPage()
page.setDefaultTimeout(2000)
await page.setContent('<main>no rows</main>')
const row = page.locator('[data-testid="unread-item"]').first()
let reached = false
try {
  await row.getAttribute('data-item-id')
  reached = true
} catch (error) {
  console.log('unbounded read threw:', error.message.split('\n')[0])
}
console.log('unbounded read: the assertion is reached:', reached)
const bounded = await row.getAttribute('data-item-id', { timeout: 500 }).catch(() => null)
console.log('bounded read: the assertion sees:', bounded)
await browser.close()
