// @vitest-environment jsdom
//
// A refused sign-out leaves the person where they are and says so (riverbed#38).
// The auth client answers an HTTP error as `res.error` and rejects only on a
// dropped request, so both have to be handled, on both surfaces that sign out.
//
// The real auth client runs here over a stubbed `fetch`. That the server really
// ends the session is `gate-sidebar.mjs`'s logout leg.

import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderDom } from '../../test/renderDom'
import { AccountPanel } from './AccountPanel'
import { Route } from './reader'

// The auth client keeps the `fetch` it finds at import time, so the stand-in has to
// be there first. Each test sets what it does.
const net = vi.hoisted(() => {
  const state = { answer: (_input: RequestInfo | URL): Promise<Response> => Promise.reject(new Error('no answer set')) }
  globalThis.fetch = (input) => state.answer(input)
  return state
})

const HERE = 'http://localhost/reader'
const FAILED = 'Sign-out did not complete. Try again.'

/** Set per test: how the server answers `/auth/sign-out`. */
let answerSignOut: () => Promise<Response>
const page = { href: HERE, origin: 'http://localhost', pathname: '/reader', search: '', hash: '' }

const pathOf = (input: RequestInfo | URL) =>
  new URL(input instanceof Request ? input.url : String(input), 'http://localhost').pathname

beforeEach(() => {
  page.href = HERE
  // jsdom does not navigate, so the address the code asked for is read from here.
  vi.stubGlobal('location', page)
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
  net.answer = async (input) => {
    const path = pathOf(input)
    if (path === '/auth/sign-out') return answerSignOut()
    if (path === '/api/users/me') return Response.json({ user: { id: 'u1', email: 'reader@riverbed.test', role: 'reader' } })
    if (path === '/auth/passkey/list-user-passkeys') return Response.json([])
    return Response.json({ ok: true, docs: [], items: [], folders: [], totalUnread: 0 })
  }
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const surfaces = {
  'the account page': () => {
    renderDom(<AccountPanel />, 1280)
    return 'Sign out'
  },
  'the reader': () => {
    vi.spyOn(Route, 'useNavigate').mockReturnValue((async () => {}) as never)
    vi.spyOn(Route, 'useLoaderData').mockReturnValue({
      themeOverride: null, layout: null, density: null, defaultMode: null, unread: null,
      allFolders: [], scope: { feed: null, folder: null }, cursor: null, windowFloor: null,
    } as never)
    const ReaderPage = Route.options.component!
    renderDom(<ReaderPage />, 1280)
    return 'Log out'
  },
}

describe.each(Object.entries(surfaces))('signing out from %s', (_name, open) => {
  const signOut = async () => fireEvent.click(await screen.findByRole('button', { name: open() }))

  it.each([
    ['the server refuses', () => Promise.resolve(Response.json({ message: 'no' }, { status: 500 }))],
    ['the request is dropped', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('stays and says so when %s', async (_why, answer) => {
    answerSignOut = answer
    await signOut()

    expect(await screen.findByText(FAILED)).toBeTruthy()
    expect(page.href).toBe(HERE)
  })

  it('goes to the login page when it worked', async () => {
    answerSignOut = () => Promise.resolve(Response.json({ success: true }))
    await signOut()

    await waitFor(() => expect(page.href).toBe('/login'))
    expect(screen.queryByText(FAILED)).toBeNull()
  })
})
