import http from 'node:http'
import { chromium } from 'playwright'
import { pageClock } from '../../../../scripts/lib/page-clock.mjs'

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api/poll')) {
    const delay = Number(new URL(req.url, 'http://127.0.0.1').searchParams.get('delay') || 0)
    setTimeout(() => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end('{"ok":true}')
    }, delay)
    return
  }
  res.writeHead(200, { 'Content-Type': 'text/html' })
  res.end(`<!doctype html><html><body><script>
    window.__events = [];
    window.startPoll = (delay, serverDelay) => {
      setTimeout(async () => {
        window.__events.push({ kind: 'fire', pageNow: Date.now() });
        await fetch('/api/poll?delay=' + serverDelay);
        window.__events.push({ kind: 'done', pageNow: Date.now() });
      }, delay);
    };
  </script></body></html>`)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}/`

const browser = await chromium.launch()
try {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await page.goto(url)
  await page.evaluate(() => {
    window.__preFetch = fetch('/api/poll?delay=300')
  })
  await new Promise((r) => setTimeout(r, 50))

  const clock = await pageClock(page, { path: '/api/poll' })
  await page.evaluate(() => window.__preFetch)
  await new Promise((r) => setTimeout(r, 50))

  await clock.hold()
  await page.evaluate(() => window.startPoll(500, 1200))
  const t0 = Date.now()
  await clock.advance(500)
  const wallMs = Date.now() - t0
  const events = await page.evaluate(() => window.__events)
  const done = events.some((e) => e.kind === 'done')
  if (!done) {
    console.error(`FAIL: advance(500) returned in ${wallMs}ms before the 1200ms probe settled (inFlight underflow)`, events)
    process.exitCode = 1
  } else {
    console.log(`PASS: advance(500) waited ${wallMs}ms for the 1200ms probe to settle`)
  }
  await ctx.close()
} finally {
  await browser.close()
  server.close()
}
