// Repro for pre-PR review 4, Finding 2 (whole-surface-of-a-change).
//
// Proves two things:
//   1. Against a local `node:http` server that closes idle keep-alive sockets
//      while a child runs:
//      - `scripts/gate-reader-suite.mjs`'s pattern (`fetch` -> `spawnSync` ->
//        `health()`) misreports `0` (`SERVER UNHEALTHY AT FAILURE`) even though
//        the server answers HTTP 200 immediately afterwards.
//      - `scripts/gate-analytics.mjs`'s pattern (`fetch` -> `spawnSync` ->
//        `await fixture.listen(...)` -> `fetch()`) still fails with
//        `UND_ERR_SOCKET: other side closed`.
//   2. All three sibling scripts (`scripts/gate-reader-suite.mjs`,
//      `scripts/gate-analytics.mjs`, `scripts/gate-features.mjs`) still call
//      synchronous child execution (`spawnSync` / `execSync`) between HTTP
//      `fetch()` calls to the app server.
//
// Exit 1 while any of the three sibling scripts still uses sync child calls;
// exit 0 once all three use async spawning.
import { spawn, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'

const REPO_ROOT = process.cwd()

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

const srv = spawn(process.execPath, ['--input-type=module', '-e', serverScript], {
  stdio: ['ignore', 'pipe', 'inherit'],
})
const { port } = await new Promise((resolve, reject) => {
  srv.once('error', reject)
  srv.stdout.once('data', (d) => resolve(JSON.parse(d.toString().trim())))
})
const url = `http://localhost:${port}/reader`

const health = async (u) => {
  try {
    const res = await fetch(u, { redirect: 'manual' })
    return res.status
  } catch {
    return 0
  }
}

let readerSuiteAfterSync = null
let readerSuiteImmediateRetry = null
let analyticsCause = null

try {
  // Pattern 1: gate-reader-suite.mjs (preflight + requireLane -> spawnSync -> health)
  await health(url)
  await health(url)
  spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 650)'])
  readerSuiteAfterSync = await health(url)
  readerSuiteImmediateRetry = await health(url)

  // Pattern 2: gate-analytics.mjs (requireLane -> spawnSync -> await fixture.listen -> fetch POST)
  await (await fetch(url)).text()
  await (await fetch(url)).text()
  spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 650)'])
  const fixture = createServer((_req, res) => res.end('ok'))
  await new Promise((resolve, reject) => {
    fixture.once('error', reject)
    fixture.listen(0, '127.0.0.1', resolve)
  })
  try {
    await fetch(url, { method: 'POST', body: '{}' })
  } catch (err) {
    analyticsCause = `${err.cause?.code}: ${err.cause?.message}`
  }
  fixture.close()
} finally {
  srv.kill()
}

console.log(
  `gate-reader-suite pattern: health() after spawnSync = ${readerSuiteAfterSync}, immediate retry = ${readerSuiteImmediateRetry}`,
)
console.log(`gate-analytics pattern: fetch() after spawnSync + fixture.listen = ${analyticsCause ?? 'unexpectedly ok'}`)

if (readerSuiteAfterSync !== 0 || readerSuiteImmediateRetry !== 200 || !analyticsCause?.includes('UND_ERR_SOCKET')) {
  console.error('FAIL: could not reproduce sibling failure patterns')
  process.exit(1)
}

// Check the three sibling files for remaining sync child spawns.
const SIBLINGS = [
  'scripts/gate-reader-suite.mjs',
  'scripts/gate-analytics.mjs',
  'scripts/gate-features.mjs',
]

const codeOf = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((l) => !l.trim().startsWith('//'))
    .join('\n')

const offenders = SIBLINGS.filter((rel) => {
  const code = codeOf(readFileSync(join(REPO_ROOT, rel), 'utf8'))
  return /\b(spawnSync|execSync|execFileSync)\s*\(/.test(code)
})

if (offenders.length > 0) {
  console.error(`FAIL: sibling scripts still use synchronous child execution between fetches: ${offenders.join(', ')}`)
  process.exit(1)
}

console.log('ok: all three sibling scripts avoid synchronous child execution between fetches')
