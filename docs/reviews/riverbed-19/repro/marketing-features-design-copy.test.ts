import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()

describe('Attack 9: MarketingFeatures.jsx design copy still claims feeds are cached on your device', () => {
  it('does not claim feeds are cached on the device while public/sw.js is a pure passthrough', () => {
    const swSrc = readFileSync(join(ROOT, 'public/sw.js'), 'utf8')
    expect(swSrc).toContain('no offline cache')

    const designSrc = readFileSync(join(ROOT, 'docs/design/components/MarketingFeatures.jsx'), 'utf8')
    expect(designSrc).not.toMatch(/cached on your device/i)
  })
})
