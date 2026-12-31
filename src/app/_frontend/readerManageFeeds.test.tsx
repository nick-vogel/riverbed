// @vitest-environment jsdom
//
// An edit in Manage Feeds, on the real `/reader` page with one feed or one folder
// selected (riverbed#132). The list read of such a view brings no sidebar, so the
// sidebar has to show the edit without one.
//
// WHAT THIS CANNOT OBSERVE. `fetch` is a stub that keeps subscriptions the way the
// server does, so nothing here says what the real routes answer.
// `scripts/gate-manage-feeds.mjs` makes the same edits against a real Mongo.

import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderDom } from '../../test/renderDom'
import { Route } from './reader'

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
let subs: Sub[]
/** Holds the panel's own reads back while it is set. */
let panelWaits: Promise<void> | null
/** The scope of every list read, `all` for the one with no scope. */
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

const answer = (url: URL, init?: RequestInit): unknown => {
  const [, subId] = /^\/api\/subscriptions\/(.+)$/.exec(url.pathname) ?? []
  if (subId) {
    if (init?.method === 'DELETE') subs = subs.filter((s) => s.id !== subId)
    else subs = subs.map((s) => (s.id === subId ? { ...s, ...(JSON.parse(String(init?.body)) as Partial<Sub>) } : s))
    return { doc: { id: subId } }
  }
  switch (url.pathname) {
    case '/api/users/me':
      return { user: { id: 'u1' } }
    case '/api/folders':
      return { docs: FOLDERS }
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
  listReads = []
  panelWaits = null
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), 'http://localhost')
    const body = answer(url, init)
    if (url.pathname === '/api/subscriptions') await panelWaits
    return Response.json(body)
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
    allFolders: FOLDERS, scope, cursor: null, windowFloor: null,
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
const panelRow = (feedId: string) => screen.getAllByTestId('sub-row').find((row) => row.dataset.feedId === feedId)!
const inPanel = (feedId: string, control: string) => within(panelRow(feedId)).getByTestId(control)
const rename = (feedId: string, title: string) => {
  fireEvent.click(inPanel(feedId, 'rename-feed'))
  fireEvent.change(inPanel(feedId, 'rename-input'), { target: { value: title } })
  fireEvent.click(inPanel(feedId, 'confirm-rename'))
}

describe.each([
  ['a feed', { feed: 'f3', folder: null }, 'f3'],
  ['a folder', { feed: null, folder: 'tech' }, 'tech'],
])('with %s selected, the sidebar shows', (_name, scope, scopeId) => {
  beforeEach(() => openOver(scope))
  // The list is read once when the page opens and once after the edit.
  afterEach(() => expect(listReads.filter((read) => read === scopeId)).toHaveLength(2))

  it('a new name', async () => {
    rename('f1', '  Zulu ')
    await waitFor(() => expect(sidebar()).toEqual({ all: 15, folders: { News: ['Beta', 'Zulu'], Tech: ['Gamma'] } }))
  })

  it('a move, with its unread articles', async () => {
    fireEvent.change(inPanel('f1', 'move-folder-select'), { target: { value: 'tech' } })
    await waitFor(() => expect(sidebar()).toEqual({ all: 15, folders: { News: ['Beta'], Tech: ['Alpha', 'Gamma'] } }))
  })

  it('a feed that was left, gone from the counts too', async () => {
    fireEvent.click(inPanel('f1', 'unsubscribe'))
    await waitFor(() => expect(sidebar()).toEqual({ all: 12, folders: { News: ['Beta'], Tech: ['Gamma'] } }))
  })
})

it('shows the name of the feed itself when its own name is cleared', async () => {
  subs[0]!.title = 'Zulu'
  await openOver({ feed: 'f3', folder: null })
  expect(sidebar().folders.News).toEqual(['Beta', 'Zulu'])
  rename('f1', '')
  await waitFor(() => expect(sidebar().folders.News).toEqual(['Alpha', 'Beta']))
})

it('shows no empty Unsorted group once its last feed has moved to a folder', async () => {
  subs[0]!.folder = null
  await openOver({ feed: 'f3', folder: null })
  expect(sidebar().folders).toEqual({ News: ['Beta'], Tech: ['Gamma'], Unsorted: ['Alpha'] })
  fireEvent.change(inPanel('f1', 'move-folder-select'), { target: { value: 'news' } })
  await waitFor(() => expect(sidebar().folders).toEqual({ News: ['Alpha', 'Beta'], Tech: ['Gamma'] }))
})

it('ends on the last of two edits when the panel reads after the first come in late', async () => {
  await openOver({ feed: 'f3', folder: null })
  const move = (to: string) => fireEvent.change(inPanel('f1', 'move-folder-select'), { target: { value: to } })
  let release = () => {}
  panelWaits = new Promise((resolve) => (release = resolve))
  move('tech')
  await waitFor(() => expect(subs[0]!.folder).toBe('tech'))
  panelWaits = null
  move('')
  await waitFor(() => expect(sidebar().folders.Unsorted).toEqual(['Alpha']))
  release()
  await new Promise((done) => setTimeout(done, 50))
  expect(sidebar().folders).toEqual({ News: ['Beta'], Tech: ['Gamma'], Unsorted: ['Alpha'] })
})

it('goes back to All when the selected feed is the one that was left', async () => {
  await openOver({ feed: 'f3', folder: null })
  fireEvent.click(inPanel('f3', 'unsubscribe'))
  await waitFor(() => expect(sidebar()).toEqual({ all: 8, folders: { News: ['Alpha', 'Beta'], Tech: [] } }))
  await waitFor(() => expect(listReads.at(-1)).toBe('all'))
})
