// @vitest-environment jsdom
//
// Red on the branch head a90ae4e (adversarial pass). The stand-in server and helpers are
// the ones from src/app/_frontend/readerPage.test.tsx, so nothing here proves the real routes.

import type React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { stubMatchMedia } from '../../../../src/test/renderDom'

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
  coarse = false,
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
  stubMatchMedia(1280)
  if (coarse) coarsePointer()
  render(<ReaderPage />)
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

const NOT_LOADED = 'Your account did not load, so this change was not saved. Refresh the page to try again.'
const isOn = (testid: string) => screen.getByTestId(testid).getAttribute('aria-pressed') === 'true'
const refusal = () => Response.json({}, { status: 500 })
const settings = () => Response.json({ user: { id: 'u1', theme: 'light', defaultMode: 'triage', layout: 'list', density: 'comfortable' } })

/** A phone or a tablet: the toaster then runs its own timer for each notice. */
const coarsePointer = () => {
  const answer = window.matchMedia
  window.matchMedia = (query) => (query === '(pointer: coarse)' ? { ...answer(query), matches: true } : answer(query))
}

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}))

/** Notices on screen, sampled every 100 ms, as ms after now. */
const visibleFor = async (limit: number) => {
  let last = -1
  for (let t = 0; t <= limit; t += 100) {
    if (notices().includes(NOT_LOADED)) last = t
    await advance(100)
  }
  return last
}

/** In steps, as a browser runs it: one long step would batch the toaster's own renders. */
const pass = async (ms: number) => {
  for (let t = 0; t < ms; t += 50) await advance(50)
}

it('finding 1: on a phone, a second change 5 s after the first keeps its notice for its own six seconds', async () => {
  routes['/api/users/me'] = refusal
  await mountReader(undefined, {}, true)
  await click(screen.getByTestId('layout-grid'))
  await pass(5_000)
  await click(screen.getByTestId('density-full'))
  expect(await visibleFor(8_000)).toBeGreaterThan(5_000)
})

it.each([6_000, 6_100])('finding 1: a second change %d ms after the first, while its notice closes, shows a notice', async (at) => {
  routes['/api/users/me'] = refusal
  await mountReader()
  await click(screen.getByTestId('layout-grid'))
  await pass(at)
  await click(screen.getByTestId('density-full'))
  expect(await visibleFor(8_000)).toBeGreaterThan(5_000)
})
