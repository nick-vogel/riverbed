// The Waitlist afterChange hook, invoked directly. It is the create-only seam that
// decides WHETHER a signup mails at all; `src/lib/waitlistEmail.test.ts` covers what
// the messages say.
import type { CollectionAfterChangeHook } from 'payload'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const spies = vi.hoisted(() => ({ notify: vi.fn() }))
vi.mock('../lib/waitlistEmail', () => ({ notifyWaitlistSignup: spies.notify }))

import { finishRunningWork } from '../lib/runningWork'
import { notifyOnSignup } from './Waitlist'

const DOC = {
  id: '66f0c0ffee0000000000beef',
  email: 'reader@example.com',
  submittedAt: '2026-09-11T09:00:00.000Z',
  sourcePage: '/pricing',
}

/** Payload passes far more than the hook reads; these are the keys it actually uses. */
const run = (operation: 'create' | 'update') =>
  (notifyOnSignup as CollectionAfterChangeHook)({ doc: DOC, operation } as never)

describe('notifyOnSignup', () => {
  beforeEach(() => {
    spies.notify.mockReset().mockResolvedValue(undefined)
    // Another test here starts a send that never ends.
    delete (globalThis as Record<symbol, unknown>)[Symbol.for('riverbed.runningWork')]
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('notifies once on a create, with the row the visitor just wrote', async () => {
    run('create')

    await vi.waitFor(() => expect(spies.notify).toHaveBeenCalledTimes(1))
    expect(spies.notify).toHaveBeenCalledWith({
      id: '66f0c0ffee0000000000beef',
      email: 'reader@example.com',
      submittedAt: '2026-09-11T09:00:00.000Z',
      sourcePage: '/pricing',
    })
  })

  it('notifies nobody on an update, so an admin edit never re-mails the signup', () => {
    run('update')

    expect(spies.notify).not.toHaveBeenCalled()
  })

  it('returns the document unchanged, on both operations', () => {
    // An afterChange hook's return value replaces `doc`. Returning undefined on the
    // update branch would blank the response the admin panel renders.
    expect(run('create')).toBe(DOC)
    expect(run('update')).toBe(DOC)
  })

  it('does not wait for the mail, so a slow SMTP server cannot delay the signup response', () => {
    // The mail send is a promise that never settles here. The hook still returns, and
    // an awaiting hook would hang this test instead.
    spies.notify.mockReturnValueOnce(new Promise(() => {}))

    expect(run('create')).toBe(DOC)
  })

  it('makes a stopping server wait for the mail, because nothing sends it again', async () => {
    let sent!: () => void
    spies.notify.mockReturnValueOnce(new Promise<void>((resolve) => (sent = resolve)))
    const waitUntil = vi.fn()

    run('create')
    finishRunningWork(waitUntil)

    expect(waitUntil).toHaveBeenCalledTimes(1)
    sent()
    await waitUntil.mock.calls[0][0]
  })
})
