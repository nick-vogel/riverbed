import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { REPO_ROOT } from './repo-root.mjs'

// riverbed#65. Runs in a copy, because the script writes the fixture that
// `src/fixtures/demoData.test.ts` compares.
const FIXTURE = 'src/fixtures/demoData.ts'
const COPIED = ['scripts/gen-demo-markdown.mjs', 'scripts/lib/repo-root.mjs', 'src/lib', FIXTURE, 'package.json']

let checkout
afterEach(() => rmSync(checkout, { recursive: true, force: true }))

describe('gen-demo-markdown', () => {
  it('rebuilds the markdown of its own checkout, under plain node and from another folder', () => {
    checkout = mkdtempSync(join(tmpdir(), 'gen-demo-'))
    for (const path of COPIED) cpSync(join(REPO_ROOT, path), join(checkout, path), { recursive: true })
    symlinkSync(join(REPO_ROOT, 'node_modules'), join(checkout, 'node_modules'))
    const current = readFileSync(join(REPO_ROOT, FIXTURE), 'utf8')
    const stale = current.replace(/^ {4}articleBodyMarkdown: .*$/gm, "    articleBodyMarkdown: 'stale',")
    expect(stale).not.toBe(current)
    writeFileSync(join(checkout, FIXTURE), stale)
    const elsewhere = join(checkout, 'elsewhere')
    mkdirSync(elsewhere)

    const run = spawnSync(process.execPath, [join(checkout, 'scripts/gen-demo-markdown.mjs')], {
      cwd: elsewhere,
      encoding: 'utf8',
    })

    expect(run.status, run.stderr).toBe(0)
    expect(readFileSync(join(checkout, FIXTURE), 'utf8')).toBe(current)
  })
})
