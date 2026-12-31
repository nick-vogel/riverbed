// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { renderDom } from '../../../../src/test/renderDom'
import { Route } from '../../../../src/app/_frontend/reader'

vi.hoisted(() => {
  globalThis.fetch = async () => Response.json({ user: { id: 'u1' } })
})

type Sub = { id: string; feedId: string; own: string; url: string; title: string | null; folder: string | null; unread: number }

const FOLDERS = [
  { id: 'news', name: 'News' },
  { id: 'tech', name: 'Tech' },
]
let subs: Sub[]
let listReads: string[]

const summaryTree = () =>
  [...FOLDERS, { id: null, name: '' }]
    .map((f) => {
      const feeds = subs
        .filter((s) => s.folder === f.id)
        .map((s) => ({
          feedId: s.feedId,
          subscriptionId: s.id,
          feedTitle: s.title || s.own || s.url,
          feedUrl: s.url,
          unreadCount: s.unread,
        }))
      return { folderId: f.id, folderName: f.name, feeds, folderUnread: feeds.reduce((n, x) => n + x.unreadCount, 0) }
    })
    .filter((f) => f.feeds.length > 0)

const counts = () => ({ ok: true, folders: summaryTree(), totalUnread: subs.reduce((n, s) => n + s.unread, 0) })

beforeEach(() => {
  subs = [
    { id: 's1', feedId: 'f1', own: 'Alpha', url: 'https://alpha.invalid/f', title: null, folder: 'news', unread: 3 },
    { id: 's3', feedId: 'f3', own: 'Gamma', url: 'https://gamma.invalid/f', title: null, folder: 'tech', unread: 7 },
  ]
  listReads = []
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), 'http://localhost')
    const [, subId] = /^\/api\/subscriptions\/(.+)$/.exec(url.pathname) ?? []
    if (subId && init?.method === 'DELETE') {
      subs = subs.filter((s) => s.id !== subId)
      return Response.json({ doc: { id: subId } })
    }
    switch (url.pathname) {
      case '/api/users/me':
        return Response.json({ user: { id: 'u1' } })
      case '/api/folders':
        return Response.json({ docs: FOLDERS })
      case '/api/subscriptions':
        return Response.json({
          docs: subs.map((s) => ({ id: s.id, title: s.title, folder: s.folder, feed: { id: s.feedId, title: s.own, url: s.url } })),
        })
      case '/app-reader/unread': {
        if (url.searchParams.get('counts') === 'only') return Response.json(counts())
        const scope = url.searchParams.get('feed') ?? url.searchParams.get('folder')
        listReads.push(scope ?? 'all')
        return Response.json(scope ? { ok: true, scoped: true, items: [] } : { ...counts(), items: [] })
      }
      default:
        return Response.json({ ok: true, docs: [], items: [] })
    }
  })
  vi.spyOn(Route, 'useNavigate').mockReturnValue((async () => {}) as never)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

it('Finding 3: unsubscribing the selected feed does not issue a redundant /app-reader/unread?feed=<deleted> read', async () => {
  vi.spyOn(Route, 'useLoaderData').mockReturnValue({
    themeOverride: null,
    layout: null,
    density: null,
    defaultMode: null,
    unread: { ...counts(), items: [] },
    allFolders: FOLDERS,
    scope: { feed: 'f3', folder: null },
    cursor: null,
    windowFloor: null,
  } as never)
  const ReaderPage = Route.options.component!
  renderDom(<ReaderPage />, 1280)
  await waitFor(() => expect(listReads).toEqual(['f3']))

  fireEvent.click(await screen.findByTestId('manage-feeds-link'))
  await screen.findAllByTestId('sub-row')
  const panelRowF3 = screen.getAllByTestId('sub-row').find((row) => row.dataset.feedId === 'f3')!
  fireEvent.click(within(panelRowF3).getByTestId('unsubscribe'))

  await waitFor(() => expect(listReads.at(-1)).toBe('all'))
  expect(listReads).toEqual(['f3', 'all'])
})
