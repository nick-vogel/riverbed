import { createHash } from 'node:crypto'
import type { Payload } from 'payload'

import type { User } from '../payload-types'
import type { RouteAuth } from './appRouteAuth'
import { authenticateRoute } from './appRouteAuth'

// Outbox API tokens use `Authorization: Token <token>` — deliberately NOT
// `Bearer` or `JWT`. Payload's own extractJWT only matches those two literal
// header prefixes (node_modules/payload/dist/auth/extractJWT.js), so a
// `Token`-scheme header is structurally invisible to every other route's
// session auth — no JWT verification is ever attempted on it. See the phase
// plan's binding "Access + reuse boundaries" for the full reasoning and the
// Payload source citations.
export const verifyOutboxToken = async (payload: Payload, request: Request): Promise<User | null> => {
  const header = request.headers.get('authorization')
  if (!header?.startsWith('Token ')) return null
  const rawToken = header.slice('Token '.length).trim()
  if (!rawToken) return null
  const tokenHash = createHash('sha256').update(rawToken).digest('hex')

  // No session exists yet at this point in the request, so this lookup runs
  // with overrideAccess: true — there is nothing to scope it to.
  const found = await payload.find({
    collection: 'api-tokens',
    where: { and: [{ tokenHash: { equals: tokenHash } }, { revokedAt: { exists: false } }] },
    limit: 1,
    depth: 1,
    overrideAccess: true,
  })
  const tokenDoc = found.docs[0]
  if (!tokenDoc) return null
  return typeof tokenDoc.user === 'object' ? tokenDoc.user : null
}

// Token auth: a bridge client holding an outbox API token. The token-scheme twin
// of `authenticateAppRoute`, sharing its body so the 401 and the `req` exist
// once. A token resolves to a real user, so `req` scopes every subsequent
// `overrideAccess: false` read to that user's own rows; a route that genuinely
// needs to cross tenants asks for `overrideAccess: true` at its own call site.
export const authenticateOutboxToken = (request: Request): Promise<RouteAuth | Response> =>
  authenticateRoute(verifyOutboxToken, request)
