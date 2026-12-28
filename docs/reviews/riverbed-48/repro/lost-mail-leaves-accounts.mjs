// Runs gate-opml-export with its third sign-in mail lost, then counts the accounts it left behind.
// Exits 1 while accounts are left. Needs this worktree's Mailpit and dev server. Run from the repo root:
//   PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-48/repro/lost-mail-leaves-accounts.mjs [gate file]
//
// The same file is the gate's preload: there it hides that one mail and changes nothing else.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)

if (process.argv[1] !== self) {
  const real = globalThis.fetch
  globalThis.fetch = async (url, init) =>
    /\/api\/v1\/search.*gate-export-admin/.test(String(url)) ? new Response('{"messages":[]}') : real(url, init)
} else {
  const { MongoClient } = await import('mongodb')
  const { mongoUrl } = await import('../../../../scripts/lib/lane.mjs')
  const { cleanupFixtures } = await import('../../../../scripts/_fixture-cleanup.mjs')

  const from = Date.now()
  const gate = process.argv[2] ?? 'scripts/gate-opml-export.mjs'
  const { status, stderr } = spawnSync(process.execPath, ['--import', self, gate], { encoding: 'utf8' })
  console.log(`${gate.split('/').at(-1)}: exit ${status}: ${stderr.split('\n').find((l) => /no sign-in code|FAIL|threw/.test(l)) ?? ''}`)

  const client = new MongoClient(mongoUrl())
  await client.connect()
  const rows = await client.db().collection('users').find({ email: /^gate-export-/ }).toArray()
  await client.close()
  const left = rows.map((u) => u.email).filter((email) => Number(/-(\d+)@/.exec(email)?.[1]) >= from)
  console.log(`accounts left behind: ${left.length} ${left.join(' ')}`)
  for (const email of left) await cleanupFixtures({ users: new RegExp(`^${email.replaceAll('.', '\\.')}$`) })
  process.exit(left.length === 0 ? 0 : 1)
}
