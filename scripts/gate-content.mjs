// v1.5 Phase 2 Step 1 gate: homepage + privacy + FAQ content (AC 5, 7).
//
// Copy is CLEARLY-LABELED PLACEHOLDER, published (not draft — a draft would
// 404 to the anonymous curls this gate runs, per the plan's binding
// dependency note). Nick's real sign-off on the actual wording is a
// separate, explicit open item — NOT recorded as done here. Swapping in
// approved copy later is an ordinary edit-then-republish (AC 4).
import { requireLane } from './lib/lane.mjs'
import { COPY_FIELDS, MARKETING_SLUGS, PLACEHOLDER_COPY, pageResponse } from './lib/marketing-copy.mjs'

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
  console.error('gate-content: cannot bootstrap admin')
  process.exit(1)
}

const paragraph = (text) => ({ type: 'paragraph', children: [{ type: 'text', text }] })
const richText = (...paragraphs) => ({ root: { type: 'root', children: paragraphs.map(paragraph) } })

const PLACEHOLDER = PLACEHOLDER_COPY

const pages = {
  home: {
    title: 'Riverbed',
    slug: 'home',
    metaTitle: 'Riverbed, an RSS reader that saves what you keep',
    metaDescription: 'Bring your feeds in, read the river or triage, save the ones that matter to your own markdown vault.',
    layout: [
      {
        blockType: 'heroWithVideo',
        heading: 'Riverbed',
        subheading: 'An RSS reader that saves what you keep, straight to your markdown vault.',
        ctaLabel: 'Join the waitlist',
        ctaHref: '#waitlist',
      },
      {
        blockType: 'featureSection',
        heading: 'What Riverbed does',
        body: richText(
          PLACEHOLDER,
          'Bring your feeds in, read them in a fast river or a slower triage view, and save the ones that matter with a short note on why. Every save becomes a plain markdown file in your own vault, with no lock in.',
        ),
        features: [
          { label: 'Feeds in', icon: 'Rss' },
          { label: 'River and triage reading', icon: 'BookOpen' },
          { label: 'Save with a why', icon: 'PenLine' },
          { label: 'Captures flow to your vault', icon: 'FileText' },
        ],
      },
      { blockType: 'richText', body: richText(PLACEHOLDER, 'Riverbed is coming soon. It will be a paid product.') },
      {
        blockType: 'waitlistCta',
        heading: 'Get on the list',
        blurb: 'Leave your email and we will let you know when Riverbed opens.',
        buttonLabel: 'Join the waitlist',
      },
    ],
  },
  privacy: {
    title: 'Privacy',
    slug: 'privacy',
    metaTitle: 'Privacy, Riverbed',
    metaDescription: 'What Riverbed collects and how to get removed.',
    layout: [
      {
        blockType: 'richText',
        body: richText(
          PLACEHOLDER,
          'This page explains what Riverbed collects and how to ask for removal.',
          'What we collect: your email address if you join the waitlist, and anonymous product analytics, via OpenPanel, on this site and in the reader app once you are a user.',
          'How to get removed: contact us and we will delete your waitlist entry and associated analytics data.',
        ),
      },
    ],
  },
  faq: {
    title: 'FAQ',
    slug: 'faq',
    metaTitle: 'FAQ, Riverbed',
    metaDescription: 'Answers to common questions about Riverbed.',
    layout: [
      {
        blockType: 'faqList',
        items: [
          {
            question: 'When does Riverbed open?',
            answer: richText(PLACEHOLDER, 'Riverbed is not open yet. Join the waitlist and we will let you know.'),
          },
          {
            question: 'Will Riverbed be free?',
            answer: richText(PLACEHOLDER, 'No. Riverbed will be a paid product. Pricing has not been set yet.'),
          },
        ],
      },
    ],
  },
}

// The snapshot is taken and the restore is registered HERE, before the first
// write, so a gate that throws part-way still puts the pages back. Registering
// it after the last assertion, which is how `gate-features.mjs` restores
// `features`, only restores on the happy path. `gate-content-restore.mjs` holds
// the full account of why this matters and proves the behaviour.
//
// It puts back WHAT WAS THERE rather than re-running `seed-marketing-copy.mjs`.
// These pages are admin-editable and an edit publishes with no deploy, so the
// database drifts ahead of that script whenever Nick edits copy in the admin,
// and re-seeding would revert those edits. The header of `seed-marketing-copy.mjs`
// records a run that reverted six of them.
const snapshots = new Map()
for (const slug of MARKETING_SLUGS) {
  const { status, doc } = await pageResponse(api, adminToken, slug)
  // A READ THAT DID NOT SUCCEED IS NOT AN ABSENT PAGE, and the difference is the
  // difference between deleting nothing and deleting the live marketing copy. A
  // gate that cannot establish what it is about to overwrite has no business
  // overwriting it, so this refuses before the first write rather than guessing.
  if (status !== 200) {
    console.error(`gate-content: cannot read the current ${slug} page (status ${status}), refusing to overwrite it`)
    process.exit(1)
  }
  // `?? null` AND NOT `doc[f]`, because `JSON.stringify` drops an `undefined`
  // value from the request body entirely. A field that was ABSENT before the run
  // would then keep whatever this gate wrote into it, which is the leak the
  // restore exists to prevent, and it happened for real: `seed-marketing-copy.mjs`
  // gives `privacy` and `faq` no `metaTitle` and no `metaDescription`, so both
  // survived the restore until `gate-content-restore.mjs` named them. `null`
  // clears the field instead of saying nothing about it.
  snapshots.set(
    slug,
    doc
      ? { id: doc.id, status: doc._status, body: Object.fromEntries(COPY_FIELDS.map((f) => [f, doc[f] ?? null])) }
      : null,
  )
  console.log(`snapshot: ${slug} ${doc ? `(${doc.id}, ${(doc.layout ?? []).length} blocks)` : '(absent)'}`)
}

// THE RESTORE ASSERTS ITS OWN RESULT. A PATCH that 403s or 404s used to print its
// status and let the gate exit 0 with the copy still wrecked, which is the same
// unverified-restore shape this gate was fixed for. `assert` runs after the
// `finally`, so a failed restore fails the gate.
const restore = async () => {
  for (const [slug, snap] of snapshots) {
    if (snap) {
      const r = await api('PATCH', `/marketing-pages/${snap.id}`, {
        token: adminToken,
        body: { ...snap.body, _status: snap.status ?? 'published' },
      })
      assert(r.status === 200, `restored ${slug} (${snap.id}) to the copy it had before this run (status ${r.status})`)
    } else {
      // The page did not exist before, so its prior state is absence and this
      // gate is not entitled to leave one behind under a slug no fixture pattern
      // matches. Reached only after the status check above, so `null` here really
      // does mean a successful read that found nothing.
      const { status, doc } = await pageResponse(api, adminToken, slug)
      if (status !== 200) {
        assert(false, `re-read ${slug} before deleting the page this run created (status ${status})`)
        continue
      }
      if (!doc) continue
      const r = await api('DELETE', `/marketing-pages/${doc.id}`, { token: adminToken })
      assert(r.status === 200, `deleted the ${slug} page this run created, which did not exist before (status ${r.status})`)
    }
  }
}

// A link check reads its destination out of the RENDERED anchor and fetches THAT
// value. The only thing the gate supplies is the anchor's `data-testid`, which is
// the link's stable identity rather than its target. Supplying the path instead
// made all three of these pass while a typo'd href shipped (#108).
const footerOf = (html) => {
  const start = html.indexOf('data-testid="marketing-footer"')
  const end = start === -1 ? -1 : html.indexOf('</footer>', start)
  return start === -1 || end === -1 ? '' : html.slice(start, end)
}

// Hand-parsed rather than regex-matched because a `>` is legal INSIDE a quoted
// attribute value here: Tailwind arbitrary variants such as `[&>*]:` appear in
// these `className` strings, and `<a[^>]*>` would stop early on one and report a
// missing anchor as a false FAIL.
const anchorTag = (html, testid) => {
  const marker = html.indexOf(`data-testid="${testid}"`)
  if (marker === -1) return null
  let open = marker
  while (open >= 0 && !html.startsWith('<a ', open)) open -= 1
  if (open < 0) return null
  let quote = null
  let i = open
  for (; i < html.length; i += 1) {
    const ch = html[i]
    if (quote) {
      if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '>') {
      break
    }
  }
  return html.slice(open, i)
}

const renderedHref = (html, testid) => anchorTag(html, testid)?.match(/\shref="([^"]*)"/)?.[1] ?? null

// A bad href is the very thing this gate exists to catch, so a value `new URL` or
// `fetch` rejects has to come back as a FAIL line, never as a stack trace.
const destinationStatus = async (href) => {
  try {
    return (await fetch(new URL(href, BASE))).status
  } catch (err) {
    return `threw ${err.message}`
  }
}

const linkResolves = async (html, testid, expected) => {
  const href = renderedHref(html, testid)
  assert(href === expected, `${testid} renders href="${expected}" (rendered: ${href ?? 'no such anchor'})`)
  if (href === null) return
  const status = await destinationStatus(href)
  assert(status === 200, `${testid} destination ${href} resolves (200), got ${status}`)
}

// Em-dash scan over the rendered HTML — the PLACEHOLDER marker itself uses a
// straight apostrophe deliberately, and none of the copy above uses "—".
// Checks the literal UTF-8 character AND its HTML-entity encodings — a
// review flagged that a literal-only scan would false-negative if a future
// template or block ever entity-encoded the character instead of emitting
// it raw (convertLexicalToHTMLAsync doesn't today, confirmed, but the scan
// shouldn't depend on that staying true forever).
const EM_DASH_RE = /—|&mdash;|&#8212;|&#x2014;/i
const hasEmDash = (html) => EM_DASH_RE.test(html)

try {
  // Ensure each page exists, published (idempotent — matches gate-pages-render.mjs's
  // pattern for `home`), with the placeholder content above.
  for (const [key, data] of Object.entries(pages)) {
    const existing = await api('GET', `/marketing-pages?where[slug][equals]=${data.slug}&limit=1`, { token: adminToken })
    const id = existing.json?.docs?.[0]?.id
    if (id) {
      await api('PATCH', `/marketing-pages/${id}`, { token: adminToken, body: { ...data, _status: 'published' } })
    } else {
      await api('POST', '/marketing-pages', { token: adminToken, body: { ...data, _status: 'published' } })
    }
    console.log(`seeded: ${key} (${data.slug})`)
  }

  // A DELIBERATE PART-WAY FAILURE, and the only thing that sets this variable is
  // `gate-content-restore.mjs`. It proves the restore above does not depend on
  // this gate reaching its last line: the throw happens with all three pages
  // already rewritten, and the `finally` still puts them back.
  // THE VALUE IS THE LONGEST PAUSE BEFORE THROWING, in milliseconds, not a flag.
  // The pause gives the parent a window in which to OBSERVE the placeholder in
  // the database. Without it the observation is a race against the restore, and
  // a missed observation would make the before/after comparison vacuous instead
  // of failing loudly. The parent closes this process's stdin once it has seen
  // the placeholder, which ends the pause early: past that point there is
  // nothing left to wait for.
  const throwAfterSeed = process.env.GATE_CONTENT_THROW_AFTER_SEED
  if (throwAfterSeed) {
    await new Promise((resolve) => {
      setTimeout(resolve, Number(throwAfterSeed) || 0)
      process.stdin.once('end', resolve).resume()
    })
    throw new Error(`GATE_CONTENT_THROW_AFTER_SEED=${throwAfterSeed}: deliberate part-way failure`)
  }

  // The three pages return published content, no JS required.
  const homeHtml = await fetch(`${BASE}/`).then((r) => r.text())
  const featureHeading = pages.home.layout.find((b) => b.blockType === 'featureSection').heading
  assert(homeHtml.includes(featureHeading), `homepage renders the seeded featureSection heading (${featureHeading})`)
  assert(homeHtml.includes('Join the waitlist'), 'homepage waitlist CTA present')

  const privacyHtml = await fetch(`${BASE}/privacy`).then((r) => r.text())
  assert(privacyHtml.includes('What we collect'), '/privacy returns published content')

  const faqHtml = await fetch(`${BASE}/faq`).then((r) => r.text())
  assert(faqHtml.includes('When does Riverbed open?'), '/faq returns published content')

  // Footer (via MarketingLayout) renders on both `/` and a $slug page.
  assert(homeHtml.includes('data-testid="marketing-footer"'), 'footer renders on the homepage')
  assert(privacyHtml.includes('data-testid="marketing-footer"'), 'footer renders on a $slug page')

  const homeFooter = footerOf(homeHtml)
  await linkResolves(homeFooter, 'footer-link-privacy', '/privacy')
  await linkResolves(homeFooter, 'footer-link-faq', '/faq')
  // The login link lives in the header bar, not the footer, so it reads the whole page.
  await linkResolves(homeHtml, 'marketing-login-link', '/login')

  assert(!hasEmDash(homeHtml), 'homepage has no em-dashes (literal or entity-encoded)')
  assert(!hasEmDash(privacyHtml), 'privacy has no em-dashes (literal or entity-encoded)')
  assert(!hasEmDash(faqHtml), 'FAQ has no em-dashes (literal or entity-encoded)')

  console.log(
    "\nNOTE: content is PLACEHOLDER, published so this gate's mechanical checks can go " +
      "green. Nick's sign-off on the real copy is NOT recorded here and remains an open " +
      'item — see the phase file Execution log.',
  )
} finally {
  await restore()
}

if (failures > 0) {
  console.error(`gate-content: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-content: all mechanical assertions passed (Nick sign-off still pending)')
