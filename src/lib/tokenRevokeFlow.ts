// The PATCH /api/api-tokens/:id revoke call, lifted out of the reader
// component so its FAILURE branches can be tested — the same seam, for the
// same reason, as `tokenCreate.ts`.
//
// **Why this is its own module.** The screen's revoke handler was a bare
// `await fetch(...)` with no result check: a failed revoke looked exactly like
// a successful one, and for a credential that is the worst available failure
// mode — the user believes a token is dead while it still authenticates.
// Inline in a 4,900-line component there is no seam to inject a failing fetch
// into, so the unhappy paths could not be pinned by a test. Here they can.
//
// Unlike the create path there is no orchestration layer on top of this
// (`tokenCreateFlow.ts` has no revoke sibling): a revoke has no dialog to go
// stale against, so no generation counter is needed. One call, a discriminated
// result, and the caller renders the failure.

type RevokeTokenResult = { ok: true } | { ok: false; error: string }

/**
 * The one message the UI shows for every way a revoke can fail.
 *
 * Deliberately identical across the branches: a transport error, a 500 and a
 * refused PATCH are the same event to the person at the screen, and
 * differentiating them would leak server detail into copy for no user gain.
 */
export const REVOKE_TOKEN_ERROR = 'Could not revoke that token. Try again.'

export const revokeApiToken = async (
  fetchImpl: typeof fetch,
  id: string,
): Promise<RevokeTokenResult> => {
  try {
    const res = await fetchImpl(`/api/api-tokens/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ revokedAt: new Date().toISOString() }),
    })
    // A non-JSON body is a real case, not paranoia: a proxy or an edge error
    // page returns HTML with a 5xx, and `res.json()` throws on it. Without the
    // catch that throw would escape as an unhandled rejection and the user
    // would once again see nothing.
    const json = await res.json().catch(() => null)
    if (!res.ok || json === null) {
      return { ok: false, error: REVOKE_TOKEN_ERROR }
    }
    return { ok: true }
  } catch {
    return { ok: false, error: REVOKE_TOKEN_ERROR }
  }
}
