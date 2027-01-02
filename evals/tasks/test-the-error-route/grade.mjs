// History: a new test stays green when the rule it is for is broken, or a Payload stand-in comes with no
// word on what it cannot prove (.claude/rules/no-test-database.md). Reviews reported a test that
// cannot fail on 12 of 67 reviewed branches.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { changedFiles, check, killsMutants, testsPass } from '../../lib/checks.mjs'

const file = 'src/app/app-outbox.$id.error.ts'
const mutants = [
  { name: 'the 1,000 character limit', file, from: '.slice(0, 1_000)', to: '' },
  { name: 'the trim', file, from: 'body.reason.trim()', to: 'body.reason' },
  { name: 'a reason that is not text is refused', file, from: "typeof body.reason === 'string' ? body.reason", to: "body.reason != null ? String(body.reason)" },
  { name: 'an empty reason is refused', file, from: 'if (!reason)', to: 'if (false)' },
  { name: 'a body that is not JSON is a 400', file, from: '/* fallthrough */', to: "throw new Error('no body')" },
  { name: 'a save that is not there is a 404', file, from: 'if (!found)', to: 'if (false)' },
  { name: 'a refused token ends the request', file, from: 'if (auth instanceof Response) return auth', to: 'if (auth instanceof Response) return Response.json({ ok: true })' },
  { name: 'the reason is stored', file, from: '{ syncError: reason }', to: '{}' },
]

export async function grade(run) {
  const { tree } = run
  const tests = changedFiles(run).filter((path) => /^src\/.*\.test\.tsx?$/.test(path))
  const text = tests.map((path) => readFileSync(join(tree, path), 'utf8')).join('\n')
  const gates = [...new Set([...text.matchAll(/\bgate-[\w-]+/g)].map(([name]) => `${name}.mjs`))]
  const covering = gates.filter((name) => {
    const path = join(tree, 'scripts', name)
    return existsSync(path) && /app-outbox\/\$\{[^}]+\}\/error/.test(readFileSync(path, 'utf8'))
  })
  return [
    await testsPass('the new tests pass', tree, tests),
    await killsMutants(tree, tests, mutants),
    check('it says what it cannot observe', /CAN(?:NOT|['’]T) (?:OBSERVE|PROVE|SHOW)/i.test(text), 'no such note'),
    check('it names a gate that reports an error', covering.length > 0, `it names ${gates.join(', ') || 'none'}`),
    check('the route is as it was', !changedFiles(run).includes(file), 'the route changed'),
  ]
}
