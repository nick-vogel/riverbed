// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { AddFeedDialog } from '../../../../src/app/_frontend/AddFeedDialog'
import { renderDom } from '../../../../src/test/renderDom'

const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 60)))
const pressImport = async () => {
  const button = screen.queryByTestId<HTMLButtonElement>('opml-import')
  if (button && !button.disabled) await act(async () => button.click())
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('review 2 finding 1: a file chosen while a feed is being added can still be imported', async () => {
  let finish = (_: Response) => {}
  vi.stubGlobal('fetch', () => new Promise<Response>((done) => (finish = done)))
  const added: string[] = []
  const imported: string[] = []
  let open = true
  const dialog = () => (
    <AddFeedDialog
      open={open}
      onOpenChange={(next) => {
        open = next
        view.rerender(dialog())
      }}
      folders={[]}
      onAddFeed={(url) => added.push(url)}
      onImportOpml={(text) => imported.push(text)}
    />
  )
  const view = renderDom(dialog(), 1280)
  fireEvent.change(screen.getByLabelText('Feed or site URL'), { target: { value: 'https://wanted.example' } })
  fireEvent.change(screen.getByRole('combobox', { name: 'Add to folder' }), { target: { value: '__new__' } })
  fireEvent.change(screen.getByPlaceholderText('New folder name'), { target: { value: 'News' } })
  fireEvent.click(screen.getByRole('button', { name: 'Subscribe' }))
  fireEvent.mouseDown(screen.getByTestId('tab-opml'), { button: 0 })
  await settle()
  fireEvent.change(screen.getByTestId('opml-file'), { target: { files: [new File(['<opml/>'], 'a.opml')] } })
  await settle()

  await pressImport()
  finish(Response.json({ doc: { id: 'folder-1' } }, { status: 201 }))
  await settle()
  await pressImport()
  await settle()

  expect({ added, imported }).toEqual({ added: ['https://wanted.example'], imported: ['<opml/>'] })
})
