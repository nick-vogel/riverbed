// Repro for pre-PR review 4, Finding 1 (tests-state-a-rule).
//
// Proves two things against the current tree:
//   1. The live CI failure fixed in 271e6cd (`TypeError: fetch failed` /
//      `UND_ERR_SOCKET: other side closed`) is locally reproducible in ~1s
//      against a plain `node:http` server when a synchronous child (`spawnSync`)
//      blocks the event loop past the server's idle keep-alive close, whereas
//      an async `spawn` (`runToExit`) lets undici observe the close and succeeds.
//   2. No unit test under `scripts/` currently exercises that keep-alive
//      survival rule (so reverting `runToExit` to `spawnSync` passes locally
//      and on every <6s CI run).
//
// Exit 1 while Finding 1 is open; exit 0 once a unit test under `scripts/lib/`
// covers the idle keep-alive socket-close behaviour across an async child run.
import { spawn, spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'

const REPO_ROOT = process.cwd()

// --- Part 1: prove the mechanism locally in ~1s ------------------------------

const serverScript = `
import { createServer } from 'node:http'
const server = createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json', 'Keep-Alive': 'timeout=30' })
  res.end(JSON.stringify({ ok: true }))
})
server.on('connection', (socket) => {
  setTimeout(() => socket.end(), 350)
})
server.listen(0, '::1', () => {
  process.stdout.write(JSON.stringify({ port: server.address().port }) + '\\n')
})
`

const runToExit = (args) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (d) => (output += d))
    child.stderr.on('data', (d) => (output += d))
    child.on('error', reject)
    child.on('close', (status) => resolve({ status, output }))
  })

const srv = spawn(process.execPath, ['--input-type=module', '-e', serverScript], {
  stdio: ['ignore', 'pipe', 'inherit'],
})
const { port } = await new Promise((resolve, reject) => {
  srv.once('error', reject)
  srv.stdout.once('data', (d) => resolve(JSON.parse(d.toString().trim())))
})
const url = `http://localhost:${port}/api/marketing-pages`

let syncCauseCode = null
let asyncStatus = null
try {
  // Establish a reused keep-alive connection, then block the event loop past the server's close.
  for (let i = 0; i < 2; i++) {
    const r = await fetch(url)
    await r.json()
  }
  spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 650)'])
  try {
    const r = await fetch(url)
    await r.json()
  } catch (err) {
    syncCauseCode = `${err.cause?.code}: ${err.cause?.message}`
  }

  // Same sequence with async `spawn` (`runToExit`) keeping the event loop alive.
  for (let i = 0; i < 2; i++) {
    const r = await fetch(url)
    await r.json()
  }
  await runToExit(['-e', 'setTimeout(() => {}, 650)'])
  const r = await fetch(url)
  await r.json()
  asyncStatus = r.status
} finally {
  srv.kill()
}

console.log(`mechanism proof: spawnSync -> ${syncCauseCode ?? 'unexpectedly succeeded'}`)
console.log(`mechanism proof: runToExit -> HTTP ${asyncStatus}`)

if (!syncCauseCode?.includes('UND_ERR_SOCKET') || asyncStatus !== 200) {
  console.error('FAIL: could not reproduce the idle keep-alive failure mechanism')
  process.exit(1)
}

// --- Part 2: check whether any unit test under scripts/lib/ covers this ------

const libDir = join(REPO_ROOT, 'scripts', 'lib')
const testFiles = readdirSync(libDir).filter((f) => f.endsWith('.test.mjs'))
const covering = testFiles.filter((f) => {
  const src = readFileSync(join(libDir, f), 'utf8')
  return /runToExit/.test(src) && /Keep-Alive|keepAlive|other side closed|UND_ERR_SOCKET/i.test(src)
})

if (covering.length === 0) {
  console.error(
    'FAIL: no unit test under scripts/lib/*.test.mjs covers runToExit surviving a server-closed idle keep-alive socket',
  )
  process.exit(1)
}

console.log(`ok: keep-alive regression test found in ${covering.join(', ')}`)
