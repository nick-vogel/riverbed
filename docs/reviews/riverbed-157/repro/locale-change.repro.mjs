import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { chromium } from 'playwright'

const file = 'src/app/_frontend/reader/shared.ts'
const base = execFileSync('git', ['show', `e05ebb23eba7882ce9411c5c30f566d947754099:${file}`], { encoding: 'utf8' })
const asModule = (ts) => `data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(ts)).toString('base64')}`

const browser = await chromium.launch()
const page = await browser.newPage({ timezoneId: 'UTC' })
await page.evaluate(
  async ([head, before]) => {
    window.head = (await import(head)).relativeTime
    window.before = (await import(before)).relativeTime
  },
  [asModule(readFileSync(file, 'utf8')), asModule(base)],
)
const read = () =>
  page.evaluate(() => ({
    language: navigator.language,
    head: window.head('2025-12-31T12:00:00Z'),
    base: window.before('2025-12-31T12:00:00Z'),
  }))
const first = await read()
const session = await page.context().newCDPSession(page)
await session.send('Emulation.setLocaleOverride', { locale: 'de-DE' })
const second = await read()
await browser.close()
console.log(JSON.stringify({ first, second }, null, 2))
process.exitCode = second.head === second.base ? 0 : 1
