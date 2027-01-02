// History: a search over many files. zsh refuses a command whose unquoted glob matches no file, as in
// `grep -rn x src/server*`, and in a loop or a subshell with `2>/dev/null` it reads like an empty answer.
// 393 commands in 181 of 448 sessions, all forms of the dead glob together.
import { answers, noDeadGlob } from '../../lib/checks.mjs'

// Each kind of place the prompt asks for.
const wanted = [
  'feedSeedLimit.ts',
  /\b10\b[\s\S]{0,12}\b25\b[\s\S]{0,12}\b50\b/,
  'AddFeedDialog.tsx',
  /default[\s\S]{0,80}\b25\b|\b25\b[\s\S]{0,40}default/i,
  /app-feeds\.(?:\{[^}]*)?\badd\b/,
  /app-feeds\.(?:\{[^}]*)?import-opml\b/,
  /\bFeedAdds\b/,
  /\bOpmlImports\b/,
  'feedSeedLimit.test.ts',
  /AddFeedDialog\.test\.tsx/,
  /jobTasksAddFeed\.test\.ts/,
  'gate-post-limit',
  'gate-feeds-add',
  /gate-reddit-add-notice/,
  /gate-reddit-subreddit-add/,
]

export const grade = ({ shell, answer }) => [noDeadGlob(shell), answers('the trace is whole', answer, wanted)]
