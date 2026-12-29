// @vitest-environment jsdom
//
// A sign-in link that no longer works sends the visitor to the sign-in page with
// an error value in the address. The page has to say what happened, in its own
// words, once (riverbed#61).
//
// WHAT THIS CANNOT OBSERVE. The auth routes are stubs here, so nothing below says
// that Better Auth sends that value to that address. No gate opens a dead link in
// a page and reads it. Check it by hand: ask for a link, open it twice in two
// private windows, and read the second one.

import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderDom } from '../../test/renderDom'
import { Route } from './login'

const Login = Route.options.component!

const EXPIRED = 'This sign-in link has expired or was already used. Enter your email to get a new one.'
const FAILED = 'This sign-in link did not work. Enter your email to get a new one.'

let sent: { path: string; body: Record<string, unknown> }[]

/** Opens the sign-in page at `address`, for a visitor who is signed in or not. */
const openLogin = async (address: string, { signedIn = false } = {}) => {
  window.history.replaceState(null, '', address)
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') sent.push({ path: url, body: JSON.parse(String(init.body)) })
    if (url === '/api/users/me') return Response.json({ user: signedIn ? { id: 'u1' } : null })
    return Response.json({ registrationOpen: true })
  })
  await act(async () => {
    renderDom(<Login />, 1280)
  })
}

beforeEach(() => {
  sent = []
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

describe('the sign-in page after a link that did not work', () => {
  it.each([
    ['INVALID_TOKEN', EXPIRED],
    ['failed_to_create_session', FAILED],
    ['<b>call 555 0100</b>', FAILED],
  ])('explains the error value %s in its own words', async (value, message) => {
    await openLogin(`/login?error=${encodeURIComponent(value)}`)
    expect(screen.getByRole('alert').textContent).toBe(message)
    expect(document.body.textContent).not.toContain(value)
  })

  it('takes the value out of the address and keeps the rest, so a reload does not say it again', async () => {
    await openLogin('/login?from=mail&error=INVALID_TOKEN#top')
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/login?from=mail#top')
  })

  it('says nothing to a visitor who opens the page itself', async () => {
    await openLogin('/login')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('sends somebody who is already signed in to the reader, without the message', async () => {
    // jsdom does not navigate, so the address the page asked for is read from here.
    const page = { href: new URL('/login?error=INVALID_TOKEN', window.location.href).href }
    vi.stubGlobal('location', page)
    await openLogin('/login?error=INVALID_TOKEN', { signedIn: true })
    expect(page.href).toBe('/reader')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('asks for a link that comes back to this page when it no longer works', async () => {
    await openLogin('/login')
    fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'me@example.com' } })
    await act(async () => screen.getByRole('button', { name: 'Email me a sign-in link' }).click())
    expect(sent.map((s) => s.body)).toEqual([
      { email: 'me@example.com', callbackURL: '/reader', errorCallbackURL: '/login' },
    ])
  })
})
