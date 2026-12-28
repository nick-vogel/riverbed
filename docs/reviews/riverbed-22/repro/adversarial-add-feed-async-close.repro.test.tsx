// @vitest-environment jsdom
// Repro for pre-PR review 3, Finding 6 (LOW, pre-existing untouched):
// Closing AddFeedDialog while findOrCreateFolder is in flight does not cancel
// the submission; when it resolves, the stale closure calls onAddFeed and
// closes a newly reopened dialog.

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

let resolveFolder: ((v: { ok: boolean; id?: string; error?: string }) => void) | null = null

vi.mock('../../../../src/lib/addFeedActions', () => ({
  findOrCreateFolder: vi.fn(
    () =>
      new Promise<{ ok: boolean; id?: string; error?: string }>((resolve) => {
        resolveFolder = resolve
      }),
  ),
}))

import { AddFeedDialog } from '../../../../src/app/_frontend/AddFeedDialog'

const FOLDERS = [{ id: 'folder-x', name: 'Folder X' }]

afterEach(() => {
  cleanup()
  resolveFolder = null
  vi.restoreAllMocks()
})

describe('AddFeedDialog cancelled async folder creation', () => {
  it('does not submit or close a reopened dialog after the previous opening was cancelled', async () => {
    const onOpenChange = vi.fn()
    const onAddFeed = vi.fn()

    const { rerender } = render(
      <AddFeedDialog
        open={true}
        onOpenChange={onOpenChange}
        folders={FOLDERS}
        onAddFeed={onAddFeed}
        onImportOpml={() => {}}
      />,
    )

    fireEvent.change(screen.getByTestId('add-url'), { target: { value: 'https://abandoned.example' } })
    fireEvent.change(screen.getByTestId('add-folder-select'), { target: { value: '__new__' } })
    fireEvent.change(screen.getByTestId('new-folder-name'), { target: { value: 'NewOne' } })
    fireEvent.click(screen.getByTestId('add-button'))

    rerender(
      <AddFeedDialog
        open={false}
        onOpenChange={onOpenChange}
        folders={FOLDERS}
        onAddFeed={onAddFeed}
        onImportOpml={() => {}}
      />,
    )
    rerender(
      <AddFeedDialog
        open={true}
        onOpenChange={onOpenChange}
        folders={FOLDERS}
        onAddFeed={onAddFeed}
        onImportOpml={() => {}}
      />,
    )
    onOpenChange.mockClear()

    await act(async () => {
      resolveFolder?.({ ok: true, id: 'created-1' })
      await Promise.resolve()
    })

    expect(onAddFeed).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })
})
