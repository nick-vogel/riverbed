// @vitest-environment jsdom
// Adversarial repros for riverbed#125 (pre-pr-review-3.md).
// Drives the real `/reader` component with stubbed fetch and a jsdom scroll/observer model.
// Each test asserts the expected behaviour and fails on HEAD 3551360.
import type React from 'react'
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { ROW_HEIGHTS } from '../../../../src/app/_frontend/reader/shared'
import { MARK_ROUTE } from '../../../../src/app/_frontend/readerRoutePaths'
import { renderDom } from '../../../../src/test/renderDom'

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
let routes: Record<string, (init?: RequestInit) => Response | Promise<Response>>

const sortKey = (a: Article) => `${a.publishedAt ?? ''} ${a.createdAt}`
const unreadOf = (feed: string | null) =>
  stored
    .filter((a) => !readOnServer.has(a.id) && (!feed || a.feedId === feed))
    .sort((a, b) => (sortKey(a) < sortKey(b) ? 1 : -1))

const page = (feed: string | null) => {
  const all = unreadOf(feed)
  const items = all.slice(0, 500)
  const windowFloor = items.length < 500 ? null : items.at(-1)!.publishedAt
  const cursor =
    stored
      .filter((a) => !feed || a.feedId === feed)
      .map((a) => a.createdAt)
      .sort()
      .at(-1) ?? new Date().toISOString()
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
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

const contentTop = (el: HTMLElement) => {
  const placed = el.closest<HTMLElement>('[style*="translateY"]')!
  return Number(/translateY\(([\d.]+)px\)/.exec(placed.style.transform)![1])
}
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
  const goal = Math.min(top, Math.max(0, contentHeight(list()!) - SCREEN))
  while (list()!.scrollTop !== goal) {
    const left = goal - list()!.scrollTop
    list()!.scrollTop += Math.sign(left) * Math.min(step, Math.abs(left))
    await advance(16)
    await look()
  }
}

const mount = async (seedSize = Infinity) => {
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
    cursor: unread.cursor,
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
const press = (id: string, control: string) => click(within(card(id)!).getByTestId(control))
const swipeLeft = async (id: string) => {
  const touch = (x: number) => [{ clientX: x, clientY: 300, identifier: 0 }]
  fireEvent.touchStart(card(id)!, { touches: touch(400) })
  fireEvent.touchMove(card(id)!, { touches: touch(250) })
  fireEvent.touchEnd(card(id)!, { touches: [], changedTouches: touch(250) })
  await advance(1_000)
}

let reads: { url: URL; early: () => void; late: () => void; fail: () => void }[]
const holdReads = () => {
  reads = []
  answerList = (url) => {
    const now = () => Response.json(page(url.searchParams.get('feed')))
    const asSent = now()
    return new Promise((resolve) => {
      reads.push({
        url,
        early: () => resolve(asSent),
        late: () => resolve(now()),
        fail: () => resolve(new Response('no', { status: 502 })),
      })
    })
  }
}
const settle = async () => {
  await advance(50)
  await look()
}

beforeAll(async () => {
  await import('../../../../src/app/_frontend/reader')
})

beforeEach(() => {
  stored = Array.from({ length: 60 }, (_, i) => article(`a${i}`, 5_000 - i * 5, i % 2 ? 2 : 1))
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
      const mark = JSON.parse(String(init?.body)) as { itemId: string; action: string }
      return answerMark(mark.itemId, mark.action)
    }
    return (routes[url.pathname] ?? (() => Response.json({ ok: true })))(init)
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
  for (const name of ['scrollTop', 'scrollTo', 'scrollIntoView', 'setPointerCapture']) Reflect.deleteProperty(HTMLElement.prototype, name)
  window.localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('pre-pr-review-3 adversarial repros', () => {
  it('Finding 1: failed mark-read does not make an in-flight loadUnread resurrect an already-read article or inflate the unread count', async () => {
    answerMark = () => Response.json({ ok: false }, { status: 500 })
    holdReads()
    await mount(40)
    readOnServer.add('a1')
    await press('a1', 'mark-read')
    await settle()
    reads[0].late()
    await settle()
    expect({ hasA1: mounted().includes('a1'), count: screen.getByTestId('all-unread-count').textContent }).toEqual({
      hasA1: false,
      count: '59',
    })
  })

  it('Finding 2: failed scope-switch retry does not resurrect cleared scroll-read articles when auto-mark is still in flight', async () => {
    const waitingMarks: (() => void)[] = []
    answerMark = (itemId, action) => new Promise((resolve) => waitingMarks.push(() => resolve(applyMark(itemId, action))))
    holdReads()
    await mount(40)
    await scrollTo(3 * ROW + 20)
    await click(screen.getByTitle('Outlet 1'))
    reads[1].fail()
    await settle()
    await advance(1_500)
    expect(reads).toHaveLength(3)
    reads[2].early()
    await settle()
    waitingMarks.splice(0).forEach((fn) => fn())
    await settle()
    expect(mounted()).not.toContain('a0')
    expect(mounted()).not.toContain('a2')
  })

  it('Finding 3: retry backoff resets when switching to a different scope', async () => {
    holdReads()
    await mount(3)
    for (let i = 0; i < 5; i += 1) {
      reads.at(-1)!.fail()
      await settle()
      await advance(15_000)
    }
    await click(screen.getByTitle('Outlet 1'))
    const countAfterSwitch = reads.length
    reads.at(-1)!.fail()
    await settle()
    await advance(1_500)
    expect(reads.length).toBe(countAfterSwitch + 1)
  })

  it('Finding 4: concurrent Mark all read across two feeds keeps waiting for the first while it is still running', async () => {
    const pendingMarkAll: { feed?: string; finish: () => void }[] = []
    routes['/app-items/mark-all'] = (init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { feed?: string }
      return new Promise((resolve) => {
        pendingMarkAll.push({
          feed: body.feed,
          finish: () => {
            const ids = unreadOf(body.feed ?? null).map((a) => a.id)
            ids.forEach((id) => readOnServer.add(id))
            resolve(Response.json({ ok: true, markedIds: ids }))
          },
        })
      })
    }
    holdReads()
    await mount(40)
    reads[0].late()
    await settle()
    await click(screen.getByTitle('Outlet 1'))
    reads[1].late()
    await settle()
    await click(screen.getByText('Mark all read'))
    await click(screen.getByTitle('Outlet 2'))
    reads[2].late()
    await settle()
    await click(screen.getByText('Mark all read'))
    pendingMarkAll[1].finish()
    await settle()
    await click(screen.getByTestId('feed-row-all'))
    reads.at(-1)!.early()
    await settle()
    expect(mounted().filter((id) => Number(id.slice(1)) % 2 === 0)).toEqual([])
  })

  it('Finding 5: switching from a quieter feed to All and tapping Refresh before All lands reports Nothing new when nothing arrived', async () => {
    stored = [
      ...Array.from({ length: 50 }, (_, i) => article(`b${i}`, 5_000 - i * 5, 1)),
      ...Array.from({ length: 10 }, (_, i) => article(`s${i}`, 1_000 - i * 5, 2)),
    ]
    holdReads()
    await mount(40)
    reads[0].late()
    await settle()
    await click(screen.getByTitle('Outlet 2'))
    reads[1].late()
    await settle()
    await click(screen.getByTestId('feed-row-all'))
    await click(screen.getByTestId('refresh-scope'))
    reads[3].late()
    await settle()
    const toastText = document.querySelector('[data-sonner-toast].riverbed-read-toast')?.textContent?.trim()
    expect(toastText).toBe('Nothing new')
  })

  it('Finding 6: failed swipe Undo after an early mount read does not leave the swiped article dimmed in the unread list', async () => {
    holdReads()
    await mount(40)
    await swipeLeft('a1')
    expect(mounted()).not.toContain('a1')
    let rejectUndo!: () => void
    answerMark = (_itemId, action) => {
      if (action === 'undo') {
        return new Promise((resolve) => {
          rejectUndo = () => resolve(Response.json({ ok: false }, { status: 500 }))
        })
      }
      return applyMark(_itemId, action)
    }
    await click(document.querySelector<HTMLElement>('[data-sonner-toast] [data-action]')!)
    reads[0].early()
    await settle()
    rejectUndo()
    await settle()
    reads.at(-1)!.fail()
    await settle()
    expect(mounted()).not.toContain('a1')
  })
})
