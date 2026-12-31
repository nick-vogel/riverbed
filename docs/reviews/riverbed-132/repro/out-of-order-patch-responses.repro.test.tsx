// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
let patchInterceptors: Array<(apply: () => void) => Promise<Response>>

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
    { id: 's2', feedId: 'f2', own: 'Beta', url: 'https://beta.invalid/f', title: null, folder: 'news', unread: 5 },
    { id: 's3', feedId: 'f3', own: 'Gamma', url: 'https://gamma.invalid/f', title: null, folder: 'tech', unread: 7 },
  ]
  listReads = []
  patchInterceptors = []
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), 'http://localhost')
    const [, subId] = /^\/api\/subscriptions\/(.+)$/.exec(url.pathname) ?? []
    if (subId && init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body)) as Partial<Sub>
      const apply = () => {
        subs = subs.map((s) => (s.id === subId ? { ...s, ...body } : s))
      }
      const intercept = patchInterceptors.shift()
      if (intercept) return intercept(apply)
      apply()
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

const openOverFeed = async () => {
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
}

const sidebarFolders = () =>
  Object.fromEntries(
    screen.getAllByTestId('folder-group').map((group) => [
      group.querySelector('[data-testid="folder-row"]')!.getAttribute('title'),
      within(group).queryAllByTestId('feed-row').map((row) => row.getAttribute('title')),
    ]),
  )
const panelRow = (feedId: string) => screen.getAllByTestId('sub-row').find((row) => row.dataset.feedId === feedId)!
const inPanel = (feedId: string, control: string) => within(panelRow(feedId)).getByTestId(control)

describe('Finding 1: out-of-order PATCH responses in ManageFeedsPanel revert the sidebar on a scoped view', () => {
  it('move: sidebar stays in Unsorted when move 1 response arrives after move 2', async () => {
    await openOverFeed()

    let releaseFirst!: () => void
    patchInterceptors.push((apply) => {
      apply()
      return new Promise<Response>((resolve) => {
        releaseFirst = () => resolve(Response.json({ doc: { id: 's1' } }))
      })
    })
    patchInterceptors.push((apply) => {
      apply()
      return Promise.resolve(Response.json({ doc: { id: 's1' } }))
    })

    fireEvent.change(inPanel('f1', 'move-folder-select'), { target: { value: 'tech' } })
    fireEvent.change(inPanel('f1', 'move-folder-select'), { target: { value: '' } })
    await waitFor(() => expect(sidebarFolders().Unsorted).toEqual(['Alpha']))

    releaseFirst()
    await new Promise((r) => setTimeout(r, 60))

    expect((inPanel('f1', 'move-folder-select') as HTMLSelectElement).value).toBe('')
    expect(sidebarFolders()).toEqual({ News: ['Beta'], Tech: ['Gamma'], Unsorted: ['Alpha'] })
  })

  it('rename: sidebar stays on Second when rename 1 response arrives after rename 2', async () => {
    await openOverFeed()

    let releaseFirst!: () => void
    patchInterceptors.push((apply) => {
      apply()
      return new Promise<Response>((resolve) => {
        releaseFirst = () => resolve(Response.json({ doc: { id: 's1' } }))
      })
    })
    patchInterceptors.push((apply) => {
      apply()
      return Promise.resolve(Response.json({ doc: { id: 's1' } }))
    })

    fireEvent.click(inPanel('f1', 'rename-feed'))
    fireEvent.change(inPanel('f1', 'rename-input'), { target: { value: 'First' } })
    fireEvent.click(inPanel('f1', 'confirm-rename'))

    fireEvent.change(inPanel('f1', 'rename-input'), { target: { value: 'Second' } })
    fireEvent.click(inPanel('f1', 'confirm-rename'))
    await waitFor(() => expect(sidebarFolders().News).toEqual(['Beta', 'Second']))

    releaseFirst()
    await new Promise((r) => setTimeout(r, 60))

    expect(panelRow('f1').textContent).toContain('Second')
    expect(sidebarFolders().News).toEqual(['Beta', 'Second'])
  })
})
