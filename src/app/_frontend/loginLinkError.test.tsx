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

import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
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

describe('an answer to "who is signed in" that comes late', () => {
  const LIMIT = 'Too many requests. Please try again later.'
  const signedOut = () => Response.json({ user: null })
  const dropped = () => Promise.reject(new TypeError('Failed to fetch'))

  /** Opens a dead link. The page hears who is signed in when the test calls what this returns. */
  const openDeadLink = async ({ sendIsRefused = false } = {}) => {
    let hear!: (answer: Response | Promise<Response>) => void
    const whoIsSignedIn = new Promise<Response>((resolve) => (hear = resolve))
    window.history.replaceState(null, '', '/login?error=INVALID_TOKEN')
    vi.stubGlobal('fetch', async (url: string | URL) => {
      const path = String(url)
      if (path === '/api/users/me') return whoIsSignedIn
      if (path.includes('/passkey/'))
        return Response.json({ message: 'No passkey' }, { status: 400 })
      if (path.startsWith('/auth/') && sendIsRefused)
        return Response.json({ message: LIMIT }, { status: 429 })
      return Response.json({ registrationOpen: true })
    })
    await act(async () => {
      renderDom(<Login />, 1280)
    })
    fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), {
      target: { value: 'me@example.com' },
    })
    return (answer: () => Response | Promise<Response>) => act(async () => hear(answer()))
  }

  const press = (name: string) => act(async () => screen.getByRole('button', { name }).click())
  const message = () => screen.queryByRole('alert')?.textContent ?? null

  const ANSWERS = [
    { answer: 'signed out', give: signedOut },
    { answer: 'a failed request', give: dropped },
  ]

  it.each(ANSWERS)(
    'explains the dead link to a visitor who has pressed nothing: $answer',
    async ({ give }) => {
      const hear = await openDeadLink()
      expect(message()).toBeNull()
      await hear(give)
      expect(message()).toBe(EXPIRED)
    },
  )

  it.each(
    ANSWERS.flatMap((a) => [
      { ...a, button: 'Email me a sign-in link', sendIsRefused: false, shown: null },
      { ...a, button: 'Email me a code', sendIsRefused: false, shown: null },
      { ...a, button: 'Email me a sign-in link', sendIsRefused: true, shown: LIMIT },
      {
        ...a,
        button: 'Sign in with a passkey',
        sendIsRefused: false,
        shown: 'Passkey sign-in did not complete. Use email instead.',
      },
    ]),
  )(
    'leaves the page as it is after $button (refused: $sendIsRefused): $answer',
    async ({ button, sendIsRefused, shown, give }) => {
      const hear = await openDeadLink({ sendIsRefused })
      await press(button)
      await waitFor(() => expect(message()).toBe(shown))
      await hear(give)
      expect(message()).toBe(shown)
    },
  )

  it('still sends somebody who is signed in to the reader, after they asked for a link', async () => {
    const hear = await openDeadLink()
    await press('Email me a sign-in link')
    // jsdom does not navigate, so the address the page asked for is read from here.
    const page = { href: window.location.href }
    vi.stubGlobal('location', page)
    await hear(() => Response.json({ user: { id: 'u1' } }))
    expect(page.href).toBe('/reader')
  })
})
