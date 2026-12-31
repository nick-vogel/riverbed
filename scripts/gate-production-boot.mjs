// Epic #77 / #135: the only seam in this repository that can observe a boot-time
// module resolution failure in the BUILT server.
//
// WHY THIS EXISTS
//
// Three of the four Payload v4 workarounds this epic removes fail at boot and
// nowhere else. In the failing case `tsc --noEmit` passes, `vitest run` passes, and
// `vite build` exits 0; the built server then dies on its first request with
// ERR_MODULE_NOT_FOUND, because Nitro copied a PARTIAL package into
// `.output/server/node_modules`. Every other signal this repository has is green in
// that case, so a removal experiment is unmeasurable until something boots the
// build and asks it for a page.
//
// ⚠ IT BOOTS `.output/server/index.mjs`, NOT `vite preview`, and that is the
// production entry point out of `.output/nitro.json` (preset node-server). The
// Dockerfile's CMD is the same line. `vite preview` is a dev preview server, it is
// explicitly not the container command, and it would grade a different program from
// the one that ships.
//
// ⚠ IT DOES NOT RUN THE BUILD. A build costs minutes and the proof costs seconds,
// so the build runs once, detached, and this gate re-runs against its output as
// often as an experiment needs. No build output is a REFUSAL, never a build.
//
// ⚠ EVERY LANE VALUE COMES FROM `lane.mjs`, AND THE PORT IS THE LOAD-BEARING ONE.
// The `riverbed-lane-port` plugin in `vite.config.ts` is `apply: 'serve'`, so it
// covers the dev server and nothing else. A preview or production server is outside
// its reach entirely: left alone it binds one default port in every worktree at
// once, and two lanes then grade each other's server. This gate derives the port
// the same way the dev server does, from the worktree directory.
//
// ⚠ `--s3` EXISTS BECAUSE THE S3 ADAPTER IS REGISTERED WITH
// `enabled: isCloudStorageEnabled`, which reads `S3_BUCKET`. A worktree with no
// bucket boots with the adapter INERT and never reaches the code that imports
// `@aws-sdk/*`, so a boot without this flag proves nothing about that import path.
// The values are dummies. No bucket is contacted and no upload is attempted; the
// question is module resolution, not object storage. It answered #85 on 2026-09-13:
// the three re-declared `@aws-sdk/*` dependencies are deleted, and this flag is now
// the regression check that the SDK still resolves without them.
//
// NOT IN CI, deliberately. It needs a full production build, and every pull request
// already pays three minutes for the one it has. The one part CI does run is the stop:
// `gate-clean-exit.mjs` needs no database, and runs beside that build.
//
// Usage, from this worktree, after `pnpm build`:
//
//   node scripts/gate-production-boot.mjs
//   node scripts/gate-production-boot.mjs --s3
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { get } from 'node:http'
import { join } from 'node:path'
import { brotliDecompressSync } from 'node:zlib'

import { describeStop, slowMailServer, stopAndTime, withSignalHandling } from './lib/clean-exit.mjs'
import { versionsCollectionForSlug } from './lib/collection-taxonomy.mjs'
import {
  describeHolder,
  laneBaseUrl,
  laneMongoUrl,
  laneName,
  lanePort,
  laneSmtpPort,
  portHolder,
  redact,
} from './lib/lane.mjs'
import { REPO_ROOT, runFromRepoRoot } from './lib/repo-root.mjs'

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

const refuse = (message) => {
  // The same label the lane refusals use, because this is the same class of stop:
  // a precondition the operator has to fix, not a verdict about the application.
  console.error(`gate-production-boot: REFUSING TO START — ${message}`)
  process.exit(1)
}

// Relative paths inside the built server resolve against the working directory
// (`staticDir` for uploads is the documented case), so the child is started from
// the repository root exactly as the container starts it from `/app`.
runFromRepoRoot()

// ⚠ AN UNRECOGNISED ARGUMENT IS A REFUSAL, not a shrug. `--S3` and `--s3=1` both
// mean "run the S3 experiment" to the person who typed them, and both would
// otherwise run the INERT path and print a green verdict for the other experiment.
// A silently wrong experiment is worse here than no experiment.
const args = process.argv.slice(2)
const unknown = args.filter((a) => a !== '--s3')
if (unknown.length) {
  refuse(`unknown argument(s): ${unknown.join(' ')}. The only flag is --s3.`)
}
const wantS3 = args.includes('--s3')

// --- the preconditions -------------------------------------------------------

const ENTRY = join(REPO_ROOT, '.output', 'server', 'index.mjs')
const port = lanePort()
const origin = laneBaseUrl()
const mongo = laneMongoUrl()

if (!existsSync(ENTRY)) {
  refuse(
    `there is no build to boot: ${ENTRY} does not exist.\n` +
      '  This gate never runs the build, so that an experiment can re-run the proof cheaply.\n' +
      `  Build it first:  MONGODB_URL=${mongo} pnpm build`,
  )
}

// A listener already on this lane's port is a refusal even when it belongs to this
// lane, which is where this check parts company with `assertPortFree()`. That
// helper answers "may this lane bind here", and this lane's own dev server is an
// acceptable answer for it. This gate does not merely want the port to be the
// lane's, it wants to BIND it, and a dev server holding it would either take the
// request or take the bind. Grading a dev server is the exact wrong verdict here:
// the dev server never loads `.output/server/node_modules`, so it is green in the
// failing case.
const holder = portHolder(port)
if (holder.state !== 'free') {
  refuse(
    `port ${port} belongs to lane ${laneName()}, and ${describeHolder(holder)} is already ` +
      'listening on it.\n' +
      '  Stop that server. This gate must bind the port itself, because a dev server on it ' +
      'would answer from source and never load the built output.',
  )
}

// ⚠ A BUILD OLDER THAN THE SOURCE IS A REFUSAL, and this is the failure that would
// hurt most in this epic. The whole method is "remove a workaround, build, boot":
// a forgotten rebuild means the gate boots the PREVIOUS experiment's output and
// reports it green, and the verdict written into the feedback document is then
// about code that was never built.
const newestSourceChange = () => {
  let newest = 0
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else newest = Math.max(newest, statSync(full).mtimeMs)
    }
  }
  walk(join(REPO_ROOT, 'src'))
  // The three root files a removal in this epic actually edits. `vite.config.ts`
  // carried the tslib workaround and the two package files carried the `@aws-sdk`
  // one, so a removal that touched none of these and none of `src/` cannot have
  // changed the build. Both workarounds are gone now; the staleness check is not,
  // because the next sweep on a later Payload version edits the same three files.
  for (const file of ['vite.config.ts', 'package.json', 'pnpm-lock.yaml']) {
    const full = join(REPO_ROOT, file)
    if (existsSync(full)) newest = Math.max(newest, statSync(full).mtimeMs)
  }
  return newest
}

const builtAt = statSync(ENTRY).mtimeMs
if (newestSourceChange() > builtAt) {
  refuse(
    'the build is older than the source it was built from, so it is the PREVIOUS experiment.\n' +
      `  Built:   ${new Date(builtAt).toISOString()}\n` +
      `  Rebuild: MONGODB_URL=${mongo} pnpm build`,
  )
}

// ⚠ THE DATABASE IS PROVEN REACHABLE BEFORE THE BOOT, and the reason is the
// gate's own verdict. A built server that cannot reach Mongo never answers, and
// "nothing answered within 90s" reads exactly like the ERR_MODULE_NOT_FOUND
// failure this gate exists to observe. This epic would then record a dead
// container daemon as "the workaround is still load-bearing".
//
// ⚠ THE FULL `requireLane()` PAIRING PROBE IS DELIBERATELY NOT USED HERE, which
// is the one place this gate parts company with the gate family. That probe exists
// because a script and a RUNNING server are two sources of truth about which lane
// is in play, and it proves they agree. This process is the server's PARENT: it
// derives the port and the database from one resolver and hands both to the child,
// so there is no second source to disagree with. It is the same argument
// `vite.config.ts` makes for not applying the all-or-none rule to the dev server.
const { MongoClient } = await import('mongodb')
const client = new MongoClient(mongo, { serverSelectionTimeoutMS: 5_000 })
try {
  await client.db().command({ ping: 1 })
} catch (err) {
  refuse(
    `cannot reach the database at ${redact(mongo)}: ${redact(err.message)}\n` +
      '  Start it:  docker compose -f docker-compose.dev.yml up -d\n' +
      '  Without it the built server never answers, which reads like a resolution failure.',
  )
} finally {
  await client.close().catch(() => {})
}

// --- the child's environment -------------------------------------------------

// The five S3 variables, and they are dummies. `src/lib/storage.ts` requires the
// four companions whenever `S3_BUCKET` is set, and `assertCloudStorageConfig()`
// throws at config build on a partial set, so a partial set would refuse the boot
// for a reason that has nothing to do with the question being asked. `S3_REGION`
// is deliberately absent: the config already defaults it to `auto`.
const DUMMY_S3 = {
  S3_BUCKET: 'riverbed-boot-gate',
  S3_ENDPOINT: 'http://127.0.0.1:9',
  S3_ACCESS_KEY_ID: 'boot-gate',
  S3_SECRET_ACCESS_KEY: 'boot-gate',
  S3_PUBLIC_URL: 'http://127.0.0.1:9',
}

// `PORT`, because that is what the node-server preset reads, and it is what the
// Dockerfile sets. `HOST` is deliberately left unset: Node then binds the dual
// stack, and `laneBaseUrl()` names `localhost`, which resolves to ::1 here.
//
// EVERY LANE-SCOPED VALUE OVERRULES THE INHERITED ENVIRONMENT, which is the
// opposite of the rule `scripts/dev.mjs` follows, and the difference is what each
// launcher starts. `pnpm dev` starts the server an operator asked for, so a named
// value is that operator's instruction. This gate starts a server it must then
// BIND, drive and grade, so a stale `PORT` or `APP_URL` in the shell would make it
// grade something other than the process it started. A value that is NOT
// lane-scoped keeps the inherited value and falls back only to boot the process at
// all.
const childEnv = {
  ...withSignalHandling(process.env),
  NODE_ENV: 'production',
  PORT: String(port),
  MONGODB_URL: mongo,
  // Better Auth compares a request's Origin against this, and the fallback in
  // `src/lib/auth.ts` names the MAIN CHECKOUT. `scripts/dev.mjs` fills it for the
  // dev server for the same reason.
  APP_URL: origin,
  // `src/lib/smtpPort.ts` refuses an unset port rather than falling back to the
  // main checkout's mailbox, so the value is required even though this gate sends
  // no mail. It is this lane's own port, so nothing can land in another lane's
  // mailbox if something does send.
  SMTP_PORT: String(laneSmtpPort()),
  // Not lane-scoped, and required only because the process refuses to start
  // without them. A named value wins.
  SMTP_HOST: process.env.SMTP_HOST || 'localhost',
  PAYLOAD_SECRET: process.env.PAYLOAD_SECRET || 'dev',
  BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET || 'dev',
  CRON_SECRET: process.env.CRON_SECRET || 'dev',
}

// ⚠ THE FLAG CONTROLS BOTH DIRECTIONS. Without this deletion an `S3_BUCKET`
// exported in the operator's shell reaches the child through `...process.env`, and
// the run WITHOUT the flag silently becomes the S3 experiment. The two experiments
// in this epic would then be the same experiment, run twice.
for (const name of Object.keys(DUMMY_S3)) delete childEnv[name]
if (wantS3) Object.assign(childEnv, DUMMY_S3)

// ANTI-VACUITY FOR THE FLAG, and it is a source assertion because the alternative
// is an upload. The adapter registers with `enabled: isCloudStorageEnabled`, and
// that constant is what decides whether the `@aws-sdk` import is ever reached. If
// the app ever switches to a different variable, this gate would keep setting
// `S3_BUCKET`, keep booting inert, and keep reporting a green that proves nothing.
// The one fact this assertion pins is the name of the trigger.
if (wantS3) {
  const storage = readFileSync(join(REPO_ROOT, 'src', 'lib', 'storage.ts'), 'utf8')
  assert(
    /isCloudStorageEnabled\s*=\s*Boolean\(process\.env\.S3_BUCKET\)/.test(storage),
    'the S3 adapter is still enabled by S3_BUCKET, so --s3 actually enables it',
  )
  // The companions the app demands, read from the app rather than restated here.
  const required = [...storage.matchAll(/'(S3_[A-Z_]+)'/g)].map((m) => m[1])
  const absent = required.filter((name) => !(name in DUMMY_S3))
  assert(
    absent.length === 0,
    `--s3 supplies every variable src/lib/storage.ts requires (missing: ${absent.join(', ') || 'none'})`,
  )
}

// This gate's own mail server, and not the lane's Mailpit: it is slow on purpose, so the
// stop at the end lands while a mail is being sent (riverbed#126).
const mail = await slowMailServer({ delayMs: 1_500 })
Object.assign(childEnv, {
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: String(mail.port),
  SMTP_USER: '',
  WAITLIST_NOTIFY_TO: 'operator@example.com',
})

// --- boot --------------------------------------------------------------------

// Capped by CHARACTERS, not by chunks. A stack trace arrives as one chunk or as
// forty depending on how the pipe breaks, so a chunk count is not a bound on
// anything a reader cares about.
const LOG_LIMIT = 200_000
let log = ''
const record = (chunk) => {
  log += String(chunk)
  if (log.length > LOG_LIMIT) log = log.slice(-LOG_LIMIT)
}

const server = spawn(process.execPath, [ENTRY], {
  cwd: REPO_ROOT,
  env: childEnv,
  stdio: ['ignore', 'pipe', 'pipe'],
})
server.stdout.on('data', record)
server.stderr.on('data', record)

let exited = null
server.on('exit', (code, signal) => {
  exited = { code, signal }
})

const stop = async () => {
  if (exited || server.killed) return
  server.kill('SIGTERM')
  for (let i = 0; i < 50 && !exited; i++) await new Promise((r) => setTimeout(r, 100))
  if (!exited) server.kill('SIGKILL')
}

// Ctrl-C has to reach the CHILD, exactly as it does in `scripts/dev.mjs`. Without
// this the built server survives the interrupt, keeps this lane's port, and the
// next run refuses on the port check for a reason the operator did not cause.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.kill(signal)
    process.exit(130)
  })
}

// The captured output is the whole value of this gate on a red run:
// ERR_MODULE_NOT_FOUND names the package and the subpath that failed to resolve,
// and nothing else in the run says which workaround was load-bearing.
const dumpLog = () => {
  const text = log
  if (!text.trim()) return
  console.error('--- built server output ---')
  console.error(text.trimEnd())
  console.error('--- end built server output ---')
}

const BOOT_TIMEOUT_MS = 90_000

const waitForBoot = async () => {
  const deadline = Date.now() + BOOT_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (exited)
      return { ok: false, why: `the server exited (code ${exited.code}, signal ${exited.signal})` }
    try {
      await fetch(origin, { redirect: 'manual' })
      return { ok: true }
    } catch {
      await new Promise((r) => setTimeout(r, 250))
    }
  }
  return { ok: false, why: `nothing answered ${origin} within ${BOOT_TIMEOUT_MS / 1000}s` }
}

const probe = async (path) => {
  try {
    const res = await fetch(`${origin}${path}`)
    // The body is always read, for two reasons. An unread body keeps the socket
    // open and the process alive past the kill, and the body is half the evidence:
    // a status alone cannot tell a rendered page from an error page.
    return { status: res.status, body: await res.text() }
  } catch (err) {
    return { status: `no response (${err.message})`, body: '' }
  }
}

/** Did the application render this, rather than the server failing to? */
const rendered = ({ body }) => /<!DOCTYPE html/i.test(body) || /<html/i.test(body)

console.log(
  `lane ${laneName()}: booting ${ENTRY} on ${origin}${wantS3 ? ' with the S3 adapter enabled' : ''}`,
)

const booted = await waitForBoot()
if (!booted.ok) {
  console.error(`FAIL: the built server never served ${origin} — ${booted.why}`)
  dumpLog()
  await stop()
  process.exit(1)
}

// The two requests the acceptance names. A boot-time resolution failure surfaces
// as a 500 on the FIRST request rather than as a dead process, so each assertion is
// on the status AND on the body: the server has to answer, and the answer has to be
// a page the application rendered.
//
// ⚠ THE ROOT IS ASSERTED AS "NOT A SERVER ERROR", NOT AS 200, and the reason is
// content rather than code. `/` loads the marketing page whose slug is `home` and
// throws `notFound()` when it is missing, so an unseeded lane answers 404 from a
// fully working application. Asserting 200 would make this gate depend on seeded
// content, which is the trap CLAUDE.md records for the reader suite, and it would
// fail every fresh worktree for a reason that has nothing to do with the build.
const root = await probe('/')
assert(
  typeof root.status === 'number' && root.status < 500,
  `the application root answers without a server error (got ${root.status})`,
)
assert(rendered(root), 'the application root returns a rendered page')

// `/admin` redirects an anonymous visitor to the login screen, and `fetch` follows
// it, so 200 IS the expected end state here; the admin panel needs no seeded
// content. It is asserted separately because it loads the Payload UI bundle, which
// the application root does not, so the two cover different halves of the module
// graph.
const admin = await probe('/admin')
assert(admin.status === 200, `the admin panel answers 200 (got ${admin.status})`)
assert(rendered(admin), 'the admin panel returns a rendered page')

// --- the Brotli copies (riverbed#109) ----------------------------------------
//
// `compressPublicAssets` in `vite.config.ts` writes a `.br` file beside each public
// text file, and the server sends it to a client that accepts Brotli. If the option
// stops working, the build still exits 0 and every page still renders, only larger.
// So the check is on the bytes this server sends, not on the config.
//
// `node:http` and not `fetch`: `fetch` decodes the body and hides its size.
//
// It never rejects. A throw here would end this process and leave the built server
// running on the lane's port.
const rawGet = (path, acceptEncoding) =>
  new Promise((resolve) => {
    const failed = (err) => resolve({ status: `no response (${err.message})`, headers: {}, body: Buffer.alloc(0) })
    const req = get(`${origin}${path}`, { headers: { 'accept-encoding': acceptEncoding } }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
      res.on('error', failed)
    })
    req.on('error', failed)
  })

const decoded = (body) => {
  try {
    return brotliDecompressSync(body)
  } catch {
    return Buffer.alloc(0)
  }
}

// The largest file of each kind, because a file under 1,024 bytes gets no copy.
const ASSETS = join(REPO_ROOT, '.output', 'public', 'assets')
const assetNames = existsSync(ASSETS) ? readdirSync(ASSETS) : []
const largest = (ext) =>
  assetNames
    .filter((name) => name.endsWith(ext))
    .sort((a, b) => statSync(join(ASSETS, b)).size - statSync(join(ASSETS, a)).size)[0]

for (const [ext, type] of [
  ['.js', /^text\/javascript/],
  ['.css', /^text\/css/],
]) {
  const name = largest(ext)
  assert(name !== undefined, `the build has a ${ext} file to ask for`)
  if (name === undefined) continue
  const plain = readFileSync(join(ASSETS, name))

  // What Chrome sends.
  const br = await rawGet(`/assets/${name}`, 'gzip, deflate, br, zstd')
  assert(
    br.status === 200 && br.headers['content-encoding'] === 'br',
    `${name} arrives as Brotli in a browser (got ${br.status}, ${br.headers['content-encoding'] ?? 'no encoding'})`,
  )
  assert(
    br.body.length < plain.length && decoded(br.body).equals(plain),
    `its Brotli copy is smaller and decodes to the same file (${br.body.length} of ${plain.length} bytes)`,
  )
  assert(type.test(br.headers['content-type'] ?? ''), `it keeps its type (got ${br.headers['content-type']})`)
  assert(
    /immutable/.test(br.headers['cache-control'] ?? ''),
    `it keeps the long cache header (got ${br.headers['cache-control']})`,
  )

  // A shared cache that stored one answer must not give it to the other client.
  const gzipOnly = await rawGet(`/assets/${name}`, 'gzip')
  assert(
    gzipOnly.headers['content-encoding'] === undefined && gzipOnly.body.equals(plain),
    `a client without Brotli gets the plain file (got ${gzipOnly.headers['content-encoding'] ?? 'no encoding'})`,
  )
  for (const [who, res] of [['Brotli', br], ['plain', gzipOnly]]) {
    assert(
      /accept-encoding/i.test(res.headers.vary ?? ''),
      `the ${who} answer says Vary: Accept-Encoding (got ${res.headers.vary ?? 'none'})`,
    )
  }
}

// --- the stop (riverbed#126) -------------------------------------------------
//
// A signup, then SIGTERM while its two mails are being sent. Nothing sends them again, so
// the server has to finish them. Then it has to end by itself: the requests above opened
// the database, and its sockets used to keep the process alive until Docker killed it.
//
// The signup also proves that the two halves share one list. The build bundles
// `src/lib/runningWork.ts` more than once, and only a real build shows that.
const signup = `gate-waitlist-stop-${Date.now()}@example.com`
// An address of its own, so that repeated runs do not spend one hourly allowance.
const visitorIp = `198.18.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}`
const joined = await fetch(`${origin}/app-waitlist`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-forwarded-for': visitorIp },
  body: JSON.stringify({ email: signup, sourcePage: '/' }),
}).then((res) => res.status, (err) => err.message)
assert(joined === 200, `a waitlist signup is accepted (got ${joined})`)
for (let i = 0; i < 100 && mail.counts.started === 0; i++) await new Promise((r) => setTimeout(r, 50))
assert(
  mail.counts.started === 1 && mail.counts.delivered === 0,
  `the stop comes while the first mail is being sent (${mail.counts.started} started, ${mail.counts.delivered} delivered)`,
)

const stopped = await stopAndTime(server)
const afterMail = Math.round(performance.now() - mail.counts.lastAt)
assert(mail.counts.delivered === 2, `the stopping server still sends both mails (${mail.counts.delivered} of 2)`)
assert(stopped.signal === null && stopped.code === 0, `it then ends by itself with code 0 (${describeStop(stopped)})`)
assert(afterMail < 2_000, `it ends in under 2 seconds after the last mail (${afterMail}ms)`)
mail.close()

const cleaner = new MongoClient(mongo)
const row = await cleaner.db().collection('waitlists').findOneAndDelete({ email: signup })
if (row) await cleaner.db().collection(versionsCollectionForSlug('waitlist')).deleteMany({ parent: row._id })
await cleaner.db().collection('waitlistLimits').deleteOne({ ip: visitorIp })
await cleaner.close()

if (failures) dumpLog()
await stop()

console.log(failures ? `\n${failures} failure(s)` : '\nall assertions passed')
process.exit(failures ? 1 : 0)
