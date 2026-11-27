#!/usr/bin/env node
// `pnpm env:check`: does the local env deliver what this repo expects? Seam 1 of
// eng-pipeline#51, pointed at the secrets repo in #53.
//
// It audits what `pnpm dev` would start from: this project's `local.env` in the
// secrets repo (`~/.config/sops/envs/riverbed/local.env`, see
// `scripts/lib/with-env.mjs`) over `.env` less its per-lane names, or `.env`
// alone when there is no secrets repo. It asks
// three things, and prints names only, never a value:
//
//   1. Every name `.env.example` sets arrives, except the per-lane ones.
//   2. No per-lane name arrives. One file reaches every worktree, and a set value
//      beats the derived one (`scripts/lib/local-env.mjs` says why).
//   3. In THIS worktree, `pnpm dev` still names this worktree's own database and
//      origin, which is the end the first two exist for.
//
// HOW IT KNOWS A NAME CAME FROM THE SOURCE. It runs itself a second time, inside
// `sops exec-env` (or with `.env` laid over), from an environment with every
// expected and per-lane name removed. Whatever of those the child sees, the source
// put there. The child prints a JSON verdict and this process formats it.
//
// The decrypt is a `sops exec-env` this script spawns. An agent runs
// `pnpm env:check`; it never types `sops`.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'

import { devEnv } from './lib/dev-launch.mjs'
import { laneBaseUrl, laneMongoUrl, laneName } from './lib/lane.mjs'
import {
  auditLocalEnv,
  expectedNames,
  formatAudit,
  interpretChild,
  scrubbedEnv,
} from './lib/local-env.mjs'
import { runFromRepoRoot } from './lib/repo-root.mjs'
import { shellQuote } from './lib/shell-quote.mjs'
import { childEnv, localEnvSource } from './lib/with-env.mjs'

const root = runFromRepoRoot()
const SELF = fileURLToPath(import.meta.url)
const expected = expectedNames(readFileSync(join(root, '.env.example'), 'utf8'))

if (process.argv.includes('--report')) {
  // THE CHILD, inside `sops exec-env`. stdout carries the verdict and nothing else.
  const audit = auditLocalEnv({ expected, env: process.env })
  const child = devEnv({ env: process.env })
  process.stdout.write(
    JSON.stringify({
      audit,
      databaseIsThisLanes: child.MONGODB_URL === laneMongoUrl(),
      originIsThisLanes: child.APP_URL === laneBaseUrl(),
    }),
  )
  process.exit(0)
}

// The child starts the way `pnpm dev`'s does: `.env` over the scrubbed shell,
// less its per-lane names when the SOPS file is in use, and the SOPS file on top.
const { file, exists } = localEnvSource({ root, env: process.env, home: homedir() })
const dotenvPath = join(root, '.env')
const dotenv = existsSync(dotenvPath) ? parseEnv(readFileSync(dotenvPath, 'utf8')) : null
const { env: childStart } = childEnv({ env: scrubbedEnv({ env: process.env, expected }), dotenv, sopsFile: exists })
const reportArgv = [process.execPath, SELF, '--report']
const spawnOptions = { cwd: root, env: childStart, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }

let source
let run
if (exists) {
  source = dotenv ? `${file} over .env` : file
  run = spawnSync('sops', ['exec-env', file, reportArgv.map(shellQuote).join(' ')], spawnOptions)
} else if (dotenv) {
  source = '.env'
  run = spawnSync(reportArgv[0], reportArgv.slice(1), spawnOptions)
} else {
  console.error(`FAIL: there is no ${file} and no .env in ${root}.`)
  process.exit(1)
}

const { verdict, failure } = interpretChild(run)
if (failure) {
  console.error(failure)
  process.exit(1)
}

const report = (ok, what) => console.log(`${ok ? 'PASS' : 'FAIL'}: pnpm dev ${ok ? 'names' : 'does NOT name'} ${what}.`)

console.log(formatAudit(verdict.audit, source))
report(verdict.databaseIsThisLanes, `this worktree's own database (${laneName()})`)
report(verdict.originIsThisLanes, `this worktree's own origin (${laneBaseUrl()})`)

process.exit(verdict.audit.ok && verdict.databaseIsThisLanes && verdict.originIsThisLanes ? 0 : 1)
