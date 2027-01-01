// @vitest-environment jsdom
//
// Breaks found on the branch head by the adversarial pass (pre-pr-review-3.md). Each test
// is red there. The stand-in server is the one from src/app/_frontend/readerManageFeeds.test.tsx.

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
  const addNewcomer = () => {
    subs = [...subs, { id: 's9', feedId: 'f9', own: 'Newcomer', title: null, folder: null, unread: 4 }]
  }
  switch (url.pathname) {
    case '/app-feeds/add':
      return { ok: true, addId: 'a1' }
    case '/api/feed-adds/a1':
      addNewcomer()
      return { status: 'done', subscriptionId: 's9' }
    case '/app-feeds/import-opml':
      return { ok: true, importId: 'i1' }
    case '/api/opml-imports/i1':
      addNewcomer()
      return { status: 'done', created: 1 }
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
const panelRow = (feedId: string) => screen.getAllByTestId('sub-row').find((row) => row.dataset.feedId === feedId)!
const inPanel = (feedId: string, control: string) => within(panelRow(feedId)).getByTestId(control)
const rename = (feedId: string, title: string) => {
  fireEvent.click(inPanel(feedId, 'rename-feed'))
  fireEvent.change(inPanel(feedId, 'rename-input'), { target: { value: title } })
  fireEvent.click(inPanel(feedId, 'confirm-rename'))
}

const moveTo = (feedId: string, folder: string) =>
  fireEvent.change(inPanel(feedId, 'move-folder-select'), { target: { value: folder } })
/** A gate that is shut until `open()`. */
const gate = () => {
  let open = () => {}
  const shut = new Promise<void>((resolve) => (open = resolve))
  return { shut, open: () => open() }
}
const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 50)))

const renameFolderInSidebar = async (from: string, to: string) => {
  const group = screen.getAllByTestId('folder-group').find((g) => g.querySelector('[data-testid="folder-row"]')!.getAttribute('title') === from)!
  fireEvent.pointerDown(within(group).getByTestId('folder-row-menu-trigger'), { button: 0, ctrlKey: false })
  fireEvent.click(await screen.findByTestId('rename-folder'))
  const input = await screen.findByTestId('folder-rename-input')
  fireEvent.change(input, { target: { value: to } })
  fireEvent.keyDown(input, { key: 'Enter' })
}


const openMenu = (row: HTMLElement, trigger: string) =>
  fireEvent.pointerDown(within(row).getByTestId(trigger), { button: 0, ctrlKey: false })
const feedRow = (title: string) => screen.getAllByTestId('feed-row').find((row) => row.getAttribute('title') === title)!
const leaveFromSidebar = async (title: string) => {
  openMenu(feedRow(title).closest('li')!, 'feed-row-menu-trigger')
  fireEvent.click(await screen.findByTestId('unsubscribe-feed'))
}
const renameFromSidebar = async (title: string, to: string) => {
  openMenu(feedRow(title).closest('li')!, 'feed-row-menu-trigger')
  fireEvent.click(await screen.findByRole('menuitem', { name: /rename/i }))
  const input = await screen.findByTestId('rename-input')
  fireEvent.change(input, { target: { value: to } })
  fireEvent.keyDown(input, { key: 'Enter' })
}
const ALL = { feed: null, folder: null }
const F3 = { feed: 'f3', folder: null }
const isAllList = (url: URL) => url.pathname + url.search === '/app-reader/unread'

describe('A1 All selected, another feed opened before the list of All answers', () => {
  const overtake = async (edit: () => Promise<void>) => {
    await openOver(ALL)
    const late = gate()
    let held = 0
    onItsWayBack = (url) => (isAllList(url) && ++held > 0 ? late.shut : undefined)
    await edit()
    await waitFor(() => expect(held).toBeGreaterThan(0))
    fireEvent.click(feedRow('Gamma'))
    await waitFor(() => expect(listReads.at(-1)).toBe('f3'))
    late.open()
    await settle()
  }
  it('unsubscribe in the sidebar', async () => {
    await overtake(() => leaveFromSidebar('Alpha'))
    expect(subs.map((s) => s.own)).toEqual(['Beta', 'Gamma'])
    expect(sidebar()).toEqual({ all: 12, folders: { News: ['Beta'], Tech: ['Gamma'] } })
  })
  it('add a feed', async () => {
    await overtake(async () => {
      fireEvent.click(screen.getByTestId('add-feed-button'))
      fireEvent.change(await screen.findByTestId('add-url'), { target: { value: 'https://new.invalid/feed' } })
      fireEvent.click(screen.getByTestId('add-button'))
    })
    await screen.findByText('Feed added.')
    expect(sidebar().folders.Unsorted).toEqual(['Newcomer'])
  })
})

it('A3 scoped sidebar unsubscribe, the sidebar read fails: says so', async () => {
  await openOver(F3)
  refused = '/app-reader/unread?counts=only'
  await leaveFromSidebar('Alpha')
  await settle()
  expect(subs).toHaveLength(2)
  const listed = sidebar().folders.News
  const told = /Refresh to/.test(document.body.textContent ?? '')
  expect({ listed, told }).toEqual({ listed: ['Alpha', 'Beta'], told: true })
})

it('A4 scoped add, the sidebar read fails: the toast says so', async () => {
  await openOver(F3)
  refused = '/app-reader/unread?counts=only'
  fireEvent.click(screen.getByTestId('add-feed-button'))
  fireEvent.change(await screen.findByTestId('add-url'), { target: { value: 'https://new.invalid/feed' } })
  fireEvent.click(screen.getByTestId('add-button'))
  const t = await screen.findByText(/^Feed added\./)
  await settle()
  expect(sidebar().folders.Unsorted).toBeUndefined()
  expect(t.textContent).toBe('Feed added. Refresh to see it.')
})

it('A5 All selected: a folder rename on its way, then a move in the panel: no old name', async () => {
  await openOver(ALL)
  const saving = gate()
  onItsWayBack = (url, method) => (url.pathname === '/api/folders/news' && method === 'PATCH' ? saving.shut : undefined)
  // the server does its work only when the answer leaves: emulate a slow request
  const realFolders = folders
  await renameFolderInSidebar('News', 'Papers')
  folders = realFolders
  moveTo('f1', 'tech')
  await settle()
  const during = Object.keys(sidebar().folders)
  folders = folders.map((f) => (f.id === 'news' ? { ...f, name: 'Papers' } : f))
  saving.open()
  await settle()
  expect(Object.keys(sidebar().folders)).toEqual(['Papers', 'Tech'])
  expect(during).toEqual(['Papers', 'Tech'])
})

it('A6 All selected: a feed renamed in the sidebar and then in the panel, the first one refused', async () => {
  await openOver(ALL)
  const saving = gate()
  let held = 0
  onItsWayBack = (_url, method) => (method === 'PATCH' && ++held === 1 ? saving.shut : undefined)
  refused = '/api/subscriptions/s1'
  await renameFromSidebar('Alpha', 'Side')
  await waitFor(() => expect(held).toBe(1))
  refused = null
  rename('f1', 'Panel')
  await settle()
  saving.open()
  await settle()
  expect(subs[0]!.title).toBe('Panel')
  expect(sidebar().folders.News).toEqual(['Beta', 'Panel'])
})
