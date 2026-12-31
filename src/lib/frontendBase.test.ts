import { readFileSync } from 'node:fs'
import path from 'node:path'
import postcss, { type AtRule, type Root } from 'postcss'
import { describe, expect, it } from 'vitest'

// The public pages and the reader load `src/frontend-base.css` in place of the whole
// admin sheet (riverbed#98). Two parts of it are copies, because the packages export
// no file that holds only those rules. These tests fail when a copy goes stale.

const root = path.resolve(__dirname, '../..')
const parse = (file: string) => postcss.parse(readFileSync(path.join(root, file), 'utf8'), { from: file })

const base = parse('src/frontend-base.css')

/** Every rule inside `@layer payload-default`, one entry per rule, whitespace collapsed. */
const layerRules = (sheet: Root) => {
  const layer = sheet.nodes.find(
    (node): node is AtRule => node.type === 'atrule' && node.name === 'layer' && Boolean(node.nodes),
  )
  return (layer?.nodes ?? [])
    .filter((node) => node.type !== 'comment')
    .map((node) => node.toString().replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' '))
}

const fontTokens = (sheet: Root) => {
  const tokens: Record<string, string> = {}
  sheet.walkDecls(/^--font-family-(sans|mono)$/, (decl) => {
    tokens[decl.prop] = decl.value
  })
  return tokens
}

describe('the frontend base sheet', () => {
  it('carries the global rules of the installed Payload app.css, unchanged', () => {
    const payload = layerRules(parse('node_modules/@payloadcms/ui/dist/css/app.css'))
    // Guards the reading itself: an app.css that moved its rules would compare as [].
    expect(payload.length).toBeGreaterThan(5)
    expect(layerRules(base)).toEqual(payload)
  })

  it('names the same font tokens as the admin overrides', () => {
    const admin = fontTokens(parse('src/payload-overrides.css'))
    expect(Object.keys(admin)).toHaveLength(2)
    expect(fontTokens(base)).toEqual(admin)
  })
})
