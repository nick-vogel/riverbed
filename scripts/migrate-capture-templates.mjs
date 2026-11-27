// Phase 2 step 9: bring existing capture-templates rows onto the header-block
// default, or flag the ones that cannot be moved automatically.
//
// WHY THIS IS NEEDED AT ALL. `defaultValue` on a Payload field applies only at
// ROW CREATION, and a capture-templates row is created the first time a user
// saves Settings. So a user who has never opened Settings picks up the new
// default for free, while a user who saved even once keeps the OLD body
// forever and never receives `{{content}}` — silently. That makes the whole
// feature a no-op for exactly the most invested users, which is the opposite
// of what anyone would guess.
//
// Three outcomes, one per row:
//
//   1. body === LEGACY_DEFAULT_BODY_TEMPLATE  -> rewrite to the new default.
//      An untouched save-through of the old default carries no user intent, so
//      replacing it loses nothing.
//   2. customized, no {{content}}             -> DO NOT rewrite; set
//      contentTokenNudge so Settings can offer the new default. Their template
//      is their work; the product's job is to tell them the token now exists.
//   3. customized, already has {{content}}    -> neither. They hand-added it.
//
// IDEMPOTENT BY CONSTRUCTION. Phase 3 runs this against production, and a
// partial failure means someone re-runs it. The nudge is therefore set only
// where `contentTokenNudge` is currently UNSET — never unconditionally — so a
// re-run cannot re-raise a nudge the user has already dismissed. See the
// field's comment in src/collections/CaptureTemplates.ts for why that
// three-state shape exists.
//
// Runs directly against Mongo rather than through the Local API: it is an
// operator script, it must be runnable against production from the Mac over
// Tailscale, and it deliberately does not need the app booted.
//
//   node scripts/migrate-capture-templates.mjs            # apply
//   node scripts/migrate-capture-templates.mjs --dry-run  # report only
import { readFileSync } from 'node:fs'
import { MongoClient } from 'mongodb'
import { runFromRepoRoot } from './lib/repo-root.mjs'

// Before ANY relative read. This script extracts template constants from
// `src/lib/captureDefaults.ts` and WRITES them into the database, so a run from
// another checkout's shell migrated this worktree's rows using that checkout's
// constants. The database target was already anchored by `mongoUrl()`; the
// CONTENT was not.
runFromRepoRoot()
import { mongoUrl } from './lib/lane.mjs'

const MONGO = mongoUrl()
const DRY_RUN = process.argv.includes('--dry-run')

// Read the two constants out of the source rather than re-typing them. A
// hand-copied legacy string that drifts by one character would make every
// untouched row look customized, and they would all keep the content-less
// format forever — the exact failure this script exists to prevent.
const defaultsSrc = readFileSync('src/lib/captureDefaults.ts', 'utf8')
const grab = (name) => {
  const m = new RegExp(`export const ${name} = \`([\\s\\S]*?)\``).exec(defaultsSrc)
  if (!m) {
    console.error(`FATAL: could not read ${name} from src/lib/captureDefaults.ts`)
    process.exit(1)
  }
  return m[1]
}
const DEFAULT_BODY = grab('DEFAULT_BODY_TEMPLATE')
const LEGACY_BODY = grab('LEGACY_DEFAULT_BODY_TEMPLATE')

if (DEFAULT_BODY === LEGACY_BODY) {
  console.error('FATAL: DEFAULT and LEGACY templates are identical — refusing to run')
  process.exit(1)
}
if (!DEFAULT_BODY.includes('{{content}}')) {
  console.error('FATAL: the new default carries no {{content}} token — refusing to run')
  process.exit(1)
}

const client = new MongoClient(MONGO)
await client.connect()
const rows = await client.db().collection('capture-templates').find({}).toArray()

const counts = { rewritten: 0, nudged: 0, alreadyHasContent: 0, alreadyNudged: 0, dismissed: 0 }

for (const row of rows) {
  const body = typeof row.body === 'string' ? row.body : ''

  if (body === LEGACY_BODY) {
    counts.rewritten += 1
    if (!DRY_RUN) {
      await client
        .db()
        .collection('capture-templates')
        .updateOne({ _id: row._id }, { $set: { body: DEFAULT_BODY, updatedAt: new Date() } })
    }
    continue
  }

  if (body.includes('{{content}}')) {
    counts.alreadyHasContent += 1
    continue
  }

  // Customized and content-less. Flag it — but only if it has never been
  // flagged. `false` means the user dismissed the nudge and must not see it
  // again; `true` means it is already showing.
  if (row.contentTokenNudge === true) {
    counts.alreadyNudged += 1
    continue
  }
  if (row.contentTokenNudge === false) {
    counts.dismissed += 1
    continue
  }

  counts.nudged += 1
  if (!DRY_RUN) {
    await client
      .db()
      .collection('capture-templates')
      .updateOne({ _id: row._id }, { $set: { contentTokenNudge: true, updatedAt: new Date() } })
  }
}

await client.close()

console.log(`${DRY_RUN ? '[dry run] ' : ''}capture-templates rows: ${rows.length}`)
console.log(`  rewritten to the new default : ${counts.rewritten}`)
console.log(`  newly flagged for the nudge  : ${counts.nudged}`)
console.log(`  already had {{content}}      : ${counts.alreadyHasContent}`)
console.log(`  nudge already showing        : ${counts.alreadyNudged}`)
console.log(`  nudge previously dismissed   : ${counts.dismissed}`)
