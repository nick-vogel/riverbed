// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderDom } from '../../../../src/test/renderDom'
import { DemoBody } from '../../../../src/app/_frontend/demo'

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

const openStory1 = async () => {
  renderDom(<DemoBody />, 1280)
  await screen.findByRole('heading', { name: STORY_1 })
  fireEvent.click(screen.getByRole('heading', { name: STORY_1 }))
  const article = await screen.findByRole('dialog', { name: STORY_1 })
  await within(article).findByText(/The headline number is raw performance/)
  return article
}

describe('riverbed#8 save prompt repros', () => {
  it('Finding 1: paging away from an article with an open note stashes the draft and does not reopen or steal focus on return', async () => {
    const article = await openStory1()

    fireEvent.click(within(article).getByTestId('save-top'))
    const why = within(article).getByRole('textbox', { name: 'Why keep this?' })
    fireEvent.change(why, { target: { value: 'Draft on story 1' } })

    fireEvent.click(within(article).getByTestId('next-article'))
    await within(article).findByText(STORY_2)
    const bgPromptsOnStory2 = document.querySelectorAll('[data-testid="unread-list"] [data-testid="save-prompt"]').length

    fireEvent.click(within(article).getByTestId('prev-article'))
    await within(article).findByText(/The headline number is raw performance/)
    const reopened = within(article).queryByRole('textbox', { name: 'Why keep this?' })
    const stoleFocusOnReturn = Boolean(reopened) && document.activeElement === reopened

    expect({ bgPromptsOnStory2, reopenedOnReturn: Boolean(reopened), stoleFocusOnReturn }).toEqual({
      bgPromptsOnStory2: 0,
      reopenedOnReturn: false,
      stoleFocusOnReturn: false,
    })

    fireEvent.click(within(article).getByTestId('save-top'))
    expect(within(article).getByRole<HTMLTextAreaElement>('textbox', { name: 'Why keep this?' }).value).toBe('Draft on story 1')
  })

  it('Finding 2: retrying a failed save clears any stale interrupted draft so reopening Save shows the committed why-line', async () => {
    control.refuseSaves = 1
    const article = await openStory1()

    fireEvent.click(within(article).getByTestId('save-top'))
    const why1 = within(article).getByRole('textbox', { name: 'Why keep this?' })
    fireEvent.change(why1, { target: { value: 'v1 saved via retry' } })
    fireEvent.keyDown(why1, { key: 'Enter' })
    await within(article).findByTestId('sheet-save-failed')

    fireEvent.click(within(article).getByTestId('save-top'))
    const why2 = within(article).getByRole('textbox', { name: 'Why keep this?' })
    fireEvent.change(why2, { target: { value: 'v2 abandoned' } })
    fireEvent.click(within(article).getByTestId('next-article'))
    await within(article).findByText(STORY_2)
    fireEvent.click(within(article).getByTestId('save-top'))
    fireEvent.click(within(article).getByTestId('prev-article'))
    await within(article).findByText(/The headline number is raw performance/)

    fireEvent.click(await within(article).findByTestId('sheet-save-retry'))
    await waitFor(() => expect(within(article).queryByTestId('sheet-save-failed')).toBeNull())
    await screen.findByTestId('outbox-pending-count')

    fireEvent.click(within(article).getByTestId('save-top'))
    expect(within(article).getByRole<HTMLTextAreaElement>('textbox', { name: 'Why keep this?' }).value).toBe('v1 saved via retry')
  })

  it('Finding 3: opening Save inside the article sheet does not mount a duplicate SavePrompt in the background list row', async () => {
    const article = await openStory1()
    fireEvent.click(within(article).getByTestId('save-top'))
    expect(document.querySelectorAll('[data-testid="unread-list"] [data-testid="save-prompt"]')).toHaveLength(0)
  })
})
