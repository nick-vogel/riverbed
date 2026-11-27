import { describe, expect, it } from 'vitest'

import { DEMO_ITEMS } from '../src/fixtures/demoData'
import { CAPTURE_DISPLAY } from './Walkthrough'

// The video's capture frame is the one consumer with NO other gate on it.
// `tsc --noEmit` type-checks this file but never evaluates it, and no app-side
// gate bundles it — Remotion does that through its own webpack config, only
// when someone runs `pnpm video:render`. So the regression this phase is most
// exposed to here (the article body rendered twice) needs a runtime assertion.
describe('video capture frame', () => {
  const body = DEMO_ITEMS[0].articleBodyMarkdown

  it('shows the article body exactly once', () => {
    // Before this phase the body was CONCATENATED after the rendered template.
    // Now `{{content}}` lives inside the template, so renderBody places it. If
    // the old concatenation were left in as well, the frame would show the
    // article twice — footage that looks entirely plausible and would ship.
    const occurrences = CAPTURE_DISPLAY.split(body).length - 1
    expect(occurrences).toBe(1)
  })

  it('shows the real article body, not the old placeholder', () => {
    expect(CAPTURE_DISPLAY).toContain(body)
    expect(CAPTURE_DISPLAY).not.toContain('<full article content as markdown>')
  })

  it('shows the header block above the body', () => {
    // The frame advertises what the product delivers, so it has to carry the
    // same header block a real capture does.
    for (const key of ['title:', 'url:', 'source:', 'published:', 'extraction:', 'why:']) {
      expect(CAPTURE_DISPLAY).toContain(key)
    }
    expect(CAPTURE_DISPLAY.indexOf('why:')).toBeLessThan(CAPTURE_DISPLAY.indexOf(body))
  })

  it('renders no unsubstituted tokens', () => {
    expect(CAPTURE_DISPLAY).not.toMatch(/\{\{\s*[a-zA-Z]+\s*\}\}/)
  })
})
