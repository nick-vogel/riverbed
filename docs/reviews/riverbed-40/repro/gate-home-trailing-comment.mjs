// riverbed#40 adversarial pass, break 2: `gatesRunBy` counts a gate that a workflow
// only mentions, so `gate-suites.test.mjs` gives that gate a home nothing runs.
//
//   node docs/reviews/riverbed-40/repro/gate-home-trailing-comment.mjs
//
// Exits 1 while a mention counts as a run, 0 once it does not.
import { readFileSync } from 'node:fs'
import { gatesRunBy } from '../../../../scripts/lib/gate-suites.mjs'

const mentions = {
  'a comment after a command': '      run: echo ok # was: node scripts/gate-x.mjs',
  'a step name': '      - name: Stand-in for node scripts/gate-x.mjs',
}
let wrong = 0
for (const [where, line] of Object.entries(mentions)) {
  const found = gatesRunBy(line)
  if (found.length > 0) wrong += 1
  console.log(`${found.length > 0 ? 'BROKE' : 'ok'}: ${where} -> ${JSON.stringify(found)}`)
}
const inCi = gatesRunBy(readFileSync(new URL('../../../../.github/workflows/ci.yml', import.meta.url), 'utf8'))
console.log(`ci.yml today: ${inCi.length} gates`)
process.exit(wrong > 0 || inCi.length < 8 ? 1 : 0)
