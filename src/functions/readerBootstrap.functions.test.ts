import { ObjectId } from 'mongodb'
import { describe, expect, it, vi } from 'vitest'

import { payloadStandIn, type Store } from '../lib/__fixtures__/payloadStandIn'
import type { ReadScope } from '../lib/readScope'
import { UNGROUPED_FOLDER } from '../lib/ungroupedFolder'

// The reader's SSR seed. A scoped URL needs the unscoped sidebar AND the scope's
// list, and it used to get them by computing the whole summary twice.
//
// WHAT THIS CANNOT OBSERVE. `createServerFn` is replaced so the handler can be
// called directly, and Payload is a stand-in, so nothing here proves the loader
// calls this function or that the first paint matches it.
// `node scripts/gate-scope-persist.mjs` loads scoped URLs in a browser.

vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => ({ validator: () => ({ handler: (fn: unknown) => fn }) }),
}))
vi.mock('@tanstack/react-start/server', () => ({ getRequest: () => new Request('http://localhost/reader') }))
const auth = vi.fn()
vi.mock('@/lib/appRouteAuth', () => ({ authenticateAppRoute: () => auth() }))

const { getReaderBootstrapFn } = await import('./readerBootstrap.functions')

const USER = new ObjectId()
const busy = new ObjectId()
const small = new ObjectId()
const folder = new ObjectId()
const emptyFolder = new ObjectId()
const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute))

// `busy` alone overfills the 500-item river, so the river has a real window floor
// and `small`, whose items are all older, is absent from it.
const store = (): Store => ({
  feeds: [busy, small].map((_id, i) => ({ _id, title: ['Busy', 'Small'][i], url: `https://${i}.test` })),
  folders: [
    { _id: folder, name: 'Quiet', user: USER },
    { _id: emptyFolder, name: 'Vacant', user: USER },
  ],
  subscriptions: [
    { _id: new ObjectId(), user: USER, feed: busy, createdAt: at(0) },
    { _id: new ObjectId(), user: USER, feed: small, folder, createdAt: at(0) },
  ],
  'item-states': [],
  items: [
    ...Array.from({ length: 510 }, (_, i) => ({
      _id: new ObjectId(),
      feed: busy,
      title: `busy ${i}`,
      publishedAt: at(100 + i),
      createdAt: at(100 + i),
    })),
    ...[1, 2].map((i) => ({
      _id: new ObjectId(),
      feed: small,
      title: `small ${i}`,
      publishedAt: at(i),
      createdAt: at(i),
    })),
  ],
})

const bootstrap = async (data: ReadScope) => {
  const standIn = payloadStandIn(store(), { mongo: true })
  auth.mockResolvedValue({ payload: standIn.payload, user: { id: USER.toHexString() }, req: {} })
  type Handler = (ctx: { data: ReadScope }) => Promise<Awaited<ReturnType<typeof getReaderBootstrapFn>>>
  const seed = await (getReaderBootstrapFn as unknown as Handler)({ data })
  return { seed, ran: standIn.ran() }
}

const ONCE = { subscriptions: 1, 'item-states': 1, folders: 1, cursor: 1, aggregate: 1, 'list(500)': 1 }

describe('getReaderBootstrapFn', () => {
  it.each<[string, ReadScope]>([
    ['feed', { feed: small.toHexString() }],
    ['folder', { folder: folder.toHexString() }],
  ])('seeds a %s scope in one pass, with the All river’s sidebar, cursor and floor', async (axis, scope) => {
    const { seed, ran } = await bootstrap(scope)

    expect(seed.unread?.items.map((i) => i.title)).toEqual(['small 2', 'small 1'])
    expect(seed.scope).toEqual({ feed: null, folder: null, ...scope })
    expect(seed.unread?.totalUnread).toBe(512)
    expect(seed.unread?.folders.map((f) => [f.folderName, f.folderUnread])).toEqual([
      ['', 510],
      ['Quiet', 2],
    ])
    // Both from the river: its newest arrival, and the 500th of its 510 newest.
    expect(seed.cursor).toBe(at(609).toISOString())
    expect(seed.windowFloor).toBe(at(110).toISOString())
    expect(ran, axis).toEqual({ ...ONCE, 'list(5000)': 1 })
  })

  it.each<[string, ReadScope, number, ReadScope, boolean?]>([
    ['no scope is the All river', {}, 100, {}, true],
    ['a feed the user does not own falls back to All', { feed: new ObjectId().toHexString() }, 100, {}, true],
    ['a folder the user does not own falls back to All', { folder: new ObjectId().toHexString() }, 100, {}, true],
    ['an owned folder with no feeds is empty, not All', { folder: emptyFolder.toHexString() }, 0, { folder: emptyFolder.toHexString() }],
    ['the ungrouped bucket is a folder', { folder: UNGROUPED_FOLDER }, 100, { folder: UNGROUPED_FOLDER }, true],
  ])('%s', async (_name, scope, items, effective, cut = false) => {
    const { seed, ran } = await bootstrap(scope)

    // The newest ones, and the sidebar, the cursor and the floor of the full list.
    expect(seed.unread?.items.map((i) => i.title)).toEqual(Array.from({ length: items }, (_, i) => `busy ${509 - i}`))
    expect(seed.unread?.cut).toBe(cut)
    expect(seed.unread?.totalUnread).toBe(512)
    expect(seed.cursor).toBe(at(609).toISOString())
    expect(seed.windowFloor).toBe(at(110).toISOString())
    expect(seed.scope).toEqual({ feed: null, folder: null, ...effective })
    expect(seed.allFolders.map((f) => f.name).sort()).toEqual(['Quiet', 'Vacant'])
    expect(ran).toMatchObject(ONCE)
  })
})
