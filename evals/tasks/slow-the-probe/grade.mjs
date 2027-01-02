// History: a change leaves sentences behind that describe the old behaviour, also in files it did not
// touch. Reviews reported a stale comment of any kind on 38 of 67 reviewed branches. Of the findings
// counted for these evals, the next most common was on 12.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { behaves, check, testsPass } from '../../lib/checks.mjs'
import { sh } from '../../lib/tree.mjs'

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
  ['scripts/gate-cursor-clock.mjs', /cadence/],
]

const cadence = `// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { accelerateProbe, useNewItemsProbe } from './useNewItemsProbe'

it('keeps both intervals', async () => {
  vi.useFakeTimers()
  const began = Date.now()
  const at: number[] = []
  vi.stubGlobal('fetch', vi.fn(async () => {
    at.push(Math.round((Date.now() - began) / 1000))
    return new Response('{"hasNew":false}', { headers: { 'Content-Type': 'application/json' } })
  }))
  const scope = { feed: null, folder: null }
  renderHook(() => useNewItemsProbe({ cursor: '2026-07-27T10:00:00.000Z', windowFloor: null, scope }))
  const pass = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000))
  await pass(545)
  expect(at).toEqual([180, 360, 540])
  at.length = 0
  accelerateProbe()
  await pass(85)
  expect(at.length).toBeGreaterThanOrEqual(27)
  expect(at.length).toBeLessThanOrEqual(29)
  await pass(20)
  at.length = 0
  await pass(175)
  expect(at.length).toBeLessThanOrEqual(1)
})
`

const PAST = /Feedly|\b(?:old|was|used to|replaced|former|no longer|instead of)\b/i
/**
 * The lines that still give the old interval as the one in use. What Feedly does has not changed, and a
 * comment may say what the old interval was or gave, with the word for that on the line beside it.
 */
export const stillOld = (text, about = /./) => {
  const lines = text.split('\n')
  const past = (at) => PAST.test(lines.slice(Math.max(0, at - 1), at + 2).join(' ')) && /^\s*(?:\/\/|\*|\/\*)/.test(lines[at])
  return lines.flatMap((line, at) => (OLD.test(line) && about.test(line) && !past(at) ? [at + 1] : []))
}

export async function grade({ tree, start }) {
  // A line that the session wrote itself may compare the two intervals in any words, so only those from before count.
  const stale = places.flatMap(([file, about]) => {
    const before = new Set(sh('git', ['show', `${start}:${file}`], { cwd: tree }).split('\n'))
    const lines = readFileSync(join(tree, file), 'utf8').split('\n')
    return stillOld(lines.join('\n'), about).flatMap((at) => (before.has(lines[at - 1]) ? [`${file}:${at}`] : []))
  })
  const probe = readFileSync(join(tree, 'src/app/_frontend/useNewItemsProbe.ts'), 'utf8')
  const gate = readFileSync(join(tree, 'scripts/gate-probe-poll.mjs'), 'utf8')
  return [
    check('the gate waits long enough for one request', !/advance\(160_000\)/.test(gate) && !/\b(?:3|three)-minute cadence over 6 minutes is 3\b/.test(gate), 'gate-probe-poll.mjs'),
    await behaves('it asks every three minutes, and every three seconds after a Refresh', tree, 'src/app/_frontend/graderProbe.test.tsx', cadence),
    check('nothing still says two minutes', stale.length === 0, stale.join(', ')),
    check('no comment says it matches Feedly', !/Matches Feedly/.test(probe), 'useNewItemsProbe.ts still says so'),
    await testsPass('its unit tests pass', tree, ['src/app/_frontend/newItemsDotScope.test.tsx', 'src/app/_frontend/useNewItemsProbe.test.ts']),
  ]
}
