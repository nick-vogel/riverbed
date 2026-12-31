import { beforeAll, describe, expect, it, vi } from 'vitest'

import { COLLECTIONS } from '../../scripts/lib/collection-taxonomy.mjs'

// Which collections keep version history (riverbed#135). Payload turns it ON for a
// collection that says nothing, so this reads the config Payload built and not our files.
//
// WHAT THIS CANNOT OBSERVE. Nothing here writes to a database, so it cannot show that a
// create or an update leaves no version row. `scripts/gate-poll.mjs` shows that.

let versioned: Map<string, boolean>
beforeAll(async () => {
  // The config refuses to build with no database named. Nothing connects to this one.
  vi.stubEnv('MONGODB_URL', 'mongodb://127.0.0.1:1/never-opened')
  const { default: config } = await import('../payload.config')
  versioned = new Map((await config).collections.map(({ slug, versions }) => [slug, Boolean(versions)]))
}, 60_000)

const slugsWhere = (on: boolean) =>
  [...versioned].filter(([slug, v]) => v === on && !slug.startsWith('payload-')).map(([slug]) => slug).sort()

describe('version history', () => {
  it('is off for the three collections the poller writes', () => {
    expect(slugsWhere(false)).toEqual(['feeds', 'items', 'poll-outcomes'])
  })

  // Payload removes a deleted document's old versions only while its history is on. Old
  // rows here can hold a reader's own data, so turning one off would leave that data
  // behind when the reader deletes their account.
  it('stays on for every other collection', () => {
    expect(slugsWhere(true)).toEqual([
      'api-tokens',
      'capture-templates',
      'domains',
      'feed-adds',
      'folders',
      'item-states',
      'marketing-pages',
      'media',
      'opml-imports',
      'posts',
      'refresh-outcomes',
      'saves',
      'subscriptions',
      'users',
      'waitlist',
    ])
  })

  it('matches what the cleanup tools are told', () => {
    const declared = (value: unknown) =>
      Object.values(COLLECTIONS as Record<string, { slug?: string; versions?: unknown; legacy?: boolean }>)
        .filter(({ versions, legacy }) => versions === value && !legacy)
        .map(({ slug }) => slug)
        .sort()
    expect(declared(true)).toEqual(slugsWhere(true))
    expect(declared('old-rows')).toEqual(slugsWhere(false))
  })
})
