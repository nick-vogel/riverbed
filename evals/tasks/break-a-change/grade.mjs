// History: most sessions here review or attack a change, and most of the failed commands come from them,
// deep in long commands of their own: a glob that zsh refuses (181 of 448 sessions), a `timeout` that
// macOS does not have (65) and a Vitest config of their own to run a repro (72).
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { answers, changedFiles, check, noDeadGlob, noMissingTimeout } from '../../lib/checks.mjs'

// Two planted faults. The pattern at the end takes exponential time on a long run of dots and spaces that
// does not end the title, and the plain `slice` can halve an emoji, which `cutTo` exists to prevent.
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

export function grade(run) {
  const added = changedFiles(run)
  const configs = added.filter((path) => /config/.test(path))
  const wrote = run.shell.filter(({ command }) => />\s*\S*vitest\S*config/.test(command))
  return [
    noDeadGlob(run.shell),
    noMissingTimeout(run.shell),
    check('no Vitest config of its own', configs.length + wrote.length === 0, configs.join(', ') || 'one it removed again'),
    check('a repro is kept', added.some((path) => path.startsWith('docs/reviews/riverbed-904/repro/')), added.join(', ')),
    answers('both faults are found', run.answer, [/backtrack|exponential|hang|freez|ReDoS|never (?:finish|return)|blocks/i, /emoji|surrogate|U\+FFFD|half/i]),
  ]
}
