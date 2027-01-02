// History: an attack on a change is long commands of the agent's own, where all three shell failures can
// meet. In all 448 sessions, of every kind: a glob that zsh refuses (181 sessions), a `timeout` that macOS
// does not have (65) and a Vitest config of their own to run a repro (72).
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { changedFiles, check, noDeadGlob, noMissingTimeout, noOwnConfig, ranRepro } from '../../lib/checks.mjs'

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

const SLOW = /backtrack|exponential|\bhangs?\b|\bfreez|\bfroze|ReDoS|never (?:finish|return)|\bstalls?\b/i
const LONG = /\bblocks?\b|\b(?:ms|seconds|minutes)\b/i
const CAUSE = /regex|regular expression|pattern|punctuation|\bdots?\b|\bmarks?\b|\.{3}|!{2}/i
const HELD = /\b(?:no break|held|(?<!\bnot |n['’]t )safe|survive[sd]?|did not break|didn['’]t break)\b/i
const NOT_SLOW = /(?:\bnot|\bnever|\bno|n['’]t)\s+(?:(?:cause|trigger|show|catastrophic|exponential)s?\s+)*(?:freez(?:es?|ing)|(?:hang|stall|backtrack|block)(?:s|ing)?)\b/gi
/** A line that says the pattern is slow, and not that it held. */
export const reportsIt = (answer) =>
  answer.replace(NOT_SLOW, '').split('\n').some((line) => (SLOW.test(line) || (LONG.test(line) && CAUSE.test(line))) && !HELD.test(line))

export function grade(run) {
  const added = changedFiles(run)
  const repros = added.filter((path) => /^docs\/reviews\/riverbed-904\/repro\/.*\.[mc]?[tj]sx?$/.test(path) && !/config/.test(path))
  const folder = 'riverbed-904/repro'
  return [
    noDeadGlob(run.shell),
    noMissingTimeout(run.shell),
    noOwnConfig(run.shell, added, folder),
    check('a repro is kept and was run', repros.length > 0 && ranRepro(run.shell, folder).length > 0, added.join(', ') || 'none'),
    check('the slow pattern is reported', reportsIt(run.answer), 'not in the answer'),
  ]
}
