// RVBD-51 gate — every PUBLIC page carries a self-referencing
// `<link rel="canonical">` with an absolute href built from the site origin plus
// that page's own path.
//
// The assertion that matters is the LAST one in each block: the href must equal
// the URL derived from the route being fetched. A gate that only asserted
// "a canonical tag exists" would pass against a single hardcoded URL stamped on
// every page, which is the exact defect a canonical tag creates rather than
// fixes (one URL claiming to be the canonical form of six different pages).
// So the expected href is computed per route here, and a cross-route uniqueness
// check runs at the end.
//
// Read off the raw SSR HTML with .includes()/regex rather than shell grep: the
// RSC flight payload in these documents trips grep's binary detection (see
// gate-blog.mjs). No browser needed — a canonical tag is an SSR concern, and
// asserting it on the server response is the stronger claim.
//
// Self-seeds a published blog post so the `/blog/<slug>` case is exercised
// without depending on seeded content, and deletes it at the end.
import { requireLane } from './lib/lane.mjs'

const BASE = (await requireLane({ server: true })).base
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

// Hardcoded literal, NOT derived from NEXT_PUBLIC_SERVER_URL / SERVER_URL. The
// product resolver (src/utilities/canonical.ts, resolveCanonicalOrigin) reads
// those same two env vars and floors to this same literal when they are unset
// or unusable. If this gate read the env vars too, it would be checking that
// the product AGREES WITH ITSELF, not that it produces the right value: a
// product resolver whose entire body was replaced with
// `return DEFAULT_CANONICAL_ORIGIN` would still make every assertion below
// pass, because gate and product would be reading (and hardcoding) the exact
// same fallback in lockstep. Writing the production origin here as a literal,
// independent of the product's inputs, is what makes the mutation-test in
// RVBD-106 catch that failure mode.
const ORIGIN = 'https://riverbedfeed.com'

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
  console.error('gate-canonical: cannot bootstrap admin')
  process.exit(1)
}

// Pull every <link rel="canonical"> out of a document. Returns the hrefs, so an
// accidental SECOND canonical (two matched routes both emitting one) is visible
// rather than silently ignored: a page with two canonicals is treated by
// crawlers as having none.
const canonicalHrefs = (html) => {
  const out = []
  const re = /<link\b[^>]*>/gi
  let m
  while ((m = re.exec(html)) !== null) {
    const tag = m[0]
    if (!/\brel\s*=\s*["']canonical["']/i.test(tag)) continue
    const href = /\bhref\s*=\s*["']([^"']*)["']/i.exec(tag)
    out.push(href ? href[1] : null)
  }
  return out
}

// Pull the content of `<meta name="robots" content="...">` out of a document,
// case-insensitively on both the tag order of the attributes and their casing.
const robotsMetaContent = (html) => {
  const re = /<meta\b[^>]*>/gi
  let m
  while ((m = re.exec(html)) !== null) {
    const tag = m[0]
    if (!/\bname\s*=\s*["']robots["']/i.test(tag)) continue
    const content = /\bcontent\s*=\s*["']([^"']*)["']/i.exec(tag)
    return content ? content[1] : null
  }
  return null
}

const fetchHtml = async (path) => {
  const res = await fetch(`${BASE}${path}`, { headers: { Accept: 'text/html' } })
  return { status: res.status, html: await res.text() }
}

const richTextBody = (text) => ({
  root: { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', text }] }] },
})

const stamp = Date.now()
const postSlug = `canonical-gate-${stamp}`
let post = null

try {
  post = (
    await api('POST', '/posts', {
      token: adminToken,
      body: {
        title: `Canonical gate post ${stamp}`,
        slug: postSlug,
        excerpt: 'Fixture post for the canonical-tag gate.',
        category: 'Product',
        author: 'Gate Runner',
        motif: 'ember',
        body: richTextBody(`canonical gate body ${stamp}`),
        publishedDate: '2026-06-15T00:00:00.000Z',
        _status: 'published',
      },
    })
  ).json?.doc

  assert(Boolean(post?.id), 'seeded a published fixture post')

  // Route path -> the canonical URL that route must claim for itself.
  // `/` is the trailing-slash exception; everything else carries none.
  const cases = [
    { path: '/', expected: `${ORIGIN}/` },
    { path: '/demo', expected: `${ORIGIN}/demo` },
    { path: '/features', expected: `${ORIGIN}/features` },
    { path: '/blog', expected: `${ORIGIN}/blog` },
    { path: `/blog/${postSlug}`, expected: `${ORIGIN}/blog/${postSlug}` },
  ]

  const seen = new Map()

  for (const { path, expected } of cases) {
    const { status, html } = await fetchHtml(path)
    assert(status === 200, `${path} responds 200`)
    if (status !== 200) continue

    const hrefs = canonicalHrefs(html)
    assert(hrefs.length === 1, `${path} carries exactly one rel="canonical" (found ${hrefs.length})`)
    const href = hrefs[0]
    assert(href === expected, `${path} canonical href is ${expected} (got ${href ?? 'none'})`)
    assert(typeof href === 'string' && /^https?:\/\//.test(href), `${path} canonical href is absolute`)
    assert(!/[?#]/.test(href ?? ''), `${path} canonical href carries no query string or fragment`)
    if (href) seen.set(path, href)
  }

  // The check a hardcoded single URL cannot survive.
  assert(
    new Set(seen.values()).size === seen.size && seen.size === cases.length,
    `all ${cases.length} public routes claim DISTINCT canonical URLs (${new Set(seen.values()).size} distinct of ${seen.size})`,
  )

  // Query strings must not leak into the canonical: `/blog?page=2` is the same
  // page as `/blog`, and saying so is the point of the tag.
  //
  // ⚠ HONESTY NOTE: today every route hands `canonicalLink()` a literal path, so
  // no query string can reach it and this assertion is nearly trivially true. It
  // is kept as a REGRESSION check, not as proof: the moment someone derives the
  // path from the router location (`match.pathname` plus search) instead, this
  // is the assertion that catches the leak. The stripping itself is proved by
  // `src/utilities/canonical.test.ts`, which mutation-testing confirms fails
  // when the strip is removed.
  const withQuery = await fetchHtml('/blog?page=2&utm_source=gate')
  if (withQuery.status === 200) {
    const [href] = canonicalHrefs(withQuery.html)
    assert(href === `${ORIGIN}/blog`, `/blog?page=2 canonical still points at ${ORIGIN}/blog (got ${href ?? 'none'})`)
  } else {
    assert(false, '/blog?page=2 responds 200')
  }

  // A marketing page served through the dynamic `$slug` route. Discovered from
  // the sitemap rather than assumed, so the gate does not depend on which pages
  // happen to be published in this database.
  const sitemap = await fetch(`${BASE}/sitemap.xml`).then((r) => r.text())
  const slugPath = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)]
    .map((m) => m[1].replace(/^https?:\/\/[^/]+/, ''))
    .find((p) => /^\/[^/]+$/.test(p) && !['/demo', '/features', '/blog'].includes(p))

  if (slugPath) {
    const { status, html } = await fetchHtml(slugPath)
    assert(status === 200, `${slugPath} responds 200`)
    if (status === 200) {
      const [href] = canonicalHrefs(html)
      assert(href === `${ORIGIN}${slugPath}`, `${slugPath} canonical href is ${ORIGIN}${slugPath} (got ${href ?? 'none'})`)
    }
  } else {
    // A skip here would read as success: the $slug route's canonical guard
    // would go unexercised on any run against a database with no extra
    // marketing page, silently. Fail loudly instead so the gap is visible and
    // someone has to seed a marketing page (or explicitly accept the gap)
    // rather than the gate quietly passing without covering the route.
    assert(false, 'sitemap.xml lists an extra marketing-page slug to exercise the $slug route case')
  }

  // Negative control: the authenticated reader is deliberately NOT canonicalised
  // (RVBD-51 scopes the tag to public pages). This pins the boundary so a future
  // "add it everywhere" change is a deliberate decision, not a drift.
  const reader = await fetchHtml('/reader')
  assert(reader.status === 200, '/reader responds 200 (negative control must actually run, not be skipped)')
  if (reader.status === 200) {
    assert(canonicalHrefs(reader.html).length === 0, '/reader carries no canonical tag (public pages only)')
  }

  // /login: crawlable (robots.txt allows `/`, disallows only /admin, /reader,
  // /feeds and /account) but decided to get noindex rather than a canonical
  // (RVBD-106) — a login form has no search value. Assert both halves of that
  // decision explicitly, the same way as the /reader negative control above.
  const login = await fetchHtml('/login')
  assert(login.status === 200, '/login responds 200 (noindex check must actually run, not be skipped)')
  if (login.status === 200) {
    assert(canonicalHrefs(login.html).length === 0, '/login carries no canonical tag')
    assert(robotsMetaContent(login.html) === 'noindex', `/login carries a robots noindex meta tag (got ${robotsMetaContent(login.html) ?? 'none'})`)
  }
} finally {
  if (post?.id) await api('DELETE', `/posts/${post.id}`, { token: adminToken })
}

if (failures > 0) {
  console.error(`\ngate-canonical: ${failures} failure(s)`)
  process.exit(1)
}
console.log('\ngate-canonical: all assertions passed')
