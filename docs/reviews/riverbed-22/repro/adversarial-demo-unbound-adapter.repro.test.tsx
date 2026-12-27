// @vitest-environment jsdom
// Repro for pre-PR review 3, Finding 5 (LOW):
// DemoBody passes adapter.getThemePref and adapter.subscribeTheme unbound to
// useSyncExternalStore, throwing if a ReaderAdapter implementation relies on `this`.

import { cleanup, render } from '@testing-library/react'
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ThemePref } from '../../../../src/providers/Theme/shared'
import { stubMatchMedia } from '../../../../src/test/renderDom'

vi.mock('../../../../src/app/_frontend/readerFixtureAdapter', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../../src/app/_frontend/readerFixtureAdapter')>()
  return {
    ...real,
    createFixtureAdapter: () => {
      const base = real.createFixtureAdapter()
      return {
        ...base,
        _pref: 'dark' as ThemePref,
        getThemePref() {
          return this._pref
        },
        subscribeTheme(_onChange: (p: ThemePref) => void) {
          void this._pref
          return () => {}
        },
      }
    },
  }
})

import { DemoBody } from '../../../../src/app/_frontend/demo'

vi.stubGlobal(
  'IntersectionObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('DemoBody ReaderAdapter method binding', () => {
  it('invokes adapter.getThemePref and adapter.subscribeTheme with `adapter` as `this`', () => {
    stubMatchMedia(1280)
    expect(() => render(<DemoBody />)).not.toThrow()
  })
})
