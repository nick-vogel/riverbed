// Adversarial repro: two concurrent POST /api/users/first-register requests
// against an empty database on standalone MongoDB both succeed and both create
// admin accounts.
//
// Run from repo root (requires local Mongo on :27019 and port 3000 free):
//   node docs/reviews/fix/user-create-access/repro/adv-first-register-race.repro.mjs
import { spawn } from 'node:child_process'
import { MongoClient } from 'mongodb'

const STAMP = Date.now()
const DB = `riverbed-adv-repro-race-${STAMP}`
const MONGO_URL = `mongodb://localhost:27019/${DB}`
const BASE = 'http://localhost:3000'

const env = {
  ...process.env,
  BASE_URL: BASE,
  APP_URL: BASE,
  MAILPIT_URL: 'http://localhost:8025',
  MONGODB_URL: MONGO_URL,
  PAYLOAD_SECRET: 'adv-repro-payload-secret',
  BETTER_AUTH_SECRET: 'adv-repro-ba-secret',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  MAIL_FROM: 'Riverbed <riverbed@localhost>',
  VITE_OPENPANEL_API_URL: 'http://127.0.0.1:9/api',
  VITE_OPENPANEL_CLIENT_ID: '',
  REGISTRATION_OPEN: 'false',
  CRON_SECRET: 'adv-repro-cron-secret',
}

const logs = []
const child = spawn(process.execPath, ['scripts/dev.mjs'], {
  cwd: process.cwd(),
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
})
child.stdout.on('data', (d) => logs.push(d.toString()))
child.stderr.on('data', (d) => logs.push(d.toString()))

const stopServer = async () => {
  if (child.exitCode !== null) return
  child.kill('SIGTERM')
  await new Promise((resolve) => {
    const t = setTimeout(() => {
      try { child.kill('SIGKILL') } catch {}
      resolve()
    }, 5000)
    child.once('exit', () => { clearTimeout(t); resolve() })
  })
}

const post = async (path, body) => {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}

try {
  let ready = false
  for (let i = 0; i < 180; i++) {
    try {
      const r = await fetch(`${BASE}/login`)
      if (r.status === 200) { ready = true; break }
    } catch {}
    if (child.exitCode !== null) throw new Error(`dev server exited ${child.exitCode}:\n${logs.join('')}`)
    await new Promise((r) => setTimeout(r, 500))
  }
  if (!ready) throw new Error(`dev server timed out:\n${logs.join('')}`)

  // Warm the /api/users route so Vite compilation does not serialize the two requests.
  await fetch(`${BASE}/api/users/init`)

  const [a, b] = await Promise.all([
    post('/api/users/first-register', { email: `race-a-${STAMP}@riverbed.test`, password: 'race-pw-1', name: 'Race A' }),
    post('/api/users/first-register', { email: `race-b-${STAMP}@riverbed.test`, password: 'race-pw-2', name: 'Race B' }),
  ])

  const client = new MongoClient(MONGO_URL)
  await client.connect()
  const users = await client.db().collection('users').find({}, { projection: { email: 1, role: 1 } }).toArray()
  await client.close()

  console.log(JSON.stringify({ statusA: a.status, statusB: b.status, userCount: users.length, users }))

  if (users.length !== 1) {
    console.error(`FAIL: expected exactly 1 user from concurrent first-register on an empty DB, got ${users.length}`)
    process.exitCode = 1
  } else {
    console.log('PASS: only 1 user created')
  }
} finally {
  await stopServer()
  const client = new MongoClient(MONGO_URL)
  await client.connect()
  await client.db().dropDatabase()
  await client.close()
}
