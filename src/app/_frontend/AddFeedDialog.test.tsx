// @vitest-environment jsdom
//
// Each opening of the Add feed dialog starts from what the reader is looking at
// NOW. The dialog's owner is mounted for the life of the reader page, so anything
// it keeps between openings is a value from an earlier view.

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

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

afterEach(cleanup)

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
})
