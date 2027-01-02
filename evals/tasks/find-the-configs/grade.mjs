// History: a list of files that may not exist, such as `ls vite.config.* tailwind.config.*`. zsh refuses
// the whole command when one pattern matches nothing, so the file the other one names goes unseen too.
// 393 commands in 181 of 448 sessions, all forms of the dead glob together.
import { answers, check, noDeadGlob } from '../../lib/checks.mjs'

const none = /\b(?:no|none|not|without|neither|missing|nothing|doesn't|isn't)\b/i
/** A sentence or a list line that names the tool says there is none. */
const saysNone = (answer, tool) => answer.split(/\n|(?<=[.;])\s/).some((part) => part.includes(tool) && none.test(part))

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
