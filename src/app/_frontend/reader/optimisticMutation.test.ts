import { describe, expect, it, vi } from 'vitest'

import { createMutator, MUTATION_TIMEOUT_MS } from './optimisticMutation'
import { markCountDelta, restoreRemovedRow } from './mutationKeys'

// One test per clause of the spec's AC 1 and AC 9. These are not a lookup
// table: each clause exists because an earlier draft of the design got it
// wrong, and the comment on each test says which failure it pins.
//
// Every test builds its own `createMutator()`, and so does the app — one
// instance per reader mount, held in a ref. There is no module-level singleton
// to share: a registry that outlived the component would let a remount coalesce
// onto the previous mount's pending call and never paint.

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  // An unhandled rejection warning here would be noise: every test that
  // rejects also awaits the mutate() promise, which is what actually observes
  // the failure.
  promise.catch(() => {})
  return { promise, resolve, reject }
}

// Lets queued microtasks AND the promise chain inside `run` drain before an
// assertion. `await Promise.resolve()` alone is not enough: `run` awaits
// `send()` and then does more work.
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

// A minimal mutation whose every hook is a spy, so a test only has to override
// the parts it is about.
function stub(overrides: Partial<Parameters<ReturnType<typeof createMutator>['mutate']>[0]> = {}) {
  return {
    key: 'k',
    intent: 'i',
    apply: vi.fn(),
    rollback: vi.fn(),
    send: vi.fn(async () => ({ ok: true })),
    onError: vi.fn(),
    ...overrides,
  }
}

describe('mutate — AC 1, the coalescing rule', () => {
  it('1. applies the local patch BEFORE the request is sent', async () => {
    const order: string[] = []
    const { mutate } = createMutator()
    await mutate(
      stub({
        apply: vi.fn(() => order.push('apply')),
        send: vi.fn(async () => {
          order.push('send')
          return { ok: true }
        }),
      }),
    )
    // Ordering, not timing. A helper that awaited the response before painting
    // would still produce both entries, just in the other order.
    expect(order).toEqual(['apply', 'send'])
  })

  it('2. rolls back and surfaces the failure on a non-ok response', async () => {
    const m = stub({ send: vi.fn(async () => ({ ok: false, error: 'nope' })) })
    const { mutate } = createMutator()
    const outcome = await mutate(m)

    expect(outcome).toEqual({ ok: false })
    expect(m.rollback).toHaveBeenCalledTimes(1)
    expect(m.onError).toHaveBeenCalledTimes(1)
  })

  it('3. rolls back and surfaces the failure on a network rejection', async () => {
    const boom = new Error('offline')
    const m = stub({ send: vi.fn(async () => Promise.reject(boom)) })
    const { mutate } = createMutator()
    const outcome = await mutate(m)

    expect(outcome).toEqual({ ok: false })
    expect(m.rollback).toHaveBeenCalledTimes(1)
    expect(m.onError).toHaveBeenCalledWith(boom)
  })

  it('4. treats a boolean transport as boolean, not as a Response', async () => {
    // `renameSubscription` and `moveSubscriptionFolder` return Promise<boolean>
    // (src/lib/feedManageActions.ts:6, :17). A helper testing `result.ok` would
    // read BOTH true and false as failure and roll back every successful
    // rename in phase 3. Covered here so phase 3 never discovers it.
    const { mutate } = createMutator()

    const good = stub({ send: vi.fn(async () => true) })
    // Widened in phase 2: a successful outcome now also carries what `send`
    // resolved. Still an exact-shape assertion, now pinning both fields.
    expect(await mutate(good)).toEqual({ ok: true, result: true })
    expect(good.rollback).not.toHaveBeenCalled()

    const bad = stub({ send: vi.fn(async () => false) })
    expect(await mutate(bad)).toEqual({ ok: false })
    expect(bad.rollback).toHaveBeenCalledTimes(1)
  })

  it('5. drops an identical repeat while one is in flight', async () => {
    const gate = deferred<{ ok: boolean }>()
    const apply = vi.fn()
    const send = vi.fn(() => gate.promise)
    const { mutate } = createMutator()

    const first = mutate(stub({ apply, send }))
    const second = mutate(stub({ apply, send }))

    gate.resolve({ ok: true })
    await Promise.all([first, second])

    // Exactly one send AND exactly one apply's worth of net effect. A helper
    // that skipped the send but still applied would double-count.
    expect(send).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('6. resolves a dropped duplicate with the in-flight call OUTCOME', async () => {
    const gate = deferred<{ ok: boolean }>()
    const { mutate } = createMutator()

    const first = mutate(stub({ send: vi.fn(() => gate.promise) }))
    const second = mutate(stub({ send: vi.fn(() => gate.promise) }))

    let secondSettled = false
    void second.then(() => {
      secondSettled = true
    })
    await flush()
    // It must not resolve EARLY. `markReadWithUndo` awaits mark before firing
    // its toast, so an early-resolving duplicate would toast before the server
    // answered.
    expect(secondSettled).toBe(false)

    gate.resolve({ ok: false })
    // And it must not hang: it settles, with the in-flight call's outcome.
    expect(await second).toEqual({ ok: false })
    expect(await first).toEqual({ ok: false })
  })

  it('7. keeps different items independent', async () => {
    // Story 1's rapid-flick sequence: a read on A must not suppress a read on
    // B. Keyed on the route alone, it would.
    const sendA = vi.fn(async () => ({ ok: true }))
    const sendB = vi.fn(async () => ({ ok: true }))
    const applyA = vi.fn()
    const applyB = vi.fn()
    const { mutate } = createMutator()

    await Promise.all([
      mutate(stub({ key: '/app-items/mark:a', intent: 'read:manual', apply: applyA, send: sendA })),
      mutate(stub({ key: '/app-items/mark:b', intent: 'read:manual', apply: applyB, send: sendB })),
    ])

    expect(sendA).toHaveBeenCalledTimes(1)
    expect(sendB).toHaveBeenCalledTimes(1)
    expect(applyA).toHaveBeenCalledTimes(1)
    expect(applyB).toHaveBeenCalledTimes(1)
  })

  it('8. does NOT drop a manual read queued behind a River auto-read', async () => {
    // Same action, different source, so different intents. Dropping the manual
    // call would leave a row on screen that should have been removed —
    // `source` changes client behavior without changing the request.
    const gate = deferred<{ ok: boolean }>()
    const send = vi.fn(() => gate.promise)
    const applyManual = vi.fn()
    const { mutate } = createMutator()

    const auto = mutate(stub({ key: 'k', intent: 'read:auto', send }))
    const manual = mutate(stub({ key: 'k', intent: 'read:manual', apply: applyManual, send }))

    expect(applyManual).toHaveBeenCalledTimes(1)
    gate.resolve({ ok: true })
    await Promise.all([auto, manual])
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('9. SERIALIZES same key, different intent — the second send waits for the first', async () => {
    const first = deferred<{ ok: boolean }>()
    const sendFirst = vi.fn(() => first.promise)
    const sendSecond = vi.fn(async () => ({ ok: true }))
    const { mutate } = createMutator()

    const a = mutate(stub({ intent: 'read:manual', send: sendFirst }))
    const b = mutate(stub({ intent: 'unread:manual', send: sendSecond }))

    await flush()
    // NOT merely "sent in order" — not ISSUED at all yet. /app-items/mark is a
    // read-modify-write, so two concurrent marks on one item can terminate on
    // the wrong readAt.
    expect(sendSecond).not.toHaveBeenCalled()

    first.resolve({ ok: true })
    await Promise.all([a, b])
    expect(sendSecond).toHaveBeenCalledTimes(1)
  })

  it('10. treats the same route with different field groups as different keys', async () => {
    // A stand-in for phases 2 and 3: all four settings PATCH one
    // `/api/users/:id`. Keyed on route + id alone they would collide, and a
    // density change would drop behind an in-flight theme change.
    //
    // The oracle is CONCURRENCY, not call counts. Asserting only that both were
    // called once passes just as well when the two collapse onto one key and
    // serialize — which is the defect this test exists to catch.
    const theme = deferred<{ ok: boolean }>()
    const sendTheme = vi.fn(() => theme.promise)
    const sendDensity = vi.fn(async () => ({ ok: true }))
    const { mutate } = createMutator()

    const a = mutate(stub({ key: '/api/users/u1:theme', intent: 'dark', send: sendTheme }))
    const b = mutate(stub({ key: '/api/users/u1:density', intent: 'compact', send: sendDensity }))

    await flush()
    // Density went out while theme is still open. On one shared key it would
    // still be sitting in the queue here.
    expect(sendDensity).toHaveBeenCalledTimes(1)

    theme.resolve({ ok: true })
    await Promise.all([a, b])
    expect(sendTheme).toHaveBeenCalledTimes(1)
  })
})

describe('mutate — AC 9, rollback reconciliation and precedence', () => {
  it('11. shape A — a rollback after the list was replaced does not reinsert a stale row', async () => {
    // The rollback reconciles against CURRENT state. Here the list is swapped
    // (a concurrent refetch, the background probe, a scope change) between send
    // and failure, and the row no longer belongs to it.
    let list = [{ id: 'a' }, { id: 'b' }]
    let count = 2
    const gate = deferred<{ ok: boolean }>()
    const rollback = vi.fn(() => {
      // Reconciled, not a blind snapshot restore: only put the row back if the
      // list it came from is still the list on screen.
      if (list.some((row) => row.id === 'b')) {
        list = [{ id: 'a' }, ...list]
        count += 1
      }
    })

    const { mutate } = createMutator()
    const outcome = mutate({
      key: 'k',
      intent: 'read',
      apply: () => {
        list = list.filter((row) => row.id !== 'a')
        count -= 1
      },
      rollback,
      send: () => gate.promise,
      onError: vi.fn(),
    })

    // The whole list is replaced while the request is open.
    list = [{ id: 'z' }]
    count = 1

    gate.resolve({ ok: false })
    await outcome

    // Both halves are required. Without the first, this test passes against a
    // helper that never rolls back at all — the reconciled rollback is a no-op
    // here by design, so the end state alone proves nothing.
    expect(rollback).toHaveBeenCalledTimes(1)
    expect(list).toEqual([{ id: 'z' }])
    expect(count).toBe(1)
  })

  it('12. shape B — a queued supersede discards the earlier rollback and surfaces no error', async () => {
    let ui = 'light'
    const patch1 = deferred<{ ok: boolean }>()
    const onError1 = vi.fn()
    const rollback1 = vi.fn()
    const { mutate } = createMutator()

    const first = mutate({
      key: '/api/users/u1:theme',
      intent: 'dark',
      snapshot: () => ui,
      apply: () => {
        ui = 'dark'
      },
      rollback: rollback1,
      send: () => patch1.promise,
      onError: onError1,
    })

    // Applies immediately even though its request is queued: a queued write
    // paints at CALL time, only its request waits.
    const second = mutate({
      key: '/api/users/u1:theme',
      intent: 'system',
      snapshot: () => ui,
      apply: () => {
        ui = 'system'
      },
      rollback: vi.fn(),
      send: vi.fn(async () => ({ ok: true })),
      onError: vi.fn(),
    })
    expect(ui).toBe('system')

    patch1.resolve({ ok: false })
    await Promise.all([first, second])

    // The discard test is "a later same-key write has APPLIED", never "has
    // succeeded": serialization makes "succeeded" unreachable while an earlier
    // write is in flight, so a helper testing "succeeded" would roll back here,
    // in exactly the case that matters.
    expect(ui).toBe('system')
    expect(rollback1).not.toHaveBeenCalled()
    // A superseded failure reports on a state the user already replaced.
    expect(onError1).not.toHaveBeenCalled()
  })

  it('13. shape C — a queued write still dispatches after its predecessor failed', async () => {
    const patch1 = deferred<{ ok: boolean }>()
    const sendSecond = vi.fn(async () => ({ ok: true }))
    const { mutate } = createMutator()

    const first = mutate(stub({ intent: 'dark', send: () => patch1.promise }))
    const second = mutate(stub({ intent: 'system', send: sendSecond }))

    patch1.resolve({ ok: false })
    await Promise.all([first, second])

    // A failure does not revoke the user's later intent.
    expect(sendSecond).toHaveBeenCalledTimes(1)
  })

  it('14. rolls a CHAINED failure back to the last confirmed-good value', async () => {
    let ui = 'light'
    const patch1 = deferred<{ ok: boolean }>()
    const patch2 = deferred<{ ok: boolean }>()
    const { mutate } = createMutator()

    const first = mutate({
      key: 'theme',
      intent: 'dark',
      snapshot: () => ui,
      apply: () => {
        ui = 'dark'
      },
      rollback: (baseline: string) => {
        ui = baseline
      },
      send: () => patch1.promise,
      onError: vi.fn(),
    })
    const second = mutate({
      key: 'theme',
      intent: 'system',
      snapshot: () => ui,
      apply: () => {
        ui = 'system'
      },
      rollback: (baseline: string) => {
        ui = baseline
      },
      send: () => patch2.promise,
      onError: vi.fn(),
    })

    patch1.resolve({ ok: false })
    await flush()
    patch2.resolve({ ok: false })
    await Promise.all([first, second])

    // Rolling PATCH2 back to what it SAW at call time would leave the UI on
    // `dark` — a value the server never accepted. The baseline belongs to the
    // chain, so it is `light`.
    expect(ui).toBe('light')
  })
})

describe('mutate — AC 4, the double-tap count shapes', () => {
  it('15a. read + read coalesces to exactly one net decrement', async () => {
    let count = 10
    const gate = deferred<{ ok: boolean }>()
    const { mutate } = createMutator()

    const shape = () => ({
      key: '/app-items/mark:x',
      intent: 'read:manual',
      apply: () => {
        count -= 1
      },
      rollback: vi.fn(),
      send: () => gate.promise,
      onError: vi.fn(),
    })

    const a = mutate(shape())
    const b = mutate(shape())
    gate.resolve({ ok: true })
    await Promise.all([a, b])

    expect(count).toBe(9)
  })

  it('15b. read + unread serializes to zero net change', async () => {
    // This is what a REAL double-tap on the toggle now produces, because the
    // optimistic apply flips isRead between the two taps — so the second tap
    // reads the flipped state and asks for the opposite action.
    let count = 10
    let isRead = false
    const first = deferred<{ ok: boolean }>()
    const { mutate } = createMutator()

    const readCall = mutate({
      key: '/app-items/mark:x',
      intent: 'read:manual',
      apply: () => {
        isRead = true
        count -= 1
      },
      rollback: vi.fn(),
      send: () => first.promise,
      onError: vi.fn(),
    })
    expect(isRead).toBe(true)

    const unreadCall = mutate({
      key: '/app-items/mark:x',
      intent: 'unread:manual',
      apply: () => {
        isRead = false
        count += 1
      },
      rollback: vi.fn(),
      send: vi.fn(async () => ({ ok: true })),
      onError: vi.fn(),
    })

    first.resolve({ ok: true })
    await Promise.all([readCall, unreadCall])

    expect(count).toBe(10)
    expect(isRead).toBe(false)
  })
})

describe('a throwing hook must not wedge the key', () => {
  // All three came out of code review. The shape they share: the queue's
  // recovery ran AFTER the caller's hooks, so a hook that threw took the key
  // out of service for the rest of the session — every later mark on that item
  // painted locally, queued forever, and never settled.

  // ⚠ DO NOT queue a second call before the first settles in these two tests.
  // The first version did exactly that, and it made both of them VACUOUS: a
  // queued same-key call bumps `appliedSeq`, so the first call is SUPERSEDED
  // and its rollback and onError are correctly never invoked — the throwing
  // hook never ran, and both tests passed against the unguarded code they were
  // written to catch. The throw has to be the LAST thing on the key.

  it('16. a throwing rollback still settles the caller and leaves the key usable', async () => {
    const { mutate, pending } = createMutator()
    const rollback = vi.fn(() => {
      throw new Error('setState blew up')
    })

    // Nothing queued behind it, so this call is not superseded and the throwing
    // rollback really runs.
    expect(await mutate(stub({ rollback, send: vi.fn(async () => ({ ok: false })) }))).toEqual({ ok: false })
    expect(rollback).toHaveBeenCalledTimes(1)

    // Settling is not the whole claim. The wedge showed up as a key that stayed
    // in flight forever, so prove the registry drained and the key still works.
    expect(pending('k')).toBe(0)
    const sendAfter = vi.fn(async () => ({ ok: true }))
    expect(await mutate(stub({ intent: 'later', send: sendAfter }))).toEqual({ ok: true, result: { ok: true } })
    expect(sendAfter).toHaveBeenCalledTimes(1)
  })

  it('17. a throwing onError still settles the caller and leaves the key usable', async () => {
    const { mutate, pending } = createMutator()
    const onError = vi.fn(() => {
      throw new Error('toast blew up')
    })

    expect(await mutate(stub({ onError, send: vi.fn(async () => ({ ok: false })) }))).toEqual({ ok: false })
    expect(onError).toHaveBeenCalledTimes(1)

    expect(pending('k')).toBe(0)
    const sendAfter = vi.fn(async () => ({ ok: true }))
    expect(await mutate(stub({ intent: 'later', send: sendAfter }))).toEqual({ ok: true, result: { ok: true } })
    expect(sendAfter).toHaveBeenCalledTimes(1)
  })

  it('17b. a throwing rollback still drains a queue that formed behind it', async () => {
    // The other half of the wedge: the queue must still drain. Here the second
    // call is issued while the first is in flight, so the first IS superseded
    // and its own rollback is skipped — the throw comes from the second call,
    // which is the last on the key and does roll back.
    const { mutate, pending } = createMutator()
    const first = deferred<{ ok: boolean }>()
    const sendSecond = vi.fn(async () => ({ ok: false }))

    const a = mutate(stub({ intent: 'read', send: () => first.promise }))
    const b = mutate(
      stub({
        intent: 'unread',
        send: sendSecond,
        rollback: vi.fn(() => {
          throw new Error('setState blew up')
        }),
      }),
    )

    first.resolve({ ok: false })
    expect(await a).toEqual({ ok: false })
    expect(await b).toEqual({ ok: false })
    expect(sendSecond).toHaveBeenCalledTimes(1)
    expect(pending('k')).toBe(0)
  })

  it('18. a throwing apply fails that call without rejecting or orphaning the key', async () => {
    const { mutate, pending } = createMutator()
    const onError = vi.fn()
    const send = vi.fn(async () => ({ ok: true }))

    // Must not REJECT: eight of the twelve call sites are `void mark(...)`, so a
    // rejection here is an unhandled rejection nobody sees.
    const outcome = await mutate(
      stub({
        apply: vi.fn(() => {
          throw new Error('bad apply')
        }),
        send,
        onError,
      }),
    )

    expect(outcome).toEqual({ ok: false })
    expect(send).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledTimes(1)
    // And the half-created key must not be left behind, or the registry grows
    // without bound with entries that have no chain to ever delete them.
    expect(pending('k')).toBe(0)

    // The key is still usable afterwards.
    expect(await mutate(stub({ send: vi.fn(async () => ({ ok: true })) }))).toEqual({
      ok: true,
      result: { ok: true },
    })
  })

  it('19. a throwing SNAPSHOT fails that call without rejecting or orphaning the key', async () => {
    // `snapshot` is the one hook that runs BEFORE the call is registered, so an
    // unguarded throw escaped `mutate` itself rather than being contained —
    // breaking "always settles, never rejects" for every caller.
    //
    // Reachable in production, which is why this is a test and not a comment:
    // phase 3's theme snapshot reads `localStorage`, and property access on it
    // throws `SecurityError` in Safari private browsing and wherever site data
    // is blocked. The caller is `void setTheme(opt)` and it re-enables its own
    // control after the await, so the escape left every theme button dead for
    // the rest of the session AND produced an unhandled rejection nobody sees.
    const { mutate, size } = createMutator()
    const onError = vi.fn()
    const send = vi.fn(async () => ({ ok: true }))
    const apply = vi.fn()

    let outcome: unknown = null
    let rejected = false
    await mutate(
      stub({
        snapshot: () => {
          throw new Error('SecurityError: localStorage is blocked')
        },
        apply,
        send,
        onError,
      }),
    ).then(
      (o) => {
        outcome = o
      },
      () => {
        rejected = true
      },
    )

    expect(rejected).toBe(false)
    expect(outcome).toEqual({ ok: false })
    // Nothing was painted and nothing was sent: the mutation never started.
    expect(apply).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledTimes(1)

    // ⚠ `size()`, not `pending()`, and getting here took two wrong attempts that
    // a review and a mutation check caught in turn.
    //
    // `expect(pending('k')).toBe(0)` cannot fail: `pending` is in-flight plus
    // queued, which is 0 for an entry that exists but is idle — exactly the
    // state a LEAKED entry is in. The replacement ("the next call still takes
    // its snapshot") cannot fail either, because a leaked entry is still idle,
    // so the next call snapshots regardless. An orphaned entry has NO behavioral
    // signature; `size()` exists precisely because nothing else can see it.
    expect(size()).toBe(0)

    // And the key still works, so one blocked read does not kill the control.
    expect(await mutate(stub({ send: vi.fn(async () => ({ ok: true })) }))).toEqual({
      ok: true,
      result: { ok: true },
    })
    expect(size()).toBe(0)
  })
})

describe('hardening the shared contract phases 2 and 3 inherit', () => {
  it('26. a send that never settles times out instead of wedging the key', async () => {
    // Same failure class as the throwing hook, reached by the network: without
    // this, a hung request leaves every later write on that key painting
    // locally and queuing forever, and any awaiting caller never returns.
    const { mutate, pending } = createMutator({ timeoutMs: 20 })
    const rollback = vi.fn()
    const onError = vi.fn()

    const outcome = await mutate(
      stub({
        rollback,
        onError,
        // Never settles.
        send: vi.fn(() => new Promise<never>(() => {})),
      }),
    )

    expect(outcome).toEqual({ ok: false })
    expect(rollback).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(pending('k')).toBe(0)

    // And the key still works afterwards.
    expect(await mutate(stub({ intent: 'later', send: vi.fn(async () => ({ ok: true })) }))).toEqual({
      ok: true,
      result: { ok: true },
    })

    // The behavioural half above has to override the window to run in
    // milliseconds, which means it cannot notice the DEFAULT being turned off.
    // This pins that separately: at 0 the race is skipped entirely and
    // production loses the protection with every test still green.
    expect(MUTATION_TIMEOUT_MS).toBeGreaterThan(0)
  })

  it('27. a nested mutate from inside apply does not jump the queue', async () => {
    // `apply` is caller-supplied and may call `mutate` on the same key.
    // Registering the outer call only AFTER apply let the nested call claim the
    // in-flight slot, so the outer call queued behind its own nested one and
    // the two dispatched in the wrong order.
    const order: string[] = []
    const { mutate } = createMutator()

    await mutate(
      stub({
        intent: 'outer',
        apply: () => {
          void mutate(
            stub({
              intent: 'inner',
              send: vi.fn(async () => {
                order.push('inner')
                return { ok: true }
              }),
            }),
          )
        },
        send: vi.fn(async () => {
          order.push('outer')
          return { ok: true }
        }),
      }),
    )
    await flush()

    expect(order).toEqual(['outer', 'inner'])
  })

  it('28. two mutators do not share a registry', () => {
    // The per-mount guarantee, stated as a test: a second instance must not see
    // the first's in-flight work, or a remount would coalesce onto a dead
    // mount's call and never paint.
    // timeoutMs 0 so the never-settling send leaves no 30s handle behind.
    const a = createMutator({ timeoutMs: 0 })
    const b = createMutator({ timeoutMs: 0 })
    void a.mutate(stub({ send: vi.fn(() => new Promise<never>(() => {})) }))

    expect(a.pending('k')).toBe(1)
    expect(b.pending('k')).toBe(0)
  })
})

describe('restoreRemovedRow — the reconciler that puts a failed row back', () => {
  // A STABLE id -> row table, newest-first, matching the list's real order.
  //
  // **`n` has no publishedAt and `b2` ties with `b`, deliberately.** The
  // previous fixture gave every row a distinct date, which made undated rows and
  // ties STRUCTURALLY UNREACHABLE in this suite — so three mutants all died, the
  // suite read as thorough, and the reconciler still shipped wrong on both. A
  // fixture that cannot express the data the code will meet is not coverage.
  //
  // Stamps are stable across calls: deriving them from each array's own index
  // gives one id two different timestamps depending on which list it appears in,
  // and the reconciler compares them.
  const ROW: Record<string, { publishedAt?: string | null; createdAt?: string | null }> = {
    a: { publishedAt: '2026-01-04T00:00:00.000Z', createdAt: '2026-01-04T00:00:00.000Z' },
    b: { publishedAt: '2026-01-03T00:00:00.000Z', createdAt: '2026-01-03T09:00:00.000Z' },
    b2: { publishedAt: '2026-01-03T00:00:00.000Z', createdAt: '2026-01-03T08:00:00.000Z' },
    c: { publishedAt: '2026-01-02T00:00:00.000Z', createdAt: '2026-01-02T00:00:00.000Z' },
    d: { publishedAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z' },
    q: { publishedAt: '2025-12-31T00:00:00.000Z', createdAt: '2025-12-31T00:00:00.000Z' },
    z: { publishedAt: '2025-12-30T00:00:00.000Z', createdAt: '2025-12-30T00:00:00.000Z' },
    n: { publishedAt: null, createdAt: '2026-01-03T12:00:00.000Z' },
    n2: { publishedAt: null, createdAt: '2026-01-03T11:00:00.000Z' },
  }
  const rows = (...ids: string[]) => ids.map((id) => ({ id, ...ROW[id] }))

  it('19. restores the row when nothing else touched the list', () => {
    expect(restoreRemovedRow(rows('b', 'c'), rows('a', 'b', 'c'), 'a', false)).toEqual(rows('a', 'b', 'c'))
  })

  it('20. restores it at its old position, not at an end', () => {
    expect(restoreRemovedRow(rows('a', 'c'), rows('a', 'b', 'c'), 'b', false)).toEqual(rows('a', 'b', 'c'))
  })

  it('21. TWO failed marks on one list both restore, in EITHER response order', () => {
    // The defect this function exists for, and the test that was missing when
    // it was fixed the first time. Two versions of this reconciler inferred
    // ownership from the list's SHAPE, and each lost a different row here:
    // the strict one lost A, and its subsequence replacement lost B. Running
    // only ONE of the two rollbacks — which the first test did — pins the half
    // that happens to work and reads as covered.
    const listed = rows('a', 'b', 'c')
    const snapA = listed
    const snapB = rows('b', 'c')

    // Both applies have run: A removed, then B removed.
    const afterBothApplies = rows('c')

    // A settles first, then B.
    const aFirst = restoreRemovedRow(afterBothApplies, snapA, 'a', false)
    expect(restoreRemovedRow(aFirst, snapB, 'b', false).map((r) => r.id)).toEqual(['a', 'b', 'c'])

    // B settles first, then A.
    const bFirst = restoreRemovedRow(afterBothApplies, snapB, 'b', false)
    expect(restoreRemovedRow(bFirst, snapA, 'a', false).map((r) => r.id)).toEqual(['a', 'b', 'c'])

    // And the OTHER MARK ORDER — b marked before a, so the marks proceed UP the
    // list. Varying only the response order, as the first version of this test
    // did, leaves this whole dimension untested, and it is where the remaining
    // position bug lives.
    const upSnapB = listed
    const upSnapA = rows('a', 'c')
    const upAfterBoth = rows('c')

    const bThenA = restoreRemovedRow(upAfterBoth, upSnapB, 'b', false)
    expect(restoreRemovedRow(bThenA, upSnapA, 'a', false).map((r) => r.id)).toEqual(['a', 'b', 'c'])

    const aThenB = restoreRemovedRow(upAfterBoth, upSnapA, 'a', false)
    expect(restoreRemovedRow(aThenB, upSnapB, 'b', false).map((r) => r.id)).toEqual(['a', 'b', 'c'])
  })

  it('22. declines when the caller says the list was replaced', () => {
    // A refetch, the background probe, a scope change, mark-all or a save owns
    // the list now. This is a FACT the caller supplies from a generation
    // counter — it is not inferable from the shape, which is what the two
    // earlier versions got wrong.
    expect(restoreRemovedRow(rows('z'), rows('a', 'b', 'c'), 'a', true)).toEqual(rows('z'))
  })

  it('23. declines to resurrect a row into a list that mark-all emptied', () => {
    // Mark-all clears the scope and bumps the generation, so `listReplaced` is
    // true. Without that fact an empty list looks exactly like "every other row
    // is mid-mutation", and the row would be spliced back into a list the
    // server has already marked read in full.
    //
    // The list is deliberately NOT empty here: `listReplaced` short-circuits on
    // the first line, so an empty `current` would make the emptiness inert and
    // the test would pass with its subject doing no work.
    expect(restoreRemovedRow(rows('q'), rows('a', 'b', 'c'), 'a', true)).toEqual(rows('q'))
  })

  it('23b. DOES restore into an empty list when nothing else replaced it', () => {
    // The mirror of 23, and the case that was genuinely uncovered: marking the
    // last remaining row. The list is empty for the ordinary reason, so a
    // failure must put the row back.
    expect(restoreRemovedRow([], rows('a'), 'a', false)).toEqual(rows('a'))
  })

  it('23c. puts an UNDATED row back at the bottom, not in the middle', () => {
    // Undated items sort LAST on Mongo (BSON puts null below Date). A predicate
    // that SKIPS undated rows walks straight past them and lands the restored
    // row above rows it belongs below. 94 items in the real corpus carry no
    // date, so this is a live case.
    expect(restoreRemovedRow(rows('a', 'n2'), rows('a', 'n', 'n2'), 'n', false).map((r) => r.id)).toEqual([
      'a',
      'n',
      'n2',
    ])
    // And a dated row restored into a list whose tail is undated goes ABOVE them.
    expect(restoreRemovedRow(rows('n', 'n2'), rows('a', 'n', 'n2'), 'a', false).map((r) => r.id)).toEqual([
      'a',
      'n',
      'n2',
    ])
  })

  it('23d. breaks a publishedAt TIE on createdAt, as the adapter does', () => {
    // Payload appends a `-createdAt` fallback whenever the sort key is not
    // unique. Strict `<` on publishedAt alone treats tied rows as
    // interchangeable and lands the restored row after all of them.
    expect(restoreRemovedRow(rows('a', 'b2', 'c'), rows('a', 'b', 'b2', 'c'), 'b', false).map((r) => r.id)).toEqual([
      'a',
      'b',
      'b2',
      'c',
    ])
  })

  it('23e. orders two undated rows by createdAt, whichever nullish form they use', () => {
    // `null` and `undefined` must compare EQUAL on publishedAt so the createdAt
    // tiebreak is reached. Treating them as distinct made each report the other
    // as above it, and the undated group silently lost its arrival order.
    const undatedNull = { id: 'un', publishedAt: null, createdAt: '2026-01-03T12:00:00.000Z' }
    const undatedUndef = { id: 'uu', createdAt: '2026-01-03T11:00:00.000Z' }
    const snapshot = [undatedNull, undatedUndef]
    expect(restoreRemovedRow([undatedUndef], snapshot, 'un', false).map((r) => r.id)).toEqual(['un', 'uu'])
    expect(restoreRemovedRow([undatedNull], snapshot, 'uu', false).map((r) => r.id)).toEqual(['un', 'uu'])
  })

  it('24. is a no-op when the row is already back', () => {
    const current = rows('a', 'b')
    expect(restoreRemovedRow(current, rows('a', 'b'), 'a', false)).toBe(current)
  })

  it('25. keeps the CURRENT row objects, not the snapshot ones', () => {
    // A refetch that replaced every row object with a fresher one carrying the
    // same id must keep its newer title; only the removed row comes from the
    // snapshot. Returning the snapshot wholesale would revert them all.
    // Dated deliberately: with no stamps at all the comparator has nothing to
    // order by and correctly appends, which would make this test about position
    // when its subject is object identity.
    const snapshot = [
      { ...ROW.a, id: 'a', title: 'old A' },
      { ...ROW.b, id: 'b', title: 'old B' },
    ]
    const current = [{ ...ROW.b, id: 'b', title: 'NEW B' }]
    const out = restoreRemovedRow(current, snapshot, 'a', false)
    expect(out.map((r) => r.id)).toEqual(['a', 'b'])
    expect(out[0]).toBe(snapshot[0])
    expect(out[1]).toBe(current[0])
  })

  it('26b. does not mutate either input', () => {
    // It runs inside a setItems updater, so it must be pure.
    const current = rows('c')
    const snapshot = rows('a', 'b', 'c')
    const currentCopy = [...current]
    const snapshotCopy = [...snapshot]
    restoreRemovedRow(current, snapshot, 'a', false)
    expect(current).toEqual(currentCopy)
    expect(snapshot).toEqual(snapshotCopy)
  })
})

describe('markCountDelta', () => {
  // The arithmetic is pure so it can be proved here rather than inferred from a
  // browser gate. The call site's other half — reading `wasRead` at apply time
  // from the live ref instead of a render closure — is what the AC 4 gate
  // covers.
  it('decrements only on a FRESH read', () => {
    expect(markCountDelta(false, 'read')).toBe(-1)
    expect(markCountDelta(true, 'read')).toBe(0)
  })

  it('increments only on a FRESH un-read, for both unread and undo', () => {
    expect(markCountDelta(true, 'unread')).toBe(1)
    expect(markCountDelta(true, 'undo')).toBe(1)
    expect(markCountDelta(false, 'unread')).toBe(0)
    expect(markCountDelta(false, 'undo')).toBe(0)
  })
})

describe('MutationOutcome.result — the response body phase 2 needs back', () => {
  // Save is the first mutation that has to read the SERVER'S answer: the save
  // id for the Outbox badge, `readAt`, and the fallback-template flag. Before
  // phase 2 the core discarded it, and the obvious alternative — a variable the
  // caller's `send` closes over — is wrong for the coalesced case, which is
  // exactly what test 3 below pins.

  it('1. a success carries what send resolved', async () => {
    const { mutate } = createMutator()
    const body = { ok: true, save: { id: 'save-1' }, state: { readAt: '2026-08-06T00:00:00.000Z' } }

    const outcome = await mutate(stub({ send: vi.fn(async () => body) }))

    expect(outcome).toEqual({ ok: true, result: body })
    // The same object, not a copy — the caller casts it and reads nested fields.
    expect(outcome.result).toBe(body)
  })

  it('2. a failure and an apply-throw both carry NO result', async () => {
    const { mutate } = createMutator()

    // Resolved-but-not-ok. The body IS the failure and already reaches
    // `onError`; putting it on the outcome too would both duplicate it and
    // change a shape eleven other assertions pin.
    const refused = { ok: false, error: 'nope' }
    const onError = vi.fn()
    const failed = await mutate(stub({ onError, send: vi.fn(async () => refused) }))
    expect(failed).toEqual({ ok: false })
    expect('result' in failed).toBe(false)
    expect(onError).toHaveBeenCalledWith(refused)

    // Threw, so there is no body at all.
    const threw = await mutate(
      stub({
        intent: 'threw',
        send: vi.fn(async () => {
          throw new Error('network')
        }),
      }),
    )
    expect(threw).toEqual({ ok: false })

    // And the apply-throw path, which settles before `send` is ever called.
    const send = vi.fn(async () => ({ ok: true }))
    const applyThrew = await mutate(
      stub({
        intent: 'apply-threw',
        apply: vi.fn(() => {
          throw new Error('apply blew up')
        }),
        send,
      }),
    )
    expect(applyThrew).toEqual({ ok: false })
    expect(send).not.toHaveBeenCalled()
  })

  it('3. a COALESCED duplicate resolves with the same result as the call it merged into', async () => {
    // The reason `result` rides on the outcome instead of a closure variable.
    // The second call's `send` never runs, so a variable its own `send` would
    // have written stays unset — and the caller cannot tell that apart from a
    // genuinely empty body. It still has real work to do with the id (phase 2's
    // Outbox badge minted a token for it), so it must receive the first call's
    // answer.
    const { mutate } = createMutator()
    const gate = deferred<{ ok: boolean; save: { id: string } }>()
    const send = vi.fn(() => gate.promise)

    const first = mutate(stub({ send }))
    const second = mutate(stub({ send }))

    const body = { ok: true, save: { id: 'save-shared' } }
    gate.resolve(body)

    expect(await first).toEqual({ ok: true, result: body })
    expect(await second).toEqual({ ok: true, result: body })
    // Coalesced, so exactly one request went out.
    expect(send).toHaveBeenCalledTimes(1)
  })
})

describe('AC 16 — overlapping saves on one item, applied in order', () => {
  // The save twin of the mark count bug phase 1 closed, and the same two-part
  // fix: the prior read state is read from the LIVE mirror at apply time, and
  // the arithmetic comes from `markCountDelta`. A save is terminal, so its
  // delta IS a read's.
  //
  // What makes this a real regression test rather than a restatement of
  // `markCountDelta`: the second save must observe what the FIRST one wrote,
  // which only holds because `mutate` serializes the two applies.

  // Drives two overlapping saves on one item — different why-lines, so they
  // serialize rather than coalesce, which is the sequence that can double-count.
  it('two overlapping saves on one item decrement the count exactly once', async () => {
    const { mutate } = createMutator()
    // The live mirror, standing in for `stateByIdRef.current[itemId]`.
    const mirror: { readAt: string | null } = { readAt: null }
    // The render closure captured BEFORE either save ran, standing in for the
    // `stateById` a render closed over. It never moves.
    let count = 10
    const gate = deferred<{ ok: boolean }>()

    const save = (why: string) =>
      mutate(
        stub({
          key: '/app-save:item-1',
          intent: `save:${why}`,
          apply: () => {
            // The LIVE mirror, read at apply time. Reading a render closure
            // here instead is the bug: both saves would take themselves to be
            // the first to read the item, and the count would fall by two.
            const wasRead = Boolean(mirror.readAt)
            count += markCountDelta(wasRead, 'read')
            mirror.readAt = `read-at-${why}`
          },
          send: () => gate.promise,
        }),
      )

    const first = save('first why')
    const second = save('second why')
    gate.resolve({ ok: true })
    await Promise.all([first, second])

    expect(count).toBe(9)
  })
})
