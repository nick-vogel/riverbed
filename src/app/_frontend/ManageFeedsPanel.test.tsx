// @vitest-environment jsdom
//
// Manage feeds names a feed in words beside the reader's neutral glyph, even when
// the publisher's favicon is stored (riverbed#8).

import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderDom } from '../../test/renderDom'
import { ManageFeedsPanel } from './ManageFeedsPanel'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('lists a feed that has a stored favicon without drawing it', async () => {
  const feed = {
    id: 'feed-1',
    title: 'The Verge',
    url: 'https://verge.invalid/feed',
    domain: { id: 'domain-1', domain: 'verge.invalid', url: '/favicons/verge.png' },
  }
  const answers: Record<string, unknown> = {
    '/api/subscriptions': { docs: [{ id: 'sub-1', feed, folder: null }] },
    '/api/folders': { docs: [] },
    '/app-reader/unread': { ok: true, folders: [], items: [] },
  }
  vi.stubGlobal('fetch', (url: string) => Promise.resolve(Response.json(answers[url.split('?')[0]!])))

  const { container } = renderDom(<ManageFeedsPanel embedded />, 1280)

  expect(await screen.findByText('The Verge')).toBeTruthy()
  expect(container.querySelectorAll('img')).toHaveLength(0)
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
