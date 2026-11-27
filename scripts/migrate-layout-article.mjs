// Reading-experience migration (RVBD-2, Step 5): retire the 'article' layout.
//
// The reader's layout select dropped 'article' from its options ('list' and
// 'grid' remain). This rewrites every `users.layout: 'article'` to 'list',
// the default.
//
// WHY THIS BYPASSES PAYLOAD, ON BOTH WRITE PATHS. Payload validates the WHOLE
// document on update, not just the fields being changed: a partial update
// back-fills every field missing from the body out of the stored document and
// then validates the merged result. So an update on a user still holding
// 'article' throws on the very field this script repairs:
//
//   ValidationError: The following field is invalid: Layout
//
// This is NOT Local-API-specific. `payload.update` and `PATCH /api/users/<id>`
// refuse identically (400, `path: layout`); the validation is the same code on
// both. The raw driver is the only path that can perform the repair.
//
// WHY THE REPAIR IS MANDATORY: TWO INDEPENDENT FAILURES. Either one alone
// would force this migration.
//
//   1. REFUSED WRITES. A user whose stored `layout` is out of options cannot
//      save ANY preference, because that stored value blocks every write to
//      the document. Measured on a confirmed-fresh config with a disposable
//      probe user: with 'article' planted by the raw driver, PATCH
//      {"density":"condensed"} and PATCH {"theme":"dark"} were both refused
//      with 400 and `path: layout` and did not persist; planting
//      'zzz-never-an-option' refused PATCH {"density":"full"} the same way;
//      PATCH {"layout":"grid"} returned 200 and persisted as the positive
//      control. Only this script clears this one.
//
//   2. THE CLIENT CRASH. SSR coerced the stored value but the client re-read
//      did not, so the reader painted correctly and then died into its error
//      boundary with: Cannot read properties of undefined (reading
//      'comfortable'). Fixed in step 5a, which applies `coerceLayout` at both
//      re-read sites in src/app/_frontend/reader.tsx. That coercion fixes the
//      crash ONLY. It does nothing about failure 1.
//
// IF YOU RE-MEASURE FAILURE 1, USE A CONTROL. A dev server can serve a REMOVED
// `select` option indefinitely after logging that it reloaded, which makes the
// refusal look false. Send a value that was never valid: if
// {"layout":"zzz-never-an-option"} is refused while {"layout":"article"} is
// accepted, the process is holding the old option set, since one validator
// cannot be lenient and strict at once. Full write-up in
// docs/payload-v4-feedback.md, "A dev-server config reload can be announced
// and never happen, permanently".
//
// There is no Payload migration runner in this repo (no src/migrations/, no
// migrationDir in payload.config.ts; the package.json "migrate" script is
// Payload's CLI wired to nothing), so this follows the repo's operator-script
// convention (migrate-folders.mjs, migrate-read-model.mjs,
// migrate-capture-templates.mjs): raw MongoDB driver, runnable against
// production over Tailscale, no app boot required.
//
// Idempotent by its filter: only `{ layout: 'article' }` is a candidate, and
// after a run there are none, so a second run matches 0 and modifies 0.
//
//   MONGODB_URL=<url> node scripts/migrate-layout-article.mjs            # apply
//   MONGODB_URL=<url> node scripts/migrate-layout-article.mjs --dry-run  # report only
import { MongoClient } from 'mongodb'
import { mongoUrl } from './lib/lane.mjs'

const MONGO = mongoUrl()
const DRY_RUN = process.argv.includes('--dry-run')

const client = new MongoClient(MONGO)
let exitCode = 0
try {
  await client.connect()
  const db = client.db()
  const users = db.collection('users')

  // Orientation before any write: which database, how many users, how many
  // candidates. A production run that prints "0 user(s)" is aimed at the
  // wrong database and the counts make that visible before anything changes.
  const totalUsers = await users.countDocuments({})
  const before = await users.countDocuments({ layout: 'article' })
  console.log(`migrate-layout-article: database "${db.databaseName}", ${totalUsers} user(s) total.`)
  console.log(`migrate-layout-article: ${before} candidate(s) with layout: 'article' before.`)

  if (DRY_RUN) {
    console.log(`migrate-layout-article: [dry run] would set layout: 'list' on ${before} user(s); nothing written.`)
  } else {
    const result = await users.updateMany(
      { layout: 'article' },
      { $set: { layout: 'list', updatedAt: new Date() } },
    )
    console.log(
      `migrate-layout-article: matchedCount=${result.matchedCount} modifiedCount=${result.modifiedCount}.`,
    )

    const after = await users.countDocuments({ layout: 'article' })
    console.log(`migrate-layout-article: ${after} candidate(s) with layout: 'article' after.`)

    if (after !== 0) {
      console.error(
        `migrate-layout-article: FAILED — ${after} user(s) still hold layout: 'article'. Safe to re-run.`,
      )
      exitCode = 1
    } else if (result.matchedCount === 0) {
      console.log('migrate-layout-article: no-op — nothing held layout: \'article\'. Safe to re-run.')
    } else {
      console.log('migrate-layout-article: done. A re-run will match 0 and change nothing.')
    }
  }
} catch (err) {
  console.error('migrate-layout-article: FAILED —', err?.message ?? err)
  exitCode = 1
} finally {
  await client.close()
}
process.exit(exitCode)
