// v1.5 Phase 1 Step 1 gate: MarketingPages collection — draft→published
// _status transition, and the slug-denylist validation mechanism itself
// (not just its downstream route-resolution effect).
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
  console.error('gate-pages: cannot bootstrap admin')
  process.exit(1)
}

const stamp = Date.now()

// Draft -> published transition.
const createRes = await api('POST', '/marketing-pages', {
  token: adminToken,
  body: {
    title: `Gate Pages Fixture ${stamp}`,
    slug: `gate-pages-fixture-${stamp}`,
    layout: [{ blockType: 'richText', body: { root: { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', text: 'fixture body' }] }] } } }],
    _status: 'draft',
  },
})
assert(createRes.status === 201, `page created as draft (${createRes.status})`)
const pageId = createRes.json?.doc?.id
assert(createRes.json?.doc?._status === 'draft', `created doc is a draft (_status=${createRes.json?.doc?._status})`)

const publishRes = await api('PATCH', `/marketing-pages/${pageId}`, { token: adminToken, body: { _status: 'published' } })
assert(publishRes.status === 200 && publishRes.json?.doc?._status === 'published', `draft published (_status=${publishRes.json?.doc?._status})`)

// Denylist mechanism itself, not just the downstream route-resolution effect.
const deniedSlug1 = await api('POST', '/marketing-pages', {
  token: adminToken,
  body: { title: 'Should be denied', slug: 'admin', layout: [] },
})
assert(deniedSlug1.status >= 400, `create with slug "admin" rejected by validation (${deniedSlug1.status})`)

const deniedSlug2 = await api('POST', '/marketing-pages', {
  token: adminToken,
  body: { title: 'Should be denied', slug: 'app-tokens', layout: [] },
})
assert(deniedSlug2.status >= 400, `create with slug "app-tokens" rejected by validation (${deniedSlug2.status})`)

// A non-reserved slug still works (denylist isn't over-broad).
const allowedSlug = await api('POST', '/marketing-pages', {
  token: adminToken,
  body: { title: 'Privacy', slug: `privacy-${stamp}`, layout: [] },
})
assert(allowedSlug.status === 201, `non-reserved slug still creates fine (${allowedSlug.status})`)

if (failures > 0) {
  console.error(`gate-pages: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-pages: all assertions passed')
