// @vitest-environment jsdom
// Repro for pre-PR review 3, Finding 1 (MEDIUM):
// AddFeedDialog fails to reset folder, retry URL, and post limit when reopened
// while Radix DialogContent is still running its 200ms CSS exit animation.

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AddFeedDialog } from '../../../../src/app/_frontend/AddFeedDialog'

const FOLDERS = [
  { id: 'folder-x', name: 'Folder X' },
  { id: 'folder-y', name: 'Folder Y' },
]

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('AddFeedDialog fast reopen during CSS exit animation', () => {
  it('resets folder, retry URL, and post limit when reopened before exit animationend', () => {
    const realGetComputedStyle = window.getComputedStyle.bind(window)
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const style = realGetComputedStyle(el, pseudo)
      if (el instanceof HTMLElement && el.getAttribute('data-testid') === 'add-feed-dialog') {
        return new Proxy(style, {
          get(target, prop) {
            if (prop === 'animationName') {
              return el.getAttribute('data-state') === 'closed' ? 'exit' : 'enter'
            }
            const value = Reflect.get(target, prop)
            return typeof value === 'function' ? value.bind(target) : value
          },
        })
      }
      return style
    })

    const { rerender } = render(
      <AddFeedDialog
        open={true}
        onOpenChange={() => {}}
        folders={FOLDERS}
        defaultFolderId="folder-x"
        initialUrl={null}
        onAddFeed={() => {}}
        onImportOpml={() => {}}
      />,
    )

    fireEvent.change(screen.getByRole('textbox', { name: 'Feed or site URL' }), {
      target: { value: 'https://stale.example' },
    })
    fireEvent.change(screen.getByTestId('post-limit-url'), { target: { value: '50' } })
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Add to folder' }).selectedOptions[0].text).toBe(
      'Folder X',
    )

    rerender(
      <AddFeedDialog
        open={false}
        onOpenChange={() => {}}
        folders={FOLDERS}
        defaultFolderId="folder-x"
        initialUrl={null}
        onAddFeed={() => {}}
        onImportOpml={() => {}}
      />,
    )

    rerender(
      <AddFeedDialog
        open={true}
        onOpenChange={() => {}}
        folders={FOLDERS}
        defaultFolderId="folder-y"
        initialUrl="https://failed.example"
        onAddFeed={() => {}}
        onImportOpml={() => {}}
      />,
    )

    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Add to folder' }).selectedOptions[0].text).toBe(
      'Folder Y',
    )
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Feed or site URL' }).value).toBe(
      'https://failed.example',
    )
    expect(screen.getByTestId<HTMLSelectElement>('post-limit-url').value).not.toBe('50')
  })
})
