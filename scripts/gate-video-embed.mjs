// v1.5 Phase 4 Step 3 gate (AC 13, minus its iOS Safari device-check half,
// which closes in Phase 5 Step 3 against the deployed host — see the phase
// plan's AC ledger note): mp4 size budget, hero embed attributes, the video
// actually loading (checked BEFORE the LCP assertion, so a broken/404'd
// embed can't vacuously pass "LCP is not the video" by virtue of nothing
// having loaded), reduced-motion behavior, and LCP element identity.
//
// EXTENDED by v1.5 Phase 5 Step 2 (2026-08-03) for the light/dark variants:
// per-file size budget, exact frame count, per-theme src AND poster selection,
// swap-on-toggle without a reload, only-the-active-variant-is-fetched, and the
// reduced-motion dark case (where the poster is the ONLY thing a visitor sees,
// so a poster that does not swap leaves that visitor with the original defect).
//
// ⚠ NEEDS `ffprobe` ON THE PATH, to count the frames. It comes with ffmpeg
// (`brew install ffmpeg`).
import { execFileSync } from 'node:child_process'
import { statSync } from 'node:fs'

import { chromium } from 'playwright'
import { runFromRepoRoot } from './lib/repo-root.mjs'
import { requireLane } from './lib/lane.mjs'

// Run in THIS checkout, whatever directory the caller is standing in. Must come
// before any relative path or spawned child. See lib/repo-root.mjs.
runFromRepoRoot()

const BASE = (await requireLane({ server: true })).base
const MAX_BYTES = 8 * 1024 * 1024

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

const THEMES = ['light', 'dark']
const mp4For = (t) => `public/video/riverbed-walkthrough-${t}.mp4`

// Per-file size budget and exact duration, for BOTH variants. The budget is per
// file because a visitor fetches exactly one, which the network assertion below
// proves rather than assumes.
for (const theme of THEMES) {
  const stat = statSync(mp4For(theme))
  assert(stat.size <= MAX_BYTES, `${theme} mp4 is <= 8MB (${(stat.size / 1024 / 1024).toFixed(2)} MB)`)

  // Assert FRAMES, not container duration. 270 frames at 30fps is 9.0s exactly,
  // but h264 muxing makes ffprobe report 9.045333 on a correct artifact, so an
  // equality check against the duration would go red on a good file.
  const frames = Number(
    execFileSync('ffprobe', [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-count_frames',
      '-show_entries', 'stream=nb_read_frames',
      '-of', 'default=nokey=1:noprint_wrappers=1',
      mp4For(theme),
    ]).toString().trim(),
  )
  assert(frames === 270, `${theme} mp4 is exactly 270 frames (got ${frames})`)
}

const browser = await chromium.launch({ headless: true })

// 1. Normal visit: hero attrs present, video actually loads, LCP is not the video.
{
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' })

  const video = page.locator('[data-testid="hero-video"]')
  await video.waitFor({ state: 'attached', timeout: 5000 })
  assert(await video.getAttribute('autoplay') !== null, 'hero video has autoplay')
  assert(await video.getAttribute('muted') !== null, 'hero video has muted')
  assert(await video.getAttribute('loop') !== null, 'hero video has loop')
  assert(await video.getAttribute('playsinline') !== null, 'hero video has playsinline')
  // Poster is a CSS background-image on the wrapping container, not the
  // native <video poster> attribute — deliberately, so it doesn't register
  // as an LCP candidate (see the LCP assertion below and the component's
  // own comment for why).
  const bgImage = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="hero-video"]')
    return el?.parentElement ? getComputedStyle(el.parentElement).backgroundImage : null
  })
  assert(Boolean(bgImage && bgImage.includes('riverbed-walkthrough-light-poster')), `hero video's container has the light poster as a CSS background-image (${bgImage})`)

  // Video actually loads (not just present in markup) — checked before the
  // LCP assertion, so a broken embed can't pass that check vacuously.
  const videoLoaded = await page
    .waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="hero-video"]')
        return el instanceof HTMLVideoElement && el.readyState >= 2
      },
      undefined,
      { timeout: 8000 },
    )
    .then(() => true)
    .catch(() => false)
  assert(videoLoaded, 'hero video reaches readyState >= 2 (HAVE_CURRENT_DATA) — actually loaded, not just present in markup')

  const videoRes = await ctx.request.get(`${BASE}/video/riverbed-walkthrough-light.mp4`)
  assert(videoRes.status() === 200, `direct GET of the mp4 succeeds (${videoRes.status()})`)
  assert(Number(videoRes.headers()['content-length'] ?? 0) > 0, 'mp4 response has a non-zero Content-Length')

  // LCP element identity — lightweight PerformanceObserver probe rather than
  // a full Lighthouse CLI run (that's Phase 5's production-host job, AC 16).
  const lcpTag = await page.evaluate(
    () =>
      new Promise((resolve) => {
        new PerformanceObserver((list) => {
          const entries = list.getEntries()
          const last = entries[entries.length - 1]
          resolve(last?.element?.tagName ?? null)
        }).observe({ type: 'largest-contentful-paint', buffered: true })
        setTimeout(() => resolve('TIMEOUT'), 3000)
      }),
  )
  // The probe answers null or 'TIMEOUT' when it read no element, and neither is
  // an answer to the question.
  assert(
    lcpTag !== null && lcpTag !== 'TIMEOUT' && lcpTag !== 'VIDEO',
    `an LCP element was read and it is not the <video> (was: ${lcpTag})`,
  )

  await ctx.close()
}

// 2. prefers-reduced-motion: poster shown, manual play control, no autoplay src.
{
  const ctx = await browser.newContext({ reducedMotion: 'reduce' })
  const page = await ctx.newPage()
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' })
  await page.waitForTimeout(300)

  const src = await page.locator('[data-testid="hero-video"]').getAttribute('src')
  assert(!src, `reduced motion: video has no src assigned (autoplay never triggered) (got: ${src})`)
  const playButton = page.locator('[data-testid="hero-video-play"]')
  assert((await playButton.count()) === 1, 'reduced motion: manual play control is shown')

  await playButton.click()
  const srcAssigned = await page
    .waitForFunction(
      () => document.querySelector('[data-testid="hero-video"]')?.getAttribute('src'),
      undefined,
      { timeout: 4000 },
    )
    .then(() => true)
    .catch(() => false)
  assert(srcAssigned, 'reduced motion: clicking the manual play control starts loading the video')

  await ctx.close()
}

// 3. Per-theme selection. Each theme must drive BOTH the mp4 src and the
//    poster background-image, and must fetch ONLY its own variant.
for (const theme of THEMES) {
  const ctx = await browser.newContext({ colorScheme: theme })
  const page = await ctx.newPage()

  // Record every video request so "only the active variant is fetched" is a
  // measured fact rather than an inference from the src attribute. Reading the
  // attribute alone would pass even if the other file had been fetched and
  // discarded.
  const requested = new Set()
  page.on('request', (r) => {
    const u = r.url()
    if (u.includes('/video/') && u.endsWith('.mp4')) requested.add(u.split('/').pop())
  })

  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' })
  await page.waitForFunction(
    () => Boolean(document.querySelector('[data-testid="hero-video"]')?.getAttribute('src')),
    undefined,
    { timeout: 8000 },
  )

  const applied = await page.evaluate(() => document.documentElement.getAttribute('data-theme'))
  assert(applied === theme, `colorScheme:${theme} resolves to data-theme="${theme}" (got ${applied})`)

  const src = await page.locator('[data-testid="hero-video"]').getAttribute('src')
  assert(
    src === `/video/riverbed-walkthrough-${theme}.mp4`,
    `${theme}: video src is the ${theme} variant (got ${src})`,
  )

  const bg = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="hero-video"]')
    return el?.parentElement ? getComputedStyle(el.parentElement).backgroundImage : null
  })
  assert(
    Boolean(bg && bg.includes(`riverbed-walkthrough-${theme}-poster`)),
    `${theme}: poster background-image is the ${theme} variant (got ${bg})`,
  )

  const active = `riverbed-walkthrough-${theme}.mp4`
  for (let i = 0; i < 40 && !requested.has(active); i++) await page.waitForTimeout(200)
  assert(requested.has(active), `${theme}: the ${theme} variant was fetched (fetched: ${[...requested].join(', ') || 'none'})`)
  const other = theme === 'light' ? 'dark' : 'light'
  assert(
    !requested.has(`riverbed-walkthrough-${other}.mp4`),
    `${theme}: the ${other} variant was never fetched (fetched: ${[...requested].join(', ') || 'none'})`,
  )

  await ctx.close()
}

// 4. Swap on toggle, WITHOUT a reload. A first-paint-only implementation
//    passes case 3 and fails here, which is the whole point of this case.
{
  const ctx = await browser.newContext({ colorScheme: 'light' })
  const page = await ctx.newPage()
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' })
  await page.waitForFunction(
    () => Boolean(document.querySelector('[data-testid="hero-video"]')?.getAttribute('src')),
    undefined,
    { timeout: 8000 },
  )

  const before = await page.locator('[data-testid="hero-video"]').getAttribute('src')
  assert(before?.includes('-light.mp4'), `toggle: starts on the light variant (got ${before})`)

  // Click the dark option in the header's theme control. No navigation, no
  // reload — the observer is what has to notice.
  await page.locator('[data-testid="theme-dark"]').first().click()

  // A Playwright timeout THROWS. Unguarded, a genuine regression here kills the
  // run before case 5 ever executes, and a partial run reads like a pass at a
  // glance. Swallow the timeout and let the assertion below report it.
  await page
    .waitForFunction(
      () => document.querySelector('[data-testid="hero-video"]')?.getAttribute('src')?.includes('-dark.mp4'),
      undefined,
      { timeout: 4000 },
    )
    .catch(() => {})
  const after = await page.locator('[data-testid="hero-video"]').getAttribute('src')
  assert(after?.includes('-dark.mp4'), `toggle: video src follows the toggle to dark (got ${after})`)

  const bgAfter = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="hero-video"]')
    return el?.parentElement ? getComputedStyle(el.parentElement).backgroundImage : null
  })
  assert(
    Boolean(bgAfter && bgAfter.includes('riverbed-walkthrough-dark-poster')),
    `toggle: poster follows the toggle to dark (got ${bgAfter})`,
  )

  await ctx.close()
}

// 5. Reduced motion in DARK. The poster is the only thing this visitor ever
//    sees, so a poster that does not swap leaves exactly the defect the
//    light/dark work exists to fix — and no mp4 may be fetched at all.
{
  const ctx = await browser.newContext({ colorScheme: 'dark', reducedMotion: 'reduce' })
  const page = await ctx.newPage()

  const requested = []
  page.on('request', (r) => {
    if (r.url().includes('/video/') && r.url().endsWith('.mp4')) requested.push(r.url())
  })

  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' })
  await page.waitForTimeout(300)

  const src = await page.locator('[data-testid="hero-video"]').getAttribute('src')
  assert(!src, `reduced motion + dark: no src assigned (got: ${src})`)
  assert(requested.length === 0, `reduced motion + dark: no mp4 fetched at all (fetched: ${requested.length})`)

  const bg = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="hero-video"]')
    return el?.parentElement ? getComputedStyle(el.parentElement).backgroundImage : null
  })
  assert(
    Boolean(bg && bg.includes('riverbed-walkthrough-dark-poster')),
    `reduced motion + dark: the DARK poster is shown (got ${bg})`,
  )

  await ctx.close()
}

await browser.close()

console.log(
  '\nNOTE: long-cache Cache-Control on the mp4/poster is DEFERRED to Phase 5 (production ' +
    'deploy) — both Nitro `routeRules` and `publicAssets` were tried (exact paths and a ' +
    'wildcard) and confirmed empirically to not reach these files in this app\'s actual ' +
    'static-serving path; a dedicated app-level server route was also tried and hit a ' +
    'separate framework quirk (a same-extension static file shadows a same-path app route). ' +
    'The right layer for this is the real deploy infrastructure (Traefik/Cloudflare), the ' +
    'same reasoning that already deferred AC 13\'s iOS Safari check to Phase 5 — see the ' +
    'phase plan\'s Execution log for the full investigation.',
)

if (failures > 0) {
  console.error(`gate-video-embed: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-video-embed: all assertions passed (cache-control check deferred to Phase 5)')
