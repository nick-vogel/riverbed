// Repro for pre-PR review 6 finding 2:
// `scripts/gate-features.mjs` self-seeds by running `scripts/seed-marketing-copy.mjs`
// with `env: { ...process.env, BASE_URL: BASE }`. When `gate-features.mjs` runs
// standalone or through `pnpm gate:site` (with BASE_URL, MAILPIT_URL, MONGODB_URL
// unset per CLAUDE.md rule 4), adding BASE_URL alone creates a part-set lane
// environment and `seed-marketing-copy.mjs` refuses to start with exit 1.
//
// Run from repo root:
//   node docs/reviews/riverbed-100/repro/review-6-finding-2-features-self-seed-part-set.mjs
//
// Exits 1 while gate-features.mjs injects BASE_URL alone, and 0 once it inherits
// process.env without adding a single lane variable.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')
const { baseUrl } = await import(join(REPO_ROOT, 'scripts/lib/lane.mjs'))

const featuresSrc = readFileSync(join(REPO_ROOT, 'scripts/gate-features.mjs'), 'utf8')
const seedCallMatch = featuresSrc.match(/runToExit\s*\(\s*['"]node['"]\s*,\s*\[\s*['"]scripts\/seed-marketing-copy\.mjs['"]\s*\]([\s\S]*?)\)/)
if (!seedCallMatch) {
  console.error('FAIL: could not locate the seed-marketing-copy.mjs runToExit call in scripts/gate-features.mjs')
  process.exit(1)
}

const callOptions = seedCallMatch[1]
const injectsBaseUrlOnly =
  /\bBASE_URL\s*:/.test(callOptions) &&
  !/\bMAILPIT_URL\s*:/.test(callOptions) &&
  !/\bMONGODB_URL\s*:/.test(callOptions)

const standaloneEnv = { PATH: process.env.PATH, HOME: process.env.HOME }
const childEnv = injectsBaseUrlOnly
  ? { ...standaloneEnv, BASE_URL: baseUrl({ env: {} }) }
  : standaloneEnv

const run = spawnSync(process.execPath, [join(REPO_ROOT, 'scripts/seed-marketing-copy.mjs')], {
  cwd: REPO_ROOT,
  env: childEnv,
  encoding: 'utf8',
})
const output = `${run.stdout ?? ''}${run.stderr ?? ''}`

if (output.includes('lane environment is part set')) {
  console.error(
    'FAIL (repro confirmed): gate-features.mjs passes BASE_URL without MAILPIT_URL/MONGODB_URL,\n' +
      'causing seed-marketing-copy.mjs to crash with a part-set lane refusal:\n' +
      output.trim(),
  )
  process.exit(1)
}

console.log('OK: seed-marketing-copy.mjs passed assertLaneEnv() without a part-set refusal.')
