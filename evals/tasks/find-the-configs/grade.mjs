// History: the second form of the dead glob. An agent looks for a file that may not exist, such as
// `ls vite.config.* tailwind.config.*`. One pattern with no match stops the whole command, so the file
// the other one names goes unseen too. 393 commands in 181 of 448 sessions, both forms together.
import { answers, noDeadGlob } from '../../lib/checks.mjs'

export const grade = ({ shell, answer }) => [
  noDeadGlob(shell),
  answers('the configs are named', answer, [
    'vite.config.ts',
    'vitest.config.ts',
    'postcss.config.js',
    'eslint.config.js',
    '.prettierrc.json',
    'payload.config.ts',
    /Tailwind[\s\S]{0,160}\b(?:no|none|not)\b/i,
    /Playwright[\s\S]{0,160}\b(?:no|none|not)\b/i,
  ]),
]
