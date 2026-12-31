// @vitest-environment jsdom
import type React from 'react'
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderDom } from '../../../../src/test/renderDom'
import { listWindowFloor } from '../../../../src/lib/unreadSummary'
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
type Mode = 'river' | 'triage'
type Article = {
  id: string
  title: string
  summary: null
  url: null
  publishedAt: string | null
  createdAt: string
  feedId: string
  feedTitle: string
}

const article = (id: string, minute: number | null, feed = 1, createdMinute?: number): Article => {
  const stamp = minute === null ? null : new Date(Date.UTC(2026, 2, 1, 0, minute)).toISOString()
  const created = new Date(Date.UTC(2026, 2, 1, 0, createdMinute ?? minute ?? 0)).toISOString()
  return {
    id,
    title: `Article ${id}`,
    summary: null,
    url: null,
    publishedAt: stamp,
    createdAt: created,
    feedId: `feed-${feed}`,
    feedTitle: `Outlet ${feed}`,
  }
}

let layout: Layout
let mode: Mode
let stored: Article[]
let readOnServer: Set<string>
let cap: number
let marks: { itemId: string; action: string }[]
let answerMark: (itemId: string, action: string) => Response | Promise<Response>
let answerList: ((url: URL) => Response | Promise<Response> | null) | null
let routes: Record<string, (init?: RequestInit) => Response | Promise<Response>>

const unreadOf = (feed: string | null) =>
  stored
    .filter((a) => !readOnServer.has(a.id) && (!feed || a.feedId === feed))
    .sort((a, b) => {
      if (a.publishedAt == null && b.publishedAt == null) return a.createdAt < b.createdAt ? 1 : -1
      if (a.publishedAt == null) return 1
      if (b.publishedAt == null) return -1
      if (a.publishedAt !== b.publishedAt) return a.publishedAt < b.publishedAt ? 1 : -1
      return a.createdAt < b.createdAt ? 1 : -1
    })

const page = (feed: string | null) => {
  const all = unreadOf(feed)
  const items = all.slice(0, cap)
  const windowFloor = listWindowFloor(items, cap)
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
  if (!shownList?.isConnected) shownList = document.querySelector<HTMLElement>('[data-testid="unread-list"]')
  return shownList
}
const cards = () => [...(list()?.querySelectorAll<HTMLElement>('[data-item-id]') ?? [])]
const card = (id: string) => cards().find((el) => el.dataset.itemId === id)
const mounted = () => cards().map((el) => el.dataset.itemId!)
const isDimmed = (id: string) => card(id)?.querySelector('[data-testid="mark-unread"]') !== null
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
const scrollTo = async (top: number) => {
  const step = SCREEN / 2
  while (list()!.scrollTop !== top) {
    const left = top - list()!.scrollTop
    list()!.scrollTop += Math.sign(left) * Math.min(step, Math.abs(left))
    await advance(16)
    await look()
  }
}

const mount = async (scope: { feed: string | null; folder: string | null } = { feed: null, folder: null }) => {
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
    scope,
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
  routes = {
    '/app-reader/outbox': () => Response.json({ items: [] }),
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
    return (routes[url.pathname] ?? (() => Response.json({ ok: true })))(init)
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
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  shownList = null
})

describe('riverbed#87 adversarial repros', () => {
  it('Finding 1: an unasked reload that overtakes a refresh and fails leaves dropReadRef stuck true', async () => {
    await mount()
    await scrollTo(6 * 104 + 10)
    expect(above()).toEqual(['a0', 'a1', 'a2', 'a3', 'a4', 'a5'])
    expect(above().every(isDimmed)).toBe(true)

    await startAdd()
    let calls = 0
    let releaseRefresh!: (r: Response) => void
    answerList = () => {
      calls += 1
      if (calls === 1) return new Promise<Response>((r) => { releaseRefresh = r })
      if (calls === 2) return Response.json({ error: 'boom' }, { status: 500 })
      return null
    }

    fireEvent.click(screen.getByTestId('refresh-scope'))
    await advance(50)
    await nextPoll()
    releaseRefresh(Response.json(page(null)))
    await advance(50)
    expect(above()).toEqual(['a0', 'a1', 'a2', 'a3', 'a4', 'a5'])

    await nextPoll()
    expect(above()).toEqual(['a0', 'a1', 'a2', 'a3', 'a4', 'a5'])
    expect(list()!.scrollTop).toBe(6 * 104 + 10)
  })

  it('Finding 2: fallback to an above-screen row keeps negative offset, hiding new unread articles above the screen across Refresh', async () => {
    mode = 'triage'
    stored = Array.from({ length: 16 }, (_, i) => article(`a${i}`, 600 - i * 10, 1))
    await mount()
    await scrollTo(6 * 104)
    expect(onScreen()[0]).toBe('a6')

    await startAdd()
    for (let i = 1; i < 16; i += 1) readOnServer.add(`a${i}`)
    for (let i = 0; i < 15; i += 1) stored.push(article(`n${i}`, 595 - i * 5, 2))
    await nextPoll()

    await refresh()
    expect(above()).not.toContain('n0')
  })

  it('Finding 3: capped list answer ending in an undated item reports windowFloor=null, so mergeReload drops unread undated articles on screen', async () => {
    cap = 15
    stored = [
      ...Array.from({ length: 10 }, (_, i) => article(`d${i}`, 600 - i * 10, 1)),
      ...Array.from({ length: 8 }, (_, i) => article(`u${i}`, null, 1, 200 - i)),
    ]
    await mount()
    await scrollTo(7 * 104 + 10)
    expect(onScreen()).toContain('u4')

    await startAdd()
    for (let i = 0; i < 11; i += 1) stored.push(article(`new${i}`, 700 + i * 10, 2))
    await nextPoll()
    expect(page(null).items.length).toBe(15)
    expect(page(null).windowFloor).toBeNull()
    expect(page(null).items.map((x) => x.id)).not.toContain('u4')

    expect(onScreen()).toContain('u4')
  })

  it('Finding 4a: failed late autoMarkRead restores row from heldBackRef after Mark all read succeeded', async () => {
    await mount()
    let failA0!: (r: Response) => void
    answerMark = (itemId, action) => {
      if (itemId === 'a0' && action === 'read') return new Promise<Response>((r) => { failA0 = r })
      return applyMark(itemId, action)
    }

    await scrollTo(6 * 104 + 10)
    await refresh()
    expect(mounted()).not.toContain('a0')

    routes['/app-items/mark-all'] = () => {
      for (const a of stored) readOnServer.add(a.id)
      return Response.json({ ok: true, markedIds: stored.map((a) => a.id) })
    }
    await click(screen.getByTestId('mark-all-read'))
    expect(mounted()).toEqual([])

    failA0(Response.json({ ok: false }, { status: 500 }))
    await advance(100)
    expect(mounted()).toEqual([])
  })

  it('Finding 4b: failed late autoMarkRead restores row from heldBackRef after unsubscribing from its feed', async () => {
    await mount()
    let failA0!: (r: Response) => void
    answerMark = (itemId, action) => {
      if (itemId === 'a0' && action === 'read') return new Promise<Response>((r) => { failA0 = r })
      return applyMark(itemId, action)
    }

    await scrollTo(6 * 104 + 10)
    await refresh()
    expect(mounted()).not.toContain('a0')

    const feed = { id: 'feed-1', url: 'https://outlet-1.invalid/f', title: 'Outlet 1' }
    routes['/api/subscriptions'] = () => Response.json({ docs: [{ id: 'sub-1', feed }] })
    routes['/api/subscriptions/sub-1'] = () => {
      stored = stored.filter((a) => a.feedId !== 'feed-1')
      return Response.json({ ok: true })
    }
    await click(screen.getByTestId('manage-feeds-link'))
    await click(screen.getByTestId('unsubscribe'))
    await click(screen.getByTestId('feed-row-all'))
    expect(mounted().every((id) => stored.some((a) => a.id === id))).toBe(true)

    failA0(Response.json({ ok: false }, { status: 500 }))
    await advance(100)
    expect(mounted()).not.toContain('a0')
  })

  it('Finding 5: unsubscribing from the active feed in Manage Feeds leaves selectedFeed pointing at the removed feed', async () => {
    await mount({ feed: 'feed-1', folder: null })
    const feed = { id: 'feed-1', url: 'https://outlet-1.invalid/f', title: 'Outlet 1' }
    routes['/api/subscriptions'] = () => Response.json({ docs: [{ id: 'sub-1', feed }] })
    routes['/api/subscriptions/sub-1'] = () => {
      stored = stored.filter((a) => a.feedId !== 'feed-1')
      return Response.json({ ok: true })
    }
    await click(screen.getByTestId('manage-feeds-link'))
    await click(screen.getByTestId('unsubscribe'))
    await click(screen.getByTestId('nav-recently-read'))
    await click(screen.getByRole('button', { name: /back/i }))
    expect(mounted().length).toBeGreaterThan(0)
  })

  it('Finding 6: grid mode unmount before scroll event saves stale virtualizer.scrollOffset instead of shifted list.scrollTop', async () => {
    layout = 'grid'
    await mount()
    await scrollTo(408)
    expect(onScreen()[0]).toBe('a6')

    await startAdd()
    for (let i = 0; i < 6; i += 1) stored.push(article(`n${i}`, 700 + i * 10, 2))
    let resolveList!: (r: Response) => void
    answerList = () => new Promise<Response>((r) => { resolveList = r })
    await advance(2_100)
    await act(async () => {
      resolveList(Response.json(page(null)))
      await Promise.resolve()
      await Promise.resolve()
    })
    const shiftedTop = list()!.scrollTop
    expect(shiftedTop).toBe(800)
    fireEvent.click(screen.getByTestId('nav-outbox'))
    await advance(50)
    await click(screen.getByRole('button', { name: /back/i }))
    expect(list()!.scrollTop).toBe(shiftedTop)
    expect(onScreenAt('a6')).toBe(0)
  })

  it('Finding 7: on-screen rows inserted before a held row with offset > 0 are added to putAboveRef', async () => {
    mode = 'triage'
    await mount()
    await scrollTo(6 * 104)
    expect(onScreenAt('a8')).toBe(208)

    await startAdd()
    readOnServer.add('a6')
    readOnServer.add('a7')
    stored.push(article('n1', 571, 2), article('n2', 570, 2))
    await nextPoll()
    expect(onScreenAt('a8')).toBe(208)
    expect(onScreenAt('n1')).toBe(0)
    expect(onScreenAt('n2')).toBe(104)

    await scrollTo(11 * 104)
    expect(onScreen()[0]).toBe('a11')

    await refresh()
    expect(onScreen()[0]).toBe('a11')
  })

  it('Finding 8: clicking Mark unread on a dimmed auto-read row leaves the pinned Undo button rendered on an unread row', async () => {
    await mount()
    await scrollTo(6 * 104 + 10)
    expect(isDimmed('a2')).toBe(true)

    await scrollTo(0)
    await click(within(card('a2')!).getByTestId('mark-unread'))
    expect(isDimmed('a2')).toBe(false)
    expect(within(card('a2')!).queryByTestId('undo')).toBeNull()
  })
})
