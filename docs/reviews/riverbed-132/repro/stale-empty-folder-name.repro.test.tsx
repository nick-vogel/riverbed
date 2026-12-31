// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { renderDom } from '../../../../src/test/renderDom'
import { Route } from '../../../../src/app/_frontend/reader'

vi.hoisted(() => {
  globalThis.fetch = async () => Response.json({ user: { id: 'u1' } })
})

type Sub = { id: string; feedId: string; own: string; url: string; title: string | null; folder: string | null; unread: number }

let folders: Array<{ id: string; name: string }>
let subs: Sub[]
let listReads: string[]

const summaryTree = () =>
  [...folders, { id: null, name: '' }]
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
  folders = [
    { id: 'news', name: 'News' },
    { id: 'tech', name: 'Tech' },
    { id: 'empty1', name: 'Work' },
  ]
  subs = [
    { id: 's1', feedId: 'f1', own: 'Alpha', url: 'https://alpha.invalid/f', title: null, folder: 'news', unread: 3 },
    { id: 's2', feedId: 'f2', own: 'Beta', url: 'https://beta.invalid/f', title: null, folder: 'news', unread: 5 },
    { id: 's3', feedId: 'f3', own: 'Gamma', url: 'https://gamma.invalid/f', title: null, folder: 'tech', unread: 7 },
  ]
  listReads = []
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), 'http://localhost')
    const [, folderId] = /^\/api\/folders\/(.+)$/.exec(url.pathname) ?? []
    if (folderId && init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body)) as { name: string }
      folders = folders.map((f) => (f.id === folderId ? { ...f, name: body.name } : f))
      return Response.json({ doc: { id: folderId, name: body.name } })
    }
    const [, subId] = /^\/api\/subscriptions\/(.+)$/.exec(url.pathname) ?? []
    if (subId && init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body)) as Partial<Sub>
      subs = subs.map((s) => (s.id === subId ? { ...s, ...body } : s))
      return Response.json({ doc: { id: subId } })
    }
    switch (url.pathname) {
      case '/api/users/me':
        return Response.json({ user: { id: 'u1' } })
      case '/api/folders':
        return Response.json({ docs: folders })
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

const sidebarFolders = () =>
  Object.fromEntries(
    screen.getAllByTestId('folder-group').map((group) => [
      group.querySelector('[data-testid="folder-row"]')!.getAttribute('title'),
      within(group).queryAllByTestId('feed-row').map((row) => row.getAttribute('title')),
    ]),
  )

it('Finding 2: moving a feed into an empty folder renamed in the sidebar keeps the new folder name', async () => {
  vi.spyOn(Route, 'useLoaderData').mockReturnValue({
    themeOverride: null,
    layout: null,
    density: null,
    defaultMode: null,
    unread: { ...counts(), items: [] },
    allFolders: [...folders],
    scope: { feed: 'f3', folder: null },
    cursor: null,
    windowFloor: null,
  } as never)
  const ReaderPage = Route.options.component!
  renderDom(<ReaderPage />, 1280)
  await waitFor(() => expect(listReads).toHaveLength(1))
  fireEvent.click(await screen.findByTestId('manage-feeds-link'))
  await screen.findAllByTestId('sub-row')

  const workGroup = screen
    .getAllByTestId('folder-group')
    .find((g) => g.querySelector('[data-testid="folder-row"]')?.getAttribute('title') === 'Work')!
  const trigger = within(workGroup).getByTestId('folder-row-menu-trigger')
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
  fireEvent.click(await screen.findByTestId('rename-folder'))
  const input = await screen.findByTestId('folder-rename-input')
  fireEvent.change(input, { target: { value: 'Projects' } })
  fireEvent.keyDown(input, { key: 'Enter' })

  await waitFor(() => expect(sidebarFolders()).toEqual({ News: ['Alpha', 'Beta'], Projects: [], Tech: ['Gamma'] }))

  const panelRowF1 = screen.getAllByTestId('sub-row').find((row) => row.dataset.feedId === 'f1')!
  fireEvent.change(within(panelRowF1).getByTestId('move-folder-select'), { target: { value: 'empty1' } })
  await new Promise((r) => setTimeout(r, 60))

  expect(sidebarFolders()).toEqual({ News: ['Beta'], Projects: ['Alpha'], Tech: ['Gamma'] })
})
