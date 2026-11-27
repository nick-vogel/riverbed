import { describe, expect, it } from 'vitest'

import { clientFromUserAgent, defaultTokenLabel } from './tokenLabel'

// The defect these pin (2026-08-04): the token create field defaulted to empty
// and the create button was always enabled, so the one-click path produced a
// token the list could only render as `(unlabeled)`. This string is the
// placeholder suggestion that now teaches what a good name looks like; the
// field itself is required and empty.

describe('clientFromUserAgent', () => {
  it('names the device for the platforms Riverbed is actually used from', () => {
    expect(clientFromUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15')).toBe('Mac')
    expect(clientFromUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X)')).toBe('iPhone')
    expect(clientFromUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('Windows')
    expect(clientFromUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8)')).toBe('Android')
    expect(clientFromUserAgent('Mozilla/5.0 (X11; Linux x86_64)')).toBe('Linux')
  })

  it('checks iPhone and iPad BEFORE Mac, because iOS UAs contain "like Mac OS X"', () => {
    // The ordering is load-bearing, and this is the actual reason: every iOS
    // user-agent carries the literal string "like Mac OS X", which the Mac
    // branch's /Macintosh|Mac OS X/ matches. Test the Mac branch in isolation
    // against real mobile UAs — reordered, these all return 'Mac'.
    expect(clientFromUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15')).toBe('iPhone')
    expect(clientFromUserAgent('Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15')).toBe('iPad')
  })

  it('cannot distinguish a desktop-mode iPad from a Mac, and says so', () => {
    // KNOWN LIMIT, pinned so nobody "fixes" it by reordering. iPadOS in
    // desktop mode sends a user-agent byte-identical to Safari on a Mac: there
    // is no iPad token in it at all. So it is suggested as 'Mac'. This is a
    // placeholder in a name field the user can overtype, so the cost is zero —
    // but a test claiming otherwise would need a fabricated UA string, and a
    // fixture no real device sends proves nothing.
    const desktopModeIPad = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15'
    expect(clientFromUserAgent(desktopModeIPad)).toBe('Mac')
  })

  it('always yields a usable name, never an empty string', () => {
    // A label is the only thing identifying a token later, so every branch has
    // to produce something. undefined is the real case: `navigator` is absent
    // during SSR.
    expect(clientFromUserAgent(undefined)).toBe('Browser')
    expect(clientFromUserAgent(null)).toBe('Browser')
    expect(clientFromUserAgent('')).toBe('Browser')
    expect(clientFromUserAgent('some-unknown-agent/1.0')).toBe('Browser')
  })
})

describe('defaultTokenLabel', () => {
  it('reads as "<client>, <D Mon YYYY>"', () => {
    expect(defaultTokenLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', new Date(2026, 7, 4))).toBe('Mac, 4 Aug 2026')
  })

  it('does not pad the day, and formats every month', () => {
    expect(defaultTokenLabel('Windows', new Date(2026, 0, 1))).toBe('Windows, 1 Jan 2026')
    expect(defaultTokenLabel('Windows', new Date(2026, 11, 31))).toBe('Windows, 31 Dec 2026')
  })

  it('is never blank, so the field always shows a suggestion', () => {
    // An empty placeholder is an empty-looking field with no guidance in it,
    // which is the state this whole change exists to remove.
    for (const ua of [undefined, '', 'unknown']) {
      expect(defaultTokenLabel(ua, new Date(2026, 7, 4)).trim().length).toBeGreaterThan(0)
    }
  })

  it('does not use an em-dash as its separator', () => {
    // Repo copy rule — this string ships in the UI.
    expect(defaultTokenLabel('Mac', new Date(2026, 7, 4))).not.toContain('—')
  })
})
