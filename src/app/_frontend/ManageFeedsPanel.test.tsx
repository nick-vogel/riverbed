// @vitest-environment jsdom
//
// Manage feeds draws each feed's own icon, or the neutral glyph (riverbed#81).

import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderDom } from '../../test/renderDom'
import { ManageFeedsPanel } from './ManageFeedsPanel'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('draws the stored icon, and the neutral glyph for a feed with none', async () => {
  const verge = {
    id: 'feed-1',
    title: 'The Verge',
    url: 'https://verge.invalid/feed',
    domain: { id: 'domain-1', domain: 'verge.invalid', url: '/favicons/verge.png' },
  }
  const plain = { id: 'feed-2', title: 'No Icon', url: 'https://plain.invalid/feed', domain: null }
  const answers: Record<string, unknown> = {
    '/api/subscriptions': { docs: [{ id: 'sub-1', feed: verge, folder: null }, { id: 'sub-2', feed: plain, folder: null }] },
    '/api/folders': { docs: [] },
    '/app-reader/unread': { ok: true, folders: [], items: [] },
  }
  vi.stubGlobal('fetch', (url: string) => Promise.resolve(Response.json(answers[url.split('?')[0]!])))

  renderDom(<ManageFeedsPanel embedded />, 1280)

  expect(await screen.findByText('No Icon')).toBeTruthy()
  expect(screen.getAllByTestId('feed-favicon').map((icon) => icon.getAttribute('src'))).toEqual(['/favicons/verge.png'])
  expect(screen.getAllByTestId('feed-glyph')).toHaveLength(1)
})

// The list of articles is no part of this panel (riverbed#132). The stub answers as the
// route does: the counts come with the articles unless they are asked for alone.
it('reads the counts without the articles, when it opens and after an edit', async () => {
  let unread = 4
  let articlesSent = 0
  const tree = () => [{ folderId: null, folderName: '', folderUnread: unread, feeds: [{ feedId: 'feed-1', unreadCount: unread }] }]
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
    const url = new URL(input, 'http://localhost')
    if (init?.method) return Promise.resolve(Response.json({ doc: { id: 'sub-1' } }))
    if (url.pathname === '/api/folders') return Promise.resolve(Response.json({ docs: [] }))
    if (url.pathname === '/api/subscriptions') {
      const feed = { id: 'feed-1', title: 'The Verge', url: 'https://verge.invalid/feed' }
      return Promise.resolve(Response.json({ docs: [{ id: 'sub-1', feed, folder: null }] }))
    }
    if (url.searchParams.get('counts') === 'only') return Promise.resolve(Response.json({ ok: true, folders: tree(), totalUnread: unread }))
    articlesSent += unread
    return Promise.resolve(Response.json({ ok: true, folders: tree(), totalUnread: unread, items: Array(unread).fill({}) }))
  })
  renderDom(<ManageFeedsPanel />, 1280)
  expect((await screen.findByTestId('feed-unread-count')).textContent).toBe('4')

  unread = 9
  fireEvent.change(screen.getByRole('combobox', { name: 'Move The Verge' }), { target: { value: '' } })
  await waitFor(() => expect(screen.getByTestId('feed-unread-count').textContent).toBe('9'))
  expect(articlesSent).toBe(0)
})

// A read that failed is not an empty list (riverbed#38).
describe('when the feeds cannot be loaded', () => {
  const feed = { id: 'feed-1', title: 'The Verge', url: 'https://verge.invalid/feed' }
  const answers: Record<string, unknown> = {
    '/api/subscriptions': { docs: [{ id: 'sub-1', feed, folder: { id: 'folder-1' } }] },
    '/api/folders': { docs: [{ id: 'folder-1', name: 'Tech' }] },
    '/app-reader/unread': { ok: true, folders: [], items: [] },
  }
  const refuse = () => Promise.resolve(Response.json({ errors: [{ message: 'no' }] }, { status: 500 }))
  const drop = () => Promise.reject(new TypeError('Failed to fetch'))

  /** Every read works except the ones named here. Clear it to bring the server back. */
  const broken = new Map<string, () => Promise<Response>>()
  const serve = () =>
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      const path = url.split('?')[0]!
      if (init?.method) return Promise.resolve(Response.json({ doc: { id: 'sub-1' } }))
      return broken.get(path)?.() ?? Promise.resolve(Response.json(answers[path]))
    })

  afterEach(() => broken.clear())

  it.each([
    ['the feeds are refused', '/api/subscriptions', refuse],
    ['the folders are refused', '/api/folders', refuse],
    ['the request is dropped', '/api/subscriptions', drop],
  ])('says so and loads them on Try again, when %s', async (_why, path, answer) => {
    broken.set(path, answer)
    serve()
    renderDom(<ManageFeedsPanel />, 1280)

    const retry = await screen.findByRole('button', { name: 'Try again' })
    expect(screen.getByRole('status').textContent).toContain('Could not load your feeds.')
    expect(screen.queryByText(/No feeds yet/)).toBeNull()
    expect(screen.queryByText(/0 feeds/)).toBeNull()

    broken.clear()
    fireEvent.click(retry)
    expect(await screen.findByText('The Verge')).toBeTruthy()
    expect(screen.getByText('1 feed across 1 folder')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  const moveToTopLevel = () =>
    fireEvent.change(screen.getByRole('combobox', { name: 'Move The Verge' }), { target: { value: '' } })

  it.each([
    ['refused', refuse],
    ['dropped', drop],
  ])('lists the feeds without counts when the unread counts are %s', async (_how, answer) => {
    broken.set('/app-reader/unread', answer)
    serve()
    renderDom(<ManageFeedsPanel />, 1280)

    expect(await screen.findByRole('combobox', { name: 'Move The Verge' })).toBeTruthy()
    expect(screen.queryByTestId('feed-unread-count')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('shows 0 for a feed with nothing unread', async () => {
    serve()
    renderDom(<ManageFeedsPanel />, 1280)
    expect((await screen.findByTestId('feed-unread-count')).textContent).toBe('0')
  })

  it('says so and keeps the list on screen when the reload after a change fails', async () => {
    serve()
    renderDom(<ManageFeedsPanel />, 1280)
    await screen.findByText('The Verge')

    broken.set('/api/subscriptions', refuse)
    moveToTopLevel()

    const retry = await screen.findByRole('button', { name: 'Try again' })
    expect(screen.getByRole('alert').textContent).toContain('This list may be out of date.')
    expect(screen.getByText('The Verge')).toBeTruthy()
    expect(screen.queryByText(/No feeds yet/)).toBeNull()

    broken.clear()
    fireEvent.click(retry)
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(screen.getByText('The Verge')).toBeTruthy()
  })

  it.each([
    ['fails', refuse],
    ['answers with an older list', () => Promise.resolve(Response.json(answers['/api/subscriptions']))],
  ])('keeps the latest reload when an earlier one %s after it', async (_how, answerLate) => {
    serve()
    renderDom(<ManageFeedsPanel />, 1280)
    await screen.findByText('The Verge')
    const held: ((answer: Response) => void)[] = []
    broken.set('/api/subscriptions', () => new Promise((answer) => held.push(answer)))
    moveToTopLevel()
    await waitFor(() => expect(held).toHaveLength(1))
    moveToTopLevel()
    await waitFor(() => expect(held).toHaveLength(2))

    held[1]!(Response.json({ docs: [{ id: 'sub-1', feed: { ...feed, title: 'The Verge, reloaded' }, folder: null }] }))
    await screen.findByText('The Verge, reloaded')
    await act(async () => {
      held[0]!(await answerLate())
      await new Promise((done) => setTimeout(done, 50))
    })

    expect(screen.getByText('The Verge, reloaded')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })
})

// WHAT THESE CANNOT OBSERVE. The server is a stub, so nothing here says how the
// routes answer. `scripts/gate-manage-feeds.mjs` renames, moves, refreshes and
// unsubscribes against a real one.
describe('an action on a feed', () => {
  type Answer = () => Promise<Response>
  const drop: Answer = () => Promise.reject(new TypeError('Failed to fetch'))
  const badGateway: Answer = () => Promise.resolve(new Response('<html>Bad gateway</html>', { status: 502 }))
  const feedDown: Answer = () => Promise.resolve(Response.json({ ok: true, outcome: 'failed', newItems: 0 }))
  const works: Answer = () => Promise.resolve(Response.json({ ok: true, doc: { id: 'sub-1' } }))

  /** Open the panel on one feed, with this answer for every action. */
  const openWith = async (first: Answer, url = 'https://verge.invalid/feed') => {
    const server = { answer: first, requests: [] as string[] }
    const reads: Record<string, unknown> = {
      '/api/subscriptions': {
        docs: [{ id: 'sub-1', feed: { id: 'feed-1', title: 'The Verge', url }, folder: null }],
      },
      '/api/folders': { docs: [{ id: 'folder-1', name: 'Tech' }] },
      '/app-reader/unread': { ok: true, folders: [], items: [] },
    }
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      if (!init?.method) return Promise.resolve(Response.json(reads[url.split('?')[0]!]))
      server.requests.push(`${init.method} ${url} ${String(init.body ?? '')}`.trim())
      return server.answer()
    })
    renderDom(<ManageFeedsPanel />, 1280)
    await screen.findByText('The Verge')
    return server
  }

  const refreshButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Refresh The Verge' })
  const actions = {
    rename: () => {
      fireEvent.click(screen.getByRole('button', { name: 'Rename The Verge' }))
      fireEvent.change(screen.getByDisplayValue('The Verge'), { target: { value: 'Tech news' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    },
    move: () => fireEvent.change(screen.getByRole('combobox', { name: 'Move The Verge' }), { target: { value: 'folder-1' } }),
    refresh: () => fireEvent.click(refreshButton()),
    unsubscribe: () => fireEvent.click(screen.getByRole('button', { name: 'Unsubscribe' })),
  }

  it.each([
    ['move', 'dropped', drop, 'Move did not save. Try again.'],
    ['unsubscribe', 'dropped', drop, 'Unsubscribe did not complete. Try again.'],
    ['refresh', 'dropped', drop, 'Refresh did not complete.'],
    ['refresh', 'answered by a proxy error page', badGateway, 'Refresh did not complete.'],
    ['refresh', 'unable to fetch the feed', feedDown, 'Refresh did not complete.'],
  ] as const)('says so when %s is %s, and can be tried again', async (action, _how, answer, message) => {
    await openWith(answer)
    actions[action]()

    expect((await screen.findByRole('alert')).textContent).toBe(message)
    await waitFor(() => expect(refreshButton().disabled).toBe(false))
    expect(refreshButton().textContent).toBe('Refresh')
  })

  it.each([
    ['dropped', drop],
    ['refused', badGateway],
  ])('keeps the typed name in the field when a rename is %s, and closes it once saved', async (_how, answer) => {
    const server = await openWith(answer)
    actions.rename()

    expect((await screen.findByRole('alert')).textContent).toBe('Rename did not save. Try again.')
    expect(screen.getByDisplayValue('Tech news')).toBeTruthy()

    server.answer = works
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByDisplayValue('Tech news')).toBeNull())
    expect(server.requests).toEqual(Array(2).fill('PATCH /api/subscriptions/sub-1 {"title":"Tech news"}'))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  const messages = () => [...screen.queryAllByRole('alert'), ...screen.queryAllByRole('status')].map((el) => el.textContent)

  it('says only that the refresh failed when the feed is on Reddit', async () => {
    await openWith(badGateway, 'https://www.reddit.com/r/technology/.rss')
    actions.refresh()

    await screen.findByRole('alert')
    expect(messages()).toEqual(['Refresh did not complete.'])
  })

  it.each(['rename', 'move', 'refresh', 'unsubscribe'] as const)('clears an old error when %s works', async (action) => {
    const server = await openWith(drop)
    actions.move()
    await waitFor(() => expect(messages()).toEqual(['Move did not save. Try again.']))

    server.answer = works
    actions[action]()
    await waitFor(() => expect(messages()).toEqual([]))
    expect(server.requests).toHaveLength(2)
  })

  it('says a refresh came too soon without calling it an error, until the next action', async () => {
    const server = await openWith(() => Promise.resolve(Response.json({ ok: false, error: 'rate limited' }, { status: 429 })))
    actions.refresh()

    expect((await screen.findByRole('status')).textContent).toBe('This feed was checked a moment ago. Try again in a few minutes.')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(refreshButton().disabled).toBe(false)

    server.answer = works
    actions.move()
    await waitFor(() => expect(messages()).toEqual([]))
  })

  it.each([
    ['during composition', { isComposing: true }],
    // The key that ends composition can arrive after it, marked only by this code.
    ['as composition ends', { keyCode: 229 }],
  ])('leaves Enter and Escape to the input method %s', async (_when, mark) => {
    const server = await openWith(works)
    fireEvent.click(screen.getByRole('button', { name: 'Rename The Verge' }))
    const field = screen.getByDisplayValue('The Verge')
    fireEvent.change(field, { target: { value: 'にほん' } })

    fireEvent.keyDown(field, { key: 'Enter', ...mark })
    fireEvent.keyDown(field, { key: 'Escape', ...mark })
    expect(server.requests).toEqual([])
    expect(screen.getByDisplayValue('にほん')).toBeTruthy()

    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(server.requests).toEqual(['PATCH /api/subscriptions/sub-1 {"title":"にほん"}']))
  })
})

// Each change to a feed is held here until the test answers it, so two can overlap.
// WHAT THESE CANNOT OBSERVE: how the server answers a repeated request. The refusals
// are stubs. `docs/reviews/riverbed-45/repro/live-breaks.mjs` saw them on a real one.
describe('two actions that overlap', () => {
  const saved = () => Response.json({ doc: { id: 'sub-1' } })
  const refused = () => Response.json({ errors: [{ message: 'no' }] }, { status: 403 })
  const alerts = () => screen.queryAllByRole('alert').map((el) => el.textContent)

  const openTwoFeeds = async () => {
    let docs = ['One', 'Two'].map((title, i) => ({
      id: `sub-${i + 1}`,
      feed: { id: `feed-${i + 1}`, title, url: `https://feed-${i + 1}.invalid/rss` },
      folder: null,
    }))
    const reads: Record<string, () => unknown> = {
      '/api/subscriptions': () => ({ docs }),
      '/api/folders': () => ({ docs: [{ id: 'folder-1', name: 'Tech' }] }),
      '/app-reader/unread': () => ({ ok: true, folders: [], items: [] }),
    }
    const held: ((answer: Response) => void)[] = []
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      if (!init?.method) return Promise.resolve(Response.json(reads[url.split('?')[0]!]!()))
      return new Promise<Response>((answer) => held.push(answer))
    })
    renderDom(<ManageFeedsPanel />, 1280)
    await screen.findByText('One')
    const answer = (nth: number, response: Response) =>
      act(async () => {
        held[nth]?.(response)
        await new Promise((done) => setTimeout(done, 20))
      })
    return { held, answer, drop: (id: string) => (docs = docs.filter((d) => d.id !== id)) }
  }
  const move = (title: string) =>
    fireEvent.change(screen.getByRole('combobox', { name: `Move ${title}` }), { target: { value: 'folder-1' } })

  it('says nothing about an older move of the same feed that fails after a newer one saved', async () => {
    const { answer } = await openTwoFeeds()
    move('One')
    move('One')
    await answer(1, saved())
    await answer(0, refused())
    expect(alerts()).toEqual([])
  })

  it('still says a move failed when another feed was moved after it', async () => {
    const { answer } = await openTwoFeeds()
    move('One')
    move('Two')
    await answer(1, saved())
    await answer(0, refused())
    expect(alerts()).toEqual(['Move did not save. Try again.'])
  })

  const unsubscribeFirst = () => fireEvent.click(screen.getAllByRole('button', { name: 'Unsubscribe' })[0]!)

  it('sends one unsubscribe for two presses, and does not call it failed', async () => {
    const { held, answer, drop } = await openTwoFeeds()
    unsubscribeFirst()
    unsubscribeFirst()
    drop('sub-1')
    await answer(0, saved())
    await answer(1, refused())
    expect(alerts()).toEqual([])
    expect(held).toHaveLength(1)
    expect(screen.queryByText('One')).toBeNull()
  })

  it('sends the unsubscribe again when the first one failed', async () => {
    const { held, answer } = await openTwoFeeds()
    unsubscribeFirst()
    await answer(0, refused())
    expect(alerts()).toEqual(['Unsubscribe did not complete. Try again.'])
    unsubscribeFirst()
    expect(held).toHaveLength(2)
  })

  it('leaves the next rename open, with its text, when the one before it saves', async () => {
    const { answer } = await openTwoFeeds()
    fireEvent.click(screen.getByRole('button', { name: 'Rename One' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    fireEvent.click(screen.getByRole('button', { name: 'Rename Two' }))
    fireEvent.change(screen.getByDisplayValue('Two'), { target: { value: 'Second, half typed' } })
    await answer(0, saved())
    expect(screen.getByDisplayValue('Second, half typed')).toBeTruthy()
  })
})

// The stub cuts a list the way Payload does: 10 when no limit is named, all of them
// for 0. WHAT THIS CANNOT OBSERVE: that the real route answers 0 that way. No gate
// covers it. riverbed#45 checked it by hand with 205 feeds against a real Mongo.
describe('a long list', () => {
  const openWith = async (docs: Record<string, unknown[]>) => {
    vi.stubGlobal('fetch', async (url: string) => {
      const { pathname, searchParams } = new URL(url, 'http://localhost')
      const all = docs[pathname]
      if (!all) return Response.json({ ok: true, folders: [], items: [] })
      const limit = Number(searchParams.get('limit') ?? 10)
      const start = limit * (Number(searchParams.get('page') ?? 1) - 1)
      return Response.json({ docs: limit === 0 ? all : all.slice(start, start + limit), totalDocs: all.length })
    })
    renderDom(<ManageFeedsPanel />, 1280)
    await screen.findByText(/feeds? across/)
  }
  const feedIn = (n: number, folder: unknown) => ({
    id: `sub-${n}`,
    feed: { id: `feed-${n}`, title: `Feed ${n}`, url: `https://feed-${n}.invalid/rss` },
    folder,
  })
  const group = (name: string) => screen.getByText(name).parentElement!

  const upTo = <T,>(count: number, make: (n: number) => T) => Array.from({ length: count }, (_, i) => make(i + 1))

  it('lists every feed past 200', async () => {
    await openWith({ '/api/folders': [], '/api/subscriptions': upTo(201, (n) => feedIn(n, null)) })

    expect(screen.getByText('201 feeds across 0 folders')).toBeTruthy()
    expect(screen.getByText('Feed 201')).toBeTruthy()
  })

  it('lists a feed under its folder when the folder is past the 200th', async () => {
    const folders = upTo(201, (n) => ({ id: `folder-${n}`, name: `Folder ${n}` }))
    await openWith({ '/api/folders': folders, '/api/subscriptions': [feedIn(1, folders[200])] })

    expect(within(group('Folder 201 · 1')).getByText('Feed 1')).toBeTruthy()
  })

  it('lists a feed at the top level when its folder is unknown', async () => {
    await openWith({ '/api/folders': [], '/api/subscriptions': [feedIn(1, 'gone')] })

    expect(within(group('Top level · 1')).getByText('Feed 1')).toBeTruthy()
  })
})
