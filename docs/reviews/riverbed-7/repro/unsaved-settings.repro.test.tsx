// @vitest-environment jsdom
//
// Red on the branch head 4bdfda2 (pre-pr-review-1.md). The stand-in server and helpers
// are the ones from src/app/_frontend/readerPage.test.tsx, so nothing here proves the real routes.

import type React from 'react'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { renderDom } from '../../../../src/test/renderDom'

const FEED = 'feed-1'
const COUNT = 3

const fixture = vi.hoisted(() => ({ loader: {} as Record<string, unknown> }))

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  const navigate = () => Promise.resolve()
  return {
    ...actual,
    createFileRoute: () => (options: unknown) => ({
      options,
      useLoaderData: () => fixture.loader,
      useNavigate: () => navigate,
    }),
  }
})
vi.mock('../../../../src/functions/readerBootstrap.functions', () => ({ getReaderBootstrapFn: vi.fn() }))
vi.mock('../../../../src/app/_frontend/useNewItemsProbe', () => ({
  accelerateProbe: () => {},
  resetProbeAcceleration: () => {},
  useNewItemsProbe: () => ({ hasNew: false, outcome: null, outcomeJobId: null }),
}))
vi.mock('../../../../src/lib/authClient', () => ({
  authClient: { passkey: { listUserPasskeys: () => Promise.resolve({ data: [{ id: 'pk' }] }) } },
}))

const unreadItems = () =>
  Array.from({ length: COUNT }, (_, i) => ({
    id: `item-${i}`,
    title: `Article ${i}`,
    summary: null,
    url: `https://outlet.invalid/${i}`,
    publishedAt: '2026-03-01T00:00:00.000Z',
    createdAt: '2026-03-01T00:00:00.000Z',
    feedId: FEED,
    feedTitle: 'Outlet',
  }))
const unreadTree = () => [
  {
    folderId: null,
    folderName: '',
    folderUnread: COUNT,
    feeds: [{ feedId: FEED, subscriptionId: 'sub-1', feedTitle: 'Outlet', feedUrl: 'https://outlet.invalid/f', unreadCount: COUNT }],
  },
]
const unreadPage = () => ({ items: unreadItems(), folders: unreadTree(), totalUnread: COUNT, cursor: null, windowFloor: null })
/** `/app-reader/unread` as the route answers it: a scoped read carries no counts. */
const unreadAnswer = (url: URL) => (url.search ? { items: unreadItems(), cursor: null, windowFloor: null } : unreadPage())

type Handler = (url: URL, init?: RequestInit) => Response | Promise<Response>
let routes: Record<string, Handler>
let requests: string[]

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

const click = async (el: HTMLElement) => {
  fireEvent.click(el)
  await advance(50)
}

const mountReader = async (
  scope: { feed: string | null; folder: string | null } = { feed: null, folder: null },
  loader: Record<string, unknown> = {},
) => {
  fixture.loader = {
    themeOverride: 'light',
    layout: 'list',
    density: 'comfortable',
    defaultMode: 'triage',
    unread: unreadPage(),
    allFolders: [],
    scope,
    cursor: null,
    windowFloor: null,
    ...loader,
  }
  const { Route } = await import('../../../../src/app/_frontend/reader')
  const ReaderPage = (Route as unknown as { options: { component: React.ComponentType } }).options.component
  renderDom(<ReaderPage />, 1280)
  await advance(100)
}

const rows = () => screen.queryAllByTestId('unread-item').map((el) => el.dataset.itemId)
const notices = () =>
  [...document.querySelectorAll('[data-sonner-toast]:not([data-removed="true"])')].map((el) => el.querySelector('[data-title]')?.textContent)

beforeEach(() => {
  requests = []
  routes = {
    '/api/users/me': () =>
      Response.json({ user: { id: 'u1', theme: 'light', defaultMode: 'triage', layout: 'list', density: 'comfortable' } }),
    '/app-reader/unread': (url) => Response.json(unreadAnswer(url)),
    '/app-reader/outbox': () => Response.json({ saves: [] }),
    '/api/folders': () => Response.json({ docs: [] }),
  }
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'],
  })
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    requests.push(url.pathname + url.search)
    return (routes[url.pathname] ?? (() => Response.json({ ok: true })))(url, init)
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(800)
  // jsdom has none of these three.
  HTMLElement.prototype.setPointerCapture = () => {}
  HTMLElement.prototype.scrollIntoView = () => {}
  HTMLElement.prototype.scrollTo = () => {}
})

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(HTMLElement.prototype, 'setPointerCapture')
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo')
  window.localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const NOT_LOADED = 'Your settings did not load, so this change was not saved. Refresh the page to try again.'
const isOn = (testid: string) => screen.getByTestId(testid).getAttribute('aria-pressed') === 'true'
const settings = () => Response.json({ user: { id: 'u1', theme: 'light', defaultMode: 'triage', layout: 'list', density: 'comfortable' } })
const refusal = () => Response.json({}, { status: 500 })

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}))

it.each(['layout-list', 'density-comfortable', 'mode-triage', 'reader-theme-light'])(
  'finding 2: pressing the option that is already on (%s) does not say that a change was lost',
  async (control) => {
    routes['/api/users/me'] = refusal
    await mountReader()
    expect(isOn(control)).toBe(true)
    await click(screen.getByTestId(control))
    expect(notices()).toEqual([])
  },
)

it('finding 3: a failed read that a Retry has replaced does not say that the settings did not load', async () => {
  const reads: { answer: (res: Response) => void }[] = []
  routes['/api/users/me'] = () => new Promise((resolve) => reads.push({ answer: resolve }))
  const list = routes['/app-reader/unread']
  routes['/app-reader/unread'] = refusal
  await mountReader(undefined, { unread: null })
  await click(screen.getByTestId('layout-grid'))
  routes['/app-reader/unread'] = list
  await click(screen.getByRole('button', { name: /try again|retry/i }))
  expect(reads).toHaveLength(2)
  reads[1].answer(settings())
  await advance(50)
  reads[0].answer(refusal())
  await advance(50)
  expect(notices()).toEqual([])
})

it('finding 4: a change made before the settings load is saved once they have', async () => {
  let answer = () => {}
  routes['/api/users/me'] = () => new Promise((resolve) => (answer = () => resolve(settings())))
  await mountReader()
  await click(screen.getByTestId('layout-grid'))
  answer()
  await advance(100)
  expect(notices()).not.toContain(NOT_LOADED)
  expect(isOn('layout-grid')).toBe(true)
})
