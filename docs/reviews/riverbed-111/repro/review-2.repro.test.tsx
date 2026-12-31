// @vitest-environment jsdom
//
// Preserved repros for riverbed#111 pre-PR review 2 (re-check of review 1 fixes).
// Complements the Open 1–4 cases already preserved in review-1.repro.test.tsx.
// Both Finding tests below PASS on 67de42d^ (759dac3) and FAIL on HEAD (0658497).
// The Open cases came from the check of the fixes for this review and FAIL at 9f2b4be.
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
let waiting: { accept: () => Promise<void>; refuse: () => Promise<void> }[]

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
      feeds: [1, 2].map((n) => ({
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
  waiting = []
  answerMark = applyMark
  answerList = null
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
  for (const name of ['scrollTop', 'scrollTo', 'scrollIntoView', 'setPointerCapture']) {
    Reflect.deleteProperty(HTMLElement.prototype, name)
  }
  window.localStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('riverbed#111 pre-PR review 2 regression repros', () => {
  it('Finding 1 (clean-swipe variant): a swipe made while Undo loadCounts is in flight stays counted', async () => {
    await mount()
    await swipeLeft('a2')
    holdMarks()
    await undo('a2')
    await click(screen.getByTitle('Outlet 1'))
    let sendCounts = () => {}
    answerList = (url) => {
      if (url.searchParams.get('feed')) return null
      const answer = Response.json(page(null))
      return new Promise((resolve) => (sendCounts = () => resolve(answer)))
    }
    await waiting[0].accept()
    answerMark = applyMark
    answerList = null
    await swipeLeft('a4')
    sendCounts()
    await advance(50)
    expect(counts()).toEqual({ all: 35, feeds: [17, 18], header: 17 })
  })

  it('Finding 2: loadCounts from undoSwipe does not dismiss stale-list notice when scoped reload beside it failed', async () => {
    await mount()
    await click(screen.getByTitle('Outlet 1'))
    routes['/app-items/mark-all'] = () => Response.json({ ok: false }, { status: 500 })
    answerList = () => new Response('down', { status: 500 })
    await click(screen.getByTestId('mark-all-read'))
    await advance(100)
    const staleNotice = () =>
      [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].find((el) =>
        el.textContent?.includes('the list could not reload'),
      )
    expect(staleNotice()).toBeDefined()

    answerList = null
    await click(screen.getByTitle('Outlet 2'))
    expect(staleNotice()).toBeDefined()
    await swipeLeft('a1')
    holdMarks()
    await undo('a1')
    answerList = (url) => (url.searchParams.get('feed') ? new Response('down', { status: 500 }) : null)
    await click(screen.getByTestId('refresh-scope'))
    await waiting[0].accept()
    await advance(1_000)
    expect(staleNotice()).toBeDefined()
  })

  const holdLists = (held: (url: URL) => boolean) => {
    const answers: (() => Promise<void>)[] = []
    answerList = (url) => {
      if (!held(url)) return null
      const answer = Response.json(page(url.searchParams.get('feed')))
      return new Promise((resolve) =>
        answers.push(async () => {
          resolve(answer)
          await advance(50)
        }),
      )
    }
    return answers
  }
  const isCountsRead = (url: URL) => !url.searchParams.get('feed')
  const saveTheOpenArticle = async () => {
    await click(screen.getByTestId('save-top'))
    fireEvent.change(screen.getAllByTestId('why-input').at(-1)!, { target: { value: 'because' } })
    await click(screen.getAllByTestId('confirm-save').at(-1)!)
  }
  const pressM = async () => {
    fireEvent.keyDown(document.body, { key: 'm' })
    await advance(50)
  }

  it('Open 1: two Undos in one feed count right when the first counts arrive first', async () => {
    await mount()
    await swipeLeft('a2')
    await swipeLeft('a4')
    holdMarks()
    await undo('a2')
    await undo('a4')
    await click(screen.getByTitle('Outlet 1'))
    const reads = holdLists(isCountsRead)
    await waiting[0].accept()
    await waiting[1].accept()
    await reads[0]()
    await reads[1]()
    expect(counts()).toEqual({ all: 36, feeds: [18, 18], header: 18 })
  })

  it('Open 2: a swipe stays counted when the counts are read again before the server has it', async () => {
    await mount()
    await swipeLeft('a2')
    holdMarks()
    await undo('a2')
    await click(screen.getByTitle('Outlet 1'))
    const reads = holdLists(isCountsRead)
    await waiting[0].accept()
    await swipeLeft('a4')
    answerList = null
    await reads[0]()
    await waiting[1].accept()
    expect(counts()).toEqual({ all: 35, feeds: [17, 18], header: 17 })
  })

  it('Open 3: the stale-list notice goes when a Refresh overtakes the reload of an Undo and all of it arrives', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await mount()
    await click(screen.getByTitle('Outlet 1'))
    routes['/app-items/mark-all'] = () => Response.json({ ok: false }, { status: 500 })
    answerList = () => new Response('down', { status: 500 })
    await click(screen.getByTestId('mark-all-read'))
    await advance(100)
    answerList = null
    await click(screen.getByTitle('Outlet 2'))
    await swipeLeft('a1')
    holdMarks()
    await undo('a1')
    await click(screen.getByTestId('refresh-scope'))
    expect(document.body.textContent).toContain('the list could not reload')
    const reads = holdLists(() => true)
    await waiting[0].accept()
    await click(screen.getByTestId('refresh-scope'))
    for (const answer of reads) await answer()
    await advance(1_000)
    expect(document.body.textContent).not.toContain('the list could not reload')
  })

  it('Open 4: a saved article leaves the list with its sheet when the mark before the save was refused', async () => {
    routes['/app-save'] = () => {
      readOnServer.add('a2')
      return Response.json({ ok: true, save: { id: 's1' }, state: { readAt: new Date().toISOString() } })
    }
    await mount()
    await click(card('a2')!.querySelector<HTMLElement>('[data-testid="open-item"]')!)
    holdMarks()
    await pressM()
    await saveTheOpenArticle()
    await waiting[0].refuse()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    await advance(1_000)
    expect(card('a2')).toBeUndefined()
  })

  it('Open 5: a refused mark goes back to an accepted Mark unread that is newer than the save', async () => {
    let answerSave = () => {}
    routes['/app-save'] = () => {
      readOnServer.add('a2')
      const answer = Response.json({ ok: true, save: { id: 's1' }, state: { readAt: new Date().toISOString() } })
      return new Promise((resolve) => (answerSave = () => resolve(answer)))
    }
    await mount()
    await click(card('a2')!.querySelector<HTMLElement>('[data-testid="open-item"]')!)
    await saveTheOpenArticle()
    holdMarks()
    await pressM()
    await pressM()
    await waiting[0].accept()
    answerSave()
    await advance(50)
    await waiting[1].refuse()
    expect(readOnServer.has('a2')).toBe(false)
    expect(counts().all).toBe(36)
  })
})
