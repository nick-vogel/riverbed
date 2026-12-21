import type { Payload, PayloadRequest } from 'payload'

import type { User } from '../payload-types'

export type RouteAuth = {
  payload: Payload
  user: User
  req: PayloadRequest
}

// Resolves the caller of a request to a user, or to null when there is none.
// Session routes pass `payload.auth`; outbox routes pass `verifyOutboxToken`.
type CallerResolver = (payload: Payload, request: Request) => Promise<User | null>

// The auth preamble every `/app-*` route needs, in one place, so "does this
// route check auth?" has one answer.
//
// The return is `RouteAuth | Response`, not a throw and not a nullable user: the
// caller writes `if (auth instanceof Response) return auth`, so the
// unauthenticated path is impossible to forget and impossible to answer with
// the wrong status. The 401 body is what the reader's fetch wrappers and the
// bridge client already branch on.
//
// `req` is built here rather than lazily at each call site, because every caller
// needs it and it is what makes `overrideAccess: false` mean "as this user"
// instead of "as nobody". Building it costs no database work, so doing it before
// a route's body parsing rather than after changes nothing observable.
//
// The `payload` and `@payload-config` imports stay dynamic: these routes are
// bundled by TanStack Start and the config must not be pulled into a client
// graph. Callers import THIS module dynamically for the same reason.
export const authenticateRoute = async (
  resolveCaller: CallerResolver,
  request: Request,
): Promise<RouteAuth | Response> => {
  const { getPayload, createPayloadRequest } = await import('payload')
  const config = (await import('@payload-config')).default
  const payload = await getPayload({ config })

  const user = await resolveCaller(payload, request)
  if (!user) return Response.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const req = await createPayloadRequest({ payload, user })
  return { payload, user, req }
}

// Session auth: a logged-in reader holding a Payload JWT cookie or header.
export const authenticateAppRoute = (request: Request): Promise<RouteAuth | Response> =>
  authenticateRoute(async (payload, req) => (await payload.auth({ headers: req.headers })).user, request)
