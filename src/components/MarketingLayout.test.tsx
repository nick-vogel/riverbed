// @vitest-environment jsdom
//
// The marketing header renders two theme toggles, one for the desktop bar and one
// for the phone header, and CSS hides one of them. Both are mounted, so a choice
// made in either has to show in both: rotating a phone swaps one for the other.
//
// jsdom applies no stylesheet, so both toggles are reachable here at once. Which
// one is visible at a width is `scripts/gate-features.mjs`'s job.

import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { applyThemePref } from '../providers/Theme/shared'
import { renderDom } from '../test/renderDom'
import { MarketingLayout } from './MarketingLayout'

const pressedThemes = () => screen.getAllByRole('button', { name: /theme$/, pressed: true }).map((b) => b.title)

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  applyThemePref('system') // the stored choice and any choice storage refused
})

describe('the two theme toggles', () => {
  it('show the same choice after one of them is used', () => {
    renderDom(<MarketingLayout>page</MarketingLayout>, 1280)
    expect(pressedThemes()).toEqual(['System theme', 'System theme'])

    fireEvent.click(screen.getAllByRole('button', { name: 'Dark theme' })[1])
    expect(pressedThemes()).toEqual(['Dark theme', 'Dark theme'])
  })

  it('and the page follow a choice made in another tab', async () => {
    renderDom(<MarketingLayout>page</MarketingLayout>, 1280)
    fireEvent.click(screen.getAllByRole('button', { name: 'Light theme' })[0])

    // What the other tab does: it writes the key, and this one hears `storage`.
    window.localStorage.setItem('payload-theme', 'dark')
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'payload-theme' })))
    expect(pressedThemes()).toEqual(['Dark theme', 'Dark theme'])
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
  })

  it('show the choice when the browser blocks storage', () => {
    const blocked = () => {
      throw new DOMException('blocked', 'SecurityError')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(blocked)
    renderDom(<MarketingLayout>page</MarketingLayout>, 1280)

    fireEvent.click(screen.getAllByRole('button', { name: 'Dark theme' })[0])
    expect(pressedThemes()).toEqual(['Dark theme', 'Dark theme'])

    fireEvent.click(screen.getAllByRole('button', { name: 'System theme' })[1])
    expect(pressedThemes()).toEqual(['System theme', 'System theme'])
  })
})
