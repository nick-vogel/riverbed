// @vitest-environment jsdom
// Repro for pre-PR review 3, Finding 2 (LOW):
// unsavedPref overrides newer cross-tab storage events forever after a single
// transient localStorage.setItem failure.

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  applyThemePref,
  readThemePref,
  subscribeThemePref,
  themeLocalStorageKey,
  type ThemePref,
} from '../../../../src/providers/Theme/shared'

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  }))
  applyThemePref('system')
  vi.unstubAllGlobals()
})

describe('Theme store cross-tab storage recovery after transient setItem failure', () => {
  it('adopts a newer cross-tab theme change after an earlier localStorage.setItem throw', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: false,
      media: q,
      addEventListener() {},
      removeEventListener() {},
    }))

    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })

    applyThemePref('dark')
    expect(readThemePref()).toBe('dark')
    setSpy.mockRestore()

    const seen: ThemePref[] = []
    const unsub = subscribeThemePref((pref) => seen.push(pref))
    try {
      window.localStorage.setItem(themeLocalStorageKey, 'light')
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: themeLocalStorageKey,
          oldValue: null,
          newValue: 'light',
          storageArea: window.localStorage,
        }),
      )

      expect(readThemePref()).toBe('light')
      expect(seen).toEqual(['light'])
    } finally {
      unsub()
    }
  })
})
