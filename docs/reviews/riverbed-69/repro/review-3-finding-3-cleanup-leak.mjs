import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const REPO = process.cwd()
const { runGates } = await import(join(REPO, 'scripts/lib/run-gates.mjs'))

const root = mkdtempSync(join(tmpdir(), 'repro-r3-f3-'))
const logDir = mkdtempSync(join(tmpdir(), 'repro-r3-f3-logs-'))
const gateFile = join(root, 'gate-ok.mjs')
writeFileSync(gateFile, 'console.log("ok")\n')

const countFds = () => (existsSync('/dev/fd') ? readdirSync('/dev/fd').length : null)
let failed = 0

async function check(label, fn, { checkFd = false } = {}) {
  const beforeInt = process.listenerCount('SIGINT')
  const beforeTerm = process.listenerCount('SIGTERM')
  const beforeFd = checkFd ? countFds() : null
  let threw = false
  try {
    await fn()
  } catch {
    threw = true
  }
  const afterInt = process.listenerCount('SIGINT')
  const afterTerm = process.listenerCount('SIGTERM')
  const afterFd = checkFd ? countFds() : null
  if (!threw) {
    console.error(`WRONG: ${label} did not throw`)
    failed += 1
    return
  }
  const leakedListeners = afterInt !== beforeInt || afterTerm !== beforeTerm
  const leakedFd = beforeFd !== null && afterFd !== null && afterFd > beforeFd
  if (leakedListeners || leakedFd) {
    console.error(
      `WRONG: ${label} leaked resources (SIGINT ${beforeInt}->${afterInt}, SIGTERM ${beforeTerm}->${afterTerm}${checkFd ? `, fds ${beforeFd}->${afterFd}` : ''})`,
    )
    failed += 1
  } else {
    console.log(`ok: ${label} cleaned up listeners${checkFd ? ' and fd' : ''}`)
  }
}

try {
  await check('openSync throw (missing logDir)', () =>
    runGates({ files: [gateFile], logDir: join(root, 'no-such-dir'), cwd: root }),
  )
  await check(
    'sync spawn throw (NUL byte in env)',
    () => runGates({ files: [gateFile], logDir, cwd: root, env: { ...process.env, BAD: 'a\0b' } }),
    { checkFd: true },
  )
  await check('print throw', () =>
    runGates({
      files: [gateFile],
      logDir,
      cwd: root,
      print: () => {
        throw new Error('print failed')
      },
    }),
  )
} finally {
  rmSync(root, { recursive: true, force: true })
  rmSync(logDir, { recursive: true, force: true })
}

process.exit(failed === 0 ? 0 : 1)
