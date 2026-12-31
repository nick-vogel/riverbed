// v1.5 Phase 1 Step 3 gate: public SSR rendering, `/` serves the (currently
// auth-blind, per Step 4's note) homepage, edit-then-republish is live with
// no rebuild, and a draft edit (Payload's real mechanism: PATCH ?draft=true,
// NOT a data-field `_status: 'draft'` write, which would unpublish instead
// of creating an unpublished revision) leaves the public route unchanged.
import { assert, failures, gateSetup } from './lib/gate-setup.mjs'
import { requireLane } from './lib/lane.mjs'

const BASE = (await requireLane({ server: true })).base
const { adminLogin, api } = gateSetup({ base: BASE })
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

let adminToken = await adminLogin(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await adminLogin(ADMIN))
}
if (!adminToken) {
  console.error('gate-pages-render: cannot bootstrap admin')
  process.exit(1)
}

const richTextBody = (text) => ({
  root: { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', text }] }] },
})

const stamp = Date.now()

// All 5 block types in one fixture — the review found the other gates only
// ever construct richText (+ a content-unasserted heroWithVideo), leaving
// featureSection's icon lookup, faqList's multi-item render, and
// waitlistCta's placeholder button with zero committed coverage.
const fullLayout = [
  { blockType: 'heroWithVideo', heading: `Hero heading ${stamp}`, subheading: `Hero subheading ${stamp}`, ctaLabel: 'Join now', ctaHref: '#waitlist' },
  {
    blockType: 'featureSection',
    heading: `Feature heading ${stamp}`,
    body: richTextBody(`feature body ${stamp}`),
    // An icon, an alias, a name that is nothing, and an export of the library that is no icon.
    features: ['Rss', 'AlertTriangle', 'NoSuchIcon', 'createLucideIcon'].map((icon) => ({
      label: `Feature label ${stamp} ${icon}`,
      icon,
    })),
  },
  { blockType: 'richText', body: richTextBody(`homepage fixture body ${stamp}`) },
  { blockType: 'faqList', items: [{ question: `FAQ question ${stamp}`, answer: richTextBody(`FAQ answer ${stamp}`) }] },
  { blockType: 'waitlistCta', heading: `Waitlist heading ${stamp}`, blurb: `Waitlist blurb ${stamp}`, buttonLabel: `Waitlist button ${stamp}` },
]

// Capture the REAL `home` page (depth=0 → relationship fields come back as IDs,
// so the restore in `finally` re-PATCHes cleanly) BEFORE overwriting it with
// fixtures. The homepage route `/` serves `home`, so this gate has to exercise
// that slug; the finally block restores the original afterward so a run never
// leaves the live homepage showing gate fixtures (Phase 5 fix — this was a
// standing landmine: the gate clobbered `home` and never put it back).
let homeRes = await api('GET', `/marketing-pages?where[slug][equals]=home&limit=1&depth=0`, { token: adminToken })
const originalHome = homeRes.json?.docs?.[0] ?? null
let homeId = originalHome?.id
const homeStatusBefore = (await fetch(`${BASE}/`)).status

const restoreHome = async () => {
  if (originalHome) {
    await api('PATCH', `/marketing-pages/${homeId}`, {
      token: adminToken,
      body: {
        title: originalHome.title,
        metaTitle: originalHome.metaTitle ?? null,
        metaDescription: originalHome.metaDescription ?? null,
        layout: originalHome.layout ?? [],
        _status: originalHome._status ?? 'published',
      },
    })
  } else if (homeId) {
    // No `home` existed before the gate — remove the fixture we created.
    await api('DELETE', `/marketing-pages/${homeId}`, { token: adminToken })
  }
}

// The mutating body is wrapped so restoreHome() ALWAYS runs (even on a thrown
// fetch); it is intentionally not re-indented to keep the fix a tight diff.
try {
if (!homeId) {
  const created = await api('POST', '/marketing-pages', {
    token: adminToken,
    body: {
      title: 'Riverbed',
      slug: 'home',
      metaTitle: `Riverbed gate-pages-render ${stamp}`,
      metaDescription: 'gate-pages-render fixture description',
      _status: 'published',
      layout: fullLayout,
    },
  })
  homeId = created.json?.doc?.id
} else {
  await api('PATCH', `/marketing-pages/${homeId}`, {
    token: adminToken,
    body: {
      metaTitle: `Riverbed gate-pages-render ${stamp}`,
      metaDescription: 'gate-pages-render fixture description',
      layout: fullLayout,
      _status: 'published',
    },
  })
}
assert(Boolean(homeId), 'published `home` page exists for the test')

// Supporting page.
const supporting = await api('POST', '/marketing-pages', {
  token: adminToken,
  body: {
    title: 'Gate Pages Render Supporting',
    slug: `gate-pages-render-supporting-${stamp}`,
    metaTitle: `Supporting ${stamp}`,
    metaDescription: 'supporting fixture description',
    _status: 'published',
    layout: [{ blockType: 'richText', body: richTextBody(`supporting fixture body ${stamp}`) }],
  },
})
const supportingSlug = supporting.json?.doc?.slug
assert(Boolean(supportingSlug), 'supporting page created')

// curl `/` and the supporting page — content AND title/meta in raw HTML,
// no JS (plain fetch, no browser).
const homeHtml = await fetch(`${BASE}/`).then((r) => r.text())
assert(homeHtml.includes(`homepage fixture body ${stamp}`), 'homepage body content present in raw HTML')
assert(homeHtml.includes(`<title>Riverbed gate-pages-render ${stamp}</title>`), 'homepage <title> present in raw HTML')
assert(homeHtml.includes('gate-pages-render fixture description'), 'homepage meta description present in raw HTML')

// Every block type actually renders — not just richText, which is all the
// other gates ever construct.
assert(homeHtml.includes(`Hero heading ${stamp}`) && homeHtml.includes('Join now'), 'heroWithVideo block renders (heading + CTA)')
assert(homeHtml.includes(`Feature heading ${stamp}`) && homeHtml.includes(`Feature label ${stamp}`), 'featureSection block renders (heading + feature label)')
assert(/<svg[^>]*class="lucide lucide-rss"/i.test(homeHtml), 'featureSection icon lookup renders a real lucide-react <svg> for a known icon name')
assert(/<svg[^>]*class="lucide lucide-triangle-alert"/i.test(homeHtml), 'an alias (AlertTriangle) renders the icon it stands for')
const featureText = (icon) => homeHtml.includes(`<span class="text-lg font-medium">Feature label ${stamp} ${icon}</span>`)
assert(featureText('NoSuchIcon') && featureText('createLucideIcon'), 'a name that is no icon leaves its feature on the page')
assert(homeHtml.includes(`FAQ question ${stamp}`) && homeHtml.includes(`FAQ answer ${stamp}`), 'faqList block renders (question + answer)')
assert(homeHtml.includes(`Waitlist heading ${stamp}`) && homeHtml.includes(`Waitlist button ${stamp}`), 'waitlistCta block renders (heading + button label)')

const supportingHtml = await fetch(`${BASE}/${supportingSlug}`).then((r) => r.text())
assert(supportingHtml.includes(`supporting fixture body ${stamp}`), 'supporting page body content present in raw HTML')
assert(supportingHtml.includes(`<title>Supporting ${stamp}</title>`), 'supporting page <title> present in raw HTML')

// Edit + re-publish: live on the next request, no rebuild/redeploy.
await api('PATCH', `/marketing-pages/${supporting.json.doc.id}`, {
  token: adminToken,
  body: { layout: [{ blockType: 'richText', body: richTextBody(`REPUBLISHED ${stamp}`) }], _status: 'published' },
})
const afterRepublish = await fetch(`${BASE}/${supportingSlug}`).then((r) => r.text())
assert(afterRepublish.includes(`REPUBLISHED ${stamp}`), 'edited + re-published content is live with no rebuild')
assert(!afterRepublish.includes(`supporting fixture body ${stamp}`), 'old content no longer served after republish')

// Draft edit WITHOUT publishing (?draft=true — the correct Payload
// mechanism; a data-field `_status: 'draft'` write unpublishes instead of
// creating an unpublished revision) — public route stays on the last
// published content.
const draftEdit = await api('PATCH', `/marketing-pages/${supporting.json.doc.id}?draft=true`, {
  token: adminToken,
  body: { layout: [{ blockType: 'richText', body: richTextBody(`SHOULD NOT BE PUBLIC ${stamp}`) }] },
})
const storedDraft = await api('GET', `/marketing-pages/${supporting.json.doc.id}?draft=true`, { token: adminToken })
assert(
  draftEdit.status === 200 && JSON.stringify(storedDraft.json ?? {}).includes(`SHOULD NOT BE PUBLIC ${stamp}`),
  `the draft edit was saved, so there is a draft to leak (${draftEdit.status})`,
)
const afterDraftEdit = await fetch(`${BASE}/${supportingSlug}`).then((r) => r.text())
assert(!afterDraftEdit.includes(`SHOULD NOT BE PUBLIC ${stamp}`), 'unpublished draft edit does not leak to the public route')
assert(afterDraftEdit.includes(`REPUBLISHED ${stamp}`), 'public route still serves the last published content, unchanged')
} finally {
  await restoreHome()
}

// Verify the restore actually took: `/` no longer serves the gate fixture, so
// the live homepage is back to its real (seeded) content.
const restored = await fetch(`${BASE}/`)
const restoredHtml = await restored.text()
assert(
  restored.status === homeStatusBefore && !restoredHtml.includes(`homepage fixture body ${stamp}`),
  `home restored: \`/\` answers as it did before the run and no longer serves the gate fixture body (${homeStatusBefore} -> ${restored.status})`,
)

if (failures > 0) {
  console.error(`gate-pages-render: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-pages-render: all assertions passed')
