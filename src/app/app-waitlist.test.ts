import { describe, expect, it, vi } from 'vitest'

import { cpuMs, ONE_PASS_MS } from '../lib/__fixtures__/cpuTime'

// POST /app-waitlist, up to the check of the address. Anybody can call it.
//
// WHAT THIS CANNOT OBSERVE. The limiter is a stand-in that refuses everybody, so an address
// that passes the check answers 429 and nothing is stored. `node scripts/gate-waitlist.mjs`
// covers the limiter and the row against a real Mongo.
vi.mock('../lib/waitlistLimit', () => ({
  trustedClientIp: () => '192.0.2.1',
  assertWaitlistAllowance: async () => false,
}))

import { Route } from './app-waitlist'

const post = async (email: string): Promise<number> => {
  const { POST } = (Route.options.server as { handlers: { POST: (ctx: { request: Request }) => Promise<Response> } })
    .handlers
  const request = new Request('https://e.example/app-waitlist', { method: 'POST', body: JSON.stringify({ email }) })
  return (await POST({ request })).status
}

describe('POST /app-waitlist: the address', () => {
  it('is checked in one pass, and only a wrong one is refused', async () => {
    const dots = '.'.repeat(100_000)
    const answers: Record<string, number> = {}
    const ms = await cpuMs(async () => {
      answers.wrong = await post(`a@${dots}@`)
      answers.right = await post(`a@b${'.'.repeat(100)}co`)
      answers.noDotInside = await post('a@.co')
    })
    expect(answers).toEqual({ wrong: 400, right: 429, noDotInside: 400 })
    expect(ms).toBeLessThan(ONE_PASS_MS)
  }, 60_000)
})

describe('POST /app-waitlist: the length of the address', () => {
  it('is refused over 254 characters', async () => {
    const ofLength = (n: number) => `a@b.${'c'.repeat(n - 4)}`
    expect([await post(ofLength(254)), await post(ofLength(255))]).toEqual([429, 400])
  })
})
