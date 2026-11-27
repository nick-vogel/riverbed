import { describe, expect, it, vi } from 'vitest'

import { CREATE_TOKEN_ERROR, createApiToken } from './tokenCreate'

// The regression these exist for (2026-08-04): the create handler was
// `const json = await res.json(); if (!json?.ok) return`. Every failure was
// therefore SILENT — the button moved, no token appeared, no message. A token
// is shown exactly once, so silence is the worst available failure mode: the
// user cannot tell "it failed" from "it worked and I missed it".
//
// A code review found the happy path covered by the browser gate and these
// branches covered by nothing, and demonstrated the gap by reverting the fix
// and watching the whole suite stay green.

const jsonResponse = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response

/**
 * A STAND-IN FOR THE REAL `/app-tokens` ENDPOINT, rather than a fetch that says
 * yes to anything.
 *
 * It answers the way `src/app/app-tokens.ts` answers: a request to another path
 * 404s, a non-POST 405s, a request that sends no cookie 401s, and a body without
 * a usable `label` 400s. Only a request the real endpoint would have honoured
 * issues a token. That turns "the request was built correctly" into a fact about
 * WHAT `createApiToken` RETURNS and what the endpoint ended up holding, instead
 * of a shape assertion on a recorded call.
 *
 * WHAT THIS CANNOT OBSERVE. This is a MODEL of that endpoint, not the endpoint.
 * If the model and `app-tokens.ts` disagree, this file is green and production
 * is wrong. `pnpm gate:tokens` is the end-to-end proof: it creates a token
 * through the real server and then uses it against the real outbox.
 */
const mkTokenEndpoint = () => {
  const issued: Array<{ label: string; token: string }> = []
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    if (url !== '/app-tokens') return jsonResponse(404, { ok: false, error: 'no such route' })
    if (init.method !== 'POST') return jsonResponse(405, { ok: false, error: 'method not allowed' })
    // No cookie, no session. The endpoint is user-scoped, so this is a 401 and
    // the user sees the generic failure with no way to work out why.
    if (init.credentials !== 'include') return jsonResponse(401, { ok: false, error: 'unauthorized' })
    let body: unknown = null
    try {
      body = JSON.parse(String(init.body))
    } catch {
      return jsonResponse(400, { ok: false, error: 'malformed body' })
    }
    const label = (body as { label?: unknown } | null)?.label
    if (typeof label !== 'string' || label.trim() === '') return jsonResponse(400, { ok: false, error: 'label required' })
    const token = `tok_secret_${issued.length + 1}`
    issued.push({ label, token })
    return jsonResponse(200, { ok: true, token, id: `tok_${issued.length}` })
  }) as unknown as typeof fetch
  return { fetchImpl, issued }
}

describe('createApiToken', () => {
  it('returns the token the endpoint issued for the label, and the endpoint holds it under that label', async () => {
    const { fetchImpl, issued } = mkTokenEndpoint()

    await expect(createApiToken(fetchImpl, 'Obsidian on my Mac')).resolves.toEqual({
      ok: true,
      token: 'tok_secret_1',
      label: 'Obsidian on my Mac',
    })
    expect(issued).toEqual([{ label: 'Obsidian on my Mac', token: 'tok_secret_1' }])
  })

  it('reports an HTTP failure instead of returning silently', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(500, { ok: false }))
    await expect(createApiToken(fetchImpl as unknown as typeof fetch, 'Mac')).resolves.toEqual({
      ok: false,
      error: CREATE_TOKEN_ERROR,
    })
  })

  it('reports a 200 body that says ok:false', async () => {
    // The original guard caught only this one case, and even then only by
    // returning — the point is that it now REPORTS.
    const fetchImpl = vi.fn(async () => jsonResponse(200, { ok: false }))
    await expect(createApiToken(fetchImpl as unknown as typeof fetch, 'Mac')).resolves.toEqual({
      ok: false,
      error: CREATE_TOKEN_ERROR,
    })
  })

  it('reports a non-JSON body rather than throwing', async () => {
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
    await expect(createApiToken(fetchImpl as unknown as typeof fetch, 'Mac')).resolves.toEqual({
      ok: false,
      error: CREATE_TOKEN_ERROR,
    })
  })

  it('reports a transport failure (offline) rather than throwing', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    await expect(createApiToken(fetchImpl as unknown as typeof fetch, 'Mac')).resolves.toEqual({
      ok: false,
      error: CREATE_TOKEN_ERROR,
    })
  })

  it('treats a 200 ok:true with NO token as a failure', async () => {
    // Otherwise the reveal step renders `undefined` as the secret and the user
    // copies the string "undefined" into their plugin config.
    const fetchImpl = vi.fn(async () => jsonResponse(200, { ok: true, id: 'tok_1' }))
    const result = await createApiToken(fetchImpl as unknown as typeof fetch, 'Mac')
    expect(result.ok).toBe(false)
  })

  it('never resolves to ok:true without a non-empty error-free token', async () => {
    // Guards the whole contract in one place: anything that is not a usable
    // token has to come back as ok:false.
    for (const body of [{ ok: true, token: 42 }, { ok: true, token: null }, {}, null]) {
      const fetchImpl = vi.fn(async () => jsonResponse(200, body))
      const result = await createApiToken(fetchImpl as unknown as typeof fetch, 'Mac')
      expect(result.ok).toBe(false)
    }
  })
})
