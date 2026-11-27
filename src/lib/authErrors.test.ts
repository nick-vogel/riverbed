import { describe, expect, it } from 'vitest'

import { friendlyError } from './authErrors'

const CLOSED = 'Registration is closed right now. If you already have an account, use the email you registered with.'
const NEUTRAL = 'Something went wrong. Try again.'

describe('friendlyError', () => {
  describe('a 403 does not by itself mean registration is closed', () => {
    // The regression this file exists for. Restoring `status === 403 ||` to the
    // condition reads like a reasonable friendly catch-all and breaks nothing
    // else, so without these cases the launch defect can silently return: an
    // origin/APP_URL misconfiguration returns 403, and the UI blames the
    // registration flag while the real cause is an env var.
    it('falls back to neutral copy for a 403 with no message', () => {
      expect(friendlyError(403)).toBe(NEUTRAL)
    })

    it('surfaces the server message for a 403 that carries one', () => {
      expect(friendlyError(403, 'Invalid origin: https://riverbedfeed.com')).toBe(
        'Invalid origin: https://riverbedfeed.com',
      )
    })

    it('never claims closed registration for an unrelated 403', () => {
      expect(friendlyError(403, 'Invalid origin: https://riverbedfeed.com')).not.toBe(CLOSED)
      expect(friendlyError(403)).not.toBe(CLOSED)
    })
  })

  describe('only the response message can claim closed registration', () => {
    it('matches the signup-disabled wording', () => {
      expect(friendlyError(400, 'Sign up is disabled for this instance')).toBe(CLOSED)
      expect(friendlyError(400, 'signup disabled')).toBe(CLOSED)
    })

    it('matches the not-allowed wording', () => {
      expect(friendlyError(400, 'Email not allowed')).toBe(CLOSED)
    })

    it('matches regardless of status, including a 403 that genuinely says so', () => {
      expect(friendlyError(403, 'Sign up is disabled')).toBe(CLOSED)
      expect(friendlyError(200, 'signup is disabled')).toBe(CLOSED)
    })
  })

  describe('rate limiting', () => {
    it('uses the server message when there is one', () => {
      expect(friendlyError(429, 'Slow down, 3 left')).toBe('Slow down, 3 left')
    })

    it('falls back to its own copy when there is not', () => {
      expect(friendlyError(429)).toBe('Too many attempts. Wait a few minutes and try again.')
    })

    it('takes precedence over the signup-disabled branch', () => {
      // A 429 whose message happens to contain the phrase is still a rate
      // limit; telling the user registration is closed would be wrong.
      expect(friendlyError(429, 'sign up disabled')).toBe('sign up disabled')
    })
  })

  describe('everything else', () => {
    it('surfaces the server message when present', () => {
      expect(friendlyError(500, 'Internal error')).toBe('Internal error')
    })

    it('falls back to neutral copy when absent', () => {
      expect(friendlyError(500)).toBe(NEUTRAL)
      expect(friendlyError(0, '')).toBe(NEUTRAL)
    })
  })
})
