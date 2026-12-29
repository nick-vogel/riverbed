import { describe, expect, it } from 'vitest'

import { addDefaultsToCollectionConfig } from '../../../../../node_modules/payload/dist/collections/config/defaults.js'
import { Users } from '../../../../../src/collections/Users'

// Repro for pre-existing finding 1: Users.access omits `unlock`, so Payload fills
// it with `defaultUnlockAccess`, which allows any authenticated `users` doc
// (including a reader) to call `POST /api/users/unlock` and GraphQL `unlockUser`
// for any email address.
//
// WHAT THIS CANNOT OBSERVE. There is no database or HTTP server here, so this
// checks Payload's defaulted access function only. The live server run proved
// both cross-tenant email enumeration (200 existing vs 403 missing) and unlocking
// a locked admin account (`loginAttempts: 5 -> 0`, `lockUntil: null`).
describe('Users unlock access after Payload defaults', () => {
  const resolved = addDefaultsToCollectionConfig({
    ...Users,
    access: { ...Users.access },
  })
  const req = (role: 'admin' | 'reader') => ({
    payload: { config: { admin: { user: 'users' } } },
    user: { id: 'u1', collection: 'users', role },
  })

  it('refuses a signed-in reader', () => {
    expect(resolved.access.unlock({ req: req('reader') })).toBe(false)
  })

  it('allows an admin', () => {
    expect(resolved.access.unlock({ req: req('admin') })).toBe(true)
  })
})
