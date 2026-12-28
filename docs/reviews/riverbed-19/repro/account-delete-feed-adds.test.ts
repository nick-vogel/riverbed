import type { Db } from 'mongodb'
import type { Payload } from 'payload'
import { describe, expect, it } from 'vitest'

import { cascadeDelete, sweepAuthArtifacts } from '../../../../src/lib/accountDelete'
import { userOwnedCollections } from '../../../../scripts/lib/collection-taxonomy.mjs'
import type { User } from '../../../../src/payload-types'

describe('Attack 1: account deletion leaves feed-adds rows behind', () => {
  it('deletes every non-legacy user-owned collection including feed-adds when an account is deleted', async () => {
    const userId = '665f1f77bcf86cd799439011'
    const email = 'reader@example.com'
    const actingUser = { id: userId, email, role: 'reader' } as unknown as User

    const nonLegacyOwned = userOwnedCollections()
      .filter((c) => !c.legacy)
      .map((c) => c.name)

    // Pre-populate one row owned by the departing user in every non-legacy
    // user-owned collection (including feed-adds, created by POST /app-feeds/add).
    const store = new Map<string, Array<Record<string, unknown>>>()
    for (const slug of nonLegacyOwned) {
      store.set(slug, [
        {
          id: `${slug}-row-1`,
          user: userId,
          ...(slug === 'feed-adds' ? { url: 'https://private-blog.example/rss.xml', status: 'done' } : {}),
        },
      ])
    }
    store.set('users', [{ id: userId, email }])

    const payload = {
      delete: ({ collection, where }: { collection: string; where: Record<string, { equals?: string }> }) => {
        const rows = store.get(collection) ?? []
        const remaining = rows.filter((row) => {
          if (where.user?.equals) return row.user !== where.user.equals
          if (where.id?.equals) return row.id !== where.id.equals
          return true
        })
        store.set(collection, remaining)
        return Promise.resolve({ docs: [], errors: [] })
      },
    } as unknown as Payload

    const db = {
      collection: () => ({
        deleteMany: () => Promise.resolve({ deletedCount: 0 }),
      }),
    } as unknown as Db

    await cascadeDelete(payload, actingUser)
    await sweepAuthArtifacts(db, { id: userId, email })

    const surviving = nonLegacyOwned
      .map((slug) => ({ slug, rows: store.get(slug) ?? [] }))
      .filter((entry) => entry.rows.length > 0)

    expect(surviving).toEqual([])
  })
})
