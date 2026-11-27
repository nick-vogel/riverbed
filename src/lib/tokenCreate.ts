// The POST /app-tokens call, lifted out of the reader component so its FAILURE
// branches can be tested.
//
// **Why this is its own module.** The screen's original defect was that a
// failed create returned silently (`if (!json?.ok) return`): the button moved,
// no token appeared, and nothing said why. That is the bug this file exists to
// prevent regressing — and it could not be pinned by a test while it lived
// inline in a 4,900-line component, because there is no seam to inject a
// failing fetch into. The happy path is covered by the browser gate; the
// unhappy ones are covered here, which is the only place they can be.
//
// The shape is a discriminated result rather than a thrown error: every caller
// has to render the failure, and an exception would let one forget.

// `id` is deliberately NOT carried. The endpoint returns one, but nothing here
// consumes it — the list reload is what puts the new row on screen — and an
// earlier version passed it through as `String(json.id)`, which silently
// produces the string "undefined" when the field is absent. A field no caller
// reads is not worth a value that can lie.
export type CreateTokenResult = { ok: true; token: string; label: string } | { ok: false; error: string }

/**
 * The one message the UI shows for every way a create can fail.
 *
 * Deliberately identical across the branches: a transport error, a 500 and a
 * `{ok:false}` body are the same event to the person at the screen, and
 * differentiating them would leak server detail into copy for no user gain.
 */
export const CREATE_TOKEN_ERROR = 'Could not create that token. Try again.'

/**
 * @param label already trimmed and non-empty — the caller guards this, and
 * `app-tokens.ts` rejects a blank one server-side regardless.
 */
export const createApiToken = async (
  fetchImpl: typeof fetch,
  label: string,
): Promise<CreateTokenResult> => {
  try {
    const res = await fetchImpl('/app-tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ label }),
    })
    // A non-JSON body is a real case, not paranoia: a proxy or an edge error
    // page returns HTML with a 5xx, and `res.json()` throws on it. Without the
    // catch that throw would escape as an unhandled rejection and the user
    // would once again see nothing.
    const json = await res.json().catch(() => null)
    if (!res.ok || !json?.ok || typeof json.token !== 'string') {
      return { ok: false, error: CREATE_TOKEN_ERROR }
    }
    return { ok: true, token: json.token, label }
  } catch {
    return { ok: false, error: CREATE_TOKEN_ERROR }
  }
}
