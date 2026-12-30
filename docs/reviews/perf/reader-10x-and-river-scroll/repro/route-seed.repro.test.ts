// @vitest-environment jsdom
//
// Repro for pre-PR review 1, findings 4 and 8, against the real route options and
// the app's own search parser.
import { payloadParseSearch, payloadStringifySearch } from '@payloadcms/tanstack-start/shared'
import { createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { expect, it, vi } from 'vitest'

const seedFn = vi.hoisted(() => vi.fn(async () => ({ themeOverride: 'dark' })))
vi.mock('@/functions/readerBootstrap.functions', () => ({ getReaderBootstrapFn: seedFn }))

import { Route } from '@/app/_frontend/reader'

const open = async (url: string) => {
  seedFn.mockClear()
  const { validateSearch, loaderDeps, loader, gcTime, shouldReload } = Route.options
  const root = createRootRoute()
  const reader = createRoute({
    getParentRoute: () => root,
    path: '/reader',
    ...({ validateSearch, loaderDeps, loader, gcTime, shouldReload } as object),
  })
  const router = createRouter({
    routeTree: root.addChildren([reader]),
    history: createMemoryHistory({ initialEntries: [url] }),
    parseSearch: payloadParseSearch,
    stringifySearch: payloadStringifySearch,
  })
  await router.load()
  return router
}

it('finding 4: with the app\'s own parser, /reader?feed=12 seeds feed "12"', async () => {
  await open('/reader?feed=12')
  expect(seedFn).toHaveBeenCalledWith({ data: { feed: '12', folder: null } })
})

it('finding 8: the reader\'s own URL sync keeps retirementTrace', async () => {
  const router = await open('/reader?feed=12&retirementTrace=1')
  expect(router.state.location.search).toMatchObject({ retirementTrace: '1' })
  await router.navigate({ to: '/reader', search: { feed: '12' }, replace: true } as never)
  expect(router.state.location.search).toMatchObject({ retirementTrace: '1' })
})
