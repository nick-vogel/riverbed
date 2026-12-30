// Asks the two "declares it" scans of lane.test.mjs about gates that sign in through gate-setup.mjs
// and declare too little. Exits 1 while a scan does not look at one of them. Needs no server. Run:
//   node docs/reviews/riverbed-48/repro/lane-scan-misses-shared-login.mjs
import { readFileSync } from 'node:fs'
import { codeOf } from '../../../../scripts/lib/source-scan.mjs'

const test = readFileSync(new URL('../../../../scripts/lib/lane.test.mjs', import.meta.url), 'utf8')
const selector = (name) => {
  const [, body] = new RegExp(`const ${name} = /(.*)/$`, 'm').exec(test)
  return new RegExp(body)
}
const usesMail = selector('USES_MAILPIT')
const usesServer = selector('USES_BASE')

const gates = {
  'server only, both addresses by their own names':
    'const { base, mailpit } = await requireLane({ server: true })\nconst { cookieLogin } = gateSetup({ base, mailpit })',
  'server only, the whole lane handed over':
    'const lane = await requireLane({ server: true })\nconst { signInToReader } = gateSetup(lane)',
  'nothing declared, the whole lane handed over': 'const { cookieLogin } = gateSetup(await requireLane())',
}

let missed = 0
for (const [name, source] of Object.entries(gates)) {
  const code = codeOf(source)
  const mail = usesMail.test(code)
  const server = usesServer.test(code)
  if (!mail || !server) missed += 1
  console.log(`${name}\n  mail scan: ${mail ? 'looks at it' : 'MISSES IT'}; server scan: ${server ? 'looks at it' : 'MISSES IT'}`)
}
process.exit(missed === 0 ? 0 : 1)
