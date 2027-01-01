// @vitest-environment jsdom
// Repros for docs/reviews/riverbed-148/pre-pr-review-3.md. The setup is copied from
// src/app/_frontend/readerKeepRead.test.tsx at 4e46af3.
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

const ROW = ROW_HEIGHTS.list.comfortable
type Held = { early: () => void; late: () => void; fail: () => void }
let reads: Held[]
const settle = async () => {
  await advance(50)
  await look()
}
const open = async (seedSize = 40) => {
  reads = []
  answerList = (url) => {
    const now = () => Response.json(answerFor(url))
    const asSent = now()
    return new Promise((resolve) => {
      reads.push({
        early: () => resolve(asSent),
        late: () => resolve(now()),
        fail: () => resolve(new Response('no', { status: 502 })),
      })
    })
  }
  await mount(seedSize)
}
const last = () => reads[reads.length - 1]
const land = async (read: Held, how: keyof Held = 'late') => {
  read[how]()
  await settle()
}
const refused = () => Response.json({ ok: false }, { status: 500 })
const all = () => screen.queryByTestId('all-unread-count')?.textContent
const feedCount = (name: string) => {
  const row = screen.getAllByTestId('feed-row').find((el) => el.getAttribute('title') === name)
  return row?.closest('li')!.textContent!.replace(name, '') || '0'
}
const toastAction = (text: string) =>
  [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')]
    .find((t) => t.textContent!.includes(text))!
    .querySelector<HTMLElement>('[data-action]')!
const save = async (id: string) => {
  await press(id, 'save')
  fireEvent.change(screen.getByTestId('why-input'), { target: { value: 'Worth keeping' } })
  await click(screen.getByTestId('confirm-save'))
}

beforeEach(() => {
  stored = Array.from({ length: 60 }, (_, i) => article(`a${i}`, 5_000 - i * 5, i % 2 ? 2 : 1))
  seedCursor = stored[0].createdAt
})

describe('1: an article read by scrolling, whose save was refused once', () => {
  const readAndFailSave = async () => {
    routes['/app-save'] = refused
    await open()
    await land(reads[0])
    await scrollTo(3 * ROW + 20)
    await scrollTo(0)
    expect(['a0', 'a1', 'a2'].map(isDimmed)).toEqual([true, true, true])
    await save('a1')
    await settle()
    expect(mounted().slice(0, 3)).toEqual(['a0', 'a1', 'a2'])
    expect(isDimmed('a1')).toBe(true)
  }
  it('stays on the list when Retry is refused too', async () => {
    await readAndFailSave()
    await click(toastAction('Could not save'))
    await settle()
    expect(mounted().slice(0, 3)).toEqual(['a0', 'a1', 'a2'])
  })
  it('stays on the list when Mark unread is refused', async () => {
    await readAndFailSave()
    answerMark = refused
    await press('a1', 'mark-unread')
    await settle()
    expect(mounted().slice(0, 3)).toEqual(['a0', 'a1', 'a2'])
  })
})

it('2: a swipe and its Undo both refused, and the read after them fails: the article is unread, as on the server', async () => {
  await open()
  const held: (() => void)[] = []
  answerMark = () => new Promise((resolve) => held.push(() => resolve(refused())))
  await swipeLeft('a1')
  await click(toastAction('Article a1"'))
  held[0]()
  await settle()
  held[1]()
  await settle()
  await land(last(), 'fail')
  expect(readOnServer.has('a1')).toBe(false)
  expect({ row: mounted()[1], dimmed: isDimmed('a1'), all: all() }).toEqual({ row: 'a1', dimmed: false, all: '60' })
})

it.each(['the read after them works', 'a refresh after that works'])('2: a swipe and its Undo both refused, and %s: the article is unread, as on the server', async (how) => {
  await open()
  const held: (() => void)[] = []
  answerMark = () => new Promise((resolve) => held.push(() => resolve(refused())))
  await swipeLeft('a1')
  await click(toastAction('Article a1"'))
  held[0]()
  await settle()
  held[1]()
  await settle()
  await land(last())
  if (how.startsWith('a refresh')) {
    await refresh()
    await land(last())
  }
  expect({ row: mounted()[1], dimmed: isDimmed('a1'), all: all() }).toEqual({ row: 'a1', dimmed: false, all: '60' })
})

it('3: Mark unread in Recently read is refused while the first list is on its way', async () => {
  await open()
  await press('a1', 'mark-read')
  expect(mounted().slice(0, 2)).toEqual(['a0', 'a2'])
  routes['/app-reader/recently-read'] = () =>
    Response.json({ items: [{ ...stored[1], readAt: '2026-03-05T00:00:00.000Z' }] })
  answerMark = refused
  await click(screen.getByTestId('nav-recently-read'))
  await click(within(screen.getByTestId('history-item')).getByTestId('mark-unread'))
  await land(reads[0], 'early')
  await click(screen.getByTestId('feed-row-all'))
  await settle()
  expect(readOnServer.has('a1')).toBe(true)
  expect(mounted().slice(0, 2)).toEqual(['a0', 'a2'])
  expect(all()).toBe('59')
})

describe('with Mark all read requests held', () => {
  let sent: { feed: string; done: () => void; fail: () => void }[]
  let undone: string[][]
  beforeEach(() => {
    sent = []
    undone = []
    routes['/app-items/mark-all'] = () => new Promise(() => {})
    const plain = globalThis.fetch
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (!String(input).includes('/app-items/mark-all')) return plain(input, init)
      const body = JSON.parse(String(init?.body)) as { feed?: string; action: string; itemIds?: string[] }
      if (body.action === 'undo') {
        undone.push(body.itemIds!)
        body.itemIds!.forEach((id) => readOnServer.delete(id))
        return Response.json({ ok: true, restored: body.itemIds!.length })
      }
      return new Promise((resolve) =>
        sent.push({
          feed: body.feed ?? '',
          done: () => {
            const markedIds = unreadOf(body.feed ?? null).map((a) => a.id)
            markedIds.forEach((id) => readOnServer.add(id))
            resolve(Response.json({ ok: true, markedIds }))
          },
          fail: () => resolve(refused()),
        }),
      )
    })
  })
  const markFeed = async (name: string) => {
    await click(screen.getByTitle(name))
    await land(last())
    await click(screen.getByText('Mark all read'))
  }

  it('4: Mark all read in a feed while the counts after an Undo are on their way', async () => {
    await open()
    await land(reads[0])
    await markFeed('Outlet 1')
    sent[0].done()
    await settle()
    await click(toastAction('Marked 30'))
    await land(last())
    const countsRead = last()
    await click(screen.getByTitle('Outlet 2'))
    await land(last())
    await click(screen.getByText('Mark all read'))
    expect(feedCount('Outlet 2')).toBe('0')
    await land(countsRead, 'early')
    expect(feedCount('Outlet 2')).toBe('0')
  })
})
