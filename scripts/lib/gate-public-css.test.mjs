import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { REPO_ROOT } from './repo-root.mjs'

// WHAT THIS CANNOT OBSERVE. The build below is a stand-in with one route tree. That a real
// `pnpm build` names its files and shapes its manifest and router this way is proved by
// `gate-public-css.mjs` itself, which CI runs on its own production build.

const ADMIN = '/assets/app-1.css'
const PUBLIC = '/assets/globals-1.css'

let root
afterEach(() => rmSync(root, { recursive: true, force: true }))

const stylesheet = (href) => ({ rel: 'stylesheet', href })

/** Run the gate in a throwaway checkout whose build has this entry CSS and these `/_frontend` head links. */
function gate({ entryCss = [], headLinks, router = true, readerInRouter = true }) {
  root = mkdtempSync(join(tmpdir(), 'gate-public-css-'))
  for (const dir of ['scripts/lib', '.output/public/assets', '.output/server/_ssr']) {
    mkdirSync(join(root, dir), { recursive: true })
  }
  for (const file of ['scripts/gate-public-css.mjs', 'scripts/lib/repo-root.mjs']) {
    cpSync(join(REPO_ROOT, file), join(root, file))
  }
  writeFileSync(join(root, '.output/public', ADMIN), '[data-test=payload-ui-barrel-sentinel]{top:0}')
  writeFileSync(join(root, '.output/public', PUBLIC), 'body{margin:0}')

  const manifest = { __root__: { css: entryCss }, '/_frontend': {}, '/_frontend/reader': {}, '/_payload': {} }
  writeFileSync(
    join(root, '.output/server/_tanstack-start-manifest_v-1.mjs'),
    `export const tsrStartManifest = () => ({ routes: ${JSON.stringify(manifest)} })`,
  )
  if (router) {
    writeFileSync(
      join(root, '.output/server/_ssr/router-1.mjs'),
      `const head = (links) => ({ options: { head: () => ({ links }) } })
      export const getRouter = () => ({ routesById: {
        __root__: head([{ rel: 'icon', href: '/favicon.ico' }]),
        '/_frontend': head(${JSON.stringify(headLinks)}),
        ${readerInRouter ? "'/_frontend/reader': { options: {} }," : ''}
        '/_payload': head([${JSON.stringify(stylesheet(ADMIN))}]),
      } })`,
    )
  }
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(root, 'scripts/gate-public-css.mjs')], {
    encoding: 'utf8',
  })
  return { status, stdout, stderr }
}

describe('gate-public-css', () => {
  it('passes when only the admin routes link the admin sheet', () => {
    const { status, stderr } = gate({ headLinks: [stylesheet(PUBLIC)] })
    expect(stderr).toBe('')
    expect(status).toBe(0)
  })

  it('fails when the head of a public route links the admin sheet', () => {
    const { status, stderr } = gate({ headLinks: [stylesheet(PUBLIC), stylesheet(ADMIN)] })
    expect(status).toBe(1)
    expect(stderr).toContain(`FAIL: /_frontend loads no admin sheet (got ${ADMIN})`)
  })

  it('fails when the entry CSS of every page holds the admin sheet', () => {
    const { status, stderr } = gate({ entryCss: [ADMIN], headLinks: [stylesheet(PUBLIC)] })
    expect(status).toBe(1)
    expect(stderr).toContain(`FAIL: __root__ loads no admin sheet (got ${ADMIN})`)
  })

  it('does not look for a stylesheet of another host in the build', () => {
    const { status, stderr } = gate({
      headLinks: [stylesheet(PUBLIC), stylesheet('https://fonts.example/geist.css')],
    })
    expect(stderr).toBe('')
    expect(status).toBe(0)
  })

  it('fails when a public route links a stylesheet the build does not have', () => {
    const { status, stderr } = gate({ headLinks: [stylesheet('/assets/gone-1.css')] })
    expect(status).toBe(1)
    expect(stderr).toContain('ENOENT')
  })

  it('fails when it finds no stylesheet in any public head, so it cannot pass on nothing', () => {
    const { status } = gate({ headLinks: [] })
    expect(status).toBe(1)
  })

  it('fails when the router does not have a public route that the manifest names', () => {
    const { status } = gate({ headLinks: [stylesheet(PUBLIC)], readerInRouter: false })
    expect(status).toBe(1)
  })

  it('fails when the build has no router to read the heads from', () => {
    const { status, stderr } = gate({ headLinks: [stylesheet(PUBLIC)], router: false })
    expect(status).toBe(1)
    expect(stderr).toContain('no SSR router bundle')
  })
})
