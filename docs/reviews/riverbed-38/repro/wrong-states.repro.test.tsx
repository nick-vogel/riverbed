// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'

import { DemoBody } from '../../../../src/app/_frontend/demo'
import { ManageFeedsPanel } from '../../../../src/app/_frontend/ManageFeedsPanel'
import { Route } from '../../../../src/app/_frontend/reader'
import { renderDom } from '../../../../src/test/renderDom'

vi.hoisted(() => {
  globalThis.fetch = async () => Response.json({ user: { id: 'u1', email: 'r@riverbed.test', role: 'reader' } })
})

const FOLDER = { id: 'folder-x', name: 'Folder X' }
const SUBS = { docs: [{ id: 's1', feed: { id: 'f1', title: 'The Verge', url: 'https://v.invalid/f' }, folder: 'folder-x' }] }
const STORY = "Apple's next chip is a bet on on-device AI"
const SECOND = 'The browser is quietly becoming an operating system'

const refused = () => Response.json({ errors: [] }, { status: 500 })
const press = (key: string) => fireEvent.keyDown(document, { key })
const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 600)))

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 900 })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 900 })
})
beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

type Read = () => Response | Promise<Response>
const servePanel = () => {
  const reads: Record<string, Read> = {
    '/api/subscriptions': () => Response.json(SUBS),
    '/api/folders': () => Response.json({ docs: [FOLDER] }),
    '/app-reader/unread': () => Response.json({ ok: true, folders: [] }),
  }
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
    init?.method ? Response.json({ doc: { id: 's1' } }) : reads[url.split('?')[0]!]!(),
  )
  return reads
}
const moveFeed = () =>
  fireEvent.change(screen.getByRole('combobox', { name: 'Move The Verge' }), { target: { value: '' } })

it('Finding 1: Add feed preselects no folder when Manage feeds is open', async () => {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const path = new URL(input instanceof Request ? input.url : String(input), 'http://localhost').pathname
    if (path === '/api/users/me') return Response.json({ user: { id: 'u1', email: 'r@riverbed.test', role: 'reader' } })
    if (path === '/api/folders') return Response.json({ docs: [FOLDER] })
    if (path === '/api/subscriptions') return Response.json(SUBS)
    return Response.json({ ok: true, docs: [], items: [], folders: [], totalUnread: 0 })
  })
  vi.spyOn(Route, 'useNavigate').mockReturnValue((async () => {}) as never)
  vi.spyOn(Route, 'useLoaderData').mockReturnValue({
    themeOverride: null, layout: null, density: null, defaultMode: null, unread: null,
    allFolders: [FOLDER], scope: { feed: null, folder: FOLDER.id }, cursor: null, windowFloor: null,
  } as never)
  const ReaderPage = Route.options.component!
  renderDom(<ReaderPage />, 1280)
  fireEvent.click(await screen.findByTestId('manage-feeds-link'))
  await waitFor(() => expect(screen.getByTestId('manage-feeds-link').getAttribute('aria-pressed')).toBe('true'))

  fireEvent.click(screen.getByTestId('add-feed-button'))
  const picker = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Add to folder' })
  expect(picker.selectedOptions[0]!.text).not.toBe('Folder X')
})

it('Finding 2: a failed reload keeps the list that is on screen', async () => {
  const reads = servePanel()
  renderDom(<ManageFeedsPanel />, 1280)
  await screen.findByText('The Verge')
  reads['/api/subscriptions'] = refused
  moveFeed()
  await settle()
  expect(screen.queryByText('The Verge')).not.toBeNull()
})

it('Finding 3: refused unread counts leave the feeds manageable', async () => {
  const reads = servePanel()
  reads['/app-reader/unread'] = refused
  renderDom(<ManageFeedsPanel />, 1280)
  await settle()
  expect(screen.queryByRole('combobox', { name: 'Move The Verge' })).not.toBeNull()
})

it('Finding 4: m in a Recently read article leaves paging alive', async () => {
  renderDom(<DemoBody />, 1280)
  await screen.findByRole('heading', { name: STORY })
  for (let i = 0; i < 3; i += 1) {
    press('j')
    press('m')
    await settle()
  }
  fireEvent.click(screen.getByTestId('nav-recently-read'))
  const rows = await screen.findAllByTestId('history-item')
  expect(rows.length).toBeGreaterThanOrEqual(3)
  fireEvent.click(rows[0]!)
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).queryAllByText(/^\d+ of \d+$/).length).toBeGreaterThan(0)
  press('m')
  await settle()
  expect(within(screen.getByRole('dialog')).queryAllByText(/^\d+ of \d+$/).length).toBeGreaterThan(0)
})

it('Finding 5: a good reload clears the error an older one left', async () => {
  const reads = servePanel()
  renderDom(<ManageFeedsPanel />, 1280)
  await screen.findByText('The Verge')
  const held: ((answer: Response) => void)[] = []
  reads['/api/subscriptions'] = () => new Promise<Response>((answer) => held.push(answer))
  moveFeed()
  await waitFor(() => expect(held).toHaveLength(1))
  moveFeed()
  await waitFor(() => expect(held).toHaveLength(2))
  held[0]!(refused())
  await settle()
  held[1]!(Response.json(SUBS))
  await settle()
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
})

it('Finding 6: paging forward in River marks the article it leaves', async () => {
  renderDom(<DemoBody />, 1280)
  fireEvent.click(await screen.findByRole('heading', { name: STORY }))
  await screen.findByRole('dialog', { name: STORY })
  press('ArrowRight')
  await screen.findByRole('dialog', { name: SECOND })
  press('ArrowLeft')
  const article = await screen.findByRole('dialog', { name: STORY })
  expect(within(article).queryAllByRole('button', { name: 'Mark unread' }).length).toBeGreaterThan(0)
})

it('Finding 7: o in Recently read opens a story from that list', async () => {
  renderDom(<DemoBody />, 1280)
  await screen.findByRole('heading', { name: STORY })
  press('j')
  press('m')
  await settle()
  fireEvent.click(screen.getByTestId('nav-recently-read'))
  const rows = await screen.findAllByTestId('history-item')
  const listed = rows.map((row) => row.querySelector('p')!.textContent)
  press('j')
  press('o')
  const dialog = await screen.findByRole('dialog')
  expect(listed).toContain(document.getElementById(dialog.getAttribute('aria-labelledby')!)!.textContent)
})
