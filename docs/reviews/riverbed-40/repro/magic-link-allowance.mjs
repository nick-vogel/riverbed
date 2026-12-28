// Run from the repo root: node docs/reviews/riverbed-40/repro/magic-link-allowance.mjs [--cleared]
// Replays gate-c-limits' seven magic-link sends, then the first one gate-a-methods makes from a
// browser, through the installed Better Auth with the rate rule read from src/lib/auth.ts.
// `--cleared` empties the counters in between, as the other gates do before they sign in.
import { readFileSync } from 'node:fs'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { magicLink } from 'better-auth/plugins'

process.env.NODE_ENV = 'development'
const rule = /'\/sign-in\/magic-link': \{ window: (\d+), max: (\d+) \}/.exec(readFileSync('src/lib/auth.ts', 'utf8'))
if (!rule) throw new Error('the magic-link rule moved in src/lib/auth.ts')

const db = { user: [], session: [], account: [], verification: [], rateLimit: [] }
const mail = []
const auth = betterAuth({
  baseURL: 'http://localhost:3000',
  secret: 'repro-only-secret-repro-only-secret',
  basePath: '/auth',
  database: memoryAdapter(db),
  rateLimit: {
    enabled: true,
    storage: 'database',
    customRules: { '/sign-in/magic-link': { window: Number(rule[1]), max: Number(rule[2]) } },
  },
  plugins: [magicLink({ sendMagicLink: async ({ email }) => void mail.push(email) })], // void: push returns a length nobody needs
})
const send = async (email, headers = {}) => {
  const res = await auth.handler(
    new Request('http://localhost:3000/auth/sign-in/magic-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ email, callbackURL: '/' }),
    }),
  )
  return res.status
}

const trip = []
for (let i = 1; i <= 7; i++) trip.push(await send(`gate-c-link-${i}@riverbed.test`))
if (process.argv.includes('--cleared')) db.rateLimit.length = 0
const browser = await send('gate-a-link@riverbed.test', { Origin: 'http://localhost:3000', 'User-Agent': 'Mozilla/5.0' })
console.log(`gate-c-limits sends: ${trip}`)
console.log(`gate-a-methods send: ${browser}, mail delivered: ${mail.includes('gate-a-link@riverbed.test')}`)
process.exit(browser === 200 ? 0 : 1)
