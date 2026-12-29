// @vitest-environment jsdom
//
// The login page is server rendered, so a visitor can type an email before React
// owns the field. Both email buttons wait for an email, and they have to count
// that one (riverbed#45).
//
// WHAT THIS CANNOT OBSERVE. The auth routes are stubs here, so nothing below says
// that an email is sent. `scripts/gate-a-methods.mjs` signs in both ways.

import { act, within } from '@testing-library/react'
import { hydrateRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'

import { stubMatchMedia } from '../../test/renderDom'
import { Route } from './login'

const EMAIL = 'early@example.com'

let root: Root | undefined

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

const openLogin = async ({ typed }: { typed: string }) => {
  stubMatchMedia(1280)
  const sent: { path: string; email: unknown }[] = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') sent.push({ path: url, email: JSON.parse(String(init.body)).email })
    return Response.json({ registrationOpen: true })
  })
  const Login = Route.options.component!
  const host = document.createElement('div')
  document.body.append(host)
  host.innerHTML = renderToString(<Login />)
  const page = within(host)
  page.getByRole<HTMLInputElement>('textbox', { name: 'Email' }).value = typed
  await act(async () => {
    root = hydrateRoot(host, <Login />)
  })
  return { sent, page }
}

it.each([
  ['Email me a sign-in link', '/auth/sign-in/magic-link'],
  ['Email me a code', '/auth/email-otp/send-verification-otp'],
])('"%s" sends an email typed before hydration', async (name, path) => {
  const { sent, page } = await openLogin({ typed: EMAIL })
  await act(async () => page.getByRole('button', { name }).click())
  expect(sent).toEqual([{ path, email: EMAIL }])
})

it('keeps both email buttons off while the field is empty', async () => {
  const { page } = await openLogin({ typed: '' })
  for (const name of ['Email me a sign-in link', 'Email me a code']) {
    expect(page.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(true)
  }
})
