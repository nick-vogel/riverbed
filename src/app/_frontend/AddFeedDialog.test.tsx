// @vitest-environment jsdom
//
// Each opening of the Add feed dialog starts from what the reader is looking at
// NOW. The dialog's owner is mounted for the life of the reader page, so anything
// it keeps between openings is a value from an earlier view.

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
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
  vi.unstubAllGlobals()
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

  it('sends the address for a press of Enter, and not for a key still held from the button that opened it', () => {
    const onAddFeed = vi.fn()
    render(<AddFeedDialog open onOpenChange={() => {}} folders={FOLDERS} onAddFeed={onAddFeed} onImportOpml={() => {}} initialUrl="https://failed.example" />)
    fireEvent.keyDown(urlField(), { key: 'Enter', repeat: true })
    expect(onAddFeed).not.toHaveBeenCalled()
    fireEvent.keyDown(urlField(), { key: 'Enter' })
    expect(onAddFeed).toHaveBeenCalledTimes(1)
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

// The folder routes are a stub that keeps names unique, as the real index does.
// WHAT THIS CANNOT OBSERVE: how the real server refuses a repeated name. No gate
// covers it. riverbed#45 checked it by hand against a real Mongo.
describe('adding a feed to a new folder', () => {
  const setUp = () => {
    const saved: { id: string; name: string }[] = []
    const added: { url: string; folder: string | null }[] = []
    const imported: string[] = []
    /** Set to hold or drop a create. It runs before the folder is saved. */
    const server = { beforeCreate: (): Promise<void> => Promise.resolve() }
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') {
        const name = new URL(url, 'http://localhost').searchParams.get('where[name][equals]')
        return Response.json({ docs: saved.filter((f) => f.name === name) })
      }
      await server.beforeCreate()
      const { name } = JSON.parse(String(init.body)) as { name: string }
      if (saved.some((f) => f.name === name)) {
        return Response.json({ errors: [{ message: 'Value must be unique' }] }, { status: 400 })
      }
      const doc = { id: `folder-${saved.length + 1}`, name }
      saved.push(doc)
      return Response.json({ doc }, { status: 201 })
    })
    const Owner = () => {
      const [open, setOpen] = useState(true)
      return (
        <>
          <button onClick={() => setOpen(true)}>Open again</button>
          <AddFeedDialog
            open={open}
            onOpenChange={setOpen}
            folders={FOLDERS}
            onAddFeed={(url, _limit, folderId) => added.push({ url, folder: saved.find((f) => f.id === folderId)?.name ?? null })}
            onImportOpml={(text) => imported.push(text)}
          />
        </>
      )
    }
    render(<Owner />)
    return { server, added, imported }
  }

  const subscribe = (url: string) => {
    fireEvent.change(urlField(), { target: { value: url } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Add to folder' }), { target: { value: '__new__' } })
    fireEvent.change(screen.getByPlaceholderText('New folder name'), { target: { value: 'News' } })
    fireEvent.click(screen.getByRole('button', { name: 'Subscribe' }))
  }
  const holdCreate = (server: { beforeCreate: () => Promise<void> }) => {
    let release = () => {}
    server.beforeCreate = () => new Promise((done) => (release = done))
    return async () => {
      server.beforeCreate = () => Promise.resolve()
      await act(async () => {
        release()
        await new Promise((done) => setTimeout(done, 20))
      })
    }
  }
  const reopen = () => fireEvent.click(screen.getByText('Open again'))

  it.each([
    ['gone', () => {}],
    ['still closing', keepMountedWhileClosing],
  ])('adds nothing after Cancel, when the dialog is %s', async (_when, prepare) => {
    prepare()
    const { server, added } = setUp()
    const finishCreate = holdCreate(server)
    subscribe('https://cancelled.example')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await finishCreate()

    expect(added).toEqual([])
  })

  it('adds the feed on a second try with the same folder name, and the cancelled one does not close it', async () => {
    const { server, added } = setUp()
    const finishCreate = holdCreate(server)
    subscribe('https://cancelled.example')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    reopen()
    await finishCreate()

    expect(screen.getByRole('dialog')).toBeTruthy()
    subscribe('https://wanted.example')
    await waitFor(() => expect(added).toEqual([{ url: 'https://wanted.example', folder: 'News' }]))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('adds the feed first when a file is chosen while its folder is being made, then can import the file', async () => {
    const { server, added, imported } = setUp()
    const finishCreate = holdCreate(server)
    subscribe('https://wanted.example')
    fireEvent.mouseDown(screen.getByTestId('tab-opml'), { button: 0 })
    fireEvent.change(await screen.findByTestId('opml-file'), { target: { files: [new File(['<opml/>'], 'feeds.opml')] } })
    await screen.findByText(/feeds\.opml/)
    await act(() => new Promise<void>((done) => setTimeout(done, 20)))
    fireEvent.click(screen.getByTestId('opml-import'))
    expect(imported).toEqual([])
    await finishCreate()

    expect(added).toEqual([{ url: 'https://wanted.example', folder: 'News' }])
    fireEvent.click(screen.getByTestId('opml-import'))
    expect(imported).toEqual(['<opml/>'])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('says so when the folder request is dropped, and can be tried again', async () => {
    const { server, added } = setUp()
    server.beforeCreate = () => Promise.reject(new TypeError('Failed to fetch'))
    subscribe('https://wanted.example')

    expect((await screen.findByRole('alert')).textContent).toBe('Could not reach the server. Try again.')
    expect(added).toEqual([])

    server.beforeCreate = () => Promise.resolve()
    fireEvent.click(screen.getByRole('button', { name: 'Subscribe' }))
    await waitFor(() => expect(added).toEqual([{ url: 'https://wanted.example', folder: 'News' }]))
  })
})
