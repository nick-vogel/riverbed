// @vitest-environment jsdom
//
// The retirement pass, driven through the REAL `/reader` page. It states three
// rules, and each one is a defect that every existing check passed over:
//
//  1. A row the reader is looking at stays in the DOM while rows above it
//     retire, however many leave in one burst.
//  2. A retirement burst renders the list and not the chrome around it, and an
//     ordinary scroll frame does not render the page at all.
//  3. No pass runs while a wheel is moving the list, and one runs once it stops.
//
// Plus one that the fix for rule 2 could have broken: the list comes back to where
// the reader left it.
//
// # Why rule 1 needs a render test
//
// The device trace for this defect read `err=0.0` on every line: the scroll
// position was right, and the rows were gone. The virtualizer rendered the
// shortened list against the scroll offset from BEFORE the removal, so a burst
// larger than its overscan unmounted every visible row, and the asynchronous
// `scroll` event brought them back a frame later. A sample taken before and after
// sees the same rows both times. Only something that watches the node ACROSS the
// flush can tell the two apart, which is what the `MutationObserver` is for.
//
// # What is emulated, and why
//
// jsdom performs no layout and no scrolling. The harness supplies the two
// behaviours the pass depends on and nothing else: a scroll container with a
// height, and a `scrollTop` that clamps to the content and reports each change
// through a `scroll` event on the NEXT frame, as a browser does. That delay is
// the window the defect lives in, so a synchronous event would hide it.
//
// The `IntersectionObserver` is driven by hand, because what it reports is
// geometry. Which rows it reported as scrolled past is the test's input.
//
// # Renders are counted, and that is a departure
//
// `src/test/renderDom.ts` forbids asserting on implementation. Rule 2 is about
// work that leaves no trace in the DOM, so nothing in that contract can state it.
// The chrome is replaced by counters for that one rule, and the sidebar's keeps
// reading the real sidebar context, because a changed context value renders a
// memoized component as surely as a changed prop does. The page is counted through
// `useNewItemsProbe`, a hook it calls exactly once per render.
//
// # What this does not cover
//
// The iOS compositor and real wheel momentum. `scripts/gate-retirement.mjs` holds
// the browser half, and `retirementTrace.ts` is the device's.

import type React from 'react'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderDom } from '../../test/renderDom'
import { READ_RETIRE_DWELL_MS, ROW_HEIGHTS } from './reader/shared'
import { MARK_ROUTE } from './readerRoutePaths'
import { readScrollWitness, resetRetirementTraceForTests } from './retirementTrace'

const ROW = ROW_HEIGHTS.list.comfortable
const VIEWPORT = 800

const renders = vi.hoisted(() => ({ page: 0, sidebar: 0, toolbar: 0, actionBar: 0 }))

const fixture = vi.hoisted(() => {
  const items = Array.from({ length: 60 }, (_, i) => ({
    id: `item-${i}`,
    title: `Article ${i}`,
    summary: null,
    url: null,
    publishedAt: '2026-03-01T00:00:00.000Z',
    createdAt: '2026-03-01T00:00:00.000Z',
    feedId: 'feed-1',
    feedTitle: 'Outlet',
  }))
  const folders = [
    {
      folderId: null,
      folderName: '',
      folderUnread: 60,
      feeds: [{ feedId: 'feed-1', subscriptionId: 'sub-1', feedTitle: 'Outlet', feedUrl: 'https://outlet.invalid/f', unreadCount: 60 }],
    },
    {
      folderId: 'folder-2',
      folderName: 'Second',
      folderUnread: 0,
      feeds: [{ feedId: 'feed-2', subscriptionId: 'sub-2', feedTitle: 'Second Outlet', feedUrl: 'https://second.invalid/f', unreadCount: 0 }],
    },
    {
      folderId: 'folder-3',
      folderName: 'Third',
      folderUnread: 0,
      feeds: [{ feedId: 'feed-3', subscriptionId: 'sub-3', feedTitle: 'Quiet Outlet', feedUrl: 'https://quiet.invalid/f', unreadCount: 0 }],
    },
  ]
  const unread = { items, folders, totalUnread: 60, cursor: null, windowFloor: null }
  return {
    unread,
    loader: {
      themeOverride: 'light',
      layout: 'list',
      density: 'comfortable',
      defaultMode: 'river',
      unread,
      allFolders: [],
      scope: { feed: null, folder: null },
      cursor: null,
      windowFloor: null,
    },
  }
})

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
  useNewItemsProbe: () => {
    renders.page += 1
    return { hasNew: false, outcome: null, outcomeJobId: null }
  },
}))
vi.mock('../../lib/authClient', () => ({
  authClient: { passkey: { listUserPasskeys: () => Promise.resolve({ data: [{ id: 'pk' }] }) } },
}))
vi.mock('./reader/ReaderSidebar', async () => {
  const { useSidebar } = await import('@/components/ui/sidebar')
  return {
    ReaderSidebar: ({
      onSelectSharedView,
      onSelectScope,
    }: {
      onSelectSharedView: (view: string) => void
      onSelectScope: (scope: { feed: string | null; folder: string | null }) => void
    }) => {
      useSidebar()
      renders.sidebar += 1
      return (
        <>
          <button type="button" onClick={() => onSelectSharedView('outbox')}>
            Outbox
          </button>
          <button type="button" onClick={() => onSelectScope({ feed: null, folder: null })}>
            All feeds
          </button>
          <button type="button" onClick={() => onSelectScope({ feed: 'feed-2', folder: null })}>
            Feed 2
          </button>
          <button type="button" onClick={() => onSelectScope({ feed: null, folder: 'folder-2' })}>
            Folder 2
          </button>
          <button type="button" onClick={() => onSelectScope({ feed: null, folder: 'folder-3' })}>
            Empty folder
          </button>
          <button type="button" onClick={() => onSelectScope({ feed: 'feed-3', folder: null })}>
            Slow feed
          </button>
        </>
      )
    },
  }
})
vi.mock('./reader/ReaderToolbar', () => ({
  ReaderToolbar: () => {
    renders.toolbar += 1
    return null
  },
}))
vi.mock('./reader/ReaderActionBar', () => ({
  ReaderActionBar: () => {
    renders.actionBar += 1
    return null
  },
}))

type ObservedInstance = {
  callback: IntersectionObserverCallback
  disconnected: boolean
  observedAfterDisconnect: number
}
let observers: ObservedInstance[] = []
let reportIntersection: IntersectionObserverCallback = () => {}
class ManualIntersectionObserver {
  private readonly record: ObservedInstance
  constructor(callback: IntersectionObserverCallback) {
    reportIntersection = callback
    this.record = { callback, disconnected: false, observedAfterDisconnect: 0 }
    observers.push(this.record)
  }
  observe() {
    if (this.record.disconnected) this.record.observedAfterDisconnect += 1
  }
  unobserve() {}
  disconnect() {
    this.record.disconnected = true
  }
}

const answers: Record<string, unknown> = {
  '/api/users/me': { user: { id: 'u1', theme: 'light', defaultMode: 'river', layout: 'list', density: 'comfortable' } },
  '/app-reader/unread': fixture.unread,
  '/app-reader/outbox': { saves: [] },
  '/api/folders': { docs: [] },
}

const list = () => {
  const el = document.querySelector<HTMLElement>('[data-testid="unread-list"]')
  if (!el) throw new Error('the unread list is not mounted')
  return el
}
const row = (index: number) => document.querySelector<HTMLElement>(`[data-item-id="item-${index}"]`)
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

/** Give the mounted container a browser's scroll behaviour. */
const installScroller = (el: HTMLElement) => {
  let position = el.scrollTop
  const clamp = (value: number) => {
    const content = Number.parseFloat((el.firstElementChild as HTMLElement).style.height)
    return Math.max(0, Math.min(value, content - VIEWPORT))
  }
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => clamp(position),
    set: (value: number) => {
      const next = clamp(value)
      if (next === position) return
      position = next
      requestAnimationFrame(() => el.dispatchEvent(new Event('scroll')))
    },
  })
}

const mountReader = async () => {
  const { Route } = await import('./reader')
  const ReaderPage = (Route as unknown as { options: { component: React.ComponentType } }).options.component
  renderDom(<ReaderPage />, 1280)
  await advance(100)
  installScroller(list())
}

/** Scroll to `top`, and report each of the first `count` rows as it comes on screen and as it is passed. */
const readPast = async (count: number, top: number) => {
  const entry = (index: number, isIntersecting: boolean) =>
    ({
      target: { dataset: { itemId: `item-${index}` } },
      isIntersecting,
      rootBounds: { top: 0 },
      boundingClientRect: { bottom: isIntersecting ? ROW : -1 },
    }) as unknown as IntersectionObserverEntry
  await act(async () => {
    for (let i = 0; i < count; i += 1) {
      list().scrollTop = i * ROW
      reportIntersection([entry(i, true)], null as never)
      list().scrollTop = (i + 1) * ROW + 1
      reportIntersection([entry(i, false)], null as never)
    }
    list().scrollTop = top
  })
  await advance(50)
}

beforeEach(() => {
  observers = []
  for (const item of fixture.unread.items) item.feedId = 'feed-1'
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'],
  })
  vi.stubGlobal('IntersectionObserver', ManualIntersectionObserver)
  vi.stubGlobal('fetch', (input: string) => {
    const raw = String(input)
    if (raw.startsWith('/app-reader/unread?feed=feed-2') || raw.startsWith('/app-reader/unread?folder=folder-2')) {
      const feed2Items = Array.from({ length: 40 }, (_, i) => ({
        id: `feed2-item-${i}`,
        title: `Feed 2 Article ${i}`,
        summary: null,
        url: null,
        publishedAt: '2026-03-02T00:00:00.000Z',
        createdAt: '2026-03-02T00:00:00.000Z',
        feedId: 'feed-2',
        feedTitle: 'Second Outlet',
      }))
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true, scoped: true, items: feed2Items, cursor: null, windowFloor: null }), {
          status: 200,
        }),
      )
    }
    if (raw.startsWith('/app-reader/unread?feed=feed-3')) return new Promise(() => {})
    if (raw.startsWith('/app-reader/unread?folder=folder-3')) {
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true, scoped: true, items: [], cursor: null, windowFloor: null }), { status: 200 }),
      )
    }
    const path = raw.split('?')[0]
    return Promise.resolve(new Response(JSON.stringify(answers[path] ?? { ok: true }), { status: 200 }))
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(VIEWPORT)
})

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo')
  window.localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('a retirement burst above the viewport', () => {
  // 17 is the burst from the device trace, and 7 is the smallest one past the
  // overscan of 6. Three is the size that always worked.
  it.each([3, 7, 17])('keeps every visible row mounted while %i rows retire', async (burst) => {
    await mountReader()
    const top = burst * ROW + 20
    await readPast(burst, top)

    const visible = Array.from({ length: Math.floor(VIEWPORT / ROW) }, (_, i) => burst + i)
    const nodes = visible.map((index) => row(index))
    expect(nodes.every(Boolean)).toBe(true)

    const removed = new Set<Node>()
    const watcher = new MutationObserver((records) => {
      for (const record of records) record.removedNodes.forEach((node) => removed.add(node))
    })
    watcher.observe(list(), { childList: true, subtree: true })
    await advance(READ_RETIRE_DWELL_MS + 6_000)
    watcher.disconnect()

    // The burst really left, and the position was really compensated.
    expect(list().scrollTop).toBe(20)
    expect(row(0)).toBeNull()
    // The same nodes, never detached in between.
    expect(visible.filter((_, i) => removed.has(nodes[i] as Node))).toEqual([])
    expect(visible.filter((index, i) => row(index) !== nodes[i])).toEqual([])
  })
})

describe('what a moving list renders', () => {
  const reset = () => Object.assign(renders, { page: 0, sidebar: 0, toolbar: 0, actionBar: 0 })

  it('does not render the page for a scroll frame', async () => {
    await mountReader()
    reset()
    for (let i = 1; i <= 20; i += 1) {
      list().scrollTop += ROW
      await advance(16)
    }
    // The rows really did move on.
    expect(row(0)).toBeNull()
    expect(row(22)).not.toBeNull()
    expect(renders).toEqual({ page: 0, sidebar: 0, toolbar: 0, actionBar: 0 })
  })

  it('renders the page and not its chrome for a retirement burst', async () => {
    await mountReader()
    await readPast(17, 17 * ROW + 20)
    reset()
    await advance(READ_RETIRE_DWELL_MS + 6_000)

    expect(row(0)).toBeNull()
    // The pin: the burst did commit through the page, so the zeros mean something.
    expect(renders.page).toBeGreaterThan(0)
    expect(renders).toMatchObject({ sidebar: 0, toolbar: 0, actionBar: 0 })
  })
})

describe('leaving the list and coming back', () => {
  it('returns to the row the reader left', async () => {
    HTMLElement.prototype.scrollTo = function scrollTo(this: HTMLElement, options?: unknown) {
      this.scrollTop = (options as { top: number }).top
    }
    await mountReader()
    list().scrollTop = 30 * ROW
    await advance(50)

    fireEvent.click(screen.getByRole('button', { name: 'Outbox' }))
    await advance(50)
    expect(document.querySelector('[data-testid="unread-list"]')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /unread/i }))
    await advance(50)
    expect(list().scrollTop).toBe(30 * ROW)
    expect(row(30)).not.toBeNull()
    expect(row(0)).toBeNull()
  })

  it('starts at the top when switching to a different feed scope after scrolling down', async () => {
    HTMLElement.prototype.scrollTo = function scrollTo(this: HTMLElement, options?: unknown) {
      this.scrollTop = (options as { top: number }).top
    }
    await mountReader()
    list().scrollTop = 30 * ROW
    await advance(50)

    fireEvent.click(screen.getByRole('button', { name: 'Feed 2' }))
    await advance(50)

    expect(list().scrollTop).toBe(0)
    expect(document.querySelector('[data-item-id="feed2-item-0"]')).not.toBeNull()
  })

  describe('when the river already holds rows of both feeds', () => {
    const click = async (name: string) => {
      const before = document.querySelector('[data-testid="unread-list"]')
      fireEvent.click(screen.getByRole('button', { name }))
      await advance(100)
      const after = document.querySelector<HTMLElement>('[data-testid="unread-list"]')
      if (after && after !== before) installScroller(after)
    }
    const scrollDown = async () => {
      list().scrollTop = 15 * ROW
      await advance(50)
      expect(list().scrollTop).toBe(15 * ROW)
    }

    beforeEach(async () => {
      HTMLElement.prototype.scrollTo = function scrollTo(this: HTMLElement, options?: unknown) {
        this.scrollTop = (options as { top: number }).top
      }
      fixture.unread.items.forEach((item, i) => {
        item.feedId = i % 2 ? 'feed-2' : 'feed-1'
      })
      await mountReader()
    })

    it.each(['Feed 2', 'Folder 2'])('starts at the top going from All to %s', async (target) => {
      await scrollDown()
      await click(target)
      expect(list().scrollTop).toBe(0)
      expect(document.querySelector('[data-item-id="feed2-item-0"]')).not.toBeNull()
    })

    it('starts at the top going from a feed back to All', async () => {
      await click('Feed 2')
      await scrollDown()
      await click('All feeds')
      expect(list().scrollTop).toBe(0)
      expect(row(0)).not.toBeNull()
    })

    it('starts at the top on returning to a feed that was left part-way down', async () => {
      await click('Feed 2')
      await scrollDown()
      await click('All feeds')
      await click('Feed 2')
      expect(list().scrollTop).toBe(0)
    })

    it.each([
      ['a folder with nothing unread', 'Empty folder'],
      ['a feed that has not loaded yet', 'Slow feed'],
    ])('starts at the top on returning by way of %s', async (_name, between) => {
      await scrollDown()
      await click(between)
      expect(document.querySelector('[data-testid="unread-list"]')).toBeNull()
      await click('All feeds')
      expect(list().scrollTop).toBe(0)
    })

    it('starts at the top on picking a feed from the Outbox', async () => {
      await scrollDown()
      await click('Outbox')
      await click('Feed 2')
      expect(list().scrollTop).toBe(0)
    })

    it('keeps the retirement trace watching the list that is on screen', async () => {
      cleanup()
      resetRetirementTraceForTests(true)
      try {
        await mountReader()
        await click('Feed 2')
        await scrollDown()
        expect(readScrollWitness()?.lastScrollTop).toBe(15 * ROW)
      } finally {
        cleanup()
        resetRetirementTraceForTests(null)
      }
    })
  })

  it('never re-activates a disconnected observer or lets a stale callback wipe auto-mark visibility', async () => {
    const markIds: string[] = []
    const origFetch = globalThis.fetch
    vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
      if (String(input).startsWith(MARK_ROUTE)) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { itemId?: string }
        if (body.itemId) markIds.push(body.itemId)
      }
      return origFetch(input, init)
    })

    await mountReader()
    const beforeSwitch = observers.at(-1)
    expect(beforeSwitch).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Feed 2' }))
    await advance(50)

    const afterSwitch = observers.at(-1)
    expect(afterSwitch).toBeDefined()
    expect(afterSwitch).not.toBe(beforeSwitch)
    // Switching feeds unmounts the list and disconnects the previous observer;
    // mounting the new feed's rows before the effect runs must not re-observe
    // on the disconnected observer (which would fire isIntersecting:false from
    // the detached root and wipe seenBottomRef).
    expect(beforeSwitch!.observedAfterDisconnect).toBe(0)

    const entry = (isIntersecting: boolean, bottom: number) =>
      ({
        target: { dataset: { itemId: 'feed2-item-0' } },
        isIntersecting,
        rootBounds: { top: 0 },
        boundingClientRect: { bottom },
      }) as unknown as IntersectionObserverEntry

    await act(async () => {
      // Live observer marks row visible, then a stale callback from the
      // previous observer fires non-intersecting before the user scrolls past.
      afterSwitch!.callback([entry(true, ROW)], null as never)
      beforeSwitch!.callback([entry(false, 0)], null as never)
      list().scrollTop = ROW + 1
      afterSwitch!.callback([entry(false, -1)], null as never)
    })
    await advance(50)

    expect(markIds).toContain('feed2-item-0')
  })
})

describe('a wheel moving the list', () => {
  it('holds the retirement pass, and releases it when the wheel stops', async () => {
    await mountReader()
    await readPast(9, 9 * ROW + 20)
    await advance(READ_RETIRE_DWELL_MS - 2_000)

    // Momentum: a wheel event and a small move every frame, across the instant
    // the dwell expires and for about three seconds after it. The visible range
    // moves on several times in that window, and each time asks for a pass.
    for (let i = 0; i < 300; i += 1) {
      list().dispatchEvent(new Event('wheel'))
      list().scrollTop += 1
      await advance(16)
    }
    const moving = list().scrollTop
    expect(moving).toBe(9 * ROW + 20 + 300)

    // The next periodic tick is more than a second away, so only the pass the
    // pause owes can be what retires these rows here.
    await advance(400)
    expect(list().scrollTop).toBe(moving - 9 * ROW)
  })
})
