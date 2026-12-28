// Phase 3 Step 3 gate (UI overhaul) — the /features page, ACs 29, 30, and
// AC 31's copy + meta. Proves:
//   - the route renders the header, three deep-dive rows, and the six-item
//     capability grid on the design system, with stable testids;
//   - editing the header H1, a deep-dive title and body, and a capability item
//     in admin and publishing all four surfaces without a deploy (the same round
//     trip gate-pages-render models), AND that the superseded strings stop being
//     served, which is how AC 29's "the copy is Payload-driven, not hardcoded"
//     is observed;
//   - the SERVED /features HTML carries no inline style= attribute (AC 6);
//   - the Features nav item renders on the homepage, /features, and a $slug
//     page, active only on /features, and in the mobile drawer (AC 30). AC 30's
//     /blog clause is discharged in `scripts/gate-blog.mjs`'s own AC 30 leg, on a real
//     /blog page;
//   - the rendered /features HTML has no em-dashes;
//   - the <head> carries a per-page title, meta description, and absolute OG/
//     Twitter image tags (AC 31 meta; the production Lighthouse + OG-validator
//     pass is Step 5).
//
// Content/testid presence is checked on the raw SSR response with JS
// `.includes()` (NOT shell grep — the RSC flight payload trips grep's binary
// detection); interaction (nav active state, mobile drawer) uses Playwright.
import { execSync } from 'node:child_process'
import { chromium } from 'playwright'
import { runFromRepoRoot } from './lib/repo-root.mjs'
import { requireLane } from './lib/lane.mjs'

// Run in THIS checkout, whatever directory the caller is standing in. Must come
// before any relative path or spawned child. See lib/repo-root.mjs.
runFromRepoRoot()

const BASE = (await requireLane({ server: true })).base
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

const api = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) },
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
const adminLogin = async (creds) => (await api('POST', '/users/login', { body: creds })).json?.token ?? null
const richTextBody = (text) => ({
  root: { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', text }] }] },
})

let adminToken = await adminLogin(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await adminLogin(ADMIN))
}
if (!adminToken) {
  console.error('gate-features: cannot bootstrap admin')
  process.exit(1)
}

const featuresDoc = async () => {
  const r = await api('GET', `/marketing-pages?where[slug][equals]=features&depth=1&limit=1`, { token: adminToken })
  return r.json?.docs?.[0] ?? null
}

// Self-seed: if the features entry does not exist yet (fresh dev DB), create it
// from the version-controlled seed so the gate is standalone.
let doc = await featuresDoc()
if (!doc) {
  console.log('gate-features: features entry missing, running seed-marketing-copy.mjs')
  execSync(`BASE_URL=${BASE} node scripts/seed-marketing-copy.mjs`, { stdio: 'inherit' })
  doc = await featuresDoc()
}
assert(Boolean(doc), 'features entry exists in the marketing-pages collection')
if (!doc) {
  console.error('gate-features: cannot obtain the features entry')
  process.exit(1)
}

const headerBlock = (doc.layout ?? []).find((b) => b.blockType === 'featuresHeader')
const deepDives = (doc.layout ?? []).filter((b) => b.blockType === 'featureDeepDive')
const gridBlock = (doc.layout ?? []).find((b) => b.blockType === 'capabilityGrid')
assert(Boolean(headerBlock?.heading), 'features entry has a featuresHeader block with a heading')
assert(deepDives.length === 3, `features entry has three featureDeepDive blocks (found ${deepDives.length})`)
assert((gridBlock?.items ?? []).length === 6, `features entry capability grid has six items (found ${(gridBlock?.items ?? []).length})`)

const count = (html, testid) => html.split(`data-testid="${testid}"`).length - 1
let html = await fetch(`${BASE}/features`).then((r) => r.text())
assert(!html.includes('Unknown marketing page block type'), '/features renders with NO unknown-block-type throw (new blocks registered in the render path)')
assert(count(html, 'marketing-page') === 1, '/features renders the marketing-page wrapper')
assert(count(html, 'block-features-header') === 1, '/features renders the header section (block-features-header)')
assert(count(html, 'block-feature-deepdive') === 3, '/features renders three deep-dive sections (block-feature-deepdive x3)')
assert(count(html, 'block-capability-grid') === 1, '/features renders the capability grid section (block-capability-grid)')
assert(count(html, 'capability-item') === 6, '/features renders six capability items (capability-item x6)')
assert(count(html, 'block-waitlist-cta') === 1, '/features renders the reused waitlist CTA band')
assert(['feeds', 'keep', 'vault'].every((v) => html.includes(`data-visual="${v}"`)), '/features renders all three deep-dive visuals (feeds/keep/vault)')
assert(html.includes(headerBlock.heading), '/features renders the (Payload-driven) header H1 copy')
assert(html.includes(deepDives[0].title), '/features renders the first deep-dive title copy')
// The three decorative visuals are the ONLY hardcoded content (allowlisted).
assert(html.includes('the-web-we-lost.md') && html.includes('Why I kept this'), '/features renders the allowlisted decorative visuals')

// The round trip is live with no deploy because the route is per-request SSR
// with no cache. The approved copy is restored at the end.
const stamp = Date.now()
const originalLayout = doc.layout
// THE DEEP-DIVE TITLE AND THE CAPABILITY ITEM ARE EDITED TOO, and not for the
// round trip's sake (RVBD #106). AC 29 says every visible string on this page
// comes from Payload rather than from the route file, and the way to observe
// that is to change the string in Payload and require the old one to stop being
// served. A route that hardcoded any of these three would keep serving the
// original text through the edit.
const editedLayout = doc.layout.map((b) => {
  if (b.blockType === 'featuresHeader') return { ...b, heading: `H1 EDIT ${stamp}` }
  if (b.blockType === 'featureDeepDive' && b === deepDives[0]) {
    return { ...b, title: `DEEPDIVE TITLE EDIT ${stamp}`, body: richTextBody(`DEEPDIVE BODY EDIT ${stamp}`) }
  }
  if (b.blockType === 'capabilityGrid' && b === gridBlock) {
    return { ...b, items: b.items.map((it, i) => (i === 0 ? { ...it, title: `CAPABILITY EDIT ${stamp}` } : it)) }
  }
  return b
})
await api('PATCH', `/marketing-pages/${doc.id}`, { token: adminToken, body: { layout: editedLayout, _status: 'published' } })
html = await fetch(`${BASE}/features`).then((r) => r.text())
assert(html.includes(`H1 EDIT ${stamp}`), 'edited header H1 is live on /features with no deploy')
assert(html.includes(`DEEPDIVE BODY EDIT ${stamp}`), 'edited deep-dive body is live on /features with no deploy')
assert(html.includes(`DEEPDIVE TITLE EDIT ${stamp}`), 'edited deep-dive title is live on /features with no deploy')
assert(html.includes(`CAPABILITY EDIT ${stamp}`), 'edited capability-item title is live on /features with no deploy')
assert(!html.includes(headerBlock.heading), 'AC 29: the old header H1 is no longer served, so the route does not hardcode it')
assert(!html.includes(deepDives[0].title), 'AC 29: the old deep-dive title is no longer served, so the route does not hardcode it')
assert(!html.includes(gridBlock.items[0].title), 'AC 29: the old capability-item title is no longer served, so the route does not hardcode it')

// Restore the approved copy so the gate is idempotent.
await api('PATCH', `/marketing-pages/${doc.id}`, { token: adminToken, body: { layout: originalLayout, _status: 'published' } })
html = await fetch(`${BASE}/features`).then((r) => r.text())
assert(html.includes(headerBlock.heading), 'approved header H1 restored after the round trip')

// AC 6, no inline styles. The subject is the SERVED HTML and not
// `features.tsx`, because an inline style is a property of the page a visitor
// gets, not of one file: the route composes components, and a `style={{...}}`
// inside any of them lands in the same output while a scan of the route file
// alone reports nothing. `<style>` ELEMENTS ARE NOT INLINE STYLES and this
// pattern deliberately misses them — the framework emits a
// `<style data-precedence=...>` block on every page, and matching it would
// make the assertion permanently red.
//
// THE LIMIT: one server-rendered response is one branch of the page. Markup
// that only a client render produces, and markup behind an interaction this
// assertion never performs (the open mobile drawer, an error or empty state),
// is not in this string, so an inline style there passes here. The Playwright
// legs below hold the live DOM and are where such a branch gets an assertion;
// until one covers it, NO automated check reads those states, and the human
// step is a manual pass over the open drawer and the error state. Phase 3's
// Step 5 is not that step: it is the production Lighthouse a11y/SEO run, and
// it closed on 2026-07-24.
//
// AC 29's "no hardcoded copy" half is stated by the edit round trip above: a
// string that stops being served after a Payload edit was never hardcoded.
assert(!/\sstyle="/.test(html), '/features serves no element with an inline style attribute (AC 6)')

const EM_DASH_RE = /—|&#8212;|&#x2014;|&mdash;/
assert(!EM_DASH_RE.test(html), '/features rendered HTML has no em-dashes (literal or entity-encoded)')

// AC 31's meta clause. The production Lighthouse run and the live OG
// validator are a Step 5 human pass, and nothing here stands in for them.
assert(/<title>[^<]+<\/title>/.test(html), '/features has a <title>')
assert(html.includes('name="description"'), '/features has a meta description tag')
assert(html.includes('property="og:title"'), '/features has an OG title tag')
assert(/property="og:image" content="https?:\/\/[^"]+"/.test(html), '/features og:image is an absolute URL')
assert(/name="twitter:image" content="https?:\/\//.test(html), '/features twitter:image is an absolute URL')
const homeHtml = await fetch(`${BASE}/`).then((r) => r.text())
const homeTitle = homeHtml.match(/<title>([^<]+)<\/title>/)?.[1]
const featTitle = html.match(/<title>([^<]+)<\/title>/)?.[1]
assert(Boolean(featTitle) && featTitle !== homeTitle, "/features has its own <title>, distinct from the homepage's")

assert(!homeHtml.includes('Unknown marketing page block type'), 'homepage renders with NO unknown-block-type throw (new home blocks registered)')
assert(count(homeHtml, 'block-feature-cards') === 1, 'homepage renders the featureCards block')
assert(count(homeHtml, 'feature-card') === 3, 'homepage renders three feature cards')
assert(count(homeHtml, 'block-editorial-quote') === 1, 'homepage renders the editorialQuote block')
const homeDoc = (await api('GET', `/marketing-pages?where[slug][equals]=home&depth=1&limit=1`, { token: adminToken })).json?.docs?.[0]
const editorialBlock = (homeDoc?.layout ?? []).find((b) => b.blockType === 'editorialQuote')
assert(Boolean(editorialBlock?.emphasis), 'the homepage editorialQuote block carries an emphasis phrase')
// ⚠ THE STORED PHRASE IS COMPARED IN ITS ESCAPED FORM. React escapes `'`, `"`,
// `&`, `<` and `>` on the way into the markup, so the seeded emphasis "it
// isn't your fault" reaches the page as `it isn&#x27;t your fault`. The raw
// comparison that stood here therefore reported a missing highlight against a
// page that renders one correctly, and it would have passed only for a phrase
// with no punctuation in it.
const escapedEmphasis = (editorialBlock?.emphasis ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#x27;')
assert(
  homeHtml.includes(`text-ember-strong">${escapedEmphasis}<`),
  'editorialQuote highlights its emphasis phrase in an ember span',
)

const privacyHtml = await fetch(`${BASE}/privacy`).then((r) => r.text())
assert(homeHtml.includes('data-testid="nav-features"'), 'Features nav item renders on the homepage (desktop bar)')
assert(html.includes('data-testid="nav-features"'), 'Features nav item renders on /features (desktop bar)')
assert(privacyHtml.includes('data-testid="nav-features"'), 'Features nav item renders on a $slug page (/privacy)')

// AC 30's /blog clause is discharged LIVE, in `scripts/gate-blog.mjs`'s AC 30 leg:
// it asserts the item renders on a real /blog page, is not marked active there,
// and appears in that page's mobile drawer.

// Interaction: active state (desktop) + mobile drawer (Playwright).
const browser = await chromium.launch({ headless: true })
try {
  // Desktop viewport: the bar is visible (md:flex). Active only on /features.
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const dpage = await desktop.newPage()

  await dpage.goto(`${BASE}/features`, { waitUntil: 'networkidle' })
  await dpage.waitForSelector('[data-testid="nav-features"]')
  assert((await dpage.getAttribute('[data-testid="nav-features"]', 'aria-current')) === 'page', 'nav item is active (aria-current="page") on /features')

  await dpage.goto(`${BASE}/`, { waitUntil: 'networkidle' })
  await dpage.waitForSelector('[data-testid="nav-features"]')
  assert((await dpage.getAttribute('[data-testid="nav-features"]', 'aria-current')) === null, 'nav item is NOT active on the homepage')

  await dpage.goto(`${BASE}/privacy`, { waitUntil: 'networkidle' })
  await dpage.waitForSelector('[data-testid="nav-features"]')
  assert((await dpage.getAttribute('[data-testid="nav-features"]', 'aria-current')) === null, 'nav item is NOT active on a $slug page (/privacy)')
  // THE FOOTER MARK IS WHITE, asserted because the refactor traded a
  // build-independent `fill="#ffffff"` for `fill-current` inheriting from the
  // anchor's `text-white`. That is the right shape — one copy of the geometry,
  // tinted by context — but it now depends on Tailwind emitting the class. A
  // purge miss would render the mark black on the ember field, i.e. invisible,
  // with nothing failing. Computed style, not the class name.
  {
    const fills = await dpage.evaluate(() => {
      const mark = document.querySelector('[data-testid="marketing-footer"] a[aria-label="Riverbed home"] svg')
      return mark ? [...mark.querySelectorAll('path')].map((p) => getComputedStyle(p).fill) : null
    })
    assert(Array.isArray(fills) && fills.length === 3, `the footer brand mark renders its three waves (${fills?.length})`)
    assert(
      Array.isArray(fills) && fills.every((f) => f === 'rgb(255, 255, 255)'),
      `all three footer waves are white, so none is swallowed by the ember field (${JSON.stringify(fills)})`,
    )
  }

  // AND THE HEADER MARK KEEPS ITS BRAND TONES — the other side of the same
  // refactor, which the footer assertion alone does not cover. Flipping `mono`
  // to default true, or passing it from `BrandLockup`, would turn the header
  // logo monochrome with every other assertion green.
  //
  // Compared against the BRAND TOKENS, resolved at runtime. An earlier version
  // asserted only a relationship between the three fills — two equal, the third
  // different, none white — and review found it did not catch the failure its own
  // comment claimed: a purge miss that drops `fill-ember` leaves wave three at the
  // SVG default black, which is still "different from the other two", so a black
  // wave shipped green. A purge miss on `fill-primary` passed symmetrically, with
  // waves one and two equal at black.
  //
  // The expectation is resolved through a probe that reads the CSS variables
  // DIRECTLY and never touches the utilities under test, so the two failure modes
  // separate cleanly: retinting a brand token moves the mark and the expectation
  // together and still passes, while a missing utility moves only the mark.
  //
  // `--primary`/`--ember`, NOT `--color-primary`/`--color-ember`: globals.css
  // declares the palette with `@theme inline`, which inlines each token into the
  // utilities instead of emitting a `--color-*` custom property, so
  // `var(--color-primary)` resolves to nothing at runtime and the probe would
  // silently fall back to inherited text colour.
  {
    const tone = await dpage.evaluate(() => {
      const mark = document.querySelector('header a[aria-label="Riverbed home"] svg')
      if (!mark) return null
      const probe = document.createElement('span')
      probe.style.position = 'absolute'
      probe.style.visibility = 'hidden'
      document.body.appendChild(probe)
      const resolve = (token) => {
        probe.style.color = `var(${token})`
        return getComputedStyle(probe).color
      }
      const expected = { primary: resolve('--primary'), ember: resolve('--ember') }
      probe.remove()
      return { fills: [...mark.querySelectorAll('path')].map((p) => getComputedStyle(p).fill), expected }
    })
    assert(tone !== null && tone.fills.length === 3, `the header brand mark renders its three waves (${tone?.fills.length})`)
    // The probe itself has to be working, or every comparison below is against a
    // fallback colour and passes for the wrong reason.
    assert(
      tone !== null && Boolean(tone.expected.primary) && tone.expected.primary !== tone.expected.ember,
      `precondition: the brand tokens resolve and differ (${JSON.stringify(tone?.expected)})`,
    )
    assert(
      tone !== null &&
        tone.fills[0] === tone.expected.primary &&
        tone.fills[1] === tone.expected.primary &&
        tone.fills[2] === tone.expected.ember,
      `the header mark carries the brand tones: two --primary river waves plus the --ember wave (${JSON.stringify(tone?.fills)} vs ${JSON.stringify(tone?.expected)})`,
    )
  }

  await desktop.close()

  // Mobile viewport: desktop bar hidden; the hamburger opens the drawer.
  const mobile = await browser.newContext({ viewport: { width: 390, height: 840 }, isMobile: true, hasTouch: true })
  const mpage = await mobile.newPage()
  await mpage.goto(`${BASE}/features`, { waitUntil: 'networkidle' })
  await mpage.waitForSelector('[data-testid="nav-mobile-toggle"]')
  assert(!(await mpage.locator('[data-testid="nav-features-mobile"]').count()), 'mobile drawer is closed initially (no drawer item in the DOM)')
  await mpage.click('[data-testid="nav-mobile-toggle"]')
  const drawerItemShown = await mpage
    .waitForSelector('[data-testid="nav-features-mobile"]', { state: 'visible' })
    .then(() => true)
    .catch(() => false)
  assert(drawerItemShown, 'Features item appears in the mobile drawer after opening the hamburger')
  assert((await mpage.getAttribute('[data-testid="nav-features-mobile"]', 'aria-current')) === 'page', 'mobile drawer Features item is active on /features')

  // The drawer is a DISCLOSURE, and these assert the two things it was actually
  // missing: focus into the menu on open, and focus back to the trigger on close.
  //
  // An earlier round built this as a modal dialog and asserted `role="dialog"`,
  // `aria-modal` and a focus trap. That was wrong for this component — the
  // modal/disclosure split turns on whether the menu blocks the rest of the page,
  // and this one hangs under the header over a visible page. Those assertions are
  // gone rather than relaxed, because a trap here would be a defect: it would
  // stop the hamburger closing its own menu.
  //
  // Asserted BEHAVIOURALLY (where focus actually is), not by reading attributes.
  assert(
    (await mpage.getAttribute('[data-testid="nav-mobile-toggle"]', 'aria-expanded')) === 'true',
    'the trigger reports aria-expanded=true while the drawer is open',
  )
  assert(
    (await mpage.getAttribute('[data-testid="nav-mobile-toggle"]', 'aria-controls')) === 'marketing-mobile-menu',
    'the trigger points at the drawer it controls',
  )

  // NOT a dialog, asserted so a future round does not quietly re-add the pattern
  // that was just removed.
  {
    const drawer = mpage.locator('[data-testid="marketing-mobile-menu"]')
    assert((await drawer.getAttribute('role')) !== 'dialog', 'the drawer is NOT role=dialog (it is a disclosure, not a modal)')
    assert((await drawer.getAttribute('aria-modal')) !== 'true', 'the drawer is NOT aria-modal')
  }

  // FOCUS MOVED IN. Without it the reader tabs into the header's other controls
  // instead of the menu they just opened.
  {
    const inside = await mpage.evaluate(() => {
      const d = document.querySelector('[data-testid="marketing-mobile-menu"]')
      return Boolean(d && document.activeElement && d.contains(document.activeElement))
    })
    assert(inside, 'focus moves into the drawer when it opens')
  }

  // AND IT IS NOT TRAPPED — the disclosure's defining difference from a modal.
  // Tabbing past the last item must leave the drawer, not wrap back into it.
  {
    for (let i = 0; i < 12; i += 1) await mpage.keyboard.press('Tab')
    const stillInside = await mpage.evaluate(() => {
      const d = document.querySelector('[data-testid="marketing-mobile-menu"]')
      return Boolean(d && document.activeElement && d.contains(document.activeElement))
    })
    assert(!stillInside, 'focus is NOT trapped: tabbing past the last item leaves the drawer')
  }

  // The rest of the page stays reachable, which is the other half of "not modal".
  {
    // EVERY way a modal makes the outside unreachable, not just the one Radix
    // happens to use. The first version checked `aria-hidden` alone, so a future
    // round re-adding modality with the native `inert` attribute or
    // `<dialog>.showModal()` would leave this green while the hamburger silently
    // stopped closing its own menu — the exact behaviour this batch removed.
    const reachable = await mpage.evaluate(() => {
      const t = document.querySelector('[data-testid="nav-mobile-toggle"]')
      if (!t) return false
      if (t.closest('[aria-hidden="true"]')) return false
      if (t.closest('[inert]')) return false
      // A MODAL <dialog> makes everything outside it inert at the UA level. `:modal`
      // rather than `[open]`: a non-modal open dialog (a cookie banner, a toast)
      // inerts nothing, and matching it would fail this gate for the wrong reason.
      if (document.querySelector('dialog:modal')) return false
      // And the definitive check: it is still the hit target at its own centre.
      const r = t.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return hit === t || t.contains(hit)
    })
    assert(reachable, 'the page behind the drawer is NOT inert: the hamburger is reachable and still the hit target')
  }

  // The hamburger still closes its own menu — the behaviour the modal broke.
  await mpage.click('[data-testid="nav-mobile-toggle"]')
  const drawerClosed = await mpage
    .waitForSelector('[data-testid="nav-features-mobile"]', { state: 'detached' })
    .then(() => true)
    .catch(() => false)
  assert(drawerClosed, 'the hamburger closes the drawer it opened')

  // FOCUS RETURN, and the setup is the whole assertion.
  //
  // An earlier version closed by CLICKING the trigger and then asserted focus was
  // on the trigger. Chromium focuses a clicked button, so that read `true` with
  // or without the effect under test — vacuous, and it was one of the two things
  // this change exists to add. Review caught it.
  //
  // So focus is moved OFF the trigger first (into the drawer, then past it), and
  // the drawer is closed with a key rather than a click. Only the restore effect
  // can put focus back on the hamburger from there.
  await mpage.click('[data-testid="nav-mobile-toggle"]')
  await mpage.waitForSelector('[data-testid="nav-features-mobile"]', { state: 'visible' })
  await mpage.keyboard.press('Tab')
  await mpage.keyboard.press('Tab')
  {
    const before = await mpage.evaluate(() => ({
      onTrigger: document.activeElement === document.querySelector('[data-testid="nav-mobile-toggle"]'),
      tag: document.activeElement?.tagName,
      text: document.activeElement?.textContent?.trim().slice(0, 20),
    }))
    // The precondition. Without it the assertion below could pass because focus
    // never left, which is exactly how the previous version fooled itself.
    assert(!before.onTrigger, `precondition: focus is NOT on the hamburger before closing (${before.tag} "${before.text}")`)
  }
  await mpage.keyboard.press('Escape')
  await mpage.waitForSelector('[data-testid="nav-features-mobile"]', { state: 'detached' })
  {
    const onTrigger = await mpage.evaluate(
      () => document.activeElement === document.querySelector('[data-testid="nav-mobile-toggle"]'),
    )
    assert(onTrigger, 'Escape returns focus to the hamburger from inside the drawer')
  }

  // AND IT DOES NOT STEAL FOCUS from outside the drawer. The drawer is not a
  // trap, so tabbing out to the page is supported — an unconditional restore
  // would yank a reader out of the waitlist form they had tabbed into.
  await mpage.click('[data-testid="nav-mobile-toggle"]')
  await mpage.waitForSelector('[data-testid="nav-features-mobile"]', { state: 'visible' })
  {
    // FOCUSED DIRECTLY, not by counting Tab presses. A hardcoded 7 was tied to
    // today's DOM: adding two nav items moves the seventh stop onto the SCRIM,
    // which is outside the drawer (so the precondition still passed) but unmounts
    // on close, making `after` null and failing the gate for arithmetic reasons
    // while blaming the focus logic.
    await mpage.focus('[data-testid="waitlist-email"]')
    const outside = await mpage.evaluate(() => {
      const d = document.querySelector('[data-testid="marketing-mobile-menu"]')
      const a = document.activeElement
      if (a) a.setAttribute('data-focus-probe', '1')
      return {
        out: Boolean(d && a && !d.contains(a)),
        notScrim: a?.getAttribute('data-testid') !== 'marketing-mobile-scrim',
        id: a?.getAttribute('data-testid'),
      }
    })
    // Explicitly NOT the scrim: the scrim is our own UI and closing from it
    // SHOULD restore focus, so parking there would assert the opposite rule.
    assert(outside.out && outside.notScrim, `precondition: focus is on the page, outside the drawer and not the scrim (${outside.id})`)

    await mpage.keyboard.press('Escape')
    await mpage.waitForSelector('[data-testid="nav-features-mobile"]', { state: 'detached' })
    // IDENTITY, and explicitly not `<body>`. Comparing testids let a focus LOSS
    // read as a pass whenever the parked element had no testid: both sides came
    // back null and matched. The marker attribute is set on the node itself.
    const after = await mpage.evaluate(() => ({
      same: document.activeElement?.getAttribute('data-focus-probe') === '1',
      onBody: document.activeElement === document.body,
      id: document.activeElement?.getAttribute('data-testid'),
    }))
    assert(
      after.same && !after.onBody,
      `closing does NOT steal focus from outside the drawer (still the same element: ${after.same}, on body: ${after.onBody}, ${after.id})`,
    )
  }

  // CLOSING VIA THE SCRIM RESTORES FOCUS, which the guard above must not refuse.
  // The scrim is a labelled, tabbable "Close menu" button, so this is a supported
  // keyboard path — and a round-2 review found the first version of the guard
  // dropped focus to `<body>` here, because the scrim is not "inside the drawer".
  await mpage.click('[data-testid="nav-mobile-toggle"]')
  await mpage.waitForSelector('[data-testid="nav-features-mobile"]', { state: 'visible' })
  {
    await mpage.focus('[data-testid="marketing-mobile-scrim"]')
    const parked = await mpage.evaluate(() => document.activeElement?.getAttribute('data-testid'))
    assert(parked === 'marketing-mobile-scrim', `precondition: focus is on the scrim (${parked})`)
    await mpage.keyboard.press('Enter')
    await mpage.waitForSelector('[data-testid="nav-features-mobile"]', { state: 'detached' })
    const after = await mpage.evaluate(() => ({
      onTrigger: document.activeElement === document.querySelector('[data-testid="nav-mobile-toggle"]'),
      onBody: document.activeElement === document.body,
    }))
    assert(after.onTrigger && !after.onBody, `closing from the scrim returns focus to the hamburger, not body (trigger ${after.onTrigger}, body ${after.onBody})`)
  }

  // NO VISIBLE SEAM between the header and the drawer. `top-full` should put the
  // drawer's top edge exactly on the header's bottom edge; a gap here is the
  // stripe of page showing through that this was reported as.
  await mpage.click('[data-testid="nav-mobile-toggle"]')
  await mpage.waitForSelector('[data-testid="nav-features-mobile"]', { state: 'visible' })
  {
    await mpage.evaluate(async () => {
      const el = document.querySelector('[data-testid="marketing-mobile-menu"]')
      if (el) await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {})))
    })
    // EXACT, not a tolerance. The first version asserted `<= 1px` and reported
    // `1px` — the tolerance equalled the deviation it was measuring, so it proved
    // nothing in one direction and admitted a real 1px gap in the other.
    //
    // The 1px is not slop: the drawer is `absolute top-full` inside the header, a
    // percentage top resolves against the PADDING box, and the header carries a
    // 1px `border-bottom`. So the drawer's top always sits exactly one border
    // width above the header's border-box bottom. Asserted as that identity.
    const seam = await mpage.evaluate(() => {
      const header = document.querySelector('header')
      const drawer = document.querySelector('[data-testid="marketing-mobile-menu"]')
      if (!header || !drawer) return null
      const h = header.getBoundingClientRect()
      const d = drawer.getBoundingClientRect()
      const border = parseFloat(getComputedStyle(header).borderBottomWidth) || 0
      // Where the drawer SHOULD start: the header's padding-box bottom.
      return { actual: d.top, expected: h.bottom - border, border }
    })
    assert(
      seam !== null && Math.abs(seam.actual - seam.expected) < 0.5,
      `the drawer starts exactly at the header's padding-box edge, no seam (top ${seam?.actual}, expected ${seam?.expected}, border ${seam?.border}px)`,
    )
  }

  // THE `md` CROSSING — the drawer closes and hands focus to the desktop bar.
  // Runs last because it resizes the viewport out of mobile and does not put it
  // back; everything above needs the phone width.
  //
  // Reproduced before the fix: phone in portrait, drawer open, focus on a drawer
  // link, rotate to landscape. The drawer and the hamburger both go display:none,
  // the browser blurs to `<body>`, and the restore skipped the now-hidden trigger
  // — so focus sat on `<body>` and the next Tab restarted from the top of the
  // document. Two earlier rounds touched this code and neither fixed it: the
  // first claimed a blur it never performed, the second described the loss
  // accurately and left it in place.
  //
  // The fallback is deliberately the desktop NAV rather than a generic
  // `main[tabindex="-1"]`: at `md` the desktop bar is what replaces the drawer,
  // carrying the same links, so the reader keeps their place instead of being
  // dropped at the top of the page.
  {
    // The drawer is still open from the seam check above.
    await mpage.focus('[data-testid="nav-features-mobile"]')
    const before = await mpage.evaluate(() => document.activeElement?.getAttribute('data-testid'))
    assert(before === 'nav-features-mobile', `precondition: focus is on a drawer link before the resize (${before})`)

    await mpage.setViewportSize({ width: 900, height: 840 })
    await mpage.waitForSelector('[data-testid="nav-features-mobile"]', { state: 'detached' })

    const after = await mpage.evaluate(() => {
      const first = document.querySelector('[data-testid="marketing-desktop-nav"] a, [data-testid="marketing-desktop-nav"] button')
      return {
        expanded: document.querySelector('[data-testid="nav-mobile-toggle"]')?.getAttribute('aria-expanded'),
        onDesktopFirst: Boolean(first) && document.activeElement === first,
        onBody: document.activeElement === document.body,
        id: document.activeElement?.getAttribute('data-testid'),
      }
    })
    // Deleting the matchMedia effect leaves the drawer mounted, so the
    // `detached` wait above times out before this is even reached.
    assert(after.expanded === 'false', `growing past md closes the drawer, so the hidden trigger stops claiming aria-expanded=true (${after.expanded})`)
    // Deleting the desktop-nav fallback drops focus to `<body>`, which is exactly
    // what `onBody` rejects; the identity check pins WHERE it landed, so focusing
    // some other arbitrary element does not pass either.
    assert(
      after.onDesktopFirst && !after.onBody,
      `focus moves to the desktop bar's first item, not body (desktop ${after.onDesktopFirst}, body ${after.onBody}, ${after.id})`,
    )
    // Put the phone viewport back. The block above is last today, but "last" is
    // not an invariant anything enforces, and a block appended after it would
    // inherit desktop width and fail while blaming the drawer.
    await mpage.setViewportSize({ width: 390, height: 840 })
  }

  await mobile.close()
} finally {
  await browser.close()
}

// THE `md` BREAKPOINT IS IN `rem`, SO IT MOVES WITH THE READER'S FONT SIZE.
// This runs in its own browser because the default font size is a launch-time
// Blink setting, not a context option.
//
// globals.css declares `--breakpoint-md: 48rem`, which Tailwind builds the `md:`
// variant from. `rem` in a media query resolves against the
// browser's DEFAULT font size, so at Chrome's "Very large" (24px) the md
// breakpoint is 1152px, not 768px.
//
// The defect this pins: the drawer's close-on-desktop effect once queried a
// hardcoded `(min-width: 768px)`. At a 1000px window with a 24px default font
// the CSS said mobile (hamburger visible, desktop bar `display:none`) while the
// effect said desktop, so every attempt to open the nav closed it again on the
// same commit. The marketing nav was unreachable from 768px to 1152px — for
// exactly the low-vision readers most likely to have raised their font size.
//
// Reverting the effect to a px literal fails the "stays open" assertion below.
const bigFont = await chromium.launch({ headless: true, args: ['--blink-settings=defaultFontSize=24'] })
try {
  const ctx = await bigFont.newContext({ viewport: { width: 1000, height: 840 } })
  const page = await ctx.newPage()
  await page.goto(`${BASE}/features`, { waitUntil: 'networkidle' })

  // Precondition: we are genuinely BELOW the CSS md at this width, i.e. the
  // enlarged font actually took effect. Without this the whole leg could pass by
  // testing nothing, on a browser that ignored the flag.
  const media = await page.evaluate(() => ({
    token: getComputedStyle(document.documentElement).getPropertyValue('--breakpoint-md').trim(),
    belowMd: !window.matchMedia('(min-width: 48rem)').matches,
    width: window.innerWidth,
  }))
  assert(media.token === '48rem', `the md breakpoint is declared in rem, so it tracks the reader's font size (${media.token})`)
  assert(
    media.belowMd && media.width >= 768,
    `precondition: at ${media.width}px with a 24px default font the page is still BELOW the css md, where a 768px literal would disagree (belowMd ${media.belowMd})`,
  )
  assert(await page.locator('[data-testid="nav-mobile-toggle"]').isVisible(), 'precondition: the hamburger is the live nav control at this width')
  assert(!(await page.locator('[data-testid="marketing-desktop-nav"]').isVisible()), 'precondition: the desktop bar is hidden here, so the hamburger is the ONLY way into the nav')

  await page.click('[data-testid="nav-mobile-toggle"]')

  // DETERMINISTIC, checked before the timing one. The buggy version set
  // `menuOpen=false` in the same effect flush as the open, so `aria-expanded`
  // reads false immediately and never depends on how fast the machine is.
  //
  // The visibility check below cannot carry this alone: the drawer's exit
  // animation runs 200ms before unmount, Playwright's `isVisible()` is true for
  // an opacity-0 element mid-animation, and the timer starts a few tens of ms
  // after the click. That leaves roughly 150ms of margin on a box also running
  // the dev server and Mongo — a race that fails OPEN, i.e. passes while the
  // defect is present. Kept as a second, independent half rather than removed.
  assert(
    (await page.getAttribute('[data-testid="nav-mobile-toggle"]', 'aria-expanded')) === 'true',
    'the drawer STAYS open below the css md: the trigger still reports aria-expanded=true after opening',
  )
  await page.waitForTimeout(400)
  assert(
    await page.locator('[data-testid="nav-features-mobile"]').isVisible(),
    'and it is still in the DOM and visible 400ms later, so an enlarged default font never strands the reader with no reachable nav',
  )
  await ctx.close()
} finally {
  await bigFont.close()
}

if (failures > 0) {
  console.error(`\ngate-features: ${failures} failure(s)`)
  process.exit(1)
}
console.log('\ngate-features: all assertions passed')
