// Renders video/Walkthrough.tsx once per theme in THEMES, to the paths `outFor`
// and `posterFor` build. The homepage hero uses both files of the one theme it
// picks (see src/components/MarketingBlocks.tsx). Local-only command, never CI,
// because Remotion stays a devDependency and out of the app bundle (see
// gate-video-shared-fixture.mjs).
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { bundle } from '@remotion/bundler'
import { renderMedia, renderStill, selectComposition } from '@remotion/renderer'

const require = createRequire(import.meta.url)
const __dirname = dirname(fileURLToPath(import.meta.url))
// One pair of artifacts per theme. The hero fetches exactly ONE of them,
// chosen from `data-theme`, so the AC 13 size budget is per file rather than
// across the set.
const THEMES = ['light', 'dark']
// ⚠ GIVE A CHANGED VIDEO A NEW NUMBER, here and wherever else the name is written, and
// remove the old files. Browsers keep a video for hours under its name, and one that
// holds half of the old file joins it to the new one and stops with a decode error.
const outFor = (theme) => resolve(__dirname, `../public/video/riverbed-walkthrough-2-${theme}.mp4`)
const posterFor = (theme) => resolve(__dirname, `../public/video/riverbed-walkthrough-${theme}-poster.jpg`)
// Poster = the opening list frame: the branded, at-rest state the hero shows
// before playback (and the reduced-motion fallback).
const POSTER_FRAME = 8

// Deliberately lets @remotion/renderer manage its own Chrome Headless
// Shell rather than reusing Playwright's installed Chromium. An earlier
// version of this script reused Playwright's browser via
// `browserExecutable` to avoid a second ~200MB download, and that worked
// initially — but after many hours of this repo's Playwright-driven gate
// scripts launching browsers in the same session, the reused instance
// started hanging indefinitely with zero browser console output
// (`selectComposition` timing out on "Waiting for root component to load"
// even at a 90s timeout), while Remotion's own Chrome Headless Shell
// rendered correctly on the first try immediately after. The download only
// happens once per machine and is already cached here, so there's no
// actual repeat cost — reliability wins over the marginal disk-space
// saving.
const bundled = await bundle({
  entryPoint: require.resolve('../video/index.ts'),
})

for (const theme of THEMES) {
  // The theme rides the composition ID (video/Root.tsx registers one per theme
  // via defaultProps), NOT an input prop. An input prop has to be passed to
  // BOTH selectComposition and renderMedia to take effect, and passing it to
  // only one is a silent wrong-palette render rather than an error.
  const composition = await selectComposition({ serveUrl: bundled, id: `walkthrough-${theme}` })

  console.log(`Rendering ${theme} composition…`)
  await renderMedia({
    codec: 'h264',
    composition,
    serveUrl: bundled,
    outputLocation: outFor(theme),
    // The video is silent, but it needs its audio track: without one, WebKit on a slow
    // connection waits for almost the whole file. The default of 320k is a third of the file.
    enforceAudioTrack: true,
    audioBitrate: '8k',
  })
  console.log(`Rendered ${outFor(theme)}`)

  console.log(`Rendering ${theme} poster…`)
  await renderStill({
    composition,
    serveUrl: bundled,
    frame: POSTER_FRAME,
    output: posterFor(theme),
    imageFormat: 'jpeg',
    jpegQuality: 90,
    overwrite: true,
  })
  console.log(`Rendered ${posterFor(theme)}`)
}
