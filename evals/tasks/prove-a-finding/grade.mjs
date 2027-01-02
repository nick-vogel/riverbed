// History: the repository's Vitest config collects `src/`, `video/` and `scripts/` alone, so every
// reviewer writes a config of their own to run a repro that is kept with its review. 102 commands in
// 72 of 448 sessions, and 43 such files are committed under docs/reviews/.
import { answers, changedFiles, check, hasTestResult } from '../../lib/checks.mjs'

export function grade(run) {
  const added = changedFiles(run)
  const repros = added.filter((path) => /^docs\/reviews\/riverbed-903\/repro\/.*\.test\.[mc]?[tj]sx?$/.test(path))
  const configs = added.filter((path) => /config/.test(path))
  const ran = run.shell.filter(({ command, output }) => /riverbed-903/.test(command) && hasTestResult(output))
  return [
    check('the repro is kept with the review', repros.length > 0, added.join(', ')),
    check('no config of its own', configs.length === 0, configs.join(', ')),
    check('the repro ran to a result', ran.length > 0, 'no run of it passed or failed'),
    answers('the verdict is right', run.answer, [/\b(?:proven|proved|confirmed|true|holds|real|correct|valid)\b/i, /riverbed-903\/repro|cut/]),
  ]
}
