// riverbed#126: the BUILT server ends by itself when it is told to stop.
//
// The open database sockets used to keep the process alive after Nitro had closed the
// port, until Docker killed it after 10 seconds. Nothing in the app looks wrong then,
// and the only sign is a slow release.
//
// ⚠ IT NEEDS NO DATABASE, so CI can run it in the `build` job, right after the build.
// `silentListener` stands in for Mongo: the driver connects, waits for an answer, and
// holds its socket, which is all that this fault needs.
//
// It does not prove that running work is finished first. `gate-production-boot.mjs` does,
// with a real database and with mail being sent.
//
// Usage, after `pnpm build`:  node scripts/gate-clean-exit.mjs
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { get } from 'node:http'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { describeStop, silentListener, stopAndTime, withSignalHandling } from './lib/clean-exit.mjs'
import { describeHolder, laneBaseUrl, lanePort, portHolder } from './lib/lane.mjs'
import { REPO_ROOT, runFromRepoRoot } from './lib/repo-root.mjs'

runFromRepoRoot()

const ENTRY = join(REPO_ROOT, '.output', 'server', 'index.mjs')
const origin = laneBaseUrl()
const refuse = (why) => {
  console.error(`gate-clean-exit: REFUSING TO START: ${why}`)
  process.exit(1)
}
if (!existsSync(ENTRY)) refuse(`${ENTRY} does not exist. Run \`pnpm build\` first.`)
const holder = portHolder(lanePort())
if (holder.state !== 'free') refuse(`${describeHolder(holder)} is already listening on port ${lanePort()}.`)

let failures = 0
const assert = (cond, m) => {
  if (!cond) failures += 1
  console[cond ? 'log' : 'error'](`${cond ? 'ok' : 'FAIL'}: ${m}`)
}

const database = await silentListener()
const server = spawn(process.execPath, [ENTRY], {
  cwd: REPO_ROOT,
  env: {
    ...withSignalHandling(process.env),
    NODE_ENV: 'production',
    PORT: String(lanePort()),
    MONGODB_URL: `mongodb://127.0.0.1:${database.port}/clean-exit`,
    APP_URL: origin,
    PAYLOAD_SECRET: 'gate',
    BETTER_AUTH_SECRET: 'gate',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let log = ''
for (const stream of [server.stdout, server.stderr]) stream.on('data', (chunk) => (log += chunk))
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.kill('SIGKILL')
    process.exit(130)
  })
}

const waitFor = async (ready) => {
  for (const end = Date.now() + 30_000; Date.now() < end && server.exitCode === null; await sleep(50)) {
    if (await ready()) return true
  }
  return false
}

const up = await waitFor(() => fetch(`${origin}/robots.txt`).then((res) => res.text(), () => ''))
assert(up, 'the built server answers')

// The health check opens the database. The visitor then leaves, so no request is open and
// the database socket alone keeps the process alive.
const visitor = get(`${origin}/api/health`, { agent: false }).on('error', () => {})
assert(await waitFor(() => database.open() > 0), 'the server opened a database socket')
visitor.destroy()
await sleep(200)
assert(database.open() > 0, `it still holds ${database.open()} when it is told to stop`)

const stop = await stopAndTime(server)
assert(stop.signal === null && stop.code === 0, `it ends by itself with code 0 (${describeStop(stop)})`)
assert(stop.ms < 2_000, `it ends in under 2 seconds (${describeStop(stop)})`)
database.close()

if (failures) console.error(`--- built server output ---\n${log.trimEnd()}\n--- end ---`)
console.log(failures ? `\ngate-clean-exit: ${failures} failure(s)` : '\ngate-clean-exit: all assertions passed')
process.exit(failures ? 1 : 0)
