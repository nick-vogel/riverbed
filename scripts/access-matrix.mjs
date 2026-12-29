// Phase 1 Step 3 gate: the tenant-isolation matrix, run against a live server
// (dev or prod build). Self-bootstrapping: registers the admin if the database
// is empty and creates its two reader accounts if missing, so it runs the same
// locally and in CI.
//
// Asserts:
//  - owner scoping on subscriptions / saves / capture-templates (read + write)
//  - feeds/items visible only through an active subscription
//  - readers cannot write shared collections (feeds, items)
//  - subscription create cannot be planted on another user
//  - users list/read limited to self for readers
//  - a reader cannot escalate their own role (the load-bearing one)

import { MongoClient } from 'mongodb'

import { onExitCleanupFixtures } from './_fixture-cleanup.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}
const R1 = { email: 'matrix-reader1@riverbed.test', password: 'matrix-reader1-pw' }
const R2 = { email: 'matrix-reader2@riverbed.test', password: 'matrix-reader2-pw' }

let failures = 0
const ok = (m) => console.log(`ok: ${m}`)
const fail = (m) => {
  failures += 1
  console.error(`FAIL: ${m}`)
}
const assert = (cond, m) => (cond ? ok(m) : fail(m))

const api = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `JWT ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json = null
  try {
    json = await res.json()
  } catch {
    /* non-JSON response */
  }
  return { status: res.status, json }
}

const login = async (creds) => {
  const r = await api('POST', '/users/login', { body: creds })
  return r.json?.token ?? null
}

// Minimal lexical body for the posts collection's required richText field.
const richTextBody = (text) => ({
  root: { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', text }] }] },
})

const ensureUser = async (creds, adminToken) => {
  let token = await login(creds)
  if (token) return token
  const created = await api('POST', '/users', { token: adminToken, body: { ...creds, name: creds.email.split('@')[0] } })
  if (created.status >= 400) fail(`could not create ${creds.email}: ${created.status} ${JSON.stringify(created.json)}`)
  token = await login(creds)
  if (!token) fail(`could not log in as ${creds.email}`)
  return token
}

// --- bootstrap -------------------------------------------------------------
//
// ⚠ **CLEAR THE AUTH RATE-LIMIT COUNTERS FIRST, or this script stops being
// re-runnable after five runs in an hour.** `src/lib/auth.ts` caps
// `/sign-in/email-otp` at 5 per 3,600s per IP, database-backed, and the
// passwordless section below spends exactly one of those per run. The sixth run
// within the hour answers 429 and reds three assertions — "OTP sign-in yields a
// session cookie" and the two that read the session it never got — which look
// like an auth regression and are not. Diagnosed 2026-08-03 during the tenancy
// fix's mutation battery, where it wasted a mutant verdict. Same shape as the
// cross-run sweep the taxonomy owns, and scoped to only the two keys this
// script consumes so a genuine limiter test elsewhere is untouched.
//
// ⚠ `rateLimit` IS NOT PART OF THAT SWEEP, which is why this block stays. The
// taxonomy classifies it `self-limiting`, with a citation into Better Auth's own
// rate limiter: the row resets once its window passes, so a narrower query
// exists here and a whole-collection empty would be the lazy version of one.
// `crossRun` is for the four collections where no narrower query exists at all.
{
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre
    .db()
    .collection('rateLimit')
    .deleteMany({ key: { $regex: '(/sign-in/email-otp|/email-otp/send-verification-otp)$' } })
  await pre.close()
}

let adminToken = await login(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  if (first.status >= 400) {
    console.error(`Cannot bootstrap: admin login failed and first-register returned ${first.status}. On a used database, set ADMIN_EMAIL/ADMIN_PASSWORD.`)
    process.exit(1)
  }
  adminToken = first.json?.token ?? (await login(ADMIN))
}
const me = await api('GET', '/users/me', { token: adminToken })
if (me.json?.user?.role !== 'admin') {
  console.error('Bootstrap account is not an admin; aborting.')
  process.exit(1)
}
const r1Token = await ensureUser(R1, adminToken)
const r2Token = await ensureUser(R2, adminToken)
const idOf = async (token) => (await api('GET', '/users/me', { token })).json?.user?.id
const adminId = await idOf(adminToken)
const r1Id = await idOf(r1Token)
const r2Id = await idOf(r2Token)

const stamp = Date.now()
// Registered HERE, not at the end: a gate that throws must still clean up,
// and that is the run you repeat while debugging.
const cleanupRun = onExitCleanupFixtures({
  feeds: new RegExp(`matrix\\.invalid/f[0-9]+-${stamp}`),
  users: new RegExp(`^matrix-(pwless|signup-[a-z]+)-${stamp}@`),
})

const mkFeed = async (n) =>
  (
    await api('POST', '/feeds', {
      token: adminToken,
      body: { canonicalUrl: `https://matrix.invalid/f${n}-${stamp}`, url: `https://matrix.invalid/f${n}-${stamp}`, title: `Matrix feed ${n}` },
    })
  ).json?.doc
const feed1 = await mkFeed(1)
const feed2 = await mkFeed(2)
const mkItem = async (feed, n) =>
  (
    await api('POST', '/items', {
      token: adminToken,
      body: { feed: feed.id, guidHash: `matrix-${n}-${stamp}`, title: `Matrix item ${n}`, url: `https://matrix.invalid/i${n}` },
    })
  ).json?.doc
const item1 = await mkItem(feed1, 1)
const item2 = await mkItem(feed2, 2)
if (!feed1 || !feed2 || !item1 || !item2) {
  console.error('Bootstrap fixture creation failed; aborting.')
  process.exit(1)
}

// r1 subscribes to feed1; r2 subscribes to feed2 while CLAIMING to be r1.
const sub1 = (await api('POST', '/subscriptions', { token: r1Token, body: { feed: feed1.id, mode: 'river' } })).json?.doc
const sub2 = (await api('POST', '/subscriptions', { token: r2Token, body: { user: r1Id, feed: feed2.id, mode: 'triage' } })).json?.doc

// --- assertions ------------------------------------------------------------
assert(sub1 && String(sub1.user?.id ?? sub1.user) === String(r1Id), 'r1 subscription created for r1')
assert(sub2 && String(sub2.user?.id ?? sub2.user) === String(r2Id), 'planted user id on create is overridden to the requester (r2)')

const r1Subs = (await api('GET', '/subscriptions?limit=100', { token: r1Token })).json
assert(r1Subs?.docs?.every((d) => String(d.user?.id ?? d.user) === String(r1Id)), 'r1 sees only own subscriptions')

const r1Feeds = (await api('GET', '/feeds?limit=100', { token: r1Token })).json
const r1FeedIds = (r1Feeds?.docs ?? []).map((d) => String(d.id))
assert(r1FeedIds.includes(String(feed1.id)), 'r1 sees subscribed feed1')
assert(!r1FeedIds.includes(String(feed2.id)), 'r1 does NOT see unsubscribed feed2')

const r1Items = (await api('GET', '/items?limit=100', { token: r1Token })).json
const r1ItemIds = (r1Items?.docs ?? []).map((d) => String(d.id))
assert(r1ItemIds.includes(String(item1.id)), 'r1 sees item of subscribed feed')
assert(!r1ItemIds.includes(String(item2.id)), 'r1 sees 0 items from unsubscribed feed')

const crossPatch = await api('PATCH', `/subscriptions/${sub2.id}`, { token: r1Token, body: { folder: 'stolen' } })
assert([403, 404].includes(crossPatch.status), `cross-tenant subscription PATCH denied (${crossPatch.status})`)
const crossDelete = await api('DELETE', `/subscriptions/${sub2.id}`, { token: r1Token })
assert([403, 404].includes(crossDelete.status), `cross-tenant subscription DELETE denied (${crossDelete.status})`)

const save1 = (await api('POST', '/saves', { token: r1Token, body: { item: item1.id, why: 'matrix test why-line' } })).json?.doc
assert(Boolean(save1), 'r1 creates a save with a why-line')
const r2Saves = (await api('GET', '/saves?limit=100', { token: r2Token })).json
assert((r2Saves?.docs ?? []).length === 0, 'r2 sees zero of r1 saves')
const saveCrossPatch = await api('PATCH', `/saves/${save1.id}`, { token: r2Token, body: { why: 'hijacked' } })
assert([403, 404].includes(saveCrossPatch.status), `cross-tenant save PATCH denied (${saveCrossPatch.status})`)

// --- Phase 5: outbox API tokens (AC 26 token-scoped half) ------------------
// Tokens reach no ENDPOINT outside the outbox — presented to any Payload
// collection route they return 401/403, asserted below. Note this is narrower
// than "a token never touches capture-templates", which was true when this
// comment was written and is no longer: GET /app-outbox renders each entry's
// body at read time, which reads the caller's own items, feeds and capture
// template server-side on their behalf. What a token cannot do is QUERY any of
// those collections. See docs/outbox-api.md's Scope section.
// This case covers the outbox list/ack endpoints only, not a re-test of the
// session-scoped tenancy already asserted above.
const outboxApi = async (method, path, { rawToken, jwtToken, body } = {}) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(rawToken ? { Authorization: `Token ${rawToken}` } : {}),
      ...(jwtToken ? { Authorization: `JWT ${jwtToken}` } : {}),
    },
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

const r1TokenCreate = await outboxApi('POST', '/app-tokens', { jwtToken: r1Token, body: { label: 'matrix r1' } })
const r1RawToken = r1TokenCreate.json?.token
assert(Boolean(r1RawToken), 'r1 creates an outbox API token, raw token returned once')

const r2TokenCreate = await outboxApi('POST', '/app-tokens', { jwtToken: r2Token, body: { label: 'matrix r2' } })
const r2RawToken = r2TokenCreate.json?.token
assert(Boolean(r2RawToken), 'r2 creates an outbox API token')

const r1Outbox = await outboxApi('GET', '/app-outbox', { rawToken: r1RawToken })
assert(
  r1Outbox.status === 200 && (r1Outbox.json?.items ?? []).some((i) => i.id === save1.id),
  "r1's token lists r1's pending save",
)

const r2Outbox = await outboxApi('GET', '/app-outbox', { rawToken: r2RawToken })
assert(
  r2Outbox.status === 200 && !(r2Outbox.json?.items ?? []).some((i) => i.id === save1.id),
  "r2's token never sees r1's save (AC 26 token scope)",
)

// Phase 2 (capture format): the outbox now renders the ITEM'S FULL ARTICLE
// BODY at read time, through an access exception that reads items and feeds
// with overrideAccess. Asserting only that r2 cannot see r1's entry ID is no
// longer sufficient — what must not leak is the CONTENT, so this asserts on
// the rendered body itself.
//
// r1's template is PINNED to one naming {{content}} first. `user` is unique on
// capture-templates and this script is re-runnable, so on any run after the
// first r1 already owns the `custom {{title}}` row created further down — a
// template with no {{content}} token at all. Without pinning, r1's body would
// carry no article content, the positive assertion below would fail, and the
// negative one would pass for the wrong reason on every subsequent run.
const SECRET = `matrix-secret-article-body-${Date.now()}`
const existingTpl = (await api('GET', '/capture-templates?limit=1', { token: r1Token })).json?.docs?.[0]
const contentTpl = { body: 'title: {{title}}\nwhy: {{why}}\n\n{{content}}\n', filenamePattern: 'YYYY-MM-DD-capture.md' }
if (existingTpl?.id) await api('PATCH', `/capture-templates/${existingTpl.id}`, { token: r1Token, body: contentTpl })
else await api('POST', '/capture-templates', { token: r1Token, body: contentTpl })

await api('PATCH', `/items/${item1.id}`, {
  token: adminToken,
  body: {
    extractionStatus: 'ok',
    extractedHtml: `<p>${SECRET} is the extracted article body of an item only r1 may read.</p>`,
    extractedAt: new Date().toISOString(),
  },
})

const r1Rendered = await outboxApi('GET', '/app-outbox', { rawToken: r1RawToken })
const r1Bodies = (r1Rendered.json?.items ?? []).map((i) => i.renderedMarkdown ?? '').join('\n')
assert(r1Bodies.includes(SECRET), "r1's own outbox renders the article body of r1's item (the access exception works)")

const r2Rendered = await outboxApi('GET', '/app-outbox', { rawToken: r2RawToken })
const r2Bodies = (r2Rendered.json?.items ?? []).map((i) => i.renderedMarkdown ?? '').join('\n')
assert(
  !r2Bodies.includes(SECRET),
  "r2's token never renders r1's item CONTENT (asserted on the rendered body, not just the entry id)",
)

const crossAck = await outboxApi('POST', `/app-outbox/${save1.id}/ack`, { rawToken: r2RawToken })
assert([401, 403, 404].includes(crossAck.status), `r2's token cannot ack r1's save (${crossAck.status})`)

// Scheme mismatch: an outbox token against a Payload collection REST
// endpoint is structurally unauthenticated — Token is outside jwtOrder.
const tokenOnSubs = await outboxApi('GET', '/api/subscriptions', { rawToken: r1RawToken })
assert([401, 403].includes(tokenOnSubs.status), `outbox token against a non-outbox endpoint returns 401/403 (${tokenOnSubs.status})`)

// user is unique on capture-templates, so re-runs reuse the existing doc.
let tpl1 = (await api('POST', '/capture-templates', { token: r1Token, body: { body: 'custom {{title}}', filenamePattern: 'x-{{savedAt}}.md' } })).json?.doc
if (!tpl1) {
  tpl1 = (await api('GET', '/capture-templates?limit=1', { token: r1Token })).json?.docs?.[0]
}
assert(Boolean(tpl1), 'r1 creates (or already owns) own capture template')
const r2Tpls = (await api('GET', '/capture-templates?limit=100', { token: r2Token })).json
assert((r2Tpls?.docs ?? []).length === 0, 'r2 sees zero of r1 templates')
const tplCrossPatch = await api('PATCH', `/capture-templates/${tpl1.id}`, { token: r2Token, body: { body: 'hijack' } })
assert([403, 404].includes(tplCrossPatch.status), `cross-tenant template PATCH denied (${tplCrossPatch.status})`)

const readerFeedCreate = await api('POST', '/feeds', { token: r1Token, body: { canonicalUrl: `https://matrix.invalid/evil-${stamp}`, url: 'https://matrix.invalid/evil' } })
assert(readerFeedCreate.status === 403, `reader cannot create feeds (${readerFeedCreate.status})`)
const readerItemCreate = await api('POST', '/items', { token: r1Token, body: { feed: feed1.id, guidHash: `evil-${stamp}` } })
assert(readerItemCreate.status === 403, `reader cannot create items (${readerItemCreate.status})`)

// --- v1.5 Phase 1: marketing-pages access (AC 2) ----------------------------
const publishedPage = (
  await api('POST', '/marketing-pages', {
    token: adminToken,
    body: { title: 'Matrix published', slug: `matrix-published-${stamp}`, layout: [], _status: 'published' },
  })
).json?.doc
const draftPage = (
  await api('POST', '/marketing-pages', {
    token: adminToken,
    body: { title: 'Matrix draft', slug: `matrix-draft-${stamp}`, layout: [], _status: 'draft' },
  })
).json?.doc
assert(Boolean(publishedPage) && Boolean(draftPage), 'admin creates one published and one draft marketing page')

const anonPages = await api('GET', `/marketing-pages?limit=200`, {})
const anonPageIds = (anonPages.json?.docs ?? []).map((d) => String(d.id))
assert(anonPageIds.includes(String(publishedPage.id)), 'anonymous sees the published page')
assert(!anonPageIds.includes(String(draftPage.id)), 'anonymous does NOT see the draft page')

const anonDraftRead = await api('GET', `/marketing-pages/${draftPage.id}`, {})
assert(anonDraftRead.status === 404, `anonymous direct-read of a draft page is not-found, per AC 2's exact 404 (${anonDraftRead.status})`)

const readerPageCreate = await api('POST', '/marketing-pages', { token: r1Token, body: { title: 'evil', slug: `evil-page-${stamp}`, layout: [] } })
assert(readerPageCreate.status === 403, `reader cannot create marketing pages (${readerPageCreate.status})`)
const readerPageUpdate = await api('PATCH', `/marketing-pages/${publishedPage.id}`, { token: r1Token, body: { title: 'hijacked' } })
assert(readerPageUpdate.status === 403, `reader cannot update marketing pages (${readerPageUpdate.status})`)
const readerPageDelete = await api('DELETE', `/marketing-pages/${publishedPage.id}`, { token: r1Token })
assert(readerPageDelete.status === 403, `reader cannot delete marketing pages (${readerPageDelete.status})`)

// --- UI-overhaul Phase 4: posts (blog) access (AC 16) ------------------------
// Same contract as marketing-pages: admin-only writes, public reads see only
// published, an anonymous direct-read of a draft is a 404 (drafts never leak).
const publishedPost = (
  await api('POST', '/posts', {
    token: adminToken,
    body: { title: 'Matrix post published', slug: `matrix-post-published-${stamp}`, body: richTextBody('published body'), _status: 'published' },
  })
).json?.doc
const draftPost = (
  await api('POST', '/posts', {
    token: adminToken,
    body: { title: 'Matrix post draft', slug: `matrix-post-draft-${stamp}`, body: richTextBody('draft body'), _status: 'draft' },
  })
).json?.doc
assert(Boolean(publishedPost) && Boolean(draftPost), 'admin creates one published and one draft post')

const anonPosts = await api('GET', `/posts?limit=200`, {})
const anonPostIds = (anonPosts.json?.docs ?? []).map((d) => String(d.id))
assert(anonPostIds.includes(String(publishedPost.id)), 'anonymous sees the published post')
assert(!anonPostIds.includes(String(draftPost.id)), 'anonymous does NOT see the draft post')

const anonDraftPostRead = await api('GET', `/posts/${draftPost.id}`, {})
assert(anonDraftPostRead.status === 404, `anonymous direct-read of a draft post is not-found (${anonDraftPostRead.status})`)

// AN AUTHENTICATED NON-ADMIN, asserted separately from anonymous even though
// `canReadPost` hands them the identical `_status: published` constraint today.
// That sameness is exactly why the gap was worth closing: a future carve-out
// giving readers something anonymous does not get — an author preview, a
// members-only draft — would be written in `canReadPost`, and every assertion
// above is about ANONYMOUS, so the carve-out would ship untested. Cheap now, and
// nobody thinks to add it later, because by then the carve-out is the reason
// they are reading this file.
const readerPosts = await api('GET', `/posts?limit=200`, { token: r1Token })
const readerPostIds = (readerPosts.json?.docs ?? []).map((d) => String(d.id))
assert(readerPostIds.includes(String(publishedPost.id)), 'reader sees the published post')
assert(!readerPostIds.includes(String(draftPost.id)), 'reader does NOT see the draft post')
const readerDraftPostRead = await api('GET', `/posts/${draftPost.id}`, { token: r1Token })
assert(readerDraftPostRead.status === 404, `reader direct-read of a draft post is not-found (${readerDraftPostRead.status})`)

const readerPostCreate = await api('POST', '/posts', { token: r1Token, body: { title: 'evil', slug: `evil-post-${stamp}`, body: richTextBody('x') } })
assert(readerPostCreate.status === 403, `reader cannot create posts (${readerPostCreate.status})`)
const readerPostUpdate = await api('PATCH', `/posts/${publishedPost.id}`, { token: r1Token, body: { title: 'hijacked' } })
assert(readerPostUpdate.status === 403, `reader cannot update posts (${readerPostUpdate.status})`)
const readerPostDelete = await api('DELETE', `/posts/${publishedPost.id}`, { token: r1Token })
assert(readerPostDelete.status === 403, `reader cannot delete posts (${readerPostDelete.status})`)
// Clean up the post fixtures so they do not pile onto the public /blog index
// (posts render on a public listing; the marketing-page fixtures above do not).
await api('DELETE', `/posts/${publishedPost.id}`, { token: adminToken })
await api('DELETE', `/posts/${draftPost.id}`, { token: adminToken })
// The two marketing pages were NOT cleaned up until 2026-08-03, on the reasoning
// that they never render on a public listing the way posts do. They accumulated
// anyway: eight had piled up from four runs. `cleanupFixtures` cannot reach them
// because it keys everything on fixture users and feeds and these belong to the
// admin, so they are deleted here beside the posts.
await api('DELETE', `/marketing-pages/${publishedPage.id}`, { token: adminToken })
await api('DELETE', `/marketing-pages/${draftPage.id}`, { token: adminToken })

// --- media: anyone reads, only an admin writes ------------------------------
// A real 1x1 PNG, because the upload path runs the image through sharp.
const uploadMedia = async (token, alt) => {
  const form = new FormData()
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  form.append('file', new Blob([png], { type: 'image/png' }), `matrix-${stamp}.png`)
  form.append('_payload', JSON.stringify({ alt }))
  const res = await fetch(`${BASE}/api/media`, {
    method: 'POST',
    headers: token ? { Authorization: `JWT ${token}` } : {},
    body: form,
  })
  return { status: res.status, doc: (await res.json().catch(() => null))?.doc }
}
const adminMedia = await uploadMedia(adminToken, 'matrix admin upload')
assert(adminMedia.status === 201 && Boolean(adminMedia.doc?.id), `admin uploads media (${adminMedia.status})`)
const readerMediaCreate = await uploadMedia(r1Token, 'matrix reader upload')
assert(readerMediaCreate.status === 403, `reader cannot upload media (${readerMediaCreate.status})`)
const anonMediaCreate = await uploadMedia(null, 'matrix anonymous upload')
assert(anonMediaCreate.status === 403, `anonymous cannot upload media (${anonMediaCreate.status})`)
const readerMediaUpdate = await api('PATCH', `/media/${adminMedia.doc?.id}`, { token: r1Token, body: { alt: 'hijacked' } })
assert(readerMediaUpdate.status === 403, `reader cannot update media (${readerMediaUpdate.status})`)
const readerMediaDelete = await api('DELETE', `/media/${adminMedia.doc?.id}`, { token: r1Token })
assert(readerMediaDelete.status === 403, `reader cannot delete media (${readerMediaDelete.status})`)
const anonMediaRead = await api('GET', `/media/${adminMedia.doc?.id}`)
assert(anonMediaRead.json?.alt === 'matrix admin upload', `anonymous still reads the unchanged media (${anonMediaRead.status})`)
for (const doc of [adminMedia.doc, readerMediaCreate.doc, anonMediaCreate.doc]) {
  if (doc?.id) await api('DELETE', `/media/${doc.id}`, { token: adminToken })
}

const r1Users = (await api('GET', '/users?limit=100', { token: r1Token })).json
assert((r1Users?.docs ?? []).every((d) => String(d.id) === String(r1Id)), 'reader user list is limited to self')
const readAdminDoc = await api('GET', `/users/${adminId}`, { token: r1Token })
assert([403, 404].includes(readAdminDoc.status) || readAdminDoc.json?.id === undefined, `reader cannot read the admin user doc (${readAdminDoc.status})`)

// Only an admin creates a user through Payload's own API. `REGISTRATION_OPEN` reaches
// Better Auth and not this route, so open access here is a password sign-up that
// ignores a closed registration. The login is checked too: a refusal that still wrote
// the row would leave a working account.
for (const [label, token, allowed] of [
  ['anonymous', undefined, false],
  ['reader', r1Token, false],
  ['admin', adminToken, true],
]) {
  const creds = { email: `matrix-signup-${label}-${stamp}@riverbed.test`, password: 'matrix-signup-pw-1' }
  const created = await api('POST', '/users', { token, body: { ...creds, name: 'Matrix signup' } })
  assert(created.status === (allowed ? 201 : 403), `${label} POST /api/users is ${allowed ? 'accepted' : 'refused'} (${created.status})`)
  const canLogIn = Boolean(await login(creds))
  assert(canLogIn === allowed, `the account from the ${label} POST ${allowed ? 'can' : 'cannot'} log in`)
}

// Only an admin clears a failed-login lock. Anyone else who can clear one can guess a
// password forever, and an answer that differs by address says which emails have an
// account. The account is the one the admin made above, locked here by wrong passwords.
{
  const locked = { email: `matrix-signup-admin-${stamp}@riverbed.test`, password: 'matrix-signup-pw-1' }
  const missing = `matrix-signup-missing-${stamp}@riverbed.test`
  for (let i = 0; i < 6; i += 1) await login({ ...locked, password: 'wrong-password' })
  assert(!(await login(locked)), 'fixture: six wrong passwords lock the account')

  for (const [label, token] of [
    ['anonymous', undefined],
    ['reader', r1Token],
  ]) {
    const known = await api('POST', '/users/unlock', { token, body: { email: locked.email } })
    const unknown = await api('POST', '/users/unlock', { token, body: { email: missing } })
    assert(known.status === 403, `${label} unlock of a locked account is refused (${known.status})`)
    assert(
      unknown.status === known.status && JSON.stringify(unknown.json) === JSON.stringify(known.json),
      `${label} unlock answers the same for an email with no account (${unknown.status})`,
    )
    const graphql = await api('POST', '/graphql', {
      token,
      body: { query: 'mutation ($email: String!) { unlockUser(email: $email) }', variables: { email: locked.email } },
    })
    assert(
      graphql.json?.errors?.length > 0 && !graphql.json?.data?.unlockUser,
      `${label} unlock through GraphQL is refused (${graphql.json?.errors?.[0]?.message ?? JSON.stringify(graphql.json)})`,
    )
    assert(!(await login(locked)), `the account stays locked after the ${label} unlocks`)
  }

  const byAdmin = await api('POST', '/users/unlock', { token: adminToken, body: { email: locked.email } })
  assert(byAdmin.status === 200, `admin unlock is accepted (${byAdmin.status})`)
  assert(Boolean(await login(locked)), 'the account can log in after the admin unlock')
}

// Ownership re-homing: an owner PATCHing their OWN doc may never move it to
// another tenant (field access + forceOwnUser both guard this).
const rehome = async (path, id, label) => {
  await api('PATCH', `/${path}/${id}`, { token: r1Token, body: { user: r2Id } })
  const after = await api('GET', `/${path}/${id}`, { token: r1Token })
  const owner = String(after.json?.user?.id ?? after.json?.user)
  assert(after.status === 200 && owner === String(r1Id), `${label}: owner unchanged after self-PATCH with user=r2 (${owner === String(r1Id) ? 'still r1' : 'MOVED'})`)
}
await rehome('subscriptions', sub1.id, 'subscription re-home blocked')
await rehome('saves', save1.id, 'save re-home blocked')
await rehome('capture-templates', tpl1.id, 'template re-home blocked')

// --- feed-add & crawl-signal Phase 2: the poll-outcomes singleton (FR-S2) ----
//
// `poll-outcomes` is the most closed collection in this matrix: all FOUR rules
// are `() => false`, `read` included, because nothing in the app reads this row
// over REST. It is written only by the poll job handlers, through the Local API
// with `overrideAccess: true`.
//
// What a hole here costs is stated on the collection itself: the row is a
// SINGLETON for the whole installation, so a client that could create or update
// it could hold it `pending` forever and silence EVERYONE's new-items dot, or
// flip it to a terminal state mid-cycle and force everyone's dot up for no
// reason. There is no tenancy dimension that would catch that — one row, every
// user — so this two-actor matrix is the only automated instrument the
// collection has.
//
// The block runs an absent-id tier and then a real-row tier. Two things about
// it are forced by `read` being closed as well:
//
//   * There is no legitimate REST or app-route write path to make a real row
//     with, so the real row is SEEDED THROUGH RAW MONGO, and removed again below
//     if this run is the one that made it.
//   * The survival check reads the row back through Mongo rather than the API,
//     because the API cannot read it either.
//
// ⚠ **The absent-id assertions are cheap deny-path coverage and nothing more**:
// against an id that is not there, "the rule said no" and "there is no such row"
// are both denials, so relaxing a rule only moves them to 404 and they fail for
// the wrong reason.
// **The REAL-ROW assertions are the ones with teeth** — relax `read` and the
// by-id GET answers 200 carrying the row, relax `update` and the PATCH answers
// 200 and the stored value moves.
const ADMIN_UNMASKED = 'the write rules are closed to the admin too'
// A well-formed but absent ObjectId: the point is to reach the access rule, not
// the row, so a syntactically invalid id (which errors earlier) would prove
// nothing.
const ABSENT_ID = '000000000000000000000000'
const pollAdminCreate = await api('POST', '/poll-outcomes', { token: adminToken, body: { status: 'ok', startedAt: new Date().toISOString() } })
assert(pollAdminCreate.status === 403, `poll-outcomes: admin cannot create over REST — ${ADMIN_UNMASKED} (${pollAdminCreate.status})`)
const pollCreate = await api('POST', '/poll-outcomes', { token: r1Token, body: { status: 'ok', startedAt: new Date().toISOString() } })
assert(pollCreate.status === 403, `poll-outcomes: reader cannot create the singleton (${pollCreate.status})`)
const pollAdminPatchAbsent = await api('PATCH', `/poll-outcomes/${ABSENT_ID}`, { token: adminToken, body: { status: 'failed' } })
assert(pollAdminPatchAbsent.status === 403, `poll-outcomes: PATCH is closed to the admin as well (${pollAdminPatchAbsent.status})`)
const pollPatchAbsent = await api('PATCH', `/poll-outcomes/${ABSENT_ID}`, { token: r1Token, body: { status: 'failed' } })
assert(pollPatchAbsent.status === 403, `poll-outcomes: reader cannot PATCH the singleton (${pollPatchAbsent.status})`)
const pollAdminDeleteAbsent = await api('DELETE', `/poll-outcomes/${ABSENT_ID}`, { token: adminToken })
assert(pollAdminDeleteAbsent.status === 403, `poll-outcomes: DELETE is closed to everyone — ${ADMIN_UNMASKED} (${pollAdminDeleteAbsent.status})`)
const pollDeleteAbsent = await api('DELETE', `/poll-outcomes/${ABSENT_ID}`, { token: r1Token })
assert(pollDeleteAbsent.status === 403, `poll-outcomes: reader cannot delete the singleton (${pollDeleteAbsent.status})`)

// ⚠ **THE MONGO COLLECTION NAME IS NOT ALWAYS THE PAYLOAD SLUG.** The mongoose
// adapter pluralizes it, which is how `dots-seen` became `dots-seens` and turned
// two cleanup helpers into silent no-ops for weeks. `poll-outcomes` already ends
// in `s` and comes through UNCHANGED — checked against the live database below
// rather than assumed, and a missing collection is reported as a FAIL, never
// skipped past.
const POLL_OUTCOMES_COLLECTION = 'poll-outcomes'
const pollClient = new MongoClient(MONGO)
await pollClient.connect()
let pollSeededId = null
try {
  const pollDb = pollClient.db()
  const pollNames = (await pollDb.listCollections().toArray()).map((c) => c.name)
  if (!pollNames.includes(POLL_OUTCOMES_COLLECTION)) {
    fail(`poll-outcomes: no Mongo collection named ${POLL_OUTCOMES_COLLECTION}, so the real-row assertions never ran (mongoose pluralizes slugs; check the real name)`)
  } else {
    const pollColl = pollDb.collection(POLL_OUTCOMES_COLLECTION)
    // Reuse the installation's own singleton when a cycle has already written
    // one. This collection holds exactly one row BY CONSTRUCTION and every
    // reader of it takes `limit: 1`, so inserting a second would hand whichever
    // gate or page ran alongside this one an arbitrary answer.
    let pollRow = await pollColl.findOne({})
    if (!pollRow) {
      const seededAt = new Date()
      // Seeded `ok`, never `pending`: a `pending` row whose job looks live
      // suppresses the new-items dot for every user, so a seed stranded by a
      // crash between here and the cleanup below would be a real defect rather
      // than litter. `ok` is inert to `liveCycleJobId`.
      const seeded = await pollColl.insertOne({
        status: 'ok',
        jobId: `matrix-seed-${stamp}`,
        startedAt: seededAt,
        createdAt: seededAt,
        updatedAt: seededAt,
      })
      pollSeededId = seeded.insertedId
      pollRow = await pollColl.findOne({ _id: seeded.insertedId })
    }
    assert(Boolean(pollRow?._id), `poll-outcomes: a real singleton row is available to attack (${pollRow?._id})`)

    if (pollRow?._id) {
      const pollId = String(pollRow._id)
      const beforeStatus = pollRow.status
      const beforeJobId = pollRow.jobId ?? null

      // READ, both actors and both shapes. The LIST is what a relaxed
      // `read: () => true` turns into a 200 whether or not a row exists; the
      // BY-ID needs the real row, because against an absent id a relaxed rule
      // answers 404 and the assertion would pass for the wrong reason.
      // Not `ADMIN_UNMASKED`: that constant says "the WRITE rules are closed to
      // the admin too", and this collection's `read` is closed to the admin as
      // well, which is a claim no other collection here can make and is worth
      // naming.
      const READ_CLOSED = 'read is closed to the admin too, unlike every other collection here'
      const pollAdminList = await api('GET', '/poll-outcomes?limit=100', { token: adminToken })
      assert(pollAdminList.status === 403, `poll-outcomes: admin cannot list the collection — ${READ_CLOSED} (${pollAdminList.status})`)
      const pollReaderList = await api('GET', '/poll-outcomes?limit=100', { token: r1Token })
      assert(pollReaderList.status === 403, `poll-outcomes: reader cannot list the collection (${pollReaderList.status})`)
      const pollAdminRead = await api('GET', `/poll-outcomes/${pollId}`, { token: adminToken })
      assert(pollAdminRead.status === 403, `poll-outcomes: admin cannot read the REAL singleton by id (${pollAdminRead.status})`)
      const pollReaderRead = await api('GET', `/poll-outcomes/${pollId}`, { token: r1Token })
      assert(pollReaderRead.status === 403, `poll-outcomes: reader cannot read the REAL singleton by id (${pollReaderRead.status})`)

      // UPDATE and DELETE against the REAL row. These are the two that carry the
      // stake in the collection's own comment: hold it `pending` forever, or
      // flip it to a terminal state mid-cycle.
      const pollAdminPatch = await api('PATCH', `/poll-outcomes/${pollId}`, { token: adminToken, body: { status: 'pending', jobId: `hijack-${stamp}` } })
      assert(pollAdminPatch.status === 403, `poll-outcomes: admin cannot PATCH the REAL singleton (${pollAdminPatch.status})`)
      const pollReaderPatch = await api('PATCH', `/poll-outcomes/${pollId}`, { token: r1Token, body: { status: 'pending', jobId: `hijack-${stamp}` } })
      assert(pollReaderPatch.status === 403, `poll-outcomes: reader cannot PATCH the REAL singleton (${pollReaderPatch.status})`)
      const pollAdminDelete = await api('DELETE', `/poll-outcomes/${pollId}`, { token: adminToken })
      assert(pollAdminDelete.status === 403, `poll-outcomes: admin cannot DELETE the REAL singleton (${pollAdminDelete.status})`)
      const pollReaderDelete = await api('DELETE', `/poll-outcomes/${pollId}`, { token: r1Token })
      assert(pollReaderDelete.status === 403, `poll-outcomes: reader cannot DELETE the REAL singleton (${pollReaderDelete.status})`)

      // The one that would actually hurt, asserted on the STORED VALUE rather
      // than on the status codes — and read through Mongo, because `read` is
      // closed to the API too. A `status` that moved to `pending` under a
      // foreign `jobId` is the dot-silencing attack, and a row that vanished is
      // the delete hole.
      const pollAfter = await pollColl.findOne({ _id: pollRow._id })
      assert(
        Boolean(pollAfter) && pollAfter.status === beforeStatus && (pollAfter.jobId ?? null) === beforeJobId,
        `poll-outcomes: the singleton still exists and its status/jobId are unchanged after all four write attempts (${pollAfter ? `${pollAfter.status}/${pollAfter.jobId ?? 'null'}` : 'ROW DELETED'})`,
      )
    }
  }
} finally {
  // Only ever the row THIS run inserted, and run-scoped on purpose even though
  // `poll-outcomes` is also emptied wholesale by the cross-run sweep, which every
  // gate runs at its own exit and therefore mid-suite. Whatever empties the
  // collection at a gate boundary, deleting a singleton written by a real cycle
  // from here is damage: it is live state another gate may be reading right now,
  // the same class the assertions above exist to prevent.
  if (pollSeededId) await pollClient.db().collection(POLL_OUTCOMES_COLLECTION).deleteOne({ _id: pollSeededId })
  await pollClient.close()
}

// --- passwordless section (Phase 2): a user registered through Better Auth
// gets role reader and obeys the same tenancy rules under its session cookie.
const otpFromMail = async (email) => {
  for (let i = 0; i < 10; i++) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`)
    const json = await res.json()
    const m = (json?.messages ?? []).find((x) => /sign-in code/i.test(x.Subject))
    if (m) return m.Subject.match(/code: (\d+)/)?.[1]
    await new Promise((r) => setTimeout(r, 400))
  }
  return null
}
const pwlessEmail = `matrix-pwless-${stamp}@riverbed.test`
await fetch(`${BASE}/auth/email-otp/send-verification-otp`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: pwlessEmail, type: 'sign-in' }),
})
const pwlessOtp = await otpFromMail(pwlessEmail)
assert(Boolean(pwlessOtp), 'passwordless: OTP delivered via Mailpit')
const pwlessSignIn = await fetch(`${BASE}/auth/sign-in/email-otp`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: pwlessEmail, otp: pwlessOtp }),
})
const pwlessCookie = pwlessSignIn.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
assert(pwlessSignIn.ok && pwlessCookie, 'passwordless: OTP sign-in yields a session cookie')
const cookieApi = async (method, path, body) => {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: pwlessCookie },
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
const pwlessMe = await cookieApi('GET', '/users/me')
assert(pwlessMe.json?.user?.role === 'reader', 'passwordless: registered user resolves role=reader through Payload')
const pwlessSubs = await cookieApi('GET', '/subscriptions?limit=100')
assert((pwlessSubs.json?.docs ?? []).length === 0, 'passwordless: sees zero of other tenants subscriptions')
const pwlessCrossPatch = await cookieApi('PATCH', `/subscriptions/${sub1.id}`, { folder: 'stolen-via-cookie' })
assert([403, 404].includes(pwlessCrossPatch.status), `passwordless: cross-tenant PATCH denied under session cookie (${pwlessCrossPatch.status})`)
const pwlessFeedCreate = await cookieApi('POST', '/feeds', { canonicalUrl: `https://matrix.invalid/pwless-${stamp}`, url: 'x' })
assert(pwlessFeedCreate.status === 403, `passwordless: reader cannot create feeds (${pwlessFeedCreate.status})`)
await cookieApi('PATCH', `/users/${pwlessMe.json?.user?.id}`, { role: 'admin' })
const pwlessAfter = await cookieApi('GET', '/users/me')
assert(pwlessAfter.json?.user?.role === 'reader', 'passwordless: self role escalation ignored under session cookie')

// Identity join key: a user must not be able to change their own email.
const r1EmailBefore = (await api('GET', '/users/me', { token: r1Token })).json?.user?.email
await api('PATCH', `/users/${r1Id}`, { token: r1Token, body: { email: `squat-${stamp}@riverbed.test` } })
const r1EmailAfter = (await api('GET', '/users/me', { token: r1Token })).json?.user?.email
assert(r1EmailAfter === r1EmailBefore, 'reader self-PATCH of email is ignored (join key immutable)')

// The load-bearing one: self-privilege escalation.
await api('PATCH', `/users/${r1Id}`, { token: r1Token, body: { role: 'admin' } })
const r1After = await api('GET', '/users/me', { token: r1Token })
assert(r1After.json?.user?.role === 'reader', 'reader self-PATCH of role to admin is ignored (role unchanged)')

// --- THE THIRD ACCOUNT: an admin who OWNS rows ------------------------------
//
// Everything above this line exercises two READER accounts, and that is
// structurally incapable of catching either half of the tenancy hole fixed on
// 2026-08-03 (Asana 1217000511705239). `assignRoleOnCreate` makes the first
// registered user an admin, so in this app the owner IS the admin, and the two
// rules that special-cased `role: 'admin'` were both wrong for that shape:
//
//   * `adminOrOwner` (now `ownerOnly`) returned a bare `true` for an admin, with
//     no row constraint, so every user-scoped query run as the owner returned
//     every tenant's rows. Reproduced before the fix: `GET /api/subscriptions`
//     as the admin answered 1,014 rows across 139 owners.
//   * `forceOwnUser` short-circuited on `isAdminUser`, so `user` was never
//     defaulted on create for an admin. `POST /api/folders { name }` — exactly
//     what `findOrCreateFolder` sends — answered 400 "User: This field is
//     required." as the admin and 201 as a reader.
//
// The block below is the third account those two need: the admin, holding rows
// of its own so the scoping assertions cannot pass vacuously. The negatives are
// written as TARGETED `where[id][equals]` queries rather than scans of a page of
// results, because before the fix the admin's subscription list ran past 1,000
// rows and a foreign row could sit outside any page limit — which would let the
// mutant pass for the wrong reason.
//
// ⚠ Every assertion below that depends on a fixture is guarded, and a missing
// fixture is reported as a FAIL rather than skipped. The first version of this
// block dereferenced `adminFolder.id` unguarded, and under the mutant that
// reverts `forceOwnUser` the create returned no doc, so the script THREW at the
// first dependent line: 71 assertions reported where 91 exist, exit 1, and no
// FAIL line for the twenty that never ran. That is this repo's lesson 8 turned
// on its own gate — a crash reads like a smaller failure than it is.
const adminCleanup = []
const needed = (value, label) => {
  if (value) return true
  fail(`${label}: SKIPPED, its fixture was never created (see the failure above)`)
  return false
}

// 1 — create defaulting. The half that broke folder creation for the owner.
const adminFolder = (await api('POST', '/folders', { token: adminToken, body: { name: `Matrix admin folder ${stamp}` } })).json?.doc
assert(
  Boolean(adminFolder?.id) && String(adminFolder.user?.id ?? adminFolder.user) === String(adminId),
  `admin POST /folders { name } succeeds and is owned by the admin (${adminFolder?.id ? String(adminFolder.user?.id ?? adminFolder.user) : 'NOT CREATED'})`,
)
if (adminFolder?.id) adminCleanup.push(['folders', adminFolder.id])

const adminSub = (await api('POST', '/subscriptions', { token: adminToken, body: { feed: feed2.id, mode: 'river' } })).json?.doc
assert(
  Boolean(adminSub?.id) && String(adminSub.user?.id ?? adminSub.user) === String(adminId),
  `admin subscription create defaults the owner to the admin (${adminSub?.id ? String(adminSub.user?.id ?? adminSub.user) : 'NOT CREATED'})`,
)
if (adminSub?.id) adminCleanup.push(['subscriptions', adminSub.id])

const adminSave = (await api('POST', '/saves', { token: adminToken, body: { item: item2.id, why: 'matrix admin why-line' } })).json?.doc
assert(
  Boolean(adminSave?.id) && String(adminSave.user?.id ?? adminSave.user) === String(adminId),
  `admin save create defaults the owner to the admin (${adminSave?.id ? String(adminSave.user?.id ?? adminSave.user) : 'NOT CREATED'})`,
)
if (adminSave?.id) adminCleanup.push(['saves', adminSave.id])

// 2 — the escape hatch that survives. An admin may still CHOOSE a different
// owner; what an admin may not do is skip defaulting. Without this, "fix the
// create hole" and "force every row onto the requester" look identical, and the
// OPML import path (which passes `user` explicitly) would be free to regress.
const adminChosen = (
  await api('POST', '/folders', { token: adminToken, body: { name: `Matrix admin chosen ${stamp}`, user: r2Id } })
).json?.doc
assert(
  Boolean(adminChosen?.id) && String(adminChosen.user?.id ?? adminChosen.user) === String(r2Id),
  `admin may name a different owner on create (${adminChosen?.id ? String(adminChosen.user?.id ?? adminChosen.user) : 'NOT CREATED'})`,
)

// 3 — a reader still cannot. The counterpart to the line above, and the reason
// the escape hatch is safe to keep: r1 names r2 and lands on r1 anyway.
const r1Folder = (
  await api('POST', '/folders', { token: r1Token, body: { name: `Matrix r1 folder ${stamp}`, user: r2Id } })
).json?.doc
assert(
  Boolean(r1Folder?.id) && String(r1Folder.user?.id ?? r1Folder.user) === String(r1Id),
  `reader naming another owner on create is overridden to the requester (${r1Folder?.id ? String(r1Folder.user?.id ?? r1Folder.user) : 'NOT CREATED'})`,
)

// 3b — and re-homing is closed to the admin as well. The escape hatch is at
// CREATE only; an admin PATCHing `user` on its own row must not move it.
if (needed(adminFolder?.id, 'admin cannot re-home its own row on update')) {
  await api('PATCH', `/folders/${adminFolder.id}`, { token: adminToken, body: { user: r2Id } })
  const adminFolderAfter = (await api('GET', `/folders/${adminFolder.id}`, { token: adminToken })).json
  assert(
    adminFolderAfter?.id && String(adminFolderAfter.user?.id ?? adminFolderAfter.user) === String(adminId),
    `admin cannot re-home its own row on update (${adminFolderAfter?.id ? String(adminFolderAfter.user?.id ?? adminFolderAfter.user) : 'ROW UNREADABLE — it moved'})`,
  )
}

// r1 marks an item read, so item-states holds a row the admin must not see.
await fetch(`${BASE}/app-items/mark`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `JWT ${r1Token}` },
  body: JSON.stringify({ itemId: item1.id, action: 'read' }),
})
const r1State = (await api('GET', `/item-states?limit=1&where[item][equals]=${item1.id}`, { token: r1Token })).json?.docs?.[0]
assert(Boolean(r1State?.id), `fixture: r1 owns an item-state row (${r1State?.id})`)

// 4 — read scoping, both halves per collection. The positive keeps the negative
// honest: "the admin sees none of r1's rows" is worthless if the admin's own
// query returned nothing at all.
const seesOwn = async (collection, ownId, label) => {
  const res = await api('GET', `/${collection}?limit=200&depth=0&where[id][equals]=${ownId}`, { token: adminToken })
  assert((res.json?.docs ?? []).length === 1, `${label}: the admin still reads its OWN row (${(res.json?.docs ?? []).length})`)
}
const seesNoneOf = async (collection, foreignId, label) => {
  const res = await api('GET', `/${collection}?limit=200&depth=0&where[id][equals]=${foreignId}`, { token: adminToken })
  const found = (res.json?.docs ?? []).length
  assert(found === 0, `${label}: the admin's list does NOT reach r1's row (${found} found)`)
  const direct = await api('GET', `/${collection}/${foreignId}`, { token: adminToken })
  assert([403, 404].includes(direct.status), `${label}: the admin cannot read r1's row by id (${direct.status})`)
}
if (needed(adminFolder?.id, 'folders: the admin still reads its OWN row')) await seesOwn('folders', adminFolder.id, 'folders')
if (needed(adminSub?.id, 'subscriptions: the admin still reads its OWN row')) await seesOwn('subscriptions', adminSub.id, 'subscriptions')
if (needed(adminSave?.id, 'saves: the admin still reads its OWN row')) await seesOwn('saves', adminSave.id, 'saves')
if (needed(r1Folder?.id, 'folders: the admin does not reach r1s row')) await seesNoneOf('folders', r1Folder.id, 'folders')
await seesNoneOf('subscriptions', sub1.id, 'subscriptions')
await seesNoneOf('saves', save1.id, 'saves')
await seesNoneOf('capture-templates', tpl1.id, 'capture-templates')
if (needed(r1State?.id, 'item-states: the admin does not reach r1s row')) await seesNoneOf('item-states', r1State.id, 'item-states')

// The unfiltered list, as a backstop against a scoping rule that happens to be
// right for a where-narrowed query and wrong for a plain one.
const adminSubList = await api('GET', '/subscriptions?limit=200&depth=0', { token: adminToken })
const adminSubDocs = adminSubList.json?.docs ?? []
assert(
  adminSubDocs.length > 0 && adminSubDocs.every((d) => String(d.user?.id ?? d.user) === String(adminId)),
  `admin GET /subscriptions returns only the admin's own rows, and is non-empty (${adminSubDocs.length} row(s), ${new Set(adminSubDocs.map((d) => String(d.user?.id ?? d.user))).size} distinct owner(s))`,
)

// 5 — cross-tenant WRITE, not just read. Row-scoped update means the admin is
// denied on another tenant's row the same way a reader is.
const adminCrossPatch = await api('PATCH', `/saves/${save1.id}`, { token: adminToken, body: { why: 'admin hijack' } })
assert([403, 404].includes(adminCrossPatch.status), `admin cannot PATCH r1's save (${adminCrossPatch.status})`)
const save1After = (await api('GET', `/saves/${save1.id}`, { token: r1Token })).json
assert(save1After?.why !== 'admin hijack', `r1's save value survived the admin's PATCH attempt (${save1After?.why})`)
const adminCrossDelete = await api('DELETE', `/subscriptions/${sub1.id}`, { token: adminToken })
assert([403, 404].includes(adminCrossDelete.status), `admin cannot DELETE r1's subscription (${adminCrossDelete.status})`)

// 6 — what did NOT change, asserted so a later "tidy-up" cannot quietly take it.
// `feeds` and `items` are SHARED documents rather than tenant rows, and their
// admin short-circuit lives in `access/subscribed.ts`, not in the rule fixed
// here. gate-probe depends on it: several of its assertions have teeth only
// because the admin reaches every item.
const adminItems = await api('GET', `/items?limit=1&where[id][equals]=${item1.id}`, { token: adminToken })
assert(
  (adminItems.json?.docs ?? []).length === 1,
  'admin still reads an item from a feed it does not subscribe to (feeds/items are shared, not tenant rows)',
)

for (const [collection, id] of adminCleanup.reverse()) {
  await api('DELETE', `/${collection}/${id}`, { token: adminToken })
}
// The reader-owned rows need their OWNER'S token, not the admin's: the admin is
// row-scoped now and would be silently denied, leaving residue behind. The
// folder the admin created FOR r2 is r2's row, which is the whole point of the
// escape hatch and is easy to get wrong here.
if (r1Folder?.id) await api('DELETE', `/folders/${r1Folder.id}`, { token: r1Token })
if (adminChosen?.id) await api('DELETE', `/folders/${adminChosen.id}`, { token: r2Token })
if (r1State?.id) await api('DELETE', `/item-states/${r1State.id}`, { token: r1Token })

// Per-run fixture cleanup (Asana 1217096119540802). This script left 66
// `matrix.invalid` feeds and their items behind before this was added.
//
// FEEDS ONLY, matched on this run's stamp. R1 and R2 are deliberately STABLE
// accounts that `ensureUser` reuses across runs, so deleting them every time
// would buy nothing and cost two registrations per run. `matrix-admin` must
// never be deleted at all: every gate in the suite bootstraps through it, and
// `first-register` only succeeds while the users collection is empty, so losing
// it breaks the suite permanently rather than for one run.
// The passwordless section registers a THROWAWAY account per run
// (`matrix-pwless-<stamp>`), which is a genuine per-run leak and is cleaned;
// measured 2026-08-03, the users count rose by one on every run without this.
// R1/R2 are matched by the same pattern deliberately NOT matching them.
await cleanupRun()

// --- verdict ---------------------------------------------------------------
if (failures > 0) {
  console.error(`access-matrix: ${failures} failure(s)`)
  process.exit(1)
}
console.log('access-matrix: all assertions passed')
