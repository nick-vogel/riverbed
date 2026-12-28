// @vitest-environment jsdom
//
// The regression found by the re-check of pre-pr-review-3. It fails on 97df4fb
// and passes on d864bf0, the parent of 4325663.

import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'

import { renderDom } from '../../../../src/test/renderDom'
import { DemoBody } from '../../../../src/app/_frontend/demo'

const FIRST = "Apple's next chip is a bet on on-device AI"
const SECOND = 'The browser is quietly becoming an operating system'
const THIRD = 'Why every gadget wants to be a subscription'

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 900 })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 900 })
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
})
beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

const press = (key: string) => fireEvent.keyDown(document, { key })
const wait = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)))

it('an un-read that settles late leaves the open, just-read article its place in the list', async () => {
  renderDom(<DemoBody />, 1280)
  await screen.findByRole('heading', { name: FIRST })
  for (const title of [FIRST, SECOND]) {
    press('j'); press('m')
    await waitFor(() => expect(screen.queryByRole('heading', { name: title })).toBeNull())
  }
  await wait(400)
  fireEvent.click(screen.getByTestId('nav-recently-read'))
  await waitFor(() => expect(screen.queryAllByTestId('history-item')).toHaveLength(2))

  fireEvent.click(within(screen.getAllByTestId('history-item')[0]!).getByTestId('mark-unread'))
  fireEvent.click(screen.getByTestId('feed-row-all'))
  fireEvent.click(await screen.findByRole('heading', { name: THIRD }))
  const article = await screen.findByRole('dialog', { name: THIRD })
  press('m')
  await wait(500)

  expect(within(article).queryAllByText(/^\d+ of \d+$/).length).toBeGreaterThan(0)
  press('ArrowRight')
  expect(screen.queryByRole('dialog', { name: THIRD })).toBeNull()
})
