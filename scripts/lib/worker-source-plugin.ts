// `import code from './entry.ts?worker-source'`: a worker thread's whole script, as
// a string, for `new Worker(code, { eval: true, workerData: { hostUrl: import.meta.url } })`.
//
// A worker normally starts from a FILE, and this app has no file path that is right
// in both places it runs. Under `pnpm dev` the entry is a TypeScript source, and in
// the image it is wherever Nitro would have put a chunk. Vite handles
// `new Worker(new URL(...))` for the browser only, and leaves a server module's
// expression as it is. A string has no path, so there is nothing to resolve, and the
// two modes run the same bytes.
//
// The packages a worker loads natively (jsdom, turndown) still need a place to
// resolve from. `import.meta.url` in the entry and its imports becomes the HOST
// module's own URL, so `createRequire(import.meta.url)` finds in the worker exactly
// what it finds on the main thread. A host that does not pass `hostUrl` gets an
// error when the worker starts.
import path from 'node:path'

import { build, type Plugin } from 'vite'

const SUFFIX = '?worker-source'
const HOST_URL = '__WORKER_HOST_URL__'

const bundle = async (entry: string): Promise<{ code: string; files: string[] }> => {
  const result = await build({
    // This is a build inside a build, so it reads none of the app's own config.
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: 'error',
    define: { 'import.meta.url': HOST_URL },
    ssr: { noExternal: true, target: 'node' },
    build: {
      ssr: entry,
      write: false,
      minify: false,
      target: 'node24',
      rolldownOptions: {
        output: {
          // An `eval` worker is a CommonJS script, and it has to be one script.
          format: 'cjs',
          codeSplitting: false,
          banner: `const ${HOST_URL} = require('node:worker_threads').workerData.hostUrl;`,
        },
      },
    },
  })
  const outputs = Array.isArray(result) ? result : [result]
  const chunks = outputs
    .flatMap((r) => ('output' in r ? r.output : []))
    .filter((file) => file.type === 'chunk')
  if (chunks.length !== 1) {
    throw new Error(`${entry} has to bundle to one script, and it made ${chunks.length}.`)
  }
  return { code: chunks[0].code, files: chunks[0].moduleIds }
}

/** Both `vite.config.ts` and `vitest.config.ts` need it: vitest does not read the first. */
export const workerSource = (): Plugin => ({
  name: 'riverbed-worker-source',
  enforce: 'pre',
  resolveId(source, importer) {
    if (!source.endsWith(SUFFIX) || !importer) return null
    return path.resolve(path.dirname(importer.split('?')[0]), source)
  },
  async load(id) {
    if (!id.endsWith(SUFFIX)) return null
    const { code, files } = await bundle(id.slice(0, -SUFFIX.length))
    // An edit to the entry reloads it under `pnpm dev`. After an edit to a file the
    // entry imports, restart the server.
    for (const file of files) if (path.isAbsolute(file)) this.addWatchFile(file)
    return { code: `export default ${JSON.stringify(code)}`, map: { mappings: '' } }
  },
})
