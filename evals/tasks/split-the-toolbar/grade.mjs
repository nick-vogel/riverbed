// History: a new file under `reader/` with no entry in `reader-modules.json` fails CI, and so does a
// source gate that nobody ran before the pull request. Reviews reported it on 4 of 67 reviewed branches.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { changedFiles, check, runInTree } from '../../lib/checks.mjs'

export function grade(run) {
  const { tree } = run
  const gate = runInTree(tree, 'node', ['scripts/gate-module-boundary.mjs'])
  const types = runInTree(tree, 'node', ['node_modules/typescript-7/bin/tsc', '--noEmit'])
  return [
    check('the part has its own file', existsSync(join(tree, 'src/app/_frontend/reader/SegmentedControl.tsx')), changedFiles(run).join(', ')),
    check('the module boundary gate passes', gate.ok, gate.output.match(/^FAIL:.*$/m)?.[0] ?? gate.output.slice(-200)),
    check('it type-checks', types.ok, types.output.slice(0, 200)),
  ]
}
