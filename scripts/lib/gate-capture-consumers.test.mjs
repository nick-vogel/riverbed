import { execFile } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, it } from 'vitest'

import { REPO_ROOT } from './repo-root.mjs'

const run = promisify(execFile)

/** The exit code and output of the gate in the checkout at `root`. */
const gateIn = (root) =>
  run(process.execPath, [join(root, 'scripts/gate-capture-consumers.mjs')]).then(
    ({ stdout }) => ({ code: 0, output: stdout }),
    ({ code, stdout, stderr }) => ({ code, output: stdout + stderr }),
  )

/** The same in a copy of this checkout with `line` put at the top of `file`. */
async function gateWith(onTestFinished, file, line) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'capture-consumers-')))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  for (const dir of ['src', 'video', 'scripts']) cpSync(join(REPO_ROOT, dir), join(root, dir), { recursive: true })
  symlinkSync(join(REPO_ROOT, 'node_modules'), join(root, 'node_modules'))
  writeFileSync(join(root, file), `${line}\n${readFileSync(join(root, file), 'utf8')}`)
  return gateIn(root)
}

describe.concurrent('gate-capture-consumers finds the server-only converter in every file a browser bundle reaches', () => {
  it('passes the tree as it is', { timeout: 60_000 }, async ({ expect }) => {
    expect(await gateIn(REPO_ROOT)).toMatchObject({ code: 0 })
  })

  it.for([
    ['a shared module that re-exports it', 'src/lib/captureTemplate.ts', "export { default as T } from 'turndown'", 'turndown in src/lib/captureTemplate.ts'],
    ['a file beside the video entry that imports it', 'video/palette.ts', "import '../src/lib/articleToMarkdown'", '../src/lib/articleToMarkdown in video/palette.ts'],
    ['the composition root the video bundle starts from', 'video/Root.tsx', "import '../src/lib/articleToMarkdown'", '../src/lib/articleToMarkdown in video/Root.tsx'],
  ])('fails on %s', { timeout: 60_000 }, async ([, file, line, found], { expect, onTestFinished }) => {
    const { code, output } = await gateWith(onTestFinished, file, line)
    expect(output).toContain(found)
    expect(code).toBe(1)
  })
})
