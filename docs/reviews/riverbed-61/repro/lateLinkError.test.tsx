// @vitest-environment jsdom
//
// A visitor who opens a dead sign-in link and asks for a new one before the page
// knows whether they are signed in must not be told afterwards that the link expired.
//
// WHAT THIS CANNOT OBSERVE. The server is a stub here. The review records a browser
// run on the real page.

import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { Route } from '../../../../src/app/_frontend/login'
import { renderDom } from '../../../../src/test/renderDom'

const Login = Route.options.component!

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

const openWithSlowAnswer = async () => {
  let answerMe!: () => void
  window.history.replaceState(null, '', '/login?error=INVALID_TOKEN')
  vi.stubGlobal('fetch', (url: string) =>
    url === '/api/users/me'
      ? new Promise<Response>((resolve) => {
          answerMe = () => resolve(Response.json({ user: null }))
        })
      : Promise.resolve(Response.json({ registrationOpen: true, status: true })),
  )
  await act(async () => {
    renderDom(<Login />, 1280)
  })
  return () => act(async () => answerMe())
}

it.each([
  ['Email me a sign-in link', 'Check your email for the sign-in link.'],
  ['Email me a code', 'Enter the code we emailed to me@example.com.'],
])('does not call the link expired after "%s"', async (button, next) => {
  const answer = await openWithSlowAnswer()
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'me@example.com' } })
  await act(async () => screen.getByRole('button', { name: button }).click())
  expect(screen.getByText(next)).toBeTruthy()

  await answer()
  expect(screen.queryByRole('alert')?.textContent ?? null).toBeNull()
})

it('still explains the dead link when the visitor has done nothing yet', async () => {
  const answer = await openWithSlowAnswer()
  await answer()
  expect(screen.getByRole('alert').textContent).toContain('expired')
})
