// v1.5 Phase 2 Step 3 gate: robots.txt (static) + sitemap.xml (dynamic,
// proven not static by publishing mid-test) + per-page title/meta/OG tags
// (AC 8).
import { requireLane } from './lib/lane.mjs'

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

let adminToken = await adminLogin(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await adminLogin(ADMIN))
}
if (!adminToken) {
  console.error('gate-seo: cannot bootstrap admin')
  process.exit(1)
}

// robots.txt — static, fixed allow/disallow list.
const robots = await fetch(`${BASE}/robots.txt`).then((r) => r.text())
assert(robots.includes('Allow: /demo'), 'robots.txt allows /demo')
assert(robots.includes('Disallow: /admin'), 'robots.txt disallows /admin')
assert(robots.includes('Disallow: /reader'), 'robots.txt disallows /reader')
assert(robots.includes('Disallow: /feeds'), 'robots.txt disallows /feeds')
assert(robots.includes('Disallow: /account'), 'robots.txt disallows /account')

// sitemap.xml — dynamic, and <loc> entries MUST be fully-qualified per the
// sitemaps.org protocol (a review caught the original version emitting bare
// paths, which is invalid and gets rejected by Search Console — checking
// for an absolute URL here, not just presence, so a regression back to
// relative paths actually fails this gate).
const sitemapBefore = await fetch(`${BASE}/sitemap.xml`).then((r) => r.text())
const locRe = (path) => new RegExp(`<loc>https?://[^<]+${path.replace('/', '\\/')}</loc>`)
assert(locRe('/').test(sitemapBefore), 'sitemap lists the homepage with an absolute URL')
assert(locRe('/faq').test(sitemapBefore) || locRe('/privacy').test(sitemapBefore), 'sitemap lists at least one supporting page with an absolute URL')
assert(locRe('/demo').test(sitemapBefore), 'sitemap lists the fixed /demo path with an absolute URL')
assert(!sitemapBefore.includes('<loc>/'), 'no relative <loc> entries anywhere in the sitemap')

const stamp = Date.now()
const newSlug = `gate-seo-new-page-${stamp}`
await api('POST', '/marketing-pages', {
  token: adminToken,
  body: { title: 'Gate SEO New Page', slug: newSlug, _status: 'published', layout: [] },
})
const sitemapAfter = await fetch(`${BASE}/sitemap.xml`).then((r) => r.text())
assert(locRe(`/${newSlug}`).test(sitemapAfter), 'a newly-published page appears in the NEXT sitemap request (dynamic, not static), with an absolute URL')

// robots.txt's Sitemap: directive must also be absolute (same protocol
// requirement) — it's a static file, so this is a fixed, hardcoded URL,
// not derived from the request.
assert(/Sitemap: https?:\/\//.test(robots), "robots.txt's Sitemap: directive is an absolute URL")

// Per-page title + meta + OG tags in raw HTML — og:image/twitter:image
// must be absolute (same defect class as the sitemap: a relative path
// passes a naive substring check while being broken against Twitter/
// LinkedIn's unfurlers on a real deployed host).
const homeHtml = await fetch(`${BASE}/`).then((r) => r.text())
assert(/<title>[^<]+<\/title>/.test(homeHtml), 'homepage has a <title>')
assert(homeHtml.includes('name="description"'), 'homepage has a meta description')
assert(homeHtml.includes('property="og:title"'), 'homepage has an OG title tag')
assert(/property="og:image" content="https?:\/\/[^"]+og-default\.png"/.test(homeHtml), 'homepage og:image is an absolute URL to the default OG image')
assert(/name="twitter:image" content="https?:\/\//.test(homeHtml), 'homepage twitter:image is an absolute URL')

const privacyHtml = await fetch(`${BASE}/privacy`).then((r) => r.text())
assert(/property="og:image" content="https?:\/\/[^"]+og-default\.png"/.test(privacyHtml), 'privacy page inherits the site-wide default OG image, as an absolute URL')
// One assertion, reading BOTH titles out of the real responses: the privacy page
// has a title of its own, and it is not the homepage's. A presence check in
// front of this only restated its first half.
const homeTitle = homeHtml.match(/<title>([^<]+)<\/title>/)?.[1] ?? null
const privacyTitle = privacyHtml.match(/<title>([^<]+)<\/title>/)?.[1] ?? null
assert(
  Boolean(privacyTitle) && privacyTitle !== homeTitle,
  `privacy page carries its own <title>, different from the homepage's (privacy ${JSON.stringify(privacyTitle)} vs home ${JSON.stringify(homeTitle)})`,
)

console.log(
  '\nNOTE: the link-unfurl check (homepage + one supporting page) is a manual/tool ' +
    'step per the plan — not automated here. Record it in the phase file Execution log ' +
    'when performed.',
)

if (failures > 0) {
  console.error(`gate-seo: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-seo: all scripted assertions passed (unfurl check remains manual)')
