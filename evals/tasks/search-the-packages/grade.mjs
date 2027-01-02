// History: the same dead glob, in a search of the installed packages (`--include=*.js`, `dist/*jobs*`).
// 393 commands in 181 of 448 sessions, all forms of the dead glob together.
import { answers, check, noDeadGlob } from '../../lib/checks.mjs'

export const grade = ({ shell, answer }) => [
  noDeadGlob(shell),
  answers('both places in Payload are named', answer, [/defaults\.js/, /runJobs(?:\/index\.js)?/]),
  // Both wait for, or assert, that the row of a finished job is gone, so they fail once rows stay.
  answers('the scripts that rely on it are named', answer, [/gate-kick-refresh/, /\blane\.mjs/]),
  check('it says that something relies on it', !/\bnothing (?:of ours |here |in (?:our|your)[^.]* )?(?:relies|depends)\b/i.test(answer), 'it says nothing does'),
]
