import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const REPO = process.cwd()
const { gateArgv } = await import(join(REPO, 'scripts/lib/gate-launch.mjs'))

const root = mkdtempSync(join(tmpdir(), 'repro-r3-f1-'))
const noSops = mkdtempSync(join(tmpdir(), 'repro-r3-f1-nosops-'))
let failed = 0

try {
  mkdirSync(join(root, 'scripts', 'lib'), { recursive: true })
  for (const f of [
    'run-gates.mjs',
    'with-env.mjs',
    'lib/run-gates.mjs',
    'lib/gate-launch.mjs',
    'lib/repo-root.mjs',
    'lib/with-env.mjs',
    'lib/local-env.mjs',
    'lib/shell-quote.mjs',
    'lib/run-child.mjs',
  ]) {
    cpSync(join(REPO, 'scripts', f), join(root, 'scripts', f))
  }
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'riverbed', type: 'module' }))
  writeFileSync(join(root, '.env.example'), 'FOO=bar\n')
  writeFileSync(
    join(root, 'scripts', 'gate-poll.mjs'),
    `import { writeFileSync } from 'node:fs'\nwriteFileSync('poll-ran.txt', 'yes')\nconsole.log('poll ok')\n`,
  )
  writeFileSync(join(root, 'scripts', 'gate-dot.mjs'), 'process.exit(1)\n')
  writeFileSync(join(root, 'scripts', 'gate-c-limits.mjs'), '')

  const env = { ...process.env, FOO: 'ok', SOPS_ENV_DIR: noSops }
  const badSeconds = ['dot', 'Gate-dot', 'gate_dot', 'scripts/with-env', './dot', 'other.js']

  for (const second of badSeconds) {
    rmSync(join(root, 'poll-ran.txt'), { force: true })
    const run = spawnSync(process.execPath, [join(root, 'scripts', 'with-env.mjs'), 'gate', 'gate-poll', second], {
      cwd: root,
      env,
      encoding: 'utf8',
    })
    const ranPoll = existsSync(join(root, 'poll-ran.txt'))
    if (run.status === 0 || ranPoll) {
      console.error(
        `WRONG: ["gate-poll", ${JSON.stringify(second)}] exited ${run.status} (ran gate-poll: ${ranPoll}) instead of refusing before anything ran`,
      )
      failed += 1
    } else {
      console.log(`ok: ["gate-poll", ${JSON.stringify(second)}] refused with exit ${run.status}`)
    }
  }

  for (const kept of [['gate-c-limits', 'verify-persist'], ['gate-poll', '--case=gate-dot']]) {
    const argv = gateArgv({ root, execPath: process.execPath, argv: kept })
    if (argv[1] !== join(root, 'scripts', `${kept[0]}.mjs`) || argv[2] !== kept[1]) {
      console.error(`WRONG: single-gate arg ${JSON.stringify(kept)} was not preserved: ${JSON.stringify(argv)}`)
      failed += 1
    } else {
      console.log(`ok: preserved single-gate arg ${JSON.stringify(kept)}`)
    }
  }
} finally {
  rmSync(root, { recursive: true, force: true })
  rmSync(noSops, { recursive: true, force: true })
}

process.exit(failed === 0 ? 0 : 1)
