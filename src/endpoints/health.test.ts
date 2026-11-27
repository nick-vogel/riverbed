import type { Payload } from 'payload'
import { describe, expect, it, vi } from 'vitest'
import { PING_TIMEOUT_MS, health, pingDatabase } from './health'

// Fakes stand in for a Payload instance: `pingDatabase` only ever touches
// `db.connection` and `count`, and a real instance would need a live database —
// which is the one thing these tests must be able to take away.
//
// The fakes below BEHAVE LIKE THE THING THEY REPLACE rather than saying yes to
// anything, so what the ping asked for is read off what it got back. A Mongo
// server answers `{ping:1}` and rejects an unknown command; an access-controlled
// `count` with no user is refused. There is deliberately no `count` on the Mongo
// fake, so a ping that read a document instead throws.
//
// WHAT THIS CANNOT OBSERVE. No test database, so these MODEL a server rather
// than being one. The end-to-end proof is the image's own HEALTHCHECK against a
// running container.
const mongoPayload = (command: () => Promise<unknown>): Payload =>
  ({
    db: {
      connection: {
        db: {
          admin: () => ({
            command: async (issued: Record<string, unknown>) => {
              if (issued?.ping !== 1) throw new Error(`no such command: ${JSON.stringify(issued)}`)
              return command()
            },
          }),
        },
      },
    },
  }) as unknown as Payload

const nonMongoPayload = (count: () => Promise<unknown>): Payload =>
  ({
    db: {},
    count: async (args: { collection?: string; overrideAccess?: boolean }) => {
      if (args?.collection !== 'users') throw new Error(`no such collection: ${String(args?.collection)}`)
      // The probe runs with no request user, so an unelevated count is refused.
      if (args?.overrideAccess !== true) throw new Error('Forbidden: users.read requires a user')
      return count()
    },
  }) as unknown as Payload

const requestFor = (payload: Payload) =>
  ({ payload: { ...payload, logger: { error: vi.fn() } } }) as unknown as Parameters<typeof health.handler>[0]

describe('pingDatabase', () => {
  it('completes a round trip a Mongo server would actually answer, reading no document', async () => {
    // The fake rejects anything but `{ping:1}` and has no `count` at all, so a
    // resolved call is proof the round trip was the cheap one.
    const command = vi.fn().mockResolvedValue({ ok: 1 })
    await expect(pingDatabase(mongoPayload(command))).resolves.toBeUndefined()
  })

  it('completes an ELEVATED round trip when the adapter exposes no mongoose connection', async () => {
    // The portable equivalent for the Postgres fallback `payload.config.ts` still
    // carries. The fake refuses an unelevated count the way access control does,
    // so a resolved call is proof the probe can run with no request user.
    const count = vi.fn().mockResolvedValue({ totalDocs: 0 })
    await expect(pingDatabase(nonMongoPayload(count))).resolves.toBeUndefined()
    expect(count).toHaveBeenCalledTimes(1)
  })

  it('rejects when the database rejects', async () => {
    const command = vi.fn().mockRejectedValue(new Error('connection refused'))
    await expect(pingDatabase(mongoPayload(command))).rejects.toThrow('connection refused')
  })

  // The regression this file exists for. With the Mongo container stopped, an
  // UNBOUNDED ping took 30.02s to fail (mongoose's default serverSelectionTimeoutMS),
  // so every orchestrator probe outlived its own timeout and piled up connections
  // instead of reporting a down database. The bound is what makes the route usable.
  //
  // Driven on FAKE TIMERS against `PING_TIMEOUT_MS` itself rather than through an
  // overridable bound. The override was the only caller of that parameter, and a
  // test that supplies its own window cannot notice the production default being
  // detached from the race — which is the mutant these two now kill.
  it('gives up on a hanging database instead of waiting for the driver', async () => {
    vi.useFakeTimers()
    try {
      const command = vi.fn().mockImplementation(() => new Promise(() => {}))
      const pinging = pingDatabase(mongoPayload(command))
      const asserted = expect(pinging).rejects.toThrow(`did not answer within ${PING_TIMEOUT_MS}ms`)
      await vi.advanceTimersByTimeAsync(PING_TIMEOUT_MS)
      await asserted
    } finally {
      vi.useRealTimers()
    }
  })

  it('bounds the fallback path too', async () => {
    vi.useFakeTimers()
    try {
      const count = vi.fn().mockImplementation(() => new Promise(() => {}))
      const pinging = pingDatabase(nonMongoPayload(count))
      const asserted = expect(pinging).rejects.toThrow(`did not answer within ${PING_TIMEOUT_MS}ms`)
      await vi.advanceTimersByTimeAsync(PING_TIMEOUT_MS)
      await asserted
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the default bound under the image HEALTHCHECK timeout of 5s', () => {
    expect(PING_TIMEOUT_MS).toBeLessThan(5000)
  })
})

describe('health endpoint', () => {
  it('is an unauthenticated GET at /health, so it answers on /api/health', () => {
    expect(health.path).toBe('/health')
    expect(health.method).toBe('get')
  })

  it('answers 200 {ok:true}, uncacheable, when the database responds', async () => {
    const response = await health.handler(requestFor(mongoPayload(() => Promise.resolve({ ok: 1 }))))
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    await expect(response.json()).resolves.toEqual({ ok: true })
  })

  it('answers 503 and leaks no error detail when the database is down', async () => {
    const response = await health.handler(
      requestFor(mongoPayload(() => Promise.reject(new Error('mongodb://user:pw@host/db refused')))),
    )
    expect(response.status).toBe(503)
    // The body must never carry the driver's message: it can contain the
    // connection string, and this route is public.
    await expect(response.json()).resolves.toEqual({ ok: false })
  })
})
