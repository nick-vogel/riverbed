// v1.5 Phase 4 Step 1 gate (AC 11): video/Walkthrough.tsx consumes the SAME
// fixture module the demo does (no second copy of the sample data), and the
// Remotion toolchain stays fully out of the app's Vite bundle — checked two
// ways: a grep over the actual build output, AND a static import-graph
// check that no file under src/ imports from video/ at all (the build-
// output grep alone could pass vacuously if a future refactor renames or
// minifies Remotion internals past a literal string match).
import { execSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { runFromRepoRoot } from './lib/repo-root.mjs'

// Run in THIS checkout, whatever directory the caller is standing in. Must come
// before any relative path or spawned child. See lib/repo-root.mjs.
runFromRepoRoot()

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

// 1. Shared fixture consumption — no second copy of the sample data.
//
// ⚠ A DELIBERATE STRUCTURAL CHECK, kept as one under RVBD #106. The constraint is
// "one fixture module, consumed twice", and nothing at run time can state it. The
// video is rendered offline by Remotion and never reaches a browser, and two
// copies of the sample data that happen to agree today render identically, so a
// rendered frame is silent on the exact defect this section exists to catch. The
// source is therefore the only place the rule is observable, and the three
// assertions below read it on purpose rather than for want of a better instrument.
const walkthroughSrc = readFileSync('video/Walkthrough.tsx', 'utf8')
assert(
  /from ['"]\.\.\/src\/fixtures\/demoData['"]/.test(walkthroughSrc),
  'video/Walkthrough.tsx imports ../src/fixtures/demoData',
)
const walkthroughLiteralItems = (walkthroughSrc.match(/DEMO_ITEMS\s*=|DEMO_FEEDS\s*=|DEMO_FOLDERS\s*=/g) ?? []).length
assert(walkthroughLiteralItems === 0, 'video/Walkthrough.tsx does not define its own copy of DEMO_ITEMS/DEMO_FEEDS/DEMO_FOLDERS')
assert(!/export const DEMO_ITEMS/.test(walkthroughSrc), 'demoData.ts remains the single source (Walkthrough.tsx does not re-export its own fixture)')

// 2. Static import-graph check: no file under src/ resolves into video/.
const srcFiles = []
const walk = (dir) => {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry)
    if (statSync(p).isDirectory()) walk(p)
    else if (/\.(ts|tsx)$/.test(entry)) srcFiles.push(p)
  }
}
walk('src')
const offenders = srcFiles.filter((f) => {
  const src = readFileSync(f, 'utf8')
  return /from ['"]\.\.?\/.*video\//.test(src) || /from ['"]\.\.?\/video/.test(src)
})
assert(offenders.length === 0, `no file under src/ imports from video/ (found: ${offenders.join(', ') || 'none'})`)

// 3. Build output contains no Remotion code.
console.log('Building app (pnpm build)…')
execSync('pnpm build', { stdio: 'inherit' })
const buildDirs = ['.output', 'dist', '.vinxi'].filter((d) => existsSync(d))
assert(buildDirs.length > 0, `a build output directory exists (checked .output, dist, .vinxi; found: ${buildDirs.join(', ') || 'none'})`)

// ⚠ `registerRoot(` is NOT Remotion-specific and cannot stand alone.
//
// Tightened 2026-08-03. PostCSS also has a `registerRoot`, and adding
// `@openpanel/web` pulled rrweb — which bundles PostCSS — into a lazily-imported
// session-replay chunk. That chunk contains `ts.registerRoot(is)` from PostCSS's
// LazyResult, so the old bare pattern reported "build output contains Remotion
// code" against a build with no Remotion in it at all. A gate that cries wolf on an
// unrelated dependency gets muted, which is worse than the leak it was written for.
//
// The two package-level patterns are precise and stay as they are. The call-site
// heuristic exists to catch a MINIFIED copy whose import specifier was rewritten
// away, so it now has to co-occur with a Remotion API name that no other library
// uses. Any bundled Remotion root carries at least one of these.
const REMOTION_PACKAGE = /@remotion\/(bundler|renderer|cli)|from ["']remotion["']/
const REMOTION_CALL = /registerRoot\(/
const REMOTION_API = /delayRender\(|continueRender\(|useCurrentFrame\(|AbsoluteFill/

let remotionHits = []
const grepDir = (dir) => {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry)
    const s = statSync(p)
    if (s.isDirectory()) grepDir(p)
    else if (/\.(js|mjs|cjs)$/.test(entry)) {
      const content = readFileSync(p, 'utf8')
      if (REMOTION_PACKAGE.test(content) || (REMOTION_CALL.test(content) && REMOTION_API.test(content))) {
        remotionHits.push(p)
      }
    }
  }
}
for (const d of buildDirs) grepDir(d)
assert(remotionHits.length === 0, `build output contains no Remotion code (checked ${buildDirs.join(', ')}; hits: ${remotionHits.join(', ') || 'none'})`)

if (failures > 0) {
  console.error(`gate-video-shared-fixture: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-video-shared-fixture: all assertions passed')
