import { ObjectId } from 'mongodb'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { payloadStandIn, type Store } from '../lib/__fixtures__/payloadStandIn'

// GET /app-reader/outbox and GET /app-reader/recently-read load only the fields
// their rows show. An article body and a rendered note can each run to a
// megabyte, and the outbox is polled every few seconds.
//
// Each test pins both halves: the response rows, so a field dropped from the
// projection shows up as a hole in a row, and the fields that must not be loaded.
//
// WHAT THIS CANNOT OBSERVE. The stand-in applies `select` and `populate` itself,
// so nothing here proves that Payload does. `node scripts/gate-outbox-view.mjs`
// and `node scripts/gate-recently-read.mjs` read real responses.

const USER = new ObjectId()
const auth = vi.fn()
vi.mock('../lib/appRouteAuth', () => ({ authenticateAppRoute: () => auth() }))

const domain = new ObjectId()
const feed = new ObjectId()
const article = new ObjectId()
const save = new ObjectId()
const at = (day: number) => new Date(Date.UTC(2026, 0, day))

const store = (): Store => ({
  domains: [{ _id: domain, domain: 'x.test', filename: 'x.ico', url: '/app-favicons?f=x.ico' }],
  feeds: [{ _id: feed, title: 'Example', url: 'https://x.test/feed', domain, description: 'long' }],
  items: [
    {
      _id: article,
      feed,
      title: 'An article',
      summary: 'In short',
      url: 'https://x.test/a',
      publishedAt: at(1),
      createdAt: at(1),
      extractedHtml: '<p>body</p>',
    },
  ],
  saves: [
    {
      _id: save,
      user: USER,
      item: article,
      why: 'worth keeping',
      syncError: 'vault is locked',
      createdAt: at(3),
      renderedMarkdown: '# body',
    },
  ],
  'item-states': [{ _id: new ObjectId(), user: USER, item: article, readAt: at(2), createdAt: at(2) }],
})

let standIn: ReturnType<typeof payloadStandIn>
beforeEach(() => {
  standIn = payloadStandIn(store(), { mongo: true })
  auth.mockResolvedValue({ payload: standIn.payload, user: { id: USER.toHexString() }, req: {} })
})

const get = async (route: unknown): Promise<unknown> => {
  type GetHandler = (ctx: { request: Request }) => Promise<Response>
  const { options } = route as { options: { server: { handlers: { GET: GetHandler } } } }
  const res = await options.server.handlers.GET({ request: new Request('http://localhost/') })
  return res.json()
}

describe('the reader routes load what a row shows and no bodies', () => {
  it('GET /app-reader/outbox', async () => {
    const body = await get((await import('./app-reader.outbox')).Route)

    // `faviconUrl` is left out on purpose. The route's `depth: 2` stops at the
    // feed, so it is null today, and this must not pin that as correct.
    expect(body).toMatchObject({
      ok: true,
      items: [
        {
          id: save.toHexString(),
          itemId: article.toHexString(),
          title: 'An article',
          why: 'worth keeping',
          status: 'error',
          savedAt: at(3).toISOString(),
          errorReason: 'vault is locked',
          feedTitle: 'Example',
          bodyTemplateFallback: false,
        },
      ],
    })
    expect(standIn.loaded).not.toContain('items.extractedHtml')
    expect(standIn.loaded).not.toContain('saves.renderedMarkdown')
  })

  it('GET /app-reader/recently-read', async () => {
    const body = await get((await import('./app-reader.recently-read')).Route)

    expect(body).toEqual({
      ok: true,
      items: [
        {
          id: article.toHexString(),
          title: 'An article',
          summary: 'In short',
          url: 'https://x.test/a',
          publishedAt: at(1).toISOString(),
          readAt: at(2).toISOString(),
          feedId: feed.toHexString(),
          feedTitle: 'Example',
        },
      ],
    })
    expect(standIn.loaded).not.toContain('items.extractedHtml')
  })
})
