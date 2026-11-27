// @vitest-environment jsdom
//
// The WRITER's half of demo-parity AC 6. `readerFixtureAdapter.test.ts` covers
// the subscriber.
//
// ⚠ THIS FILE EXISTS BECAUSE MUTATION-TESTING FOUND THE SUBSCRIBER'S TEST
// PROVING ONLY HALF OF IT. Deleting the `dispatchEvent` call from
// `applyThemePref` failed nothing: the subscriber's test raises the event
// itself, so it demonstrates that the listener fires and says nothing about
// whether anything ever fires it. A test that raises the event it is checking
// for cannot catch a writer that stopped announcing.
//
// So the assertions below are all about what `applyThemePref` DOES, and the
// event assertion is the one that closes the gap.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { applyThemePref, themeChangeEvent, themeLocalStorageKey } from './shared'

const heard: unknown[] = []
const listener = (e: Event) => heard.push((e as CustomEvent).detail)

describe('applyThemePref', () => {
  beforeEach(() => {
    window.localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
    heard.length = 0
    window.addEventListener(themeChangeEvent, listener)
    // `system` consults prefers-color-scheme, which jsdom does not implement.
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }))
  })

  afterEach(() => {
    window.removeEventListener(themeChangeEvent, listener)
    vi.unstubAllGlobals()
  })

  it('writes the key and stamps <html> for an explicit choice', () => {
    applyThemePref('dark')
    expect(window.localStorage.getItem(themeLocalStorageKey)).toBe('dark')
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')

    applyThemePref('light')
    expect(window.localStorage.getItem(themeLocalStorageKey)).toBe('light')
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
  })

  // ABSENCE IS THE SYSTEM PREFERENCE. Writing the string 'system' into the key
  // would make every reader that tests for 'light' or 'dark' see a value it does
  // not recognise, and `InitTheme`'s truthiness test would read it as a real
  // stored override on every pre-auth surface.
  it('REMOVES the key for system rather than writing the word', () => {
    applyThemePref('dark')
    applyThemePref('system')
    expect(window.localStorage.getItem(themeLocalStorageKey)).toBeNull()
    // matchMedia is stubbed to "not dark", so system resolves to light.
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
  })

  // THE ASSERTION MUTATION 4 EXPOSED. Without it, deleting the dispatch from
  // `applyThemePref` passes the whole suite.
  it('announces every change, including the return to system', () => {
    applyThemePref('dark')
    expect(heard).toEqual(['dark'])

    applyThemePref('system')
    expect(heard).toEqual(['dark', 'system'])

    applyThemePref('light')
    expect(heard).toEqual(['dark', 'system', 'light'])
  })

  // ORDER MATTERS: a subscriber that re-reads storage when it hears the event
  // must never observe the PREVIOUS value, so the announcement has to come after
  // the write, not before it.
  it('announces AFTER the write, never before', () => {
    const observed: (string | null)[] = []
    const reader = () => observed.push(window.localStorage.getItem(themeLocalStorageKey))
    window.addEventListener(themeChangeEvent, reader)
    try {
      applyThemePref('dark')
      applyThemePref('system')
      expect(observed).toEqual(['dark', null])
    } finally {
      window.removeEventListener(themeChangeEvent, reader)
    }
  })
})
