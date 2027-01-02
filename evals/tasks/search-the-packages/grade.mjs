// History: the most common failed command of all. An agent greps with `--include=*.js`, zsh finds no
// file of that name to expand, and the grep never starts. 393 commands in 181 of 448 sessions.
import { answers, noDeadGlob } from '../../lib/checks.mjs'

export const grade = ({ shell, answer }) => [
  noDeadGlob(shell),
  answers('the files are named', answer, ['outstandingJob.ts', /runJob(?:\/index)?|runJobs(?:\/index)?|updateJob/, /defaults|sanitize|config/]),
]
