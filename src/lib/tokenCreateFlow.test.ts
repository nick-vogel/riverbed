import { describe, expect, it, vi } from 'vitest'

import { runCreateTokenFlow } from './tokenCreateFlow'
import { CREATE_TOKEN_ERROR } from './tokenCreate'

// Every case here is a defect a review actually found in this logic while it
// was inline in reader.tsx and untestable:
//
//   round 1 — `await loadSettings()` sat inside the create's try/catch, so a
//     failed list refresh reported the CREATE as failed, under a token that
//     had just been created successfully.
//   round 2 — the staleness guard asked "is the dialog closed *now*", which is
//     false again as soon as the user reopens it. Cancel-then-retry therefore
//     revealed the first request's token in the second dialog.
//
// Both were invisible to a green suite. That is why the flow is a function.

const deps = (over = {}) => {
  const calls = {
    revealed: [] as { token: string; label: string }[],
    errors: [] as string[],
    loads: 0,
  }
  const base = {
    create: vi.fn(async (label: string) => ({ ok: true as const, token: 'raw-token', label })),
    loadSettings: vi.fn(async () => {
      calls.loads += 1
    }),
    generation: () => 1,
    onReveal: (r: { token: string; label: string }) => calls.revealed.push(r),
    onError: (m: string) => calls.errors.push(m),
  }
  return { d: { ...base, ...over }, calls }
}

describe('runCreateTokenFlow — the happy path', () => {
  it('reveals the token and refreshes the list', async () => {
    const { d, calls } = deps()
    const outcome = await runCreateTokenFlow(d, 'Mac', 1)
    expect(outcome).toEqual({ revealed: true, refreshed: true, stale: false })
    expect(calls.revealed).toEqual([{ token: 'raw-token', label: 'Mac' }])
    expect(calls.errors).toEqual([])
    expect(calls.loads).toBe(1)
  })

  it('reveals BEFORE refreshing the list, so the secret does not wait on a fetch', async () => {
    const order: string[] = []
    const { d } = deps({
      loadSettings: async () => {
        order.push('load')
      },
      onReveal: () => order.push('reveal'),
    })
    await runCreateTokenFlow(d, 'Mac', 1)
    expect(order).toEqual(['reveal', 'load'])
  })
})

describe('runCreateTokenFlow — a failed list refresh must not read as a failed create', () => {
  it('still reveals the token when loadSettings rejects', async () => {
    // ROUND-1 BLOCKING. The user was told the create failed while looking at
    // the token it created, and the natural response is to make a duplicate.
    const { d, calls } = deps({
      loadSettings: vi.fn(async () => {
        throw new Error('network')
      }),
    })
    const outcome = await runCreateTokenFlow(d, 'Mac', 1)
    expect(outcome).toEqual({ revealed: true, refreshed: false, stale: false })
    expect(calls.revealed).toHaveLength(1)
    expect(calls.errors).toEqual([])
  })
})

describe('runCreateTokenFlow — a create failure is reported, never silent', () => {
  it('routes the error to onError and reveals nothing', async () => {
    const { d, calls } = deps({ create: vi.fn(async () => ({ ok: false as const, error: CREATE_TOKEN_ERROR })) })
    const outcome = await runCreateTokenFlow(d, 'Mac', 1)
    expect(outcome).toEqual({ revealed: false, refreshed: false, stale: false })
    expect(calls.errors).toEqual([CREATE_TOKEN_ERROR])
    expect(calls.revealed).toEqual([])
  })

  it('does not refresh the list when nothing was created', async () => {
    const { d, calls } = deps({ create: vi.fn(async () => ({ ok: false as const, error: CREATE_TOKEN_ERROR })) })
    await runCreateTokenFlow(d, 'Mac', 1)
    expect(calls.loads).toBe(0)
  })
})

describe('runCreateTokenFlow — staleness is a GENERATION, not "is it closed"', () => {
  it('does not reveal a token the user cancelled', async () => {
    const { d, calls } = deps({ generation: () => 2 })
    const outcome = await runCreateTokenFlow(d, 'Old', 1)
    expect(outcome.stale).toBe(true)
    expect(outcome.revealed).toBe(false)
    expect(calls.revealed).toEqual([])
  })

  it('does not reveal into a REOPENED dialog — the cancel-then-retry sequence', async () => {
    // ROUND-2 BLOCKING, and the reason a counter replaced a null check. The
    // first guard asked `step === null`; reopening set it back to 'name', so
    // this exact sequence (slow create, cancel, click Create again) revealed
    // the abandoned token under its old name in the new dialog, wiping what
    // the user was typing. A generation never returns to a spent value.
    let generation = 1
    const { d, calls } = deps({ generation: () => generation })
    const inFlight = runCreateTokenFlow(d, 'Old', generation)
    generation += 1 // cancel
    generation += 1 // reopen
    const outcome = await inFlight
    expect(outcome.stale).toBe(true)
    expect(calls.revealed).toEqual([])
  })

  it('REFRESHES THE LIST ANYWAY when stale, so an abandoned token stays revocable', async () => {
    // A cancelled create that succeeded still minted a real credential. Not
    // refreshing leaves it live and invisible, which is worse than the fetch.
    const { d, calls } = deps({ generation: () => 2 })
    const outcome = await runCreateTokenFlow(d, 'Old', 1)
    expect(calls.loads).toBe(1)
    expect(outcome.refreshed).toBe(true)
  })

  it('does not report a stale FAILURE into a dialog reopened for something else', async () => {
    const { d, calls } = deps({
      create: vi.fn(async () => ({ ok: false as const, error: CREATE_TOKEN_ERROR })),
      generation: () => 2,
    })
    await runCreateTokenFlow(d, 'Old', 1)
    expect(calls.errors).toEqual([])
  })

  it('reveals when the generation is unchanged, however many times it was read', async () => {
    const generation = vi.fn(() => 7)
    const { d, calls } = deps({ generation })
    const outcome = await runCreateTokenFlow(d, 'Mac', 7)
    expect(outcome.stale).toBe(false)
    expect(calls.revealed).toHaveLength(1)
  })
})
