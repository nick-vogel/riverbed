// @vitest-environment jsdom
import type React from 'react'
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderDom } from '../../../../src/test/renderDom'
import { ROW_HEIGHTS } from '../../../../src/app/_frontend/reader/shared'
import { MARK_ROUTE } from '../../../../src/app/_frontend/readerRoutePaths'

const SCREEN = 800
const ROW = ROW_HEIGHTS.list.comfortable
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

const article = (id: string, minute: number, feed = 1): Article => {
  const stamp = new Date(Date.UTC(2026, 2, 1, 0, minute)).toISOString()
  return {
    id,
    title: `Article ${id}`,
    summary: null,
    url: null,
    publishedAt: stamp,
    createdAt: stamp,
    feedId: `feed-${feed}`,
    feedTitle: `Outlet ${feed}`,
  }
}

let stored: Article[]
let readOnServer: Set<string>
let answerMark: (itemId: string, action: string) => Response | Promise<Response>
let answerList: ((url: URL) => Response | Promise<Response> | null) | null
let routes: Record<string, () => Response | Promise<Response>>
let reads: { early: () => void; late: () => void; fail: (answer?: Response) => void }[]

const sortKey = (a: Article) => `${a.publishedAt ?? ''} ${a.createdAt}`
const unreadOf = (feed: string | null) =>
  stored
    .filter((a) => !readOnServer.has(a.id) && (!feed || a.feedId === feed))
    .sort((a, b) => (sortKey(a) < sortKey(b) ? 1 : -1))
const page = (feed: string | null) => {
  const all = unreadOf(feed)
  const items = all.slice(0, 500)
  const windowFloor = items.length < 500 ? null : items.at(-1)!.publishedAt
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
const contentTop = (el: HTMLElement) =>
  Number(/translateY\(([\d.]+)px\)/.exec(el.closest<HTMLElement>('[style*="translateY"]')!.style.transform)![1])
const contentHeight = (el: HTMLElement) => Number.parseFloat((el.firstElementChild as HTMLElement).style.height)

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
      const isIntersecting = top + ROW >= 0 && top <= SCREEN
      if (isIntersecting === before) return []
      this.seen.set(target, isIntersecting)
      return [{ target, isIntersecting, rootBounds: { top: 0 }, boundingClientRect: { bottom: top + ROW } }]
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
const click = async (el: HTMLElement) => {
  fireEvent.click(el)
  await advance(50)
}
const press = (id: string, control: string) => click(within(card(id)!).getByTestId(control))
const save = async (id: string) => {
  await press(id, 'save')
  fireEvent.change(screen.getByTestId('why-input'), { target: { value: 'Worth keeping' } })
  await click(screen.getByTestId('confirm-save'))
}
const settle = async () => {
  await advance(50)
  await look()
}

const holdReads = () => {
  reads = []
  answerList = (url) => {
    const now = () => Response.json(page(url.searchParams.get('feed')))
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

const mount = async (seedSize = 40) => {
  const user = { id: 'u1', theme: 'light', defaultMode: 'river', layout: 'list', density: 'comfortable' }
  routes['/api/users/me'] = () => Response.json({ user })
  const unread = page(null)
  fixture.loader = {
    themeOverride: 'light',
    layout: 'list',
    density: 'comfortable',
    defaultMode: 'river',
    unread: { ...unread, items: unread.items.slice(0, seedSize), cut: unread.items.length > seedSize },
    allFolders: [],
    scope: { feed: null, folder: null },
    cursor: stored[0].createdAt,
    windowFloor: unread.windowFloor,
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
  stored = Array.from({ length: 60 }, (_, i) => article(`a${i}`, 5000 - i * 5, i % 2 ? 2 : 1))
  readOnServer = new Set()
  answerMark = applyMark
  answerList = null
  observers = new Set()
  positions = new WeakMap()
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
      const body = JSON.parse(String(init?.body ?? '{}')) as { itemId: string; action: string }
      return answerMark(body.itemId, body.action)
    }
    return (routes[url.pathname] ?? (() => Response.json({ ok: true })))()
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(SCREEN)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(SCREEN)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this === list()) return new DOMRect(0, 0, 600, SCREEN)
    return this.dataset.itemId && list()?.contains(this)
      ? new DOMRect(0, contentTop(this) - list()!.scrollTop, 600, ROW)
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
  shownList = null
  for (const name of ['scrollTop', 'scrollTo', 'scrollIntoView', 'setPointerCapture']) Reflect.deleteProperty(HTMLElement.prototype, name)
  window.localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('riverbed#125 pre-PR review 1 repros', () => {
  it.each(['early', 'late'] as const)(
    'Finding 1: puts an already scroll-read article back when its save fails after the mount read lands (%s)',
    async (when) => {
      let refuseSave = () => {}
      routes['/app-save'] = () =>
        new Promise<Response>((resolve) => {
          refuseSave = () => resolve(Response.json({ ok: false }, { status: 500 }))
        })
      holdReads()
      await mount(40)
      await scrollTo(3 * ROW + 20)
      await scrollTo(0)
      expect(isDimmed('a1')).toBe(true)

      await save('a1')
      expect(mounted()).not.toContain('a1')
      reads[0][when]()
      await settle()
      expect(mounted()).not.toContain('a1')

      refuseSave()
      await settle()
      expect(mounted().slice(0, 3)).toEqual(['a0', 'a1', 'a2'])
      expect(isDimmed('a1')).toBe(true)
    },
  )

  it('Finding 2: keeps a scroll-read article out of a newly opened scope when the first scoped read fails and retries', async () => {
    let finishAutoMark = () => {}
    answerMark = (itemId, action) =>
      new Promise<Response>((resolve) => {
        finishAutoMark = () => resolve(applyMark(itemId, action))
      })
    holdReads()
    await mount(40)
    reads[0].early()
    await settle()

    await scrollTo(ROW + 20)
    expect(isDimmed('a0')).toBe(true)

    await click(screen.getByTitle('Outlet 1'))
    expect(reads).toHaveLength(2)
    reads[1].fail()
    await settle()
    await advance(1_100)
    expect(reads).toHaveLength(3)
    reads[2].early()
    await settle()

    finishAutoMark()
    await settle()
    expect(mounted()).not.toContain('a0')
  })
})
