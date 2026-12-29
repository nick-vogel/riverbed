// The gate profile of `node scripts/with-env.mjs` (eng-pipeline#51, moved under
// the wrapper in #53).
//
// A gate that needs a value the dev server holds, such as `gate-poll.mjs` and
// its CRON_SECRET, has to read it from the same local env. `pnpm gate <name>
// [flags]` runs it through the wrapper, which builds the command itself, so the
// gate's own flags (`--fast`, `--list`) survive. `pnpm gate <name> <name>` runs
// several, through `scripts/run-gates.mjs`.
//
// IT RUNS GATES AND NOTHING ELSE. The child holds every decrypted value, so a
// child such as `env` would print them all. The first argument must name a
// `scripts/gate-*.mjs` file by its bare name.
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const GATE_NAME = /^gate-[a-z0-9-]+$/

// The only gates that take a word with no dash. Any other bare word after a gate has to
// name a gate: most gates ignore a word they do not know, so a misspelled second gate
// would be skipped and the run would still pass.
const MODES = { 'gate-b-flag': ['open', 'closed'], 'gate-c-limits': ['trip', 'verify-persist'] }

const bareName = (arg) => (arg.endsWith('.mjs') ? arg.slice(0, -4) : arg)

/** The path of the gate called `name`. Throws on anything that is not an existing gate. */
export function gateFile({ root, name: arg }) {
  const name = bareName(arg)
  if (!GATE_NAME.test(name)) {
    throw new Error(`${JSON.stringify(arg)} is not a gate. Name a scripts/gate-*.mjs file, e.g. gate-poll.`)
  }
  const file = join(root, 'scripts', `${name}.mjs`)
  if (!existsSync(file)) throw new Error(`there is no gate named ${name} in scripts/.`)
  return file
}

/**
 * The argument list of a gate run. One gate: this node, the gate, and the gate's own
 * arguments. A bare word that is not the gate's mode makes it a list, which takes gate
 * names only: a flag there could be meant for any of them. Throws on anything that is
 * not an existing gate.
 */
export function gateArgv({ root, execPath, argv }) {
  if (argv.length === 0) {
    throw new Error('Usage: pnpm gate <gate-name> [gate arguments], or pnpm gate <gate-name> <gate-name> ..., e.g. gate-poll')
  }
  const [first, ...rest] = argv
  const file = gateFile({ root, name: first })
  const words = MODES[bareName(first)]?.includes(rest[0]) ? rest.slice(1) : rest
  if (words.every((arg) => arg.startsWith('-'))) return [execPath, file, ...rest]
  const flag = rest.find((arg) => arg.startsWith('-'))
  if (flag) throw new Error(`${flag} cannot go with several gates. Run the gate that takes it on its own.`)
  for (const name of rest) gateFile({ root, name })
  return [execPath, join(root, 'scripts', 'run-gates.mjs'), ...argv.map(bareName)]
}
