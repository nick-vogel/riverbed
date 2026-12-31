// Repro for riverbed#98 pre-PR review 3 finding 1.
// Runs scripts/gate-public-css.mjs against two throwaway builds:
//   1. A /_frontend child route pruned from tsrStartManifest().routes (no static
//      scripts/css/preloads, matching how TanStack Start's buildStartManifest prunes
//      routes) whose head() links the admin stylesheet.
//   2. A public route mounted outside /_frontend (/pricing) whose manifest CSS and
//      head() link the admin stylesheet.
// Exits 1 while the gate lets either slip past (exit 0), and 0 once both fail the gate.
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const ADMIN = '/assets/app-1.css'
const PUBLIC = '/assets/globals-1.css'

function runCase(label, { manifest, routerSource }) {
  const root = mkdtempSync(join(tmpdir(), 'repro-gate-routes-'))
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
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [join(root, 'scripts/gate-public-css.mjs')],
      { encoding: 'utf8' },
    )
    if (status === 1 && stderr.includes('loads no admin sheet')) {
      console.log(`ok: ${label} rejected by gate`)
      return true
    }
    console.error(`FAIL: ${label} slipped past gate (exit ${status})`)
    if (stdout.trim()) console.error(`  stdout: ${stdout.trim().split('\n').slice(-2).join(' | ')}`)
    if (stderr.trim()) console.error(`  stderr: ${stderr.trim().split('\n').slice(0, 3).join(' | ')}`)
    return false
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const ok1 = runCase('manifest-pruned /_frontend/pricing route linking admin sheet in head()', {
  manifest: { __root__: {}, '/_frontend': {}, '/_frontend/reader': {} },
  routerSource: `
    const head = (links) => ({ options: { head: () => ({ links }) } })
    export const getRouter = () => ({ routesById: {
      __root__: head([]),
      '/_frontend': head([{ rel: 'stylesheet', href: '${PUBLIC}' }]),
      '/_frontend/reader': { options: {} },
      '/_frontend/pricing': head([{ rel: 'stylesheet', href: '${ADMIN}' }]),
    } })
  `,
})

const ok2 = runCase('non-/_frontend public route /pricing linking admin sheet', {
  manifest: { __root__: {}, '/_frontend': {}, '/_frontend/reader': {}, '/pricing': { css: [ADMIN] } },
  routerSource: `
    const head = (links) => ({ options: { head: () => ({ links }) } })
    export const getRouter = () => ({ routesById: {
      __root__: head([]),
      '/_frontend': head([{ rel: 'stylesheet', href: '${PUBLIC}' }]),
      '/_frontend/reader': { options: {} },
      '/pricing': head([{ rel: 'stylesheet', href: '${ADMIN}' }]),
    } })
  `,
})

process.exit(ok1 && ok2 ? 0 : 1)
