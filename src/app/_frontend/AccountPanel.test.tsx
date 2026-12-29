// @vitest-environment jsdom
//
// What the account panel says when a read or a passkey change goes wrong
// (riverbed#45).
//
// The real auth client runs here over a stubbed `fetch`, and the browser's passkey
// prompt is a stub too. WHAT THIS CANNOT OBSERVE: that the server stores or removes
// a passkey. `scripts/gate-d-passkey.mjs` does that with a virtual authenticator.

import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderDom } from '../../test/renderDom'
import { AccountPanel } from './AccountPanel'

// The auth client keeps the `fetch` it finds at import time, so the stand-in has to
// be there first.
const net = vi.hoisted(() => {
  const state = { answer: (_input: RequestInfo | URL): Promise<Response> => Promise.reject(new Error('no answer set')) }
  globalThis.fetch = (input) => state.answer(input)
  return state
})

type Answer = () => Promise<Response>
const refuse: Answer = () => Promise.resolve(Response.json({ errors: [{ message: 'no' }] }, { status: 500 }))
const drop: Answer = () => Promise.reject(new TypeError('Failed to fetch'))
const broken: [string, Answer][] = [
  ['refused', refuse],
  ['dropped', drop],
]

const HERE = 'http://localhost/account'
const page = { href: HERE, origin: 'http://localhost', hostname: 'localhost', pathname: '/account', search: '', hash: '' }
let passkeys: { id: string; name: string }[]
let answers: Record<string, Answer>

beforeEach(() => {
  page.href = HERE
  // jsdom does not navigate, so the address the code asked for is read from here.
  vi.stubGlobal('location', page)
  passkeys = [
    { id: 'key-1', name: 'Laptop' },
    { id: 'key-2', name: 'Phone' },
  ]
  answers = {
    '/api/users/me': async () => Response.json({ user: { id: 'u1', email: 'reader@riverbed.test', role: 'reader' } }),
    '/auth/passkey/list-user-passkeys': async () => Response.json(passkeys),
    '/auth/passkey/delete-passkey': async () => {
      passkeys = passkeys.filter((p) => p.id !== 'key-1')
      return Response.json({ status: true })
    },
    '/auth/passkey/generate-register-options': async () =>
      Response.json({ challenge: 'AAAA', rp: { name: 'Riverbed' }, user: { id: 'AAAA', name: 'r', displayName: 'r' }, pubKeyCredParams: [] }),
    '/auth/passkey/verify-registration': async () => {
      passkeys = [...passkeys, { id: 'key-3', name: 'Tablet' }]
      return Response.json({ id: 'key-3', name: 'Tablet' })
    },
  }
  net.answer = async (input) => {
    const path = new URL(input instanceof Request ? input.url : String(input), 'http://localhost').pathname
    const answer = answers[path]
    if (!answer) throw new Error(`no stub for ${path}`)
    return answer()
  }
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('loading the account', () => {
  it.each(broken)('says so and stays when the account request is %s, and Try again loads it with no word on passkeys until they are read', async (_how, answer) => {
    const works = answers['/api/users/me']!
    answers['/api/users/me'] = answer
    renderDom(<AccountPanel />, 1280)

    const retry = await screen.findByRole('button', { name: 'Try again' })
    expect(screen.getByText('Could not load your account.')).toBeTruthy()
    expect(page.href).toBe(HERE)

    answers['/api/users/me'] = works
    let answerList = (_: Response) => {}
    answers['/auth/passkey/list-user-passkeys'] = () => new Promise((done) => (answerList = done))
    fireEvent.click(retry)
    expect(await screen.findByText('reader@riverbed.test')).toBeTruthy()
    expect(screen.queryByText('Could not load your account.')).toBeNull()
    expect(screen.queryByText('No passkeys yet.')).toBeNull()

    answerList(Response.json([]))
    expect(await screen.findByText('No passkeys yet.')).toBeTruthy()
  })

  it('goes to the login page when nobody is signed in', async () => {
    answers['/api/users/me'] = async () => Response.json({ user: null })
    renderDom(<AccountPanel />, 1280)

    await waitFor(() => expect(page.href).toBe('/login'))
    expect(screen.queryByText('Could not load your account.')).toBeNull()
  })
})

describe('changing a passkey', () => {
  const LIST_FAILED = 'Could not load your latest passkeys.'
  const names = () => within(screen.getByTestId('passkey-list')).queryAllByText(/^(Laptop|Phone|Tablet)$/).map((el) => el.textContent)
  const open = async () => {
    renderDom(<AccountPanel />, 1280)
    await screen.findByText('Laptop')
  }
  const removeLaptop = () => fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]!)

  it.each(broken)('reports a removal that worked, and a reload that was %s on its own', async (_how, answer) => {
    await open()
    const works = answers['/auth/passkey/list-user-passkeys']!
    answers['/auth/passkey/list-user-passkeys'] = answer
    removeLaptop()

    expect(await screen.findByText(LIST_FAILED)).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('Passkey removed. Email sign-in still works.')
    expect(names()).toEqual(['Phone'])

    answers['/auth/passkey/list-user-passkeys'] = works
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText(LIST_FAILED)).toBeNull())
    expect(names()).toEqual(['Phone'])
  })

  it('does not bring a removed passkey back when an earlier reload answers last', async () => {
    await open()
    const held: ((answer: Response) => void)[] = []
    answers['/auth/passkey/list-user-passkeys'] = () => new Promise((answer) => held.push(answer))
    answers['/auth/passkey/delete-passkey'] = async () => Response.json({ status: true })
    removeLaptop()
    await waitFor(() => expect(held).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(held).toHaveLength(2))

    await act(async () => {
      held[1]!(Response.json([]))
      await new Promise((done) => setTimeout(done, 50))
      held[0]!(Response.json([{ id: 'key-2', name: 'Phone' }]))
      await new Promise((done) => setTimeout(done, 50))
    })
    expect(names()).toEqual([])
  })

  it('sends one removal for two presses, and reports it as removed', async () => {
    await open()
    const removals: ((answer: Response) => void)[] = []
    answers['/auth/passkey/delete-passkey'] = () => new Promise((answer) => removals.push(answer))
    removeLaptop()
    removeLaptop()
    await waitFor(() => expect(removals).not.toHaveLength(0))
    passkeys = passkeys.filter((p) => p.id !== 'key-1')

    await act(async () => {
      removals[0]!(Response.json({ status: true }))
      await new Promise((done) => setTimeout(done, 50))
      removals[1]?.(Response.json({ message: 'Passkey not found' }, { status: 404 }))
      await new Promise((done) => setTimeout(done, 50))
    })
    expect(screen.getByRole('status').textContent).toBe('Passkey removed. Email sign-in still works.')
    expect(removals).toHaveLength(1)
    expect(names()).toEqual(['Phone'])
  })

  it.each(broken)('reports an added passkey, and a reload that was %s on its own', async (_how, answer) => {
    vi.stubGlobal('PublicKeyCredential', class {})
    vi.stubGlobal('navigator', {
      credentials: {
        create: async () => ({
          id: 'AAAA',
          rawId: new ArrayBuffer(3),
          type: 'public-key',
          response: { attestationObject: new ArrayBuffer(3), clientDataJSON: new ArrayBuffer(3) },
          getClientExtensionResults: () => ({}),
        }),
      },
    })
    await open()
    const works = answers['/auth/passkey/list-user-passkeys']!
    answers['/auth/passkey/list-user-passkeys'] = answer
    fireEvent.click(screen.getByRole('button', { name: 'Add passkey' }))

    expect(await screen.findByText(LIST_FAILED)).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('Passkey added. Next time you can sign in without email.')
    expect(names()).toEqual(['Laptop', 'Phone'])

    answers['/auth/passkey/list-user-passkeys'] = works
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(names()).toEqual(['Laptop', 'Phone', 'Tablet']))
  })

  it.each(broken)('keeps the passkey in the list when its removal is %s, and can remove it on a second try', async (_how, answer) => {
    await open()
    const works = answers['/auth/passkey/delete-passkey']!
    answers['/auth/passkey/delete-passkey'] = answer
    removeLaptop()

    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Removal did not complete. Try again.'))
    expect(names()).toEqual(['Laptop', 'Phone'])
    expect(screen.queryByText(LIST_FAILED)).toBeNull()

    answers['/auth/passkey/delete-passkey'] = works
    removeLaptop()
    await waitFor(() => expect(names()).toEqual(['Phone']))
    expect(screen.getByRole('status').textContent).toBe('Passkey removed. Email sign-in still works.')
  })

  it.each(broken)('does not say there are no passkeys when the first list is %s', async (_how, answer) => {
    answers['/auth/passkey/list-user-passkeys'] = answer
    renderDom(<AccountPanel />, 1280)

    expect(await screen.findByText(LIST_FAILED)).toBeTruthy()
    expect(screen.queryByText('No passkeys yet.')).toBeNull()
  })
})
