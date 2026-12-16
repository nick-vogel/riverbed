import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

const SRC = join(import.meta.dirname, '..')

// Recursive on purpose. A non-recursive scan of `src/app` passes a copy written
// in `src/app/_frontend/` or in `src/functions/`, and a copy in `src/functions/`
// is exactly what this scan found.
const sourceFiles = (dir: string): { file: string; source: string }[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    if (!/\.tsx?$/.test(entry.name) || entry.name.includes('.test.')) return []
    return [{ file: path.slice(SRC.length + 1), source: readFileSync(path, 'utf8') }]
  })

// `authenticateRoute` is the one place allowed to hold either preamble.
const HOME = 'lib/appRouteAuth.ts'

describe('the auth preamble lives in exactly one place', () => {
  it('nothing under src/ calls payload.auth except authenticateRoute', () => {
    const offenders = sourceFiles(SRC)
      .filter(({ file, source }) => file !== HOME && source.includes('payload.auth('))
      .map(({ file }) => file)
    expect(offenders).toEqual([])
  })

  it('no route under src/app builds its own local req', () => {
    // Scoped to src/app rather than all of src/: `lib/opml.ts` and
    // `lib/jobTasks.ts` build a req for a JOB's owner, which is a different
    // thing from authenticating a caller and is not what this rule governs.
    const offenders = sourceFiles(join(SRC, 'app'))
      .filter(({ source }) => source.includes('createPayloadRequest'))
      .map(({ file }) => file)
    expect(offenders).toEqual([])
  })

  it('nothing under src/ calls verifyOutboxToken except authenticateOutboxToken', () => {
    const offenders = sourceFiles(SRC)
      .filter(({ file, source }) => file !== 'lib/outboxAuth.ts' && file !== HOME && source.includes('verifyOutboxToken'))
      .map(({ file }) => file)
    expect(offenders).toEqual([])
  })
})

// The 401 body is a contract: the reader's fetch wrappers and the bridge client
// both branch on `{ ok: false, error: 'unauthorized' }` at status 401.
describe('authenticateRoute', () => {
  afterEach(() => {
    vi.doUnmock('payload')
    vi.doUnmock('@payload-config')
    vi.resetModules()
  })

  // A fake `createPayloadRequest` that behaves like the real one: it DERIVES the req
  // from what the code under test passed it, so the assertions below observe a
  // choice the code made rather than a value this test planted.
  const mockPayload = (authUser: unknown) => {
    vi.doMock('payload', () => ({
      getPayload: async () => ({ auth: async () => ({ user: authUser }), tag: 'payload-instance' }),
      createPayloadRequest: async ({ user, payload }: { user: unknown; payload: unknown }) => ({ user, payload }),
    }))
    vi.doMock('@payload-config', () => ({ default: {} }))
  }

  it('answers a 401 with the documented body when the caller resolves to nobody', async () => {
    mockPayload(null)
    const { authenticateRoute } = await import('./appRouteAuth')

    const result = await authenticateRoute(async () => null, new Request('http://localhost/app-save'))

    expect(result).toBeInstanceOf(Response)
    const res = result as Response
    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({ ok: false, error: 'unauthorized' })
  })

  it('scopes req to the caller the resolver returned, not to the session user', async () => {
    // The two differ on every /app-outbox route: the session is absent and the
    // token names the user. A req built from the wrong one would read another
    // tenant's rows under `overrideAccess: false`.
    mockPayload({ id: 'session-user' })
    const tokenUser = { id: 'token-user', role: 'reader' }
    const { authenticateRoute } = await import('./appRouteAuth')

    const result = await authenticateRoute(async () => tokenUser as never, new Request('http://localhost/app-outbox'))

    expect(result).not.toBeInstanceOf(Response)
    const auth = result as { user: { id: string }; req: { user: { id: string } } }
    expect(auth.user.id).toBe('token-user')
    expect(auth.req.user.id).toBe('token-user')
  })

  it('resolves the session user from the request headers for authenticateAppRoute', async () => {
    mockPayload({ id: 'session-user', role: 'reader' })
    const { authenticateAppRoute } = await import('./appRouteAuth')

    const result = await authenticateAppRoute(new Request('http://localhost/app-save'))

    expect(result).not.toBeInstanceOf(Response)
    expect((result as { user: { id: string } }).user.id).toBe('session-user')
  })
})
