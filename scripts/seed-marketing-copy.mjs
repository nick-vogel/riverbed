// Seed the Nick-approved launch copy for the marketing pages (home, privacy, faq)
// into the marketing-pages collection. This is the durable, version-controlled record
// of the Phase 3 (UI overhaul) launch copy: the pages are DB-driven and admin-editable
// (an edit publishes with no deploy), but the approved starting copy lives here so it is
// reproducible and survives dev churn (gate-content.mjs re-seeds PLACEHOLDER copy as its
// own fixture, so re-run this after that gate to restore the real copy).
//
// Local:  node scripts/seed-marketing-copy.mjs
// Prod:   BASE_URL=https://riverbedfeed.com ADMIN_EMAIL=<your email> node scripts/seed-marketing-copy.mjs
//         then paste the emailed sign-in code at the prompt (or pass OTP=<code>).
//         There is NO password for prod, by design. See the auth block below.
//
// Copy signed off by Nick 2026-07-19. No em-dashes (gate-content enforces).
import { requireLane } from './lib/lane.mjs'

const BASE = (await requireLane({ server: true })).base
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

// Parsed FIRST, before any auth, so a typo cannot burn a one-time sign-in code (they are
// rate limited to 5 an hour) and so the write-everything warning is visible before you
// commit to a run rather than after.
const KNOWN_PAGES = ['home', 'privacy', 'faq', 'features']
const requested = process.argv.slice(2)
const unknown = requested.filter((s) => !KNOWN_PAGES.includes(s))
if (unknown.length) {
  console.error(`unknown page(s): ${unknown.join(', ')}. Known: ${KNOWN_PAGES.join(', ')}`)
  process.exit(1)
}
if (!requested.length) {
  console.warn(`WARNING: no page argument given, so this writes ALL of: ${KNOWN_PAGES.join(', ')}`)
  console.warn('         Any admin edit newer than this file will be overwritten. See the note at the write loop.')
  console.warn('         Pass the pages you mean, e.g. `node scripts/seed-marketing-copy.mjs home`.\n')
}

let COOKIE = null
const api = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `JWT ${token}` } : {}),
      ...(COOKIE ? { Cookie: COOKIE } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json = null
  try { json = await res.json() } catch {}
  return { status: res.status, json }
}

// Multi-paragraph lexical body (each string is one paragraph). Same minimal
// shape the gate's richTextBody uses, which the DB normalizes on save.
const rt = (...paras) => ({
  root: { type: 'root', children: paras.map((text) => ({ type: 'paragraph', children: [{ type: 'text', text }] })) },
})

// Answered identically on the home page's FAQ block and on the standalone /faq page, so
// it lives here once. Until 2026-08-05 the two copies were literals and both read "No.
// Riverbed will be a paid product", which contradicts the free tier Nick approved the same
// day for the waitlist CTA. Two literals is how they drifted; one constant is why they
// cannot again. Since 2026-11-23 the Obsidian plugin is free, so the answer no longer
// names a paid tier. Pricing notes live outside this repo, and none belong in this copy.
const FREE_TIER_ANSWER =
  'Yes. Reading is free, and so is the Obsidian plugin that writes your saves into your vault.'

// Password login works against a LOCAL dev DB seeded with the matrix-admin fixture. It
// cannot work against prod: Riverbed's auth is purposefully passwordless (Better Auth,
// email OTP plus passkey) and there is no password-capable admin there at all. So fall
// back to the OTP flow, exactly as scripts/seed-blog-posts.mjs and scripts/access-matrix.mjs
// already do. Ported here 2026-08-05, which is the third time the password assumption has
// had to be corrected.
//
// Note the path: Better Auth is mounted at `/auth/*` (src/app/auth.$.ts) because Payload
// owns the `/api/*` catch-all. It is NOT `/api/auth/*`.
//
// Set OTP=<code> once the email arrives, or run interactively and paste it at the prompt.
// `/sign-in/email-otp` is rate limited to 5 attempts per hour per IP (database-backed, see
// access-matrix.mjs), so do not burn codes guessing.
const login = await api('POST', '/users/login', { body: ADMIN })
let token = login.json?.token ?? null
if (!token) {
  const email = process.env.ADMIN_EMAIL || ADMIN.email
  let otp = process.env.OTP
  if (!otp) {
    await fetch(`${BASE}/auth/email-otp/send-verification-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, type: 'sign-in' }),
    })
    const { createInterface } = await import('node:readline/promises')
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    otp = (await rl.question(`sign-in code emailed to ${email}: `)).trim()
    rl.close()
  }
  const signIn = await fetch(`${BASE}/auth/sign-in/email-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, otp }),
  })
  COOKIE = signIn.headers.get('set-cookie')?.split(';')[0] ?? null
  if (!signIn.ok || !COOKIE) {
    console.error('seed-marketing-copy: cannot authenticate (password login and OTP sign-in both failed)')
    process.exit(1)
  }
}

const idFor = async (slug) => {
  const r = await api('GET', `/marketing-pages?where[slug][equals]=${slug}&depth=0&limit=1`, { token })
  return r.json?.docs?.[0]?.id ?? null
}

// Rebuilt 2026-08-05 on the SB7 section sequence, on Nick's instruction to follow
// StoryBrand to a tee. Section order below is the wireframe: header, problem, guide
// (empathy), plan, authority, success, direct CTA, junk drawer. Source draft with the
// line-by-line provenance is in the vault at
// personal/riverbed/2026-08-05-landing-copy.md; the argument layer it answers to is
// personal/riverbed/design/riverbed-storybrand-brief.md.
//
// Audience note, and it differs from the brief on purpose: the brief chose the BROAD
// hero (a reader with no vault). Nick's 2026-08-05 call is to write for the VAULT KEEPER
// until the hosted read-later view ships (Asana 1216874029381193), because a save today is
// a markdown payload in a pull-based outbox with no in-app place to read it. So the vault
// requirement is stated plainly rather than held back as a payoff. Flip it back with that
// task.
const home = {
  metaTitle: 'Riverbed, an RSS reader that saves what you keep',
  metaDescription:
    'Most of what you read disappears. Riverbed saves the pieces worth keeping, with a note on why you kept them, as plain markdown in your own vault.',
  layout: [
    // SB7 1: header. The brief's one-liner, split across heading and subheading.
    {
      blockType: 'heroWithVideo',
      heading: 'Most of what you read disappears.',
      subheading:
        'Riverbed saves the pieces worth keeping, with a note on why you kept them, as plain markdown in your own vault. A year of reading finally adds up.',
      ctaLabel: 'Join the waitlist',
      ctaHref: '#waitlist',
    },
    // SB7 2: the problem, at all three levels (external, internal, philosophical).
    {
      blockType: 'capabilityGrid',
      heading: 'Reading a lot is not the same as application.',
      subheading: 'Three compounding versions of the same problem.',
      items: [
        {
          icon: 'Wind',
          title: 'What you read disappears',
          body: "You read something good, mark it as read, and move on. A week later you remember the idea but can't find the article.",
        },
        {
          icon: 'TrendingDown',
          title: 'You lose what you invest',
          body: 'Hours of reading every week, and nothing to show for it at the end of the year.',
        },
        {
          icon: 'EyeOff',
          title: "The tools aren't built to help you keep it",
          body: 'A reader that sells your attention has no reason to help you leave with anything.',
        },
      ],
    },
    // SB7 3: the guide, empathy. NOTE: this block previously held the blue/ember brand
    // statement. That is not an SB7 beat, and "to a tee" gives the slot to empathy. The
    // displaced copy is preserved in the PR description if Nick wants it back lower down.
    {
      blockType: 'editorialQuote',
      eyebrow: 'Why this happens',
      body: "You've read more this year than you can remember. That isn't a discipline problem and it isn't your fault. The tools were built to hold your attention, not to help you use your knowledge.",
      emphasis: "it isn't your fault",
    },
    // SB7 4: the plan, three steps. Step one is why the restructure mattered: the previous
    // layout buried OPML import in a feature card, so a Feedly user could not tell their
    // feeds would come across.
    {
      blockType: 'featureCards',
      eyebrow: 'The plan',
      heading: 'Three steps to get started.',
      cards: [
        {
          title: 'Bring your feeds over',
          body: 'Import your OPML from wherever you read now and keep your folders. Or add feeds one at a time.',
        },
        {
          title: 'Read and save what you want to keep',
          body: 'Read the river and let headlines disappear as you scroll, or open triage where nothing is marked as read until you say so. Save an article with one line on why.',
        },
        {
          title: 'Keep it in your own files',
          body: 'Every save is written as plain markdown in your vault. The format outlives the app, so nothing you keep depends on Riverbed.',
        },
      ],
    },
    // SB7 5: authority. With no testimonials, no user counts and no launch date to point
    // at, a stated refusal is what earns trust. Nick's own words, interview Set 1 Q6.
    {
      blockType: 'richText',
      body: rt(
        'What Riverbed will not do. No ads in your feed. No algorithmic ordering. No endless scroll. Your feed arrives in the order it was published, and it stops when you reach the end.',
      ),
    },
    // SB7 6: success, what their life looks like after.
    {
      blockType: 'featureDeepDive',
      eyebrow: 'A year from now',
      title: 'Your reading adds up to something.',
      body: rt(
        'Right now a year of reading leaves you a vague memory and a browser full of tabs. With a reason attached to every save, that same year leaves you a library you can search, in files that outlive the app from which they were saved.',
      ),
      points: [
        { point: 'Every save contains the reason you kept it.' },
        { point: 'Plain markdown, on your computer, readable without Riverbed.' },
        { point: 'Saves remain even after unsubscribing from the feed they came from.' },
      ],
      visual: 'vault',
    },
    // SB7 7: the direct call to action.
    {
      blockType: 'waitlistCta',
      heading: 'Be there when Riverbed opens.',
      blurb:
        "Riverbed isn't open yet. Reading is free, and so is the Obsidian plugin that writes your saves into your vault. Drop your email and you'll know when it opens. No spam.",
      buttonLabel: 'Join the waitlist',
    },
    // SB7 8: the junk drawer, last.
    {
      blockType: 'faqList',
      items: [
        { question: 'When does Riverbed open?', answer: rt("It's not open yet. Join the waitlist and you'll get an email the day it does. There's no fixed date to share yet, but the waitlist will hear first.") },
        { question: 'Where does Riverbed save what I keep?', answer: rt('To your own markdown vault, as plain .md files. Riverbed writes each save to an outbox, and a small companion app drains it into your vault (Obsidian first). What you keep is yours, in a format any app can read.') },
        { question: 'Will Riverbed be free?', answer: rt(FREE_TIER_ANSWER) },
      ],
    },
  ],
}

// Every sentence here is a claim about the code, so recheck it when one of these changes:
// src/lib/accountDelete.ts (what deletion removes), src/lib/op.ts (no event names a user),
// src/lib/itemExtractionCache.ts and src/collections/Saves.ts (article copies, kept after
// an ack), src/collections/ItemStates.ts (read times).
const privacy = {
  layout: [
    {
      blockType: 'richText',
      body: rt(
        'This page explains what Riverbed collects and how to get your data removed.',
        "What we collect: your email address, if you join the waitlist or create an account, and anonymous product analytics through OpenPanel, on this site and inside the reader. We don't attach your name, email or account to the analytics. We don't sell your data and we don't run third-party ad trackers.",
        'What we store for your account: the feeds you follow, your folders and settings, the articles you save with your notes, the time each article was marked read, and the IP address and browser you sign in with. Recently read and your unread list need the read times.',
        'When you open or save an article, our server fetches it and keeps a copy. Your companion app needs that copy to write the file into your vault. Your saves stay on our servers after that.',
        "How to get removed: if you have an account, you can delete it from your account page. That removes your account, your feed list, your saves, your read times and your waitlist entry. The shared copies of articles stay, because other readers may follow the same feeds, but they aren't linked to you. If you only joined the waitlist, email us at hello@riverbedfeed.com and we'll delete your entry.",
      ),
    },
  ],
}

const faq = {
  layout: [
    {
      blockType: 'faqList',
      items: [
        { question: 'When does Riverbed open?', answer: rt("It's not open yet. Join the waitlist and you'll get an email the day it does. There's no fixed date to share yet, but the waitlist will hear first.") },
        { question: 'Will Riverbed be free?', answer: rt(FREE_TIER_ANSWER) },
        { question: 'Where does Riverbed save what I keep?', answer: rt('To your own markdown vault, as plain .md files. Riverbed writes each save to an outbox, and a small companion app drains it into your vault (Obsidian first). What you keep is yours, in a format any app can read.') },
        { question: 'Do I need Obsidian?', answer: rt('No. Obsidian is the first vault Riverbed supports, but saves are plain markdown, so anything that reads .md files works.') },
      ],
    },
  ],
}

// The /features page (Phase 3, ACs 29-31). Block-driven like every other page:
// a centered header, three alternating deep-dive rows (feeds / keep / vault),
// a six-item capability grid, and the reused waitlist CTA band. All copy here
// is em-dash-free (gate-content / gate-features enforce) and in the marketing
// register (personal/riverbed/design/brand-guide.md). The three decorative row
// visuals are the only non-Payload content and live in MarketingBlocks.tsx.
const features = {
  title: 'Features',
  metaTitle: 'Riverbed features, read widely and keep what you own',
  metaDescription:
    'See how Riverbed brings your feeds in, saves what you keep with a reason, and writes every keep to plain markdown in your own vault.',
  layout: [
    {
      blockType: 'featuresHeader',
      eyebrow: 'What Riverbed does',
      heading: 'Read widely. Keep deliberately. Own what you keep.',
      subheading:
        'Every feature in Riverbed serves one idea. The items you choose to keep should be yours, in files you own, with the reason you kept them.',
    },
    {
      blockType: 'featureDeepDive',
      eyebrow: 'Your feeds',
      title: 'Bring everything over, keep your organization',
      body: rt(
        'Import an OPML export from Feedly, NetNewsWire, or Inoreader and keep your folders from the file. Read in a clean river with condensed, comfortable, or full density, whatever the moment wants.',
      ),
      points: [
        { point: 'OPML import that keeps your folders' },
        { point: 'Three reading densities' },
        { point: 'Per-feed refresh and mark-all' },
      ],
      visual: 'feeds',
      flip: false,
    },
    {
      blockType: 'featureDeepDive',
      eyebrow: 'The keep',
      title: 'Save with a reason, not just a star',
      body: rt(
        'A star is a promise you never keep. When you save an article, Riverbed asks for one line on why you kept it. That note is how you find it again.',
      ),
      points: [
        { point: 'A one-line why-note on every save' },
        { point: 'The one ember color in a cool app' },
        { point: 'Searchable in your own words' },
      ],
      visual: 'keep',
      flip: true,
    },
    {
      blockType: 'featureDeepDive',
      eyebrow: 'Your vault',
      title: 'Everything you keep is a file you own',
      body: rt(
        'Each save is written to plain markdown in a vault on your own disk or synced drive. The article, the source, and your why-note, together. No export step. Your saves persist beyond Riverbed because it was never locked inside it.',
      ),
      points: [
        { point: 'Plain markdown on your disk' },
        { point: 'No lock-in, nothing to export' },
        { point: 'Syncs with the tools you already use' },
      ],
      visual: 'vault',
      flip: false,
    },
    {
      blockType: 'capabilityGrid',
      heading: 'And the details that keep it easy to manage.',
      subheading: 'The small decisions that add up to a reader you can trust for years.',
      items: [
        { icon: 'Rss', title: 'Real RSS, no middleman', body: 'Feeds are fetched on your behalf.' },
        { icon: 'ShieldCheck', title: 'A history you can delete', body: 'Riverbed records when an article is marked read, so Recently read works. Delete your account and the record goes with it.' },
        { icon: 'BookOpen', title: 'Editorial reading', body: 'A serif reading column tuned for long articles, not skimming.' },
        { icon: 'Keyboard', title: 'Keyboard-friendly', body: 'Shortcuts for moving through the river, opening, and keeping, whenever you want them.' },
        { icon: 'Inbox', title: 'An outbox that waits', body: 'Each save waits until your companion app collects it, so your computer can be off when you save from your phone.' },
        { icon: 'Clock', title: 'No algorithm', body: 'Your feeds arrive in order, never reshuffled to keep you scrolling.' },
      ],
    },
    {
      blockType: 'waitlistCta',
      heading: 'Ready to keep what you read?',
      blurb: 'Riverbed is not open yet. Join the waitlist and we will email you the day it is.',
      buttonLabel: 'Join the waitlist',
    },
  ],
}

// PATCH the page if it exists, else CREATE it (idempotent + re-runnable).
//
// PASS THE PAGES YOU MEAN TO WRITE:  node scripts/seed-marketing-copy.mjs home
// With no arguments this writes ALL FOUR, which is correct after gate-content.mjs has
// seeded placeholder copy, and wrong almost every other time.
//
// Why this argument exists (2026-08-05): these pages are admin-editable and an edit
// publishes with no deploy, so the DB drifts ahead of this file every time Nick edits copy
// in the admin. On 2026-08-05 a run intended only to update `home` also republished
// `features` and `faq` from this script and silently reverted six of his 2026-08-03 edits,
// including changing "keep your organization" back to "keep your shape" when "shape" is on
// his own banned-word list. Restored from the stored versions, and this file was then
// re-synced from the restored live content. **Before writing a page you did not
// deliberately change, check whether the DB is ahead of this script.**
const ALL = { home, privacy, faq, features }
const targets = requested.length ? requested.map((s) => [s, ALL[s]]) : Object.entries(ALL)
const failed = []
for (const [slug, data] of targets) {
  const id = await idFor(slug)
  const { title, ...rest } = data
  if (id) {
    const r = await api('PATCH', `/marketing-pages/${id}`, { token, body: { ...rest, _status: 'published' } })
    console.log(`${slug} (${id}) -> PATCH ${r.status} ${r.json?.doc?._status ?? (r.json?.errors ? JSON.stringify(r.json.errors) : '')}`)
    if (r.status >= 400) failed.push(`${slug} (${r.status})`)
  } else {
    const r = await api('POST', '/marketing-pages', {
      token,
      body: { title: title || 'Riverbed', slug, ...rest, _status: 'published' },
    })
    console.log(`${slug} (new) -> POST ${r.status} ${r.json?.doc?._status ?? (r.json?.errors ? JSON.stringify(r.json.errors) : '')}`)
    if (r.status >= 400) failed.push(`${slug} (${r.status})`)
  }
}
if (failed.length) {
  console.error(`seed-marketing-copy: ${failed.length} of ${targets.length} writes failed: ${failed.join(', ')}`)
  process.exit(1)
}
console.log('done')
