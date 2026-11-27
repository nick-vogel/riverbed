// Demo-parity Phase 3, Step 6 gate: the sample-data banner renders the committed
// constant, character for character (AC 22).
//
// The point is that the wording can change without reopening this AC. A gate
// that pinned the sentence would have to be edited every time the copy is
// reworded, and an assertion people routinely edit stops being evidence. So the
// constant is the oracle and the rendered text is the subject: change
// `DEMO_BANNER_COPY` and this gate follows it.
//
// ⚠ THE CONSTANT IS READ OUT OF THE SOURCE FILE, and there is no better option.
// `demo.tsx` is a TSX route module, so a Node gate cannot import it. Reading the
// declaration is what makes the comparison a real one rather than the gate
// restating the sentence and comparing it to itself.
//
// It also asserts no em-dash, which is a house rule for every UI string this
// project ships, and the banner is the one new sentence phase 3 adds. It is
// checked on the RENDERED TEXT, not on the constant (RVBD #106): the rendered
// text is real output, the constant is source, and the equality assertion below
// already proves the two are the same string. Checking the render therefore
// covers the constant as well, and it additionally catches a render path that
// reintroduces the character on its way to the DOM.
//
// Navigates only to `/demo`, so it is NOT an AC 2 suite member.
//
// MUTATION CONTROL, run at step 6 and recorded in the phase file: replace
// `{DEMO_BANNER_COPY}` at the render site with a literal sentence, and require
// the equality assertion to fail by name. A gate that still passes is reading
// the source twice and the product not at all.
//
// Env: BASE_URL.
import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
import { requireLane } from './lib/lane.mjs'
import { precondition } from './lib/precondition.mjs'

const BASE = (await requireLane({ server: true })).base
const ROUTE_SOURCE = 'src/app/_frontend/demo.tsx'

let failures = 0
const assert = (cond, m, detail = '') => {
  if (cond) console.log(`ok: ${m}${detail ? ` (${detail})` : ''}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}${detail ? ` (${detail})` : ''}`)
  }
}

// The declaration, as written. Single-quoted and on its own line, which is how
// the route file declares it; a reformat that breaks this match fails the gate
// loudly rather than silently comparing `undefined`.
const source = readFileSync(ROUTE_SOURCE, 'utf8')
const declared = source.match(/export const DEMO_BANNER_COPY\s*=\s*\n?\s*'([^']*)'/)?.[1] ?? null

// `declared` is the oracle every assertion below compares the rendered banner
// against, so a match that has stopped matching aborts the run instead of being
// scored. See `scripts/lib/precondition.mjs`.
precondition(declared !== null, `DEMO_BANNER_COPY is declared in ${ROUTE_SOURCE}`)

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })

try {
  await page.goto(`${BASE}/demo`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="demo-banner-copy"]')

  const rendered = (await page.locator('[data-testid="demo-banner-copy"]').textContent())?.trim() ?? null
  assert(rendered !== null && rendered.length > 0, 'the banner renders some text')
  assert(
    rendered === declared,
    'AC 22: the rendered banner text equals the committed constant',
    rendered === declared ? `${rendered.length} chars` : `rendered "${rendered}" vs declared "${declared}"`,
  )
  assert(
    rendered !== null && !rendered.includes('—') && !rendered.includes('–'),
    'AC 22: the rendered banner text contains no em-dash or en-dash',
  )
} catch (err) {
  failures += 1
  console.error(`FAIL: the gate threw before finishing: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`)
} finally {
  await browser.close()
}

console.log(failures === 0 ? '\ngate-demo-banner: PASS' : `\ngate-demo-banner: FAIL (${failures})`)
process.exit(failures === 0 ? 0 : 1)
