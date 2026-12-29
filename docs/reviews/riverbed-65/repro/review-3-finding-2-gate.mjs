// Review 3, finding 2. Runs gate-version-orphans.mjs on a copy of this lane's database while
// articles arrive for a real feed. Exit 0 when the gate passes, 1 when it fails.
// The copy is `<lane database>-attack`, dropped at the start and the end. No server is needed.
// `--jobs` lets rows arrive in the job queue in place of articles.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { MongoClient, ObjectId } from 'mongodb'

import { laneEnv } from '../../../../scripts/lib/lane.mjs'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const lane = laneEnv()
const url = new URL(lane.MONGODB_URL)
if (!['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('local databases only')
const client = await new MongoClient(lane.MONGODB_URL).connect()
const from = client.db()
url.pathname += '-attack'
const copy = client.db(url.pathname.slice(1))
const jobs = process.argv.includes('--jobs')

let status = 1
try {
  await copy.dropDatabase()
  for (const { name } of await from.listCollections().toArray()) {
    await copy.createCollection(name)
    const rows = await from.collection(name).find().toArray()
    if (rows.length) await copy.collection(name).insertMany(rows)
  }
  const feed = new ObjectId()
  await copy.collection('feeds').insertOne({ _id: feed, url: 'https://news.example.org/feed.xml', title: 'A real feed' })

  let arriving = true
  const arrivals = (async () => {
    while (arriving) {
      if (jobs) await copy.collection('payload-jobs').insertOne({})
      else await copy.collection('items').insertOne({ feed, url: `https://news.example.org/${new ObjectId()}` })
      await new Promise((done) => setTimeout(done, 40))
    }
  })()
  const gate = spawn(process.execPath, ['scripts/gate-version-orphans.mjs'], {
    cwd: root,
    env: { ...process.env, ...lane, MONGODB_URL: url.href },
  })
  let out = ''
  for (const stream of [gate.stdout, gate.stderr]) stream.on('data', (chunk) => (out += chunk))
  ;[status] = await once(gate, 'close')
  arriving = false
  await arrivals
  console.log(out.split('\n').filter((line) => /FAIL|PASSED/.test(line)).join('\n'))
} finally {
  await copy.dropDatabase()
  await client.close()
}
process.exit(status === 0 ? 0 : 1)
