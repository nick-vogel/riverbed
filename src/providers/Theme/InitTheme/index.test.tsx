// @vitest-environment jsdom
//
// The pages stay at opacity 0 until `<html>` carries a theme (`src/globals.css`),
// so this script has to set one even when the browser blocks storage
// (riverbed#38).
//
// WHAT THIS CANNOT OBSERVE. jsdom loads no stylesheet, so it cannot show that the
// page is visible. No gate covers blocked storage. Check it by hand: open /login
// with site data blocked in the browser settings, in the light and the dark scheme.

import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { InitTheme } from './index'

/** Runs the script a page is served with, and answers the theme it set. */
const themeAfterLoad = (systemIsDark: boolean) => {
  vi.stubGlobal('matchMedia', () => ({ matches: systemIsDark }))
  const served = new DOMParser().parseFromString(renderToStaticMarkup(<InitTheme />), 'text/html')
  new Function(served.querySelector('script')!.textContent!)()
  return document.documentElement.getAttribute('data-theme')
}

beforeEach(() => {
  window.localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('the theme a page loads with', () => {
  it.each([
    [true, 'dark'],
    [false, 'light'],
  ])('follows the system when storage is blocked (dark: %s)', (systemIsDark, theme) => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError')
    })
    expect(themeAfterLoad(systemIsDark)).toBe(theme)
  })

  it('is the stored choice when there is one', () => {
    window.localStorage.setItem('payload-theme', 'dark')
    expect(themeAfterLoad(false)).toBe('dark')
  })
})
