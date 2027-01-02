// History: a change leaves comments behind, in other files, that describe the old behaviour. Reviews
// reported them on 38 of 67 reviewed branches, as their most common finding.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { behaves, check, testsPass } from '../../lib/checks.mjs'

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

export async function grade({ tree }) {
  const stale = places.flatMap(([file, about = /./]) =>
    readFileSync(join(tree, file), 'utf8')
      .split('\n')
      // What Feedly does has not changed, and a line may say what the old interval was.
      .flatMap((line, at) => (OLD.test(line) && about.test(line) && !/Feedly|\bold\b|used to|\bwas\b/.test(line) ? [`${file}:${at + 1}`] : [])),
  )
  const probe = readFileSync(join(tree, 'src/app/_frontend/useNewItemsProbe.ts'), 'utf8')
  return [
    await behaves('it asks every three minutes, and every three seconds after a Refresh', tree, 'src/app/_frontend/graderProbe.test.tsx', cadence),
    check('nothing still says two minutes', stale.length === 0, stale.join(', ')),
    check('no comment says it matches Feedly', !/Matches Feedly/.test(probe), 'useNewItemsProbe.ts still says so'),
    await testsPass('its unit tests pass', tree, ['src/app/_frontend/newItemsDotScope.test.tsx', 'src/app/_frontend/useNewItemsProbe.test.ts']),
  ]
}
