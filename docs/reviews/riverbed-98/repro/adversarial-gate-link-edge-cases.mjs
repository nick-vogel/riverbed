// Repro for riverbed#98 pre-PR review 3 finding 3.
// Exercises five edge-case build shapes against scripts/gate-public-css.mjs:
//   1. Uppercase rel: 'STYLESHEET' linking the admin sheet (must fail gate, not pass).
//   2. Protocol-relative external stylesheet //cdn.example.com/x.css (must pass, not ENOENT).
//   3. Fragment #v1 on a public stylesheet href (must pass, not ENOENT).
//   4. Query string ?v=1 on a manifest.css entry (must pass, not ENOENT).
//   5. An extra router-*.mjs chunk in _ssr/ sorting before the router entry (must pass, not TypeError).
// Exits 1 while any case behaves wrongly, and 0 once all five behave as expected.
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const ADMIN = '/assets/app-1.css'
const PUBLIC = '/assets/globals-1.css'

function runCase(label, { manifest, routerSource, extraSsrFiles = {}, wantExit, wantStderr = '' }) {
  const root = mkdtempSync(join(tmpdir(), 'repro-gate-edge-'))
  try {
    for (const dir of ['scripts/lib', '.output/public/assets', '.output/server/_ssr']) {
      mkdirSync(join(root, dir), { recursive: true })
    }
    for (const file of ['scripts/gate-public-css.mjs', 'scripts/lib/repo-root.mjs']) {
      cpSync(join(REPO, file), join(root, file))
    }
    writeFileSync(join(root, '.output/public', ADMIN), '[data-test=payload-ui-barrel-sentinel]{top:0}')
    writeFileSync(join(root, '.output/public', PUBLIC), 'body{margin:0}')
    writeFileSync(
      join(root, '.output/server/_tanstack-start-manifest_v-1.mjs'),
      `export const tsrStartManifest = () => ({ routes: ${JSON.stringify(manifest)} })`,
    )
    writeFileSync(join(root, '.output/server/_ssr/router-1.mjs'), routerSource)
    for (const [f, content] of Object.entries(extraSsrFiles)) {
      writeFileSync(join(root, '.output/server/_ssr', f), content)
    }
    const { status, stderr } = spawnSync(
      process.execPath,
      [join(root, 'scripts/gate-public-css.mjs')],
      { encoding: 'utf8' },
    )
    const ok = status === wantExit && (!wantStderr || stderr.includes(wantStderr))
    if (ok) {
      console.log(`ok: ${label}`)
      return true
    }
    console.error(`FAIL: ${label} (got exit ${status}, want ${wantExit}; stderr=${stderr.trim().split('\n')[0] || 'empty'})`)
    return false
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const baseManifest = { __root__: {}, '/_frontend': {}, '/_frontend/reader': {} }
const makeRouter = (links) => `
  const head = (l) => ({ options: { head: () => ({ links: l }) } })
  export const getRouter = () => ({ routesById: {
    __root__: head([]),
    '/_frontend': head(${JSON.stringify(links)}),
    '/_frontend/reader': { options: {} },
  } })
`

const results = [
  runCase('uppercase rel STYLESHEET linking admin sheet is caught', {
    manifest: baseManifest,
    routerSource: makeRouter([
      { rel: 'stylesheet', href: PUBLIC },
      { rel: 'STYLESHEET', href: ADMIN },
    ]),
    wantExit: 1,
    wantStderr: 'loads no admin sheet',
  }),
  runCase('protocol-relative external stylesheet //cdn.example.com/x.css is skipped', {
    manifest: baseManifest,
    routerSource: makeRouter([
      { rel: 'stylesheet', href: PUBLIC },
      { rel: 'stylesheet', href: '//cdn.example.com/x.css' },
    ]),
    wantExit: 0,
  }),
  runCase('public stylesheet with #hash fragment resolves on disk', {
    manifest: baseManifest,
    routerSource: makeRouter([{ rel: 'stylesheet', href: `${PUBLIC}#v1` }]),
    wantExit: 0,
  }),
  runCase('manifest.css entry with ?query string resolves on disk', {
    manifest: { ...baseManifest, __root__: { css: [`${PUBLIC}?v=1`] } },
    routerSource: makeRouter([{ rel: 'stylesheet', href: PUBLIC }]),
    wantExit: 0,
  }),
  runCase('extra router-*.mjs chunk in _ssr/ without getRouter does not crash gate', {
    manifest: baseManifest,
    routerSource: makeRouter([{ rel: 'stylesheet', href: PUBLIC }]),
    extraSsrFiles: { 'router-0-helper.mjs': 'export const helper = 1' },
    wantExit: 0,
  }),
]

process.exit(results.every(Boolean) ? 0 : 1)
