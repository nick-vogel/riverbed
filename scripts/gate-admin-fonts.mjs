// Gate: the admin panel actually RENDERS in Geist, not just asks for it.
//
// WHY THIS IS A BROWSER GATE AND NOT A UNIT TEST. The defect this exists for
// (2026-08-06) was visual: Payload's design tokens hard-code
// `--font-family-sans: 'Inter'`, nothing served Inter to /admin, and every
// heading fell to the browser default serif. Three rounds of static tests over
// `src/payload-overrides.css` each missed a different way the source can read
// correctly while the browser disagrees, because a static test that judges the
// cascade is reimplementing the cascade. Each round modelled one more rule and
// the next round found the rule it had not modelled. The browser IS the
// cascade, so the proof moved here.
//
// ⚠ MEASURE THE PANEL, NOT THE LOGIN SCREEN. The first version of this gate
// loaded `/admin` while logged OUT. That 307s to `/admin/login`, which renders
// six text elements and NO visible heading (its only `<h4>` sits inside a
// display:none modal), so the gate printed PASS on almost nothing and never
// said so. Breaking every dashboard card label to a bare unserved `Inter` left
// it green: the shipped defect, on the surface it was reported for, past the
// gate written to catch it. It now logs in and measures the real panel.
//
// Measured on the HEADINGS and on every element with its own text, never on
// `document.body`. Body text carried a generic fallback and looked fine
// throughout the original defect; measuring it would have reported a confident
// all-clear on a live bug.
//
// Per the pipeline's CI rules this is a LOCAL gate, not a CI check: it needs a
// running server and a browser. `src/lib/adminFonts.test.ts` keeps the cheap
// static half (the import exists, the files exist) in CI, and the two are
// complementary: deleting `--font-family-mono` is invisible here (no monospace
// text on these screens) and red there.
//
// Usage: pnpm dev, then `node scripts/gate-admin-fonts.mjs`
//        BASE_URL=http://localhost:3005 node scripts/gate-admin-fonts.mjs
import { chromium } from 'playwright'
import { requireLane } from './lib/lane.mjs'

const BASE = (await requireLane({ server: true })).base
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

const EXPECTED = ['Geist Sans', 'Geist Mono']
const GENERIC = /,\s*(sans-serif|serif|monospace|cursive|fantasy|system-ui|math|emoji|fangsong|ui-sans-serif|ui-serif|ui-monospace|ui-rounded)\s*$/

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

const api = async (method, path, { body } = {}) => {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json = null
  try {
    json = await res.json()
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json }
}

const login = async () => (await api('POST', '/users/login', { body: ADMIN })).json?.token ?? null

let token = await login()
if (!token) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  token = first.json?.token ?? (await login())
}
if (!token) {
  console.error(`gate-admin-fonts: cannot bootstrap an admin at ${BASE}. Is the dev server up?`)
  process.exit(1)
}

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext()
await ctx.addCookies([{ name: 'payload-token', value: token, domain: 'localhost', path: '/' }])
const page = await ctx.newPage()

// The surfaces the defect was reported on: the dashboard's collection cards,
// and a list view's header and rows. The login screen runs the SAME battery
// rather than a weaker special case, because a weaker special case is how an
// unserved font on the logged-out screen got past round 5.
//
// ⚠ EVERY SURFACE DECLARES A COVERAGE FLOOR, and this is the point. Rounds 4
// and 5 both failed the same way: the gate measured a nearly-empty screen and
// reported PASS. Round 4 it was the login form behind a redirect; round 5 it
// was `/admin/unauthorized`, which returns HTTP 200, is not `/admin/login`, and
// renders two elements, so a non-admin token produced 30 green assertions and
// zero coverage.
//
// The mistake both times was asserting coverage NEGATIVELY, by naming a screen
// we did not want. There is always another screen. A floor asserts it
// positively: whatever the browser landed on, it must contain roughly what this
// surface is known to contain, or the gate fails without needing to recognise
// where it ended up.
//
// Observed counts at the time of writing, elements/headings: dashboard 39/18,
// api-tokens 32/1, waitlist 41/1, account 70/2, login 8/0. The degenerate
// screens this exists to catch render 6 (login, when reached by redirect) and
// 2 (`/admin/unauthorized`).
//
// Element floors carry real headroom. The HEADING floors on the two list views
// do NOT: both sit at exactly the observed 1, so a Payload release that renders
// a list title as a `<div>` false-fails here. That is deliberate, since
// lowering them to 0 would remove the check entirely, but it is a tripwire and
// worth knowing before someone debugs it as a font problem.
const SURFACES = [
  { name: 'dashboard', path: '/admin', auth: true, minElements: 25, minHeadings: 10 },
  {
    name: 'api-tokens list',
    path: '/admin/collections/api-tokens',
    auth: true,
    minElements: 20,
    minHeadings: 1,
  },
  {
    name: 'waitlist list',
    path: '/admin/collections/waitlist',
    auth: true,
    minElements: 20,
    minHeadings: 1,
  },
  // The densest typography in the panel: field labels, tabs, sidebar, save bar.
  { name: 'account view', path: '/admin/account', auth: true, minElements: 35, minHeadings: 1 },
  { name: 'login screen', path: '/admin/login', auth: false, minElements: 4, minHeadings: 0 },
]

// Families that are allowed NOT to be Geist, each needing a reason. The assert
// is deliberately strict, so this is the reviewable release valve: a
// third-party admin component or a syntax highlighter shipping its own stack
// belongs here, not in a commented-out assertion.
const ALLOWED_FAMILIES = [
  // (none yet — add as `{ family: '...', why: '...' }`)
]

const anonCtx = await browser.newContext()
const anonPage = await anonCtx.newPage()

for (const surface of SURFACES) {
  const view = surface.auth ? page : anonPage
  const res = await view.goto(`${BASE}${surface.path}`, { waitUntil: 'networkidle' })
  assert(res !== null && res.status() < 400, `${surface.name} responds (${res?.status()})`)

  await view.evaluate(() => document.fonts.ready)

  const seen = await view.evaluate(
    ({ generic, expectPath }) => {
      const genericRe = new RegExp(generic)

      // Belt and braces on the surface loop itself: measure the page we were
      // told to measure. An earlier revision navigated one context and read
      // another, so the logged-out surface silently reported the previous
      // authenticated page's 37 elements. The coverage floor did not catch it,
      // because the wrong page was perfectly healthy — a floor rules out an
      // EMPTY screen, not a well-populated wrong one.
      const onExpectedPath = location.pathname === expectPath

      // Measured, not asserted: draw the same text in the family the element
      // resolved to, and in a family that certainly does not exist. Equal
      // widths mean the resolved family never applied and the browser fell
      // back silently, which is the whole defect.
      //
      // `ctx.font` SILENTLY IGNORES an invalid assignment and leaves the
      // previous value active, so every assignment is read back. Without that,
      // a malformed first assignment measures the canvas default against a
      // valid second and reports a false pass.
      const widthIn = (weight, family, sample) => {
        const c = document.createElement('canvas').getContext('2d')
        const before = c.font
        c.font = `${weight} 32px "${family}", monospace`
        if (c.font === before) return null // assignment rejected
        return c.measureText(sample).width
      }

      const paints = (weight, family) => {
        const sample = 'Handgloves 0123'
        const asked = widthIn(weight, family, sample)
        const absent = widthIn(weight, 'ZZ No Such Family ZZ', sample)
        if (asked === null || absent === null) return null // could not measure
        return Math.abs(asked - absent) > 0.5
      }

      // Only elements carrying their OWN text. An ancestor inherits its
      // descendants' textContent, so filtering on textContent alone counts
      // every wrapper and reads like far more coverage than it is.
      //
      // ⚠ FORM CONTROLS HAVE NO CHILD TEXT NODE. Their value and placeholder
      // are painted by the browser, not by a text node, so an own-text filter
      // skips every one of them. That blind spot passed a live regression:
      // `input, textarea, select { font-family: 'Inter' }` left this gate green
      // while the login field's typed text rendered in the browser default
      // serif beside its Geist label. That is the branch's own defect, on a
      // surface the gate measures.
      const REPLACED = new Set(['INPUT', 'TEXTAREA', 'SELECT'])
      const hasOwnText = (el) =>
        REPLACED.has(el.tagName.toUpperCase()) ||
        [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent || '').trim())

      // Elements whose text is never painted. `<style>` and `<script>` carry
      // their own text nodes and a computed font-family, so they sail through
      // an own-text filter and get measured as if they were copy. They are
      // noise at best, and a future false failure the moment one of them
      // inherits a family this gate does not expect.
      // Compared case-INSENSITIVELY. HTML tagNames are uppercase, but SVG
      // preserves case, so the inline `<style>` inside the admin logo reports
      // `style` and slipped an uppercase-only check.
      const NOT_RENDERED = new Set(['STYLE', 'SCRIPT', 'TITLE', 'META', 'LINK', 'HEAD', 'NOSCRIPT', 'TEMPLATE'])

      const out = []
      for (const el of document.querySelectorAll('*')) {
        if (NOT_RENDERED.has(el.tagName.toUpperCase())) continue
        if (!hasOwnText(el)) continue
        const style = getComputedStyle(el)
        if (style.display === 'none' || style.visibility === 'hidden') continue
        const first = style.fontFamily.split(',')[0].trim().replace(/^['"]|['"]$/g, '')
        out.push({
          tag: el.tagName.toLowerCase(),
          heading: /^h[1-6]$/i.test(el.tagName),
          // A form control has no text of its own to quote, so name it by
          // whatever the user actually sees: its value, then its placeholder.
          text: (
            REPLACED.has(el.tagName.toUpperCase())
              ? el.value || el.placeholder || el.name || el.type || ''
              : el.textContent || ''
          )
            .trim()
            .slice(0, 32),
          family: style.fontFamily,
          first,
          paints: paints(style.fontWeight, first),
          hasGenericFallback: genericRe.test(style.fontFamily),
        })
      }

      const faces = [...document.fonts].map((f) => ({ family: f.family, status: f.status }))
      return { out, faces, onExpectedPath, actualPath: location.pathname }
    },
    { generic: GENERIC.source, expectPath: surface.path },
  )

  // Nothing below means anything if this is the wrong document.
  assert(
    seen.onExpectedPath,
    `${surface.name}: measured ${surface.path}, not ${seen.actualPath}`,
  )

  const faceList = seen.faces.map((f) => `${f.family}:${f.status}`).join(', ') || 'none'
  for (const family of EXPECTED) {
    assert(
      seen.faces.some((f) => f.family === family),
      `${surface.name}: ${family} has an @font-face (faces: ${faceList})`,
    )
  }

  // THE COVERAGE FLOOR. Everything below this line measures what was found;
  // this is what proves the right thing was found at all. A redirect to a login
  // form, an `/admin/unauthorized` 200, an empty error boundary, or a surface
  // that simply failed to render all land here rather than sailing through on a
  // sample of two.
  const headings = seen.out.filter((e) => e.heading)
  assert(
    seen.out.length >= surface.minElements,
    `${surface.name}: measured ${seen.out.length} text elements, floor is ${surface.minElements}`,
  )
  assert(
    headings.length >= surface.minHeadings,
    `${surface.name}: measured ${headings.length} headings, floor is ${surface.minHeadings}`,
  )

  // A face whose file failed is `error`, and it is a defect wherever it appears.
  // `unloaded` is not: a face is only fetched when something uses it, so Geist
  // Mono is legitimately unloaded on a screen with no monospace text. Checking
  // per FACE rather than per family, because a family whose italic 404s while
  // its roman loads would otherwise pass on the roman.
  const errored = seen.faces.filter((f) => f.status === 'error')
  assert(
    errored.length === 0,
    `${surface.name}: no @font-face failed to load (faces: ${faceList})`,
  )
  for (const family of new Set(seen.out.map((e) => e.first))) {
    if (!seen.faces.some((f) => f.family === family)) continue
    assert(
      seen.faces.some((f) => f.family === family && f.status === 'loaded'),
      `${surface.name}: ${family} is used and its file loaded (faces: ${faceList})`,
    )
  }

  const allowed = [...EXPECTED, ...ALLOWED_FAMILIES.map((a) => a.family)]
  const wrongFamily = seen.out.filter((e) => !allowed.includes(e.first))
  assert(
    wrongFamily.length === 0,
    `${surface.name}: every text element resolves to Geist` +
      (wrongFamily.length
        ? ` (got ${[...new Set(wrongFamily.map((e) => e.first))].join(', ')} on ${wrongFamily.length}, e.g. <${wrongFamily[0].tag}> "${wrongFamily[0].text}")`
        : ''),
  )

  const notPainted = seen.out.filter((e) => e.paints === false)
  assert(
    notPainted.length === 0,
    `${surface.name}: every text element paints in the family it asked for` +
      (notPainted.length
        ? ` (${notPainted.length} fell back, e.g. <${notPainted[0].tag}> "${notPainted[0].text}" asked ${notPainted[0].first})`
        : ''),
  )

  const unmeasurable = seen.out.filter((e) => e.paints === null)
  assert(
    unmeasurable.length === 0,
    `${surface.name}: every element could be measured` +
      (unmeasurable.length ? ` (${unmeasurable.length} rejected the canvas font shorthand)` : ''),
  )

  const noFallback = seen.out.filter((e) => !e.hasGenericFallback)
  assert(
    noFallback.length === 0,
    `${surface.name}: every text element has a generic fallback` +
      (noFallback.length
        ? ` (${noFallback.length} without, e.g. <${noFallback[0].tag}> "${noFallback[0].text}": ${noFallback[0].family})`
        : ''),
  )
}

await anonCtx.close()
await browser.close()

console.log(failures === 0 ? '\ngate-admin-fonts: PASS' : `\ngate-admin-fonts: ${failures} FAILURE(S)`)
process.exit(failures === 0 ? 0 : 1)
