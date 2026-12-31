// @vitest-environment jsdom
//
// Preserved repros for riverbed#111 pre-PR review 1 (Findings 1, 2, and 3).
// Every test below fails red against HEAD fdffa7c on its exact assertion, and
// must pass once its finding is remediated.
//
// WHAT THIS CANNOT OBSERVE. `fetch` is a stub, so nothing here says what the real
// routes answer or that a read lasts, and no browser scrolls or paints.
// `scripts/gate-swipe-feedback.mjs` covers the live browser swipe + Undo flow.

import type React from 'react'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderDom } from '../../../../src/test/renderDom'
import { ROW_HEIGHTS } from '../../../../src/app/_frontend/reader/shared'
import { MARK_ROUTE } from '../../../../src/app/_frontend/readerRoutePaths'

const SCREEN = 800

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
let left: Set<string>
let answerMark: (itemId: string, action: string) => Response | Promise<Response>
let answerList: ((url: URL) => Response | Promise<Response> | null) | null
let routes: Record<string, () => Response | Promise<Response>>
let waiting: { accept: () => Promise<void>; refuse: () => Promise<void> }[]
let listReads = 0

const sortKey = (a: Article) => `${a.publishedAt ?? ''} ${a.createdAt}`
const unreadOf = (feed: string | null) =>
  stored
    .filter((a) => !readOnServer.has(a.id) && (!feed || a.feedId === feed))
    .sort((a, b) => (sortKey(a) < sortKey(b) ? 1 : -1))
const page = (feed: string | null) => {
  const all = unreadOf(feed)
  if (feed) return { ok: true, scoped: true, items: all, cursor: null, windowFloor: null }
  const folders = [
    {
      folderId: null,
      folderName: '',
      folderUnread: all.length,
      feeds: [1, 2]
        .filter((n) => !left.has(`feed-${n}`))
        .map((n) => ({
          feedId: `feed-${n}`,
          subscriptionId: `sub-${n}`,
          feedTitle: `Outlet ${n}`,
          feedUrl: `https://outlet-${n}.invalid/f`,
          unreadCount: unreadOf(`feed-${n}`).length,
        })),
    },
  ]
  return { ok: true, items: all, folders, totalUnread: all.length, cursor: null, windowFloor: null }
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

const contentTop = (el: HTMLElement) => {
  const placed = el.closest<HTMLElement>('[style*="translateY"]')!
  return Number(/translateY\(([\d.]+)px\)/.exec(placed.style.transform)![1])
}
const contentHeight = (el: HTMLElement) => Number.parseFloat((el.firstElementChild as HTMLElement).style.height)

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return []
  }
}

let positions: WeakMap<Element, number>

const mount = async () => {
  const user = { id: 'u1', theme: 'light', defaultMode: 'river', layout: 'list', density: 'comfortable' }
  routes['/api/users/me'] = () => Response.json({ user })
  const unread = page(null)
  fixture.loader = {
    themeOverride: 'light',
    layout: 'list',
    density: 'comfortable',
    defaultMode: 'river',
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
}

const click = async (el: HTMLElement) => {
  fireEvent.click(el)
  await advance(50)
}
const swipeLeft = async (id: string) => {
  const touch = (x: number) => [{ clientX: x, clientY: 300, identifier: 0 }]
  fireEvent.touchStart(card(id)!, { touches: touch(400) })
  fireEvent.touchMove(card(id)!, { touches: touch(250) })
  fireEvent.touchEnd(card(id)!, { touches: [], changedTouches: touch(250) })
  await advance(1_000)
}
const undo = async (id: string) => {
  const notice = [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].find((el) =>
    el.textContent!.includes(`"Article ${id}"`),
  )!
  fireEvent.click(notice.querySelector('[data-action]')!)
  await advance(16)
}
const holdMarks = () => {
  answerMark = (itemId, action) =>
    new Promise((resolve) => {
      const settle = (answer: () => Response) => async () => {
        resolve(answer())
        await advance(50)
      }
      waiting.push({
        accept: settle(() => applyMark(itemId, action)),
        refuse: settle(() => Response.json({ ok: false }, { status: 500 })),
      })
    })
}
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
const startAdd = async () => {
  routes['/app-feeds/add'] = () => Response.json({ ok: true, addId: 'pending' })
  routes['/api/feed-adds/pending'] = () => Response.json({ status: 'running' })
  await click(screen.getByTestId('add-feed-button'))
  fireEvent.change(screen.getByTestId('add-url'), { target: { value: 'https://new.invalid/f' } })
  await click(screen.getByTestId('add-button'))
}
const serveUnsubscribe = () => {
  const feed = { id: 'feed-1', url: 'https://outlet-1.invalid/f', title: 'Outlet 1' }
  routes['/api/subscriptions'] = () => Response.json({ docs: [{ id: 'sub-1', feed }] })
  routes['/api/subscriptions/sub-1'] = () => {
    stored = stored.filter((a) => a.feedId !== 'feed-1')
    left.add('feed-1')
    return Response.json({ ok: true })
  }
}
const number = (el: HTMLElement | null) => Number(el?.textContent?.replace(/[()]/g, '') || 0)
const counts = () => ({
  all: number(screen.queryByTestId('all-unread-count')),
  feeds: screen.getAllByTestId('feed-unread-count').map(number),
  header: number(screen.queryByTestId('scope-strip-count')),
})

beforeAll(async () => {
  await import('../../../../src/app/_frontend/reader')
})

beforeEach(() => {
  stored = Array.from({ length: 36 }, (_, i) => article(`a${i}`, 600 - i * 5, i % 2 ? 2 : 1))
  readOnServer = new Set()
  left = new Set()
  waiting = []
  answerMark = applyMark
  answerList = null
  listReads = 0
  positions = new WeakMap()
  routes = {
    '/app-reader/outbox': () => Response.json({ saves: [] }),
    '/api/folders': () => Response.json({ docs: [] }),
  }
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'Date',
      'performance',
      'requestAnimationFrame',
      'cancelAnimationFrame',
    ],
  })
  vi.stubGlobal('IntersectionObserver', Observer)
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    if (url.pathname === '/app-reader/unread') {
      listReads += 1
      const own = answerList?.(url)
      return own ?? Response.json(page(url.searchParams.get('feed')))
    }
    if (url.pathname === MARK_ROUTE) {
      const mark = JSON.parse(String(init?.body)) as { itemId: string; action: string }
      return answerMark(mark.itemId, mark.action)
    }
    return (routes[url.pathname] ?? (() => Response.json({ ok: true })))()
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(SCREEN)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(SCREEN)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this === list()) return new DOMRect(0, 0, 600, SCREEN)
    return this.dataset.itemId && list()?.contains(this)
      ? new DOMRect(0, contentTop(this) - list()!.scrollTop, 600, ROW_HEIGHTS.list.comfortable)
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
  for (const name of ['scrollTop', 'scrollTo', 'scrollIntoView', 'setPointerCapture']) {
    Reflect.deleteProperty(HTMLElement.prototype, name)
  }
  window.localStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('riverbed#111 pre-PR review 1 repros', () => {
  it('Finding 1a: refused swipe + refused Undo + failed reload keeps unread article in list and counts right', async () => {
    await mount()
    holdMarks()
    await swipeLeft('a2')
    await undo('a2')
    answerList = () => new Response('down', { status: 500 })
    await waiting[0].refuse()
    await waiting[1].refuse()
    expect(mounted().slice(0, 4)).toEqual(['a0', 'a1', 'a2', 'a3'])
    expect(isDimmed('a2')).toBe(false)
    expect(counts()).toEqual({ all: 36, feeds: [18, 18], header: 36 })
  })

  it('Finding 1b: refused swipe + refused Undo + ok reload in All keeps article undimmed', async () => {
    await mount()
    holdMarks()
    await swipeLeft('a2')
    await undo('a2')
    await waiting[0].refuse()
    await waiting[1].refuse()
    expect(mounted().slice(0, 4)).toEqual(['a0', 'a1', 'a2', 'a3'])
    expect(isDimmed('a2')).toBe(false)
  })

  it('Finding 1c: refused swipe + refused Undo + ok reload in a single feed keeps article undimmed and counts right', async () => {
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

  it('Finding 2a: Undo after unsubscribing in All does not bump All count while in flight', async () => {
    await mount()
    await swipeLeft('a2')
    serveUnsubscribe()
    await click(screen.getByTestId('manage-feeds-link'))
    await click(screen.getByTestId('unsubscribe'))
    await advance(100)
    await click(screen.getByTestId('feed-row-all'))
    holdMarks()
    await undo('a2')
    expect(counts()).toEqual({ all: 18, feeds: [18], header: 18 })
  })

  it('Finding 2b: Undo after unsubscribing while viewing another feed does not leave All count stuck at 19', async () => {
    await mount()
    await swipeLeft('a2')
    serveUnsubscribe()
    await click(screen.getByTestId('manage-feeds-link'))
    await click(screen.getByTestId('unsubscribe'))
    await advance(100)
    await click(screen.getByTitle('Outlet 2'))
    await undo('a2')
    await advance(100)
    expect(counts()).toEqual({ all: 18, feeds: [18], header: 18 })
  })

  it('Finding 2c: Unsubscribe when follow-up reload fails does not let Undo put the unsubscribed feed row back', async () => {
    await mount()
    await swipeLeft('a2')
    serveUnsubscribe()
    await click(screen.getByTestId('manage-feeds-link'))
    answerList = () => new Response('down', { status: 500 })
    await click(screen.getByTestId('unsubscribe'))
    await advance(100)
    answerList = null
    await click(screen.getByTestId('feed-row-all'))
    holdMarks()
    await undo('a2')
    expect(card('a2')).toBeUndefined()
  })

  it('Finding 2d: Unsubscribe while viewing another feed drops the feed from sidebar and prevents Undo from skipping reload', async () => {
    await mount()
    await swipeLeft('a2')
    await click(screen.getByTitle('Outlet 2'))
    serveUnsubscribe()
    await click(screen.getByTestId('manage-feeds-link'))
    await click(screen.getByTestId('unsubscribe'))
    await advance(100)
    await click(screen.getByTitle('Outlet 2'))
    listReads = 0
    await undo('a2')
    await advance(100)
    expect(counts()).toEqual({ all: 18, feeds: [18], header: 18 })
    expect(listReads).toBeGreaterThanOrEqual(1)
  })

  it('Finding 3a: All list read answered without swipe, then switch to Outlet 1 and Undo reconciles counts', async () => {
    await mount()
    const lists = holdLists()
    await startAdd()
    await swipeLeft('a2')
    await lists.at(-1)!()
    answerList = null
    await click(screen.getByTitle('Outlet 1'))
    await undo('a2')
    await advance(100)
    expect(counts()).toEqual({ all: 36, feeds: [18, 18], header: 18 })
  })

  it('Finding 3b: Undo in All, list read misses it, then switch to Outlet 1 before Undo settles reconciles counts', async () => {
    await mount()
    await swipeLeft('a2')
    holdMarks()
    await undo('a2')
    await startAdd()
    await click(screen.getByTitle('Outlet 1'))
    await waiting[0].accept()
    await advance(100)
    expect(counts()).toEqual({ all: 36, feeds: [18, 18], header: 18 })
  })
})

// Found by the check of the three fixes, and left open. Each one fails on 67de42d.
describe('riverbed#111 pre-PR review 1 fixes, open cases', () => {
  const swipeMissedByAllRead = async (feed: string) => {
    await mount()
    const lists = holdLists()
    await startAdd()
    await swipeLeft('a2')
    await lists.at(-1)!()
    answerList = null
    await click(screen.getByTitle(feed))
  }
  /** Undo, with the counts it asks for held. They hold what the server had at that moment. */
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

  it('Open 1: a swipe made while the counts are on their way stays counted', async () => {
    await swipeMissedByAllRead('Outlet 1')
    const sendCounts = await undoWithCountsHeld()
    await swipeLeft('a4')
    await sendCounts()
    expect(counts()).toEqual({ all: 35, feeds: [17, 18], header: 17 })
  })

  it('Open 2: late counts do not replace those of a newer All read once another feed is open', async () => {
    await swipeMissedByAllRead('Outlet 1')
    const sendCounts = await undoWithCountsHeld()
    readOnServer.add('a4')
    await click(screen.getByTestId('feed-row-all'))
    await click(screen.getByTitle('Outlet 2'))
    await sendCounts()
    expect(counts()).toEqual({ all: 35, feeds: [17, 18], header: 18 })
  })

  it('Open 3: late counts do not bring back a feed that was left since', async () => {
    await swipeMissedByAllRead('Outlet 2')
    const sendCounts = await undoWithCountsHeld()
    serveUnsubscribe()
    await click(screen.getByTestId('manage-feeds-link'))
    await click(screen.getByTestId('unsubscribe'))
    await advance(100)
    await click(screen.getByTitle('Outlet 2'))
    await sendCounts()
    expect(counts()).toEqual({ all: 18, feeds: [18], header: 18 })
  })

  it('Open 4: a save accepted between two refused marks stays counted as read', async () => {
    routes['/app-save'] = () => {
      readOnServer.add('a2')
      return Response.json({ ok: true, save: { id: 's1' }, state: { readAt: new Date().toISOString() } })
    }
    await mount()
    await click(card('a2')!.querySelector<HTMLElement>('[data-testid="open-item"]')!)
    holdMarks()
    fireEvent.keyDown(document.body, { key: 'm' })
    await advance(50)
    await click(screen.getByTestId('save-top'))
    fireEvent.change(screen.getAllByTestId('why-input').at(-1)!, { target: { value: 'because' } })
    fireEvent.click(screen.getAllByTestId('confirm-save').at(-1)!)
    await advance(100)
    expect(readOnServer.has('a2')).toBe(true)
    fireEvent.keyDown(document.body, { key: 'm' })
    await advance(50)
    await waiting[0].refuse()
    await waiting[1].refuse()
    expect(counts().all).toBe(35)
  })
})
