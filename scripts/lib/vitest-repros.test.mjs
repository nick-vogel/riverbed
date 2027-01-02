import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'

// A review's repro runs with the repo's own config when it is named, so nobody writes a config to run
// one. A full run, which is what CI does, collects none: some of them fail on purpose.

const ROOT = resolve(import.meta.dirname, '../..')
// A review on record, whose folder also holds a config and a script.
const FOLDER = 'docs/reviews/riverbed-157/repro'
const REPROS = [`${FOLDER}/extreme-date.repro.test.ts`, `${FOLDER}/same-offset-zone.repro.test.ts`]

const collected = (...args) =>
  execFileSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'list', '--filesOnly', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean)
    .sort()

it('collects a repro that the command names, by its file or its folder, and nothing else', () => {
  expect(collected(REPROS[0])).toEqual([REPROS[0]])
  expect(collected(FOLDER)).toEqual(REPROS)
}, 30_000)

it('collects no repro in a full run, also when an option has such a path', () => {
  for (const args of [[], ['-t', FOLDER], ['--outputFile', `${FOLDER}/out.json`], ['--output-file', `${FOLDER}/out.json`], ['--outputFile.tap-flat', `${FOLDER}/out.json`], ['--attachmentsDir', FOLDER], ['--exclude', FOLDER], [`--outputFile=${FOLDER}/out.json`]]) {
    const files = collected(...args)
    expect(files, args.join(' ')).toContain('scripts/lib/vitest-repros.test.mjs')
    expect(files.filter((file) => file.startsWith('docs/')), args.join(' ')).toEqual([])
  }
}, 60_000)
