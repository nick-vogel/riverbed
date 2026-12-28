// @vitest-environment jsdom

import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { renderDom } from '../../test/renderDom'
import { Route } from './reader'

// The auth client keeps the `fetch` it finds at import time, so the stand-in has to
// be there first.
vi.hoisted(() => {
  globalThis.fetch = async () => Response.json({ user: { id: 'u1', email: 'reader@riverbed.test', role: 'reader' } })
})

const FOLDER = { id: 'folder-x', name: 'Folder X' }

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const path = new URL(input instanceof Request ? input.url : String(input), 'http://localhost').pathname
    if (path === '/api/users/me') return Response.json({ user: { id: 'u1', email: 'reader@riverbed.test', role: 'reader' } })
    if (path === '/api/folders') return Response.json({ docs: [FOLDER] })
    return Response.json({ ok: true, docs: [], items: [], folders: [], totalUnread: 0 })
  })
  vi.spyOn(Route, 'useNavigate').mockReturnValue((async () => {}) as never)
  vi.spyOn(Route, 'useLoaderData').mockReturnValue({
    themeOverride: null, layout: null, density: null, defaultMode: null, unread: null,
    allFolders: [FOLDER], scope: { feed: null, folder: FOLDER.id }, cursor: null, windowFloor: null,
  } as never)
  const ReaderPage = Route.options.component!
  renderDom(<ReaderPage />, 1280)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

const offeredFolder = async () => {
  fireEvent.click(screen.getByTestId('add-feed-button'))
  const picker = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Add to folder' })
  return picker.selectedOptions[0]!.text
}

it('offers the open folder', async () => {
  await screen.findByTestId('manage-feeds-link')
  expect(await offeredFolder()).toBe('Folder X')
})

it('offers no folder while another view is showing over it', async () => {
  fireEvent.click(await screen.findByTestId('manage-feeds-link'))
  await waitFor(() => expect(screen.getByTestId('manage-feeds-link').getAttribute('aria-pressed')).toBe('true'))
  expect(await offeredFolder()).toBe('Top level (no folder)')
})
