import { describe, expect, it } from 'vitest'

import { Media } from './Media'

// WHAT THIS CANNOT OBSERVE. It calls the access functions alone, so it does not
// prove that Payload runs them for /api/media. scripts/access-matrix.mjs proves
// that against a real server in CI.
describe('media write access', () => {
  const run = (op: 'create' | 'delete' | 'update', user: { role?: string } | null) =>
    Media.access![op]!({ req: { user } } as never)

  it.each(['create', 'update', 'delete'] as const)('lets only an admin %s', (op) => {
    expect(run(op, null)).toBe(false)
    expect(run(op, { role: 'reader' })).toBe(false)
    expect(run(op, { role: 'admin' })).toBe(true)
  })

  it('stays public to read', () => {
    expect(Media.access!.read!({ req: { user: null } } as never)).toBe(true)
  })
})
