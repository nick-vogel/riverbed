// Stops gate-version-orphans.mjs during its dry run, as Ctrl-C does, and counts
// the marked rows it leaves. Takes those rows back, and exits 1 if there were any.
//   node docs/reviews/riverbed-65/repro/review-2-finding-1-stop.mjs
import { spawn } from 'node:child_process'
import { once } from 'node:events'

import { MongoClient } from 'mongodb'

import { laneEnv, mongoUrl } from '../../../../scripts/lib/lane.mjs'
import { runFromRepoRoot } from '../../../../scripts/lib/repo-root.mjs'

runFromRepoRoot()
const gate = spawn('node', ['scripts/gate-version-orphans.mjs'], {
  detached: true,
  env: { ...process.env, ...laneEnv() },
})
const ended = once(gate, 'close')
gate.stderr.resume()
let out = ''
gate.stdout.on('data', (chunk) => {
  const before = out.includes('is still alive')
  out += chunk
  if (!before && out.includes('is still alive')) process.kill(-gate.pid, 'SIGINT')
})
const [code, signal] = await ended

const client = await new MongoClient(mongoUrl()).connect()
let left = 0
for (const coll of ['users', 'feeds', 'posts', '_feeds_versions', '_posts_versions']) {
  const { deletedCount } = await client.db().collection(coll).deleteMany({ __gateMark: /^gate-version-orphans-/ })
  if (deletedCount) console.log(`left in ${coll}: ${deletedCount}`)
  left += deletedCount
}
await client.close()
console.log(`gate ended with code ${code}, signal ${signal}. Rows left: ${left}`)
process.exit(left || !out.includes('is still alive') ? 1 : 0)
