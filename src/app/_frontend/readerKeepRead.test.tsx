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

import { renderDom } from '../../test/renderDom'
import { ROW_HEIGHTS } from './reader/shared'
import { MARK_ROUTE } from './readerRoutePaths'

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
vi.mock('../../functions/readerBootstrap.functions', () => ({ getReaderBootstrapFn: vi.fn() }))
vi.mock('./useNewItemsProbe', () => ({
  accelerateProbe: () => {},
  resetProbeAcceleration: () => {},
  useNewItemsProbe: () => ({ hasNew: false, outcome: null, outcomeJobId: null }),
}))
vi.mock('../../lib/authClient', () => ({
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
/** The feeds that were unsubscribed from. */
let left: Set<string>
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
      feeds: [1, 2].filter((n) => !left.has(`feed-${n}`)).map((n) => ({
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
  const { Route } = await import('./reader')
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
    left.add('feed-1')
    return Response.json({ ok: true })
  }
}
const markedRead = () => marks.filter((m) => m.action === 'read').map((m) => m.itemId)

// Loading the page's modules takes over a second, and is no part of the first test.
beforeAll(async () => {
  await import('./reader')
})

beforeEach(() => {
  layout = 'list'
  mode = 'river'
  stored = Array.from({ length: 36 }, (_, i) => article(`a${i}`, 600 - i * 5, i % 2 ? 2 : 1))
  readOnServer = new Set()
  left = new Set()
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

describe.each(['list', 'grid'] as const)('in the %s', (kind) => {
  const DEPTH = 1_010
  /** The article at the top of the screen at `DEPTH`, and how many are above it. */
  const passed = kind === 'list' ? Math.floor(DEPTH / ROW_HEIGHTS.list.comfortable) : Math.floor((DEPTH - GRID.padding) / (GRID.card + GRID.gap)) * GRID.columns
  const top = `a${passed}`
  const readIds = Array.from({ length: passed }, (_, i) => `a${i}`)

  const readDown = async () => {
    layout = kind
    await mount()
    await scrollTo(DEPTH)
    expect(markedRead().sort()).toEqual([...readIds].sort())
    writes = []
  }

  it('leaves the articles read by scrolling where they are, dimmed, for as long as the reader reads on', async () => {
    await readDown()
    const before = { screen: onScreen(), at: onScreenAt(top) }

    // Ten minutes, with the wheel and the finger busy.
    for (let i = 0; i < 10; i += 1) {
      list()!.dispatchEvent(new Event('wheel'))
      fireEvent.touchStart(list()!, { touches: [{ clientX: 1, clientY: 1 }] })
      fireEvent.touchEnd(list()!, { touches: [], changedTouches: [{ clientX: 1, clientY: 1 }] })
      await advance(60_000)
    }
    expect(writes).toEqual([])
    expect({ screen: onScreen(), at: onScreenAt(top) }).toEqual(before)

    await scrollTo(0)
    expect(onScreen().slice(0, 3)).toEqual(['a0', 'a1', 'a2'])
    expect(onScreen().filter((id) => readIds.includes(id)).every(isDimmed)).toBe(true)
    expect(writes).toEqual([])
  })

  it('drops them on a refresh and keeps the article at the top of the screen where it is', async () => {
    await readDown()
    const at = onScreenAt(top)
    await refresh()
    expect(mounted().filter((id) => readIds.includes(id))).toEqual([])
    expect(onScreenAt(top)).toBe(at)
    await look()
    expect(markedRead()).toHaveLength(passed)
  })

  it('shows the first new article after a refresh, with nothing unread above it and nothing marked', async () => {
    await readDown()
    stored.push(article('new1', 1_000), article('new2', 990))
    await refresh()
    expect(onScreen().slice(0, 2)).toEqual(['new1', 'new2'])
    expect(above()).toEqual([])
    await look()
    expect(markedRead()).toHaveLength(passed)
  })

  it('keeps them, and the place, through a reload that nobody asked for', async () => {
    await readDown()
    const at = onScreenAt(top)
    // The new feed's articles go above the screen, between the read ones and on it.
    stored.push(...[1_000, 990, 980, 598, 597].map((minute) => article(`new${minute}`, minute)))
    await startAdd()
    await nextPoll()
    expect(onScreenAt(top)).toBe(at)
    expect(markedRead()).toHaveLength(passed)

    await nextPoll()
    expect(onScreenAt(top)).toBe(at)
    await scrollTo(0)
    expect(onScreen().slice(0, 4)).toEqual(['new1000', 'new990', 'new980', 'a0'])
    expect(isDimmed('a0')).toBe(true)
    expect(isDimmed('new1000')).toBe(false)
    expect(markedRead()).toHaveLength(passed)
  })

  it('writes no scroll position for a reload that changes nothing above the screen', async () => {
    await readDown()
    await startAdd()
    await nextPoll()
    expect(writes).toEqual([])
  })

  it('goes back up, on a refresh, to the articles such a reload put above the screen', async () => {
    await readDown()
    stored.push(article('new1', 1_000))
    await startAdd()
    await nextPoll()
    expect(onScreen()).not.toContain('new1')
    await refresh()
    expect(onScreen()[0]).toBe('new1')
  })

  it('keeps the articles on screen when an import fills the whole answer with newer ones', async () => {
    cap = 36
    await readDown()
    const at = onScreenAt(top)
    stored.push(...Array.from({ length: 45 }, (_, i) => article(`new${i}`, 5_000 - i)))
    await startAdd()
    await nextPoll()
    expect(onScreenAt(top)).toBe(at)
    expect(markedRead()).toHaveLength(passed)
  })

  it('keeps the articles with no date on screen when newer ones push them out of the answer', async () => {
    cap = 36
    stored = stored.map((a, i) => (i < 12 ? a : { ...a, publishedAt: null }))
    await readDown()
    const before = { screen: onScreen(), at: onScreenAt(top) }
    stored.push(...Array.from({ length: 30 }, (_, i) => article(`new${i}`, 5_000 - i)))
    expect(page(null).items.map((a) => a.id)).not.toContain(before.screen.at(-1))
    expect(page(null).windowFloor).toBeNull()
    await startAdd()
    await nextPoll()
    expect({ screen: onScreen(), at: onScreenAt(top) }).toEqual(before)
  })

  it.each([
    ['every article from the screen down', ['a0'], ['a0', 'new0', 'new1']],
    ['the whole list', [], ['new0', 'new1', 'new2']],
  ])('shows the articles that arrive when %s has gone', async (_name, left, expected) => {
    layout = kind
    mode = 'triage'
    await mount()
    await scrollTo(DEPTH)
    await startAdd()
    for (const { id } of stored) if (!left.includes(id)) readOnServer.add(id)
    stored.push(...Array.from({ length: 40 }, (_, i) => article(`new${i}`, 590 - i)))
    await nextPoll()
    expect(onScreen().slice(0, 3)).toEqual(expected)
    await refresh()
    expect(onScreen().slice(0, 3)).toEqual(expected)
  })

  it('keeps the place through a refresh and a reload that land while another view is open', async () => {
    await readDown()
    const at = onScreenAt(top)
    let answer = () => {}
    answerList = () => new Promise((resolve) => (answer = () => resolve(Response.json(page(null)))))
    await refresh()
    await click(screen.getByTestId('nav-outbox'))
    expect(list()).toBeNull()
    answer()
    await advance(50)
    await click(screen.getByTestId('feed-row-all'))
    await look()
    expect(mounted().filter((id) => readIds.includes(id))).toEqual([])
    expect(onScreenAt(top)).toBe(at)
    expect(markedRead()).toHaveLength(passed)
  })

  it.each([
    [
      'Manage feeds',
      async () => {
        await click(screen.getByTestId('manage-feeds-link'))
        expect(list()).toBeNull()
        await click(screen.getByTestId('unsubscribe'))
      },
    ],
    [
      'the sidebar',
      async () => {
        const row = screen.getByTitle('Outlet 1').closest('li')!
        fireEvent.keyDown(within(row).getByTestId('feed-row-menu-trigger'), { key: 'Enter' })
        await advance(50)
        await click(screen.getByTestId('unsubscribe-feed'))
      },
    ],
  ])('keeps the place among the other feeds when one is unsubscribed from in %s', async (_name, unsubscribe) => {
    // Enough articles left that the shorter list can still scroll to the place.
    stored.push(...Array.from({ length: 40 }, (_, i) => article(`b${i}`, 400 - i * 5, 2)))
    await readDown()
    const held = onScreen().find((id) => stored.some((a) => a.id === id && a.feedId === 'feed-2'))!
    const at = onScreenAt(held)
    serveUnsubscribe()
    answerList = (url) => new Promise((resolve) => setTimeout(() => resolve(Response.json(page(url.searchParams.get('feed')))), 50))
    await unsubscribe()
    await advance(150)
    if (!list()) await click(screen.getByTestId('feed-row-all'))
    await look()
    expect(mounted().filter((id) => id.startsWith('a') && Number(id.slice(1)) % 2 === 0)).toEqual([])
    expect(onScreenAt(held)).toBe(at)
    expect(markedRead()).toHaveLength(passed)
  })

  it('starts at the top when Undo brings back everything that Mark all read took', async () => {
    await readDown()
    routes['/app-items/mark-all'] = () => Response.json({ ok: true, markedIds: ['a35'], restored: 1 })
    await click(screen.getByText('Mark all read'))
    expect(list()).toBeNull()
    await click(screen.getByText('Undo'))
    await advance(100)
    expect(list()!.scrollTop).toBe(0)
    expect(onScreen()[0]).toBe(top)
  })
})

describe('the articles read by scrolling', () => {
  const ROW = ROW_HEIGHTS.list.comfortable
  const readFive = async () => {
    await mount()
    await scrollTo(5 * ROW + 20)
    expect(markedRead()).toEqual(['a0', 'a1', 'a2', 'a3', 'a4'])
  }

  // A burst larger than the rows the list keeps ready once emptied the screen for a frame.
  it('leave on a refresh without taking a row on screen out of the page for a moment', async () => {
    await mount()
    await scrollTo(17 * ROW + 20)
    const visible = onScreen()
    const nodes = visible.map((id) => card(id))
    const removed = new Set<Node>()
    const watcher = new MutationObserver((records) => {
      for (const record of records) record.removedNodes.forEach((node) => removed.add(node))
    })
    watcher.observe(list()!, { childList: true, subtree: true })
    await refresh()
    watcher.disconnect()

    expect(list()!.scrollTop).toBe(20)
    expect(visible.filter((_, i) => [...removed].some((node) => node.contains(nodes[i]!)))).toEqual([])
    expect(visible.map((id) => card(id))).toEqual(nodes)
  })

  it.each([
    ['answers', () => Response.json(page('feed-1'))],
    ['has not answered yet', () => new Promise<Response>(() => {})],
  ])('are gone from another feed as soon as it is picked, when the server %s', async (_name, answer) => {
    await readFive()
    answerList = answer
    await click(screen.getByTitle('Outlet 1'))
    expect(onScreen()[0]).toBe('a6')
    expect(mounted().filter((id) => ['a0', 'a2', 'a4'].includes(id))).toEqual([])
  })

  it('are gone after picking another feed and coming back, however late the answers are', async () => {
    await readFive()
    const waiting: (() => void)[] = []
    answerList = (url) => new Promise((resolve) => waiting.push(() => resolve(Response.json(page(url.searchParams.get('feed'))))))
    await click(screen.getByTitle('Outlet 1'))
    await click(screen.getByTestId('feed-row-all'))
    waiting.forEach((answer) => answer())
    await advance(100)
    expect(onScreen()[0]).toBe('a5')
  })

  it('are gone when the reader is opened again', async () => {
    await readFive()
    cleanup()
    await mount()
    expect(onScreen()[0]).toBe('a5')
  })

  it('stay when the refresh fails, and through the next reload that nobody asked for', async () => {
    await readFive()
    answerList = () => new Response('no', { status: 502 })
    await refresh()
    answerList = null
    await startAdd()
    await nextPoll()
    await scrollTo(0)
    expect(onScreen()[0]).toBe('a0')
    expect(isDimmed('a0')).toBe(true)
  })

  it('go on a refresh that another reload overtakes', async () => {
    await readFive()
    await startAdd()
    let hold = true
    answerList = () => (hold ? new Promise(() => {}) : null)
    await refresh()
    hold = false
    await nextPoll()
    expect(mounted()).not.toContain('a4')
  })

  it('stay after a refresh that another reload overtakes, when that reload fails', async () => {
    await readFive()
    await startAdd()
    let answerRefresh = () => {}
    answerList = () => new Promise((resolve) => (answerRefresh = () => resolve(Response.json(page(null)))))
    await refresh()
    answerList = () => new Response('no', { status: 502 })
    await nextPoll()
    answerRefresh()
    answerList = null
    await nextPoll()
    expect(above()).toEqual(['a0', 'a1', 'a2', 'a3', 'a4'])
    expect(list()!.scrollTop).toBe(5 * ROW + 20)
  })

  it.each([
    ['a refresh', refresh],
    ['picking another feed', () => click(screen.getByTitle('Outlet 1'))],
  ])('go on %s that the server answers before it has the last of the marks', async (_name, readAgain) => {
    await mount()
    const waiting: (() => void)[] = []
    answerMark = (itemId, action) => new Promise((resolve) => waiting.push(() => resolve(applyMark(itemId, action))))
    await scrollTo(5 * ROW + 20)
    await readAgain()
    expect(mounted()).not.toContain('a4')
    waiting.forEach((answer) => answer())
    await advance(50)
    expect(mounted()).not.toContain('a4')
  })

  it('come back unread when such a mark fails', async () => {
    await mount()
    const waiting: (() => void)[] = []
    answerMark = () => new Promise((resolve) => waiting.push(() => resolve(Response.json({ ok: false }, { status: 500 }))))
    await scrollTo(5 * ROW + 20)
    await refresh()
    const at = onScreenAt('a5')
    waiting.forEach((answer) => answer())
    await advance(50)
    expect(onScreenAt('a5')).toBe(at)
    expect(mounted()).toContain('a4')
    expect(isDimmed('a4')).toBe(false)
  })

  it.each([
    [
      'the list is at the top',
      ['new1', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5'],
      async () => {
        stored.push(article('new1', 1_000))
        await refresh()
        expect(list()!.scrollTop).toBe(0)
      },
    ],
    [
      'another view is open',
      ['a0', 'a1', 'a2', 'a3', 'a4', 'a5'],
      async () => {
        await refresh()
        await click(screen.getByTestId('nav-outbox'))
        expect(list()).toBeNull()
      },
    ],
  ])('all come back unread when several such marks fail together while %s', async (_name, expected, refreshAndLeave) => {
    await mount()
    const waiting: (() => void)[] = []
    answerMark = () => new Promise((resolve) => waiting.push(() => resolve(Response.json({ ok: false }, { status: 500 }))))
    await scrollTo(5 * ROW + 20)
    await refreshAndLeave()
    expect(waiting).toHaveLength(5)
    waiting.forEach((answer) => answer())
    await advance(50)
    if (!list()) await click(screen.getByTestId('feed-row-all'))
    expect(mounted().slice(0, expected.length)).toEqual(expected)
    expect(expected.filter(isDimmed)).toEqual([])
  })

  describe.each([
    ['the list is at the top', 0, 5 * ROW + 20],
    ['the list is scrolled down', ROW + 20, 5 * ROW + 20],
  ])('come back with an article handled by hand when the requests fail together while %s', (_name, below, depth) => {
    it.each([
      ['marked read', () => press('a7', 'mark-read')],
      [
        'saved',
        async () => {
          await press('a7', 'save')
          fireEvent.change(screen.getByTestId('why-input'), { target: { value: 'Worth keeping' } })
          await click(screen.getByTestId('confirm-save'))
        },
      ],
    ])('that was %s', async (_how, handle) => {
      await mount()
      const waiting: (() => void)[] = []
      const refuse = () => new Promise<Response>((resolve) => waiting.push(() => resolve(Response.json({ ok: false }, { status: 500 }))))
      answerMark = refuse
      routes['/app-save'] = refuse
      await scrollTo(depth)
      stored.push(article('new1', 1_000))
      await refresh()
      if (below) await scrollTo(below)
      const autoMarks = waiting.length
      await handle()
      expect(mounted()).not.toContain('a7')
      expect(waiting).toHaveLength(autoMarks + 1)
      // The one by hand answers first, as it does on a connection that comes back.
      waiting.reverse().forEach((answer) => answer())
      await advance(50)
      expect(mounted().filter((id) => /^(new1|a[0-8])$/.test(id))).toEqual(['new1', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'])
    })
  })

  it.each([
    [
      'Mark all read took them',
      [],
      async () => {
        routes['/app-items/mark-all'] = () => {
          stored.forEach((a) => readOnServer.add(a.id))
          return Response.json({ ok: true, markedIds: stored.map((a) => a.id) })
        }
        await click(screen.getByText('Mark all read'))
      },
    ],
    [
      'their feed was unsubscribed from',
      ['a1', 'a3', 'a5'],
      async () => {
        serveUnsubscribe()
        await click(screen.getByTestId('manage-feeds-link'))
        await click(screen.getByTestId('unsubscribe'))
        await click(screen.getByTestId('feed-row-all'))
      },
    ],
  ])('stay away when such a mark fails after %s', async (_name, expected, takeAway) => {
    await mount()
    const waiting: (() => void)[] = []
    answerMark = () => new Promise((resolve) => waiting.push(() => resolve(Response.json({ ok: false }, { status: 500 }))))
    await scrollTo(5 * ROW + 20)
    await refresh()
    await takeAway()
    expect(waiting).toHaveLength(5)
    waiting.forEach((answer) => answer())
    await advance(50)
    expect(mounted().slice(0, 3)).toEqual(expected)
    expect(expected.filter(isDimmed)).toEqual([])
  })

  it('can still be marked unread, which keeps the article on the next refresh', async () => {
    await readFive()
    await scrollTo(0)
    await click(card('a1')!.querySelector<HTMLElement>('[data-testid="mark-unread"]')!)
    expect(isDimmed('a1')).toBe(false)
    await refresh()
    expect(onScreen().slice(0, 2)).toEqual(['a1', 'a5'])
  })

  it.each([
    ['its button in the list', 'list', () => press('a1', 'mark-unread')],
    ['its button in the grid', 'grid', () => press('a1', 'mark-unread')],
    ['a left swipe', 'list', () => swipeLeft('a1')],
  ] as const)('offer no Undo once they are marked unread with %s', async (_how, kind, markUnread) => {
    layout = kind
    await mount()
    await scrollTo(5 * ROW + 20)
    await scrollTo(0)
    expect(within(card('a1')!).queryByTestId('undo')).not.toBeNull()
    await markUnread()
    expect(isDimmed('a1')).toBe(false)
    expect(within(card('a1')!).queryByTestId('undo')).toBeNull()
  })

  it.each(['mark-unread', 'undo'])('keep their Undo, and their place through a reload, when %s fails', async (control) => {
    await readFive()
    await startAdd()
    await scrollTo(0)
    answerMark = () => Response.json({ ok: false }, { status: 500 })
    await press('a1', control)
    expect(isDimmed('a1')).toBe(true)
    expect(within(card('a1')!).queryByTestId('undo')).not.toBeNull()
    await nextPoll()
    expect(mounted().slice(0, 3)).toEqual(['a0', 'a1', 'a2'])
  })

  it('are unread again when the server refused both the read and its Undo', async () => {
    await mount()
    const waiting: (() => void)[] = []
    answerMark = () => new Promise((resolve) => waiting.push(() => resolve(Response.json({ ok: false }, { status: 500 }))))
    await scrollTo(ROW + 20)
    await scrollTo(0)
    await press('a0', 'undo')
    waiting[0]()
    await advance(50)
    waiting[1]()
    await advance(50)
    expect(isDimmed('a0')).toBe(false)
    expect(within(card('a0')!).queryByTestId('undo')).toBeNull()
  })

  it('stay on a refresh when they are marked unread before the server has the read', async () => {
    await mount()
    const waiting: (() => void)[] = []
    answerMark = (itemId, action) => new Promise((resolve) => waiting.push(() => resolve(applyMark(itemId, action))))
    await scrollTo(2 * ROW + 20)
    await scrollTo(0)
    await click(card('a1')!.querySelector<HTMLElement>('[data-testid="mark-unread"]')!)
    await refresh()
    expect(onScreen().slice(0, 2)).toEqual(['a1', 'a2'])
    expect(isDimmed('a1')).toBe(false)
    waiting.forEach((answer) => answer())
  })

  it('go with their feed when it is unsubscribed from in Manage feeds, and the others stay', async () => {
    await readFive()
    serveUnsubscribe()
    await click(screen.getByTestId('manage-feeds-link'))
    await click(screen.getByTestId('unsubscribe'))
    await advance(100)
    await click(screen.getByTestId('feed-row-all'))
    await scrollTo(0)
    expect(onScreen().slice(0, 3)).toEqual(['a1', 'a3', 'a5'])
    expect(isDimmed('a3')).toBe(true)
  })

  it('are the only read ones that stay, even when an article arrives while the server answers', async () => {
    layout = 'grid'
    await mount()
    await startAdd()
    readOnServer.add('a35')
    // The server counts beside its list read, so the total can include an article the list missed.
    answerList = () => Response.json({ ...page(null), totalUnread: page(null).items.length + 1 })
    await nextPoll()
    expect(mounted().at(-1)).toBe('a34')
  })

  it('take the feed name that a rename gives them', async () => {
    await readFive()
    stored = stored.map((a) => (a.feedId === 'feed-1' ? { ...a, feedTitle: 'Renamed' } : a))
    await startAdd()
    await nextPoll()
    await scrollTo(0)
    expect(card('a0')!.textContent).toContain('Renamed')
  })

  it('hand the keyboard selection to the next article when they go', async () => {
    await mount()
    fireEvent.keyDown(document.body, { key: 'j' })
    await advance(50)
    await scrollTo(5 * ROW + 20)
    await refresh()
    const selected = cards().find((el) => el.getAttribute('aria-selected') === 'true')
    expect(selected?.dataset.itemId).toBe('a5')
  })

  it('do not come back with a swipe that is undone, which shows its article again', async () => {
    await readFive()
    await scrollTo(5 * ROW)
    await swipeLeft('a5')
    expect(onScreen()[0]).toBe('a6')

    await click(document.querySelector<HTMLElement>('[data-sonner-toast] [data-action]')!)
    await advance(100)
    expect(onScreen().slice(0, 2)).toEqual(['a5', 'a6'])
    expect(onScreenAt('a5')).toBe(0)
    expect(above()).toContain('a4')
  })
})

// riverbed#111. The notice still holds the article, so Undo puts that one back and reads
// no list, unless a list read overlapped the swipe or the Undo.
describe('Undo on a swipe', () => {
  const ROW = ROW_HEIGHTS.list.comfortable
  let listReads: number
  /** Answers for the marks that are on their way, oldest first. */
  let waiting: { accept: () => Promise<void>; refuse: () => Promise<void> }[]

  beforeEach(() => {
    listReads = 0
    waiting = []
    const send = globalThis.fetch
    vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
      if (String(input).includes('/app-reader/unread')) listReads += 1
      return send(input, init)
    })
  })

  const holdMarks = () => {
    answerMark = (itemId, action) =>
      new Promise((resolve) => {
        const settle = (answer: () => Response) => async () => {
          resolve(answer())
          await advance(50)
        }
        waiting.push({ accept: settle(() => applyMark(itemId, action)), refuse: settle(() => Response.json({ ok: false }, { status: 500 })) })
      })
  }
  /** Holds every list read from here on. An answer is what the server had when it was asked. */
  const holdLists = () => {
    const held: (() => Promise<void>)[] = []
    answerList = (url) => {
      const answer = Response.json(page(url.searchParams.get('feed')))
      return new Promise((resolve) =>
        held.push(async () => {
          resolve(answer)
          await advance(50)
        }),
      )
    }
    return held
  }
  /** Presses Undo in the notice about `id`. One frame passes, and no answer arrives with `holdMarks`. */
  const undo = async (id: string) => {
    const notice = [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].find((el) => el.textContent!.includes(`"Article ${id}"`))!
    fireEvent.click(notice.querySelector('[data-action]')!)
    await advance(16)
  }
  const swipeThenHold = async (id: string) => {
    await swipeLeft(id)
    expect(card(id)).toBeUndefined()
    listReads = 0
    holdMarks()
  }
  const number = (el: HTMLElement | null) => Number(el?.textContent?.replace(/[()]/g, '') || 0)
  const counts = () => ({
    all: number(screen.queryByTestId('all-unread-count')),
    feeds: screen.getAllByTestId('feed-unread-count').map(number),
    header: number(screen.queryByTestId('scope-strip-count')),
  })
  const FULL = { all: 36, feeds: [18, 18], header: 36 }

  it('puts the article back in its place before the server answers, and reads no list', async () => {
    await mount()
    await swipeThenHold('a2')
    expect(counts()).toEqual({ all: 35, feeds: [17, 18], header: 35 })

    await undo('a2')
    expect(mounted().slice(0, 4)).toEqual(['a0', 'a1', 'a2', 'a3'])
    expect(isDimmed('a2')).toBe(false)
    expect(counts()).toEqual(FULL)

    await waiting[0].accept()
    expect(mounted().slice(0, 4)).toEqual(['a0', 'a1', 'a2', 'a3'])
    expect(counts()).toEqual(FULL)
    expect(readOnServer.has('a2')).toBe(false)
    expect(listReads).toBe(0)
  })

  it('takes the article out again when the server refuses, and puts the counts back', async () => {
    await mount()
    await swipeThenHold('a2')
    await undo('a2')
    expect(card('a2')).toBeDefined()
    await waiting[0].refuse()
    expect(mounted().slice(0, 3)).toEqual(['a0', 'a1', 'a3'])
    expect(counts()).toEqual({ all: 35, feeds: [17, 18], header: 35 })
    await advance(1_000)
    expect(document.body.textContent).toContain('Could not update that item')
    expect(listReads).toBe(0)
  })

  it('leaves the screen where it was before a refused Undo', async () => {
    await mount()
    await scrollTo(5 * ROW)
    await swipeThenHold('a5')
    await undo('a5')
    expect(onScreenAt('a5')).toBe(0)
    await waiting[0].refuse()
    expect(onScreen()[0]).toBe('a6')
    expect(onScreenAt('a6')).toBe(0)
  })

  it('hands the keyboard selection on when a refused Undo takes the selected article', async () => {
    await mount()
    await swipeThenHold('a0')
    await undo('a0')
    fireEvent.keyDown(document.body, { key: 'k' })
    await advance(50)
    const selected = () => cards().find((el) => el.getAttribute('aria-selected') === 'true')?.dataset.itemId
    expect(selected()).toBe('a0')
    await waiting[0].refuse()
    expect(selected()).toBe('a1')
  })

  it('keeps the article after a refusal when a second Undo has marked it unread since', async () => {
    await mount()
    await swipeThenHold('a2')
    await undo('a2')
    await advance(300)
    await swipeLeft('a2')
    await undo('a2')
    await waiting[0].refuse()
    expect(card('a2')).toBeDefined()
    expect(isDimmed('a2')).toBe(false)
    await waiting[1].accept()
    await waiting[2].accept()
    await advance(1_000)
    expect(mounted().slice(0, 3)).toEqual(['a0', 'a1', 'a2'])
    expect(counts()).toEqual(FULL)
  })

  it.each([
    ['first swiped, first undone', ['a1', 'a2']],
    ['last swiped, first undone', ['a2', 'a1']],
  ])('puts two articles back in order: %s', async (_name, order) => {
    await mount()
    await swipeLeft('a1')
    await swipeThenHold('a2')
    for (const id of order) await undo(id)
    expect(mounted().slice(0, 4)).toEqual(['a0', 'a1', 'a2', 'a3'])
    expect(counts()).toEqual(FULL)
    await waiting[1].refuse()
    await waiting[0].accept()
    expect(mounted().slice(0, 3)).toEqual(['a0', order[0], 'a3'])
    expect(counts().all).toBe(35)
    expect(listReads).toBe(0)
  })

  it('counts an article whose feed is no longer the one on screen, and shows it back in All', async () => {
    await mount()
    await swipeLeft('a1')
    await click(screen.getByTitle('Outlet 1'))
    listReads = 0
    await undo('a1')
    expect(card('a1')).toBeUndefined()
    expect(counts()).toEqual({ all: 36, feeds: [18, 18], header: 18 })
    expect(listReads).toBe(0)
    await click(screen.getByTestId('feed-row-all'))
    expect(mounted().slice(0, 3)).toEqual(['a0', 'a1', 'a2'])
  })

  it('puts back the last article of an answer that stopped at the limit', async () => {
    cap = 6
    await mount()
    await swipeThenHold('a5')
    await undo('a5')
    expect(mounted()).toEqual(['a0', 'a1', 'a2', 'a3', 'a4', 'a5'])
    await waiting[0].accept()
    expect(mounted()).toEqual(['a0', 'a1', 'a2', 'a3', 'a4', 'a5'])
    expect(counts()).toEqual(FULL)
  })

  it('puts back the only article of the list', async () => {
    stored = stored.slice(0, 1)
    await mount()
    await swipeLeft('a0')
    expect(list()).toBeNull()
    holdMarks()
    await undo('a0')
    expect(mounted()).toEqual(['a0'])
  })

  it.each(['before', 'after'])('keeps the article when a list read from before the Undo answers %s the server has the Undo', async (when) => {
    await mount()
    await swipeThenHold('a2')
    const lists = holdLists()
    await startAdd()
    const open = lists.length - 1
    await undo('a2')
    if (when === 'before') await lists[open]()
    await waiting[0].accept()
    expect(lists).toHaveLength(open + 2)
    await lists[open + 1]()
    if (when === 'after') await lists[open]()
    expect(mounted().slice(0, 4)).toEqual(['a0', 'a1', 'a2', 'a3'])
    expect(isDimmed('a2')).toBe(false)
    expect(counts()).toEqual(FULL)
  })

  it('counts right in one feed when a list read was open at the Undo', async () => {
    await mount()
    await click(screen.getByTitle('Outlet 1'))
    await swipeThenHold('a2')
    const lists = holdLists()
    await startAdd()
    await undo('a2')
    await waiting[0].accept()
    for (const answer of lists) await answer()
    expect(mounted().slice(0, 3)).toEqual(['a0', 'a2', 'a4'])
    expect(counts()).toEqual({ all: 36, feeds: [18, 18], header: 18 })
  })

  it('brings the article back when a list read that started after the Undo missed it', async () => {
    await mount()
    await swipeThenHold('a2')
    await undo('a2')
    expect(card('a2')).toBeDefined()
    await startAdd()
    await waiting[0].accept()
    expect(mounted().slice(0, 4)).toEqual(['a0', 'a1', 'a2', 'a3'])
    expect(counts()).toEqual(FULL)
  })

  it('counts right when a list read answered without the swipe', async () => {
    await mount()
    const lists = holdLists()
    await startAdd()
    await swipeLeft('a2')
    await lists.at(-1)!()
    answerList = null
    holdMarks()
    await undo('a2')
    expect(isDimmed('a2')).toBe(false)
    await waiting[0].accept()
    expect(mounted().slice(0, 4)).toEqual(['a0', 'a1', 'a2', 'a3'])
    expect(counts()).toEqual(FULL)
  })

  it('counts right when a list read came and went while the swipe was on its way', async () => {
    await mount()
    holdMarks()
    await swipeLeft('a2')
    await startAdd()
    await waiting[0].accept()
    expect(card('a2')).toBeUndefined()
    await undo('a2')
    expect(isDimmed('a2')).toBe(false)
    await waiting[1].accept()
    expect(counts()).toEqual(FULL)
  })

  /** An All read answers without the swipe, then the reader opens one feed. */
  const swipeMissedByAllRead = async (feed = 'Outlet 1') => {
    await mount()
    const lists = holdLists()
    await startAdd()
    await swipeLeft('a2')
    await lists.at(-1)!()
    answerList = null
    await click(screen.getByTitle(feed))
  }
  /** Undo, with the counts it asks for held. They are what the server had when it was asked. */
  const undoWithCountsHeld = async () => {
    let send = () => {}
    answerList = (url) => {
      if (url.searchParams.get('feed')) return null
      const answer = Response.json(page(null))
      return new Promise((resolve) => (send = () => resolve(answer)))
    }
    await undo('a2')
    answerList = null
    return async () => {
      send()
      await advance(50)
    }
  }

  it('counts right in one feed when an All read answered without the swipe', async () => {
    await swipeMissedByAllRead()
    await undo('a2')
    await advance(100)
    expect(mounted().slice(0, 3)).toEqual(['a0', 'a2', 'a4'])
    expect(counts()).toEqual({ all: 36, feeds: [18, 18], header: 18 })
  })

  it('counts right in one feed when an All read answered without the Undo', async () => {
    await mount()
    await swipeThenHold('a2')
    await undo('a2')
    await startAdd()
    await click(screen.getByTitle('Outlet 1'))
    await waiting[0].accept()
    await advance(100)
    expect(counts()).toEqual({ all: 36, feeds: [18, 18], header: 18 })
  })

  it('counts right in one feed when the running add reads that feed again before the counts arrive', async () => {
    await swipeMissedByAllRead()
    const sendCounts = await undoWithCountsHeld()
    await nextPoll()
    await sendCounts()
    expect(counts()).toEqual({ all: 36, feeds: [18, 18], header: 18 })
  })

  it('does not let late counts replace those of a newer All read', async () => {
    await swipeMissedByAllRead()
    const sendCounts = await undoWithCountsHeld()
    readOnServer.add('a4')
    await click(screen.getByTestId('feed-row-all'))
    expect(counts()).toEqual({ all: 35, feeds: [17, 18], header: 35 })
    await sendCounts()
    expect(counts()).toEqual({ all: 35, feeds: [17, 18], header: 35 })
  })

  it('does not let late counts replace those of a newer All read once another feed is open', async () => {
    await swipeMissedByAllRead()
    const sendCounts = await undoWithCountsHeld()
    readOnServer.add('a4')
    await click(screen.getByTestId('feed-row-all'))
    await click(screen.getByTitle('Outlet 2'))
    await sendCounts()
    expect(counts()).toEqual({ all: 35, feeds: [17, 18], header: 18 })
  })

  it('counts a swipe made while the counts after an Undo are on their way', async () => {
    await swipeMissedByAllRead()
    const sendCounts = await undoWithCountsHeld()
    await swipeLeft('a4')
    await sendCounts()
    expect(counts()).toEqual({ all: 35, feeds: [17, 18], header: 17 })
  })

  it('does not let late counts bring back a feed that was left since', async () => {
    await swipeMissedByAllRead('Outlet 2')
    const sendCounts = await undoWithCountsHeld()
    await leaveFeedOne()
    await click(screen.getByTitle('Outlet 2'))
    await sendCounts()
    expect(counts()).toEqual({ all: 18, feeds: [18], header: 18 })
  })

  it('keeps the counts on screen when the second read of them fails', async () => {
    await swipeMissedByAllRead()
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const sendCounts = await undoWithCountsHeld()
    await swipeLeft('a4')
    const before = counts()
    answerList = (url) => (url.searchParams.get('feed') ? null : new Response('down', { status: 500 }))
    await sendCounts()
    expect(counts()).toEqual(before)
    expect(logged).toHaveBeenCalledWith('loadCounts failed', expect.objectContaining({ status: 500 }))
  })

  it('stops reading the counts after three answers that each missed a swipe', async () => {
    await swipeMissedByAllRead()
    const reads: (() => void)[] = []
    answerList = (url) => {
      if (url.searchParams.get('feed')) return null
      const answer = Response.json(page(null))
      return new Promise((resolve) => reads.push(() => resolve(answer)))
    }
    await undo('a2')
    let before = counts()
    for (const id of ['a4', 'a6', 'a8']) {
      await swipeLeft(id)
      before = counts()
      reads.at(-1)!()
      await advance(50)
    }
    expect(reads).toHaveLength(3)
    expect(counts()).toEqual(before)
  })

  it('shows the article in one feed when the counts did not arrive, and counts right again in All', async () => {
    await swipeMissedByAllRead()
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    answerList = (url) => (url.searchParams.get('feed') ? null : new Response('down', { status: 500 }))
    await undo('a2')
    await advance(100)
    expect(mounted().slice(0, 3)).toEqual(['a0', 'a2', 'a4'])
    expect(logged).toHaveBeenCalledWith('loadCounts failed', expect.objectContaining({ status: 500 }))
    answerList = null
    await click(screen.getByTestId('feed-row-all'))
    expect(counts()).toEqual(FULL)
  })

  describe('beside the notice that the list could not reload', () => {
    const down = () => new Response('down', { status: 500 })
    const isFeedRead = (url: URL) => url.searchParams.has('feed')
    const noticeStands = () => document.body.textContent!.includes('and the list could not reload')

    /** Mark all read fails in feed 1 with its reload, then an Undo in feed 2 reads the list and the counts. */
    const undoUnderTheNotice = async (answerReads: typeof answerList) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      await mount()
      await click(screen.getByTitle('Outlet 1'))
      routes['/app-items/mark-all'] = down
      answerList = down
      await click(screen.getByTestId('mark-all-read'))
      await advance(100)
      answerList = null
      await click(screen.getByTitle('Outlet 2'))
      await swipeLeft('a1')
      holdMarks()
      await undo('a1')
      await refresh()
      expect(noticeStands()).toBe(true)
      answerList = answerReads
      await waiting[0].accept()
      await advance(1_000)
    }

    it.each([
      ['list', (url: URL) => (isFeedRead(url) ? down() : null)],
      ['counts', (url: URL) => (isFeedRead(url) ? null : down())],
    ])('leaves the notice when the %s did not arrive', async (_half, answerReads) => {
      await undoUnderTheNotice(answerReads)
      expect(noticeStands()).toBe(true)
    })

    it('takes the notice away when the list and the counts arrived', async () => {
      await undoUnderTheNotice(null)
      expect(noticeStands()).toBe(false)
    })
  })

  it('puts the article back at once after a list read that failed', async () => {
    await mount()
    await swipeThenHold('a2')
    answerList = () => new Response('no', { status: 502 })
    await startAdd()
    await undo('a2')
    expect(mounted().slice(0, 4)).toEqual(['a0', 'a1', 'a2', 'a3'])
  })

  it('keeps the article after a refusal when it was read by scrolling since', async () => {
    await mount()
    await swipeThenHold('a2')
    await undo('a2')
    await look()
    await scrollTo(5 * ROW + 20)
    await waiting[0].refuse()
    expect(card('a2')).toBeDefined()
    expect(isDimmed('a2')).toBe(true)
  })

  it('keeps the article when the server refused the swipe and then the Undo', async () => {
    await mount()
    holdMarks()
    await swipeLeft('a2')
    await undo('a2')
    await waiting[0].refuse()
    await waiting[1].refuse()
    expect(mounted().slice(0, 4)).toEqual(['a0', 'a1', 'a2', 'a3'])
    expect(isDimmed('a2')).toBe(false)
    expect(counts()).toEqual(FULL)
  })

  it('keeps the article unread when the server refused the swipe and the Undo, and the list read failed too', async () => {
    await mount()
    holdMarks()
    await swipeLeft('a2')
    await undo('a2')
    answerList = () => new Response('down', { status: 500 })
    await waiting[0].refuse()
    await waiting[1].refuse()
    expect(mounted().slice(0, 4)).toEqual(['a0', 'a1', 'a2', 'a3'])
    expect(isDimmed('a2')).toBe(false)
    expect(counts()).toEqual(FULL)
  })

  it('counts right in one feed when the server refused the swipe and then the Undo', async () => {
    await mount()
    await click(screen.getByTitle('Outlet 1'))
    holdMarks()
    await swipeLeft('a2')
    await undo('a2')
    await waiting[0].refuse()
    await waiting[1].refuse()
    expect(mounted().slice(0, 3)).toEqual(['a0', 'a2', 'a4'])
    expect(isDimmed('a2')).toBe(false)
    expect(counts()).toEqual({ all: 36, feeds: [18, 18], header: 18 })
  })

  it('takes the article out when the server took the swipe and refused an Undo pressed before its answer', async () => {
    await mount()
    holdMarks()
    await swipeLeft('a2')
    await undo('a2')
    await waiting[0].accept()
    await waiting[1].refuse()
    await advance(1_000)
    expect(mounted().slice(0, 3)).toEqual(['a0', 'a1', 'a3'])
    expect(counts()).toEqual({ all: 35, feeds: [17, 18], header: 35 })
  })

  it.each([
    ['the mark before it', 1],
    ['the marks before and after it', 2],
  ])('counts a saved article as read when the server refused %s', async (_name, presses) => {
    routes['/app-save'] = () => {
      readOnServer.add('a2')
      return Response.json({ ok: true, save: { id: 's1' }, state: { readAt: new Date().toISOString() } })
    }
    const pressM = async () => {
      fireEvent.keyDown(document.body, { key: 'm' })
      await advance(50)
    }
    await mount()
    await press('a2', 'open-item')
    holdMarks()
    await pressM()
    await click(screen.getByTestId('save-top'))
    fireEvent.change(screen.getAllByTestId('why-input').at(-1)!, { target: { value: 'because' } })
    await click(screen.getAllByTestId('confirm-save').at(-1)!)
    if (presses === 2) await pressM()
    for (let i = 0; i < presses; i += 1) await waiting[i].refuse()
    expect(counts()).toEqual({ all: 35, feeds: [17, 18], header: 35 })
  })

  const leaveFeedOne = async () => {
    serveUnsubscribe()
    await click(screen.getByTestId('manage-feeds-link'))
    await click(screen.getByTestId('unsubscribe'))
    await advance(100)
  }

  it('does not bring back or count an article of a feed that was left since', async () => {
    await mount()
    await swipeLeft('a2')
    await leaveFeedOne()
    await click(screen.getByTestId('feed-row-all'))
    holdMarks()
    await undo('a2')
    expect(onScreen().slice(0, 2)).toEqual(['a1', 'a3'])
    expect(counts()).toEqual({ all: 18, feeds: [18], header: 18 })
  })

  it('does not bring back or count an article of a feed that was left when the list read after it failed', async () => {
    await mount()
    await swipeLeft('a2')
    answerList = () => new Response('down', { status: 500 })
    await leaveFeedOne()
    await click(screen.getByTestId('feed-row-all'))
    holdMarks()
    await undo('a2')
    expect(onScreen().slice(0, 2)).toEqual(['a1', 'a3'])
    expect(counts()).toEqual({ all: 18, feeds: [18], header: 18 })
  })

  it('does not count an article of a feed that was left while another feed was on screen', async () => {
    await mount()
    await swipeLeft('a2')
    await click(screen.getByTitle('Outlet 2'))
    await leaveFeedOne()
    await click(screen.getByTitle('Outlet 2'))
    expect(counts()).toEqual({ all: 18, feeds: [18], header: 18 })
    holdMarks()
    await undo('a2')
    expect(counts()).toEqual({ all: 18, feeds: [18], header: 18 })
  })
})
