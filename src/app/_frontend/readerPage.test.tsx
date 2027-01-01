// @vitest-environment jsdom
//
// The real `/reader` page, driven with the keyboard, the pointer and answers from
// the server that come late or fail (riverbed#53). Only the router, the new-items
// probe and the passkey client are stand-ins.
//
// WHAT THIS CANNOT OBSERVE. `fetch` is a stub, so nothing here says what the real
// routes answer: `scripts/gate-mark-all.mjs`, `scripts/gate-article.mjs` and
// `scripts/gate-feeds-add.mjs` run them against a real Mongo.

import type React from 'react'
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { UNGROUPED_FOLDER } from '../../lib/ungroupedFolder'
import { renderDom } from '../../test/renderDom'
import { ROW_HEIGHTS } from './reader/shared'
import { MARK_ROUTE } from './readerRoutePaths'

const FEED = 'feed-1'
const COUNT = 3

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

const unreadItems = () =>
  Array.from({ length: COUNT }, (_, i) => ({
    id: `item-${i}`,
    title: `Article ${i}`,
    summary: null,
    url: `https://outlet.invalid/${i}`,
    publishedAt: '2026-03-01T00:00:00.000Z',
    createdAt: '2026-03-01T00:00:00.000Z',
    feedId: FEED,
    feedTitle: 'Outlet',
  }))
const unreadTree = () => [
  {
    folderId: null,
    folderName: '',
    folderUnread: COUNT,
    feeds: [{ feedId: FEED, subscriptionId: 'sub-1', feedTitle: 'Outlet', feedUrl: 'https://outlet.invalid/f', unreadCount: COUNT }],
  },
]
const unreadPage = () => ({ items: unreadItems(), folders: unreadTree(), totalUnread: COUNT, cursor: null, windowFloor: null })
/** `/app-reader/unread` as the route answers it: a scoped read carries no counts. */
const unreadAnswer = (url: URL) => (url.search ? { items: unreadItems(), cursor: null, windowFloor: null } : unreadPage())

type Handler = (url: URL, init?: RequestInit) => Response | Promise<Response>
let routes: Record<string, Handler>
let requests: string[]

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

/** Press a key on whatever has focus. True when the page left it to the browser. */
const press = async (key: string, init: KeyboardEventInit = {}) => {
  const left = fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init })
  await advance(50)
  return left
}
const click = async (el: HTMLElement) => {
  fireEvent.click(el)
  await advance(50)
}

const mountReader = async (
  scope: { feed: string | null; folder: string | null } = { feed: null, folder: null },
  loader: Record<string, unknown> = {},
) => {
  fixture.loader = {
    themeOverride: 'light',
    layout: 'list',
    density: 'comfortable',
    defaultMode: 'triage',
    unread: unreadPage(),
    allFolders: [],
    scope,
    cursor: null,
    windowFloor: null,
    ...loader,
  }
  const { Route } = await import('./reader')
  const ReaderPage = (Route as unknown as { options: { component: React.ComponentType } }).options.component
  renderDom(<ReaderPage />, 1280)
  await advance(100)
}

const rows = () => screen.queryAllByTestId('unread-item').map((el) => el.dataset.itemId)
const notices = () =>
  [...document.querySelectorAll('[data-sonner-toast]:not([data-removed="true"])')].map((el) => el.querySelector('[data-title]')?.textContent)
const selected = () => screen.queryAllByTestId('unread-item').find((el) => el.getAttribute('aria-selected') === 'true')?.dataset.itemId
const sheet = () => screen.queryByTestId('article-sheet')
const openId = () => sheet()?.dataset.itemId ?? null

beforeEach(() => {
  requests = []
  routes = {
    '/api/users/me': () =>
      Response.json({ user: { id: 'u1', theme: 'light', defaultMode: 'triage', layout: 'list', density: 'comfortable' } }),
    '/app-reader/unread': (url) => Response.json(unreadAnswer(url)),
    '/app-reader/outbox': () => Response.json({ saves: [] }),
    '/api/folders': () => Response.json({ docs: [] }),
  }
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'],
  })
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    requests.push(url.pathname + url.search)
    return (routes[url.pathname] ?? (() => Response.json({ ok: true })))(url, init)
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(800)
  // jsdom has none of these three.
  HTMLElement.prototype.setPointerCapture = () => {}
  HTMLElement.prototype.scrollIntoView = () => {}
  HTMLElement.prototype.scrollTo = () => {}
})

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(HTMLElement.prototype, 'setPointerCapture')
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo')
  window.localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('an article answer that arrives late', () => {
  type Held = { answer: (html: string) => Promise<void>; fail: () => Promise<void> }
  /** Every open request, in order, answered by the test. */
  const holdArticles = () => {
    const held: Held[] = []
    for (const { id } of unreadItems()) {
      routes[`/app-items/${id}/open`] = () =>
        new Promise<Response>((resolve, reject) => {
          held.push({
            answer: async (html) => {
              resolve(Response.json({ status: 'ok', html }))
              await advance(50)
            },
            fail: async () => {
              reject(new TypeError('Failed to fetch'))
              await advance(50)
            },
          })
        })
    }
    return held
  }
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('is not shown under the article that is open now', async () => {
    const held = holdArticles()
    await mountReader()
    await press('j')
    await press('Enter')
    await press('ArrowRight')
    expect(openId()).toBe('item-1')

    await held[1].answer('<p>second words</p>')
    await held[0].answer('<p>first words</p>')
    expect(within(sheet()!).queryByText('second words')).not.toBeNull()
    expect(within(sheet()!).queryByText('first words')).toBeNull()
  })

  it('does not end the wait of the article that is open now, by answering or by failing', async () => {
    const held = holdArticles()
    await mountReader()
    await press('j')
    await press('Enter')
    await press('ArrowRight')
    await press('ArrowRight')

    await held[0].answer('<p>first words</p>')
    expect(screen.queryByRole('status', { name: 'Loading article' })).not.toBeNull()
    await held[1].fail()
    expect(screen.queryByRole('status', { name: 'Loading article' })).not.toBeNull()
    await held[2].answer('<p>third words</p>')
    expect(within(sheet()!).queryByText('third words')).not.toBeNull()
  })

  it('does not replace the words of the same article after it was closed and opened again', async () => {
    const held = holdArticles()
    await mountReader()
    await press('j')
    await press('Enter')
    await press('Escape')
    expect(sheet()).toBeNull()
    await press('Enter')
    expect(openId()).toBe('item-0')

    await held[1].answer('<p>first words</p>')
    await held[0].fail()
    expect(within(sheet()!).queryByText('first words')).not.toBeNull()
  })
})

describe('an article that could not be extracted, with a long summary', () => {
  const NOTE = 'This is only the start of the summary. The rest did not load.'
  const START = 'The start of a long summary…'
  const WHOLE = 'The start of a long summary, and the end of it.'
  let answer: (res: Response) => Promise<void>

  const openCut = async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    routes['/app-items/item-0/open'] = () =>
      new Promise<Response>((resolve) => {
        answer = async (res) => {
          resolve(res)
          await advance(50)
        }
      })
    const items = unreadItems().map((item, i) => (i === 0 ? { ...item, url: null, summary: START, summaryCut: true } : item))
    routes['/app-reader/unread'] = () => Response.json({ ...unreadPage(), items })
    await mountReader(undefined, { unread: { ...unreadPage(), items } })
    await press('j')
    await press('Enter')
  }
  const fallback = () => screen.queryByTestId('article-fallback')?.textContent

  it('shows the whole summary from the answer, and does not call it cut', async () => {
    await openCut()
    await answer(Response.json({ ok: true, status: 'failed', summary: WHOLE }))
    expect(fallback()).toBe(WHOLE)
  })

  it.each([
    ['fails', () => new Response('<html>Error</html>', { status: 500 })],
    ['answers without a summary', () => Response.json({ ok: true, status: 'failed' })],
  ])('shows the start and says the rest did not load when the request %s', async (_name, response) => {
    await openCut()
    await answer(response())
    expect(fallback()).toBe(START + NOTE)
  })

  it('stays closed when the answer comes after the sheet was closed', async () => {
    await openCut()
    await press('Escape')
    await answer(Response.json({ ok: true, status: 'failed', summary: WHOLE }))
    expect(sheet()).toBeNull()
  })
})

describe('a shortcut key held with another key', () => {
  it.each([['Cmd', { metaKey: true }], ['Ctrl', { ctrlKey: true }], ['Alt', { altKey: true }]])(
    'is left to the browser with %s, in the list and in an open article',
    async (_name, held) => {
      await mountReader()
      // Shift is not one of them: the letters have always worked in either case.
      await press('J', { shiftKey: true })
      await press('J', { shiftKey: true })
      expect(selected()).toBe('item-1')
      requests = []
      for (const key of ['j', 'k', 'ArrowLeft', 'ArrowRight', 'm', 's', 'o', 'Enter']) {
        expect(await press(key, held), key).toBe(true)
      }
      expect(selected()).toBe('item-1')
      expect(sheet()).toBeNull()
      expect(screen.queryByTestId('why-input')).toBeNull()
      expect(requests).toEqual([])

      await press('Enter')
      requests = []
      for (const key of ['ArrowLeft', 'ArrowRight', 'm', 's']) expect(await press(key, held), key).toBe(true)
      expect(openId()).toBe('item-1')
      expect(screen.queryByTestId('why-input')).toBeNull()
      expect(requests).toEqual([])
    },
  )
})

// jsdom does not turn Enter into a click, so a key that reached the control is
// read as one nobody cancelled. A real Enter on a real button has no gate yet.
describe('Enter and the arrow keys on a focused control', () => {
  const ARROWS = ['ArrowLeft', 'ArrowRight']

  it.each([
    ['<button>Refresh</button>', []],
    ['<button><span tabindex="-1">Refresh</span></button>', []],
    ['<a href="/features">Features</a>', []],
    ['<select><option>10</option></select>', ARROWS],
    ['<div role="button" tabindex="0">Refresh</div>', []],
    ['<div role="link" tabindex="0">Features</div>', []],
    ['<div role="menu" tabindex="-1">Feed menu</div>', ARROWS],
    ['<div role="menuitem" tabindex="-1">Rename</div>', ARROWS],
    ['<div role="menuitemradio" tabindex="-1">Compact</div>', ARROWS],
    ['<div role="tab" tabindex="0">Import</div>', ARROWS],
    ['<div role="option" tabindex="-1">Folder</div>', ARROWS],
    ['<div role="listbox" tabindex="0">Folders</div>', ARROWS],
    ['<div role="combobox" tabindex="0">Folder</div>', ARROWS],
  ])('belong to the control that uses them: %s', async (markup, arrows) => {
    await mountReader()
    await press('j')
    await press('j')
    const host = document.body.appendChild(document.createElement('div'))
    host.innerHTML = markup
    const control = host.querySelector<HTMLElement>('[tabindex]') ?? (host.firstElementChild as HTMLElement)
    control.focus()
    expect(document.activeElement).toBe(control)

    for (const key of ['Enter', ...arrows]) expect(await press(key), key).toBe(true)
    host.remove()
    expect(selected()).toBe('item-1')
    expect(sheet()).toBeNull()
  })

  it('leave the selection alone on a button in an open dialog', async () => {
    await mountReader()
    await press('j')
    await click(screen.getByRole('button', { name: 'Add feed' }))
    screen.getByRole('button', { name: 'Cancel' }).focus()
    for (const key of ARROWS) expect(await press(key), key).toBe(true)
    expect(selected()).toBe('item-0')
  })

  it.each([
    [
      'a feed menu',
      '[role="menu"]',
      async () => {
        fireEvent.keyDown(screen.getByTestId('feed-row-menu-trigger'), { key: 'ArrowDown' })
        await advance(50)
      },
      [],
    ],
    [
      'the Add feed dialog',
      '[role="dialog"]',
      async () => {
        await click(screen.getByRole('button', { name: 'Add feed' }))
        screen.getByRole('dialog').focus()
      },
      ['Enter'],
    ],
  ])('do nothing to the row behind %s, and neither does a letter', async (_name, overlay, open, more) => {
    await mountReader()
    await press('j')
    await open()
    expect(document.activeElement?.closest(overlay)).not.toBeNull()
    requests = []
    for (const key of ['m', 's', 'o', 'j', 'ArrowRight', ...more]) await press(key)
    expect(requests.filter((r) => r.startsWith('/app-items/'))).toEqual([])
    expect(screen.queryByTestId('why-input')).toBeNull()
    expect(sheet()).toBeNull()
    expect(document.querySelector('[data-item-id="item-0"]')?.getAttribute('aria-selected')).toBe('true')
  })

  it.each([
    ['j', 'item-2'],
    ['k', 'item-0'],
    ['ArrowRight', 'item-2'],
    ['ArrowLeft', 'item-0'],
  ])('go back to the list as soon as %s on a button moves the selection', async (key, moved) => {
    await mountReader()
    await press('j')
    await press('j')
    screen.getByRole('button', { name: 'Mark all read' }).focus()
    expect(await press('Enter')).toBe(true)
    expect(sheet()).toBeNull()

    await press(key)
    expect(selected()).toBe(moved)
    await press('Enter')
    expect(openId()).toBe(moved)
  })
})

describe('the shortcuts in a view with no article list', () => {
  it.each(['Settings', 'Outbox', 'Manage feeds', 'Account'])(
    'do nothing in %s, and work again in Recently read',
    async (view) => {
      const [first, second] = unreadItems()
      routes['/app-reader/recently-read'] = () =>
        Response.json({ items: [first, second].map((i) => ({ ...i, readAt: '2026-03-02T00:00:00.000Z' })) })
      await mountReader()
      await press('j')
      await click(screen.getByRole('button', { name: view }))
      expect(screen.queryByTestId('unread-list')).toBeNull()
      requests = []

      for (const key of ['m', 's', 'o', 'Enter', 'j', 'ArrowRight']) expect(await press(key), key).toBe(true)
      expect(sheet()).toBeNull()
      expect(requests.filter((r) => r.startsWith('/app-items/'))).toEqual([])

      const recentlyRead = screen.getByRole('button', { name: 'Recently read' })
      await click(recentlyRead)
      recentlyRead.focus()
      await press('j')
      await press('j')
      await press('Enter')
      expect(openId()).toBe('item-1')
      await press('ArrowLeft')
      expect(openId()).toBe('item-0')
      await press('s')
      expect(screen.queryByTestId('why-input')).not.toBeNull()
    },
  )
})

describe('a Mark all read that fails', () => {
  /** Mark all read, with the request held until the test fails it. */
  const markAllThenFail = async (scope?: { feed: string | null; folder: string | null }) => {
    let answer = (_: Response) => {}
    routes['/app-items/mark-all'] = () => new Promise<Response>((resolve) => (answer = resolve))
    await mountReader(scope)
    await click(screen.getByRole('button', { name: 'Mark all read' }))
    expect(rows()).toEqual([])
    expect(notices()).toEqual(['Marked 3 items as read'])
    requests = []
    const undo = screen.getByRole('button', { name: 'Undo' })
    return { undo, fail: () => answer(Response.json({ ok: false }, { status: 500 })) }
  }
  const unreadReads = () => requests.filter((r) => r.startsWith('/app-reader/unread'))
  const ALL_ROWS = ['item-0', 'item-1', 'item-2']
  const FAILED = 'Something went wrong with Mark all read. The list now shows what is still unread.'
  const NOT_RELOADED = 'Something went wrong with Mark all read, and the list could not reload.'

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it.each([
    ['All', { feed: null, folder: null }, 1],
    ['one feed', { feed: FEED, folder: null }, 2],
  ])('says so and brings the rows and the counts back, in %s', async (_name, scope, reads) => {
    const { fail } = await markAllThenFail(scope)
    expect(screen.queryByTestId('all-unread-count')).toBeNull()

    fail()
    await advance(500)
    expect(rows()).toEqual(ALL_ROWS)
    expect(screen.getByTestId('all-unread-count').textContent).toBe('3')
    expect(notices()).toEqual([FAILED])
    expect(unreadReads()).toHaveLength(reads)
  })

  it.each(['before', 'after'])('reloads once and says it once when Undo is pressed just %s the failure', async (when) => {
    const { undo, fail } = await markAllThenFail()
    if (when === 'before') fireEvent.click(undo)
    fail()
    if (when === 'after') {
      // The answer has landed and the old notice is still on screen.
      await advance(0)
      expect(undo.isConnected).toBe(true)
      fireEvent.click(undo)
    }
    await advance(500)
    expect(rows()).toEqual(ALL_ROWS)
    expect(notices()).toEqual([FAILED])
    expect(unreadReads()).toHaveLength(1)
    expect(requests.filter((r) => r === '/app-items/mark-all')).toEqual([])
  })

  it('keeps saying so when the reload fails too, until a retry works', async () => {
    const { fail } = await markAllThenFail()
    const working = routes['/app-reader/unread']
    routes['/app-reader/unread'] = () => Response.json({}, { status: 500 })
    fail()
    await advance(60_000)
    expect(notices()).toEqual([NOT_RELOADED])

    await click(screen.getByRole('button', { name: 'Try again' }))
    await advance(500)
    expect(notices()).toEqual([NOT_RELOADED])

    routes['/app-reader/unread'] = working
    await click(screen.getByRole('button', { name: 'Try again' }))
    await advance(500)
    expect(rows()).toEqual(ALL_ROWS)
    expect(notices()).toEqual([FAILED])
  })
})

// The list read succeeds in every case here, so the page looks normal (riverbed#7).
describe('a setting changed while the current-user read has failed', () => {
  const NOT_LOADED = 'Your settings did not load, so this change was not saved. Refresh the page to try again.'
  const isOn = (testid: string) => screen.getByTestId(testid).getAttribute('aria-pressed') === 'true'
  const writes = () => requests.filter((path) => path.startsWith('/api/users/') && path !== '/api/users/me')
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    routes['/api/users/me'] = () => Response.json({}, { status: 500 })
  })

  it.each([
    ['the theme', 'reader-theme-dark'],
    ['the layout', 'layout-grid'],
    ['the density', 'density-full'],
    ['the reading mode', 'mode-river'],
  ])('says once that %s was not saved, and leaves the control and the articles as they were', async (_name, control) => {
    await mountReader()
    await click(screen.getByTestId(control))
    expect(notices()).toEqual([NOT_LOADED])
    await click(screen.getByTestId(control))
    expect(notices()).toEqual([NOT_LOADED])
    expect(isOn(control)).toBe(false)
    expect(rows()).toEqual(['item-0', 'item-1', 'item-2'])
    expect(writes()).toEqual([])
  })

  it('says nothing until a setting is changed', async () => {
    await mountReader()
    await advance(1_000)
    expect(notices()).toEqual([])
    expect(rows()).toHaveLength(COUNT)
  })

  it('says so for a change made before the read failed, once it has', async () => {
    let fail = () => {}
    routes['/api/users/me'] = () => new Promise((_resolve, reject) => (fail = () => reject(new TypeError('Failed to fetch'))))
    await mountReader()
    await click(screen.getByTestId('layout-grid'))
    expect(notices()).toEqual([])
    fail()
    await advance(50)
    expect(notices()).toEqual([NOT_LOADED])
  })

  it('does not say so for a change made before a read that succeeds', async () => {
    let succeed = () => {}
    routes['/api/users/me'] = () =>
      new Promise((resolve) => (succeed = () => resolve(Response.json({ user: { id: 'u1', layout: 'list' } }))))
    await mountReader()
    await click(screen.getByTestId('layout-grid'))
    succeed()
    await advance(50)
    expect(notices()).toEqual([])
    await click(screen.getByTestId('layout-grid'))
    expect(isOn('layout-grid')).toBe(true)
    expect(writes()).toHaveLength(1)
  })
})

describe('the notice that the list could not reload', () => {
  const NOT_RELOADED = 'Something went wrong with Mark all read, and the list could not reload.'
  const refused = () => Response.json({}, { status: 500 })

  /** Mark all read fails, and so does every list read while it reloads. */
  const failTheReload = async () => {
    const { '/app-items/mark-all': marking, '/app-reader/unread': reading } = routes
    routes['/app-items/mark-all'] = routes['/app-reader/unread'] = refused
    await click(screen.getByRole('button', { name: 'Mark all read' }))
    await advance(500)
    expect(notices()).toContain(NOT_RELOADED)
    Object.assign(routes, { '/app-items/mark-all': marking, '/app-reader/unread': reading })
  }

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('goes when Refresh brings the list and the counts', async () => {
    await mountReader()
    await failTheReload()
    await click(screen.getByTestId('refresh-scope'))
    await advance(500)
    expect(rows()).toEqual(['item-0', 'item-1', 'item-2'])
    expect(notices()).not.toContain(NOT_RELOADED)
  })

  it('goes when an Undo in one feed brings the list and the counts', async () => {
    routes['/app-items/mark-all'] = (_url, init) =>
      Response.json(String(init?.body).includes('undo') ? { restored: 3 } : { ok: true, markedIds: ['item-0', 'item-1', 'item-2'] })
    await mountReader({ feed: FEED, folder: null })
    await click(screen.getByRole('button', { name: 'Mark all read' }))
    const undo = screen.getByRole('button', { name: 'Undo' })
    await click(screen.getByTestId('feed-row-all'))
    await click(screen.getByTestId('feed-row'))
    await failTheReload()

    await click(undo)
    await advance(500)
    expect(rows()).toEqual(['item-0', 'item-1', 'item-2'])
    expect(screen.getByTestId('all-unread-count').textContent).toBe('3')
    expect(notices()).not.toContain(NOT_RELOADED)
  })
})

describe('a reload after Mark all read that another list read overtakes', () => {
  const ONE_FEED = { feed: FEED, folder: null }
  const ALL_ROWS = ['item-0', 'item-1', 'item-2']
  const FAILED = 'Something went wrong with Mark all read. The list now shows what is still unread.'
  const refused = () => Response.json({}, { status: 500 })
  const unreadReads = () => requests.filter((r) => r.startsWith('/app-reader/unread'))
  const openFeed = () => click(screen.getByTestId('feed-row'))
  const openAll = () => click(screen.getByTestId('feed-row-all'))

  /** Every list read from now on waits for the test, oldest first. */
  const holdReads = () => {
    const waiting: ((refuse: boolean) => void)[] = []
    routes['/app-reader/unread'] = (url) =>
      new Promise<Response>((resolve) => waiting.push((refuse) => resolve(refuse ? refused() : Response.json(unreadAnswer(url)))))
    return {
      waiting,
      answerAll: async () => {
        for (const answer of waiting.splice(0)) answer(false)
        await advance(50)
      },
    }
  }
  const failMarkAll = async () => {
    routes['/app-items/mark-all'] = refused
    await click(screen.getByRole('button', { name: 'Mark all read' }))
  }

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it.each([
    ['answers', false],
    ['fails', true],
  ])('reads again when the newer read failed and the overtaken one %s', async (_name, refuse) => {
    await mountReader(ONE_FEED)
    const { waiting, answerAll } = holdReads()
    await failMarkAll()
    await openAll()
    expect(waiting).toHaveLength(2)

    const [reload, newer] = waiting.splice(0)
    newer(true)
    reload(refuse)
    await advance(50)
    expect(notices()).toEqual(['Something went wrong with Mark all read. Reloading the list…'])

    await answerAll()
    expect(rows()).toEqual(ALL_ROWS)
    expect(screen.getByTestId('all-unread-count').textContent).toBe('3')
    expect(notices()).toEqual([FAILED])
  })

  it('says nothing about counts that failed after a newer read started', async () => {
    await mountReader(ONE_FEED)
    const { waiting, answerAll } = holdReads()
    await failMarkAll()
    await answerAll()
    expect(waiting).toHaveLength(1)
    const [counts] = waiting.splice(0)
    await openAll()
    counts(true)
    await advance(50)
    for (let i = 0; i < 2; i++) await answerAll()
    expect(rows()).toEqual(ALL_ROWS)
    expect(notices()).toEqual([FAILED])
  })

  it('waits for the newer reads, however many there are', async () => {
    await mountReader(ONE_FEED)
    const { waiting, answerAll } = holdReads()
    await failMarkAll()
    for (let i = 0; i < 10; i++) {
      await (i % 2 === 0 ? openAll() : openFeed())
      expect(waiting).toHaveLength(1 + Number(i === 0))
      await answerAll()
    }
    for (let i = 0; i < 2; i++) await answerAll()
    expect(rows()).toEqual(ALL_ROWS)
    expect(notices()).toEqual([FAILED])
  })

  it('leaves Refresh its own answer', async () => {
    await mountReader(ONE_FEED)
    const { waiting, answerAll } = holdReads()
    await failMarkAll()
    await click(screen.getByTestId('refresh-scope'))
    waiting.shift()!(false)
    await advance(50)
    for (let i = 0; i < 3; i++) await answerAll()
    expect(notices()).toContain('3 new items')
    expect(notices()).toContain(FAILED)
  })

  it('reads once for an Undo and once more for a failure, and answers both', async () => {
    await mountReader(ONE_FEED)
    routes['/app-items/mark-all'] = () => Response.json({ ok: true, markedIds: ALL_ROWS })
    await click(screen.getByRole('button', { name: 'Mark all read' }))
    const undo = screen.getByRole('button', { name: 'Undo' })
    await openAll()
    expect(rows()).toEqual(ALL_ROWS)

    routes['/app-items/mark-all'] = () => Response.json({ restored: 3 })
    const { answerAll } = holdReads()
    requests = []
    await click(undo)
    expect(unreadReads()).toHaveLength(1)
    await failMarkAll()
    for (let i = 0; i < 6; i++) await answerAll()
    expect(unreadReads()).toHaveLength(2)
    expect(rows()).toEqual(ALL_ROWS)
    expect(notices().sort()).toEqual(['Restored', FAILED])
  })
})

describe('Undo of Mark all read', () => {
  const markAllThenUndo = async (scope: { feed: string | null; folder: string | null }, restored: number) => {
    routes['/app-items/mark-all'] = (_url, init) =>
      Response.json(String(init?.body).includes('undo') ? { restored } : { ok: true, markedIds: ['item-0', 'item-1', 'item-2'] })
    await mountReader(scope)
    await click(screen.getByRole('button', { name: 'Mark all read' }))
    expect(rows()).toEqual([])
    expect(screen.queryByTestId('all-unread-count')).toBeNull()
    await click(screen.getByRole('button', { name: 'Undo' }))
  }

  it.each([
    ['All', { feed: null, folder: null }],
    ['one feed', { feed: FEED, folder: null }],
    ['one folder', { feed: null, folder: UNGROUPED_FOLDER }],
  ])('brings the rows and the counts back, in %s', async (_name, scope) => {
    await markAllThenUndo(scope, 3)
    expect(rows()).toEqual(['item-0', 'item-1', 'item-2'])
    expect(screen.getByTestId('all-unread-count').textContent).toBe('3')
    expect(notices()).toEqual(['Restored'])
  })

  it('asks for a refresh when the counts do not load', async () => {
    routes['/app-reader/unread'] = (url) => (url.search ? Response.json(unreadAnswer(url)) : Response.json({}, { status: 500 }))
    await markAllThenUndo({ feed: FEED, folder: null }, 3)
    expect(notices()).toEqual(['Restored. Refresh to see them.'])
  })

  it('says so when the server did not restore every item', async () => {
    await markAllThenUndo({ feed: FEED, folder: null }, 2)
    expect(notices()).toEqual(['Could not restore, try again'])
  })
})

describe('the Outbox while its tab is hidden', () => {
  const save = (over: Record<string, unknown> = {}) => ({
    id: 'save-1',
    itemId: 'item-0',
    title: 'Article 0',
    why: 'why one',
    status: 'pending',
    savedAt: new Date().toISOString(),
    feedTitle: 'Outlet',
    ...over,
  })
  let outbox: () => Response
  const reads = () => requests.filter((r) => r === '/app-reader/outbox').length
  const shown = () => screen.queryAllByTestId('outbox-item').map((el) => `${el.dataset.saveId} ${el.dataset.status}`)

  const setHidden = async (hidden: boolean) => {
    Object.defineProperty(document, 'visibilityState', { value: hidden ? 'hidden' : 'visible', configurable: true })
    Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    await advance(50)
  }
  const openOutbox = async () => {
    window.localStorage.setItem('riverbed:view', 'outbox')
    await mountReader()
    requests = []
  }

  beforeEach(() => {
    outbox = () => Response.json({ items: [save()] })
    routes['/app-reader/outbox'] = () => outbox()
  })
  afterEach(() => {
    // The page's own copies, so jsdom's answers come back from the prototype.
    Reflect.deleteProperty(document, 'visibilityState')
    Reflect.deleteProperty(document, 'hidden')
  })

  it('asks for nothing, reads at once on return, and then polls every four seconds again', async () => {
    await openOutbox()
    await advance(3_000)
    await setHidden(true)
    await advance(60_000)
    expect(reads()).toBe(0)

    outbox = () => Response.json({ items: [save({ status: 'error' }), save({ id: 'save-2' })] })
    await setHidden(false)
    expect(reads()).toBe(1)
    expect(shown()).toEqual(['save-1 error', 'save-2 pending'])
    await advance(3_900)
    expect(reads()).toBe(1)
    await advance(8_000)
    expect(reads()).toBe(3)
  })

  it('takes the failure notice down on return, and raises it for a read that fails on return', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const NOTICE = 'Could not refresh the outbox. The list may be out of date.'
    const answers = outbox
    await openOutbox()
    outbox = () => new Response(null, { status: 500 })
    await advance(4_000)
    expect(notices()).toEqual([NOTICE])
    await setHidden(true)
    outbox = answers
    await advance(60_000)
    expect(notices()).toEqual([NOTICE])
    await setHidden(false)
    expect(notices()).toEqual([])

    await setHidden(true)
    outbox = () => new Response(null, { status: 500 })
    await setHidden(false)
    expect(notices()).toEqual([NOTICE])
  })

  it('starts the poll of a tab that opened hidden when it is first shown', async () => {
    await setHidden(true)
    await openOutbox()
    await advance(60_000)
    expect(reads()).toBe(0)
    await setHidden(false)
    expect(reads()).toBe(1)
    await advance(8_000)
    expect(reads()).toBe(3)
  })

  it('still reads after a retry that ends while the tab is hidden, and only once', async () => {
    outbox = () => Response.json({ items: [save({ status: 'error' })] })
    let finish = () => {}
    routes['/api/saves/save-1'] = () => new Promise((resolve) => (finish = () => resolve(Response.json({ ok: true }))))
    await openOutbox()
    await click(screen.getByTestId('outbox-retry'))
    expect(shown()).toEqual(['save-1 syncing'])
    await setHidden(true)
    outbox = () => Response.json({ items: [save()] })
    finish()
    await advance(60_000)
    expect(reads()).toBe(1)
    expect(shown()).toEqual(['save-1 pending'])
  })

  it('stops for good in another view, also after the tab comes back', async () => {
    await openOutbox()
    await setHidden(true)
    await setHidden(false)
    expect(reads()).toBe(1)
    await click(screen.getByRole('button', { name: 'Settings' }))
    expect(screen.queryByTestId('outbox-list')).toBeNull()
    requests = []
    await setHidden(true)
    await setHidden(false)
    await advance(8_000)
    expect(reads()).toBe(0)
  })
})

describe('Try again on a failed add', () => {
  it('leaves the open Add feed dialog open, with the address in it', async () => {
    const address = 'https://down.invalid/feed'
    const addressField = () => screen.queryByRole<HTMLInputElement>('textbox', { name: 'Feed or site URL' })
    let answerFolder = (_: Response) => {}
    routes['/api/folders'] = (_url, init) =>
      init?.method === 'POST' ? new Promise<Response>((resolve) => (answerFolder = resolve)) : Response.json({ docs: [] })
    routes['/app-feeds/add'] = () => Response.json({ ok: false, error: 'That site is down.' }, { status: 503 })
    await mountReader()

    // The import tab is showing when the add fails, so the dialog is still open.
    await click(screen.getByRole('button', { name: 'Add feed' }))
    fireEvent.change(addressField()!, { target: { value: address } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Add to folder' }), { target: { value: '__new__' } })
    fireEvent.change(screen.getByPlaceholderText('New folder name'), { target: { value: 'News' } })
    await click(screen.getByRole('button', { name: 'Subscribe' }))
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Import OPML' }), { button: 0 })
    await advance(50)
    answerFolder(Response.json({ doc: { id: 'folder-1' } }, { status: 201 }))
    await advance(50)
    expect(notices()).toEqual(['That site is down.'])
    expect(screen.queryByRole('dialog')).not.toBeNull()

    // A press outside the dialog, as a pointer makes it. The notice is hidden from
    // the accessibility tree while the dialog is open, so it is found by its text.
    const retry = screen.getByText('Try again')
    fireEvent.pointerDown(retry, { button: 0 })
    fireEvent.pointerUp(retry, { button: 0 })
    await click(retry)
    await advance(500)
    expect(addressField()?.value).toBe(address)
    expect(notices()).toEqual([])
  })
})

// The browser half (real geometry, and WebKit reporting before the page's effects
// run) is not observable here: `docs/reviews/riverbed-53/repro/adversarial-live.mjs`
// drives it in Chromium and WebKit, and `scripts/gate-mode.mjs` the plain scroll.
// `repro/shape-live.mjs` there does the same for the page changing shape.
describe('River and a list that moves by itself', () => {
  const CARD = ROW_HEIGHTS.list.comfortable
  const SCREEN = CARD * 3
  const TOTAL = 12
  let columns: number
  /** Pixels added above every card from this one on. */
  let grown: { from: number; by: number }
  let resizes: Set<(entries: unknown[]) => void>
  let unread: number[]
  let marked: string[]
  let observers: Set<ScrollingObserver>

  const scrolled = () => screen.getByTestId('unread-list').scrollTop
  const topOf = (el: Element) => {
    const at = screen.queryAllByTestId('unread-item').indexOf(el as HTMLElement)
    return Math.floor(at / columns) * CARD + (at >= grown.from ? grown.by : 0) - scrolled()
  }

  /** Reports a change of visibility, and the first look at a card, as a browser does. */
  class ScrollingObserver {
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
    /** What a browser has seen and not told the page yet. */
    private waiting: unknown[] = []
    takeRecords() {
      return this.waiting.splice(0) as IntersectionObserverEntry[]
    }
    see() {
      const entries = [...this.seen].flatMap(([target, before]) => {
        const top = topOf(target)
        const isIntersecting = top + CARD >= 0 && top <= SCREEN
        if (isIntersecting === before) return []
        this.seen.set(target, isIntersecting)
        return [{ target, isIntersecting, rootBounds: { top: 0 }, boundingClientRect: { bottom: top + CARD } }]
      })
      this.waiting.push(...entries)
    }
    look() {
      this.see()
      const entries = this.takeRecords()
      if (entries.length > 0) this.report(entries, this as never)
    }
  }
  const look = async () => {
    act(() => observers.forEach((o) => o.look()))
    await advance(50)
  }
  const setScroll = (top: number) => {
    screen.getByTestId('unread-list').scrollTop = top
  }
  const scrollTo = async (top: number) => {
    setScroll(top)
    await look()
  }
  const scrollBy = (by: number) => scrollTo(scrolled() + by)
  /** One frame in which the page changes shape: a browser reports sizes first, then visibility. */
  const reshape = async (change: () => void) => {
    change()
    act(() => resizes.forEach((report) => report([])))
    await look()
  }
  /** Always `TOTAL` rows, as All answers above its cap of 500. */
  const page = () => ({
    ...unreadPage(),
    items: unread.slice(0, TOTAL).map((n) => ({ ...unreadItems()[0], id: `item-${n}`, title: `Article ${n}` })),
    totalUnread: unread.length,
  })
  const mountRiver = async (layout: 'grid' | 'list', defaultMode: 'river' | 'triage') => {
    const user = { id: 'u1', theme: 'light', defaultMode, layout, density: 'comfortable' }
    routes['/api/users/me'] = () => Response.json({ user })
    await mountReader(undefined, { layout, defaultMode, unread: page() })
    await look()
  }
  /** Each reload, and the first article on the list after it: only a refresh drops the read ones. */
  const reloads: [string, string, () => Promise<void>][] = [
    ['Refresh', 'item-2', () => click(screen.getByTestId('refresh-scope'))],
    [
      'an add that is still running',
      'item-0',
      async () => {
        routes['/app-feeds/add'] = () => Response.json({ ok: true, addId: 'pending' })
        routes['/api/feed-adds/pending'] = () => Response.json({ status: 'running' })
        await click(screen.getByRole('button', { name: 'Add feed' }))
        fireEvent.change(screen.getByRole('textbox', { name: 'Feed or site URL' }), { target: { value: 'https://new.invalid/f' } })
        await click(screen.getByRole('button', { name: 'Subscribe' }))
        await advance(2_500)
      },
    ],
  ]

  beforeEach(() => {
    columns = 1
    grown = { from: 0, by: 0 }
    marked = []
    observers = new Set()
    resizes = new Set()
    unread = Array.from({ length: TOTAL * 3 }, (_, i) => i)
    vi.stubGlobal('IntersectionObserver', ScrollingObserver)
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly report: (entries: unknown[]) => void) {}
        observe() {
          resizes.add(this.report)
        }
        unobserve() {}
        disconnect() {
          resizes.delete(this.report)
        }
      },
    )
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.dataset.testid === 'unread-list') return new DOMRect(0, 0, 600, SCREEN)
      return this.dataset.testid === 'unread-item' ? new DOMRect(0, topOf(this), 600, CARD) : new DOMRect()
    })
    routes['/app-reader/unread'] = () => Response.json(page())
    routes[MARK_ROUTE] = (_url, init) => {
      const { itemId } = JSON.parse(String(init?.body)) as { itemId: string }
      marked.push(itemId)
      unread = unread.filter((n) => `item-${n}` !== itemId)
      return Response.json({ ok: true })
    }
  })

  describe.each(['grid', 'list'] as const)('in the %s', (layout) => {
    it.each(reloads)('leaves the articles on screen unread when the list is replaced by %s', async (_name, first, reload) => {
      await mountRiver(layout, 'river')
      await scrollTo(CARD * 2 + 10)
      expect(marked).toEqual(['item-0', 'item-1'])

      await reload()
      expect(rows()[0]).toBe(first)
      await look()
      expect(marked).toEqual(['item-0', 'item-1'])
    })

    it.each(reloads)('still marks what is scrolled past right after %s', async (_name, _first, reload) => {
      await mountRiver(layout, 'river')
      await scrollTo(CARD + 10)
      expect(marked).toEqual(['item-0'])

      await reload()
      // item-1 and item-2 are on the screen, and leave it before the observer has
      // reported on the new list.
      await scrollBy(CARD * 2)
      expect(marked).toEqual(['item-0', 'item-1', 'item-2'])
    })
  })

  it('leaves an article unread that went above the screen just before a refresh', async () => {
    await mountRiver('list', 'river')
    await scrollTo(CARD * 2 + 10)
    setScroll(CARD * 3)
    await click(screen.getByTestId('refresh-scope'))
    await scrollBy(10)
    expect(marked).toEqual(['item-0', 'item-1'])
  })

  it('leaves the articles on screen unread when another column moves them up', async () => {
    await mountRiver('grid', 'river')
    await scrollTo(CARD * 2 + 10)
    await reshape(() => (columns = 2))
    expect(marked).toEqual(['item-0', 'item-1'])

    // Two to a row now, so 4 and 5 are the top row on screen.
    await scrollTo(CARD * 3 + 10)
    expect(marked).toEqual(['item-0', 'item-1', 'item-4', 'item-5'])
  })

  it('leaves an article unread that many small changes move off the screen', async () => {
    await mountRiver('grid', 'river')
    await scrollTo(CARD + 50)
    for (let by = 0; by >= -CARD; by -= 5) await reshape(() => (grown = { from: 0, by }))
    expect(marked).toEqual(['item-0'])
  })

  // The list's density does this: the rows shrink a frame before the list does.
  it('leaves an article unread that moves off the screen before the list changes size', async () => {
    await mountRiver('list', 'river')
    await scrollTo(CARD * 2 + 10)
    grown = { from: 0, by: -CARD }
    await look()
    expect(marked).toEqual(['item-0', 'item-1'])
  })

  it('marks an article scrolled past in the frame in which the page also grows', async () => {
    await mountRiver('grid', 'river')
    await scrollTo(CARD + 90)
    await reshape(() => {
      setScroll(CARD * 2 + 10)
      grown = { from: 3, by: 40 }
    })
    expect(marked).toEqual(['item-0', 'item-1'])
  })

  it('marks an article scrolled past after the page moved it up on the screen', async () => {
    await mountRiver('grid', 'river')
    await scrollTo(CARD * 2 + 10)
    await reshape(() => (grown = { from: 0, by: -50 }))
    await scrollTo(CARD * 3 + 60)
    expect(marked).toEqual(['item-0', 'item-1', 'item-2', 'item-3'])
  })

  it('marks an article whose arrival on screen was reported late, after more scrolling', async () => {
    await mountRiver('grid', 'river')
    // Item 6 comes on screen here, and the page hears of it 50 pixels later.
    setScroll(CARD * 3)
    observers.forEach((o) => o.see())
    await scrollTo(CARD * 3 + 50)
    await scrollTo(CARD * 7 + 10)
    expect(marked).toEqual(['item-0', 'item-1', 'item-2', 'item-3', 'item-4', 'item-5', 'item-6'])
  })

  it('marks the articles that came on screen and left it before the page heard of either', async () => {
    await mountRiver('grid', 'river')
    setScroll(CARD * 3)
    observers.forEach((o) => o.see())
    await scrollTo(CARD * 7 + 10)
    expect(marked).toEqual(['item-0', 'item-1', 'item-2', 'item-3', 'item-4', 'item-5', 'item-6'])
  })

  it('marks an article that the page moved back on screen for a moment, reported after it was passed', async () => {
    await mountRiver('grid', 'river')
    await scrollTo(CARD * 2 + 10)
    await reshape(() => (grown = { from: 0, by: -CARD }))
    // Item 2 is above the screen and unread. It comes back by 10 pixels.
    grown = { from: 0, by: -80 }
    act(() => resizes.forEach((report) => report([])))
    observers.forEach((o) => o.see())
    await scrollTo(CARD * 2 + 35)
    expect(marked).toEqual(['item-0', 'item-1', 'item-2'])
  })

  it('marks an article scrolled past before the page grew and not reported yet', async () => {
    await mountRiver('grid', 'river')
    setScroll(CARD * 2 + 10)
    observers.forEach((o) => o.see())
    // Both passed articles are back on screen by the time the page hears of it.
    await reshape(() => (grown = { from: 0, by: CARD * 2 }))
    expect(marked).toEqual(['item-0', 'item-1'])
  })

  it('leaves an article unread that came on screen and was moved off it before the page heard of it', async () => {
    await mountRiver('grid', 'river')
    await scrollTo(CARD * 2 + 10)
    // Item 6 touches the bottom edge, and four to a row puts it above the top one.
    setScroll(CARD * 3)
    observers.forEach((o) => o.see())
    await reshape(() => (columns = 4))
    expect(marked).toEqual(['item-0', 'item-1'])
  })

  it('marks nothing with River off, scrolled, reloaded or reshaped', async () => {
    await mountRiver('grid', 'triage')
    await scrollTo(CARD * 2 + 10)
    await click(screen.getByTestId('refresh-scope'))
    await scrollTo(CARD * 4 + 10)
    await reshape(() => (columns = 2))
    expect(marked).toEqual([])
  })
})
