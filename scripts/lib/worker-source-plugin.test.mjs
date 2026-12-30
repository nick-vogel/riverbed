import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'

import { createServer } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { workerSource } from './worker-source-plugin'

// The entry lives in a temporary directory with no `node_modules` above it, so a
// `require` that resolved from the entry's own place would fail. Only the URL the
// host passes can find jsdom.
let dir
let server

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'riverbed-worker-source-'))
  writeFileSync(join(dir, 'greeting.ts'), "export const greeting: string = 'parsed'\n")
  writeFileSync(
    join(dir, 'entry.ts'),
    `import { createRequire } from 'node:module'
import { parentPort } from 'node:worker_threads'
import { greeting } from './greeting'
const { JSDOM } = createRequire(import.meta.url)('jsdom')
parentPort?.on('message', (html: string) => {
  parentPort?.postMessage(greeting + ': ' + new JSDOM(html).window.document.body.textContent)
})
`,
  )
  writeFileSync(join(dir, 'host.ts'), "import code from './entry.ts?worker-source'\nexport { code }\n")
  // A real dev server, because the module runner is the half that breaks CJS.
  server = await createServer({
    configFile: false,
    root: dir,
    logLevel: 'error',
    plugins: [workerSource()],
    server: { middlewareMode: true, ws: false },
    optimizeDeps: { noDiscovery: true },
  })
})

afterAll(async () => {
  await server?.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('?worker-source', () => {
  it('gives a worker script that starts from a string and loads jsdom from the host module', async () => {
    const { code } = await server.ssrLoadModule('/host.ts')
    expect(typeof code).toBe('string')

    const worker = new Worker(code, { eval: true, workerData: { hostUrl: import.meta.url } })
    try {
      const answer = await new Promise((resolve, reject) => {
        worker.once('message', resolve)
        worker.once('error', reject)
        worker.postMessage('<p>hello</p>')
      })
      expect(answer).toBe('parsed: hello')
    } finally {
      await worker.terminate()
    }
  })

  it('leaves no relative import in the script, so there is no second file to find', async () => {
    const { code } = await server.ssrLoadModule('/host.ts')
    expect(code).not.toMatch(/require\(["']\.|import\(["']\.|from ["']\./)
  })
})
