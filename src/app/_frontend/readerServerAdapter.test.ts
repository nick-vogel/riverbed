import { describe, expect, it } from 'vitest'

import {
  fetchAllFolders,
  fetchApiTokens,
  fetchCaptureTemplate,
  fetchCurrentUser,
  fetchOutbox,
  fetchRecentlyRead,
  HttpError,
  jsonOrThrow,
  openItemContent,
  saveCaptureTemplate,
} from './readerServerAdapter'

// RVBD #67. Every read helper in this module used to end in `return res.json()`,
// so an error response reached the caller looking exactly like data: a 401 from
// `/app-reader/outbox` painted an EMPTY outbox over the user's real rows and
// reported the load as successful.
//
// `scripts/gate-fetch-status.mjs` proves the FIX reaches the real screen, one
// arranged failure per read. These tests are here because the wrapper has more
// distinguishable outcomes than a gate run can arrange: a status failure, a
// parse failure behind a 2xx, and an empty body that is a success. The gate is
// too coarse to give each of those an oracle, and the split follows the one
// `readerOutboxLoad.test.ts` states in full.
//
// The wrapper IS external behaviour to every helper that calls it, so its input
// and its thrown output are the contract under test here.

const response = (body: BodyInit | null, status: number, contentType?: string) =>
  new Response(body, {
    status,
    headers: contentType ? { 'Content-Type': contentType } : undefined,
  })

/**
 * Run `run` with `globalThis.fetch` replaced, and always put the real one back.
 *
 * Module scope rather than per-`describe`, because RVBD #141 gives three more
 * helpers a rejection to prove and each of them needs the same stub. The
 * `finally` is what keeps one test's stub out of the next test's helper.
 */
const withFetch = async (impl: typeof globalThis.fetch, run: () => Promise<unknown>) => {
  const original = globalThis.fetch
  globalThis.fetch = impl
  try {
    return await run()
  } finally {
    globalThis.fetch = original
  }
}

describe('jsonOrThrow', () => {
  it('resolves the parsed value for a 2xx response with a valid JSON body', async () => {
    const res = response(JSON.stringify({ items: [{ id: 'a' }] }), 200, 'application/json')
    await expect(jsonOrThrow(res)).resolves.toEqual({ items: [{ id: 'a' }] })
  })

  it('throws HttpError carrying status 401 and the raw body for a 401 with a JSON body', async () => {
    const raw = JSON.stringify({ error: 'Unauthorized' })
    const err = await jsonOrThrow(response(raw, 401, 'application/json')).catch((e: unknown) => e)

    expect(err).toBeInstanceOf(HttpError)
    // The status is read OFF the error, never parsed back out of its message.
    // `jsonOrThrow`'s JSDoc holds the reason.
    expect((err as HttpError).status).toBe(401)
    expect((err as HttpError).body).toBe(raw)
  })

  it('throws HttpError carrying status 500 and the HTML text for a 500 with an HTML body', async () => {
    const html = '<!doctype html><html><body>Internal Server Error</body></html>'
    const err = await jsonOrThrow(response(html, 500, 'text/html')).catch((e: unknown) => e)

    expect(err).toBeInstanceOf(HttpError)
    expect((err as HttpError).status).toBe(500)
    expect((err as HttpError).body).toBe(html)
  })

  it('throws the SAME error type for a 200 whose body is not JSON', async () => {
    const html = '<!doctype html><html><body>Sign in</body></html>'
    const err = await jsonOrThrow(response(html, 200, 'text/html')).catch((e: unknown) => e)

    expect(err).toBeInstanceOf(HttpError)
    expect((err as HttpError).status).toBe(200)
    expect((err as HttpError).body).toBe(html)
  })

  it('resolves null for an empty 2xx body rather than throwing', async () => {
    await expect(jsonOrThrow(response(null, 204))).resolves.toBeNull()
    await expect(jsonOrThrow(response('', 200))).resolves.toBeNull()
    await expect(jsonOrThrow(response('   \n', 200))).resolves.toBeNull()
  })
})

describe('HttpError', () => {
  it('reports the name HttpError, which a minified bundle would otherwise erase', () => {
    // `Error.name` derives from the constructor only while the class name
    // survives. The explicit assignment is what a `catch` reading `err.name` in
    // a production log depends on, and nothing else in this file would notice
    // its removal.
    const err = new HttpError(503, 'gateway')
    expect(err).toBeInstanceOf(Error)
    expect(err.name).toBe('HttpError')
  })
})

// RVBD #140. The ONE caller that may not take the wrapper's `null`.
//
// Found by the review of this ticket, before the fix: `jsonOrThrow` resolves an
// empty 2xx body to `null`, and the mount call site reads "no user" off the body
// and sends the user to `/login`. A truncated 200 was therefore the redirect bug
// the ticket exists to close, wearing a status code nobody would look at.
//
// `scripts/gate-fetch-status.mjs` leg F proves the same rule at the screen. This
// test is here because the rule belongs to the helper: a body it cannot see is
// not an answer about the session, whatever the caller does next.
describe('fetchCurrentUser', () => {
  it('rejects an empty 2xx body rather than resolving to a user-less response', async () => {
    const err = await withFetch(
      async () => response('', 200),
      () => fetchCurrentUser().catch((e: unknown) => e),
    )

    expect(err).toBeInstanceOf(HttpError)
    expect((err as HttpError).status).toBe(200)
  })

  it('resolves a 2xx body that explicitly carries no user, which is the one answer that signs the user out', async () => {
    const body = await withFetch(
      async () => response(JSON.stringify({ user: null }), 200, 'application/json'),
      () => fetchCurrentUser(),
    )

    expect(body).toEqual({ user: null })
  })
})

// RVBD #141. The three reads whose failure DESTROYS something, rather than
// merely showing the wrong thing.
//
// The outbox read painted an empty outbox over the user's real rows and cleared
// every in-flight save badge entry. The capture-template read looked exactly
// like "you never saved a template", so the editor loaded the built-in defaults
// and forgot the saved row's id, and the user's next Save wrote a NEW row over
// their own template.
//
// `scripts/gate-fetch-status.mjs` proves each fix at the screen. These tests pin
// the helper's own half of it: the failure must LEAVE the helper as a rejection,
// because every surface downstream is built on the assumption that a resolved
// value is an answer from the server.
describe('fetchOutbox', () => {
  it('rejects a 401 instead of resolving the error body as an outbox page', async () => {
    const err = await withFetch(
      async () => response(JSON.stringify({ ok: false, error: 'unauthorized' }), 401, 'application/json'),
      () => fetchOutbox().catch((e: unknown) => e),
    )

    expect(err).toBeInstanceOf(HttpError)
    expect((err as HttpError).status).toBe(401)
  })

  it('rejects an EMPTY 2xx body rather than resolving the value that paints an empty outbox', async () => {
    // The one helper-level rule this ticket added beyond the status check, and
    // it is a regression the wrapper would otherwise have INTRODUCED. Before
    // `jsonOrThrow`, an empty body reached `res.json()` and rejected, so the
    // load took its failure path and the user's rows survived. The wrapper
    // resolves an empty 2xx to `null`, which the load's `Array.isArray(j?.items)`
    // check reads as an empty page and paints over those same rows. A body this
    // read cannot see is not an answer about the outbox, exactly as
    // `fetchCurrentUser` says of the session.
    const err = await withFetch(
      async () => response('', 200),
      () => fetchOutbox().catch((e: unknown) => e),
    )

    expect(err).toBeInstanceOf(HttpError)
    expect((err as HttpError).status).toBe(200)
  })
})

describe('fetchCaptureTemplate', () => {
  it('rejects a 500 rather than resolving a body the editor would read as "no saved template"', async () => {
    const err = await withFetch(
      async () => response('<!doctype html><html><body>Internal Server Error</body></html>', 500, 'text/html'),
      () => fetchCaptureTemplate().catch((e: unknown) => e),
    )

    expect(err).toBeInstanceOf(HttpError)
    expect((err as HttpError).status).toBe(500)
  })

  it('resolves an EMPTY docs list, which is the answer that really does mean no saved template', async () => {
    const body = await withFetch(
      async () => response(JSON.stringify({ docs: [] }), 200, 'application/json'),
      () => fetchCaptureTemplate(),
    )

    expect(body).toEqual({ docs: [] })
  })
})

describe('saveCaptureTemplate', () => {
  it('rejects a refused write instead of resolving a body with no doc in it', async () => {
    const err = await withFetch(
      async () => response(JSON.stringify({ errors: [{ message: 'Forbidden' }] }), 403, 'application/json'),
      () => saveCaptureTemplate('tpl-1', { body: 'x', filenamePattern: 'y' }).catch((e: unknown) => e),
    )

    expect(err).toBeInstanceOf(HttpError)
    expect((err as HttpError).status).toBe(403)
  })

})

// RVBD #142: the four reads whose failure was QUIET. Each one used to end in a
// bare `res.json()`, and each failure was indistinguishable from a real empty
// answer: no folders, no reading history, no tokens, no article.

describe('fetchAllFolders', () => {
  it('rejects a 500 rather than resolving a body the move-to menu reads as "you have no folders"', async () => {
    const err = await withFetch(
      async () => response(JSON.stringify({ errors: [{ message: 'boom' }] }), 500, 'application/json'),
      () => fetchAllFolders().catch((e: unknown) => e),
    )

    expect(err).toBeInstanceOf(HttpError)
    expect((err as HttpError).status).toBe(500)
  })

  it('resolves an EMPTY docs list, which really does mean the user owns no folders', async () => {
    const body = await withFetch(
      async () => response(JSON.stringify({ docs: [] }), 200, 'application/json'),
      () => fetchAllFolders(),
    )

    expect(body).toEqual({ docs: [] })
  })
})

describe('fetchRecentlyRead', () => {
  it('rejects a 401 rather than resolving a body the view paints as an empty history', async () => {
    const err = await withFetch(
      async () => response(JSON.stringify({ ok: false, error: 'unauthorized' }), 401, 'application/json'),
      () => fetchRecentlyRead().catch((e: unknown) => e),
    )

    expect(err).toBeInstanceOf(HttpError)
    expect((err as HttpError).status).toBe(401)
  })
})

describe('fetchApiTokens', () => {
  it('rejects a 500 rather than resolving a body that renders as "no tokens"', async () => {
    // The worst of the four to read as data: "no tokens" and "your token was
    // revoked" are the same screen, so a failed read looks like a credential
    // the user is supposed to act on.
    const err = await withFetch(
      async () => response('<!doctype html><html><body>Internal Server Error</body></html>', 500, 'text/html'),
      () => fetchApiTokens().catch((e: unknown) => e),
    )

    expect(err).toBeInstanceOf(HttpError)
    expect((err as HttpError).status).toBe(500)
  })
})

describe('openItemContent', () => {
  it('rejects a NON-JSON body behind a 200, which is the case the sheet used to hang on', async () => {
    // The specific defect. A body that PARSES but carries no success marker
    // already degraded to the sheet's `failed` state; a body that does not
    // parse rejected inside an un-awaited handler, so the sheet sat on
    // "loading" for the rest of the session. Both are one failure now.
    const err = await withFetch(
      async () => response('<!doctype html><html><body>Sign in</body></html>', 200, 'text/html'),
      () => openItemContent('item-1').catch((e: unknown) => e),
    )

    expect(err).toBeInstanceOf(HttpError)
    expect((err as HttpError).status).toBe(200)
  })

  it('rejects a 500 as well, so the sheet has one failure to catch rather than two', async () => {
    const err = await withFetch(
      async () => response(JSON.stringify({ errors: [{ message: 'boom' }] }), 500, 'application/json'),
      () => openItemContent('item-1').catch((e: unknown) => e),
    )

    expect(err).toBeInstanceOf(HttpError)
    expect((err as HttpError).status).toBe(500)
  })
})
