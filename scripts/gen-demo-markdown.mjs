// Regenerates `articleBodyMarkdown` on every item in src/fixtures/demoData.ts
// by running each item's `articleBody` through the REAL converter
// (src/lib/articleToMarkdown.ts) in Node.
//
// Why a pre-converted fixture instead of calling the converter at render time:
// both consumers of this fixture are browser bundles. /demo is client-only, and
// video/Walkthrough.tsx is bundled by Remotion's own webpack. turndown ships a
// `browser` field but NO `exports` field, so which build a bundler resolves
// depends on the conditions it applies, and Vite does not apply the `browser`
// condition on its SSR/RSC pass. Rather than depend on that resolving
// correctly in two separate bundlers, the conversion happens here, once, in
// Node — and demoData.ts stays the zero-import pure-data module
// gate-demo-fixture.mjs requires.
//
// Local dev tool, like `pnpm video:render` — not run in CI. CI instead PROVES
// the checked-in values are current: src/fixtures/demoData.test.ts re-converts
// every articleBody and asserts equality, so a stale fixture fails the suite
// rather than silently shipping the wrong demo. Run this script whenever an
// articleBody or the converter changes.
//
// Imports a .ts module directly, which needs Node's native type stripping
// (>= 22.18, or >= 22.6 with --experimental-strip-types). That constraint is
// fine HERE precisely because this is local-only; the CI-side check is the
// vitest one, which goes through vitest's own transform and so has no Node
// version floor.
import { readFileSync, writeFileSync } from 'node:fs'

import { runnerImport } from 'vite'

import { runFromRepoRoot } from './lib/repo-root.mjs'

runFromRepoRoot()

const FIXTURE = 'src/fixtures/demoData.ts'

// Through Vite, because the converter's own imports carry no file extension and Node does not resolve those.
const { module: converter } = await runnerImport('./src/lib/articleToMarkdown.ts', { configFile: false })
const { convertArticleHtml } = converter
const { DEMO_ITEMS } = await import('../src/fixtures/demoData.ts')

let src = readFileSync(FIXTURE, 'utf8')
let changed = 0

for (const item of DEMO_ITEMS) {
  const markdown = convertArticleHtml(item.articleBody)
  if (!markdown.trim()) {
    console.error(`FAIL: ${item.id} converted to an empty body — check its articleBody`)
    process.exit(1)
  }

  // Locate this item's object literal: from its `id:` line to the first line
  // that closes an object at the array's indent level.
  const idAnchor = `    id: '${item.id}',`
  const start = src.indexOf(idAnchor)
  if (start === -1) {
    console.error(`FAIL: could not locate item ${item.id} in ${FIXTURE}`)
    process.exit(1)
  }
  const end = src.indexOf('\n  },', start)
  if (end === -1) {
    console.error(`FAIL: could not find the end of item ${item.id}`)
    process.exit(1)
  }

  const block = src.slice(start, end)
  const line = `    articleBodyMarkdown: ${JSON.stringify(markdown)},`

  // Replace an existing line if present, otherwise insert immediately before
  // `publishedAt:` so the generated field always lands in the same place.
  let next
  if (/^ {4}articleBodyMarkdown: .*$/m.test(block)) {
    next = block.replace(/^ {4}articleBodyMarkdown: .*$/m, line)
  } else {
    const at = block.indexOf('    publishedAt:')
    if (at === -1) {
      console.error(`FAIL: item ${item.id} has no publishedAt line to anchor against`)
      process.exit(1)
    }
    next = `${block.slice(0, at)}${line}\n${block.slice(at)}`
  }

  if (next !== block) changed += 1
  src = src.slice(0, start) + next + src.slice(end)
}

writeFileSync(FIXTURE, src)
console.log(
  changed === 0
    ? `gen-demo-markdown: ${DEMO_ITEMS.length} items already current, no change`
    : `gen-demo-markdown: rewrote ${changed} of ${DEMO_ITEMS.length} items in ${FIXTURE}`,
)
