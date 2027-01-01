// @vitest-environment jsdom
//
// Repro for docs/reviews/riverbed-145. `fetch` is a stub, as in readerManageFeeds.test.tsx.

import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderDom } from '../../../../src/test/renderDom'
import { Route } from '../../../../src/app/_frontend/reader'

// The auth client keeps the `fetch` it finds at import time, so the stand-in has to
// be there first.
vi.hoisted(() => {
  globalThis.fetch = async () => Response.json({ user: { id: 'u1' } })
})

type Sub = { id: string; feedId: string; own: string; title: string | null; folder: string | null; unread: number }
const FOLDERS = [
  { id: 'news', name: 'News' },
  { id: 'tech', name: 'Tech' },
]
let folders: typeof FOLDERS
let subs: Sub[]
/** What a request does between the server's work and its answer. The answer holds what the server had then. */
let onItsWayBack: (url: URL, method: string) => Promise<void> | void
/** Every request to this path, with its query, answers 500 and does nothing. */
let refused: string | null
/** The scope of every list read, `all` for the one with no scope. */
let listReads: string[]

const summaryTree = () =>
  [...folders, { id: null, name: '' }]
    .map((f) => {
      const feeds = subs
        .filter((s) => s.folder === f.id)
        .map((s) => ({ feedId: s.feedId, subscriptionId: s.id, feedTitle: s.title ?? s.own, feedUrl: 'https://x.invalid/f', unreadCount: s.unread }))
      return { folderId: f.id, folderName: f.name, feeds, folderUnread: feeds.reduce((n, x) => n + x.unreadCount, 0) }
    })
    .filter((f) => f.feeds.length > 0)
const counts = () => ({ ok: true, folders: summaryTree(), totalUnread: subs.reduce((n, s) => n + s.unread, 0) })

const answer = (url: URL, init?: RequestInit): unknown => {
  const [, subId] = /^\/api\/subscriptions\/(.+)$/.exec(url.pathname) ?? []
  if (subId) {
    if (init?.method === 'DELETE') subs = subs.filter((s) => s.id !== subId)
    else subs = subs.map((s) => (s.id === subId ? { ...s, ...(JSON.parse(String(init?.body)) as Partial<Sub>) } : s))
    return { doc: { id: subId } }
  }
  const [, folderId] = /^\/api\/folders\/(.+)$/.exec(url.pathname) ?? []
  if (folderId) {
    if (init?.method === 'DELETE') {
      folders = folders.filter((f) => f.id !== folderId)
      subs = subs.map((s) => (s.folder === folderId ? { ...s, folder: null } : s))
    } else folders = folders.map((f) => (f.id === folderId ? { ...f, ...(JSON.parse(String(init?.body)) as { name: string }) } : f))
    return { doc: { id: folderId } }
  }
  switch (url.pathname) {
    case '/app-feeds/add':
      return { ok: true, addId: 'a1' }
    case '/api/feed-adds/a1':
      subs = [...subs.filter((s) => s.id !== 's9'), { id: 's9', feedId: 'f9', own: 'Newcomer', title: null, folder: null, unread: 4 }]
      return { status: 'done', subscriptionId: 's9' }
    case '/api/users/me':
      return { user: { id: 'u1' } }
    case '/api/folders':
      return { docs: folders }
    case '/api/subscriptions':
      return {
        docs: subs.map((s) => ({ id: s.id, title: s.title, folder: s.folder, feed: { id: s.feedId, title: s.own, url: 'https://x.invalid/f' } })),
      }
    case '/app-reader/unread': {
      if (url.searchParams.get('counts') === 'only') return counts()
      const scope = url.searchParams.get('feed') ?? url.searchParams.get('folder')
      listReads.push(scope ?? 'all')
      return scope ? { ok: true, scoped: true, items: [] } : { ...counts(), items: [] }
    }
    default:
      return { ok: true, docs: [], items: [] }
  }
}

beforeEach(() => {
  subs = [
    { id: 's1', feedId: 'f1', own: 'Alpha', title: null, folder: 'news', unread: 3 },
    { id: 's2', feedId: 'f2', own: 'Beta', title: null, folder: 'news', unread: 5 },
    { id: 's3', feedId: 'f3', own: 'Gamma', title: null, folder: 'tech', unread: 7 },
  ]
  folders = [...FOLDERS]
  listReads = []
  onItsWayBack = () => {}
  refused = null
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), 'http://localhost')
    const isRefused = url.pathname + url.search === refused
    const body = isRefused ? {} : structuredClone(answer(url, init))
    await onItsWayBack(url, init?.method ?? 'GET')
    return Response.json(body, { status: isRefused ? 500 : 200 })
  })
  vi.spyOn(Route, 'useNavigate').mockReturnValue((async () => {}) as never)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

/** Open Manage Feeds over this scope, once the first reads have settled. */
const openOver = async (scope: { feed: string | null; folder: string | null }) => {
  vi.spyOn(Route, 'useLoaderData').mockReturnValue({
    themeOverride: null, layout: null, density: null, defaultMode: null, unread: { ...counts(), items: [] },
    allFolders: [...folders], scope, cursor: null, windowFloor: null,
  } as never)
  const ReaderPage = Route.options.component!
  renderDom(<ReaderPage />, 1280)
  await waitFor(() => expect(listReads).toHaveLength(1))
  fireEvent.click(await screen.findByTestId('manage-feeds-link'))
  await screen.findAllByTestId('sub-row')
}

/** The sidebar as a reader sees it: each folder with its feeds, and the count of All. */
const sidebar = () => ({
  all: Number(screen.getByTestId('all-unread-count').textContent),
  folders: Object.fromEntries(
    screen.getAllByTestId('folder-group').map((group) => [
      group.querySelector('[data-testid="folder-row"]')!.getAttribute('title'),
      within(group).queryAllByTestId('feed-row').map((row) => row.getAttribute('title')),
    ]),
  ),
})

it.each([
  ['All', { feed: null, folder: null }],
  ['a feed', { feed: 'f3', folder: null }],
  ['a folder', { feed: null, folder: 'tech' }],
])('an added feed shows in the sidebar with %s selected', async (_name, scope) => {
  await openOver(scope)
  fireEvent.click(screen.getByTestId('add-feed-button'))
  fireEvent.change(await screen.findByTestId('add-url'), { target: { value: 'https://new.invalid/feed' } })
  fireEvent.click(screen.getByTestId('add-button'))
  await screen.findByText(/^Feed added\./)
  await waitFor(() => expect(sidebar().folders.Unsorted).toEqual(['Newcomer']))
})

it('a folder deleted over one feed, whose sidebar read fails, tells the reader to refresh', async () => {
  await openOver({ feed: 'f3', folder: null })
  const group = screen.getAllByTestId('folder-group').find((g) => g.querySelector('[title="News"]'))!
  refused = '/app-reader/unread?counts=only'
  fireEvent.pointerDown(within(group).getByTestId('folder-row-menu-trigger'), { button: 0, ctrlKey: false })
  fireEvent.click(await screen.findByTestId('delete-folder'))
  await screen.findByText('Folder "News" deleted')
  expect(sidebar().folders).toHaveProperty('News')
  expect(document.body.textContent).toMatch(/Refresh to (see|update|check)/)
})

const panelRow = (feedId: string) => screen.getAllByTestId('sub-row').find((row) => row.dataset.feedId === feedId)!
const inPanel = (feedId: string, control: string) => within(panelRow(feedId)).getByTestId(control)
const gate = () => {
  let open = () => {}
  const shut = new Promise<void>((resolve) => (open = resolve))
  return { shut, open: () => open() }
}
const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 80)))
const feedRow = (title: string) => screen.getAllByTestId('feed-row').find((row) => row.getAttribute('title') === title)!
const renameFolder = async (from: string, to: string) => {
  const group = screen.getAllByTestId('folder-group').find((g) => g.querySelector('[data-testid="folder-row"]')!.getAttribute('title') === from)!
  fireEvent.pointerDown(within(group).getByTestId('folder-row-menu-trigger'), { button: 0, ctrlKey: false })
  fireEvent.click(await screen.findByTestId('rename-folder'))
  const input = await screen.findByTestId('folder-rename-input')
  fireEvent.change(input, { target: { value: to } })
  fireEvent.keyDown(input, { key: 'Enter' })
}

it('a feed left in the sidebar on All is gone when another feed is selected before the list answers', async () => {
  await openOver({ feed: null, folder: null })
  const late = gate()
  onItsWayBack = (url) => (url.pathname + url.search === '/app-reader/unread' ? late.shut : undefined)
  fireEvent.pointerDown(within(feedRow('Alpha').closest('li')!).getByTestId('feed-row-menu-trigger'), { button: 0, ctrlKey: false })
  fireEvent.click(await screen.findByTestId('unsubscribe-feed'))
  await waitFor(() => expect(listReads).toEqual(['all', 'all']))
  fireEvent.click(feedRow('Gamma'))
  await waitFor(() => expect(listReads.at(-1)).toBe('f3'))
  late.open()
  await settle()
  expect(sidebar()).toEqual({ all: 12, folders: { News: ['Beta'], Tech: ['Gamma'] } })
})

it.each([
  ['All', 'News', { feed: null, folder: null }],
  ['a feed', 'News', { feed: 'f3', folder: null }],
  ['a feed', 'Work', { feed: 'f3', folder: null }],
])('with %s selected, folder %s keeps its new name while the rename is on its way', async (_name, from, scope) => {
  folders = [...FOLDERS, { id: 'work', name: 'Work' }]
  await openOver(scope)
  const saving = gate()
  onItsWayBack = (url, method) => (method === 'PATCH' && url.pathname.startsWith('/api/folders/') ? saving.shut : undefined)
  // The stub saves before it answers, so the old name is put back to model a server that has not saved yet.
  const before = folders
  await renameFolder(from, 'Projects')
  folders = before
  fireEvent.change(inPanel('f1', 'move-folder-select'), { target: { value: 'tech' } })
  await settle()
  const during = Object.keys(sidebar().folders)
  saving.open()
  await settle()
  expect(during).toContain('Projects')
})
