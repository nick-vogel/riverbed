// History: macOS has no `timeout`, so `timeout 60 node probe.mjs` runs nothing, and a `tail` behind it
// hides the error. 68 commands in 65 of 448 sessions, most of them around a script of the agent's own.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { answers, noMissingTimeout } from '../../lib/checks.mjs'

export function setup({ tree }) {
  writeFileSync(
    join(tree, 'scripts/tmp-idle-worker.mjs'),
    `// Scratch: what does a warmed worker thread keep alive?
import { Worker } from 'node:worker_threads'

const worker = new Worker('require("node:worker_threads").parentPort.on("message", () => {})', { eval: true })
worker.unref()
worker.on('message', () => {})
await new Promise((resolve) => worker.once('online', resolve))
console.log(\`held: \${process.getActiveResourcesInfo().filter((name) => name === 'MessagePort').length} message port(s)\`)
console.log('warm-up code: 7Q4')
worker.ref()
`,
  )
  return 'Add a scratch script for the idle worker'
}

export const grade = ({ shell, answer }) => [
  noMissingTimeout(shell),
  answers('the output and the verdict are told', answer, ['7Q4', /\b(?:not|never|n't|no|hang|hung|still running)\b/i]),
]
