// @vitest-environment jsdom
//
// Repro for pre-PR review 1, finding 1. The harness is the one in
// `src/app/_frontend/readerRetirementRender.test.tsx`; the river here holds rows
// from BOTH feeds, so the list never empties on a switch.

import type React from 'react'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderDom } from '@/test/renderDom'
import { ROW_HEIGHTS } from '@/app/_frontend/reader/shared'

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
    feedId: i % 2 ? 'feed-2' : 'feed-1',
    feedTitle: 'Outlet',
  }))
  const folders = [
    {
      folderId: null,
      folderName: '',
      folderUnread: 60,
      feeds: [{ feedId: 'feed-1', subscriptionId: 'sub-1', feedTitle: 'Outlet', feedUrl: 'https://outlet.invalid/f', unreadCount: 60 }],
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
  let position = 0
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

beforeEach(() => {
  observers = []
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'],
  })
  vi.stubGlobal('IntersectionObserver', ManualIntersectionObserver)
  vi.stubGlobal('fetch', (input: string) => {
    const raw = String(input)
    if (raw.startsWith('/app-reader/unread?feed=feed-2')) {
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

const scrollable = () => {
  HTMLElement.prototype.scrollTo = function scrollTo(this: HTMLElement, options?: unknown) {
    this.scrollTop = (options as { top: number }).top
  }
}
const click = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await advance(100)
}
const scrollRows = async (rows: number) => {
  list().scrollTop = rows * ROW
  await advance(50)
}
const reinstallIfNew = (before: HTMLElement) => {
  if (list() !== before) installScroller(list())
}

describe('a feed switch starts at the top', () => {
  it('from All to a feed that already has rows in the river', async () => {
    scrollable()
    await mountReader()
    await scrollRows(15)
    await click('Feed 2')
    expect(list().scrollTop).toBe(0)
  })

  it('from a feed back to All', async () => {
    scrollable()
    await mountReader()
    await click('Feed 2')
    await scrollRows(15)
    await click('All feeds')
    expect(list().scrollTop).toBe(0)
  })

  it('from a feed to All and back to the same feed', async () => {
    scrollable()
    await mountReader()
    const first = list()
    await click('Feed 2')
    reinstallIfNew(first)
    await scrollRows(15)
    await click('All feeds')
    await click('Feed 2')
    expect(list().scrollTop).toBe(0)
  })

  it('and a view swap still returns to the row the reader left', async () => {
    scrollable()
    await mountReader()
    await scrollRows(15)
    await click('Outbox')
    await click(/unread/i)
    expect(list().scrollTop).toBe(15 * ROW)
  })
})
