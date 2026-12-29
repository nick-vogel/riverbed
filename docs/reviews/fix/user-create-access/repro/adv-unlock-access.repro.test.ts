import { describe, expect, it, vi } from 'vitest'
import { Forbidden, sanitizeConfig, unlockOperation } from 'payload'

import { Users } from '../../../../../src/collections/Users/index'

const loadSanitizedUsers = async () => {
  const sanitized = await sanitizeConfig({
    admin: { user: Users.slug },
    collections: [Users],
    db: { init: () => ({}) } as never,
    secret: 'test-secret',
  })
  return sanitized.collections.find((c) => c.slug === 'users')!
}

describe('Users.access.unlock (adversarial repro)', () => {
  it('refuses a signed-in reader from unlocking an admin account via unlockOperation', async () => {
    const usersConfig = await loadSanitizedUsers()
    const updateOne = vi.fn(async () => ({}))
    const findOne = vi.fn(async () => ({
      id: 'admin-1',
      email: 'matrix-admin@riverbed.test',
      role: 'admin',
      loginAttempts: 5,
      lockUntil: new Date(Date.now() + 600_000).toISOString(),
    }))

    const req = {
      context: {},
      locale: undefined,
      payload: {
        config: { admin: { user: 'users' } },
        db: { findOne, updateOne },
        update: vi.fn(async () => ({})),
      },
      t: (key: string) => key,
      user: { id: 'reader-1', collection: 'users', role: 'reader' },
    }

    await expect(
      unlockOperation({
        collection: { config: usersConfig } as never,
        data: { email: 'matrix-admin@riverbed.test' },
        overrideAccess: false,
        req: req as never,
      }),
    ).rejects.toThrow(Forbidden)

    expect(findOne).not.toHaveBeenCalled()
  })

  it('refuses a signed-in reader from probing non-existent emails via unlockOperation', async () => {
    const usersConfig = await loadSanitizedUsers()
    const findOne = vi.fn(async () => null)

    const req = {
      context: {},
      locale: undefined,
      payload: {
        config: { admin: { user: 'users' } },
        db: { findOne },
      },
      t: (key: string) => key,
      user: { id: 'reader-1', collection: 'users', role: 'reader' },
    }

    // With unlock: isAdmin, executeAccess rejects BEFORE db.findOne runs, so
    // an attacker cannot distinguish existing from non-existent emails.
    await expect(
      unlockOperation({
        collection: { config: usersConfig } as never,
        data: { email: 'nobody@riverbed.test' },
        overrideAccess: false,
        req: req as never,
      }),
    ).rejects.toThrow(Forbidden)

    expect(findOne).not.toHaveBeenCalled()
  })

  it('still allows an admin to unlock a locked user', async () => {
    const usersConfig = await loadSanitizedUsers()
    const allowed = await usersConfig.access.unlock({
      req: {
        payload: { config: { admin: { user: 'users' } } },
        user: { id: 'admin-1', collection: 'users', role: 'admin' },
      } as never,
    })
    expect(allowed).toBe(true)
  })
})
