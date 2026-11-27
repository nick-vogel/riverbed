import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { authPost } from './authPost'
import { DROPPED_REQUEST_MESSAGE } from './droppedRequest'

const fetchMock = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>()

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('authPost', () => {
  it('posts JSON to the auth base path and reports the status with the server message', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'nope' }), { status: 403 }),
    )

    expect(await authPost('/sign-in/magic-link', { email: 'a@b.c' })).toEqual({
      ok: false,
      status: 403,
      message: 'nope',
    })
    expect(fetchMock.mock.calls[0][0]).toBe('/auth/sign-in/magic-link')
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ email: 'a@b.c' })
  })

  it('reads a body that is not JSON as no message, rather than throwing', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html/>', { status: 200 }))

    expect(await authPost('/x', {})).toEqual({ ok: true, status: 200, message: undefined })
  })

  // The defect (#167): `fetch` rejects when the network is down, and the login
  // form sets `busy` before this call and clears it after. A rejection skipped
  // the clear, so an offline click disabled every button for good with no
  // error shown. The answer is a refusal the caller already knows how to
  // render.
  it('answers a dropped request as a status-0 refusal with the shared message, and never rejects', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))

    expect(await authPost('/sign-in/magic-link', { email: 'a@b.c' })).toEqual({
      ok: false,
      status: 0,
      message: DROPPED_REQUEST_MESSAGE,
    })
  })
})
