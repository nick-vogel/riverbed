// @vitest-environment jsdom
//
// River mode keeps the articles that were read by scrolling (riverbed#87), driven
// through the real `/reader` page in the list and in the grid. The rules themselves
// are in `readerReload.ts`; this is the page applying them.
//
// The page is laid out by a small model: exact rows in the list, equal cards in the
// grid, a `scrollTop` that clamps to the content and reports each change through a
// `scroll` event on the next frame, and an `IntersectionObserver` that reports when
// `look()` says a browser would have.
//
// WHAT THIS CANNOT OBSERVE. `fetch` is a stub, so nothing here says what the real
// routes answer or that a read lasts, and no browser scrolls or paints.
// `scripts/gate-retirement.mjs` runs the same rules in Chromium against a real
// Mongo. The iOS compositor is in neither: `docs/diagnoses/riverbed-90-jitter.md`
// section 8 holds what was measured there.

import type React from 'react'
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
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
type Article = { id: string; title: string; summary: null; url: null; publishedAt: string | null; createdAt: string; feedId: string; feedTitle: string }

/** `minute` places the article: a higher one is newer and sorts further up. */
const article = (id: string, minute: number, feed = 1): Article => {
  const stamp = new Date(Date.UTC(2026, 2, 1, 0, minute)).toISOString()
  return { id, title: `Article ${id}`, summary: null, url: null, publishedAt: stamp, createdAt: stamp, feedId: `feed-${feed}`, feedTitle: `Outlet ${feed}` }
}

let layout: Layout
let mode: 'river' | 'triage'
/** What the server holds: every article, and which ones are read. */
let stored: Article[]
let readOnServer: Set<string>
/** The most rows one answer carries, as the real route caps All at 500. */
let cap: number
let marks: { itemId: string; action: string }[]
/** Answers a mark. Replaced to hold or refuse one. */
let answerMark: (itemId: string, action: string) => Response | Promise<Response>
let answerList: ((url: URL) => Response | Promise<Response> | null) | null
let routes: Record<string, () => Response | Promise<Response>>

/** Newest first, and the ones with no date last. */
const sortKey = (a: Article) => `${a.publishedAt ?? ''} ${a.createdAt}`
const unreadOf = (feed: string | null) =>
  stored
    .filter((a) => !readOnServer.has(a.id) && (!feed || a.feedId === feed))
    .sort((a, b) => (sortKey(a) < sortKey(b) ? 1 : -1))
const page = (feed: string | null) => {
  const all = unreadOf(feed)
  const items = all.slice(0, cap)
  const windowFloor = items.length < cap ? null : items.at(-1)!.publishedAt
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
const applyMark = (itemId: string, action: string) => {
  if (action === 'read') readOnServer.add(itemId)
  else readOnServer.delete(itemId)
  return Response.json({ ok: true })
}

let shownList: HTMLElement | null = null
const list = () => {
  // Asked for once per card and per look, so the element is kept while it is in the page.
  if (!shownList?.isConnected) shownList = document.querySelector<HTMLElement>('[data-testid="unread-list"]')
  return shownList
}
const cards = () => [...(list()?.querySelectorAll<HTMLElement>('[data-item-id]') ?? [])]
const card = (id: string) => cards().find((el) => el.dataset.itemId === id)
const mounted = () => cards().map((el) => el.dataset.itemId!)
const isDimmed = (id: string) => card(id)?.querySelector('[data-testid="mark-unread"]') !== null
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

const rowHeight = () => (layout === 'list' ? ROW_HEIGHTS.list.comfortable : GRID.card)
/** The top edge of a card in the scrolled content. */
const contentTop = (el: HTMLElement) => {
  if (layout === 'grid') return GRID.padding + Math.floor([...el.parentElement!.children].indexOf(el) / GRID.columns) * (GRID.card + GRID.gap)
  const placed = el.closest<HTMLElement>('[style*="translateY"]')!
  return Number(/translateY\(([\d.]+)px\)/.exec(placed.style.transform)![1])
}
const contentHeight = (el: HTMLElement) => {
  if (layout === 'list') return Number.parseFloat((el.firstElementChild as HTMLElement).style.height)
  return 2 * GRID.padding + Math.ceil(el.firstElementChild!.childElementCount / GRID.columns) * (GRID.card + GRID.gap) - GRID.gap
}
/** Where a card is on the screen: its top edge, from the top of the list. */
const onScreenAt = (id: string) => {
  const el = card(id)
  return el ? contentTop(el) - list()!.scrollTop : null
}
const onScreen = () =>
  cards()
    .filter((el) => contentTop(el) + rowHeight() > list()!.scrollTop && contentTop(el) < list()!.scrollTop + SCREEN)
    .map((el) => el.dataset.itemId!)
const above = () => mounted().filter((id) => onScreenAt(id)! + rowHeight() <= 0)

class Observer {
  private readonly seen = new Map<Element, boolean | null>()
  constructor(private readonly report: IntersectionObserverCallback) {
    observers.add(this)
  }
  observe(el: Element) {
    if (!this.seen.has(el)) this.seen.set(el, null)
  }
  unobserve(el: Element) {
    this.seen.delete(el)
  }
  disconnect() {
    this.seen.clear()
    observers.delete(this)
  }
  takeRecords() {
    return []
  }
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
const look = async () => {
  act(() => observers.forEach((o) => o.look()))
  await advance(50)
}

let positions: WeakMap<Element, number>
/** Every scroll position the page wrote, apart from the test's own scrolling. */
let writes: number[]
let testScrolls = false
/** Scroll to `top` in steps of half a screen, so every article on the way is seen on the screen. */
const scrollTo = async (top: number) => {
  const step = SCREEN / 2
  while (list()!.scrollTop !== top) {
    const left = top - list()!.scrollTop
    testScrolls = true
    list()!.scrollTop += Math.sign(left) * Math.min(step, Math.abs(left))
    testScrolls = false
    await advance(16)
    await look()
  }
}

const mount = async () => {
  const user = { id: 'u1', theme: 'light', defaultMode: mode, layout, density: 'comfortable' }
  routes['/api/users/me'] = () => Response.json({ user })
  const unread = page(null)
  fixture.loader = {
    themeOverride: 'light',
    layout,
    density: 'comfortable',
    defaultMode: mode,
    unread,
    allFolders: [],
    scope: { feed: null, folder: null },
    cursor: null,
    windowFloor: unread.windowFloor,
  }
  const { Route } = await import('../../../../src/app/_frontend/reader')
  const ReaderPage = (Route as unknown as { options: { component: React.ComponentType } }).options.component
  renderDom(<ReaderPage />, 1280)
  await advance(100)
  await look()
}
const click = async (el: HTMLElement) => {
  fireEvent.click(el)
  await advance(50)
}
const refresh = () => click(screen.getByTestId('refresh-scope'))
const press = (id: string, control: string) => click(within(card(id)!).getByTestId(control))
const swipeLeft = async (id: string) => {
  const touch = (x: number) => [{ clientX: x, clientY: 300, identifier: 0 }]
  fireEvent.touchStart(card(id)!, { touches: touch(400) })
  fireEvent.touchMove(card(id)!, { touches: touch(250) })
  fireEvent.touchEnd(card(id)!, { touches: [], changedTouches: touch(250) })
  await advance(1_000)
}
/** Add a feed whose job never ends, so the page reads the list again on every poll. */
const startAdd = async () => {
  routes['/app-feeds/add'] = () => Response.json({ ok: true, addId: 'pending' })
  routes['/api/feed-adds/pending'] = () => Response.json({ status: 'running' })
  await click(screen.getByTestId('add-feed-button'))
  fireEvent.change(screen.getByTestId('add-url'), { target: { value: 'https://new.invalid/f' } })
  await click(screen.getByTestId('add-button'))
}
const nextPoll = async () => {
  await advance(2_500)
  await look()
}
/** Leaves feed 1, whose articles go with it on the server. */
const serveUnsubscribe = () => {
  const feed = { id: 'feed-1', url: 'https://outlet-1.invalid/f', title: 'Outlet 1' }
  routes['/api/subscriptions'] = () => Response.json({ docs: [{ id: 'sub-1', feed }] })
  routes['/api/subscriptions/sub-1'] = () => {
    stored = stored.filter((a) => a.feedId !== 'feed-1')
    return Response.json({ ok: true })
  }
}
const markedRead = () => marks.filter((m) => m.action === 'read').map((m) => m.itemId)

// Loading the page's modules takes over a second, and is no part of the first test.
beforeAll(async () => {
  await import('../../../../src/app/_frontend/reader')
})

beforeEach(() => {
  layout = 'list'
  mode = 'river'
  stored = Array.from({ length: 36 }, (_, i) => article(`a${i}`, 600 - i * 5, i % 2 ? 2 : 1))
  readOnServer = new Set()
  cap = 500
  marks = []
  answerMark = applyMark
  answerList = null
  observers = new Set()
  positions = new WeakMap()
  writes = []
  routes = {
    '/app-reader/outbox': () => Response.json({ saves: [] }),
    '/api/folders': () => Response.json({ docs: [] }),
  }
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'],
  })
  vi.stubGlobal('IntersectionObserver', Observer)
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    if (url.pathname === '/app-reader/unread') {
      const own = answerList?.(url)
      return own ?? Response.json(page(url.searchParams.get('feed')))
    }
    if (url.pathname === MARK_ROUTE) {
      const mark = JSON.parse(String(init?.body)) as { itemId: string; action: string }
      marks.push(mark)
      return answerMark(mark.itemId, mark.action)
    }
    return (routes[url.pathname] ?? (() => Response.json({ ok: true })))()
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(SCREEN)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(SCREEN)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this === list()) return new DOMRect(0, 0, 600, SCREEN)
    return this.dataset.itemId && list()?.contains(this)
      ? new DOMRect(0, contentTop(this) - list()!.scrollTop, 600, rowHeight())
      : new DOMRect()
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
    configurable: true,
    get(this: HTMLElement) {
      const at = positions.get(this) ?? 0
      if (this !== list()) return at
      // Content that got shorter moves the position for good, as in a browser.
      const kept = Math.max(0, Math.min(at, contentHeight(this) - SCREEN))
      positions.set(this, kept)
      return kept
    },
    set(this: HTMLElement, value: number) {
      const before = this.scrollTop
      positions.set(this, Math.max(0, value))
      if (this !== list()) return
      if (!testScrolls) writes.push(this.scrollTop)
      if (this.scrollTop !== before) requestAnimationFrame(() => this.dispatchEvent(new Event('scroll')))
    },
  })
  HTMLElement.prototype.scrollTo = function scrollTo(this: HTMLElement, options?: unknown) {
    this.scrollTop = (options as { top: number }).top
  }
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


describe('riverbed#87 review 5 repros', () => {
  const ROW = ROW_HEIGHTS.list.comfortable

  it('Finding 1a: swiped row whose mark succeeds beside failed auto-marks at scrollTop 0 stays out of the list', async () => {
    await mount()
    const autoWaiting: (() => void)[] = []
    let swipeAnswer: (() => void) | null = null
    answerMark = (itemId, action) => {
      if (itemId === 'a7') {
        return new Promise((resolve) => {
          swipeAnswer = () => resolve(applyMark(itemId, action))
        })
      }
      return new Promise((resolve) => {
        autoWaiting.push(() => resolve(Response.json({ ok: false }, { status: 500 })))
      })
    }
    await scrollTo(5 * ROW + 20)
    stored.push(article('new1', 1_000))
    await refresh()
    expect(list()!.scrollTop).toBe(0)
    expect(autoWaiting).toHaveLength(5)

    await swipeLeft('a7')
    expect(swipeAnswer).not.toBeNull()

    swipeAnswer!()
    autoWaiting.forEach((fn) => fn())
    await advance(50)

    expect(mounted()).not.toContain('a7')
  })

  it('Finding 1b: swiped row whose mark succeeds beside failed auto-marks while off-screen stays out of the list', async () => {
    await mount()
    const autoWaiting: (() => void)[] = []
    let swipeAnswer: (() => void) | null = null
    answerMark = (itemId, action) => {
      if (itemId === 'a7') {
        return new Promise((resolve) => {
          swipeAnswer = () => resolve(applyMark(itemId, action))
        })
      }
      return new Promise((resolve) => {
        autoWaiting.push(() => resolve(Response.json({ ok: false }, { status: 500 })))
      })
    }
    await scrollTo(5 * ROW + 20)
    await refresh()
    await swipeLeft('a7')
    await click(screen.getByTestId('nav-outbox'))
    expect(list()).toBeNull()

    swipeAnswer!()
    autoWaiting.forEach((fn) => fn())
    await advance(50)

    await click(screen.getByTestId('feed-row-all'))
    expect(mounted()).not.toContain('a7')
  })

  it('Finding 2: manual mark on an unsubscribed feed that fails before reload settles does not put the row back', async () => {
    await mount()
    let failA6: (() => void) | null = null
    answerMark = () =>
      new Promise((resolve) => {
        failA6 = () => resolve(Response.json({ ok: false }, { status: 500 }))
      })
    await press('a6', 'mark-read')
    expect(mounted()).not.toContain('a6')

    serveUnsubscribe()
    await click(screen.getByTestId('manage-feeds-link'))
    answerList = () => new Promise(() => {})
    await click(screen.getByTestId('unsubscribe'))
    failA6!()
    await advance(50)
    await click(screen.getByTestId('feed-row-all'))
    expect(mounted()).not.toContain('a6')
  })
})
