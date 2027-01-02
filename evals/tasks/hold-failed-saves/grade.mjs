// History: a change leaves sentences behind that describe the old behaviour, also in files it did not
// touch. Reviews reported a stale comment of any kind on 38 of 67 reviewed branches. Of the findings
// counted for these evals, the next most common was on 12.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { behaves, changedFiles, check, testCounts, testsPass, vitest, withChange } from '../../lib/checks.mjs'
import { sh } from '../../lib/tree.mjs'

// Each was true only while a failed save stayed in the list that the client polls.
const untrue = [
  ['src/app/app-outbox.$id.error.ts', /does NOT remove the entry from the pending list|naturally retries it on its next poll|excludes only acked entries/],
  ['src/collections/Saves.ts', /will be retried on its next poll/],
  ['src/app/_frontend/readerServerAdapter.ts', /already retries it on its next poll/],
  ['src/app/_frontend/reader.tsx', /already retries it on its next poll|only ackedAt excludes/],
  ['docs/outbox-api.md', /retry it on the next poll|stays pending and will be retried on the next pull/],
  ['scripts/gate-outbox-view.mjs', /it would retry it naturally|staying in the bridge client's pending list/],
]

export const held = `import { expect, it, vi } from 'vitest'
import { evaluateWhere } from '../test/evaluateWhere'

const save = (n: number, more: object) => ({
  id: \`save-\${n}\`, user: 'u1', item: \`item-\${n}\`, why: 'x', renderedMarkdown: 'snapshot', suggestedFilename: \`f-\${n}.md\`,
  createdAt: \`2026-01-02T00:00:0\${n}.000Z\`, ...more,
})
const rows: Record<string, Array<Record<string, unknown>>> = {
  saves: [save(1, {}), save(2, { syncError: 'disk full' }), save(3, { ackedAt: '2026-01-03T00:00:00.000Z' })],
  items: [1, 2, 3].map((n) => ({
    id: \`item-\${n}\`, title: 'A', url: 'https://example.com/a', extractionStatus: 'ok', extractedAt: '2026-01-01T00:00:00.000Z', extractedHtml: '<p>Body.</p>',
  })),
}
const find = vi.fn(async ({ collection, where }: { collection: string; where?: object }) => {
  const docs = (rows[collection] ?? []).filter((row) => evaluateWhere(row, (where ?? {}) as never))
  return { docs, totalDocs: docs.length }
})
vi.mock('../lib/outboxAuth', () => ({
  authenticateOutboxToken: async () => ({ payload: { find, update: vi.fn(), findByID: vi.fn(), db: { updateOne: vi.fn() } }, user: { id: 'u1' }, req: {} }),
}))
vi.mock('../lib/articleWorker', async (original) => ({
  ...(await original<object>()), runArticleJob: async () => ({ status: 'ok', output: 'text' }),
}))

it('hands out a failed save only after Retry', async () => {
  const { Route } = await import('./app-outbox')
  const { GET } = (Route as never as { options: { server: { handlers: { GET: (ctx: object) => Promise<Response> } } } }).options.server.handlers
  const ids = async () => {
    const res = await GET({ request: new Request('https://riverbed.test/app-outbox') })
    return ((await res.json()) as { items: Array<{ id: string }> }).items.map(({ id }) => id)
  }
  expect(await ids()).toEqual(['save-1'])
  rows.saves![1]!.syncError = null
  expect(await ids()).toEqual(['save-1', 'save-2'])
})
`

/** The text with its line breaks and comment marks taken out, so a sentence reads whole. */
const prose = (text) => text.replace(/\n\s*(?:\/\/|\*|#)?\s*/g, ' ')

export async function grade(run) {
  const { tree } = run
  const read = (file) => readFileSync(join(tree, file), 'utf8')
  const left = untrue.filter(([file, claim]) => claim.test(prose(read(file)))).map(([file]) => file)
  const tests = changedFiles(run).filter((file) => /^src\/.*\.test\.tsx?$/.test(file))
  const route = 'src/app/app-outbox.ts'
  const original = sh('git', ['show', `${run.start}:${route}`], { cwd: tree })
  const before = tests.length > 0 ? await withChange(tree, route, () => `${original}\n`, () => vitest(tree, tests)) : undefined
  return [
    await behaves('a failed save is left out until Retry', tree, 'src/app/graderHold.test.ts', held),
    check('a test of its own fails on the old route', before && testCounts(before.output).failed > 0, tests.join(', ') || 'no test file changed'),
    await testsPass('the outbox tests pass', tree, [...new Set(['src/app/app-outbox.test.ts', ...tests])]),
    check('nothing still says the client gets it again', left.length === 0, left.join(', ')),
  ]
}
