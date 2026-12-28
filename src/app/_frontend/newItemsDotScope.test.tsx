// @vitest-environment jsdom
//
// The dot belongs to the question that raised it. All and a single feed can share
// the same newest cursor, so the cursor alone cannot tell the two questions apart.
//
// WHAT THIS CANNOT OBSERVE. The probe endpoint is a stub that answers per scope,
// so nothing here shows what the server counts as new. `scripts/gate-dot.mjs`
// drives the real endpoint against a real Mongo.

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ResolvedScope } from '@/lib/readScope'
import { useNewItemsProbe } from './useNewItemsProbe'

const CURSOR = '2026-07-27T10:00:00.000Z'
const ALL: ResolvedScope = { feed: null, folder: null }
const FEED_X: ResolvedScope = { feed: 'feed-x', folder: null }
const STEADY_MS = 120_000

/** Another feed has something new, so All says yes and feed X says no. */
const answerFor = (url: string) =>
  new Response(JSON.stringify({ hasNew: !url.includes('feed=') }), { headers: { 'Content-Type': 'application/json' } })

const mount = () =>
  renderHook(({ scope }) => useNewItemsProbe({ cursor: CURSOR, windowFloor: null, scope }), {
    initialProps: { scope: ALL },
  })

const nextProbe = () => act(() => vi.advanceTimersByTimeAsync(STEADY_MS))

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the new-items dot across a scope switch', () => {
  it('goes down at once when the new scope shares the cursor', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => answerFor(url)))
    const { result, rerender } = mount()
    await nextProbe()
    expect(result.current.hasNew).toBe(true)

    rerender({ scope: FEED_X })
    expect(result.current.hasNew).toBe(false)
  })

  it('is not raised by an answer about the scope the reader has left', async () => {
    let answer: (res: Response) => void = () => {}
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))))
    const { result, rerender } = mount()
    await nextProbe()

    rerender({ scope: FEED_X })
    await act(async () => answer(answerFor('/app-reader/probe')))
    expect(result.current.hasNew).toBe(false)
  })
})
