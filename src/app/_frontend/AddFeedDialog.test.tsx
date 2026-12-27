// @vitest-environment jsdom
//
// Each opening of the Add feed dialog starts from what the reader is looking at
// NOW. The dialog's owner is mounted for the life of the reader page, so anything
// it keeps between openings is a value from an earlier view.

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AddFeedDialog } from './AddFeedDialog'

const FOLDERS = [
  { id: 'folder-x', name: 'Folder X' },
  { id: 'folder-y', name: 'Folder Y' },
]

const dialog = (props: { open: boolean; defaultFolderId?: string | null; initialUrl?: string | null }) => (
  <AddFeedDialog onOpenChange={() => {}} folders={FOLDERS} onAddFeed={() => {}} onImportOpml={() => {}} {...props} />
)

const folder = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Add to folder' }).selectedOptions[0].text
const urlField = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Feed or site URL' })

// jsdom runs no CSS, so Radix unmounts the content the moment the dialog closes.
// A browser keeps it mounted for the 200ms exit animation. Naming an animation is
// what Radix looks for, and with no `animationend` the content stays mounted.
const keepMountedWhileClosing = () => {
  const real = window.getComputedStyle.bind(window)
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
    const style = real(el, pseudo)
    if (el.getAttribute('data-testid') !== 'add-feed-dialog') return style
    return new Proxy(style, {
      get(target, prop) {
        if (prop === 'animationName') return el.getAttribute('data-state') === 'closed' ? 'exit' : 'enter'
        const value: unknown = Reflect.get(target, prop)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  })
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('opening the Add feed dialog', () => {
  it('preselects the folder being viewed at each opening', () => {
    const { rerender } = render(dialog({ open: false, defaultFolderId: null }))

    rerender(dialog({ open: true, defaultFolderId: 'folder-x' }))
    expect(folder()).toBe('Folder X')

    rerender(dialog({ open: false, defaultFolderId: 'folder-x' }))
    rerender(dialog({ open: true, defaultFolderId: 'folder-y' }))
    expect(folder()).toBe('Folder Y')
  })

  it('brings back a failed URL for the retry, then starts blank on the next opening', () => {
    const { rerender } = render(dialog({ open: true, initialUrl: 'https://failed.example' }))
    expect(urlField().value).toBe('https://failed.example')
    // Typing is not overwritten by a render of the open dialog.
    fireEvent.change(urlField(), { target: { value: 'https://fixed.example' } })
    rerender(dialog({ open: true, initialUrl: 'https://failed.example' }))
    expect(urlField().value).toBe('https://fixed.example')

    rerender(dialog({ open: false, initialUrl: null }))
    rerender(dialog({ open: true, initialUrl: null }))
    expect(urlField().value).toBe('')
  })

  it('starts fresh when reopened before the closing animation ends', () => {
    keepMountedWhileClosing()
    const postLimit = () => screen.getByTestId<HTMLSelectElement>('post-limit-url').value
    const { rerender } = render(dialog({ open: true, defaultFolderId: 'folder-x' }))
    const startingLimit = postLimit()
    fireEvent.change(urlField(), { target: { value: 'https://stale.example' } })
    fireEvent.change(screen.getByTestId('post-limit-url'), { target: { value: '50' } })
    expect(postLimit()).not.toBe(startingLimit)

    // Still on screen while it closes, with its fields as they were.
    rerender(dialog({ open: false, defaultFolderId: 'folder-x' }))
    expect(urlField().value).toBe('https://stale.example')

    rerender(dialog({ open: true, defaultFolderId: 'folder-y', initialUrl: 'https://failed.example' }))
    expect(folder()).toBe('Folder Y')
    expect(urlField().value).toBe('https://failed.example')
    expect(postLimit()).toBe(startingLimit)
  })
})
