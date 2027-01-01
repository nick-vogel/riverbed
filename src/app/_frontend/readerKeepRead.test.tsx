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
/** The most rows one answer carries, as the real route caps All at 500. */
let cap: number
let marks: { itemId: string; action: string }[]
/** Answers a mark. Replaced to hold or refuse one. */
let answerMark: (itemId: string, action: string) => Response | Promise<Response>
let answerList: ((url: URL) => Response | Promise<Response> | null) | null
/** The reader's cursor when the page opens: the newest arrival the server had. */
let seedCursor: string | null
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
  // The newest arrival in the scope, read or not.
  const cursor = stored.filter((a) => !feed || a.feedId === feed).reduce((newest, a) => (a.createdAt > newest ? a.createdAt : newest), '')
  if (feed) return { ok: true, scoped: true, items, cursor, windowFloor }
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
  return { ok: true, items, folders, totalUnread: all.length, cursor, windowFloor }
}
/** The list read as the route answers it. Every feed is in the one folder, Unsorted. */
const answerFor = (url: URL) => {
  const answer = page(url.searchParams.get('feed'))
  return url.searchParams.has('folder') ? { ...answer, scoped: true, folders: undefined, totalUnread: undefined } : answer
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

/** `seedSize` is the most articles the page itself carries. The real loader sends 100. */
const mount = async (seedSize = Infinity) => {
  const user = { id: 'u1', theme: 'light', defaultMode: mode, layout, density: 'comfortable' }
  routes['/api/users/me'] = () => Response.json({ user })
  const unread = page(null)
  fixture.loader = {
    themeOverride: 'light',
    layout,
    density: 'comfortable',
    defaultMode: mode,
    unread: { ...unread, items: unread.items.slice(0, seedSize), cut: unread.items.length > seedSize },
    allFolders: [],
    scope: { feed: null, folder: null },
    cursor: seedCursor,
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
  cap = 500
  marks = []
  answerMark = applyMark
  answerList = null
  seedCursor = null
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
      return own ?? Response.json(answerFor(url))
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
    answerList = (url) => new Promise((resolve) => setTimeout(() => resolve(Response.json(answerFor(url))), 50))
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
    answerList = (url) => new Promise((resolve) => waiting.push(() => resolve(Response.json(answerFor(url)))))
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

// riverbed#125. The page carries the first 100 articles, and the full list follows.
// `scripts/gate-first-hundred.mjs` runs the same rules in Chromium on the real loader.
describe('a page that carries only the start of the list', () => {
  // Fewer than the real 100: the rule is the same, and the grid renders every card.
  const SEED = 40
  const TOTAL = 60
  const ROW = ROW_HEIGHTS.list.comfortable
  /** The list reads on their way, oldest first. Each is answered as the server was when it was sent, or as it is by then. */
  let reads: { early: () => void; late: () => void; fail: (answer?: Response) => void }[]
  const holdReads = () => {
    reads = []
    answerList = (url) => {
      const now = () => Response.json(answerFor(url))
      const asSent = now()
      return new Promise((resolve) => {
        reads.push({
          early: () => resolve(asSent),
          late: () => resolve(now()),
          fail: (answer = new Response('no', { status: 502 })) => resolve(answer),
        })
      })
    }
  }
  const settle = async () => {
    await advance(50)
    await look()
  }
  const open = async () => {
    holdReads()
    await mount(SEED)
    expect(reads).toHaveLength(1)
    writes = []
  }
  /** The badge beside All, the number beside the title, and each feed's own. */
  const counts = () => ({
    all: screen.getByTestId('all-unread-count').textContent,
    title: screen.queryByTestId('scope-strip-count')?.textContent,
    feeds: ['Outlet 1', 'Outlet 2'].map((name) => {
      const row = screen.getAllByTestId('feed-row').find((el) => el.getAttribute('title') === name)!
      return row.closest('li')!.textContent!.replace(name, '')
    }),
  })
  const listed = () =>
    layout === 'list' ? Number.parseFloat((list()!.firstElementChild as HTMLElement).style.height) / ROW : cards().length
  const selected = () => cards().find((el) => el.getAttribute('aria-selected') === 'true')?.dataset.itemId
  const key = async (name: string) => {
    fireEvent.keyDown(document.body, { key: name })
    await advance(50)
  }

  beforeEach(() => {
    stored = Array.from({ length: TOTAL }, (_, i) => article(`a${i}`, 5_000 - i * 5, i % 2 ? 2 : 1))
    seedCursor = stored[0].createdAt
  })

  it.each(['list', 'grid'] as const)('keeps the screen, the selection and the read marks in the %s when the rest arrives', async (kind) => {
    layout = kind
    await open()
    expect(listed()).toBe(SEED)
    await key('j')
    await scrollTo(1_010)
    const state = () => ({ screen: onScreen(), at: onScreen().map(onScreenAt), read: mounted().filter(isDimmed), selected: selected(), counts: counts() })
    const before = state()
    expect(before.read.length).toBeGreaterThan(2)
    writes = []
    reads[0].early()
    await settle()
    expect(listed()).toBe(TOTAL)
    expect(state()).toEqual(before)
    expect(writes).toEqual([])
  })

  it.each([
    ['fails', () => new Response('no', { status: 502 })],
    ['carries no list', () => Response.json({ ok: true })],
    ['is not an object', () => Response.json(null)],
  ])('asks again on its own when the answer %s, and takes nothing off the screen', async (_name, bad) => {
    await open()
    await scrollTo(1_010)
    const before = { screen: onScreen(), counts: counts(), read: mounted().filter(isDimmed) }
    for (let i = 0; i < 3; i += 1) {
      reads[i].fail(bad())
      await settle()
      expect({ screen: onScreen(), counts: counts(), read: mounted().filter(isDimmed) }).toEqual(before)
      expect(listed()).toBe(SEED)
      await advance(15_000)
      expect(reads).toHaveLength(i + 2)
    }
    reads[3].early()
    await settle()
    expect(listed()).toBe(TOTAL)
    expect(onScreen()).toEqual(before.screen)
    await advance(60_000)
    expect(reads).toHaveLength(4)
  })

  it('does not ask again for a list that was already full', async () => {
    holdReads()
    await mount()
    reads[0].fail()
    await advance(60_000)
    expect(reads).toHaveLength(1)
  })

  it.each([
    ['Nothing new', 0],
    ['2 new items', 2],
  ])('says "%s" on a refresh that overtakes the rest of the list', async (message, arrivals) => {
    await open()
    stored.push(...Array.from({ length: arrivals }, (_, i) => article(`new${i}`, 6_000 + i)))
    await refresh()
    reads[1].late()
    await settle()
    expect(screen.getByText(message)).toBeTruthy()
    expect(listed()).toBe(TOTAL + arrivals)
  })

  const save = async (id: string) => {
    await press(id, 'save')
    fireEvent.change(screen.getByTestId('why-input'), { target: { value: 'Worth keeping' } })
    await click(screen.getByTestId('confirm-save'))
  }
  const byHand: [string, (id: string) => Promise<void>][] = [
    ['marked read', (id) => press(id, 'mark-read')],
    ['swiped away', swipeLeft],
    ['saved', save],
  ]
  const LESS_ONE = { all: '59', title: '(59)', feeds: ['30', '29'] }

  describe.each(byHand)('with an article that was %s while the rest was on its way', (_how, handle) => {
    beforeEach(() => {
      routes['/app-save'] = () => {
        readOnServer.add('a1')
        return Response.json({ ok: true, state: { readAt: '2026-03-01T00:00:00.000Z' }, save: { id: 's1' } })
      }
    })

    it.each(['early', 'late'] as const)('leaves it out and counts it once when the server read the list %s', async (when) => {
      await open()
      await handle('a1')
      expect(counts()).toEqual(LESS_ONE)
      reads[0][when]()
      await settle()
      expect(mounted().slice(0, 3)).toEqual(['a0', 'a2', 'a3'])
      expect(counts()).toEqual(LESS_ONE)
      expect(listed()).toBe(TOTAL - 1)
    })
  })

  it.each([byHand[0], byHand[2]])('puts an article back that was %s when the request fails after the rest arrived', async (_how, handle) => {
    let refuse = () => {}
    const refused = () => new Promise<Response>((resolve) => (refuse = () => resolve(Response.json({ ok: false }, { status: 500 }))))
    answerMark = refused
    routes['/app-save'] = refused
    await open()
    const before = counts()
    await handle('a1')
    reads[0].early()
    await settle()
    expect(mounted()).not.toContain('a1')
    refuse()
    await settle()
    expect(mounted().slice(0, 3)).toEqual(['a0', 'a1', 'a2'])
    expect(isDimmed('a1')).toBe(false)
    expect(counts()).toEqual(before)
  })

  describe('with a request that failed while the rest was on its way', () => {
    const refuse = () => Response.json({ ok: false }, { status: 500 })

    it.each([byHand[0], byHand[2]])('believes the server about an article that was %s here and read on another device', async (_how, handle) => {
      answerMark = refuse
      routes['/app-save'] = refuse
      await open()
      readOnServer.add('a1')
      await handle('a1')
      reads[0].late()
      await settle()
      expect(mounted().slice(0, 3)).toEqual(['a0', 'a2', 'a3'])
      expect(counts()).toEqual(LESS_ONE)
    })

    it.each<[string, () => Promise<void>]>([
      ['before the list was asked for again', async () => {
        await advance(1_500)
        answerMark = (itemId) => {
          readOnServer.delete(itemId)
          return refuse()
        }
        await press('a1', 'mark-unread')
      }],
      ['while Mark unread was on its way', async () => {
        let fail = () => {}
        answerMark = (itemId) => {
          readOnServer.delete(itemId)
          return new Promise((resolve) => (fail = () => resolve(refuse())))
        }
        await press('a1', 'mark-unread')
        await advance(1_500)
        fail()
      }],
    ])('counts an article as unread when Mark unread reached the server and its answer did not, %s', async (_when, markUnread) => {
      await open()
      await scrollTo(3 * ROW + 20)
      await scrollTo(0)
      expect(counts().all).toBe('57')
      reads[0].fail()
      await settle()
      await markUnread()
      expect(reads).toHaveLength(2)
      reads[1].late()
      await settle()
      expect(counts()).toEqual({ all: '58', title: '(58)', feeds: ['28', '30'] })
    })

    it('keeps the read that worked before it', async () => {
      await open()
      await scrollTo(3 * ROW + 20)
      await scrollTo(0)
      const before = counts()
      expect(before.all).toBe('57')
      answerMark = refuse
      await press('a1', 'mark-unread')
      reads[0].early()
      await settle()
      expect(isDimmed('a1')).toBe(true)
      expect(counts()).toEqual(before)
    })
  })

  describe('with an article read by scrolling whose save is on its way', () => {
    let refuseSave: () => void
    let marksWaiting: (() => void)[]
    const answerMarks = async () => {
      marksWaiting.splice(0).forEach((answer) => answer())
      await settle()
    }
    const land = async (when: 'early' | 'late') => {
      reads.at(-1)![when]()
      await settle()
    }
    const failSave = async () => {
      refuseSave()
      await settle()
    }
    const readThree = async () => {
      await open()
      await scrollTo(3 * ROW + 20)
      await scrollTo(0)
      expect(['a0', 'a1', 'a2', 'a3'].map(isDimmed)).toEqual([true, true, true, false])
    }

    beforeEach(() => {
      routes['/app-save'] = () =>
        new Promise((resolve) => (refuseSave = () => resolve(Response.json({ ok: false }, { status: 500 }))))
      marksWaiting = []
      answerMark = (itemId, action) =>
        new Promise((resolve) => marksWaiting.push(() => resolve(applyMark(itemId, action))))
    })

    describe.each(['before the save', 'during the save', 'after the save failed'])('and its read mark answered %s', (answered) => {
      it.each(['early', 'late'] as const)('puts it back dimmed when the save fails and the server read the list %s', async (when) => {
        await readThree()
        const before = counts()
        if (answered === 'before the save') await answerMarks()
        await save('a1')
        if (answered === 'during the save') await answerMarks()
        await land(when)
        expect(mounted()).not.toContain('a1')
        await failSave()
        await answerMarks()
        expect(mounted().slice(0, 3)).toEqual(['a0', 'a1', 'a2'])
        expect(isDimmed('a1')).toBe(true)
        expect(counts()).toEqual(before)
      })
    })

    it('puts it back above the screen without moving the articles on it', async () => {
      await readThree()
      await answerMarks()
      await save('a1')
      await scrollTo(1_010)
      await land('late')
      const at = () => onScreen().map((id) => [id, onScreenAt(id)])
      const before = at()
      await failSave()
      expect(at()).toEqual(before)
      await scrollTo(0)
      expect(mounted().slice(0, 3)).toEqual(['a0', 'a1', 'a2'])
    })

    it.each<[string, () => Promise<void>]>([
      ['a refresh', async () => {
        await refresh()
        await land('late')
      }],
      ['Mark all read', async () => {
        routes['/app-items/mark-all'] = () => {
          const markedIds = unreadOf(null).map((a) => a.id)
          markedIds.forEach((id) => readOnServer.add(id))
          return Response.json({ ok: true, markedIds })
        }
        await click(screen.getByText('Mark all read'))
        await land('late')
      }],
      ['unsubscribing from its feed', async () => {
        serveUnsubscribe()
        await click(screen.getByTestId('manage-feeds-link'))
        await land('late')
        // The list and the counts of Manage feeds are read side by side.
        await click(screen.getByTestId('unsubscribe'))
        reads.slice(-2).forEach((read) => read.late())
        await settle()
        await click(screen.getByTestId('feed-row-all'))
      }],
      ['opening its feed, when the first answer fails', async () => {
        await click(screen.getByTitle('Outlet 1'))
        reads.at(-1)!.fail()
        await advance(1_500)
        await land('late')
      }],
    ])('leaves it out when the save fails after %s', async (_what, clear) => {
      await readThree()
      await answerMarks()
      await save('a0')
      const asked = reads.length
      await clear()
      expect(reads.length).toBeGreaterThan(asked)
      await failSave()
      expect(mounted()).not.toContain('a0')
    })
  })

  it.each([
    ['leaves them out when the marks work', true, ['a4', 'a6', 'a8']],
    ['puts them back unread when the marks fail', false, ['a0', 'a2', 'a4']],
  ])('opens a feed at the second try without the articles read by scrolling, and %s', async (_what, works, top) => {
    const waiting: (() => void)[] = []
    answerMark = (itemId, action) =>
      new Promise((resolve) => waiting.push(() => resolve(works ? applyMark(itemId, action) : Response.json({ ok: false }, { status: 500 }))))
    await open()
    await scrollTo(3 * ROW + 20)
    await click(screen.getByTitle('Outlet 1'))
    reads[1].fail()
    await advance(1_500)
    expect(reads).toHaveLength(3)
    reads[2].early()
    await settle()
    expect(mounted().slice(0, 3)).toEqual(['a4', 'a6', 'a8'])
    waiting.splice(0).forEach((answer) => answer())
    await settle()
    expect(mounted().slice(0, 3)).toEqual(top)
    expect(mounted().some(isDimmed)).toBe(false)
  })

  it.each(['early', 'late'] as const)('counts the articles read by scrolling once when the server read the list %s', async (when) => {
    await open()
    await scrollTo(4 * ROW + 20)
    const before = counts()
    expect(before.all).toBe('56')
    reads[0][when]()
    await settle()
    expect(counts()).toEqual(before)
    expect(above()).toEqual(['a0', 'a1', 'a2', 'a3'])
    expect(above().every(isDimmed)).toBe(true)
  })

  it('keeps an article marked unread again when the server read the list between the two', async () => {
    await open()
    await scrollTo(3 * ROW + 20)
    await scrollTo(0)
    await refresh()
    // The second read was answered with a0 to a2 read. a1 is unread again before it lands.
    await press('a1', 'mark-unread')
    const before = counts()
    expect(before.all).toBe('58')
    reads[1].early()
    await settle()
    expect(mounted().slice(0, 2)).toEqual(['a1', 'a3'])
    expect(isDimmed('a1')).toBe(false)
    expect(counts()).toEqual(before)
  })

  it.each(['early', 'late'] as const)('leaves the list empty after Mark all read when the server read it %s', async (when) => {
    let done = () => {}
    routes['/app-items/mark-all'] = () =>
      new Promise((resolve) => {
        done = () => {
          stored.forEach((a) => readOnServer.add(a.id))
          resolve(Response.json({ ok: true, markedIds: stored.map((a) => a.id) }))
        }
      })
    await open()
    await click(screen.getByText('Mark all read'))
    reads[0][when]()
    await settle()
    expect(list()).toBeNull()
    expect(screen.queryByTestId('all-unread-count')).toBeNull()
    done()
    await settle()
    // The list is read again, because the first answer could not be used.
    reads[1].late()
    await settle()
    expect(screen.getByText("You're all caught up")).toBeTruthy()
  })

  it('does not say all caught up in a feed the page had nothing of, and shows it once it arrives', async () => {
    stored = stored.map((a, i) => (i < SEED ? { ...a, feedId: 'feed-1', feedTitle: 'Outlet 1' } : { ...a, feedId: 'feed-2', feedTitle: 'Outlet 2' }))
    await open()
    await click(screen.getByTitle('Outlet 2'))
    expect(screen.queryByTestId('empty-state')).toBeNull()
    expect(screen.getByText('Loading…')).toBeTruthy()
    reads[1].fail()
    await advance(1_500)
    reads[2].early()
    await settle()
    expect(onScreen()[0]).toBe('a40')
  })

  // riverbed#148. Each of the rest needs its requests to end in a rare order.
  describe('with two Mark all read on their way', () => {
    /** Each Mark all read, oldest first. `done` marks its feed on the server and answers. */
    let markAlls: { done: () => void }[]
    beforeEach(() => {
      markAlls = []
      const feeds = ['feed-1', 'feed-2']
      routes['/app-items/mark-all'] = () =>
        new Promise((resolve) => {
          const feed = feeds[markAlls.length]
          markAlls.push({
            done: () => {
              const markedIds = unreadOf(feed).map((a) => a.id)
              markedIds.forEach((id) => readOnServer.add(id))
              resolve(Response.json({ ok: true, markedIds }))
            },
          })
        })
    })
    const last = () => reads[reads.length - 1]
    /** Mark both feeds all read, one after the other, and go to All. */
    const markBoth = async () => {
      await open()
      last().late()
      await settle()
      for (const name of ['Outlet 1', 'Outlet 2']) {
        await click(screen.getByTitle(name))
        last().late()
        await settle()
        await click(screen.getByText('Mark all read'))
      }
    }

    it.each([
      ['first', [1, 0]],
      ['last', [0, 1]],
    ] as const)('shows neither feed again in All when the second one ends %s', async (_name, [one, other]) => {
      await markBoth()
      markAlls[one].done()
      await settle()
      await click(screen.getByTestId('feed-row-all'))
      last().early()
      await settle()
      expect(mounted()).toEqual([])
      expect(screen.queryByTestId('all-unread-count')).toBeNull()

      const sent = reads.length
      markAlls[other].done()
      await settle()
      expect(reads).toHaveLength(sent + 1)
      last().early()
      await settle()
      expect(screen.getByText("You're all caught up")).toBeTruthy()
      expect(screen.queryByTestId('all-unread-count')).toBeNull()
    })
  })

  describe('with a refresh of All that overtakes its list, after a visit to a quiet feed', () => {
    beforeEach(() => {
      const quiet = Array.from({ length: 10 }, (_, i) => article(`q${i}`, 1_000 - i * 5, 2))
      stored = [...Array.from({ length: 50 }, (_, i) => article(`b${i}`, 5_000 - i * 5, 1)), ...quiet]
      seedCursor = stored[0].createdAt
    })

    it.each([
      ['Nothing new', []],
      ['1 new item', [article('newBusy', 6_000, 1)]],
      // The quiet feed shows the second one, so only the first is new in All.
      ['1 new item', [article('newBusy', 6_000, 1), article('newQuiet', 7_000, 2)]],
    ])('says "%s" when %j arrived during the visit', async (message, arrivals) => {
      await open()
      reads[0].late()
      await settle()
      stored.push(...arrivals)
      await click(screen.getByTitle('Outlet 2'))
      reads[1].late()
      await settle()
      await click(screen.getByTestId('feed-row-all'))
      await refresh()
      reads[3].late()
      await settle()
      expect(document.querySelector('.riverbed-read-toast')?.textContent).toBe(message)
    })
  })

  it.each([
    ['feed', () => screen.getByTitle('Outlet 2')],
    ['folder', () => screen.getByTestId('folder-row')],
  ])('does not call an article new in All that the reader saw in its %s', async (_name, scope) => {
    await open()
    reads[0].late()
    await settle()
    stored.push(article('seen', 6_000, 2))
    for (const pick of [scope, () => screen.getByTitle('Outlet 1')]) {
      await click(pick())
      reads[reads.length - 1].late()
      await settle()
    }
    await click(screen.getByTestId('feed-row-all'))
    await refresh()
    reads[reads.length - 1].late()
    await settle()
    expect(onScreen()[0]).toBe('seen')
    expect(document.querySelector('.riverbed-read-toast')?.textContent).toBe('Nothing new')
  })

  describe('with a swipe whose Undo is refused after the list brought its article back', () => {
    const undoSwipe = async () => {
      let refuse = () => {}
      await open()
      await swipeLeft('a1')
      answerMark = (itemId, action) =>
        action === 'undo'
          ? new Promise((resolve) => (refuse = () => resolve(Response.json({ ok: false }, { status: 500 }))))
          : applyMark(itemId, action)
      await click(document.querySelector<HTMLElement>('[data-sonner-toast] [data-action]')!)
      reads[0].early()
      await settle()
      expect(mounted().slice(0, 3)).toEqual(['a0', 'a1', 'a2'])
      expect(isDimmed('a1')).toBe(false)
      return async () => {
        refuse()
        await settle()
      }
    }

    it('takes the article off the list again, also when the next list read fails', async () => {
      const refuse = await undoSwipe()
      await refuse()
      expect(mounted().slice(0, 2)).toEqual(['a0', 'a2'])
      reads[1].fail()
      await settle()
      expect(mounted().slice(0, 2)).toEqual(['a0', 'a2'])
      expect(counts()).toEqual(LESS_ONE)
    })

    it.each([
      ['works', '60', '30'],
      ['is refused', '59', '29'],
    ])('counts the article right in its own feed, where a list read brings no counts, when the Undo %s', async (how, all, own) => {
      await open()
      await click(screen.getByTitle('Outlet 2'))
      reads[1].late()
      await settle()
      await swipeLeft('a1')
      expect(counts().all).toBe('59')
      if (how === 'is refused') answerMark = () => Response.json({ ok: false }, { status: 500 })
      await click(document.querySelector<HTMLElement>('[data-sonner-toast] [data-action]')!)
      reads[2].late()
      await settle()
      expect(counts()).toEqual({ all, title: `(${own})`, feeds: ['30', own] })
      expect(mounted().includes('a1')).toBe(how === 'works')
    })

    it('shows the article again when the server had undone it and only the answer was lost', async () => {
      const refuse = await undoSwipe()
      readOnServer.delete('a1')
      await refuse()
      reads[1].late()
      await settle()
      expect(mounted().slice(0, 3)).toEqual(['a0', 'a1', 'a2'])
      expect(counts().all).toBe('60')
    })

    it('keeps the article, dimmed, when it was scrolled past in the meantime', async () => {
      const refuse = await undoSwipe()
      await scrollTo(3 * ROW + 20)
      await refuse()
      await scrollTo(0)
      expect(onScreen().slice(0, 3)).toEqual(['a0', 'a1', 'a2'])
      expect(isDimmed('a1')).toBe(true)
    })
  })

  describe('with an article read by scrolling whose save was refused', () => {
    beforeEach(async () => {
      routes['/app-save'] = () => Response.json({ ok: false }, { status: 500 })
      await open()
      reads[0].late()
      await settle()
      await scrollTo(3 * ROW + 20)
      await scrollTo(0)
      await save('a1')
      await settle()
    })

    it.each([
      [
        'Retry',
        async () => {
          const notice = [...document.querySelectorAll('[data-sonner-toast]')].find((t) => t.textContent!.includes('Could not save'))!
          await click(notice.querySelector<HTMLElement>('[data-action]')!)
        },
      ],
      [
        'Mark unread',
        async () => {
          answerMark = () => Response.json({ ok: false }, { status: 500 })
          await press('a1', 'mark-unread')
        },
      ],
    ])('keeps it on the list when %s is refused too', async (_name, again) => {
      expect(mounted().slice(0, 3)).toEqual(['a0', 'a1', 'a2'])
      await again()
      await settle()
      expect(mounted().slice(0, 3)).toEqual(['a0', 'a1', 'a2'])
      expect(isDimmed('a1')).toBe(true)
    })
  })

  describe('with an Undo button that knows which article it swiped', () => {
    const undoOf = (id: string) =>
      [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')]
        .find((t) => t.textContent!.includes(`Article ${id}"`))!
        .querySelector<HTMLElement>('[data-action]')!
    const last = () => reads[reads.length - 1]
    /** Every mark waits for its own answer. `ok` applies it on the server, `refuse` does not. */
    const holdMarks = () => {
      const held: { ok: () => void; refuse: () => void }[] = []
      answerMark = (itemId, action) =>
        new Promise((resolve) =>
          held.push({
            ok: () => resolve(applyMark(itemId, action)),
            refuse: () => resolve(Response.json({ ok: false }, { status: 500 })),
          }),
        )
      return held
    }

    describe('takes the article off the list when the Undo is refused', () => {
      it('when Undo is pressed before the swipe has its answer', async () => {
        await open()
        const held = holdMarks()
        await swipeLeft('a1')
        await click(undoOf('a1'))
        held[0].ok()
        await settle()
        held[1].refuse()
        await settle()
        last().fail()
        await settle()
        expect(readOnServer.has('a1')).toBe(true)
        expect(mounted().slice(0, 2)).toEqual(['a0', 'a2'])
        expect(counts()).toEqual(LESS_ONE)
      })

      it('when Undo is pressed twice', async () => {
        await open()
        await swipeLeft('a1')
        const held = holdMarks()
        const undo = undoOf('a1')
        await click(undo)
        fireEvent.click(undo)
        reads[0].early()
        await settle()
        expect(mounted().slice(0, 2)).toEqual(['a0', 'a1'])
        held[0].refuse()
        await settle()
        last().fail()
        await settle()
        expect(held).toHaveLength(1)
        expect(mounted().slice(0, 2)).toEqual(['a0', 'a2'])
      })

      it.each(['fails', 'works'])('but not when the swipe was refused too, which leaves it unread, and the next list read %s', async (how) => {
        await open()
        const held = holdMarks()
        await swipeLeft('a1')
        await click(undoOf('a1'))
        for (const mark of held) {
          mark.refuse()
          await settle()
        }
        if (how === 'works') last().late()
        else last().fail()
        await settle()
        expect(readOnServer.has('a1')).toBe(false)
        expect(mounted().slice(0, 2)).toEqual(['a0', 'a1'])
        expect(isDimmed('a1')).toBe(false)
        expect(counts().all).toBe('60')
      })
    })

    it('counts the article once when its Undo and a new mark are both refused', async () => {
      await open()
      await swipeLeft('a1')
      const held = holdMarks()
      await click(undoOf('a1'))
      reads[0].early()
      await settle()
      await press('a1', 'mark-read')
      for (let i = 0; i < 2; i += 1) {
        held[i].refuse()
        await settle()
      }
      last().fail()
      await settle()
      expect(counts()).toEqual(LESS_ONE)
    })

    it.each([
      ['works', '59'],
      ['is refused', '60'],
    ])('goes back to the read of a save on its way when Mark unread is refused, and the save then %s', async (how, all) => {
      let answerSave = (_answer: Response) => {}
      routes['/app-save'] = () => new Promise<Response>((resolve) => (answerSave = resolve))
      await open()
      await key('j')
      await key('j')
      await key('Enter')
      const inSheet = (testid: string) => within(screen.getByTestId('article-sheet')).getAllByTestId(testid)[0]
      expect(screen.getByTestId('article-sheet').dataset.itemId).toBe('a1')
      await click(inSheet('save'))
      fireEvent.change(inSheet('why-input'), { target: { value: 'Worth keeping' } })
      await click(inSheet('confirm-save'))
      answerMark = () => Response.json({ ok: false }, { status: 500 })
      await click(inSheet('mark-unread'))
      await settle()
      expect(counts().all).toBe('59')
      answerSave(
        how === 'works'
          ? Response.json({ ok: true, state: { readAt: '2026-03-01T00:00:00.000Z' }, save: { id: 's1' } })
          : Response.json({ ok: false }, { status: 500 }),
      )
      await settle()
      expect(counts().all).toBe(all)
    })

    describe('counts the article again in a feed', () => {
      const ALL_BACK = { all: '60', title: '(30)', feeds: ['30', '30'] }
      it('when two swipes are undone one after the other', async () => {
        await open()
        await click(screen.getByTitle('Outlet 2'))
        reads[1].late()
        await settle()
        await swipeLeft('a1')
        await swipeLeft('a3')
        for (const id of ['a3', 'a1']) {
          await click(undoOf(id))
          last().late()
          await settle()
        }
        expect(mounted().slice(0, 2)).toEqual(['a1', 'a3'])
        expect(counts()).toEqual(ALL_BACK)
      })

      it('when the feed is opened between the swipe and its Undo', async () => {
        await open()
        reads[0].late()
        await settle()
        await swipeLeft('a1')
        await click(screen.getByTitle('Outlet 2'))
        last().late()
        await settle()
        await click(undoOf('a1'))
        last().late()
        await settle()
        expect(mounted()[0]).toBe('a1')
        expect(counts()).toEqual(ALL_BACK)
      })
    })
  })
})
