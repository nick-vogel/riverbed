// The walkthrough video's palette must equal the site's design tokens, for BOTH
// themes. src/globals.css is the source of truth and video/palette.ts follows it.
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { PALETTES, TOKEN_FOR_KEY, type VideoTheme } from './palette'

const css = readFileSync(new URL('../src/globals.css', import.meta.url), 'utf8')

/**
 * The custom properties of the top-level `[data-theme='<theme>']` block.
 *
 * NOT a search over the whole file: `--background` appears in several blocks. The
 * selector is anchored to the start of a line and must open its block at once,
 * because `@custom-variant dark (&:is([data-theme='dark'] *));` and
 * `html[data-theme='dark'] [data-frontend]` both hold the same text.
 */
const tokensFor = (theme: VideoTheme): Record<string, string> => {
  const open = new RegExp(`^\\[data-theme='${theme}'\\]\\s*\\{`, 'm').exec(css)
  if (!open) throw new Error(`no top-level [data-theme='${theme}'] block in globals.css`)
  // The declarations run to the first brace: a nested block would hide the ones after it.
  const body = css.slice(open.index + open[0].length).split(/[{}]/, 1)[0]
  return Object.fromEntries([...body.matchAll(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/gim)].map((m) => [m[1], m[2].trim()]))
}

describe.each(['light', 'dark'] as const)('the %s palette', (theme) => {
  it('gives every key the value of its token', () => {
    const tokens = tokensFor(theme)
    const declared = Object.fromEntries(
      Object.entries(TOKEN_FOR_KEY).map(([key, token]) => [key, tokens[token]?.toLowerCase() ?? `${token} is not declared`]),
    )
    const used = Object.fromEntries(Object.entries(PALETTES[theme]).map(([key, value]) => [key, value.toLowerCase()]))
    // Whole objects, so a key with no token and a token with no key both fail.
    expect(used).toEqual(declared)
  })
})
