// UI-overhaul Phase 4 Step 3 gate — the blog RSS feed (AC 18). Proves:
//   - /blog/rss.xml is served as RSS/XML and is WELL-FORMED: it parses through
//     `rss-parser`, the SAME library Riverbed's own poll path uses
//     (src/lib/feedFetcher.ts). This is the parser-layer "self-subscribe" proof
//     (Nick's call 2026-07-24): the dev SSRF guard hard-blocked a localhost
//     network poll, so acceptance by the real parser stands in for "items poll
//     in" — Riverbed's parser accepts Riverbed's own feed. (Phase 5 added a
//     loopback-only hatch gated on ALLOW_LOOPBACK_FETCH=1 + non-production, so a
//     real self-poll is now reachable for a gate that wants it; this one keeps
//     the parser-layer proof, which needs no dev-server env var.)
//   - it carries the required RSS 2.0 shape: <rss>/<channel>/<title>/<link>,
//     a self <atom:link>, and one <item> per PUBLISHED post with a stable
//     id-based <guid isPermaLink="false">, <pubDate>, and CDATA body;
//   - draft posts are absent from the feed;
//   - the item <guid> is the Payload post id (NOT the URL), so a slug rename
//     never re-notifies subscribers;
//   - CDATA escaping holds against real prose: a post whose excerpt/body carry
//     `&`, `<`, `>`, quotes, and the literal `]]>` sequence still parses and its
//     content survives intact;
//   - /blog links the feed via <link rel="alternate" type="application/rss+xml">.
//
// Self-seeds its fixtures (two published + one draft) and deletes them, so it is
// standalone and idempotent.
import Parser from 'rss-parser'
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
// A lexical body carrying characters that would break naive XML templating.
const trickyBody = (marker) => ({
  root: {
    type: 'root',
    children: [
      { type: 'paragraph', children: [{ type: 'text', text: `${marker} with A & B < C > "quoted" prose.` }] },
    ],
  },
})

let adminToken = await adminLogin(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await adminLogin(ADMIN))
}
if (!adminToken) {
  console.error('gate-blog-rss: cannot bootstrap admin')
  process.exit(1)
}

const stamp = Date.now()
const marker1 = `RSSBODYMARKER1_${stamp}`
// The CDATA-close sequence ]]> plus & < > and quotes, in a plain-text field (the
// excerpt → <description>), directly exercises the CDATA split.
const trickyExcerpt = `Edge: a ]]> sequence & "quotes" and <tags> in the summary.`
let post1 = null
let post2 = null
let draft = null
try {
  post1 = (
    await api('POST', '/posts', {
      token: adminToken,
      body: {
        title: `RSS one ${stamp}`,
        slug: `rss-one-${stamp}`,
        excerpt: trickyExcerpt,
        category: 'Guides',
        author: 'Gate Runner',
        body: trickyBody(marker1),
        publishedDate: '2026-06-10T00:00:00.000Z',
        _status: 'published',
      },
    })
  ).json?.doc
  post2 = (
    await api('POST', '/posts', {
      token: adminToken,
      body: {
        title: `RSS two ${stamp}`,
        slug: `rss-two-${stamp}`,
        excerpt: 'A perfectly ordinary second post.',
        body: trickyBody(`RSSBODYMARKER2_${stamp}`),
        publishedDate: '2026-06-12T00:00:00.000Z',
        _status: 'published',
      },
    })
  ).json?.doc
  draft = (
    await api('POST', '/posts', {
      token: adminToken,
      body: { title: `RSS draft ${stamp}`, slug: `rss-draft-${stamp}`, body: trickyBody('draftmarker'), _status: 'draft' },
    })
  ).json?.doc
  assert(Boolean(post1) && Boolean(post2) && Boolean(draft), 'seeded two published posts and one draft')
  if (!post1 || !post2 || !draft) throw new Error('fixture seed failed')

  // 1. Served as RSS/XML with the required RSS 2.0 shape.
  const res = await fetch(`${BASE}/blog/rss.xml`)
  assert(res.status === 200, `/blog/rss.xml responds 200 (${res.status})`)
  const ctype = res.headers.get('content-type') || ''
  assert(/(rss\+xml|application\/xml|text\/xml)/.test(ctype), `/blog/rss.xml Content-Type is XML/RSS (${ctype})`)
  const xml = await res.text()
  for (const [needle, label] of [
    ['<rss', '<rss> root'],
    ['<channel>', '<channel>'],
    ['<atom:link', 'self <atom:link>'],
    ['<guid isPermaLink="false">', 'id-based <guid isPermaLink="false">'],
    ['<pubDate>', '<pubDate>'],
    ['<content:encoded>', '<content:encoded> body'],
  ]) {
    assert(xml.includes(needle), `feed carries ${label}`)
  }

  // 2. Well-formed: Riverbed's OWN parser (rss-parser, the poll-path lib)
  //    accepts the feed — the parser-layer self-subscribe proof (AC 18).
  const parser = new Parser({ customFields: { item: [['content:encoded', 'contentEncoded']] } })
  let feed = null
  try {
    feed = await parser.parseString(xml)
    // Not "parseString did not throw" — that is a test that cannot fail. The
    // fact asserted is the PRODUCT of the parse: a channel with a title and at
    // least one item. rss-parser resolves happily on a document that carries
    // neither, and such a feed subscribes to nothing.
    assert(
      Boolean(feed) &&
        typeof feed.title === 'string' &&
        feed.title.length > 0 &&
        Array.isArray(feed.items) &&
        feed.items.length > 0,
      'rss-parser (the poll-path library) accepts Riverbed’s own feed — well-formed',
    )
  } catch (e) {
    assert(false, `rss-parser accepts Riverbed’s own feed — well-formed (threw: ${e.message})`)
  }

  if (feed) {
    // 3. Both published fixtures present (id-based guids), the draft absent.
    //    Asserted as a subset, not an exact count — real seed posts may also be
    //    published in the same DB, and the feed correctly lists them too.
    const guids = new Set(feed.items.map((i) => i.guid))
    assert(guids.has(String(post1.id)) && guids.has(String(post2.id)), 'each published fixture is in the feed with an id-based <guid> (stable across slug renames)')
    assert(!guids.has(String(draft.id)), 'the draft post is NOT in the feed')

    // 4. CDATA escaping held: the tricky-content item parsed and its body
    //    survived intact (proves the & / < / ]]> handling didn’t break the XML).
    const item1 = feed.items.find((i) => i.guid === String(post1.id))
    assert(Boolean(item1), 'the tricky-content post is present in the parsed feed')
    const content1 = item1?.contentEncoded || item1?.content || ''
    assert(content1.includes(marker1), 'the tricky-content post body survived CDATA escaping (marker present in parsed content)')
    assert(item1?.content === trickyExcerpt, `the excerpt carrying ]]> survives the CDATA split whole (got ${JSON.stringify(item1?.content)})`)
    assert(Boolean(item1?.title?.includes('RSS one')), 'the tricky-content post title parsed correctly')

    // 5. Newest first: post2 (dated after post1) appears BEFORE post1 in the
    //    feed. Relative order, not absolute index — other posts may interleave.
    const idx2 = feed.items.findIndex((i) => i.guid === String(post2.id))
    const idx1 = feed.items.findIndex((i) => i.guid === String(post1.id))
    assert(idx2 !== -1 && idx1 !== -1 && idx2 < idx1, 'feed items are newest-first by publishedDate (post2 before post1)')
  }

  // 6. /blog links the feed via <link rel="alternate" type="application/rss+xml">.
  const blogHtml = await fetch(`${BASE}/blog`).then((r) => r.text())
  assert(
    /<link[^>]+rel="alternate"[^>]+type="application\/rss\+xml"/.test(blogHtml) ||
      /<link[^>]+type="application\/rss\+xml"[^>]+rel="alternate"/.test(blogHtml),
    '/blog <head> links the feed via <link rel="alternate" type="application/rss+xml">',
  )
} finally {
  if (post1?.id) await api('DELETE', `/posts/${post1.id}`, { token: adminToken })
  if (post2?.id) await api('DELETE', `/posts/${post2.id}`, { token: adminToken })
  if (draft?.id) await api('DELETE', `/posts/${draft.id}`, { token: adminToken })
}

if (failures > 0) {
  console.error(`\ngate-blog-rss: ${failures} failure(s)`)
  process.exit(1)
}
console.log('\ngate-blog-rss: all assertions passed')
