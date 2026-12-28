// @vitest-environment jsdom
// Repro for pre-PR review 3, Finding 4 (LOW):
// Unmounting one of two mounted useIsMobile consumers clears the module-level
// `watched` MediaQueryList, causing the remaining consumer to call
// mdMediaQuery() (and getComputedStyle) on every subsequent render.

import { cleanup, render } from '@testing-library/react'
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useIsMobile } from '../../../../src/hooks/use-mobile'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('useIsMobile shared MediaQueryList ref-counting', () => {
  it('keeps reusing the cached MediaQueryList when a second consumer unmounts', () => {
    const getComputedStyleSpy = vi.spyOn(window, 'getComputedStyle')
    window.matchMedia = (q: string) =>
      ({
        matches: true,
        media: q,
        onchange: null,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
        dispatchEvent: () => false,
      }) as MediaQueryList

    function Consumer({ tick }: { tick: number }) {
      const mobile = useIsMobile()
      return <span data-tick={tick}>{String(mobile)}</span>
    }

    const a = render(<Consumer tick={1} />)
    const b = render(<Consumer tick={1} />)
    b.unmount()

    getComputedStyleSpy.mockClear()
    a.rerender(<Consumer tick={2} />)
    a.rerender(<Consumer tick={3} />)
    expect(getComputedStyleSpy).toHaveBeenCalledTimes(0)
  })
})
