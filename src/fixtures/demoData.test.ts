import { describe, expect, it } from 'vitest'

import { convertArticleHtml } from '../lib/articleToMarkdown'
import { DEMO_ITEMS } from './demoData'

// The drift guard for the pre-converted demo fixture.
//
// `articleBodyMarkdown` is checked in rather than converted at render time,
// because both of its consumers (/demo and video/Walkthrough.tsx) are browser
// bundles and the converter is server-only. That buys bundle purity and a
// deterministic demo, and it costs the usual price of any generated artifact:
// it can go stale silently. So the value is re-derived here and compared.
//
// This lives in vitest rather than in a .mjs gate on purpose: a .mjs script
// cannot import the TypeScript converter without Node's native type stripping,
// which has a Node-version floor. vitest transpiles it through its own
// pipeline, so this runs identically on any Node CI happens to use.
// scripts/gate-demo-fixture.mjs shells out to it, the same way
// gate-templates.mjs shells out to the captureTemplate unit test.
describe('demoData fixture', () => {
  it('has a pre-converted articleBodyMarkdown for every item', () => {
    expect(DEMO_ITEMS.length).toBeGreaterThanOrEqual(5)
    for (const item of DEMO_ITEMS) {
      expect(typeof item.articleBodyMarkdown, `${item.id}`).toBe('string')
      expect(item.articleBodyMarkdown.trim(), `${item.id} has a non-empty body`).not.toBe('')
    }
  })

  it('matches a fresh Node-side conversion of every articleBody', () => {
    // Re-run `node scripts/gen-demo-markdown.mjs` when this fails: either an
    // articleBody was edited without regenerating, or the converter's output
    // changed and the demo and video would otherwise keep showing the old
    // rendering.
    for (const item of DEMO_ITEMS) {
      expect(item.articleBodyMarkdown, `${item.id} is stale — re-run scripts/gen-demo-markdown.mjs`).toBe(
        convertArticleHtml(item.articleBody),
      )
    }
  })

  it('converts to markdown, not to the raw HTML it came from', () => {
    // Guards the degenerate pass where articleBodyMarkdown was set to
    // articleBody verbatim: that would satisfy "non-empty" and would render a
    // wall of tags in the demo capture.
    for (const item of DEMO_ITEMS) {
      expect(item.articleBodyMarkdown, `${item.id}`).not.toBe(item.articleBody)
      expect(item.articleBodyMarkdown, `${item.id} carries no HTML tags`).not.toMatch(/<[a-z/][^>]*>/i)
    }
  })
})
