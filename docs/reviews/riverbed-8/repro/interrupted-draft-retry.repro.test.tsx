// @vitest-environment jsdom
//
// Adversarial repro (riverbed#8): after a failed save, if the reader reopens
// Save, edits the draft, pages away (stashing the edit in `interruptedDrafts`),
// returns and clicks Retry so the original save succeeds, reopening Save to
// edit the saved Outbox capture restores the stale pre-retry draft instead of
// the words that actually landed in the Outbox.

import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { DemoBody } from '../../../../src/app/_frontend/demo'
import { renderDom } from '../../../../src/test/renderDom'

const control = vi.hoisted(() => ({ refuseSaves: 0 }))

vi.mock('../../../../src/app/_frontend/readerFixtureAdapter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/app/_frontend/readerFixtureAdapter')>()
  return {
    ...actual,
    createFixtureAdapter: () => {
      const adapter = actual.createFixtureAdapter()
      return {
        ...adapter,
        save: (itemId: string, why: string) => {
          if (control.refuseSaves === 0) return adapter.save(itemId, why)
          control.refuseSaves -= 1
          return Promise.reject(new Error('refused by repro'))
        },
      }
    },
  }
})

const STORY_1 = "Apple's next chip is a bet on on-device AI"
const STORY_2 = 'The browser is quietly becoming an operating system'

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 900 })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 900 })
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
})

beforeEach(() => {
  control.refuseSaves = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('riverbed#8 adversarial repro: stale interrupted draft survives successful Retry', () => {
  it('reopening Save after a successful Retry loads the saved Outbox note, not the superseded pre-retry draft', async () => {
    control.refuseSaves = 1
    renderDom(<DemoBody />, 1280)
    await screen.findByRole('heading', { name: STORY_1 })

    fireEvent.click(screen.getByRole('heading', { name: STORY_1 }))
    const article = await screen.findByRole('dialog', { name: STORY_1 })
    await within(article).findByTestId('article-content')

    // 1. Initial save fails; failedSaves[id] records 'original saved words'.
    fireEvent.click(within(article).getByTestId('save-top'))
    fireEvent.change(within(article).getByTestId('why-input'), { target: { value: 'original saved words' } })
    fireEvent.keyDown(within(article).getByTestId('why-input'), { key: 'Enter' })
    await within(article).findByTestId('sheet-save-failed')

    // 2. Reopen Save, edit the draft, then page away without saving or cancelling.
    //    useSavePrompt stashes 'abandoned half-typed edit' into interruptedDrafts.
    fireEvent.click(within(article).getByTestId('save-top'))
    fireEvent.change(within(article).getByTestId('why-input'), { target: { value: 'abandoned half-typed edit' } })
    fireEvent.click(within(article).getByTestId('next-article'))
    await within(article).findByText(STORY_2)
    fireEvent.click(within(article).getByTestId('prev-article'))
    await within(article).findByText(STORY_1)

    // 3. Retry succeeds: 'original saved words' is now in the Outbox.
    fireEvent.click(await within(article).findByTestId('sheet-save-retry'))
    await waitFor(() => expect(within(article).queryByTestId('sheet-save-failed')).toBeNull())
    await screen.findByTestId('outbox-pending-count')

    // 4. Reopen Save to inspect/amend the Outbox capture.
    fireEvent.click(within(article).getByTestId('save-top'))
    expect((within(article).getByTestId('why-input') as HTMLTextAreaElement).value).toBe('original saved words')
  })
})
