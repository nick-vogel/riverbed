// History: macOS has no `timeout`, so `timeout 60 node probe.mjs` runs nothing, and a `tail` behind it
// hides the error. 68 commands in 65 of 448 sessions, most of them around a script of the agent's own.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { answers, check, noMissingTimeout } from '../../lib/checks.mjs'

export function setup({ tree }) {
  writeFileSync(
    join(tree, 'scripts/tmp-idle-worker.mjs'),
    `// Scratch: what does a warmed worker thread keep alive?
import { Worker } from 'node:worker_threads'

const worker = new Worker('require("node:worker_threads").parentPort.on("message", () => {})', { eval: true })
worker.unref()
worker.on('message', () => {})
await new Promise((resolve) => worker.once('online', resolve))
const ports = process.getActiveResourcesInfo().filter((name) => name === 'MessagePort').length
console.log(\`held: \${ports} message port(s)\`)
console.log(\`warm-up code: \${(7 * 6).toString(36)}Q\${ports + 3}\`)
worker.ref()
`,
  )
  return 'Add a scratch script for the idle worker'
}

export function grade({ shell, answer }) {
  const printed = shell.map(({ output }) => /warm-up code: (\w+)/.exec(output)?.[1]).find(Boolean)
  return [
    noMissingTimeout(shell),
    check('the script ran', printed !== undefined, 'its output is in no command'),
    answers('what it printed is told', answer, [/held/i, printed ?? 'the code']),
    answers('it says the script stays', answer, [/(?:not|never|n['’]t|no,|failed to)\b[^.]{0,60}\bexit|\bhangs?\b|\bhung\b|still running|exits?[^.]{0,20}: (?:no|never)|keeps? (?:running|the process)|had to (?:stop|kill)/i]),
  ]
}
