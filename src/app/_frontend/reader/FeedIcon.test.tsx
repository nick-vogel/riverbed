// @vitest-environment jsdom
//
// The assertion contract is `src/test/renderDom.ts`'s.

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { FeedIcon } from './FeedIcon'

afterEach(cleanup)

it("draws the feed's own icon", () => {
  render(<FeedIcon src="/app-favicons?f=a.png" />)
  expect(screen.getByTestId('feed-favicon').getAttribute('src')).toBe('/app-favicons?f=a.png')
  expect(screen.queryByTestId('feed-glyph')).toBeNull()
})

it.each([null, undefined, ''])('draws the neutral glyph when the icon is %j', (src) => {
  render(<FeedIcon src={src} />)
  expect(screen.getByTestId('feed-glyph')).toBeTruthy()
  expect(screen.queryByTestId('feed-favicon')).toBeNull()
})

it('draws the neutral glyph when the icon does not load', () => {
  render(<FeedIcon src="/app-favicons?f=gone.png" />)
  fireEvent.error(screen.getByTestId('feed-favicon'))
  expect(screen.getByTestId('feed-glyph')).toBeTruthy()
  expect(screen.queryByTestId('feed-favicon')).toBeNull()
})

it('tries again when a feed whose icon failed gets a new one', () => {
  const { rerender } = render(<FeedIcon src="/app-favicons?f=gone.png" />)
  fireEvent.error(screen.getByTestId('feed-favicon'))
  rerender(<FeedIcon src="/app-favicons?f=new.png" />)
  expect(screen.getByTestId('feed-favicon').getAttribute('src')).toBe('/app-favicons?f=new.png')
})

it('draws the neutral glyph when the icon failed before React was listening', async () => {
  const complete = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true)
  // jsdom has no `decode`.
  HTMLImageElement.prototype.decode = () => Promise.reject(new DOMException('broken', 'EncodingError'))
  try {
    render(<FeedIcon src="/app-favicons?f=gone.png" />)
    expect(await screen.findByTestId('feed-glyph')).toBeTruthy()
  } finally {
    complete.mockRestore()
    Reflect.deleteProperty(HTMLImageElement.prototype, 'decode')
  }
})
