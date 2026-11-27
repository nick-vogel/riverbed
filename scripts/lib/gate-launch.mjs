// The gate profile of `node scripts/with-env.mjs` (eng-pipeline#51, moved under
// the wrapper in #53).
//
// A gate that needs a value the dev server holds, such as `gate-poll.mjs` and
// its CRON_SECRET, has to read it from the same local env. `pnpm gate <name>
// [flags]` runs it through the wrapper, which builds the command itself, so the
// gate's own flags (`--fast`, `--list`) survive.
//
// IT RUNS GATES AND NOTHING ELSE. The child holds every decrypted value, so a
// child such as `env` would print them all. The first argument must name a
// `scripts/gate-*.mjs` file by its bare name.
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const GATE_NAME = /^gate-[a-z0-9-]+$/

/**
 * The argument list of one gate run: this node, the named gate, and the gate's
 * own arguments. Throws on anything that is not an existing gate.
 */
export function gateArgv({ root, execPath, argv }) {
  if (argv.length === 0) {
    throw new Error('Usage: pnpm gate <gate-name> [gate arguments], e.g. gate-poll')
  }
  const [first, ...rest] = argv
  const name = first.endsWith('.mjs') ? first.slice(0, -4) : first
  if (!GATE_NAME.test(name)) {
    throw new Error(`${JSON.stringify(first)} is not a gate. Name a scripts/gate-*.mjs file, e.g. gate-poll.`)
  }
  const file = join(root, 'scripts', `${name}.mjs`)
  if (!existsSync(file)) throw new Error(`there is no gate named ${name} in scripts/.`)
  return [execPath, file, ...rest]
}
