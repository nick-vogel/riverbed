// Phase 2 Step 3 gate, consumer 3: video/Walkthrough.tsx still BUNDLES.
//
// `tsc --noEmit` is not sufficient and the plan previously implied it was. tsc
// type-checks this file but never bundles it, and Remotion compiles it through
// its OWN webpack config — separate from Vite, and exercised by no other gate
// in this repo. A module-resolution failure introduced here (importing the
// server-only converter, say, whose package ships a `browser` field but no
// `exports` field) would surface only when someone ran `pnpm video:render`,
// long after this phase closed.
//
// Bundling WITHOUT rendering any frames is the whole trick: it exercises the
// resolution graph in seconds instead of the minutes a real render costs.
//
// Local/manual gate, like `pnpm video:render` — Remotion is a devDependency
// deliberately kept out of the app bundle (see gate-video-shared-fixture.mjs),
// and this needs no browser, only webpack.
//
// WHAT THIS GATE'S RULE IS, EXACTLY: `video/index.ts` resolves and bundles into
// a servable Remotion site. Nothing about a RENDERED FRAME is in scope here, and
// the frame's content is asserted at run time by `video/Walkthrough.test.ts`,
// which can evaluate the module directly. A bundle cannot see it, because
// `CAPTURE_DISPLAY` is computed when the bundle runs, not inlined into it.
import { existsSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

console.log('Bundling video/index.ts through Remotion webpack (no frames rendered)…')
const started = Date.now()

let serveUrl
try {
  const { bundle } = await import('@remotion/bundler')
  serveUrl = await bundle({ entryPoint: require.resolve('../video/index.ts') })
} catch (err) {
  console.error('FAIL: Remotion bundle did not complete')
  console.error(err?.stack || String(err))
  process.exit(1)
}

console.log(`     bundled in ${((Date.now() - started) / 1000).toFixed(1)}s → ${serveUrl}`)

// The bundle's OUTPUT, not merely the absence of a throw. `bundle()` resolving
// is not the same claim as "a servable site exists on disk": the site is what
// `renderMedia` is later pointed at, and an empty or html-less directory fails
// there rather than here.
const siteDir = serveUrl.startsWith('file://') ? fileURLToPath(serveUrl) : serveUrl
assert(existsSync(siteDir), `the bundle produced a site directory on disk (${siteDir})`)

const entries = existsSync(siteDir) ? readdirSync(siteDir) : []
assert(entries.includes('index.html'), `the site directory carries the index.html a render is served (${entries.length} entries)`)

const bundleJs = entries.filter((e) => e.endsWith('.js'))
assert(bundleJs.length > 0, `the site directory carries compiled javascript (${bundleJs.length} .js files)`)

if (failures > 0) {
  console.error(`gate-video-bundle: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-video-bundle: all assertions passed (frame content lives in video/Walkthrough.test.ts)')
