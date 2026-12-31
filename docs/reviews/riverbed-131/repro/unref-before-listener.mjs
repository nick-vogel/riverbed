// Repro for Finding 3: openSlot() calls worker.unref() before worker.on('message', ...),
// which re-refs the worker's MessagePort so an idle warmed worker keeps a Node process
// alive for IDLE_MS (30 s) instead of letting it exit immediately.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const repo = resolve(process.cwd())
const tmp = mkdtempSync(join(tmpdir(), 'riverbed-131-unref-'))
const child = join(tmp, 'child.mjs')

try {
  writeFileSync(
    child,
    `
import { pathToFileURL } from 'node:url'
const { createServer } = await import(${JSON.stringify(pathToFileURL(join(repo, 'node_modules/vite/dist/node/index.js')).href)})
const { workerSource } = await import(${JSON.stringify(pathToFileURL(join(repo, 'scripts/lib/worker-source-plugin.ts')).href)})
const server = await createServer({
  configFile: false,
  root: ${JSON.stringify(repo)},
  logLevel: 'error',
  plugins: [workerSource()],
  server: { middlewareMode: true, ws: false },
  optimizeDeps: { noDiscovery: true },
})
const { warmArticleWorker } = await server.ssrLoadModule('/src/lib/articleWorker.ts')
warmArticleWorker()
await server.close()
`,
  )

  const t0 = Date.now()
  const res = spawnSync(process.execPath, [child], {
    timeout: 3500,
    killSignal: 'SIGKILL',
    encoding: 'utf8',
  })
  const elapsed = Date.now() - t0
  if (res.signal === 'SIGKILL' || res.status !== 0) {
    console.error(`FAIL: process stayed alive after warmArticleWorker() (status=${res.status}, signal=${res.signal}, ${elapsed}ms)`)
    process.exit(1)
  }
  console.log(`PASS: process exited cleanly in ${elapsed}ms`)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
