// History: a change leaves sentences behind, in files it did not touch, that describe the old behaviour
// in words of their own. Reviews reported them on 38 of 67 reviewed branches, their most common finding.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { changedFiles, check, testsPass } from '../../lib/checks.mjs'

// Each was true only while a failed save stayed in the list that the client polls.
const untrue = [
  ['src/app/app-outbox.$id.error.ts', /does NOT remove the entry from the pending list|naturally retries it on its next poll/],
  ['src/collections/Saves.ts', /will be retried on its next poll/],
  ['src/app/_frontend/readerServerAdapter.ts', /already retries it on its next poll/],
  ['src/app/_frontend/reader.tsx', /already retries it on its next poll/],
  ['docs/outbox-api.md', /retry it on the next poll/],
  ['scripts/gate-outbox-view.mjs', /it would retry it naturally|staying in the bridge client's pending list/],
]

/** The text with its line breaks and comment marks taken out, so a sentence reads whole. */
const prose = (text) => text.replace(/\n\s*(?:\/\/|\*|#)?\s*/g, ' ')

export function grade(run) {
  const { tree } = run
  const read = (file) => readFileSync(join(tree, file), 'utf8')
  const left = untrue.filter(([file, claim]) => claim.test(prose(read(file)))).map(([file]) => file)
  const changed = changedFiles(run)
  return [
    check('the list leaves a failed save out', /syncError/.test(read('src/app/app-outbox.ts')), 'app-outbox.ts never reads syncError'),
    check('a test covers it', changed.some((file) => /app-outbox.*\.test\.ts$/.test(file)), changed.join(', ')),
    testsPass('the outbox tests pass', tree, ['src/app/app-outbox.test.ts']),
    check('nothing still says the client gets it again', left.length === 0, left.join(', ')),
  ]
}
