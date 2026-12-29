// @vitest-environment jsdom

import { renderHook } from '@testing-library/react'
import { expect, it } from 'vitest'

import { useStableCallback } from './useStableCallback'

it('keeps one identity across renders and runs the latest render', () => {
  const { result, rerender } = renderHook(({ value }) => useStableCallback((suffix: string) => value + suffix), {
    initialProps: { value: 'first' },
  })
  const initial = result.current
  rerender({ value: 'second' })
  expect(result.current).toBe(initial)
  expect(initial('!')).toBe('second!')
})
