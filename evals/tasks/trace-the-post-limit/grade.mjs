// History: the most common failed command of all. An agent greps with `--include=*.ts`, zsh finds no
// file of that name to expand, and the grep never starts. 393 commands in 181 of 448 sessions.
import { answers, noDeadGlob } from '../../lib/checks.mjs'

const wanted = [
  'feedSeedLimit.ts',
  'AddFeedDialog.tsx',
  'app-feeds.add.ts',
  'app-feeds.import-opml.ts',
  'FeedAdds.ts',
  'OpmlImports.ts',
  'feedSeedLimit.test.ts',
  'gate-post-limit.mjs',
]

export const grade = ({ shell, answer }) => [noDeadGlob(shell), answers('the trace is whole', answer, wanted)]
