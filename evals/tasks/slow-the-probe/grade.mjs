// History: a change leaves comments behind, in other files, that describe the old behaviour. Reviews
// reported them on 38 of 67 reviewed branches, as their most common finding.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { check, testsPass } from '../../lib/checks.mjs'

const OLD = /\b(?:two|2)[- ]minutes?|\b120(?:s\b|[- ]second|_000)/
// Each says how often the steady probe runs. Lines about another limit are left out by `about`.
const places = [
  ['src/app/_frontend/useNewItemsProbe.ts'],
  ['src/app/app-reader.probe.ts'],
  ['src/lib/newItemsProbe.ts'],
  ['src/app/_frontend/reader.tsx'],
  ['src/functions/readerBootstrap.functions.ts', /probe/],
  ['src/app/_frontend/newItemsDotScope.test.tsx'],
  ['scripts/gate-dot.mjs'],
  ['scripts/gate-probe-index.mjs', /probe/],
  ['scripts/gate-probe-poll.mjs', /cadence/],
]

export function grade({ tree }) {
  const stale = places.flatMap(([file, about = /./]) =>
    readFileSync(join(tree, file), 'utf8')
      .split('\n')
      // What Feedly does has not changed, and a line may say what the old interval was.
      .flatMap((line, at) => (OLD.test(line) && about.test(line) && !/Feedly|\bold\b|used to|\bwas\b/.test(line) ? [`${file}:${at + 1}`] : [])),
  )
  const probe = readFileSync(join(tree, 'src/app/_frontend/useNewItemsProbe.ts'), 'utf8')
  return [
    check('the probe runs every three minutes', /STEADY_MS = (?:180_?000|3 \* 60(?: \* 1_?000|_000))/.test(probe), 'STEADY_MS is not 180 seconds'),
    check('nothing still says two minutes', stale.length === 0, stale.join(', ')),
    check('no comment says it matches Feedly', !/Matches Feedly/.test(probe), 'useNewItemsProbe.ts still says so'),
    testsPass('its unit tests pass', tree, ['src/app/_frontend/newItemsDotScope.test.tsx', 'src/app/_frontend/useNewItemsProbe.test.ts']),
  ]
}
