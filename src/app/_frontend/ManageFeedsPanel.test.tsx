// @vitest-environment jsdom
//
// Manage feeds names a feed in words beside the reader's neutral glyph, even when
// the publisher's favicon is stored (riverbed#8).

import { cleanup, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { renderDom } from '../../test/renderDom'
import { ManageFeedsPanel } from './ManageFeedsPanel'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('lists a feed that has a stored favicon without drawing it', async () => {
  const feed = {
    id: 'feed-1',
    title: 'The Verge',
    url: 'https://verge.invalid/feed',
    domain: { id: 'domain-1', domain: 'verge.invalid', url: '/favicons/verge.png' },
  }
  const answers: Record<string, unknown> = {
    '/api/subscriptions': { docs: [{ id: 'sub-1', feed, folder: null }] },
    '/api/folders': { docs: [] },
    '/app-reader/unread': { ok: true, folders: [], items: [] },
  }
  vi.stubGlobal('fetch', (url: string) => Promise.resolve(Response.json(answers[url.split('?')[0]!])))

  const { container } = renderDom(<ManageFeedsPanel embedded />, 1280)

  expect(await screen.findByText('The Verge')).toBeTruthy()
  expect(container.querySelectorAll('img')).toHaveLength(0)
})
