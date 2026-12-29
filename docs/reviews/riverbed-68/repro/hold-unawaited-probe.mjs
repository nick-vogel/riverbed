import http from 'node:http'
import { chromium } from 'playwright'
import { pageClock } from '../../../../scripts/lib/page-clock.mjs'

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api/poll')) {
    setTimeout(() => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end('{"ok":true}')
    }, 400)
    return
  }
  res.writeHead(200, { 'Content-Type': 'text/html' })
  res.end(`<!doctype html><html><body><script>
    window.__events = [];
    window.startPoll = (delay) => {
      setTimeout(async () => {
        window.__events.push({ kind: 'fire', pageNow: Date.now() });
        await fetch('/api/poll');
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
  const clock = await pageClock(page, { path: '/api/poll' })
  await page.goto(url)
  await page.evaluate(() => window.startPoll(500))
  await clock.hold()
  await clock.advance(500)
  const events = await page.evaluate(() => window.__events)
  const fire = events.find((e) => e.kind === 'fire')
  const done = events.find((e) => e.kind === 'done')
  const drift = done && fire ? done.pageNow - fire.pageNow : -1
  if (!fire || !done || drift !== 0) {
    console.error(`FAIL: page time advanced ${drift}ms while hold()-fired probe was in flight (expected 0ms)`, events)
    process.exitCode = 1
  } else {
    console.log('PASS: page time stood still (0ms drift) while hold()-fired probe was in flight')
  }
  await ctx.close()
} finally {
  await browser.close()
  server.close()
}
