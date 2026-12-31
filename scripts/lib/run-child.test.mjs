import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { runToExit } from './run-child.mjs'
import { codeOf } from './source-scan.mjs'

// eng-pipeline#53. Every launcher that runs one child (the env wrapper, the dev
// launcher) hands its exit status back to pnpm, and passes Ctrl-C on. A launcher
// that reports 0 when its gate or test run was interrupted tells pnpm, and any
// script chained after it, that the run passed.

const RUN_CHILD = join(import.meta.dirname, 'run-child.mjs')

/** A launcher script that runs `command args` through runChild. */
function launcher(command, args) {
  const dir = mkdtempSync(join(tmpdir(), 'run-child-'))
  const file = join(dir, 'launch.mjs')
  writeFileSync(
    file,
    `import { runChild } from ${JSON.stringify(RUN_CHILD)}\n` +
      `runChild({ command: ${JSON.stringify(command)}, args: ${JSON.stringify(args)}, cwd: ${JSON.stringify(dir)}, env: process.env, name: 'test' })\n`,
  )
  return file
}

describe('runChild', () => {
  it("exits with the child's exit code", () => {
    const run = spawnSync(process.execPath, [launcher('/bin/sh', ['-c', 'exit 7'])])
    expect(run.status).toBe(7)
  })

  // The bug this replaces: the launcher's own SIGINT listener was still attached
  // when it re-raised the signal on itself, so the re-raise was caught and the
  // process exited 0.
  it('dies of the same signal when the child is interrupted', async () => {
    const file = launcher('/bin/sh', ['-c', 'echo ready; exec sleep 30'])
    const child = spawn(process.execPath, [file], { stdio: ['ignore', 'pipe', 'ignore'] })
    // The child's own line means the launcher is forwarding by now. A signal sent
    // any earlier kills the launcher by default, which looks like a pass.
    await once(child.stdout, 'data')
    child.kill('SIGINT')
    const [code, signal] = await once(child, 'close')
    expect({ code, signal }).toEqual({ code: null, signal: 'SIGINT' })
  })

  // The signal can come before `spawn` has returned to the launcher: the child is a
  // process of its own by then. This holds the launcher in that gap for 300 ms.
  it('passes on a signal that comes while the child is still being started', async () => {
    const file = launcher('/bin/sh', ['-c', 'echo ready; exec sleep 30'])
    const slowSpawn = join(mkdtempSync(join(tmpdir(), 'run-child-slow-')), 'slow-spawn.mjs')
    writeFileSync(
      slowSpawn,
      `import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
const { spawn } = childProcess
childProcess.spawn = (...args) => {
  const child = spawn(...args)
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300)
  return child
}
syncBuiltinESMExports()
`,
    )
    const child = spawn(process.execPath, ['--import', slowSpawn, file], { stdio: ['ignore', 'pipe', 'ignore'] })
    await once(child.stdout, 'data')
    child.kill('SIGINT')
    const [code, signal] = await once(child, 'close')
    expect({ code, signal }).toEqual({ code: null, signal: 'SIGINT' })
  })

  it('exits 1 and names the command when it cannot start', () => {
    const run = spawnSync(process.execPath, [launcher('/no/such/command', [])], { encoding: 'utf8' })
    expect(run.status).toBe(1)
    expect(run.stderr).toMatch(/test: could not run \/no\/such\/command \(ENOENT\)/)
  })

  // Node reports ENOENT later, as an 'error' event, but throws any other spawn
  // error at once. A file on PATH (Nick's has /opt/homebrew/bin/mongod) makes
  // the lookup of a missing command fail with ENOTDIR, which used to escape as a
  // stack trace instead of this one line.
  it('exits 1 and names the command when the PATH lookup fails with ENOTDIR', () => {
    const fileOnPath = join(mkdtempSync(join(tmpdir(), 'run-child-path-')), 'not-a-dir')
    writeFileSync(fileOnPath, '')
    const run = spawnSync(process.execPath, [launcher('no-such-command', [])], {
      encoding: 'utf8',
      env: { PATH: fileOnPath },
    })
    expect(run.stderr).toMatch(/test: could not run no-such-command \(ENOTDIR\)/)
    expect(run.status).toBe(1)
  })
})

// A server in a process of its own, because the failure needs one that keeps running
// while this process is stopped. `/hang-up` closes every connection but the asker's.
const SERVER = `
import { createServer } from 'node:http'
const sockets = new Set()
const server = createServer((req, res) => {
  if (req.url === '/hang-up') for (const s of sockets) if (s !== req.socket) s.end()
  res.end('ok')
})
server.on('connection', (s) => sockets.add(s))
server.listen(0, '127.0.0.1', () => console.log(server.address().port))
`

/** Has the server hang up on everyone else, then stays up long enough for that to arrive. */
const HANG_UP = `
const res = await fetch(process.argv[1] + '/hang-up')
await res.text()
setTimeout(() => {}, 200)
`

describe('runToExit', () => {
  let server
  const pathBefore = process.env.PATH
  afterEach(() => {
    server?.kill()
    server = undefined
    process.env.PATH = pathBefore
  })

  // CI run 52808966566: `gate-content-restore.mjs` ran its child with `spawnSync` for 6.31s,
  // the app server closed the idle connection meanwhile, and the next read failed with
  // `UND_ERR_SOCKET: other side closed`.
  it('leaves the next request working when the server hangs up during the run', async () => {
    server = spawn(process.execPath, ['--input-type=module', '-e', SERVER], { stdio: ['ignore', 'pipe', 'inherit'] })
    const [port] = await once(server.stdout, 'data')
    const url = `http://127.0.0.1:${String(port).trim()}`
    // Twice: after one request the connection is not yet back in the pool, and this
    // test then passes on `spawnSync` too.
    for (let i = 0; i < 2; i++) await (await fetch(url)).text()

    const run = await runToExit(process.execPath, ['--input-type=module', '-e', HANG_UP, url])
    expect(run).toMatchObject({ status: 0, output: '' })

    const next = await fetch(url).catch((error) => error.cause)
    expect(next).toMatchObject({ status: 200 })
  })

  it("resolves with the child's exit code and what it wrote to each stream", async () => {
    const run = await runToExit('/bin/sh', ['-c', 'echo out; sleep 0.1; echo err >&2; exit 7'])
    expect(run).toEqual({ status: 7, stdout: 'out\n', stderr: 'err\n', output: 'out\nerr\n' })
  })

  it("writes to the caller's own streams when they are inherited", () => {
    const script = `import { runToExit } from ${JSON.stringify(RUN_CHILD)}
const run = await runToExit('/bin/sh', ['-c', 'echo out; echo err >&2; exit 7'], { stdio: 'inherit' })
process.exit(run.status)`
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' })
    expect(run).toMatchObject({ status: 7, stdout: 'out\n', stderr: 'err\n' })
  })

  it('resolves with a null status when a signal ends the child, so it never reads as a pass', async () => {
    const run = await runToExit('/bin/sh', ['-c', 'kill -9 $$'])
    expect(run.status).toBe(null)
  })

  it('rejects when the command does not exist', async () => {
    await expect(runToExit('/no/such/command', [])).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('rejects when the PATH lookup fails with ENOTDIR', async () => {
    const fileOnPath = join(mkdtempSync(join(tmpdir(), 'run-child-path-')), 'not-a-dir')
    writeFileSync(fileOnPath, '')
    process.env.PATH = fileOnPath
    await expect(runToExit('no-such-command', [])).rejects.toMatchObject({ code: 'ENOTDIR' })
  })
})

const BLOCKING_SPAWN = /(?<![.\w$])(spawnSync|execSync|execFileSync)\s*\(/
const HTTP_REQUEST = /(?<![.\w$])(fetch|api|health|adminLogin|pageResponse)\s*\(/
const REQUEST_AFTER_SPAWN = new RegExp(`${BLOCKING_SPAWN.source}[\\s\\S]*${HTTP_REQUEST.source}`)
const SYNC_AFTER_LAST_REQUEST = new Set(['gate-outbox-doc.mjs'])

const blocksInHttpScript = (source) => {
  const code = codeOf(source)
  return BLOCKING_SPAWN.test(code) && HTTP_REQUEST.test(code)
}

const requestsAfterBlockingChild = (source) => REQUEST_AFTER_SPAWN.test(codeOf(source))

describe('a script that sends requests after running a child', () => {
  const SCRIPTS_DIR = join(import.meta.dirname, '..')

  it.each([
    ["spawnSync('node', [])\nawait health(url)", true],
    ["execSync('node seed.mjs')\ndoc = await api('GET', '/pages')", true],
    ["const read = () => fetch(url)\nspawnSync('node', [])\nawait read()", true],
    ["for (const g of gates) {\n  await fetch(url)\n  spawnSync('node', [g])\n}", true],
    ["await runToExit('node', [])\nawait fetch(url)", false],
    ["spawnSync('node', [])\nconsole.log('no http here')", false],
  ])('flags a script that both spawns synchronously and makes HTTP requests: %j', (source, expected) => {
    expect(blocksInHttpScript(source)).toBe(expected)
  })

  it('never blocks on that child', () => {
    const blocking = readdirSync(SCRIPTS_DIR)
      .filter((f) => f.endsWith('.mjs'))
      .filter((f) => !SYNC_AFTER_LAST_REQUEST.has(f))
      .filter((f) => blocksInHttpScript(readFileSync(join(SCRIPTS_DIR, f), 'utf8')))
    expect(blocking, 'use runToExit from lib/run-child.mjs').toEqual([])
  })

  it('keeps the one exempted script free of HTTP calls after its sync spawn', () => {
    for (const file of SYNC_AFTER_LAST_REQUEST) {
      const source = readFileSync(join(SCRIPTS_DIR, file), 'utf8')
      expect(blocksInHttpScript(source), `${file} no longer needs an exemption`).toBe(true)
      expect(requestsAfterBlockingChild(source), `${file} now makes requests after a sync spawn`).toBe(false)
    }
  })
})
