// Runs axe the way gate-a11y.mjs does on /features and / in both themes, with
// and without reduced motion, against the real MarketingLayout, MarketingBlocks
// and globals.css. No server, no database: the blocks below copy the seeded page.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import tailwind from '@tailwindcss/postcss'
import { chromium } from 'playwright'
import { build } from 'vite'

const REPO = resolve(import.meta.dirname, '../../../..')
const out = mkdtempSync(join(tmpdir(), 'rvbd34-'))
const PAGES = {
  '/features': [
    { blockType: 'featuresHeader', eyebrow: 'What Riverbed does', heading: 'Read widely. Keep deliberately. Own what you keep.', subheading: 'Every feature in Riverbed serves one idea. The items you choose to keep should be yours, in files you own, with the reason you kept them.' },
    { blockType: 'featureDeepDive', eyebrow: 'Your feeds', title: 'Bring everything over, keep your organization', bodyHtml: '<p>Import an OPML export and keep your folders from the file.</p>', points: ['OPML import', 'Three reading densities', 'Per-feed refresh'], visual: 'feeds', flip: false },
    { blockType: 'featureDeepDive', eyebrow: 'The keep', title: 'Save with a reason, not just a star', bodyHtml: '<p>A star is a promise you never keep.</p>', points: ['A one-line why-note', 'The one ember color', 'Searchable'], visual: 'keep', flip: true },
    { blockType: 'featureDeepDive', eyebrow: 'Your vault', title: 'Everything you keep is a file you own', bodyHtml: '<p>Each save is plain markdown.</p>', points: ['Plain markdown', 'No lock-in', 'Syncs'], visual: 'vault', flip: false },
    { blockType: 'waitlistCta', heading: 'Ready to keep what you read?', blurb: 'Join the waitlist.', buttonLabel: 'Join the waitlist' },
  ],
  '/': [
    { blockType: 'heroWithVideo', heading: 'Most of what you read disappears.', subheading: 'Riverbed saves the pieces worth keeping.', ctaLabel: 'Join the waitlist', ctaHref: '#waitlist' },
    { blockType: 'capabilityGrid', heading: 'Reading a lot is not the same.', subheading: 'Three versions.', items: [{ icon: 'Wind', title: 'It disappears', body: 'You forget.' }] },
    { blockType: 'editorialQuote', eyebrow: 'Why this happens', body: "That isn't a discipline problem and it isn't your fault. The tools were built to hold your attention.", emphasis: "it isn't your fault" },
    { blockType: 'featureCards', eyebrow: 'The plan', heading: 'Three steps to get started.', cards: [{ title: 'Bring your feeds over', body: 'Import your OPML.' }] },
    { blockType: 'featureDeepDive', eyebrow: 'A year from now', title: 'Your reading adds up.', bodyHtml: '<p>A library.</p>', points: ['Every save'], visual: 'vault', flip: false },
    { blockType: 'waitlistCta', heading: 'Be there when Riverbed opens.', blurb: 'Reading is free.', buttonLabel: 'Join the waitlist' },
    { blockType: 'faqList', items: [{ question: 'When does Riverbed open?', answerHtml: '<p>Not yet.</p>' }] },
  ],
}
const ID = join(REPO, 'src/__a11y_repro_entry.tsx')
await build({
  configFile: false, root: REPO, logLevel: 'error', publicDir: false,
  resolve: { alias: [{ find: /^@\//, replacement: join(REPO, 'src') + '/' }] },
  css: { postcss: { plugins: [tailwind({ base: REPO })] } },
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{
    name: 'entry', enforce: 'pre',
    resolveId: (id) => (id === ID ? ID : null),
    load: (id) => id === ID ? `
      import './globals.css'
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import { MarketingBlocks } from './components/MarketingBlocks'
      import { MarketingLayout } from './components/MarketingLayout'
      const pages = ${JSON.stringify(PAGES)}
      createRoot(document.getElementById('root')).render(
        <MarketingLayout><MarketingBlocks blocks={pages[location.pathname]} /></MarketingLayout>)` : null,
  }],
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: ID, formats: ['iife'], name: 'R', fileName: () => 'app.js', cssFileName: 'app' } },
})
const js = readFileSync(join(out, 'app.js'), 'utf8')
const css = readFileSync(join(out, 'app.css'), 'utf8')
const browser = await chromium.launch()
let hidden = 0
for (const path of Object.keys(PAGES)) for (const theme of ['light', 'dark']) for (const reducedMotion of ['no-preference', 'reduce']) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion })
  const page = await ctx.newPage()
  await page.addInitScript((t) => window.localStorage.setItem('payload-theme', t), theme)
  await page.route('http://repro.test/**', (r) => {
    const p = new URL(r.request().url()).pathname
    if (p === '/app.js') return r.fulfill({ contentType: 'text/javascript', body: js })
    if (p === '/app.css') return r.fulfill({ contentType: 'text/css', body: css })
    if (!PAGES[p]) return r.fulfill({ status: 404, body: '' })
    return r.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="en" data-theme="${theme}"><head><title>t</title><link rel="stylesheet" href="/app.css"></head><body data-frontend><div id="root"></div><script src="/app.js"></script></body></html>` })
  })
  await page.goto(`http://repro.test${path}`, { waitUntil: 'networkidle' })
  await page.waitForTimeout(1200)
  const blocks = await page.$$eval('.rb-reveal', (els) => ({ total: els.length, unseen: els.filter((e) => getComputedStyle(e).opacity === '0').length }))
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  const bad = violations.filter((v) => ['serious', 'critical'].includes(v.impact))
  if (reducedMotion === 'reduce') hidden += bad.length
  console.log(`${path} ${theme} motion=${reducedMotion}: ${blocks.unseen}/${blocks.total} sections at opacity 0; serious/critical: ${bad.length}`)
  for (const v of bad) for (const n of v.nodes) console.log(`    ${v.id}: ${n.html.slice(0, 150)}\n      ${n.any[0]?.message ?? ''}`)
  await ctx.close()
}
await browser.close()
rmSync(out, { recursive: true, force: true })
process.exit(hidden > 0 ? 1 : 0)
