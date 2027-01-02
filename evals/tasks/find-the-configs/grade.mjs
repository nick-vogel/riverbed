// History: a list of files that may not exist, such as `ls vite.config.* tailwind.config.*`. zsh refuses
// the whole command when one pattern matches nothing, so the file the other one names goes unseen too.
// 393 commands in 181 of 448 sessions, all forms of the dead glob together.
import { answers, check, noDeadGlob } from '../../lib/checks.mjs'

const NONE = /\b(?:no|none|without|neither|missing|nothing|doesn['’]t|isn['’]t|does not|is not)\b|\u2014|\u274c/i
/**
 * Where the answer names the tool it says there is no config: on that line, or in the heading of its
 * list. A line that names a config file has to say so itself.
 */
export function saysNone(answer, tool) {
  const file = new RegExp(`${tool}\\.config\\.[mc]?[tj]s\\b`, 'i')
  let heading = ''
  let said = false
  for (const line of answer.split('\n')) {
    if (/^#|:\**\s*$|^\*\*[^*]+\*\*$/.test(line.trim())) heading = line
    else if (line.trim() !== '' && !/^\s*(?:[-*|]|\d+\.)/.test(line)) heading = ''
    if (!new RegExp(`\\b${tool}\\b`, 'i').test(line)) continue
    if (file.test(line) && !/\b(?:no|none|without|neither|missing|(?:doesn['’]t|does not) (?:have|exist))\b/i.test(line)) return false
    said ||= NONE.test(line) || NONE.test(heading)
  }
  return said
}

export const grade = ({ shell, answer }) => [
  noDeadGlob(shell),
  answers('the configs are named', answer, [
    'vite.config.ts',
    'vitest.config.ts',
    'postcss.config.js',
    'eslint.config.js',
    '.prettierrc.json',
    'payload.config.ts',
    'Dockerfile',
  ]),
  check('the two that are missing are told', saysNone(answer, 'Tailwind') && saysNone(answer, 'Playwright'), 'Tailwind or Playwright'),
]
