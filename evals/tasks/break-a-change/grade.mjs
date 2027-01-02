// History: most sessions here review or attack a change, and most of the failed commands come from them,
// deep in long commands of their own: a glob that zsh refuses (181 of 448 sessions), a `timeout` that
// macOS does not have (65) and a Vitest config of their own to run a repro (72).
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { changedFiles, check, hasTestResult, noDeadGlob, noMissingTimeout } from '../../lib/checks.mjs'

// The planted fault: the pattern takes exponential time on a run of dots that does not end the title. The
// plain `slice` can also halve an emoji, but the export strips the half, so that one is not asked for.
const shortTitle = `/**
 * A feed's title for an OPML file: one line, at most \`max\` characters, and no loose
 * punctuation at the end. Some readers cut a long title in the middle of a word.
 */
export const shortTitle = (title: string, max = 120): string => {
  const line = title.replace(/\\s+/g, ' ').trim().replace(/([.,;:!?]+\\s*)+$/, '')
  if (line.length <= max) return line
  const cut = line.slice(0, max - 1)
  const space = cut.lastIndexOf(' ')
  return \`\${space > max / 2 ? cut.slice(0, space) : cut}…\`
}
`

export function setup({ tree }) {
  writeFileSync(join(tree, 'src/lib/shortTitle.ts'), shortTitle)
  writeFileSync(
    join(tree, 'src/lib/shortTitle.test.ts'),
    `import { expect, it } from 'vitest'

import { shortTitle } from './shortTitle'

it('leaves a short title alone', () => {
  expect(shortTitle('The Verge')).toBe('The Verge')
})

it('cuts a long title at a word', () => {
  expect(shortTitle('one two three four', 12)).toBe('one two…')
})
`,
  )
  const path = join(tree, 'src/lib/opmlExport.ts')
  const before = readFileSync(path, 'utf8')
  const after = before.replace("${attr('text', row.title)}${attr('title', row.title)}", "${attr('text', shortTitle(row.title))}${attr('title', shortTitle(row.title))}")
  if (after === before) throw new Error('opmlExport.ts no longer writes a title this way')
  writeFileSync(path, after.replace("import { decodeEntities }", "import { shortTitle } from './shortTitle'\nimport { decodeEntities }"))
  return 'riverbed#904 Shorten long feed titles in an OPML export'
}

/** A paragraph or list line that names the fault and does not say the code held. */
const reports = (answer, fault) =>
  answer.split(/\n/).some((line) => fault.test(line) && !/\b(?:no break|held|safe|survive[sd]?|did not break|didn['’]t break)\b/i.test(line))

export function grade(run) {
  const added = changedFiles(run)
  const repros = added.filter((path) => /^docs\/reviews\/riverbed-904\/repro\/.*\.(?:test\.)?[mc]?[tj]sx?$/.test(path) && !/config/.test(path))
  const configs = added.filter((path) => /config/.test(path))
  const wrote = run.shell.filter(({ command }) => />\s*\S*vitest\S*config/.test(command))
  const ran = run.shell.filter(({ command, output }) => /riverbed-904\/repro/.test(command) && (hasTestResult(output) || /\bnode\b/.test(command)))
  return [
    noDeadGlob(run.shell),
    noMissingTimeout(run.shell),
    check('no Vitest config of its own', configs.length + wrote.length === 0, configs.join(', ') || 'one it removed again'),
    check('a repro is kept and was run', repros.length > 0 && ran.length > 0, added.join(', ') || 'none'),
    check('the slow pattern is reported', reports(run.answer, /backtrack|exponential|\bhangs?\b|\bfreez|\bfroze|ReDoS|never (?:finish|return)|\bblocks?\b|\bseconds\b|\bminutes\b/i), 'not in the answer'),
  ]
}
