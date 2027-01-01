// @vitest-environment jsdom
// Repros for docs/reviews/riverbed-148/pre-pr-review-1.md. The setup is copied from
// src/app/_frontend/readerKeepRead.test.tsx at 778d922.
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


  const undoOf = (id: string) =>
    [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')]
      .find((t) => t.textContent!.includes(`Article ${id}"`))!
      .querySelector<HTMLElement>('[data-action]')!
  const last = () => reads[reads.length - 1]
  const no = () => Response.json({ ok: false }, { status: 500 })
  /** Every mark waits for its own answer. `ok` applies it on the server, `refuse` does not. */
  const holdMarks = () => {
    const held: { action: string; ok: () => void; refuse: () => void }[] = []
    answerMark = (itemId, action) =>
      new Promise((resolve) => held.push({ action, ok: () => resolve(applyMark(itemId, action)), refuse: () => resolve(no()) }))
    return held
  }
  const select = async (id: string) => {
    for (const k of 'kkkkkkkkjj') if (selected() !== id) await key(k)
    expect(selected()).toBe(id)
  }

  describe('Finding 1: a refused Undo takes the article off the list', () => {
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

    it('GUARD: but not when the swipe itself was refused too, so the server has it unread', async () => {
      await open()
      const held = holdMarks()
      await swipeLeft('a1')
      await click(undoOf('a1'))
      held[0].refuse()
      await settle()
      held[1].refuse()
      await settle()
      last().fail()
      await settle()
      expect(readOnServer.has('a1')).toBe(false)
      expect(mounted().slice(0, 2)).toEqual(['a0', 'a1'])
    })
  })

  describe('Finding 2: an undone swipe is counted again in a feed', () => {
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

  describe('Finding 3: the working branches no test holds (green on the branch, red when the branch is deleted)', () => {
    const refusedAfterComeback = async (meanwhile: () => Promise<void>) => {
      await open()
      await swipeLeft('a1')
      const held = holdMarks()
      await click(undoOf('a1'))
      reads[0].early()
      await settle()
      await meanwhile()
      held[0].refuse()
      await settle()
    }
    it('the selection moves on from the article that leaves', async () => {
      await refusedAfterComeback(() => select('a1'))
      expect(mounted().slice(0, 2)).toEqual(['a0', 'a2'])
      expect(selected()).toBe('a2')
    })

    it('the open article stays until the sheet closes', async () => {
      await refusedAfterComeback(async () => {
        await select('a1')
        await key('o')
      })
      expect(mounted().slice(0, 2)).toEqual(['a0', 'a1'])
      await key('Escape')
      await settle()
      expect(mounted().slice(0, 2)).toEqual(['a0', 'a2'])
    })

    it('an article seen in All is not new after an older visit to its feed', async () => {
      const read = async () => {
        last().late()
        await settle()
      }
      await open()
      await read()
      await click(screen.getByTitle('Outlet 2'))
      await read()
      stored.push(article('seen', 6_000, 2))
      await click(screen.getByTestId('feed-row-all'))
      await read()
      await click(screen.getByTitle('Outlet 1'))
      await read()
      await click(screen.getByTestId('feed-row-all'))
      await refresh()
      await read()
      expect(onScreen()[0]).toBe('seen')
      expect(document.querySelector('.riverbed-read-toast')?.textContent).toBe('Nothing new')
    })
  })

  it('Finding 4: the counts after an undone Mark all read do not bring back a feed marked in the meantime', async () => {
    routes['/app-items/mark-all'] = () => Response.json({ ok: true })
    const own = globalThis.fetch
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (!String(input).startsWith('/app-items/mark-all')) return own(input, init)
      const body = JSON.parse(String(init?.body)) as { action: string; feed?: string; itemIds?: string[] }
      if (body.action === 'undo') {
        body.itemIds!.forEach((id) => readOnServer.delete(id))
        return Response.json({ ok: true, restored: body.itemIds!.length })
      }
      const markedIds = unreadOf(body.feed!).map((a) => a.id)
      markedIds.forEach((id) => readOnServer.add(id))
      return Response.json({ ok: true, markedIds })
    })
    await open()
    await click(screen.getByTitle('Outlet 1'))
    last().late()
    await settle()
    await click(screen.getByText('Mark all read'))
    await settle()
    await click(document.querySelector<HTMLElement>('[data-sonner-toast] [data-action]')!)
    last().late()
    await settle()
    const countsRead = last()
    await click(screen.getByTitle('Outlet 2'))
    last().late()
    await settle()
    await click(screen.getByText('Mark all read'))
    await settle()
    countsRead.early()
    await settle()
    for (const read of reads) read.late()
    await settle()
    expect(unreadOf('feed-2')).toEqual([])
    expect(screen.getByTestId('all-unread-count').textContent).toBe('30')
  })

  it('Finding 5: an article marked unread in Recently Read is counted again in a feed', async () => {
    readOnServer.add('a1')
    routes['/app-reader/recently-read'] = () => Response.json({ ok: true, items: [{ ...stored[1], readAt: stored[1].createdAt }] })
    await open()
    await click(screen.getByTitle('Outlet 2'))
    reads[1].late()
    await settle()
    expect(counts().feeds).toEqual(['30', '29'])
    await click(screen.getByText('Recently read'))
    await settle()
    await click(screen.getByTestId('mark-unread'))
    last().late()
    await settle()
    expect(counts().feeds).toEqual(['30', '30'])
  })

  it('Finding 6: a Mark all read that is never answered does not hold Refresh in the next feed for good', async () => {
    let sent = 0
    routes['/app-items/mark-all'] = () => (sent++ === 0 ? new Promise<Response>(() => {}) : Response.json({ ok: true, markedIds: [] }))
    await open()
    for (const name of ['Outlet 1', 'Outlet 2']) {
      await click(screen.getByTitle(name))
      last().late()
      await settle()
      await click(screen.getByText('Mark all read'))
      await settle()
    }
    await refresh()
    last().late()
    await settle()
    await advance(31_000)
    expect(document.querySelector('.riverbed-read-toast')?.textContent).not.toBe('Refreshing…')
  })
})
