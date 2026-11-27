// Phase 2 Steps 5-7 gate: the OPML export route's access control, response
// headers, completeness, and folder fidelity — against a live server.
//
// ⚠ **THE ADMIN CASE NO LONGER DISCRIMINATES WHAT IT WAS BUILT FOR. Read this
// before concluding the gate is weak or the clause it guards is dead.**
//
// As written, `Subscriptions.read` was `adminOrOwner`, which returned a bare
// `true` for an admin with no row constraint. Dropping the route's explicit
// owner `where` therefore leaked every user's subscriptions into an admin's
// export while a reader1-vs-reader2 test still passed, and the admin assertion
// below was the only thing that caught it — hence the third account.
//
// That hole was closed on 2026-08-03 (`ownerOnly`, src/access/roles.ts): the
// access rule now injects `{ user: { equals: req.user.id } }` for EVERY caller,
// admin included. So removing the route's `where` today leaves this entire gate
// green, because access control applies the identical constraint one layer down.
// The mutation named in the phase-2 plan can no longer fail.
//
// The admin assertion is kept anyway, and it is not decoration: it now proves
// the NEW rule holds for an admin on this route, which is exactly the account
// every other gate in the suite fails to exercise. What it no longer does is
// prove the route's own clause is load-bearing. Nothing here is a substitute for
// that clause being a deliberate second layer; see `buildExportQuery`.
import { MongoClient, ObjectId } from 'mongodb'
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

const stamp = Date.now()
const emails = {
  reader1: `gate-export-r1-${stamp}@riverbed.test`,
  reader2: `gate-export-r2-${stamp}@riverbed.test`,
  admin: `gate-export-admin-${stamp}@riverbed.test`,
}

// Local runs accumulate IP rate-limit state from earlier gates; start clean.
{
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
}

const cookies = {
  reader1: await login(emails.reader1),
  reader2: await login(emails.reader2),
  admin: await login(emails.admin),
}

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()
const usersCol = db.collection('users')
const feedsCol = db.collection('feeds')
const foldersCol = db.collection('folders')
const subsCol = db.collection('subscriptions')

const createdFeedIds = []
const createdFolderIds = []
const createdSubIds = []

const userIdOf = async (email) => (await usersCol.findOne({ email }))._id

// Seed CURRENT-SCHEMA rows directly.
//
// NOTE for anyone extending this: do NOT copy gate-folders.mjs:130-138. That
// block inserts `folder: 'LegacyFolder'` as a raw STRING on purpose, because it
// is manufacturing pre-migration fixtures to prove migrate-folders.mjs converts
// them. `Subscriptions.folder` is a RELATIONSHIP now, so it takes a Folder
// document's ObjectId. Seeding the string here would bypass the folder
// resolution this gate exists to prove.
const seedFeed = async (label) => {
  const id = (
    await feedsCol.insertOne({
      canonicalUrl: `https://gate-export-${stamp}-${label}.example/feed.xml`,
      url: `https://gate-export-${stamp}-${label}.example/feed.xml`,
      title: `Gate Feed ${label}`,
      consecutiveFailures: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
  ).insertedId
  createdFeedIds.push(id)
  return id
}

const seedFolder = async (userId, name) => {
  const id = (await foldersCol.insertOne({ user: userId, name, createdAt: new Date(), updatedAt: new Date() }))
    .insertedId
  createdFolderIds.push(id)
  return id
}

const seedSub = async (userId, feedId, folderId) => {
  const id = (
    await subsCol.insertOne({
      user: userId,
      feed: feedId,
      ...(folderId ? { folder: folderId } : {}),
      createdAt: new Date(),
      updatedAt: new Date(),
    })
  ).insertedId
  createdSubIds.push(id)
  return id
}

const createdImportIds = []

// Everything this run wrote, including the accounts and their auth rows. An
// earlier version cleaned only subs/feeds/folders and still asserted "no residue
// left", which was an overclaim: each run leaked three users, their Better Auth
// session/account rows, and an opml-imports doc carrying a full XML export.
const cleanup = async () => {
  const emailList = Object.values(emails)
  const userIds = (await usersCol.find({ email: { $in: emailList } }).project({ _id: 1 }).toArray()).map((u) => u._id)

  await subsCol.deleteMany({ _id: { $in: createdSubIds } })
  await foldersCol.deleteMany({ _id: { $in: createdFolderIds } })
  await feedsCol.deleteMany({ _id: { $in: createdFeedIds } })
  await db.collection('opml-imports').deleteMany({ _id: { $in: createdImportIds } })

  if (userIds.length) await usersCol.deleteMany({ _id: { $in: userIds } })

  // ⚠ **The Better Auth rows, which this block claimed to clean and did not.**
  // Two independent mistakes, both silent, found by review on 2026-08-03 after a
  // run left three auth users behind while the gate reported no residue:
  //
  //  1. The collections are `session`, `account`, `passkey` and `verification` —
  //     SINGULAR. The plural names matched nothing, and a `.catch(() => {})`
  //     swallowed even the chance of noticing.
  //  2. They key on the BETTER AUTH user's own id, not Payload's. `usersCol` is
  //     Payload's `users`; `session.userId` references the row in `user`. So even
  //     with the right collection names, deleting by Payload ids would have
  //     matched nothing.
  //
  // Resolved by email against the auth collection itself, which is the only
  // identifier the two stores share.
  const authIds = (await db.collection('user').find({ email: { $in: emailList } }).project({ _id: 1 }).toArray()).map((u) => u._id)
  if (authIds.length) {
    for (const c of ['session', 'account', 'passkey', 'verification']) {
      if (!(await db.listCollections({ name: c }).toArray()).length) continue
      await db.collection(c).deleteMany({ userId: { $in: authIds } })
    }
    await db.collection('user').deleteMany({ _id: { $in: authIds } })
  }
}

// Every path below this point must clean up: fixture residue took this dev
// database past 20,000 items once, at which point the browser gates degraded and
// failed in ways that impersonated product defects.
process.on('uncaughtException', async (e) => {
  console.error(`FAIL: uncaught ${e?.message ?? e}`)
  await cleanup().catch(() => {})
  await mongo.close().catch(() => {})
  process.exit(1)
})

try {
  const r1 = await userIdOf(emails.reader1)
  const r2 = await userIdOf(emails.reader2)
  const adminId = await userIdOf(emails.admin)

  await usersCol.updateOne({ _id: adminId }, { $set: { role: 'admin' } })
  assert((await usersCol.findOne({ _id: adminId }))?.role === 'admin', 'third account promoted to admin')

  // reader1: a folder holding TWO feeds (a one-feed folder cannot reveal a
  // folder-stack bug on re-import), plus a folderless feed, plus enough more to
  // exceed a default page.
  const sharedFolder = await seedFolder(r1, `Gate Folder ${stamp}`)
  await seedSub(r1, await seedFeed('r1-a'), sharedFolder)
  await seedSub(r1, await seedFeed('r1-b'), sharedFolder)
  await seedSub(r1, await seedFeed('r1-loose'), null)
  for (let i = 0; i < 10; i++) await seedSub(r1, await seedFeed(`r1-bulk-${i}`), null)
  const reader1Total = 13

  await seedSub(r2, await seedFeed('r2-only'), await seedFolder(r2, `R2 Folder ${stamp}`))

  const exportFor = async (who) =>
    fetch(`${BASE}/app-feeds/export-opml`, { headers: { Cookie: cookies[who] } })

  // --- AC 5, first clause: no session -----------------------------------
  // Kept HERE rather than as a one-off curl in the execution log, because this
  // is the contract account.tsx's lapsed-session branch depends on: it keys on
  // `res.status === 401`. If a refactor made this path 500 or return HTML, the
  // browser would save an error body as the user's .opml backup.
  const anon = await fetch(`${BASE}/app-feeds/export-opml`)
  assert(anon.status === 401, `no session returns 401 (${anon.status})`)
  assert(
    (anon.headers.get('content-type') ?? '').includes('application/json'),
    `the 401 body is JSON, which is what the account page branches on (${anon.headers.get('content-type')})`,
  )

  // --- AC 12's empty-account clause -------------------------------------
  // Exercised through the ROUTE, not just the serializer's unit test: a route
  // that special-cased an empty result (a 404, or a self-closing <body/>) would
  // pass every unit test untouched. The admin account has no subscriptions yet.
  const emptyRes = await exportFor('admin')
  assert(emptyRes.status === 200, `an account with zero subscriptions still exports 200 (${emptyRes.status})`)
  const emptyXml = await emptyRes.text()
  // Asserted structurally rather than via parseOpml: this is a .mjs gate and
  // cannot import the TypeScript parser. `<body/>` is the failure that matters —
  // parseOpml's guard is /<body[\s>]/, so a self-closing body makes the whole
  // document parse as null, and the unit suite covers the parse itself.
  assert(emptyXml.includes('<body></body>'), 'the empty export uses a PAIRED body, which parseOpml can read')
  assert(!emptyXml.includes('<body/>'), 'the empty export does NOT use a self-closing body')
  assert(!emptyXml.includes('<outline'), 'the empty export contains no outlines')

  // Only now does the admin get a subscription, so the probe above saw a
  // genuinely empty account.
  await seedSub(adminId, await seedFeed('admin-own'), null)

  // --- AC 6: response headers -------------------------------------------
  // Captured BEFORE the request as well as after, so a run straddling midnight
  // UTC accepts either adjacent date instead of failing spuriously.
  const dateBefore = new Date().toISOString().slice(0, 10)
  const res1 = await exportFor('reader1')
  assert(res1.status === 200, `authenticated export returns 200 (${res1.status})`)
  assert(
    res1.headers.get('content-type') === 'text/x-opml; charset=utf-8',
    `Content-Type is text/x-opml; charset=utf-8 (got ${res1.headers.get('content-type')})`,
  )
  const disposition = res1.headers.get('content-disposition')
  const dateAfter = new Date().toISOString().slice(0, 10)
  const acceptable = [...new Set([dateBefore, dateAfter])].map(
    (d) => `attachment; filename="riverbed-subscriptions-${d}.opml"`,
  )
  assert(
    acceptable.includes(disposition ?? ''),
    `Content-Disposition carries the UTC-dated filename (got ${disposition})`,
  )

  const xml1 = await res1.text()

  // --- AC 9: completeness ------------------------------------------------
  const urlsIn = (xml) => [...xml.matchAll(/xmlUrl="([^"]*)"/g)].map((m) => m[1])
  assert(
    urlsIn(xml1).length === reader1Total,
    `every subscription is exported, not just the first page (${urlsIn(xml1).length} of ${reader1Total})`,
  )

  // --- Folder fidelity: the failure a feed-count check cannot see ---------
  // An unresolved folder yields an export that is COMPLETE BUT FLAT — every feed
  // present, every folder gone — which passes the assertion above.
  assert(
    xml1.includes(`<outline text="Gate Folder ${stamp}" title="Gate Folder ${stamp}">`),
    'folder NAMES survive into the export, not folder ids and not nothing',
  )
  assert(!/text="[0-9a-f]{24}"/.test(xml1), 'no raw ObjectId leaked into a folder name')

  // --- AC 5: owner scoping ----------------------------------------------
  const xml2 = await (await exportFor('reader2')).text()
  assert(
    urlsIn(xml2).length === 1 && urlsIn(xml2)[0].includes('r2-only'),
    `reader2 sees only its own subscription (${urlsIn(xml2).length} rows)`,
  )
  assert(!urlsIn(xml2).some((u) => u.includes('r1-')), "reader2's export contains none of reader1's feeds")

  // THE LOAD-BEARING ONE.
  const xmlAdmin = await (await exportFor('admin')).text()
  const adminUrls = urlsIn(xmlAdmin)
  assert(
    adminUrls.length === 1 && adminUrls[0].includes('admin-own'),
    `admin exports ONLY its own subscriptions, not every user's (${adminUrls.length} rows)`,
  )
  assert(
    !adminUrls.some((u) => u.includes('r1-') || u.includes('r2-')),
    "admin's export contains no other account's feeds (this is what the explicit owner where buys)",
  )

  // --- AC 10 end to end: the export re-imports ---------------------------
  const importRes = await fetch(`${BASE}/app-feeds/import-opml`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookies.reader2 },
    body: JSON.stringify({ opml: xml1 }),
  })
  assert(importRes.status === 200, `reader1's export is accepted by the importer (${importRes.status})`)
  const { importId } = await importRes.json()
  if (importId) createdImportIds.push(new ObjectId(String(importId)))
  let report = null
  for (let i = 0; i < 60 && !report; i++) {
    const doc = await fetch(`${BASE}/api/opml-imports/${importId}`, { headers: { Cookie: cookies.reader2 } }).then(
      (r) => r.json(),
    )
    if (doc?.status === 'done') report = doc
    else await sleep(2000)
  }
  assert(Boolean(report), 'the re-import completed')
  // Every seeded feed url is unreachable (a .example domain), so each row is
  // SKIPPED — but the report still records the url parseOpml recovered, which is
  // what proves the round trip. Asserting on skips would test the network.
  const reported = (report?.report ?? []).map((r) => r.url)
  assert(
    reported.length === reader1Total,
    `the importer round-tripped every exported feed url (${reported.length} of ${reader1Total})`,
  )
} finally {
  await cleanup()
  const left =
    (await feedsCol.countDocuments({ _id: { $in: createdFeedIds } })) +
    (await foldersCol.countDocuments({ _id: { $in: createdFolderIds } })) +
    (await subsCol.countDocuments({ _id: { $in: createdSubIds } })) +
    (await db.collection('opml-imports').countDocuments({ _id: { $in: createdImportIds } })) +
    (await usersCol.countDocuments({ email: { $in: Object.values(emails) } }))
  // Counts every category cleanup touches, so the message cannot outrun what it
  // actually verified.
  assert(left === 0, `fixtures cleaned up: feeds, folders, subscriptions, the import doc and the accounts (${left} left)`)
  await mongo.close()
}

if (failures > 0) {
  console.error(`gate-opml-export: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-opml-export: all assertions passed')
