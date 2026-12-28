// @vitest-environment jsdom

// Pre-PR review 2 of riverbed#38, finding 1. The first row fails at `e9ede57` and
// passes on the parent of `68e467d`. The second row is a control.

import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { Route } from '../../../../src/app/_frontend/reader'
import { renderDom } from '../../../../src/test/renderDom'

vi.hoisted(() => {
  globalThis.fetch = async () => Response.json({ user: { id: 'u1', email: 'reader@riverbed.test', role: 'reader' } })
})

const FOLDER = { id: 'folder-x', name: 'Folder X' }
const URL_TO_ADD = 'https://example.com/feed.xml'

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const path = new URL(input instanceof Request ? input.url : String(input), 'http://localhost').pathname
    if (path === '/api/users/me') return Response.json({ user: { id: 'u1', email: 'reader@riverbed.test', role: 'reader' } })
    if (path === '/api/folders') return Response.json({ docs: [FOLDER] })
    if (path.startsWith('/app-feeds/')) return Response.json({ ok: false, error: 'refused by the test' }, { status: 500 })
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

const picker = () => screen.findByRole<HTMLSelectElement>('combobox', { name: 'Add to folder' })

it.each([
  ['Manage feeds showing', true],
  ['the folder still open', false],
])('Review 2 finding 1: Try again on a failed add keeps its folder, with %s', async (_where, leave) => {
  const failed = vi.spyOn(toast, 'error')
  fireEvent.click(await screen.findByTestId('add-feed-button'))
  expect((await picker()).selectedOptions[0]!.text).toBe('Folder X')
  const dialog = screen.getByTestId('add-feed-dialog')
  fireEvent.change(dialog.querySelector('input')!, { target: { value: URL_TO_ADD } })
  fireEvent.click(within(dialog).getByRole('button', { name: /^(Add|Add feed|Subscribe)$/ }))
  await waitFor(() => expect(failed).toHaveBeenCalled())
  await waitFor(() => expect(screen.queryByTestId('add-feed-dialog')).toBeNull())

  if (leave) {
    fireEvent.click(screen.getByTestId('manage-feeds-link'))
    await waitFor(() => expect(screen.getByTestId('manage-feeds-link').getAttribute('aria-pressed')).toBe('true'))
  }
  const { action } = failed.mock.calls[0]![1] as unknown as { action: { onClick: () => void } }
  act(() => action.onClick())

  const reopened = await picker()
  expect(screen.getByTestId('add-feed-dialog').querySelector('input')!.value).toBe(URL_TO_ADD)
  expect(reopened.selectedOptions[0]!.text).toBe('Folder X')
})
