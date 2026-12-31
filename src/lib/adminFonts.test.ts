import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import postcss from 'postcss'
import { describe, expect, it, vi } from 'vitest'

// The CHEAP half of the admin font guard. The authority is
// `scripts/gate-admin-fonts.mjs`, which loads /admin in a browser and measures
// what the headings actually paint in.
//
// WHY THE SPLIT, because it was learned the expensive way. The defect
// (2026-08-06) was visual: Payload's tokens hard-code
// `--font-family-sans: 'Inter'`, nothing served Inter to /admin, and every
// heading fell to the browser default serif while the suite stayed green.
// Three rounds of static tests then tried to prove the fix from this file
// alone, and each one missed a different way the CSS can read correctly while
// the browser disagrees:
//
//   round 1 — pinned the stylesheet's contents, never that anything loads it
//   round 2 — parsed with a regex over brace pairs, so a wrapping at-rule was
//             invisible; `@media` around the tokens passed
//   round 3 — parsed with postcss but read only AT-RULE ancestry, so nesting
//             the block inside a plain rule passed, and nothing asserted which
//             declaration wins
//
// The pattern was not three bugs. It was one: a static test that judges the
// cascade is reimplementing the cascade, and the cascade has more rules than
// anyone will enumerate. So this file no longer tries. It asserts only what
// reading a file can honestly prove, and the browser gate proves the rest.
//
// Do not add a cascade assertion here. Add it to the gate, where it can be
// measured instead of modelled.

const root = path.resolve(__dirname, '../..')

const OVERRIDES = 'src/payload-overrides.css'

const sheet = postcss.parse(readFileSync(path.join(root, OVERRIDES), 'utf8'), { from: OVERRIDES })

// The stylesheets the admin route puts in the document head, in order. Read off the
// route's own `head()`, so a commented-out or unused import cannot pass for a link.
// The server functions are stubbed because they reach the Payload config, and no
// link depends on them.
vi.mock('@/app/_payload/server.functions.js', () => ({
  getLayoutDataFn: vi.fn(),
  serverFunctionHandler: vi.fn(),
}))

// Vitest answers every stylesheet import with an empty string, so each one is named
// here by the path the route imports. A path the route stops using stays empty.
vi.mock('@/payload-foundation.css?url', () => ({ default: 'payload-foundation.css' }))
vi.mock('@payloadcms/ui/css/app.css?url', () => ({ default: '@payloadcms/ui/css/app.css' }))
vi.mock('@/payload-overrides.css?url', () => ({ default: 'payload-overrides.css' }))

const adminStylesheets = async () => {
  const { Route } = await import('@/app/_payload')
  const head = await Route.options.head?.({} as never)
  return (head?.links ?? [])
    .filter((link) => link?.rel === 'stylesheet')
    .map((link) => link?.href)
}

describe('admin panel fonts (static half)', () => {
  it('links the admin sheets from the admin route, with the overrides last', async () => {
    // The order the panel is built on: the tokens and resets, then Payload's own
    // components and globals, then ours. A link is what makes the sheets load on
    // /admin and nowhere else (riverbed#98).
    expect(await adminStylesheets()).toEqual([
      'payload-foundation.css',
      '@payloadcms/ui/css/app.css',
      'payload-overrides.css',
    ])
  })

  it('points both font tokens at Geist', () => {
    // Deliberately NOT a cascade assertion: it does not care where the
    // declaration sits or which one wins, only that the sheet still names the
    // families the gate then verifies in a browser.
    const declared = new Map<string, string[]>()
    sheet.walkDecls(/^--font-family-(sans|mono)$/, (decl) => {
      declared.set(decl.prop, [...(declared.get(decl.prop) ?? []), decl.value])
    })

    expect([...declared.keys()].sort()).toEqual(['--font-family-mono', '--font-family-sans'])
    expect(declared.get('--font-family-sans')!.some((v) => v.includes('Geist Sans'))).toBe(true)
    expect(declared.get('--font-family-mono')!.some((v) => v.includes('Geist Mono'))).toBe(true)
  })

  it('gives every @font-face a family and a file that exists on disk', () => {
    // The one failure the browser gate cannot report usefully: a renamed or
    // deleted woff2 is silent in the browser, and catching it in CI beats
    // catching it in a gate someone has to remember to run.
    const families: string[] = []

    sheet.walkAtRules('font-face', (face) => {
      let family: string | undefined
      let src: string | undefined
      face.walkDecls((decl) => {
        if (decl.prop === 'font-family') family = decl.value.replace(/^['"]|['"]$/g, '')
        if (decl.prop === 'src') src = decl.value
      })

      expect(family, `an @font-face declares no font-family: ${face.toString()}`).toBeTruthy()
      families.push(family as string)
      expect(src, `@font-face for ${family} declares no src`).toBeTruthy()

      // Any quote style, every source in a multi-source list. A `data:` URI or
      // a cache-busting query is a URL with no file behind it by design, so
      // neither is checked against disk.
      const urls = [...(src as string).matchAll(/url\(\s*['"]?([^)'"]+)['"]?\s*\)/g)]
        .map((m) => m[1].trim())
        .filter((url) => !url.startsWith('data:'))
        .map((url) => url.split('?')[0])
      expect(urls.length, `@font-face for ${family} has a src with no file url`).toBeGreaterThan(0)

      for (const url of urls) {
        expect(
          existsSync(path.join(root, 'public', url)),
          `@font-face for ${family} points at missing ${url}`,
        ).toBe(true)
      }
    })

    // Both families the tokens name must be defined here. Extra faces (an
    // italic, a static weight) are fine.
    for (const required of ['Geist Sans', 'Geist Mono']) {
      expect(families, `no @font-face declares ${required}`).toContain(required)
    }
  })
})
