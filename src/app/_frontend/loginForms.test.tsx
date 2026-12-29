// @vitest-environment jsdom
//
// Both steps of the sign-in page are forms, so Enter works on each, and a visitor
// whose mail did not arrive can go back to send again or to change the address
// (riverbed#61).
//
// WHAT THIS CANNOT OBSERVE. The auth routes are stubs here, so nothing below says
// that mail is sent or that the limits hold. `scripts/gate-a-methods.mjs` signs in
// both ways and `scripts/gate-c-limits.mjs` runs into the limits. jsdom does not
// act on Enter: `pressEnter` does what the HTML standard says a browser does.

import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderDom, stubMatchMedia } from '../../test/renderDom'
import { Route } from './login'

const Login = Route.options.component!

const EMAIL = 'me@example.com'
const LINK = '/auth/sign-in/magic-link'
const CODE = '/auth/email-otp/send-verification-otp'
const SIGN_IN = '/auth/sign-in/email-otp'
const LIMIT = 'Too many requests. Please try again later.'

let sent: { path: string; email: unknown; otp?: unknown }[]
/** Set per test: how the server answers a POST. */
let answer: (path: string) => Response

/** Enter in a field presses the form's first submit button, unless that button is off. */
const pressEnter = (field: HTMLInputElement) =>
  act(async () => field.form?.querySelector<HTMLButtonElement>('button[type="submit"]')?.click())

const press = (name: string) => act(async () => screen.getByRole('button', { name }).click())
const emailField = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Email' })
const codeField = () => screen.getByPlaceholderText<HTMLInputElement>('123456')
const type = (field: HTMLInputElement, value: string) => fireEvent.change(field, { target: { value } })

beforeEach(() => {
  sent = []
  answer = () => Response.json({ success: true })
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return Response.json({ registrationOpen: true })
    const { email, otp } = JSON.parse(String(init.body))
    sent.push({ path: url, email, otp })
    return answer(url)
  })
})

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('Enter on the sign-in page', () => {
  it('asks for the link on the email step', async () => {
    renderDom(<Login />, 1280)
    type(emailField(), EMAIL)
    await pressEnter(emailField())
    expect(sent).toEqual([{ path: LINK, email: EMAIL }])
    expect(screen.getByText('Check your email for the sign-in link.')).toBeTruthy()
  })

  it('signs in on the code step', async () => {
    answer = (path) =>
      path === SIGN_IN ? Response.json({ message: 'Invalid OTP' }, { status: 400 }) : Response.json({ success: true })
    renderDom(<Login />, 1280)
    type(emailField(), EMAIL)
    await press('Email me a code')
    type(codeField(), '123456')
    await pressEnter(codeField())
    expect(sent.at(-1)).toEqual({ path: SIGN_IN, email: EMAIL, otp: '123456' })
    expect(screen.getByRole('alert').textContent).toBe('Invalid OTP')
  })

  it('keeps the email when it is pressed before the page is ready, and out of the address', async () => {
    stubMatchMedia(1280)
    const host = document.createElement('div')
    document.body.append(host)
    host.innerHTML = renderToString(<Login />)
    const field = within(host).getByRole<HTMLInputElement>('textbox', { name: 'Email' })
    const submitted = vi.fn((e: Event) => e.preventDefault())
    host.addEventListener('submit', submitted)

    field.value = EMAIL
    await pressEnter(field)
    expect(submitted).not.toHaveBeenCalled()
    // What a browser would put in the address if something else submitted the form.
    expect([...new FormData(field.form!)]).toEqual([])

    const root = await act(async () => hydrateRoot(host, <Login />))
    expect(field.value).toBe(EMAIL)
    await pressEnter(field)
    expect(sent).toEqual([{ path: LINK, email: EMAIL }])
    act(() => root.unmount())
  })
})

describe('the way back to the email step', () => {
  it.each([
    ['Email me a sign-in link', LINK],
    ['Email me a code', CODE],
  ])('keeps the address after "%s", so it can be sent again or changed', async (button, path) => {
    renderDom(<Login />, 1280)
    type(emailField(), EMAIL)
    await press(button)
    await press('Send again or change email')
    expect(emailField().value).toBe(EMAIL)

    await press(button)
    await press('Send again or change email')
    type(emailField(), 'other@example.com')
    await press(button)
    expect(sent).toEqual([
      { path, email: EMAIL },
      { path, email: EMAIL },
      { path, email: 'other@example.com' },
    ])
  })

  it('leaves the old code and its error behind', async () => {
    answer = (path) =>
      path === SIGN_IN ? Response.json({ message: 'OTP expired' }, { status: 400 }) : Response.json({ success: true })
    renderDom(<Login />, 1280)
    type(emailField(), EMAIL)
    await press('Email me a code')
    type(codeField(), '123456')
    await press('Sign in')
    expect(screen.getByRole('alert').textContent).toBe('OTP expired')

    await press('Send again or change email')
    expect(screen.queryByRole('alert')).toBeNull()
    await press('Email me a code')
    expect(codeField().value).toBe('')
  })

  it('shows the message of the limit when sending again is refused', async () => {
    renderDom(<Login />, 1280)
    type(emailField(), EMAIL)
    await press('Email me a sign-in link')
    await press('Send again or change email')
    answer = () => Response.json({ message: LIMIT }, { status: 429 })
    await press('Email me a sign-in link')
    expect(screen.getByRole('alert').textContent).toBe(LIMIT)
    expect(emailField().value).toBe(EMAIL)
  })
})
