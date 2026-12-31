// @vitest-environment jsdom
//
// Preserved repro for riverbed#132 pre-PR review 1, Finding 1 (LOW).
// Demonstrates that when two rapid moves of the same feed in Manage Feeds have
// their PATCH responses return out of order while a feed is selected, the late
// response for the first move overwrites the sidebar with the stale folder even
// though the server and Manage Feeds both hold the second move.

import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { renderDom } from '../../../../src/test/renderDom'
import { Route } from '../../../../src/app/_frontend/reader'

vi.hoisted(() => {
  globalThis.fetch = async () => Response.json({ user: { id: 'u1' } })
})

type Sub = { id: string; feedId: string; own: string; title: string | null; folder: string | null; unread: number }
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
        .map((s) => ({ feedId: s.feedId, subscriptionId: s.id, feedTitle: s.title ?? s.own, feedUrl: 'https://x.invalid/f', unreadCount: s.unread }))
      return { folderId: f.id, folderName: f.name, feeds, folderUnread: feeds.reduce((n, x) => n + x.unreadCount, 0) }
    })
    .filter((f) => f.feeds.length > 0)
const counts = () => ({ ok: true, folders: summaryTree(), totalUnread: subs.reduce((n, s) => n + s.unread, 0) })

beforeEach(() => {
  subs = [
    { id: 's1', feedId: 'f1', own: 'Alpha', title: null, folder: 'news', unread: 3 },
    { id: 's2', feedId: 'f2', own: 'Beta', title: null, folder: 'news', unread: 5 },
    { id: 's3', feedId: 'f3', own: 'Gamma', title: null, folder: 'tech', unread: 7 },
  ]
  listReads = []
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.spyOn(Route, 'useNavigate').mockReturnValue((async () => {}) as never)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

it('does not overwrite the sidebar with an older move whose PATCH response returns late', async () => {
  const patchQueue: Array<{ resolve: () => void }> = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), 'http://localhost')
    const [, subId] = /^\/api\/subscriptions\/(.+)$/.exec(url.pathname) ?? []
    if (subId && init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body)) as { folder: string | null }
      subs = subs.map((s) => (s.id === subId ? { ...s, folder: body.folder } : s))
      return await new Promise<Response>((res) => {
        patchQueue.push({ resolve: () => res(Response.json({ doc: { id: subId } })) })
      })
    }
    if (url.pathname === '/api/users/me') return Response.json({ user: { id: 'u1' } })
    if (url.pathname === '/api/folders') return Response.json({ docs: FOLDERS })
    if (url.pathname === '/api/subscriptions') {
      return Response.json({
        docs: subs.map((s) => ({ id: s.id, title: s.title, folder: s.folder, feed: { id: s.feedId, title: s.own, url: 'https://x.invalid/f' } })),
      })
    }
    if (url.pathname === '/app-reader/unread') {
      if (url.searchParams.get('counts') === 'only') return Response.json(counts())
      const scope = url.searchParams.get('feed') ?? url.searchParams.get('folder')
      listReads.push(scope ?? 'all')
      return Response.json(scope ? { ok: true, scoped: true, items: [] } : { ...counts(), items: [] })
    }
    return Response.json({ ok: true, docs: [], items: [] })
  })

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
  await waitFor(() => expect(listReads).toHaveLength(1))
  fireEvent.click(await screen.findByTestId('manage-feeds-link'))
  await screen.findAllByTestId('sub-row')

  const row1 = () => screen.getAllByTestId('sub-row').find((r) => r.dataset.feedId === 'f1')!
  fireEvent.change(within(row1()).getByTestId('move-folder-select'), { target: { value: 'tech' } })
  fireEvent.change(within(row1()).getByTestId('move-folder-select'), { target: { value: '' } })
  await waitFor(() => expect(patchQueue).toHaveLength(2))

  // Second move (Unsorted) answers first; first move (Tech) answers second.
  patchQueue[1]!.resolve()
  await waitFor(() => {
    expect((within(row1()).getByTestId('move-folder-select') as HTMLSelectElement).value).toBe('')
  })
  patchQueue[0]!.resolve()
  await new Promise((r) => setTimeout(r, 50))

  const sidebarFolders = Object.fromEntries(
    screen.getAllByTestId('folder-group').map((g) => [
      g.querySelector('[data-testid="folder-row"]')!.getAttribute('title'),
      within(g).queryAllByTestId('feed-row').map((r) => r.getAttribute('title')),
    ]),
  )
  expect(sidebarFolders).toEqual({ News: ['Beta'], Tech: ['Gamma'], Unsorted: ['Alpha'] })
})
