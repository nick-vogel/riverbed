import type { Db } from 'mongodb'
import type { Payload } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import { cascadeDelete, sweepAuthArtifacts } from '../../../../src/lib/accountDelete'
import type { User } from '../../../../src/payload-types'

describe('account deletion removes waitlist version history', () => {
  it('removes _waitlist_versions when deleting an account that has a waitlist signup', async () => {
    vi.stubEnv('MONGODB_URL', 'mongodb://127.0.0.1:1/never-opened')
    const { default: configPromise } = await import('../../../../src/payload.config')
    const config = await configPromise
    const waitlistConfig = config.collections.find((c) => c.slug === 'waitlist')
    expect(Boolean(waitlistConfig?.versions)).toBe(true)

    const email = 'reader@example.com'
    const actingUser = { id: '665f1f77bcf86cd799439011', email, role: 'reader' } as unknown as User

    const collections = new Map<string, Record<string, unknown>[]>([
      ['waitlists', [{ _id: 'wl-1', email }]],
      ['_waitlist_versions', [{ _id: 'wlv-1', parent: 'wl-1', version: { email } }]],
      ['passkey', []],
      ['verification', []],
      ['authOtpCounters', []],
    ])

    const payload = new Proxy(
      {},
      {
        get: (_target, prop) => {
          if (typeof prop === 'symbol' || prop === 'then') return undefined
          return async (options: { collection?: string }) => {
            if (prop === 'delete' && options?.collection === 'waitlist') {
              collections.set('waitlists', [])
              collections.set('_waitlist_versions', [])
            }
            return { docs: [], errors: [] }
          }
        },
      },
    ) as unknown as Payload

    const db = {
      collection: (name: string) => ({
        deleteMany: async () => {
          const rows = collections.get(name) ?? []
          collections.set(name, [])
          return { deletedCount: rows.length }
        },
      }),
    } as unknown as Db

    await cascadeDelete(payload, actingUser)
    await sweepAuthArtifacts(db, { id: actingUser.id, email })

    expect(collections.get('waitlists')).toHaveLength(0)
    expect(collections.get('_waitlist_versions')).toHaveLength(0)
  }, 60_000)
})
