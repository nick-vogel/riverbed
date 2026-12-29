import { describe, expect, it, vi } from 'vitest'

import { Users } from './index'

const assignRoleOnCreate = Users.hooks!.beforeChange![0]!

const run = (totalDocs: number, user: { role?: string } | null = null) => {
  const count = vi.fn(async () => ({ totalDocs }))
  const req = { user, payload: { count } }
  const data = { email: 'reader@example.com', role: 'admin' }
  return {
    count,
    req,
    result: assignRoleOnCreate({ data, operation: 'create', req } as never),
  }
}

describe('users auth', () => {
  it('keeps JWT sessions off, so a stateless Authorization token still authenticates', () => {
    expect(Users.auth).toMatchObject({ useSessions: false })
  })
})

// `REGISTRATION_OPEN` only reaches Better Auth. Open create access here let anyone
// POST an email and a password to `/api/users` and sign in, with registration closed.
//
// Payload's own default for `unlock` lets every signed-in user in this collection clear
// anyone's failed-login lock, because it takes the admin collection to hold only admins.
//
// WHAT THIS CANNOT OBSERVE. There is no Payload or database here, so nothing below
// proves that a route applies these rules. `node scripts/access-matrix.mjs` covers
// both routes. Creating a user through GraphQL or the admin panel has no gate, so
// check those by hand.
describe.each(['create', 'unlock'] as const)('users %s access', (operation) => {
  const isAllowed = (user: { role?: string } | null) => Users.access?.[operation]?.({ req: { user } } as never)

  it('refuses an anonymous caller', () => {
    expect(isAllowed(null)).toBe(false)
  })

  it('refuses a signed-in reader', () => {
    expect(isAllowed({ role: 'reader' })).toBe(false)
  })

  it('allows an admin', () => {
    expect(isAllowed({ role: 'admin' })).toBe(true)
  })
})

describe('assignRoleOnCreate', () => {
  it('counts every user, because an anonymous first-register cannot read the collection', async () => {
    const { count, req, result } = run(0)
    await expect(result).resolves.toMatchObject({ role: 'admin' })
    expect(count).toHaveBeenCalledWith({ collection: 'users', overrideAccess: true, req })
  })

  it('keeps a later non-admin create as a reader', async () => {
    const { result } = run(3, { role: 'reader' })
    await expect(result).resolves.toMatchObject({ role: 'reader' })
  })

  it('leaves an admin-submitted role alone once users exist', async () => {
    const { result } = run(3, { role: 'admin' })
    await expect(result).resolves.toMatchObject({ role: 'admin' })
  })

  it('does nothing on update', async () => {
    const count = vi.fn()
    const data = { role: 'reader' }
    const result = await assignRoleOnCreate({
      data,
      operation: 'update',
      req: { payload: { count } },
    } as never)
    expect(result).toBe(data)
    expect(count).not.toHaveBeenCalled()
  })
})
