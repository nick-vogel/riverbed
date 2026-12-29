// @vitest-environment jsdom
//
// Reading and saving through the real `/demo`, on its real fixture adapter
// (riverbed#8). `/demo` and `/reader` render the same reading modules, so what
// is held here about the list, the article, the note and the Outbox is held for
// both. The assertion contract is `src/test/renderDom.ts`'s.
//
// Geometry is not here, because jsdom performs no layout. That the article stays
// still, and that the note is beside it or below it, is `gate-reading-first.mjs`.

import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderDom } from '../../test/renderDom'
import { DemoBody } from './demo'
import type { MarkAction } from './reader/adapter'

/** Set per test: the next this-many saves are refused by the adapter. */
const control = vi.hoisted(() => ({
  refuseSaves: 0,
  refuseMarks: false,
  folderEditing: false,
  /** When set, a save that is not refused waits for this first. */
  held: null as Promise<void> | null,
}))

vi.mock('./readerFixtureAdapter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./readerFixtureAdapter')>()
  return {
    ...actual,
    createFixtureAdapter: () => {
      const adapter = actual.createFixtureAdapter()
      return {
        ...adapter,
        capabilities: { ...adapter.capabilities, folderEditing: control.folderEditing },
        mark: (itemId: string, action: MarkAction) =>
          control.refuseMarks ? Promise.reject(new Error('refused by the test')) : adapter.mark(itemId, action),
        save: (itemId: string, why: string) => {
          if (control.refuseSaves === 0) return Promise.resolve(control.held).then(() => adapter.save(itemId, why))
          control.refuseSaves -= 1
          return Promise.reject(new Error('refused by the test'))
        },
      }
    },
  }
})

const DESKTOP_WIDTH_PX = 1280
const STORY = "Apple's next chip is a bet on on-device AI"
const WORDS = 'Privacy and latency decide the next platform'

beforeAll(() => {
  // The list is virtualized and renders only the rows its viewport has room for.
  // jsdom reports every box as 0px, so without a height there are no rows.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 900 })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 900 })
  // River's auto-mark watches rows leave the top of the list. Nothing scrolls in
  // jsdom, so an observer that never reports is the true answer.
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
})

beforeEach(() => {
  control.refuseSaves = 0
  control.refuseMarks = false
  control.folderEditing = false
  control.held = null
  vi.spyOn(console, 'error').mockImplementation(() => {}) // the mutation core logs a refused save
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const renderDemo = async () => {
  renderDom(<DemoBody />, DESKTOP_WIDTH_PX)
  await screen.findByRole('heading', { name: STORY })
}

const openStory = async () => {
  await renderDemo()
  fireEvent.click(screen.getByRole('heading', { name: STORY }))
  const article = await screen.findByRole('dialog', { name: STORY })
  await within(article).findByText(/The headline number is raw performance/)
  return article
}

const openNote = async () => {
  const article = await openStory()
  fireEvent.click(within(article).getAllByRole('button', { name: 'Save' })[0]!)
  return { article, why: within(article).getByRole('textbox', { name: 'Why keep this?' }) }
}

const openOutbox = async () => {
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Back' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  fireEvent.click(screen.getByTestId('nav-outbox'))
  return screen.findByTestId('outbox-item')
}

/** A one-finger horizontal drag across an element. */
const drag = (el: Element, fromX: number, toX: number) => {
  act(() => {
    const down = [{ clientX: fromX, clientY: 300 }]
    fireEvent.touchStart(el, { touches: down, changedTouches: down })
    fireEvent.touchEnd(el, { changedTouches: [{ clientX: toX, clientY: 300, target: el }] })
  })
}

describe('stories are text', () => {
  // The fixture feeds DO carry favicons, so an image here is one the reader drew.
  it.each(['Condensed', 'Comfortable', 'Full', 'Grid'])('names the source in words in the %s list, with no publisher image', async (view) => {
    await renderDemo()
    fireEvent.click(screen.getByRole('button', { name: view }))

    const story = screen.getByRole('row', { name: new RegExp(STORY) })
    expect(within(story).getByText('The Verge')).toBeTruthy()
    expect(story.querySelectorAll('img')).toHaveLength(0)
  })

  it('marks every feed in the sidebar with the same neutral glyph', async () => {
    await renderDemo()

    for (const feed of ['The Verge', 'Ars Technica']) {
      const row = screen.getByTitle(feed)
      expect(within(row).getByTestId('feed-glyph')).toBeTruthy()
      expect(row.querySelectorAll('img')).toHaveLength(0)
    }
  })

  it('uses the glyph in a feed\'s menu too', async () => {
    control.folderEditing = true
    await renderDemo()
    fireEvent.keyDown(screen.getByRole('button', { name: 'Manage The Verge' }), { key: 'Enter' })

    const menu = await screen.findByRole('menu')
    expect(within(menu).getByText('The Verge')).toBeTruthy()
    expect(menu.querySelectorAll('svg').length).toBeGreaterThan(0)
    expect(menu.querySelectorAll('img')).toHaveLength(0)
  })
})

describe('the reading scope', () => {
  it('says how much is unread beside the name of what is open', async () => {
    await renderDemo()
    expect(within(screen.getByTestId('scope-strip')).getByText('(6)')).toBeTruthy()
  })
})

describe('saving from an open article', () => {
  it('opens a labelled why-line with the focus in it', async () => {
    const { why } = await openNote()
    expect(document.activeElement).toBe(why)
  })

  it('saves on Enter, and the Outbox leads with the words', async () => {
    const { article, why } = await openNote()
    fireEvent.change(why, { target: { value: WORDS } })
    fireEvent.keyDown(why, { key: 'Enter' })
    await waitFor(() => expect(within(article).queryByRole('textbox')).toBeNull())

    const saved = await openOutbox()
    const words = within(saved).getByText(WORDS, { selector: 'p' })
    const title = within(saved).getByText(STORY, { selector: 'p' })
    expect(words.compareDocumentPosition(title)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(saved.querySelectorAll('img')).toHaveLength(0)
  })

  it('leaves the Enter that accepts an input-method word to the input method', async () => {
    const { article, why } = await openNote()
    fireEvent.change(why, { target: { value: 'かわ' } })
    fireEvent.keyDown(why, { key: 'Enter', isComposing: true })
    expect(within(article).getByRole('textbox')).toBe(why)
  })

  it('refuses a blank note and says so on the field', async () => {
    const { article, why } = await openNote()
    fireEvent.keyDown(why, { key: 'Enter' })

    expect(within(article).getByRole('alert').textContent).toBe('A why-line is required.')
    expect(within(article).getByRole('textbox', { description: /A why-line is required\./ })).toBe(why)
  })

  it('keeps what is typed when Save is pressed again', async () => {
    const { article, why } = await openNote()
    fireEvent.change(why, { target: { value: WORDS } })
    fireEvent.click(within(article).getAllByRole('button', { name: 'Save' })[0]!)
    expect(within(article).getByRole<HTMLTextAreaElement>('textbox').value).toBe(WORDS)
  })

  it('keeps drafts separate when paging and forgets a canceled draft', async () => {
    const { article, why } = await openNote()
    fireEvent.change(why, { target: { value: WORDS } })
    fireEvent.click(within(article).getByTestId('next-article'))
    await within(article).findByText('The browser is quietly becoming an operating system')
    fireEvent.keyDown(document, { key: 's' })
    const second = within(article).getByRole<HTMLTextAreaElement>('textbox')
    expect(second.value).toBe('')
    fireEvent.change(second, { target: { value: 'The desktop analogy' } })
    fireEvent.click(within(article).getByTestId('prev-article'))
    await within(article).findByText(/The headline number is raw performance/)
    fireEvent.click(within(article).getByTestId('save-top'))
    expect(within(article).getByRole<HTMLTextAreaElement>('textbox').value).toBe(WORDS)
    fireEvent.click(within(article).getByTestId('cancel-save'))
    fireEvent.click(within(article).getByTestId('save-top'))
    expect(within(article).getByRole<HTMLTextAreaElement>('textbox').value).toBe('')
  })

  it('closes the note when you page away, and keeps the words for the next Save', async () => {
    const { article, why } = await openNote()
    fireEvent.change(why, { target: { value: WORDS } })
    fireEvent.click(within(article).getByTestId('next-article'))
    await within(article).findByText('The browser is quietly becoming an operating system')
    fireEvent.click(within(article).getByTestId('prev-article'))
    await within(article).findByText(/The headline number is raw performance/)
    expect(within(article).queryByRole('textbox')).toBeNull()
    fireEvent.click(within(article).getByTestId('save-top'))
    expect(within(article).getByRole<HTMLTextAreaElement>('textbox').value).toBe(WORDS)
  })

  it('opens a pending note for editing and updates just that capture', async () => {
    const { article, why } = await openNote()
    fireEvent.change(why, { target: { value: WORDS } })
    fireEvent.keyDown(why, { key: 'Enter' })
    await screen.findByTestId('outbox-pending-count')

    fireEvent.click(within(article).getByTestId('save-top'))
    const editor = within(article).getByRole<HTMLTextAreaElement>('textbox')
    expect(editor.value).toBe(WORDS)
    expect(within(article).getByTestId('save-note').textContent).toContain('update')
    const edited = `${WORDS} on the device.`
    fireEvent.change(editor, { target: { value: edited } })
    fireEvent.keyDown(editor, { key: 'Enter' })
    await openOutbox()
    // The fixture adapter replaces the row when the edit settles.
    await waitFor(() => expect(screen.getByTestId('outbox-why').textContent).toBe(edited))
    expect(screen.getByTestId('outbox-capture').textContent).toContain(`why: ${edited}`)
    expect(screen.getAllByTestId('outbox-item')).toHaveLength(1)
  })

  it('gives back the words of a save that failed, and sends them on the retry', async () => {
    control.refuseSaves = 1
    const { article, why } = await openNote()
    fireEvent.change(why, { target: { value: WORDS } })
    fireEvent.keyDown(why, { key: 'Enter' })

    const alert = await within(article).findByRole('alert')
    expect(within(alert).getByRole('button', { name: 'Retry' })).toBeTruthy()

    fireEvent.click(within(article).getAllByRole('button', { name: 'Save' })[0]!)
    const again = within(article).getByRole<HTMLTextAreaElement>('textbox')
    expect(again.value).toBe(WORDS)
    fireEvent.keyDown(again, { key: 'Enter' })
    await waitFor(() => expect(within(article).queryByRole('alert')).toBeNull())

    expect(within(await openOutbox()).getByText(WORDS, { selector: 'p' })).toBeTruthy()
  })

  /** Types into this article's note, then pages away and back without saving. */
  const leaveUnsaved = async (article: HTMLElement, words: string) => {
    fireEvent.click(within(article).getByTestId('save-top'))
    fireEvent.change(within(article).getByRole('textbox'), { target: { value: words } })
    fireEvent.click(within(article).getByTestId('next-article'))
    await within(article).findByText('The browser is quietly becoming an operating system')
    fireEvent.click(within(article).getByTestId('prev-article'))
    await within(article).findByText(/The headline number is raw performance/)
  }

  const failedSave = async () => {
    control.refuseSaves = 1
    const { article, why } = await openNote()
    fireEvent.change(why, { target: { value: WORDS } })
    fireEvent.keyDown(why, { key: 'Enter' })
    await within(article).findByTestId('sheet-save-failed')
    return article
  }

  const reopenedWords = (article: HTMLElement) => {
    fireEvent.click(within(article).getByTestId('save-top'))
    return within(article).getByRole<HTMLTextAreaElement>('textbox').value
  }

  it('reopens on the words a Retry saved, not on an edit abandoned before it', async () => {
    const article = await failedSave()
    await leaveUnsaved(article, 'an edit I gave up on')
    fireEvent.click(within(article).getByTestId('sheet-save-retry'))
    await screen.findByTestId('outbox-pending-count')

    expect(reopenedWords(article)).toBe(WORDS)
  })

  it('keeps words typed while a save is still on its way', async () => {
    const LATER = 'a better line, typed during the save'
    // From Recently read, because that list keeps a story while its save is out.
    // Unread lets go of it at once, so there is no way back to it there.
    fireEvent.click(within(await openStory()).getAllByRole('button', { name: 'Mark read' })[0]!)
    fireEvent.click(screen.getByTestId('close-article'))
    fireEvent.click(await screen.findByTestId('nav-recently-read'))
    const reopen = async () => {
      fireEvent.click(await within(await screen.findByTestId('history-list')).findByText(STORY))
      return screen.findByRole('dialog', { name: STORY })
    }
    let land = () => {}
    control.held = new Promise((resolve) => { land = resolve })

    const article = await reopen()
    fireEvent.click(within(article).getByTestId('save-top'))
    fireEvent.change(within(article).getByRole('textbox'), { target: { value: WORDS } })
    fireEvent.keyDown(within(article).getByRole('textbox'), { key: 'Enter' })
    fireEvent.click(within(article).getByTestId('save-top'))
    fireEvent.change(within(article).getByRole('textbox'), { target: { value: LATER } })
    fireEvent.click(within(article).getByTestId('close-article'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    land()
    await screen.findByTestId('outbox-pending-count')

    expect(reopenedWords(await reopen())).toBe(LATER)
  })
})

// The unread list is not on screen in these two views (riverbed#65).
describe.each(['nav-outbox', 'nav-recently-read'])('shortcuts, with %s open', (nav) => {
  it.each([
    ['m', 'marks no hidden article read'],
    ['o', 'opens no hidden article'],
    ['s', 'opens no note on a hidden article'],
  ])('%s %s', async (key) => {
    await renderDemo()
    fireEvent.click(screen.getByTestId(nav))
    await waitFor(() => expect(screen.queryByRole('heading', { name: STORY })).toBeNull())
    fireEvent.keyDown(document, { key: 'j' })
    fireEvent.keyDown(document, { key })
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(screen.getByTestId('feed-row-all'))
    expect(await screen.findByRole('heading', { name: STORY })).toBeTruthy()
    expect(screen.queryByRole('textbox', { name: 'Why keep this?' })).toBeNull()
  })
})

// The article owns the shortcuts while it is open, as it does in the reader
// (riverbed#38).
describe('shortcuts, with an article open', () => {
  const SECOND = 'The browser is quietly becoming an operating system'
  const press = (key: string) => fireEvent.keyDown(document, { key })
  const closeArticle = async () => {
    fireEvent.click(screen.getByTestId('close-article'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  }

  it('pages with the arrow keys, and stops at the first article', async () => {
    await openStory()
    press('ArrowRight')
    expect(await screen.findByRole('dialog', { name: SECOND })).toBeTruthy()
    press('ArrowLeft')
    expect(await screen.findByRole('dialog', { name: STORY })).toBeTruthy()
    press('ArrowLeft')
    expect(screen.getByRole('dialog', { name: STORY })).toBeTruthy()
  })

  it('marks the open article, not a row behind it', async () => {
    const article = await openStory()
    press('j')
    press('m')
    expect((await within(article).findAllByRole('button', { name: 'Mark unread' })).length).toBeGreaterThan(0)

    await closeArticle()
    expect(screen.queryByRole('heading', { name: STORY })).toBeNull()
    expect(screen.getByRole('heading', { name: SECOND })).toBeTruthy()
  })

  it('does not swap the open article for a row behind it', async () => {
    await openStory()
    press('j')
    press('o')
    expect(screen.getByRole('dialog', { name: STORY })).toBeTruthy()
  })

  it('leaves the article unread when m is pressed with the note open', async () => {
    const { article } = await openNote()
    press('m')
    expect(within(article).getAllByRole('button', { name: 'Mark read' }).length).toBeGreaterThan(0)
  })

  describe('paging, and what it marks read', () => {
    /** The mode control is out of reach behind an open article, so it is set first. */
    const openIn = async (mode: 'River' | 'Triage', story: (titles: string[]) => string) => {
      await renderDemo()
      fireEvent.click(within(screen.getByTestId('mode-toggle')).getByRole('button', { name: mode }))
      const rows = screen.getAllByRole('row').map((row) => within(row).getByRole('heading'))
      const title = story(rows.map((row) => row.textContent!))
      fireEvent.click(screen.getByRole('heading', { name: title }))
      return { title, article: await screen.findByRole('dialog', { name: title }) }
    }
    const recentlyRead = async () => {
      if (screen.queryByRole('dialog')) await closeArticle()
      fireEvent.click(screen.getByTestId('nav-recently-read'))
      await act(() => new Promise<void>((done) => setTimeout(done, 50)))
      return screen.queryAllByTestId('history-item').map((row) => row.querySelector('p')!.textContent)
    }

    it('River marks the article you page on from, and keeps your place', async () => {
      await openIn('River', () => STORY)
      press('ArrowRight')
      const article = await screen.findByRole('dialog', { name: SECOND })
      expect(within(article).getAllByText('2 of 6').length).toBeGreaterThan(0)
      expect(await recentlyRead()).toEqual([STORY])
    })

    it.each([
      ['River', 'back', 'ArrowLeft', SECOND, STORY],
      ['Triage', 'on', 'ArrowRight', STORY, SECOND],
    ] as const)('%s marks nothing when you page %s', async (mode, _way, arrow, from, to) => {
      await openIn(mode, () => from)
      press(arrow)
      await screen.findByRole('dialog', { name: to })
      expect(await recentlyRead()).toEqual([])
    })

    it('the right arrow on the last article does nothing in River', async () => {
      const { title } = await openIn('River', (titles) => titles.at(-1)!)
      press('ArrowRight')
      expect(screen.getByRole('dialog', { name: title })).toBeTruthy()
      expect(await recentlyRead()).toEqual([])
    })

    it('a swipe on past the last article marks it in River, and closes it', async () => {
      const { title, article } = await openIn('River', (titles) => titles.at(-1)!)
      drag(within(article).getAllByRole('heading')[0]!, 300, 120)
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(await recentlyRead()).toEqual([title])
    })
  })

  describe('opened from Recently read', () => {
    const THIRD = 'Why every gadget wants to be a subscription'
    const openRecentlyRead = async () => {
      await renderDemo()
      for (const title of [STORY, SECOND, THIRD]) {
        press('j')
        press('m')
        await waitFor(() => expect(screen.queryByRole('heading', { name: title })).toBeNull())
        await act(() => new Promise<void>((done) => setTimeout(done, 5))) // `readAt` orders the list, to the millisecond
      }
      fireEvent.click(screen.getByTestId('nav-recently-read'))
      await waitFor(() => expect(listed()).toEqual([THIRD, SECOND, STORY]))
    }
    const listed = () => screen.queryAllByTestId('history-item').map((row) => row.querySelector('p')!.textContent)
    const openRow = async (title: string) => {
      fireEvent.click(within(screen.getByTestId('history-list')).getByText(title))
      return screen.findByRole('dialog', { name: title })
    }

    it('m moves on to the next story, and the arrow keys still page', async () => {
      await openRecentlyRead()
      await openRow(SECOND)
      press('m')
      expect(await screen.findByRole('dialog', { name: STORY })).toBeTruthy()
      await waitFor(() => expect(listed()).toEqual([THIRD, STORY]))

      press('ArrowLeft')
      expect(await screen.findByRole('dialog', { name: THIRD })).toBeTruthy()
    })

    it('m goes back a story at the end of the list, and closes the article when none is left', async () => {
      await openRecentlyRead()
      await openRow(STORY)
      for (const [next, left] of [[SECOND, [THIRD, SECOND]], [THIRD, [THIRD]]] as const) {
        press('m')
        expect(await screen.findByRole('dialog', { name: next })).toBeTruthy()
        await waitFor(() => expect(listed()).toEqual(left))
      }

      press('m')
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      await waitFor(() => expect(listed()).toEqual([]))
    })

    it.each([
      ['back', 'ArrowRight', STORY, THIRD],
      ['forward', 'ArrowLeft', THIRD, STORY],
    ])('m steps %s over a story whose own un-read has not settled', async (_way, arrow, neighbour, left) => {
      await openRecentlyRead()
      await openRow(SECOND)
      press('m')
      press(arrow)
      expect(await screen.findByRole('dialog', { name: neighbour })).toBeTruthy()
      press('m')

      expect(await screen.findByRole('dialog', { name: left })).toBeTruthy()
      await waitFor(() => expect(listed()).toEqual([left]))
    })

    it('stays on the story, and keeps it listed, when m fails', async () => {
      await openRecentlyRead()
      await openRow(SECOND)
      control.refuseMarks = true
      press('m')
      await act(() => new Promise<void>((done) => setTimeout(done, 600)))

      const article = screen.getByRole('dialog', { name: SECOND })
      expect(within(article).getAllByText('2 of 3').length).toBeGreaterThan(0)
      expect(listed()).toEqual([THIRD, SECOND, STORY])
    })

    it('puts a story un-read with m back in the unread list', async () => {
      await openRecentlyRead()
      await openRow(SECOND)
      press('m')
      expect(await screen.findByRole('dialog', { name: STORY })).toBeTruthy()

      await closeArticle()
      fireEvent.click(screen.getByTestId('feed-row-all'))
      expect(await screen.findByRole('heading', { name: SECOND })).toBeTruthy()
      expect(screen.queryByRole('heading', { name: STORY })).toBeNull()
    })

    it('Mark unread on a row opens nothing', async () => {
      await openRecentlyRead()
      fireEvent.click(within(screen.getAllByTestId('history-item')[0]!).getByTestId('mark-unread'))
      await waitFor(() => expect(listed()).toEqual([SECOND, STORY]))
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  })
})

describe('touch, with a note open', () => {
  it('does not turn the page when a finger drags across the note', async () => {
    const { why } = await openNote()
    drag(why, 300, 120)
    expect(screen.getByRole('dialog', { name: STORY })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Why keep this?' })).toBe(why)
  })
})
