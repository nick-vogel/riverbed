// @vitest-environment jsdom
//
// A tap on the list, then a scroll that is not a touch (a scrollbar or a key).
// The harness is copied from `src/app/_frontend/readerRetirementRender.test.tsx`.
//
// WHAT THIS CANNOT OBSERVE. jsdom has no compositor, so it shows that rows leave
// while the list moves, and not what a real scrollbar thumb does afterwards.

import type React from 'react'
import { act, cleanup } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { renderDom } from '@/test/renderDom'
import { READ_RETIRE_DWELL_MS, ROW_HEIGHTS } from '@/app/_frontend/reader/shared'
import { MARK_ROUTE } from '@/app/_frontend/readerRoutePaths'
import { readScrollWitness, resetRetirementTraceForTests } from '@/app/_frontend/retirementTrace'

const ROW = ROW_HEIGHTS.list.comfortable
const VIEWPORT = 800

const renders = vi.hoisted(() => ({ page: 0, sidebar: 0, toolbar: 0, actionBar: 0 }))

const fixture = vi.hoisted(() => {
  const items = Array.from({ length: 60 }, (_, i) => ({
    id: `item-${i}`,
    title: `Article ${i}`,
    summary: null,
    url: null,
    publishedAt: '2026-03-01T00:00:00.000Z',
    createdAt: '2026-03-01T00:00:00.000Z',
    feedId: 'feed-1',
    feedTitle: 'Outlet',
  }))
  const folders = [
    {
      folderId: null,
      folderName: '',
      folderUnread: 60,
      feeds: [{ feedId: 'feed-1', subscriptionId: 'sub-1', feedTitle: 'Outlet', feedUrl: 'https://outlet.invalid/f', unreadCount: 60 }],
    },
    {
      folderId: 'folder-2',
      folderName: 'Second',
      folderUnread: 0,
      feeds: [{ feedId: 'feed-2', subscriptionId: 'sub-2', feedTitle: 'Second Outlet', feedUrl: 'https://second.invalid/f', unreadCount: 0 }],
    },
    {
      folderId: 'folder-3',
      folderName: 'Third',
      folderUnread: 0,
      feeds: [{ feedId: 'feed-3', subscriptionId: 'sub-3', feedTitle: 'Quiet Outlet', feedUrl: 'https://quiet.invalid/f', unreadCount: 0 }],
    },
  ]
  const unread = { items, folders, totalUnread: 60, cursor: null, windowFloor: null }
  return {
    unread,
    loader: {
      themeOverride: 'light',
      layout: 'list',
      density: 'comfortable',
      defaultMode: 'river',
      unread,
      allFolders: [],
      scope: { feed: null, folder: null },
      cursor: null,
      windowFloor: null,
    },
  }
})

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
vi.mock('@/functions/readerBootstrap.functions', () => ({ getReaderBootstrapFn: vi.fn() }))
vi.mock('@/app/_frontend/useNewItemsProbe', () => ({
  accelerateProbe: () => {},
  resetProbeAcceleration: () => {},
  useNewItemsProbe: () => {
    renders.page += 1
    return { hasNew: false, outcome: null, outcomeJobId: null }
  },
}))
vi.mock('@/lib/authClient', () => ({
  authClient: { passkey: { listUserPasskeys: () => Promise.resolve({ data: [{ id: 'pk' }] }) } },
}))
vi.mock('@/app/_frontend/reader/ReaderSidebar', async () => {
  const { useSidebar } = await import('@/components/ui/sidebar')
  return {
    ReaderSidebar: ({
      onSelectSharedView,
      onSelectScope,
    }: {
      onSelectSharedView: (view: string) => void
      onSelectScope: (scope: { feed: string | null; folder: string | null }) => void
    }) => {
      useSidebar()
      renders.sidebar += 1
      return (
        <>
          <button type="button" onClick={() => onSelectSharedView('outbox')}>
            Outbox
          </button>
          <button type="button" onClick={() => onSelectScope({ feed: null, folder: null })}>
            All feeds
          </button>
          <button type="button" onClick={() => onSelectScope({ feed: 'feed-2', folder: null })}>
            Feed 2
          </button>
          <button type="button" onClick={() => onSelectScope({ feed: null, folder: 'folder-2' })}>
            Folder 2
          </button>
          <button type="button" onClick={() => onSelectScope({ feed: null, folder: 'folder-3' })}>
            Empty folder
          </button>
          <button type="button" onClick={() => onSelectScope({ feed: 'feed-3', folder: null })}>
            Slow feed
          </button>
        </>
      )
    },
  }
})
vi.mock('@/app/_frontend/reader/ReaderToolbar', () => ({
  ReaderToolbar: () => {
    renders.toolbar += 1
    return null
  },
}))
vi.mock('@/app/_frontend/reader/ReaderActionBar', () => ({
  ReaderActionBar: () => {
    renders.actionBar += 1
    return null
  },
}))

type ObservedInstance = {
  callback: IntersectionObserverCallback
  disconnected: boolean
  observedAfterDisconnect: number
}
let observers: ObservedInstance[] = []
let reportIntersection: IntersectionObserverCallback = () => {}
class ManualIntersectionObserver {
  private readonly record: ObservedInstance
  constructor(callback: IntersectionObserverCallback) {
    reportIntersection = callback
    this.record = { callback, disconnected: false, observedAfterDisconnect: 0 }
    observers.push(this.record)
  }
  observe() {
    if (this.record.disconnected) this.record.observedAfterDisconnect += 1
  }
  unobserve() {}
  disconnect() {
    this.record.disconnected = true
  }
}

const answers: Record<string, unknown> = {
  '/api/users/me': { user: { id: 'u1', theme: 'light', defaultMode: 'river', layout: 'list', density: 'comfortable' } },
  '/app-reader/unread': fixture.unread,
  '/app-reader/outbox': { saves: [] },
  '/api/folders': { docs: [] },
}

const list = () => {
  const el = document.querySelector<HTMLElement>('[data-testid="unread-list"]')
  if (!el) throw new Error('the unread list is not mounted')
  return el
}
const row = (index: number) => document.querySelector<HTMLElement>(`[data-item-id="item-${index}"]`)
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

/** Give the mounted container a browser's scroll behaviour. */
const installScroller = (el: HTMLElement) => {
  let position = el.scrollTop
  const clamp = (value: number) => {
    const content = Number.parseFloat((el.firstElementChild as HTMLElement).style.height)
    return Math.max(0, Math.min(value, content - VIEWPORT))
  }
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => clamp(position),
    set: (value: number) => {
      const next = clamp(value)
      if (next === position) return
      position = next
      requestAnimationFrame(() => el.dispatchEvent(new Event('scroll')))
    },
  })
}

const mountReader = async () => {
  const { Route } = await import('@/app/_frontend/reader')
  const ReaderPage = (Route as unknown as { options: { component: React.ComponentType } }).options.component
  renderDom(<ReaderPage />, 1280)
  await advance(100)
  installScroller(list())
}

/** Scroll to `top`, and report the first `count` rows as read on the way past. */
const readPast = async (count: number, top: number) => {
  list().scrollTop = top
  await advance(50)
  const entry = (index: number, isIntersecting: boolean) =>
    ({
      target: { dataset: { itemId: `item-${index}` } },
      isIntersecting,
      rootBounds: { top: 0 },
      boundingClientRect: { bottom: isIntersecting ? ROW : -1 },
    }) as unknown as IntersectionObserverEntry
  await act(async () => {
    for (let i = 0; i < count; i += 1) reportIntersection([entry(i, true)], null as never)
    for (let i = 0; i < count; i += 1) reportIntersection([entry(i, false)], null as never)
  })
  await advance(50)
}

beforeEach(() => {
  observers = []
  for (const item of fixture.unread.items) item.feedId = 'feed-1'
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'],
  })
  vi.stubGlobal('IntersectionObserver', ManualIntersectionObserver)
  vi.stubGlobal('fetch', (input: string) => {
    const raw = String(input)
    if (raw.startsWith('/app-reader/unread?feed=feed-2') || raw.startsWith('/app-reader/unread?folder=folder-2')) {
      const feed2Items = Array.from({ length: 40 }, (_, i) => ({
        id: `feed2-item-${i}`,
        title: `Feed 2 Article ${i}`,
        summary: null,
        url: null,
        publishedAt: '2026-03-02T00:00:00.000Z',
        createdAt: '2026-03-02T00:00:00.000Z',
        feedId: 'feed-2',
        feedTitle: 'Second Outlet',
      }))
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true, scoped: true, items: feed2Items, cursor: null, windowFloor: null }), {
          status: 200,
        }),
      )
    }
    if (raw.startsWith('/app-reader/unread?feed=feed-3')) return new Promise(() => {})
    if (raw.startsWith('/app-reader/unread?folder=folder-3')) {
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true, scoped: true, items: [], cursor: null, windowFloor: null }), { status: 200 }),
      )
    }
    const path = raw.split('?')[0]
    return Promise.resolve(new Response(JSON.stringify(answers[path] ?? { ok: true }), { status: 200 }))
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(VIEWPORT)
})

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo')
  window.localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it.each([
  ['with no tap before it', false],
  ['after an earlier tap on the list', true],
])('removes nothing while a scrollbar moves the list, %s', async (_name, tapped) => {
  await mountReader()
  await readPast(9, 9 * ROW + 20)
  if (tapped) {
    for (const [type, length] of [['touchstart', 1], ['touchend', 0]] as const) {
      const event = new Event(type)
      Object.defineProperty(event, 'touches', { value: { length } })
      list().dispatchEvent(event)
      await advance(50)
    }
  }
  await advance(READ_RETIRE_DWELL_MS - 2_000)

  let jumpedBackAtMs: number | null = null
  for (let frame = 0; frame < 312; frame += 1) {
    const before = list().scrollTop
    list().scrollTop += 1
    await advance(16)
    if (jumpedBackAtMs === null && list().scrollTop < before) jumpedBackAtMs = frame * 16
  }
  expect(jumpedBackAtMs).toBeNull()
})
