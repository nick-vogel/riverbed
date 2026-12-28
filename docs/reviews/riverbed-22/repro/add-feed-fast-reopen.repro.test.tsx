// @vitest-environment jsdom
import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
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

describe('Finding 2 repro: AddFeedDialog reopened before 200ms exit animation ends', () => {
  it('picks up the new defaultFolderId when reopened during Radix unmountSuspended', () => {
    const realGetComputedStyle = window.getComputedStyle.bind(window)
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const style = realGetComputedStyle(el, pseudo)
      if ((el as HTMLElement)?.dataset?.testid !== 'add-feed-dialog') return style
      return new Proxy(style, {
        get(target, prop) {
          if (prop === 'animationName') {
            return (el as HTMLElement).dataset.state === 'closed' ? 'exit' : 'enter'
          }
          const val = Reflect.get(target, prop, target)
          return typeof val === 'function' ? val.bind(target) : val
        },
      })
    })

    const dialog = (open: boolean, defaultFolderId: string | null) => (
      <AddFeedDialog
        open={open}
        onOpenChange={() => {}}
        folders={FOLDERS}
        defaultFolderId={defaultFolderId}
        onAddFeed={() => {}}
        onImportOpml={() => {}}
      />
    )

    const { rerender } = render(dialog(true, 'folder-x'))
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Add to folder' }).selectedOptions[0].text).toBe(
      'Folder X',
    )

    rerender(dialog(false, 'folder-x'))
    rerender(dialog(true, 'folder-y'))
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Add to folder' }).selectedOptions[0].text).toBe(
      'Folder Y',
    )
  })
})
