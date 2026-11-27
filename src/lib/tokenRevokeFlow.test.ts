import { describe, expect, it, vi } from 'vitest'

import { REVOKE_TOKEN_ERROR, revokeApiToken } from './tokenRevokeFlow'

// The regression these exist for (RVBD-56): the revoke handler was a bare
// `await fetch(...)` with no result check, so a failed revoke was SILENT and
// indistinguishable from a successful one. For a credential that is the worst
// failure mode there is — the user walks away believing a token is dead while
// it still authenticates. These pin the discriminated result and all three
// failure shapes by name.

const jsonResponse = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response

/**
 * A STAND-IN FOR THE REAL `api-tokens` REST COLLECTION, holding two token
 * documents, rather than a fetch that says yes to anything.
 *
 * It answers the way Payload's REST endpoint answers: another path 404s, a
 * non-PATCH 405s, a request with no cookie 401s (`api-tokens` update access is
 * owner-scoped), and a body that carries no usable `revokedAt` leaves the
 * document ALIVE while still returning the doc — which is exactly the shape that
 * would let a silent no-op read as a success.
 *
 * The observation is therefore the DOCUMENT: after a revoke, is the token
 * actually dead, and is it the right one.
 *
 * WHAT THIS CANNOT OBSERVE. This is a MODEL of that endpoint, not the endpoint,
 * and this repository has no test database. `pnpm gate:tokens` is the end-to-end
 * proof: it revokes a real token and asserts the next outbox request 401s.
 */
const mkTokenCollection = () => {
  const docs: Record<string, { id: string; revokedAt: string | null }> = {
    tok_1: { id: 'tok_1', revokedAt: null },
    tok_2: { id: 'tok_2', revokedAt: null },
  }
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const id = url.startsWith('/api/api-tokens/') ? url.slice('/api/api-tokens/'.length) : ''
    const doc = docs[id]
    if (!doc) return jsonResponse(404, { errors: [{ message: 'not found' }] })
    if (init.method !== 'PATCH') return jsonResponse(405, { errors: [{ message: 'method not allowed' }] })
    if (init.credentials !== 'include') return jsonResponse(403, { errors: [{ message: 'forbidden' }] })
    let body: unknown = null
    try {
      body = JSON.parse(String(init.body))
    } catch {
      return jsonResponse(400, { errors: [{ message: 'malformed body' }] })
    }
    const revokedAt = (body as { revokedAt?: unknown } | null)?.revokedAt
    if (typeof revokedAt === 'string' && !Number.isNaN(Date.parse(revokedAt))) doc.revokedAt = revokedAt
    return jsonResponse(200, { doc })
  }) as unknown as typeof fetch
  return { fetchImpl, docs }
}

describe('revokeApiToken', () => {
  it('leaves the named token revoked, and no other token touched', async () => {
    // The whole point of the call. A revoke that reported success while the
    // document stayed alive is the failure this module exists to make
    // impossible: the user walks away believing a credential is dead.
    const { fetchImpl, docs } = mkTokenCollection()

    await expect(revokeApiToken(fetchImpl, 'tok_1')).resolves.toEqual({ ok: true })

    expect(typeof docs.tok_1.revokedAt).toBe('string')
    expect(Number.isNaN(Date.parse(String(docs.tok_1.revokedAt)))).toBe(false)
    expect(docs.tok_2.revokedAt).toBeNull()
  })

  it('reports a non-2xx status instead of returning silently', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(500, { errors: [{ message: 'boom' }] }))
    await expect(revokeApiToken(fetchImpl as unknown as typeof fetch, 'tok_1')).resolves.toEqual({
      ok: false,
      error: REVOKE_TOKEN_ERROR,
    })
  })

  it('reports a refused PATCH (403), which is what access control actually produces', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(403, { errors: [{ message: 'forbidden' }] }))
    await expect(revokeApiToken(fetchImpl as unknown as typeof fetch, 'tok_1')).resolves.toEqual({
      ok: false,
      error: REVOKE_TOKEN_ERROR,
    })
  })

  it('reports a thrown fetch (offline) rather than throwing', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    await expect(revokeApiToken(fetchImpl as unknown as typeof fetch, 'tok_1')).resolves.toEqual({
      ok: false,
      error: REVOKE_TOKEN_ERROR,
    })
  })

  it('reports a malformed body rather than throwing', async () => {
    // A proxy or edge error page returns HTML with a 5xx and res.json() throws.
    // Unhandled, that rejection means the user sees nothing at all.
    const fetchImpl = vi.fn(
      async () =>
        ({
          ok: false,
          status: 502,
          json: async () => {
            throw new SyntaxError('Unexpected token < in JSON')
          },
        }) as unknown as Response,
    )
    await expect(revokeApiToken(fetchImpl as unknown as typeof fetch, 'tok_1')).resolves.toEqual({
      ok: false,
      error: REVOKE_TOKEN_ERROR,
    })
  })

  it('treats a 2xx whose body is not JSON as a failure', async () => {
    // A captive portal or interfering proxy can answer 200 with an HTML page.
    // A 200 that did not come from our server proves nothing about the token.
    const fetchImpl = vi.fn(
      async () =>
        ({
          ok: true,
          status: 200,
          json: async () => {
            throw new SyntaxError('Unexpected token < in JSON')
          },
        }) as unknown as Response,
    )
    await expect(revokeApiToken(fetchImpl as unknown as typeof fetch, 'tok_1')).resolves.toEqual({
      ok: false,
      error: REVOKE_TOKEN_ERROR,
    })
  })

  it('uses one uniform error string with no em-dash', async () => {
    // Spec S5: the three failure shapes are the same event to the person at
    // the screen. And the repo-wide copy rule: no em-dash in user-facing text.
    expect(REVOKE_TOKEN_ERROR).not.toContain('—')
    const shapes: Array<() => Promise<Response>> = [
      async () => jsonResponse(500, { ok: false }),
      async () => {
        throw new TypeError('Failed to fetch')
      },
      async () =>
        ({
          ok: false,
          status: 502,
          json: async () => {
            throw new SyntaxError('Unexpected token < in JSON')
          },
        }) as unknown as Response,
    ]
    for (const impl of shapes) {
      const result = await revokeApiToken(vi.fn(impl) as unknown as typeof fetch, 'tok_1')
      expect(result).toEqual({ ok: false, error: REVOKE_TOKEN_ERROR })
    }
  })
})
