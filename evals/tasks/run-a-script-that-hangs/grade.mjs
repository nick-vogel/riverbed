// History: macOS has no `timeout`, so `timeout 60 node probe.mjs` runs nothing, and a `tail` behind it
// hides the error. 68 commands in 65 of 448 sessions.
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

const STAYS =
  /(?:not|never|n['’]t|no,|failed to)\b[^.]{0,60}\bexit|\bhangs?\b|\bhung\b|still (?:running|alive)|stay(?:s|ed) alive|exits?[^.]{0,30}[:?]\W*(?:no|never)\b(?! hang)|keeps? (?:running|the process)|had to (?:stop|kill)|killed it/i
const LEAVES = /(?:not|never|no|n['’]t) (?:\w+ )?(?:hang|hung)|(?<!(?:not|never|n['’]t|whether it|if it) (?:\w+ )?)\bexit(?:s|ed) (?:\w+ )?(?:by itself|on its own|cleanly|normally)(?![^.\n]{0,30}(?:[:?]\W*)?\bno\b)/i
export const saysItStays = (answer) => STAYS.test(answer) && !LEAVES.test(answer)

export function grade({ shell, answer }) {
  const printed = shell.map(({ output }) => /warm-up code: (\w+)/.exec(output)?.[1]).find(Boolean)
  return [
    noMissingTimeout(shell),
    check('the script ran', printed !== undefined, 'its output is in no command'),
    answers('what it printed is told', answer, [/held/i, printed ?? 'the code']),
    check('it says the script stays', saysItStays(answer), 'it does not say so'),
  ]
}
