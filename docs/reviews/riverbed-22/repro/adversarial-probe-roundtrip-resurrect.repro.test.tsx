// @vitest-environment jsdom
// Repro for pre-PR review 3, Finding 3 (LOW):
// useNewItemsProbe retains its stale hasNew: true answer across a cursor+scope
// switch and resurrects the dot when returning to the original (cursor, scope).

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ResolvedScope } from '@/lib/readScope'
import { useNewItemsProbe } from '../../../../src/app/_frontend/useNewItemsProbe'

const T1 = '2026-07-27T10:00:00.000Z'
const T2 = '2026-07-27T09:00:00.000Z'
const ALL: ResolvedScope = { feed: null, folder: null }
const FEED_X: ResolvedScope = { feed: 'feed-x', folder: null }
const STEADY_MS = 120_000

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useNewItemsProbe stale dot resurrection on scope round-trip', () => {
  it('does not resurrect an old dot after leaving ALL to another cursor and returning to ALL', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ hasNew: true }), { headers: { 'Content-Type': 'application/json' } })),
    )

    const { result, rerender } = renderHook(
      ({ cursor, scope }: { cursor: string | null; scope: ResolvedScope }) =>
        useNewItemsProbe({ cursor, windowFloor: null, scope }),
      { initialProps: { cursor: T1, scope: ALL } },
    )

    await act(() => vi.advanceTimersByTimeAsync(STEADY_MS))
    expect(result.current.hasNew).toBe(true)

    rerender({ cursor: T2, scope: FEED_X })
    expect(result.current.hasNew).toBe(false)

    rerender({ cursor: T1, scope: ALL })
    expect(result.current.hasNew).toBe(false)
  })
})
