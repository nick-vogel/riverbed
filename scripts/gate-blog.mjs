// UI-overhaul Phase 4 Step 2 gate — the /blog routes (AC 17) and the live
// Features-nav discharge of AC 30 (deferred from Phase 3). Proves:
//   - /blog renders the index on the design system (blog-index + a card/featured);
//   - /blog/<slug> renders a published post with its body, and a distinct <head>
//     carrying a per-post title + meta description + absolute OG/Twitter image;
//   - a DRAFT post's URL 404s publicly (drafts never leak);
//   - the sitemap lists /blog and each published post URL, fully-qualified, and
//     does NOT list the draft;
//   - editing a published post in admin surfaces on /blog/<slug> with no deploy
//     (per-request SSR round trip), then restores;
//   - the rendered /blog + post HTML have no em-dashes;
//   - the Features nav item renders on a real /blog page, active-state OFF, in
//     both the desktop bar and the mobile drawer (AC 30 live discharge).
//
// Self-seeds its own fixture posts (a published one + a draft) so it is
// standalone and idempotent; deletes them at the end. Content/testid presence is
// checked on the raw SSR response with JS .includes() (NOT shell grep — the RSC
// flight payload trips grep's binary detection); nav interaction uses Playwright.
import { chromium } from 'playwright'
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
const richTextBody = (text) => ({
  root: { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', text }] }] },
})
const count = (html, testid) => html.split(`data-testid="${testid}"`).length - 1

let adminToken = await adminLogin(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await adminLogin(ADMIN))
}
if (!adminToken) {
  console.error('gate-blog: cannot bootstrap admin')
  process.exit(1)
}

const stamp = Date.now()
const pubSlug = `gate-blog-published-${stamp}`
const draftSlug = `gate-blog-draft-${stamp}`
const bodyMarker = `GATE BLOG BODY ${stamp}`
// A code block with special chars and a linebreak node, to gate the custom
// lexical code converter (escaping + multi-line handling).
const codeLine1 = `GATECODE-${stamp} & <x>`
const codeLine2 = `GATECODE2-${stamp}`
const bodyWithCode = {
  root: {
    type: 'root',
    children: [
      { type: 'paragraph', children: [{ type: 'text', text: bodyMarker }] },
      {
        type: 'code',
        children: [{ type: 'text', text: codeLine1 }, { type: 'linebreak' }, { type: 'text', text: codeLine2 }],
      },
    ],
  },
}

let pub = null
let pub2 = null
let draft = null
const fillerIds = []
try {
  pub = (
    await api('POST', '/posts', {
      token: adminToken,
      body: {
        title: `Gate blog published ${stamp}`,
        slug: pubSlug,
        excerpt: 'A published fixture post for the gate.',
        category: 'Product',
        author: 'Gate Runner',
        motif: 'ember',
        featured: true,
        body: bodyWithCode,
        // `/blog` leads with the newest featured post, so today keeps this one on page 1.
        publishedDate: new Date().toISOString(),
        _status: 'published',
      },
    })
  ).json?.doc
  // A second published post so the post-to-post navigation has a neighbour,
  // independent of any real content in the DB.
  pub2 = (
    await api('POST', '/posts', {
      token: adminToken,
      body: {
        title: `Gate blog neighbour ${stamp}`,
        slug: `gate-blog-neighbour-${stamp}`,
        excerpt: 'A second published fixture.',
        body: richTextBody('neighbour body'),
        publishedDate: '2026-06-16T00:00:00.000Z',
        _status: 'published',
      },
    })
  ).json?.doc
  draft = (
    await api('POST', '/posts', {
      token: adminToken,
      body: { title: `Gate blog draft ${stamp}`, slug: draftSlug, body: richTextBody('draft body'), _status: 'draft' },
    })
  ).json?.doc
  assert(Boolean(pub) && Boolean(pub2) && Boolean(draft), 'seeded two published and one draft fixture post')
  if (!pub || !pub2 || !draft) throw new Error('fixture seed failed')

  // What a visitor can see: the response minus its <head> and its scripts. The
  // loader's data ships in a <script>, so a search of the whole response finds
  // the title and the body even on a build that renders neither.
  const rendered = (html) => html.replace(/<head[\s\S]*?<\/head>/, '').replace(/<script[\s\S]*?<\/script>/g, '')

  let indexHtml = await fetch(`${BASE}/blog`).then((r) => r.text())
  assert(count(indexHtml, 'blog-index') === 1, '/blog renders the blog-index wrapper')
  assert(rendered(indexHtml).includes(pub.title), '/blog lists the published post title')
  assert(
    new RegExp(`<a[^>]*href="/blog/${pubSlug}"[^>]*data-testid="blog-(featured|card)"`).test(rendered(indexHtml)),
    '/blog renders the published post as a featured lead or a card',
  )
  assert(!indexHtml.includes(draft.title), '/blog does NOT list the draft post')
  assert(indexHtml.includes('data-testid="marketing-footer"'), '/blog renders through MarketingLayout (footer present)')

  let postHtml = await fetch(`${BASE}/blog/${pubSlug}`).then((r) => r.text())
  assert(count(postHtml, 'blog-post') === 1, '/blog/<slug> renders the blog-post article')
  assert(rendered(postHtml).includes(pub.title), '/blog/<slug> renders the post title')
  assert(count(postHtml, 'blog-post-body') === 1, '/blog/<slug> renders the post body container')
  assert(rendered(postHtml).includes(bodyMarker), '/blog/<slug> renders the (lexical → HTML) body content')
  // The custom lexical code converter: renders <pre><code>, escapes & / < / >,
  // and preserves multi-line content (linebreak nodes → newlines).
  assert(
    postHtml.includes('<pre><code>') &&
      postHtml.includes(`GATECODE-${stamp} &amp; &lt;x&gt;`) &&
      postHtml.includes(codeLine2),
    '/blog/<slug> renders a lexical code block: escaped and multi-line preserved',
  )

  const draftRes = await fetch(`${BASE}/blog/${draftSlug}`)
  assert(draftRes.status === 404, `a draft post URL 404s publicly (${draftRes.status})`)

  const sitemap = await fetch(`${BASE}/sitemap.xml`).then((r) => r.text())
  assert(new RegExp(`<loc>https?://[^<]+/blog</loc>`).test(sitemap), 'sitemap lists /blog, fully-qualified')
  assert(
    new RegExp(`<loc>https?://[^<]+/blog/${pubSlug}</loc>`).test(sitemap),
    'sitemap lists the published post URL, fully-qualified',
  )
  assert(!sitemap.includes(`/blog/${draftSlug}`), 'sitemap does NOT list the draft post')

  assert(/<title>[^<]+<\/title>/.test(postHtml), '/blog/<slug> has a <title>')
  // A post with a blank SEO metaDescription must still ship a meta description
  // (falls back to the excerpt) — a missing one costs Lighthouse SEO points.
  assert(/name="description" content="[^"]+"/.test(postHtml), '/blog/<slug> has a meta description (excerpt fallback when SEO field blank)')
  assert(/property="og:title"/.test(postHtml), '/blog/<slug> has an og:title')
  assert(/property="og:type" content="article"/.test(postHtml), '/blog/<slug> og:type is article')
  assert(/property="og:image" content="https?:\/\/[^"]+"/.test(postHtml), '/blog/<slug> og:image is an absolute URL')
  assert(/name="twitter:image" content="https?:\/\//.test(postHtml), '/blog/<slug> twitter:image is an absolute URL')
  const homeTitle = (await fetch(`${BASE}/`).then((r) => r.text())).match(/<title>([^<]+)<\/title>/)?.[1]
  const postTitle = postHtml.match(/<title>([^<]+)<\/title>/)?.[1]
  assert(Boolean(postTitle) && postTitle !== homeTitle, "/blog/<slug> has its own <title>, distinct from the homepage's")

  const editedTitle = `Gate blog EDITED ${stamp}`
  await api('PATCH', `/posts/${pub.id}`, { token: adminToken, body: { title: editedTitle, _status: 'published' } })
  postHtml = await fetch(`${BASE}/blog/${pubSlug}`).then((r) => r.text())
  assert(postHtml.includes(editedTitle), 'edited post title is live on /blog/<slug> with no deploy')
  await api('PATCH', `/posts/${pub.id}`, { token: adminToken, body: { title: pub.title, _status: 'published' } })
  postHtml = await fetch(`${BASE}/blog/${pubSlug}`).then((r) => r.text())
  assert(postHtml.includes(pub.title), 'original post title restored after the round trip')
  indexHtml = await fetch(`${BASE}/blog`).then((r) => r.text())

  const EM_DASH_RE = /—|&#8212;|&#x2014;|&mdash;/
  assert(!EM_DASH_RE.test(indexHtml), '/blog rendered HTML has no em-dashes')
  assert(!EM_DASH_RE.test(postHtml), '/blog/<slug> rendered HTML has no em-dashes')

  assert(postHtml.includes('application/ld+json') && postHtml.includes('"BlogPosting"'), '/blog/<slug> emits BlogPosting JSON-LD')
  assert(indexHtml.includes('application/ld+json') && indexHtml.includes('"@type":"Blog"'), '/blog emits Blog JSON-LD')

  assert(count(postHtml, 'blog-post-nav') === 1, '/blog/<slug> renders the post-to-post navigation')
  assert(
    postHtml.includes('data-testid="blog-post-prev"') || postHtml.includes('data-testid="blog-post-next"'),
    '/blog/<slug> links at least one neighbouring post (prev or next)',
  )

  for (let i = 0; i < 10; i++) {
    const f = (
      await api('POST', '/posts', {
        token: adminToken,
        body: { title: `Gate filler ${stamp}-${i}`, slug: `gate-filler-${stamp}-${i}`, body: richTextBody('filler'), _status: 'published' },
      })
    ).json?.doc
    if (f?.id) fillerIds.push(f.id)
  }
  const pagedHtml = await fetch(`${BASE}/blog`).then((r) => r.text())
  assert(count(pagedHtml, 'blog-pagination') === 1, '/blog renders pagination controls when posts spill past one page')
  assert(count(pagedHtml, 'blog-page') >= 2, '/blog pagination shows more than one page')
  const cardsShown = count(pagedHtml, 'blog-card')
  assert(cardsShown === 9, `/blog shows exactly one page (9) of cards when posts spill past it (${cardsShown})`)

  // AC 6, no inline styles. `scripts/gate-features.mjs` carries the canonical
  // statement of this rule: why the subject is the SERVED HTML rather than a
  // route file, and why `<style>` elements are deliberately missed. What is
  // specific to this file is the limit below.
  //
  // THE LIMIT: `pagedHtml` and `postHtml` are each one server-rendered branch.
  // Markup that only a client render produces, and markup behind an
  // interaction neither response performs (the open mobile drawer that the
  // AC 30 leg below drives with Playwright, an empty or error state), is absent
  // from these strings, so an inline style there passes here. That leg's live
  // DOM is where such a branch would get its own assertion; until one exists, NO
  // automated check reads those states, and the human step is a manual pass
  // over the open drawer and the error state.
  assert(!/\sstyle="/.test(pagedHtml), '/blog serves no element with an inline style attribute (AC 6)')
  assert(!/\sstyle="/.test(postHtml), '/blog/<slug> serves no element with an inline style attribute (AC 6)')

  // AC 30, discharged live: the Features nav on a REAL /blog page, active OFF,
  // in the desktop bar AND the mobile drawer.
  assert(indexHtml.includes('data-testid="nav-features"'), 'Features nav item renders on /blog (desktop bar)')

  const browser = await chromium.launch({ headless: true })
  try {
    const desktop = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const dpage = await desktop.newPage()
    await dpage.goto(`${BASE}/blog`, { waitUntil: 'networkidle' })
    await dpage.waitForSelector('[data-testid="nav-features"]')
    assert(
      (await dpage.getAttribute('[data-testid="nav-features"]', 'aria-current')) === null,
      'Features nav item is NOT active (aria-current unset) on /blog',
    )
    await desktop.close()

    const mobile = await browser.newContext({ viewport: { width: 390, height: 840 }, isMobile: true, hasTouch: true })
    const mpage = await mobile.newPage()
    await mpage.goto(`${BASE}/blog`, { waitUntil: 'networkidle' })
    await mpage.waitForSelector('[data-testid="nav-mobile-toggle"]')
    await mpage.click('[data-testid="nav-mobile-toggle"]')
    const drawerItemShown = await mpage
      .waitForSelector('[data-testid="nav-features-mobile"]', { state: 'visible' })
      .then(() => true)
      .catch(() => false)
    assert(drawerItemShown, 'Features item appears in the /blog mobile drawer')
    await mobile.close()
  } finally {
    await browser.close()
  }
} finally {
  // Cleanup fixtures so the gate is idempotent.
  if (pub?.id) await api('DELETE', `/posts/${pub.id}`, { token: adminToken })
  if (pub2?.id) await api('DELETE', `/posts/${pub2.id}`, { token: adminToken })
  if (draft?.id) await api('DELETE', `/posts/${draft.id}`, { token: adminToken })
  for (const id of fillerIds) await api('DELETE', `/posts/${id}`, { token: adminToken })
}

if (failures > 0) {
  console.error(`\ngate-blog: ${failures} failure(s)`)
  process.exit(1)
}
console.log('\ngate-blog: all assertions passed')
