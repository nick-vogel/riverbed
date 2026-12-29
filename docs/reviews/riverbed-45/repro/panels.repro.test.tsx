// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { AccountPanel } from '../../../../src/app/_frontend/AccountPanel'
import { AddFeedDialog } from '../../../../src/app/_frontend/AddFeedDialog'
import { ManageFeedsPanel } from '../../../../src/app/_frontend/ManageFeedsPanel'
import { renderDom } from '../../../../src/test/renderDom'

type Handler = (path: string, method: string) => Response | Promise<Response>
const net = vi.hoisted(() => {
  const state: { answer: Handler } = { answer: () => Response.json({}) }
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : null
    const url = new URL(request ? request.url : String(input), 'http://localhost')
    return state.answer(url.pathname, init?.method ?? request?.method ?? 'GET')
  }
  return state
})

const drop = (): Promise<Response> => Promise.reject(new TypeError('Failed to fetch'))
const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 60)))
const messages = () => [...screen.queryAllByRole('alert'), ...screen.queryAllByRole('status')].map((el) => el.textContent)

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const openManage = async (url: string, action: Handler) => {
  net.answer = (path, method) => {
    if (method !== 'GET') return action(path, method)
    if (path === '/api/subscriptions') return Response.json({ docs: [{ id: 's1', feed: { id: 'f1', title: 'The Verge', url }, folder: null }] })
    if (path === '/api/folders') return Response.json({ docs: [] })
    return Response.json({ ok: true, folders: [], items: [] })
  }
  renderDom(<ManageFeedsPanel />, 1280)
  await screen.findByText('The Verge')
}

it('finding 1: a dropped rename keeps the name that was typed', async () => {
  await openManage('https://verge.invalid/f', drop)
  fireEvent.click(screen.getByRole('button', { name: 'Rename The Verge' }))
  fireEvent.change(screen.getByDisplayValue('The Verge'), { target: { value: 'My long new name' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await settle()
  expect(screen.queryByDisplayValue('My long new name')).not.toBeNull()
})

it('finding 3: a refresh that could not fetch the feed says so', async () => {
  await openManage('https://verge.invalid/f', () => Response.json({ ok: true, outcome: 'failed', newItems: 0, error: 'getaddrinfo ENOTFOUND' }))
  fireEvent.click(screen.getByRole('button', { name: 'Refresh The Verge' }))
  await settle()
  expect(messages()).toEqual(['Refresh did not complete.'])
})

const ME = { user: { id: 'u1', email: 'reader@riverbed.test', role: 'reader' } }

it('finding 2: a late list reply does not bring a removed passkey back', async () => {
  const lists: ((answer: Response) => void)[] = []
  let hold = false
  net.answer = (path) => {
    if (path.endsWith('/me')) return Response.json(ME)
    if (path === '/auth/passkey/delete-passkey') return Response.json({ status: true })
    if (hold) return new Promise((done) => lists.push(done))
    return Response.json([{ id: 'k1', name: 'Laptop' }, { id: 'k2', name: 'Phone' }])
  }
  renderDom(<AccountPanel />, 1280)
  await screen.findByText('Laptop')
  hold = true
  const removeFirst = () => fireEvent.click(within(screen.getByTestId('passkey-list')).getAllByRole('button', { name: 'Remove' }).at(-1)!)
  removeFirst()
  await waitFor(() => expect(lists).toHaveLength(1))
  fireEvent.click(within(screen.getByTestId('passkey-list')).getAllByRole('button', { name: 'Remove' })[0]!)
  await waitFor(() => expect(lists).toHaveLength(2))
  lists[1]!(Response.json([]))
  await settle()
  lists[0]!(Response.json([{ id: 'k1', name: 'Laptop' }]))
  await settle()
  expect(screen.queryByText('Laptop')).toBeNull()
})

it('finding 4: a failed refresh of a Reddit feed says one thing', async () => {
  await openManage('https://www.reddit.com/r/x/top/.rss?t=day', () => new Response('<html>', { status: 502 }))
  fireEvent.click(screen.getByRole('button', { name: 'Refresh The Verge' }))
  await settle()
  expect(messages()).toEqual(['Refresh did not complete.'])
})

it('finding 5: an account retry does not say there are no passkeys before it has read them', async () => {
  let broken = true
  net.answer = (path) => {
    if (path.endsWith('/me')) return broken ? drop() : Response.json(ME)
    return new Promise(() => {})
  }
  renderDom(<AccountPanel />, 1280)
  const retry = await screen.findByRole('button', { name: 'Try again' })
  broken = false
  fireEvent.click(retry)
  await settle()
  expect(screen.queryByText('No passkeys yet.')).toBeNull()
})

it('finding 6: an OPML import does not cancel the feed that is being added', async () => {
  let finish = (_: Response) => {}
  net.answer = () => new Promise((done) => (finish = done))
  const added: string[] = []
  let open = true
  const dialog = () => (
    <AddFeedDialog
      open={open}
      onOpenChange={(next) => {
        open = next
        view.rerender(dialog())
      }}
      folders={[]}
      onAddFeed={(url) => added.push(url)}
      onImportOpml={() => {}}
    />
  )
  const view = renderDom(dialog(), 1280)
  fireEvent.change(screen.getByLabelText('Feed or site URL'), { target: { value: 'https://wanted.example' } })
  fireEvent.change(screen.getByRole('combobox', { name: 'Add to folder' }), { target: { value: '__new__' } })
  fireEvent.change(screen.getByPlaceholderText('New folder name'), { target: { value: 'News' } })
  fireEvent.click(screen.getByRole('button', { name: 'Subscribe' }))
  fireEvent.mouseDown(screen.getByTestId('tab-opml'), { button: 0 })
  await settle()
  fireEvent.change(screen.getByTestId('opml-file'), { target: { files: [new File(['<opml/>'], 'a.opml')] } })
  await settle()
  const pressImport = screen.getByTestId<HTMLButtonElement>('opml-import')
  if (!pressImport.disabled) await act(async () => pressImport.click())
  finish(Response.json({ doc: { id: 'folder-1' } }, { status: 201 }))
  await settle()
  expect(added).toEqual(['https://wanted.example'])
})
