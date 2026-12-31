// @vitest-environment jsdom
import type React from 'react'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderDom } from '../../../../src/test/renderDom'
import { ROW_HEIGHTS } from '../../../../src/app/_frontend/reader/shared'
import { MARK_ROUTE } from '../../../../src/app/_frontend/readerRoutePaths'

const SCREEN = 800
const GRID = { columns: 3, card: 180, gap: 16, padding: 16 }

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

type Layout = 'list' | 'grid'
type Article = { id: string; title: string; summary: null; url: null; publishedAt: string; createdAt: string; feedId: string; feedTitle: string }

const article = (id: string, minute: number, feed = 1): Article => {
  const stamp = new Date(Date.UTC(2026, 2, 1, 0, minute)).toISOString()
  return { id, title: `Article ${id}`, summary: null, url: null, publishedAt: stamp, createdAt: stamp, feedId: `feed-${feed}`, feedTitle: `Outlet ${feed}` }
}

let layout: Layout
let stored: Article[]
let readOnServer: Set<string>
let answerMark: (itemId: string, action: string) => Response | Promise<Response>
let answerList: ((url: URL) => Response | Promise<Response> | null) | null
let routes: Record<string, () => Response>

const unreadOf = (feed: string | null) =>
  stored
    .filter((a) => !readOnServer.has(a.id) && (!feed || a.feedId === feed))
    .sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : -1))
const page = (feed: string | null) => {
  const all = unreadOf(feed)
  const items = all.slice(0, 500)
  const windowFloor = null
  if (feed) return { ok: true, scoped: true, items, cursor: null, windowFloor }
  const folders = [
    {
      folderId: null,
      folderName: '',
      folderUnread: all.length,
      feeds: [1, 2].map((n) => ({
        feedId: `feed-${n}`,
        subscriptionId: `sub-${n}`,
        feedTitle: `Outlet ${n}`,
        feedUrl: `https://outlet-${n}.invalid/f`,
        unreadCount: unreadOf(`feed-${n}`).length,
      })),
    },
  ]
  return { ok: true, items, folders, totalUnread: all.length, cursor: null, windowFloor }
}

let shownList: HTMLElement | null = null
const list = () => {
  if (!shownList?.isConnected) shownList = document.querySelector<HTMLElement>('[data-testid="unread-list"]')
  return shownList
}
const cards = () => [...(list()?.querySelectorAll<HTMLElement>('[data-item-id]') ?? [])]
const mounted = () => cards().map((el) => el.dataset.itemId!)
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

const rowHeight = () => (layout === 'list' ? ROW_HEIGHTS.list.comfortable : GRID.card)
const contentTop = (el: HTMLElement) => {
  if (layout === 'grid') return GRID.padding + Math.floor([...el.parentElement!.children].indexOf(el) / GRID.columns) * (GRID.card + GRID.gap)
  const placed = el.closest<HTMLElement>('[style*="translateY"]')!
  return Number(/translateY\(([\d.]+)px\)/.exec(placed.style.transform)![1])
}
const contentHeight = (el: HTMLElement) => {
  if (layout === 'list') return Number.parseFloat((el.firstElementChild as HTMLElement).style.height)
  return 2 * GRID.padding + Math.ceil(el.firstElementChild!.childElementCount / GRID.columns) * (GRID.card + GRID.gap) - GRID.gap
}
const onScreen = () =>
  cards()
    .filter((el) => contentTop(el) + rowHeight() > list()!.scrollTop && contentTop(el) < list()!.scrollTop + SCREEN)
    .map((el) => el.dataset.itemId!)

class Observer {
  private readonly seen = new Map<Element, boolean | null>()
  constructor(private readonly report: IntersectionObserverCallback) { observers.add(this) }
  observe(el: Element) { if (!this.seen.has(el)) this.seen.set(el, null) }
  unobserve(el: Element) { this.seen.delete(el) }
  disconnect() { this.seen.clear(); observers.delete(this) }
  takeRecords() { return [] }
  look() {
    const entries = [...this.seen].flatMap(([target, before]) => {
      if (!target.isConnected) return []
      const top = contentTop(target as HTMLElement) - list()!.scrollTop
      const isIntersecting = top + rowHeight() >= 0 && top <= SCREEN
      if (isIntersecting === before) return []
      this.seen.set(target, isIntersecting)
      return [{ target, isIntersecting, rootBounds: { top: 0 }, boundingClientRect: { bottom: top + rowHeight() } }]
    })
    if (entries.length > 0) this.report(entries as never, this as never)
  }
}
let observers: Set<Observer>
const look = async () => { act(() => observers.forEach((o) => o.look())); await advance(50) }
let positions: WeakMap<Element, number>
const scrollTo = async (top: number) => {
  const step = SCREEN / 2
  while (list()!.scrollTop !== top) {
    const left = top - list()!.scrollTop
    list()!.scrollTop += Math.sign(left) * Math.min(step, Math.abs(left))
    await advance(16)
    await look()
  }
}
const click = async (el: HTMLElement) => { fireEvent.click(el); await advance(50) }

const mount = async () => {
  const user = { id: 'u1', theme: 'light', defaultMode: 'river', layout, density: 'comfortable' }
  routes['/api/users/me'] = () => Response.json({ user })
  const unread = page(null)
  fixture.loader = {
    themeOverride: 'light', layout, density: 'comfortable', defaultMode: 'river',
    unread, allFolders: [], scope: { feed: null, folder: null }, cursor: null, windowFloor: null,
  }
  const { Route } = await import('../../../../src/app/_frontend/reader')
  const ReaderPage = (Route as unknown as { options: { component: React.ComponentType } }).options.component
  renderDom(<ReaderPage />, 1280)
  await advance(100)
  await look()
}

beforeAll(async () => {
  await import('../../../../src/app/_frontend/reader')
})

beforeEach(() => {
  layout = 'list'
  stored = Array.from({ length: 60 }, (_, i) => article(`a${i}`, 600 - i * 5, i % 2 ? 2 : 1))
  readOnServer = new Set()
  answerMark = (id, action) => { if (action === 'read') readOnServer.add(id); else readOnServer.delete(id); return Response.json({ ok: true }) }
  answerList = null
  observers = new Set()
  positions = new WeakMap()
  routes = { '/app-reader/outbox': () => Response.json({ saves: [] }), '/api/folders': () => Response.json({ docs: [] }) }
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] })
  vi.stubGlobal('IntersectionObserver', Observer)
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    if (url.pathname === '/app-reader/unread') return answerList?.(url) ?? Response.json(page(url.searchParams.get('feed')))
    if (url.pathname === MARK_ROUTE) {
      const m = JSON.parse(String(init?.body)) as { itemId: string; action: string }
      return answerMark(m.itemId, m.action)
    }
    return (routes[url.pathname] ?? (() => Response.json({ ok: true })))()
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(SCREEN)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(SCREEN)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this === list()) return new DOMRect(0, 0, 600, SCREEN)
    return this.dataset.itemId && list()?.contains(this) ? new DOMRect(0, contentTop(this) - list()!.scrollTop, 600, rowHeight()) : new DOMRect()
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
    configurable: true,
    get(this: HTMLElement) {
      const at = positions.get(this) ?? 0
      if (this !== list()) return at
      const kept = Math.max(0, Math.min(at, contentHeight(this) - SCREEN))
      positions.set(this, kept)
      return kept
    },
    set(this: HTMLElement, value: number) {
      const before = this.scrollTop
      positions.set(this, Math.max(0, value))
      if (this !== list()) return
      if (this.scrollTop !== before) requestAnimationFrame(() => this.dispatchEvent(new Event('scroll')))
    },
  })
  HTMLElement.prototype.scrollTo = function scrollTo(this: HTMLElement, options?: unknown) { this.scrollTop = (options as { top: number }).top }
  HTMLElement.prototype.scrollIntoView = () => {}
  HTMLElement.prototype.setPointerCapture = () => {}
})

afterEach(() => {
  cleanup()
  for (const name of ['scrollTop', 'scrollTo', 'scrollIntoView', 'setPointerCapture']) Reflect.deleteProperty(HTMLElement.prototype, name)
  window.localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('riverbed#87 review 1 repros', () => {
  it('finding 1: multiple failed pre-refresh auto-marks at scrollTop 0 restore every failed article', async () => {
    await mount()
    const waiting: (() => void)[] = []
    answerMark = () => new Promise((resolve) => waiting.push(() => resolve(Response.json({ ok: false }, { status: 500 }))))
    await scrollTo(5 * ROW_HEIGHTS.list.comfortable + 20)
    stored.push(article('new1', 1_000))
    await click(screen.getByTestId('refresh-scope'))
    expect(list()!.scrollTop).toBe(0)
    waiting.forEach((fn) => fn())
    await advance(100)
    expect(mounted().slice(0, 6)).toEqual(['new1', 'a0', 'a1', 'a2', 'a3', 'a4'])
  })

  it.each(['list', 'grid'] as const)('finding 2: unsubscribing in Manage feeds keeps the reading place in %s', async (kind) => {
    layout = kind
    await mount()
    await scrollTo(1_010)
    const firstSurviving = onScreen().find((id) => Number(id.slice(1)) % 2 === 1)!
    const feed = { id: 'feed-1', url: 'https://outlet-1.invalid/f', title: 'Outlet 1' }
    routes['/api/subscriptions'] = () => Response.json({ docs: [{ id: 'sub-1', feed }] })
    routes['/api/subscriptions/sub-1'] = () => {
      stored = stored.filter((a) => a.feedId !== 'feed-1')
      return Response.json({ ok: true })
    }
    answerList = (url) => new Promise((resolve) => setTimeout(() => resolve(Response.json(page(url.searchParams.get('feed')))), 50))
    await click(screen.getByTestId('manage-feeds-link'))
    await click(screen.getByTestId('unsubscribe'))
    await advance(150)
    await click(screen.getByTestId('feed-row-all'))
    await look()
    expect(onScreen()).toContain(firstSurviving)
  })

  it('finding 3: failed pre-refresh auto-mark does not resurrect an article swept by Mark all read', async () => {
    await mount()
    const waiting: (() => void)[] = []
    answerMark = () => new Promise((resolve) => waiting.push(() => resolve(Response.json({ ok: false }, { status: 500 }))))
    await scrollTo(5 * ROW_HEIGHTS.list.comfortable + 20)
    await click(screen.getByTestId('refresh-scope'))
    routes['/app-items/mark-all'] = () => {
      stored.forEach((a) => readOnServer.add(a.id))
      return Response.json({ ok: true, markedIds: stored.map((a) => a.id) })
    }
    await click(screen.getByText('Mark all read'))
    expect(list()).toBeNull()
    waiting.forEach((fn) => fn())
    await advance(100)
    expect(list()).toBeNull()
  })

  it('finding 4: off-screen grid returning after refresh with new articles lands at scrollTop 0', async () => {
    layout = 'grid'
    await mount()
    await scrollTo(1_010)
    let answer = () => {}
    answerList = () => new Promise((resolve) => (answer = () => resolve(Response.json(page(null)))))
    await click(screen.getByTestId('refresh-scope'))
    await click(screen.getByTestId('nav-outbox'))
    stored.push(article('new1', 1_000), article('new2', 990))
    answer()
    await advance(50)
    await click(screen.getByTestId('feed-row-all'))
    await look()
    expect(list()!.scrollTop).toBe(0)
  })
})
