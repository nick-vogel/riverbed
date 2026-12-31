// @vitest-environment jsdom
//
// `/demo` is server rendered, and the server cannot know the stored theme. The
// first client render has to match the server's, and the stored theme has to be
// on the reading surface once hydration is done.
//
// The assertion on `data-theme` is on the attribute because the attribute is the
// contract: every theme token in globals.css is selected by it. What the tokens
// then look like is `scripts/gate-demo-chrome.mjs`'s job.

import { act } from '@testing-library/react'
import { hydrateRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { applyThemePref } from '../../providers/Theme/shared'
import { stubMatchMedia } from '../../test/renderDom'
import { DemoBody } from './DemoPage'

let root: Root | undefined

// jsdom has no IntersectionObserver. The demo builds one for scroll-past marking,
// which plays no part here.
vi.stubGlobal(
  'IntersectionObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)

afterEach(() => {
  act(() => root?.unmount())
  document.body.replaceChildren()
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe('/demo with a stored theme', () => {
  it('hydrates without a mismatch and then shows the stored theme', async () => {
    stubMatchMedia(1280)
    const host = document.createElement('div')
    document.body.append(host)
    // Nothing is stored yet, which is what the server sees for every visitor.
    host.innerHTML = renderToString(<DemoBody />)

    applyThemePref('dark')
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    await act(async () => {
      root = hydrateRoot(host, <DemoBody />)
    })

    expect(host.querySelector('[data-reader-root]')?.getAttribute('data-theme')).toBe('dark')
    expect(errors.mock.calls.map(([message]) => String(message)).filter((m) => /hydrat/i.test(m))).toEqual([])
  })
})
