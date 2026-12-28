// @vitest-environment jsdom
//
// The three breaks of the adversarial pass on riverbed#38. Each fails on 4ca10df.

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
const listed = () => screen.queryAllByTestId('history-item').map((row) => row.querySelector('p')!.textContent)
const renderDemo = async () => {
  renderDom(<DemoBody />, 1280)
  await screen.findByRole('heading', { name: FIRST })
}
const openRecentlyRead = async () => {
  await renderDemo()
  for (const title of [FIRST, SECOND, THIRD]) {
    press('j'); press('m')
    await waitFor(() => expect(screen.queryByRole('heading', { name: title })).toBeNull())
    await wait(5)
  }
  await wait(400)
  fireEvent.click(screen.getByTestId('nav-recently-read'))
  await waitFor(() => expect(listed()).toEqual([THIRD, SECOND, FIRST]))
}
const openRow = async (title: string) => {
  fireEvent.click(within(screen.getByTestId('history-list')).getByText(title))
  return screen.findByRole('dialog', { name: title })
}

it('finding 2: m, right arrow, m inside the write window never opens a story that is already unread', async () => {
  await openRecentlyRead()
  await openRow(SECOND)
  press('m'); await wait(50)
  press('ArrowRight'); await screen.findByRole('dialog', { name: FIRST }); await wait(50)
  press('m'); await wait(900)
  expect(listed()).toEqual([THIRD])
  expect(screen.getByRole('dialog', { name: THIRD })).toBeTruthy()
})

it('finding 1: a story un-read with m in Recently read is back in the unread list', async () => {
  await openRecentlyRead()
  await openRow(SECOND)
  press('m'); await screen.findByRole('dialog', { name: FIRST }); await wait(100)
  fireEvent.click(screen.getByTestId('close-article'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  fireEvent.click(screen.getByTestId('feed-row-all'))
  await wait(400)
  expect(screen.queryByRole('heading', { name: SECOND })).toBeTruthy()
})

it('finding 3: in River the right arrow marks the article it leaves as read', async () => {
  await renderDemo()
  fireEvent.click(within(screen.getByTestId('mode-toggle')).getByRole('button', { name: 'River' }))
  fireEvent.click(screen.getByRole('heading', { name: FIRST }))
  await screen.findByRole('dialog', { name: FIRST })
  press('ArrowRight'); await screen.findByRole('dialog', { name: SECOND }); await wait(500)
  fireEvent.click(screen.getByTestId('close-article'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  fireEvent.click(screen.getByTestId('nav-recently-read'))
  await wait(100)
  expect(listed()).toEqual([FIRST])
})
