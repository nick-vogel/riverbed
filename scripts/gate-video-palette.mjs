// v1.5 Phase 5 Step 1: the walkthrough video's palette must equal the site's
// design tokens, for BOTH themes.
//
// src/globals.css is the source of truth. video/palette.ts follows it. This
// gate fails when they disagree in either direction:
//   - a value in palette.ts that does not match its token
//   - a key in palette.ts that TOKEN_FOR_KEY does not map
//   - a mapped token that the stylesheet does not define
//
// Pure Node, no browser, no dev server. Runs in about a second.
//
// Mutation check (Step 1's gate requires it): change one value in
// src/globals.css, confirm this exits 1 naming that key and theme, then restore
// the file BY FILE COPY, never `git checkout --` (that stages the old blob and
// a later commit sweeps in a silent revert).

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const CSS_PATH = resolve(__dirname, '../src/globals.css')

let failures = 0
let checks = 0

const ok = (msg) => {
  checks += 1
  console.log(`  ok   ${msg}`)
}
const fail = (msg) => {
  checks += 1
  failures += 1
  console.error(`  FAIL ${msg}`)
}

/**
 * Pull one `[data-theme='<theme>'] { ... }` block out of the stylesheet and
 * return its custom properties.
 *
 * Deliberately NOT a global regex over the whole file: `--background` appears
 * in several blocks, and a loose match would silently read whichever came
 * last. This isolates the block first, then reads declarations inside it, so a
 * value can only ever come from the theme it belongs to.
 *
 * The selector is anchored to the START of a line and must be immediately
 * followed by `{`. A plain `indexOf` matched line 23's
 * `@custom-variant dark (&:is([data-theme='dark'] *));` instead of the real
 * declaration block, and the brace walk then ran from the wrong opening brace
 * and returned nothing — caught on this gate's first run. Anchoring is what
 * makes "the block for THIS theme" unambiguous, and the same trap applies to
 * `html[data-theme='dark'] [data-frontend]` further down the file.
 */
function tokensForTheme(css, theme) {
  const selector = `[data-theme='${theme}']`
  const blockStart = new RegExp(`^\\[data-theme='${theme}'\\]\\s*\\{`, 'm')
  const match = blockStart.exec(css)
  if (match === null) throw new Error(`no top-level ${selector} declaration block in globals.css`)

  const open = css.indexOf('{', match.index)
  if (open === -1) throw new Error(`malformed ${selector} block`)

  // Walk braces so a nested block cannot terminate the scan early.
  let depth = 0
  let end = -1
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1
    else if (css[i] === '}') {
      depth -= 1
      if (depth === 0) {
        end = i
        break
      }
    }
  }
  if (end === -1) throw new Error(`unterminated ${selector} block`)

  const body = css.slice(open + 1, end)
  const tokens = {}
  for (const line of body.split('\n')) {
    const m = line.match(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/i)
    if (m) tokens[m[1]] = m[2].trim()
  }
  return tokens
}

const { PALETTES, TOKEN_FOR_KEY } = await import('../video/palette.ts')

const css = readFileSync(CSS_PATH, 'utf8')

console.log('gate-video-palette: video palette vs src/globals.css design tokens\n')

for (const theme of ['light', 'dark']) {
  console.log(`[data-theme='${theme}']`)
  const tokens = tokensForTheme(css, theme)
  const palette = PALETTES[theme]

  if (!palette) {
    fail(`video/palette.ts has no "${theme}" palette`)
    continue
  }

  // Direction 1: every mapped key matches its token.
  for (const [key, token] of Object.entries(TOKEN_FOR_KEY)) {
    const declared = tokens[token]
    const used = palette[key]

    if (declared === undefined) {
      fail(`${key} -> ${token}: token is not declared in this block`)
      continue
    }
    if (used === undefined) {
      fail(`${key} -> ${token}: video/palette.ts has no value for this key`)
      continue
    }
    if (declared.toLowerCase() !== used.toLowerCase()) {
      fail(`${key} -> ${token}: palette has ${used}, globals.css has ${declared}`)
      continue
    }
    ok(`${key} = ${token} = ${declared}`)
  }

  // Direction 2: no palette key escapes the mapping. Without this, a key could
  // be added to the palette, never mapped, and never checked.
  const unmapped = Object.keys(palette).filter((k) => !(k in TOKEN_FOR_KEY))
  if (unmapped.length > 0) fail(`palette keys with no token mapping: ${unmapped.join(', ')}`)
  else ok('every palette key is mapped to a token')

  // Direction 3: no mapping points at a key the palette does not define.
  const missing = Object.keys(TOKEN_FOR_KEY).filter((k) => !(k in palette))
  if (missing.length > 0) fail(`mapped keys missing from the ${theme} palette: ${missing.join(', ')}`)
  else ok('every mapped key exists in the palette')

  console.log('')
}

// The two palettes must describe the same surface, or one theme could quietly
// carry a colour the other lacks.
const lightKeys = Object.keys(PALETTES.light).sort().join(',')
const darkKeys = Object.keys(PALETTES.dark).sort().join(',')
if (lightKeys !== darkKeys) fail('the light and dark palettes do not have the same key set')
else ok('light and dark palettes have identical key sets')

console.log(`\n${checks - failures}/${checks} passed`)
if (failures > 0) {
  console.error(`\ngate-video-palette FAILED with ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-video-palette passed')
