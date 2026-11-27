// ⚠ `vi.hoisted`, not a plain const: `vi.mock` is hoisted above the imports, so a
// spy declared with `const` is still in its temporal dead zone when the factory runs.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const spies = vi.hoisted(() => ({ sendMail: vi.fn() }))
vi.mock('./mailer', () => ({ sendMail: spies.sendMail }))

import { notifyWaitlistSignup } from './waitlistEmail'

const SIGNUP = {
  id: '66f0c0ffee0000000000beef',
  email: 'reader@example.com',
  submittedAt: '2026-09-11T09:00:00.000Z',
  sourcePage: '/pricing',
}

/** Every send this module makes, keyed by recipient, so a test names the message it means. */
const sentTo = (to: string) => spies.sendMail.mock.calls.map(([opts]) => opts).find((o) => o.to === to)

describe('notifyWaitlistSignup', () => {
  beforeEach(() => {
    spies.sendMail.mockReset().mockResolvedValue(undefined)
    vi.stubEnv('WAITLIST_NOTIFY_TO', 'ops@riverbedfeed.test')
    vi.stubEnv('NEXT_PUBLIC_SERVER_URL', 'https://riverbedfeed.test')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('mails the operator the signup, its source page and a link to the admin row', async () => {
    await notifyWaitlistSignup(SIGNUP)

    const mail = sentTo('ops@riverbedfeed.test')
    expect(mail).toBeDefined()
    expect(mail?.subject).toContain('reader@example.com')
    expect(mail?.text).toContain('/pricing')
    expect(mail?.text).toContain('2026-09-11T09:00:00.000Z')
    expect(mail?.text).toContain('https://riverbedfeed.test/admin/collections/waitlist/66f0c0ffee0000000000beef')
  })

  it('sends no operator mail when WAITLIST_NOTIFY_TO is unset, and still confirms to the signup', async () => {
    vi.stubEnv('WAITLIST_NOTIFY_TO', '')

    await notifyWaitlistSignup(SIGNUP)

    expect(spies.sendMail).toHaveBeenCalledTimes(1)
    expect(sentTo('reader@example.com')).toBeDefined()
  })

  it('confirms to the person who signed up, and the confirmation carries no link to click', async () => {
    // The rule #89 settled: a plain confirmation, not a double opt-in. No token, no
    // confirm route, so a URL in this body would be the first sign of one returning.
    await notifyWaitlistSignup(SIGNUP)

    const mail = sentTo('reader@example.com')
    expect(mail?.subject).toBe('You are on the Riverbed waitlist')
    expect(mail?.text).toContain('waitlist')
    expect(mail?.text).not.toMatch(/https?:\/\//)
  })

  it('still confirms to the signup when the operator send throws', async () => {
    spies.sendMail.mockRejectedValueOnce(new Error('smtp refused'))
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(notifyWaitlistSignup(SIGNUP)).resolves.toBeUndefined()

    expect(sentTo('reader@example.com')).toBeDefined()
  })

  it('resolves rather than rejecting when every send throws', async () => {
    // The whole reason this function exists: app-waitlist.ts treats ANY create throw
    // as a duplicate, so an error escaping the hook reports a new signup as "already
    // joined" to the visitor.
    spies.sendMail.mockRejectedValue(new Error('smtp down'))
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(notifyWaitlistSignup(SIGNUP)).resolves.toBeUndefined()
  })
})
