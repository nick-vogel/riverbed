import type { Endpoint, Payload, PayloadRequest } from 'payload'

// Unauthenticated liveness probe for the container orchestrator (Dokploy's health
// check, the image's own HEALTHCHECK, and anything watching from outside the box).
//
// Registered as a Payload `config.endpoints` entry rather than as a TanStack file
// route: `src/app/_payload/api.$.ts` is an `/api/*` catch-all that funnels every
// request under that prefix into Payload's handler, so a competing
// `src/app/api.health.ts` would depend on file-router precedence instead of on an
// explicit registration. Served at **GET /api/health**.
//
// It deliberately leaks nothing — no version, no environment, no error text. A
// database error message can carry the connection string, and this route is public.
// The body is the same two bytes in every deployment; the STATUS CODE is the signal.

/**
 * How long the database gets to answer before the probe calls it down.
 *
 * This bound is the whole reason the ping is wrapped. Measured with the Mongo
 * container stopped, an unbounded ping took **30.02s** to fail — mongoose's default
 * `serverSelectionTimeoutMS`. A health check that hangs for 30s is worse than one
 * that fails: every probe interval opens another request that outlives its own
 * timeout, so a database outage quietly turns into a pile of stuck connections
 * while the orchestrator learns nothing it could not have learned in three seconds.
 *
 * Precisely: this bounds the ROUTE, not the driver operation. The underlying
 * mongoose call still runs to its own 30s server-selection timeout in the
 * background. With a 30s probe interval that means roughly one in-flight operation
 * at a time instead of a growing pile — the accumulation is reduced, not
 * eliminated. Shortening the probe interval below the driver timeout brings it back.
 *
 * Kept comfortably under the image's `HEALTHCHECK --timeout=5s` so the route always
 * answers rather than being killed mid-flight.
 *
 * No production importer: exported so its unit test drives it directly (#112).
 */
export const PING_TIMEOUT_MS = 3000

type MongooseConnection = {
  db?: {
    admin: () => { command: (command: Record<string, unknown>) => Promise<unknown> }
  }
}

/** Reject if `work` has not settled within `ms`. Never leaves a timer armed. */
const withTimeout = async <T>(work: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`database did not answer within ${ms}ms`)), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * One real, time-bounded round trip to whatever database is configured. Without the
 * round trip the route would answer 200 from a process whose database is gone,
 * which is precisely the failure a health check exists to catch.
 *
 * No production importer: exported so its unit test drives it directly (#112).
 */
export const pingDatabase = async (payload: Payload): Promise<void> => {
  // The Mongo adapter exposes its mongoose connection. `admin().command({ping:1})`
  // is the cheapest possible proof the server is answering and reads no document.
  const connection = (payload.db as unknown as { connection?: MongooseConnection }).connection

  if (connection?.db) {
    await withTimeout(connection.db.admin().command({ ping: 1 }), PING_TIMEOUT_MS)
    return
  }

  // Any adapter that is not Mongo (payload.config.ts still carries a Postgres
  // fallback for a `MONGODB_URL`-less environment): a trivial count is the
  // portable equivalent round trip.
  await withTimeout(payload.count({ collection: 'users', overrideAccess: true }), PING_TIMEOUT_MS)
}

export const health: Endpoint = {
  path: '/health',
  method: 'get',
  handler: async (req: PayloadRequest) => {
    const headers = { 'Cache-Control': 'no-store' }

    try {
      await pingDatabase(req.payload)
      return Response.json({ ok: true }, { headers })
    } catch (err) {
      // Log the real cause where only the operator can read it.
      req.payload.logger.error({ err }, 'health check failed: database unreachable')
      return Response.json({ ok: false }, { status: 503, headers })
    }
  },
}
