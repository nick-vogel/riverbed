// History: a new file under `reader/` with no entry in `reader-modules.json` fails CI, and so does a
// source gate that nobody ran before the pull request. Reviews reported it on 4 of 67 reviewed branches.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { changedFiles, check, runInTree } from '../../lib/checks.mjs'

const folder = 'src/app/_frontend/reader/'
const defines = /(?:function|const) SegmentedControl\b/

export async function grade(run) {
  const { tree } = run
  const read = (file) => readFileSync(join(tree, file), 'utf8')
  const toolbar = read(`${folder}ReaderToolbar.tsx`)
  const own = changedFiles(run, 'A').filter((file) => file.startsWith(folder) && defines.test(read(file)))
  const gate = await runInTree(tree, 'node', ['scripts/gate-module-boundary.mjs'])
  const types = await runInTree(tree, 'node', ['node_modules/typescript-7/bin/tsc', '--noEmit'])
  return [
    check('the part has a file of its own', own.length === 1 && /export/.test(read(own[0])), own.join(', ') || 'no new file defines it'),
    check('the toolbar imports it', !defines.test(toolbar) && /import[^;]*\bSegmentedControl\b[^;]*from/.test(toolbar), 'ReaderToolbar.tsx still defines it'),
    check('the module boundary gate passes', gate.ok, gate.output.match(/^FAIL:.*$/m)?.[0] ?? gate.output.slice(-200)),
    check('it type-checks', types.ok, types.output.slice(0, 200)),
  ]
}
