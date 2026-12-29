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
describe('users create access', () => {
  const canCreate = (user: { role?: string } | null) => Users.access!.create!({ req: { user } } as never)

  it('refuses an anonymous caller', () => {
    expect(canCreate(null)).toBe(false)
  })

  it('refuses a signed-in reader', () => {
    expect(canCreate({ role: 'reader' })).toBe(false)
  })

  it('allows an admin', () => {
    expect(canCreate({ role: 'admin' })).toBe(true)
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
