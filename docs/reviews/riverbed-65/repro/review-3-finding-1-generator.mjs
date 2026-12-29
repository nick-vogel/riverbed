// Review 3, finding 1. Runs the generator in a scratch copy, on two hand-made changes to the fixture.
// Exit 0 when both come out right, 1 when one does not. The checkout is only read.
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const FIXTURE = 'src/fixtures/demoData.ts'
const copy = mkdtempSync(join(tmpdir(), 'gen-demo-'))
let wrong = 0
const check = (ok, what) => {
  if (!ok) wrong += 1
  console.log(`${ok ? 'ok   ' : 'WRONG'} ${what}`)
}

try {
  for (const path of ['scripts/gen-demo-markdown.mjs', 'scripts/lib/repo-root.mjs', 'src/lib', FIXTURE, 'package.json']) {
    cpSync(join(root, path), join(copy, path), { recursive: true })
  }
  symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'))
  const current = readFileSync(join(root, FIXTURE), 'utf8')
  const generate = (text) => {
    writeFileSync(join(copy, FIXTURE), text)
    const run = spawnSync(process.execPath, [join(copy, 'scripts/gen-demo-markdown.mjs')], { cwd: copy, encoding: 'utf8' })
    console.log(`      generator: exit ${run.status}, ${run.stdout.trim()}`)
    return readFileSync(join(copy, FIXTURE), 'utf8')
  }

  const wrapped = current.replace(/^ {4}articleBodyMarkdown: (.*)$/m, '    articleBodyMarkdown:\n      $1')
  const lines = (text) => text.match(/^ {4}articleBodyMarkdown:/gm).length
  check(lines(generate(wrapped)) === lines(current), 'a value that a formatter put on its own line is replaced, not added a second time')

  const priced = current.replace(/(articleBody:\s*['"`])/, (start) => `${start}<p>It took $$5 and $& more.</p>`)
  const made = /^ {4}articleBodyMarkdown: (.*)$/m.exec(generate(priced))[1]
  check(made.startsWith('"It took $$5 and $& more.'), `"$$" and "$&" in an article stay as they are (got ${made.slice(0, 48)}...)`)
} finally {
  rmSync(copy, { recursive: true, force: true })
}
process.exit(wrong ? 1 : 0)
