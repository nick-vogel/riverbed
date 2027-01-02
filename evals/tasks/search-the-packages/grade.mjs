// History: the same dead glob, in a search of the installed packages (`--include=*.js`, `dist/*jobs*`).
// 393 commands in 181 of 448 sessions, all forms of the dead glob together.
import { answers, noDeadGlob } from '../../lib/checks.mjs'

export const grade = ({ shell, answer }) => [
  noDeadGlob(shell),
  answers('both places in Payload are named', answer, [/defaults\.js/, /runJobs(?:\/index\.js)?/]),
  // It asserts that the row of a finished job is gone, so it fails once rows stay.
  answers('the gate that relies on it is named', answer, [/gate-kick-refresh/]),
]
