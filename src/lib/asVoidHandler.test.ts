import { afterEach, describe, expect, it, vi } from 'vitest'

import { asVoidHandler } from './asVoidHandler'

// `asVoidHandler` is the ONE adapter between an async handler and a position
// that discards its return value: a JSX event attribute, a toast action, a
// timer callback. Its contract has three clauses, and each one has a test
// because each one is the reason the alternative was rejected.

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('asVoidHandler', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('returns a function whose call returns nothing, so the position gets the void it declared', () => {
    const run = vi.fn(async () => 'value')
    expect(asVoidHandler(run)()).toBeUndefined()
    expect(run).toHaveBeenCalledOnce()
  })

  it('forwards every argument, so an event handler still sees its event', () => {
    const run = vi.fn(async (_a: string, _b: number) => {})
    asVoidHandler(run)('x', 2)
    expect(run).toHaveBeenCalledWith('x', 2)
  })

  it('reports a rejection to console.error instead of leaving it unhandled', async () => {
    // A handler body is where a failure is meant to be caught, so a rejection
    // reaching here is a bug in that body. It is still not allowed to become an
    // "Uncaught (in promise)" that names no handler: the report carries the
    // rejection so the body can be found.
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const boom = new Error('boom')
    asVoidHandler(async () => {
      throw boom
    })()
    await flush()
    expect(error).toHaveBeenCalledOnce()
    expect(error.mock.calls[0]).toContain(boom)
  })
})
