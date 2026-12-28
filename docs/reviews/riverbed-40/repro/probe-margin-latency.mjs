// riverbed#40 adversarial pass, break 1: `gate-probe.mjs` is now in the required CI
// check, and its "real margin" assertion turns red when every request gets slower by
// the same amount, with the app unchanged.
//
// It puts a proxy in front of this lane's server that adds DELAY_MS to EVERY request,
// then runs the real gate through it. Start this lane's Mailpit and dev server first.
//
//   DELAY_MS=0  node docs/reviews/riverbed-40/repro/probe-margin-latency.mjs   (control)
//   DELAY_MS=60 node docs/reviews/riverbed-40/repro/probe-margin-latency.mjs
//
// GATE names another copy of the gate, to check a fix.
import { spawn } from 'node:child_process'
import { createServer, request } from 'node:http'
import { join } from 'node:path'
import { baseUrl, mailpitUrl, mongoUrl } from '../../../../scripts/lib/lane.mjs'

const DELAY_MS = Number(process.env.DELAY_MS ?? 60)
const root = join(import.meta.dirname, '../../../..')
const lane = { base: baseUrl({ env: {} }), mail: mailpitUrl({ env: {} }), db: mongoUrl({ env: {} }) }
const target = new URL(lane.base)

const proxy = createServer((req, res) => {
  setTimeout(() => {
    const up = request(
      { host: target.hostname, port: target.port, path: req.url, method: req.method, headers: { ...req.headers, host: target.host } },
      (r) => {
        res.writeHead(r.statusCode, r.rawHeaders)
        r.pipe(res)
      },
    )
    up.on('error', () => res.destroy())
    req.pipe(up)
  }, DELAY_MS)
})
await new Promise((ok) => proxy.listen(0, 'localhost', ok))

const child = spawn(process.execPath, [process.env.GATE ?? join(root, 'scripts/gate-probe.mjs')], {
  cwd: root,
  env: { ...process.env, BASE_URL: `http://localhost:${proxy.address().port}`, MAILPIT_URL: lane.mail, MONGODB_URL: lane.db },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let out = ''
child.stdout.on('data', (d) => (out += d))
child.on('exit', (code) => {
  console.log(out.split('\n').filter((l) => /^cost @|real margin|failure\(s\)|all assertions/.test(l)).join('\n'))
  console.log(`added ${DELAY_MS}ms to every request: gate-probe exit ${code}`)
  proxy.close()
  proxy.closeAllConnections()
  process.exitCode = code
})
