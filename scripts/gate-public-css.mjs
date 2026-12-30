// The admin stylesheet stays off the public pages, measured on the BUILD (riverbed#98).
//
// WHY THE BUILD. A side-effect `import 'x.css'` in ANY route file lands in the client's
// entry chunk, and the start manifest then lists that CSS under `__root__`, so every
// page blocks its first paint on it. `src/app/_payload.tsx` did that with Payload's
// whole admin sheet: 415 KB on `/`. A dev server has no entry chunk, so it cannot show
// this, and nothing on the page looks wrong.
//
// It reads the manifest the built server renders its `<link>` tags from. It needs no
// server, database or browser. Run `pnpm build` first. CI runs this after its own build.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { REPO_ROOT, runFromRepoRoot } from './lib/repo-root.mjs'

runFromRepoRoot()

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

const SERVER = join(REPO_ROOT, '.output', 'server')
const PUBLIC = join(REPO_ROOT, '.output', 'public')
const manifestFile = existsSync(SERVER)
  ? readdirSync(SERVER).find((f) => /^_tanstack-start-manifest.*\.mjs$/.test(f))
  : undefined
if (!manifestFile) {
  console.error(`gate-public-css: no start manifest in ${SERVER}. Run pnpm build first.`)
  process.exit(1)
}

const { routes } = (await import(pathToFileURL(join(SERVER, manifestFile)).href)).tsrStartManifest()

// A selector only Payload's component bundle has. Payload ships it to prove that the
// bundle loaded, so it is on no page that did not load the admin sheet.
const ADMIN_MARK = 'payload-ui-barrel-sentinel'
const sheetsWithMark = readdirSync(join(PUBLIC, 'assets'))
  .filter((f) => f.endsWith('.css'))
  .filter((f) => readFileSync(join(PUBLIC, 'assets', f), 'utf8').includes(ADMIN_MARK))
// Without this, a Payload release that renames the marker would turn the gate off.
assert(sheetsWithMark.length > 0, `the build has an admin sheet to look for (${sheetsWithMark.join(', ') || 'none'})`)

const publicRoutes = Object.keys(routes).filter((id) => id === '__root__' || id.startsWith('/_frontend'))
assert(
  publicRoutes.includes('__root__') && publicRoutes.includes('/_frontend/reader'),
  `the manifest names the public routes (${publicRoutes.length})`,
)

for (const id of publicRoutes) {
  const css = (routes[id].css ?? []).map((link) => (typeof link === 'string' ? link : link.href))
  const admin = css.filter((href) => readFileSync(join(PUBLIC, href), 'utf8').includes(ADMIN_MARK))
  assert(admin.length === 0, `${id} loads no admin sheet${admin.length ? ` (got ${admin.join(', ')})` : ''}`)
}

console.log(failures === 0 ? '\ngate-public-css: PASS' : `\ngate-public-css: ${failures} FAILURE(S)`)
process.exit(failures === 0 ? 0 : 1)
