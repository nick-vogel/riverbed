// Runs the two "declares it" patterns, cut from scripts/lib/lane.test.mjs, on three gates that
// use the shared setup and forget a declaration. Needs no server. From the repo root:
//   node docs/reviews/riverbed-48/repro/lane-scan-gaps.mjs
// Exit 0 means the scan sees all three. Exit 1 means at least one would pass unseen.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const source = readFileSync(join(process.cwd(), 'scripts/lib/lane.test.mjs'), 'utf8')
const pattern = (name) => new RegExp(new RegExp(`const ${name} = /(.*)/\\n`).exec(source)[1])

const gates = [
  ['mail', 'USES_MAILPIT', 'const lane = await requireLane({ server: true })\nconst { cookieLogin } = gateSetup(lane)'],
  ['mail', 'USES_MAILPIT', 'const { base, mailpit } = await requireLane({ server: true })\nconst { cookieLogin } = gateSetup({ base, mailpit })'],
  ['server', 'USES_BASE', 'const { api } = gateSetup(await requireLane())'],
]
let missed = 0
for (const [what, name, gate] of gates) {
  const seen = pattern(name).test(gate)
  if (!seen) missed += 1
  console.log(`${seen ? 'seen  ' : 'MISSED'} ${what} not declared: ${gate.split('\n')[0]}`)
}
process.exit(missed === 0 ? 0 : 1)
