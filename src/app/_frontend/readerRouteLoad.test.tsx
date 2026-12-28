// @vitest-environment jsdom
//
// A feed or folder switch changes the reader's own URL. It must not put the page
// at the mercy of the network: one answer that was not the seed replaced the whole
// reader with the router's error screen ("Cannot destructure property
// 'themeOverride' ... as it is undefined"), found on staging on 2026-12-28.
//
// The router here is the real one, holding the real route's options and the app's
// own search parser (`src/router.tsx`). Only the component and the server function
// are stand-ins.

import { payloadParseSearch, payloadStringifySearch } from '@payloadcms/tanstack-start/shared'
import { RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const seedFn = vi.hoisted(() => vi.fn())
vi.mock('@/functions/readerBootstrap.functions', () => ({ getReaderBootstrapFn: seedFn }))

import { Route } from './reader'

const SEED = { themeOverride: 'dark' }

const mountReader = async (url: string) => {
  const { validateSearch, loaderDeps, loader, gcTime, shouldReload } = Route.options
  const root = createRootRoute()
  const reader = createRoute({
    getParentRoute: () => root,
    path: '/reader',
    ...({ validateSearch, loaderDeps, loader, gcTime, shouldReload } as object),
    component: function Page() {
      const { themeOverride } = reader.useLoaderData() as unknown as typeof SEED
      return <p>reader {themeOverride}</p>
    },
  })
  const elsewhere = createRoute({ getParentRoute: () => root, path: '/elsewhere', component: () => <p>elsewhere</p> })
  const router = createRouter({
    routeTree: root.addChildren([reader, elsewhere]),
    history: createMemoryHistory({ initialEntries: [url] }),
    parseSearch: payloadParseSearch,
    stringifySearch: payloadStringifySearch,
  })
  render(<RouterProvider router={router as never} />)
  await screen.findByText('reader dark')
  const navigate = (options: object) =>
    act(async () => {
      await router.navigate(options as never)
    })
  const switchTo = (search: Record<string, string>) => navigate({ to: '/reader', search, replace: true })
  return { router, switchTo, navigate }
}

beforeEach(() => {
  seedFn.mockReset().mockResolvedValue(SEED)
  vi.stubGlobal('scrollTo', vi.fn())
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the reader route', () => {
  it.each([
    ['an answer with no result', () => Promise.resolve(undefined)],
    ['a dropped request', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('keeps the reader on screen when a feed switch would meet %s', async (_name, answer) => {
    const { router, switchTo } = await mountReader('/reader')
    seedFn.mockImplementation(answer)

    await switchTo({ feed: 'feed-b' })

    expect(router.state.location.search).toEqual({ feed: 'feed-b' })
    expect(screen.queryByText('reader dark')).not.toBeNull()
  })

  it('asks for the seed once, however many times the scope changes', async () => {
    const { switchTo } = await mountReader('/reader')
    await switchTo({ feed: 'feed-a' })
    await switchTo({ folder: 'folder-a' })
    await switchTo({})
    expect(seedFn).toHaveBeenCalledTimes(1)
  })

  it('keeps the seed it has when the reader is opened again at the same URL', async () => {
    const { navigate } = await mountReader('/reader?feed=feed-a')
    await navigate({ to: '/reader', search: { feed: 'feed-a' } })
    expect(seedFn).toHaveBeenCalledTimes(1)
  })

  it('takes a new seed when the reader is left and reopened on another feed', async () => {
    const { navigate } = await mountReader('/reader?feed=feed-a')
    await navigate({ to: '/elsewhere' })
    expect(screen.queryByText('elsewhere')).not.toBeNull()

    seedFn.mockResolvedValue({ themeOverride: 'light' })
    await navigate({ to: '/reader', search: { feed: 'feed-b' } })

    expect(seedFn).toHaveBeenLastCalledWith({ data: { feed: 'feed-b', folder: null } })
    expect(screen.queryByText('reader light')).not.toBeNull()
  })

  it.each([
    ['/reader', { feed: null, folder: null }],
    ['/reader?feed=feed-a', { feed: 'feed-a', folder: null }],
    ['/reader?folder=folder-a', { feed: null, folder: 'folder-a' }],
    // The app's parser keeps a bare number a string. The router's default does not.
    ['/reader?feed=12', { feed: '12', folder: null }],
  ])('seeds %s with its own scope', async (url, scope) => {
    await mountReader(url)
    expect(seedFn).toHaveBeenCalledWith({ data: scope })
  })
})
