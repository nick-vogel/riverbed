// @vitest-environment jsdom
//
// The trace is read on a phone and sent by hand, so a copy that did not happen has
// to say so (riverbed#61). The browser gives no clipboard on an insecure address,
// and refuses a write when the page is not in front.
//
// WHAT THIS CANNOT OBSERVE. The clipboard is a stand-in, and no gate presses Copy.

import { act, cleanup, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { renderDom } from '../../test/renderDom'
import { RetirementTracePanel } from './RetirementTracePanel'

const refuse = () => Promise.reject(new DOMException('Document is not focused.', 'NotAllowedError'))

const setClipboard = (clipboard: { writeText: () => Promise<void> } | undefined) =>
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true })

const press = (name: string) => act(async () => screen.getByRole('button', { name }).click())

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(navigator, 'clipboard')
  window.history.replaceState(null, '', '/')
  window.sessionStorage.clear()
})

it.each([
  ['there is no clipboard', undefined],
  ['the browser refuses', { writeText: refuse }],
])('says that copying failed when %s, and can be pressed again', async (_when, clipboard) => {
  window.history.replaceState(null, '', '/reader?retirementTrace=1')
  setClipboard(clipboard)
  renderDom(<RetirementTracePanel />, 390)
  await press('Copy')
  expect(screen.getByRole('button', { name: 'Copy failed' })).toBeTruthy()

  setClipboard({ writeText: vi.fn(async () => {}) })
  await press('Copy failed')
  expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy()
})
