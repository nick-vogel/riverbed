import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()

const loadSeededPages = () => {
  const src = readFileSync(join(ROOT, 'scripts/seed-marketing-copy.mjs'), 'utf8')
  const slice = (start: string, end: string) => {
    const s = src.indexOf(start)
    const e = src.indexOf(end, s)
    if (s === -1 || e === -1) throw new Error(`Missing marker ${start}..${end}`)
    return src.slice(s, e)
  }
  const code = [
    slice('const rt =', '// Answered identically'),
    ';',
    slice('const FREE_TIER_ANSWER =', '// Password login'),
    ';',
    slice('const home = {', '// PATCH the page'),
    ';',
    '({ home, privacy, faq, features })',
  ].join('\n')
  return vm.runInNewContext(code) as {
    home: unknown
    privacy: { layout: Array<{ body: { root: { children: Array<{ children: Array<{ text: string }> }> } } }> }
    faq: unknown
    features: unknown
  }
}

describe('Attack 2: /privacy instructs waitlist-only visitors to email us with no contact email anywhere on the site', () => {
  it('provides an email address or mailto link on /privacy or the marketing layout when instructing users to email us', () => {
    const pages = loadSeededPages()
    const privacyText = pages.privacy.layout
      .flatMap((b) => b.body.root.children.flatMap((p) => p.children.map((c) => c.text)))
      .join('\n')

    expect(privacyText).toMatch(/email us/i)

    const layoutSrc = readFileSync(join(ROOT, 'src/components/MarketingLayout.tsx'), 'utf8')
    const slugSrc = readFileSync(join(ROOT, 'src/app/_frontend/$slug.tsx'), 'utf8')
    const blocksSrc = readFileSync(join(ROOT, 'src/components/MarketingBlocks.tsx'), 'utf8').replace(
      'you@example.com',
      '',
    )
    const publicSurface = [privacyText, layoutSrc, slugSrc, blocksSrc].join('\n')

    const emailMatches = publicSurface.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) ?? []
    const hasMailto = /mailto:/i.test(publicSurface)

    expect(emailMatches.length > 0 || hasMailto).toBe(true)
  })
})
