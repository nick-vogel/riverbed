// Runs gate-opml-export.mjs with the second reader's sign-in mail held back, then counts the
// test accounts it left in this lane's database, and removes them.
// Needs this lane's server and Mailpit. From the repo root:
//   node docs/reviews/riverbed-48/repro/opml-export-late-mail.mjs
// Exit 0 means the gate failed and cleaned up. Exit 1 means it left accounts behind.
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = process.cwd()
const { MongoClient } = createRequire(join(root, 'package.json'))('mongodb')
const { mongoUrl } = await import(pathToFileURL(join(root, 'scripts/lib/lane.mjs')).href)

const holdBack = `const real = globalThis.fetch
globalThis.fetch = (url, init) =>
  String(url).includes('/api/v1/search') && String(url).includes('gate-export-r2-')
    ? Promise.resolve(Response.json({ messages: [] }))
    : real(url, init)`

const started = Date.now()
const gate = spawnSync(
  process.execPath,
  ['--import', `data:text/javascript,${encodeURIComponent(holdBack)}`, 'scripts/gate-opml-export.mjs'],
  { cwd: root, encoding: 'utf8' },
)
console.log(`gate exit code: ${gate.status}`)
console.log((gate.stdout + gate.stderr).split('\n').filter((l) => /FAIL|Error|no sign-in/.test(l)).slice(0, 3).join('\n'))

const client = new MongoClient(mongoUrl())
await client.connect()
const db = client.db()
const mine = (doc) => Number(/-(\d{13})@/.exec(doc.email)?.[1]) >= started
const left = {}
for (const name of ['users', 'user']) {
  const rows = (await db.collection(name).find({ email: /^gate-export-/ }).toArray()).filter(mine)
  left[name] = rows.length
  const ids = rows.map((r) => r._id)
  if (name === 'user') {
    for (const child of ['session', 'account']) {
      const { deletedCount } = await db.collection(child).deleteMany({ userId: { $in: ids } })
      left[child] = deletedCount
    }
  }
  await db.collection(name).deleteMany({ _id: { $in: ids } })
}
await client.close()
console.log(`left behind: ${JSON.stringify(left)}`)
process.exit(left.users + left.user === 0 ? 0 : 1)
