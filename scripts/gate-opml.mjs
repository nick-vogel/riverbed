// Phase 3 Step 3 gate: OPML import as a background job — per-row report with
// skip-and-continue, top-level non-OPML rejection before any job exists, and
// double-import idempotency.
import { MongoClient } from 'mongodb'
import { onExitCleanupFixtures } from './_fixture-cleanup.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Passwordless session for a fresh user.
const login = async (email) => {
  await fetch(`${BASE}/auth/email-otp/send-verification-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, type: 'sign-in' }),
  })
  let otp = null
  for (let i = 0; i < 10 && !otp; i++) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(400)
  }
  const res = await fetch(`${BASE}/auth/sign-in/email-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, otp }),
  })
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
}

// A feed URL carrying a query string, written the way every conformant OPML
// file writes it: `&` escaped as `&amp;`. Before parseOpml decoded entities this
// was imported verbatim, so the stored url held a parameter literally named
// `amp;moduleid` — a URL the OPML never expressed. It fails SILENTLY (the
// request still returns 200), which is why no failure counter ever surfaced it
// and why this gate asserts the stored string rather than fetch success.
//
// A real public feed, deliberately, not a localhost fixture: feedFetcher's SSRF
// guard rejects 127.0.0.0/8 (`isForbiddenIp` in src/lib/feedFetcher.ts, unless
// ALLOW_LOOPBACK_FETCH opens it), so a fixture server
// would be refused before connecting, the row would be skipped, and the
// assertion below would have no feed to fire against — passing for the wrong
// reason.
const ESCAPED_QUERY_URL =
  'http://blog.hubspot.com/CMS/UI/Modules/BizBlogger/rss.aspx?tabid=6307&amp;moduleid=8441&amp;maxcount=25'
const DECODED_QUERY_URL =
  'http://blog.hubspot.com/CMS/UI/Modules/BizBlogger/rss.aspx?tabid=6307&moduleid=8441&maxcount=25'

// ONE stamp for the whole run. `Date.now()` was called separately for the feed
// and the user, so the two fixtures carried different timestamps and no single
// pattern could identify what one run had created — which is part of why this
// gate had no cleanup at all.
const stamp = Date.now()

const OPML = `<?xml version="1.0"?>
<opml version="2.0"><head><title>Test</title></head><body>
  <outline text="Comics">
    <outline type="rss" text="xkcd" xmlUrl="https://xkcd.com/atom.xml"/>
  </outline>
  <outline type="rss" text="Daring Fireball" xmlUrl="https://daringfireball.net/feeds/main"/>
  <outline type="rss" text="Escaped Query" xmlUrl="${ESCAPED_QUERY_URL}"/>
  <outline type="rss" text="Broken" xmlUrl="https://does-not-exist-${stamp}.invalid/feed"/>
</body></opml>`

// Local runs accumulate IP rate-limit state from earlier gates; start clean
// (CI is always fresh).
{
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
}

// Per-run cleanup (Asana 1217096119540802). This gate leaked a user, its Better
// Auth rows, an opml-imports doc and the `.invalid` feed on every run.
//
// ⚠ The feed match is the `.invalid` fixture ONLY. The other three entries in the
// OPML above are REAL feeds (xkcd, Daring Fireball, a HubSpot URL) that the
// import genuinely subscribes to, and they are shared with the rest of the dev
// database — deleting them would take real content and other accounts'
// subscriptions with it. Removing the fixture USER detaches this run's
// subscriptions to them, which is the correct scope.
const cleanupRun = onExitCleanupFixtures({
  feeds: new RegExp(`does-not-exist-${stamp}\\.invalid`),
  users: new RegExp(`^gate-opml-${stamp}@`),
})

const cookie = await login(`gate-opml-${stamp}@riverbed.test`)
const post = (path, body) =>
  fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body),
  })

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()

// (b) non-OPML rejected top-level, zero jobs enqueued
const jobsBefore = await db.collection('payload-jobs').countDocuments({})
const bad = await post('/app-feeds/import-opml', { opml: '<html>not opml</html>' })
const jobsAfterBad = await db.collection('payload-jobs').countDocuments({})
assert(bad.status === 422, `non-OPML rejected top-level (${bad.status})`)
assert(jobsBefore === jobsAfterBad, 'no job enqueued for rejected upload')

// (a) import with one broken entry: report lists the skip, survivors subscribed
const first = await (await post('/app-feeds/import-opml', { opml: OPML })).json()
assert(first.ok && first.importId, 'import accepted and queued')
let report = null
for (let i = 0; i < 60 && !report; i++) {
  const res = await fetch(`${BASE}/api/opml-imports/${first.importId}`, { headers: { Cookie: cookie } })
  const doc = await res.json()
  if (doc?.status === 'done') report = doc
  else await sleep(2000)
}
assert(Boolean(report), 'import job completed')
assert(report?.skipped === 1 && report?.report?.some((r) => r.status === 'skipped' && /invalid/.test(r.url)), 'broken entry skipped with reason in the report')
assert((report?.created ?? 0) + (report?.reused ?? 0) === 3, `three survivors subscribed (created ${report?.created}, reused ${report?.reused})`)
const folderized = await fetch(`${BASE}/api/subscriptions?limit=100&depth=1`, { headers: { Cookie: cookie } }).then((r) => r.json())

// AC 3 — the escaped query string survives import DECODED. Asserted on the
// stored `url`, which `addFeedForUser` (src/lib/feedActions.ts) writes as the
// value parseOpml produced; any redirect target lands in `resolvedUrl` instead, so
// this reads parser output rather than the publisher's 301.
const escapedEntry = folderized.docs.find(
  (d) => d.feed && typeof d.feed === 'object' && /blog\.hubspot\.com/.test(d.feed.url ?? ''),
)
assert(Boolean(escapedEntry), 'the escaped-query feed was imported at all (guards against a silent skip)')
assert(
  escapedEntry?.feed?.url === DECODED_QUERY_URL,
  `escaped &amp; in a query string is stored decoded (got ${JSON.stringify(escapedEntry?.feed?.url)})`,
)
// Independent of the assertion above, deliberately. That one reads what
// addFeedForUser chose to PERSIST; this one reads the import report's row url,
// which is `entry.url` straight off parseOpml. A regression that decoded on the
// way to the database but not in the parser's own output would pass the first
// and fail this one.
//
// It replaces an earlier third assertion (`!/&amp;/.test(feed.url)`) that was
// dead: DECODED_QUERY_URL contains no `&amp;`, so it could only ever be true
// when the equality above was already true, and `?? ''` made it PASS when the
// row was missing — the exact vacuity this step exists to avoid.
const reportedUrl = report?.report?.find((r) => /blog\.hubspot\.com/.test(r.url ?? ''))?.url
assert(
  reportedUrl === DECODED_QUERY_URL,
  `parseOpml's own output for the escaped entry is decoded (got ${JSON.stringify(reportedUrl)})`,
)
// Reader v2 Phase 2, Step 1: folder is now a relationship; depth=1 populates
// it to the Folder doc, so the OPML-nested "Comics" outline resolves by name.
assert(
  folderized.docs.some((d) => d.folder && typeof d.folder === 'object' && d.folder.name === 'Comics'),
  'folder assignment (relationship) carried from OPML nesting, resolved to name Comics',
)

// (c) re-import: zero duplicates
const feedsBefore = await db.collection('feeds').countDocuments({})
const subsBefore = folderized.docs.length
const second = await (await post('/app-feeds/import-opml', { opml: OPML })).json()
assert(second.ok && second.importId, 're-import accepted and queued')
let report2 = null
for (let i = 0; i < 60 && !report2; i++) {
  const res = await fetch(`${BASE}/api/opml-imports/${second.importId}`, { headers: { Cookie: cookie } })
  const doc = await res.json()
  if (doc?.status === 'done') report2 = doc
  else await sleep(2000)
}
assert(
  report2?.reused === 3 && report2?.skipped === 1,
  `the re-import completed, with every survivor reused (reused ${report2?.reused}, skipped ${report2?.skipped})`,
)
const feedsAfter = await db.collection('feeds').countDocuments({})
const subsAfter = (await fetch(`${BASE}/api/subscriptions?limit=100`, { headers: { Cookie: cookie } }).then((r) => r.json())).docs.length
assert(feedsBefore === feedsAfter, `re-import creates zero new feeds (${feedsBefore} -> ${feedsAfter})`)
assert(subsBefore === subsAfter, `re-import creates zero new subscriptions (${subsBefore} -> ${subsAfter})`)

await mongo.close()
await cleanupRun()
if (failures > 0) {
  console.error(`gate-opml: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-opml: all assertions passed')
