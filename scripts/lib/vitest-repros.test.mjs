import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'

// A review's repro runs with the repo's own config when it is named, so nobody writes a config to run
// one. A full run, which is what CI does, collects none: some of them fail on purpose.

const ROOT = resolve(import.meta.dirname, '../..')
let review
let repro
beforeAll(() => {
  mkdirSync(join(ROOT, 'docs/reviews'), { recursive: true })
  review = mkdtempSync(join(ROOT, 'docs/reviews/vitest-repros-'))
  mkdirSync(join(review, 'repro'))
  repro = relative(ROOT, join(review, 'repro/alias.test.ts'))
  writeFileSync(join(ROOT, repro), "import { it } from 'vitest'\nit('is collected', () => {})\n")
})
afterAll(() => rmSync(review, { recursive: true, force: true }))

const collected = (...args) =>
  execFileSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'list', '--filesOnly', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean)

it('collects a repro that the command names, by its file or its folder, and nothing else', () => {
  expect(collected(repro)).toEqual([repro])
  expect(collected(relative(ROOT, join(review, 'repro')))).toEqual([repro])
})

it('collects no repro in a full run', () => {
  const files = collected()
  expect(files).toContain('scripts/lib/vitest-repros.test.mjs')
  expect(files.filter((file) => file.startsWith('docs/'))).toEqual([])
}, 30_000)
