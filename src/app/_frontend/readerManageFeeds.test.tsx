// @vitest-environment jsdom
//
// An edit to the feeds or folders, on the real `/reader` page with one feed or one
// folder selected (riverbed#145). The list read of such a view brings no sidebar, so
// the sidebar follows the newest read of the feeds, whatever order the answers come in.
//
// WHAT THIS CANNOT OBSERVE. `fetch` is a stub that keeps subscriptions the way the
// server does, so nothing here says what the real routes answer.
// `scripts/gate-manage-feeds.mjs` makes the same edits against a real Mongo.

import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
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

it('goes back to All when the selected feed is the one that was left', async () => {
  await openOver({ feed: 'f3', folder: null })
  fireEvent.click(inPanel('f3', 'unsubscribe'))
  await waitFor(() => expect(sidebar()).toEqual({ all: 8, folders: { News: ['Alpha', 'Beta'], Tech: [] } }))
  await waitFor(() => expect(listReads.at(-1)).toBe('all'))
})

const moveTo = (feedId: string, folder: string) =>
  fireEvent.change(inPanel(feedId, 'move-folder-select'), { target: { value: folder } })
/** A gate that is shut until `open()`. */
const gate = () => {
  let open = () => {}
  const shut = new Promise<void>((resolve) => (open = resolve))
  return { shut, open: () => open() }
}
const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 50)))

describe('answers that come back out of order', () => {
  it.each(['/api/subscriptions/s1', '/app-reader/unread'])('ends on the last of two moves when %s answers the first one last', async (path) => {
    await openOver({ feed: 'f3', folder: null })
    const late = gate()
    let held = 0
    onItsWayBack = (url) => {
      const isIt = url.pathname === path && (path !== '/app-reader/unread' || url.search === '?counts=only')
      if (isIt && ++held === 1) return late.shut
    }
    moveTo('f1', 'tech')
    await waitFor(() => expect(held).toBe(1))
    moveTo('f1', '')
    const last = { News: ['Beta'], Tech: ['Gamma'], Unsorted: ['Alpha'] }
    await waitFor(() => expect(sidebar().folders).toEqual(last))
    late.open()
    await settle()
    expect(sidebar().folders).toEqual(last)
  })

  it('ends on the last of two renames when the first is answered last', async () => {
    await openOver({ feed: 'f3', folder: null })
    const late = gate()
    let held = 0
    onItsWayBack = (_url, method) => (method === 'PATCH' && ++held === 1 ? late.shut : undefined)
    rename('f1', 'First')
    fireEvent.change(inPanel('f1', 'rename-input'), { target: { value: 'Second' } })
    fireEvent.click(inPanel('f1', 'confirm-rename'))
    await waitFor(() => expect(sidebar().folders.News).toEqual(['Beta', 'Second']))
    late.open()
    await settle()
    expect(sidebar().folders.News).toEqual(['Beta', 'Second'])
  })
})

const renameFolderInSidebar = async (from: string, to: string) => {
  const group = screen.getAllByTestId('folder-group').find((g) => g.querySelector('[data-testid="folder-row"]')!.getAttribute('title') === from)!
  fireEvent.pointerDown(within(group).getByTestId('folder-row-menu-trigger'), { button: 0, ctrlKey: false })
  fireEvent.click(await screen.findByTestId('rename-folder'))
  const input = await screen.findByTestId('folder-rename-input')
  fireEvent.change(input, { target: { value: to } })
  fireEvent.keyDown(input, { key: 'Enter' })
}

describe('a folder renamed in the sidebar while Manage Feeds is open', () => {
  beforeEach(async () => {
    folders = [...FOLDERS, { id: 'work', name: 'Work' }]
    await openOver({ feed: 'f3', folder: null })
  })

  it('keeps its new name when a feed is moved into it', async () => {
    await renameFolderInSidebar('Work', 'Projects')
    await waitFor(() => expect(sidebar().folders).toHaveProperty('Projects'))
    moveTo('f1', 'work')
    await waitFor(() => expect(sidebar().folders).toEqual({ News: ['Beta'], Projects: ['Alpha'], Tech: ['Gamma'] }))
  })

  it('never shows the old name again from a read that was sent before the rename was saved', async () => {
    const before = gate()
    const after = gate()
    let held = 0
    onItsWayBack = (url) => (url.search === '?counts=only' ? [before, after][held++]?.shut : undefined)
    moveTo('f1', 'work')
    await waitFor(() => expect(held).toBe(1))
    await renameFolderInSidebar('Work', 'Projects')
    await waitFor(() => expect(held).toBe(2))
    before.open()
    await settle()
    expect(Object.keys(sidebar().folders)).toEqual(['News', 'Projects', 'Tech'])
    after.open()
    await waitFor(() => expect(sidebar().folders).toEqual({ News: ['Beta'], Projects: ['Alpha'], Tech: ['Gamma'] }))
  })

  it('keeps its new name when the folder list read before the rename comes in last', async () => {
    const late = gate()
    let held = 0
    // The panel reads the folders too, with no limit.
    onItsWayBack = (url) => (url.pathname === '/api/folders' && url.searchParams.get('limit') === '200' && ++held === 1 ? late.shut : undefined)
    moveTo('f1', 'tech')
    await waitFor(() => expect(held).toBe(1))
    await renameFolderInSidebar('Work', 'Projects')
    await settle()
    late.open()
    await settle()
    expect(sidebar().folders).toEqual({ News: ['Beta'], Projects: [], Tech: ['Alpha', 'Gamma'] })
  })
})

it.each([
  ['saved', 'Papers'],
  ['refused', 'News'],
])('shows a move made while a rename in the sidebar was on its way to be %s', async (end, name) => {
  await openOver({ feed: 'f3', folder: null })
  const saving = gate()
  refused = end === 'refused' ? '/api/folders/news' : null
  onItsWayBack = (url, method) => (url.pathname === '/api/folders/news' && method === 'PATCH' ? saving.shut : undefined)
  await renameFolderInSidebar('News', 'Papers')
  moveTo('f1', 'tech')
  await settle()
  expect(Object.keys(sidebar().folders)).toEqual(['Papers', 'Tech'])
  saving.open()
  await waitFor(() => expect(sidebar().folders).toEqual({ [name]: ['Beta'], Tech: ['Alpha', 'Gamma'] }))
})

// A failed Mark all read reads the counts again, with the list of All.
it('takes only the counts from an answer that is older than a move', async () => {
  await openOver({ feed: 'f3', folder: null })
  fireEvent.click(screen.getAllByTestId('feed-row').find((row) => row.getAttribute('title') === 'Gamma')!)
  subs[1]!.unread = 50
  const late = gate()
  refused = '/app-items/mark-all'
  let held = 0
  onItsWayBack = (url) => (url.pathname + url.search === '/app-reader/unread' && ++held === 1 ? late.shut : undefined)
  fireEvent.click(await screen.findByTestId('mark-all-read'))
  await waitFor(() => expect(held).toBe(1))
  fireEvent.click(screen.getByTestId('manage-feeds-link'))
  await screen.findAllByTestId('sub-row')
  moveTo('f1', 'tech')
  const moved = { News: ['Beta'], Tech: ['Alpha', 'Gamma'] }
  await waitFor(() => expect(sidebar().folders).toEqual(moved))
  late.open()
  await waitFor(() => expect(sidebar()).toEqual({ all: 60, folders: moved }))
})

it('keeps the counts on screen, which can hold a mark that the server does not have yet', async () => {
  await openOver({ feed: 'f3', folder: null })
  subs[1]!.unread = 50
  moveTo('f1', 'tech')
  await waitFor(() => expect(sidebar()).toEqual({ all: 15, folders: { News: ['Beta'], Tech: ['Alpha', 'Gamma'] } }))
})

it('keeps the sidebar as it was when the read for it fails', async () => {
  await openOver({ feed: 'f3', folder: null })
  refused = '/app-reader/unread?counts=only'
  moveTo('f1', 'tech')
  await waitFor(() => expect((inPanel('f1', 'move-folder-select') as HTMLSelectElement).value).toBe('tech'))
  await settle()
  expect(sidebar()).toEqual({ all: 15, folders: { News: ['Alpha', 'Beta'], Tech: ['Gamma'] } })
})

describe('an edit in the sidebar itself, with another feed selected', () => {
  beforeEach(() => openOver({ feed: 'f3', folder: null }))
  const openMenu = (row: HTMLElement, trigger: string) =>
    fireEvent.pointerDown(within(row).getByTestId(trigger), { button: 0, ctrlKey: false })
  const feedItem = (title: string) => screen.getAllByTestId('feed-row').find((row) => row.getAttribute('title') === title)!.closest('li')!

  it('shows what a deleted folder left behind', async () => {
    openMenu(screen.getAllByTestId('folder-group').find((g) => g.querySelector('[title="News"]'))!, 'folder-row-menu-trigger')
    fireEvent.click(await screen.findByTestId('delete-folder'))
    await waitFor(() => expect(sidebar()).toEqual({ all: 15, folders: { Tech: ['Gamma'], Unsorted: ['Alpha', 'Beta'] } }))
  })

  it('drops a feed that was left', async () => {
    openMenu(feedItem('Alpha'), 'feed-row-menu-trigger')
    fireEvent.click(await screen.findByTestId('unsubscribe-feed'))
    await waitFor(() => expect(sidebar()).toEqual({ all: 12, folders: { News: ['Beta'], Tech: ['Gamma'] } }))
  })
})

describe.each([
  ['All', { feed: null, folder: null }],
  ['a feed', { feed: 'f3', folder: null }],
  ['a folder', { feed: null, folder: 'tech' }],
])('with %s selected, a new feed shows in the sidebar', (_name, scope) => {
  beforeEach(async () => {
    await openOver(scope)
    fireEvent.click(screen.getByTestId('add-feed-button'))
  })
  const withNewcomer = { all: 19, folders: { News: ['Alpha', 'Beta'], Tech: ['Gamma'], Unsorted: ['Newcomer'] } }

  it('once it is added', async () => {
    fireEvent.change(await screen.findByTestId('add-url'), { target: { value: 'https://new.invalid/feed' } })
    fireEvent.click(screen.getByTestId('add-button'))
    await screen.findByText('Feed added.')
    await waitFor(() => expect(sidebar()).toEqual(withNewcomer))
  })

  it('once its file is imported', async () => {
    fireEvent.mouseDown(await screen.findByTestId('tab-opml'), { button: 0 })
    const file = new File(['<opml/>'], 'feeds.opml')
    file.text = async () => '<opml/>' // jsdom has no `File.text`
    fireEvent.change(await screen.findByTestId('opml-file'), { target: { files: [file] } })
    await waitFor(() => expect(screen.getByTestId('opml-import')).toHaveProperty('disabled', false))
    fireEvent.click(screen.getByTestId('opml-import'))
    await screen.findByText('Import complete.')
    await waitFor(() => expect(sidebar()).toEqual(withNewcomer))
  })
})
