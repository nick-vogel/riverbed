// The generic optimistic-mutation core: paint locally, send, reconcile.
//
// Every mutating reader action is meant to route through `mutate()` so the UI
// changes before the request rather than after it. The semantics that make
// that safe — coalescing, serialization, rollback precedence, the explicit
// failure signal — are decided ONCE here and unit-tested, because they are the
// part that is easy to get subtly wrong at twelve call sites.
//
// This module is deliberately framework-free: no React, no fetch, and NO ROUTE
// STRINGS. A route literal appearing in this file is a bug — the transports in
// `../readerServerAdapter.ts` own those, and `../readerRoutePaths.ts` is the one
// declaration site for the strings themselves, which is what lets the AC 7 gate
// assert the reader's client tree holds each route in exactly one place.
//
// Read `docs/specs/riverbed-optimistic-mutations.md` AC 1 and AC 9 before
// changing anything below. Every clause here exists because an earlier draft
// got it wrong, and the comments say which.

// `result` carries what `send` resolved, and ONLY on success. Phase 2's save
// needs the server's body back — the save id for the Outbox badge, `readAt`,
// and the fallback-template flag — and reading it from a variable the caller's
// `send` closes over does not work: a COALESCED duplicate never runs its own
// `send` (see `mutate`), so its variable would stay unset and it could not tell
// that apart from an empty body. Carried on the outcome, the coalesced caller
// receives the call it merged into, which is the right answer for it.
//
// **Only on success, and that guard is load-bearing.** A failed send still
// RESOLVED a value in the `!isOk` case — `run` hands it to `onError` as the
// error. Putting it on the outcome too would both duplicate it and change the
// failure shape every existing caller and test already depends on.
type MutationOutcome = { ok: boolean; result?: unknown }

type Mutation<TBaseline = unknown> = {
  // Route + target entity id + the field group being written. The field group
  // is not optional padding: all four settings PATCH one `/api/users/:id`, and
  // feed rename and feed move both PATCH one `/api/subscriptions/:id`. Keyed on
  // route+id alone, a density change would drop behind an in-flight theme
  // change. Keyed on the route ALONE, a read on item A would suppress a read on
  // item B, which is the rapid-flick sequence the spec's Story 1 describes.
  key: string
  // The FULL argument tuple that determines both the request body and the local
  // patch — for a mark that is `(action, source)`, never `action` alone.
  // `source` changes client behavior without changing the request, so a manual
  // read must not be dropped behind an in-flight River auto-read: the row the
  // manual read should remove would survive. `undo` and `unread` hit the server
  // identically and differ on the client, so they are distinct intents too.
  intent: string
  // Captured when this key goes from idle to busy, and handed to `rollback`.
  // This is what makes a CHAINED failure roll back to the last confirmed-good
  // value instead of to whatever the last call happened to see. From `light`:
  // pick `dark` (PATCH1), pick `system` (PATCH2, queued), both fail — rolling
  // PATCH2 back to `dark` would strand the UI on a value the server never
  // accepted. The baseline is `light`, so that is where it lands.
  snapshot?: () => TBaseline
  // Runs SYNCHRONOUSLY at call time, never at dispatch time. A queued write
  // paints immediately and only its request waits; otherwise picking a second
  // option would leave the UI on the first until the first round trip finished,
  // which is the latency this whole design removes.
  apply: () => void
  // Reconciles against CURRENT state — it must not blindly restore a snapshot.
  // A rollback can arrive after the underlying list was replaced by a refetch
  // or a scope change, and reinserting a row into a list it no longer belongs
  // to is worse than not rolling back at all.
  rollback: (baseline: TBaseline) => void
  // Fails on rejection OR on a falsy / non-ok resolution — see `isOk`.
  send: () => Promise<unknown>
  // The failure surface. SKIPPED when this write was superseded, because it
  // would report on a state the user has already replaced.
  onError: (error: unknown) => void
}

// The failure signal is explicit rather than inferred from a `Response` shape,
// because not every transport returns one. `renameSubscription` and
// `moveSubscriptionFolder` return `Promise<boolean>`, so a helper testing
// `result.ok` would read BOTH `true` and `false` as failure and roll back every
// successful rename. That defect would surface in phase 3; it is covered here
// in phase 1 so it never gets the chance.
function isOk(result: unknown): boolean {
  if (result === true) return true
  // Covers false, 0, '', null and undefined. A transport that resolves nothing
  // meaningful has not told us it succeeded.
  if (!result) return false
  if (typeof result === 'object' && 'ok' in result) {
    return Boolean((result as { ok: unknown }).ok)
  }
  // A truthy value with no `ok` field (a parsed body, an id, a Date) is a
  // success: the transport resolved rather than threw and had nothing to deny.
  return true
}

type PendingCall = {
  intent: string
  // The value of the key's applied-counter at the moment THIS call painted.
  // The rollback precedence rule compares against it.
  seq: number
  promise: Promise<MutationOutcome>
  settle: (outcome: MutationOutcome) => void
  dispatch: () => void
}

type KeyState = {
  inFlight: PendingCall | null
  queue: PendingCall[]
  // Increments on every apply for this key. NOT a count of successes.
  appliedSeq: number
  baseline: unknown
}

// Runs a caller-supplied hook without letting it break the queue. The hooks are
// UI side effects (setState, a toast, localStorage) and there is nothing useful
// this module can do about one throwing — but there is a great deal of harm it
// can do by propagating, so it is swallowed here and nowhere else.
function safely(fn: () => void): void {
  try {
    fn()
  } catch (thrown) {
    // Swallowed but NOT silent. A genuine TypeError in a rollback leaves the
    // count adjusted and the list unrestored — a half-state — and an empty
    // catch would turn this guard into the place such defects go to hide. The
    // queue stays safe either way; only the diagnosis changes.
    console.error('[optimisticMutation] a mutation hook threw and was contained', thrown)
  }
}

type Mutator = {
  mutate: <TBaseline>(mutation: Mutation<TBaseline>) => Promise<MutationOutcome>
  // How many calls are pending on a key (in flight plus queued). It exists for
  // tests that need to prove the queue DRAINED rather than merely that a
  // promise settled — the two come apart exactly when the queue is wedged.
  pending: (key: string) => number
  // How many keys the registry currently holds, in the same spirit as
  // `pending`: a test-visible fact that the public behavior otherwise hides.
  //
  // It exists because an ORPHANED entry has no behavioral signature at all —
  // `pending` reports 0 for one, and the next call on that key still takes its
  // snapshot, so nothing observable distinguishes a cleaned-up key from a leaked
  // one. A review caught an assertion claiming to prove the cleanup that could
  // not fail, and then a replacement that also could not fail. A reading session
  // marks thousands of items, so an entry that outlives its chain is an
  // unbounded map, and this is the only way to gate it.
  size: () => number
}

// A `send` that never settles wedges a key exactly the way a throwing hook did:
// later writes paint locally and queue forever, and any awaiting caller hangs.
// A hung request is the likeliest way to reach that in production, so the race
// is built in rather than left to each transport.
//
// **The caveat, stated because it is real:** a timed-out request may still land
// afterwards. The local state has already rolled back by then, so the server and
// the UI disagree until the next refetch. That is strictly better than the
// alternative — a key dead for the rest of the session — but it is not free,
// which is why the window is generous rather than snappy.
export const MUTATION_TIMEOUT_MS = 30_000

// `timeoutMs` IS SUPPLIED BY TESTS ONLY, and it stays (#112 part 4). Three tests
// set it so a 30-second race settles in milliseconds, and test 26 pins
// `MUTATION_TIMEOUT_MS > 0` separately so an override cannot hide the default
// being turned off. Driving the real window instead would need fake timers
// across a promise race that the other 38 tests in that file await for real.
export function createMutator({ timeoutMs = MUTATION_TIMEOUT_MS } = {}): Mutator {
  const keys = new Map<string, KeyState>()

  const stateFor = (key: string): KeyState => {
    const existing = keys.get(key)
    if (existing) return existing
    const created: KeyState = { inFlight: null, queue: [], appliedSeq: 0, baseline: undefined }
    keys.set(key, created)
    return created
  }

  function mutate<TBaseline>(mutation: Mutation<TBaseline>): Promise<MutationOutcome> {
    const state = stateFor(mutation.key)

    // COALESCE. An identical repeat while one is already pending is dropped,
    // and resolves with the pending call's outcome — never early, never
    // hanging. `markReadWithUndo` awaits `mark` before toasting, so a dropped
    // duplicate that resolved immediately would toast before the server
    // answered. Comparing against the LAST pending call (the queue tail, or the
    // in-flight one when the queue is empty) is what makes read+read collapse
    // while read+unread+read still queues the third.
    const last = state.queue.length ? state.queue[state.queue.length - 1] : state.inFlight
    if (last && last.intent === mutation.intent) return last.promise

    // The baseline belongs to the CHAIN, not to the call: it is captured only
    // when the key is idle, so every write queued behind an in-flight one rolls
    // back to the same last confirmed-good value.
    const idle = !state.inFlight && state.queue.length === 0
    if (idle) {
      // `snapshot` is caller-supplied like every other hook, and it is the ONE
      // that runs BEFORE this call is registered — so an unguarded throw here
      // escapes `mutate` itself rather than being contained, which breaks this
      // module's stated contract of "always settles, never rejects" for every
      // caller. The callers are `void`-ed event handlers, so the rejection is
      // also unhandled and silent, and any `finally` the caller relies on to
      // re-enable its control never runs.
      //
      // Not hypothetical: phase 3's theme snapshot reads `localStorage`, which
      // throws `SecurityError` in Safari private browsing and anywhere site data
      // is blocked — and `setTheme` is the one mutation with a disabled-while-
      // busy control, so the escape left every theme button dead for the rest of
      // the session. Treated as an immediately-failed mutation, exactly as a
      // throwing `apply` is.
      try {
        state.baseline = mutation.snapshot ? mutation.snapshot() : undefined
      } catch (thrown) {
        if (!state.inFlight && state.queue.length === 0) keys.delete(mutation.key)
        safely(() => mutation.onError(thrown))
        return Promise.resolve({ ok: false })
      }
    }

    state.appliedSeq += 1
    const seq = state.appliedSeq

    let settle!: (outcome: MutationOutcome) => void
    const promise = new Promise<MutationOutcome>((resolve) => {
      settle = resolve
    })

    const call: PendingCall = {
      intent: mutation.intent,
      seq,
      promise,
      settle,
      dispatch: () => {
        void run(mutation, call, state)
      },
    }

    // REGISTERED BEFORE `apply` RUNS, and the order matters. `apply` is
    // caller-supplied and may itself call `mutate` on this same key; registering
    // afterwards let that nested call claim the in-flight slot first, so the
    // outer call queued behind its own nested one and the two dispatched in the
    // wrong order.
    //
    // SERIALIZE same key, different intent. Not "sent in order" — the second
    // request is not ISSUED until the first settles. The mark route is a
    // read-modify-write (findByID + find + update-or-create), so two concurrent
    // marks on one item can terminate on the wrong readAt.
    //
    // The route is named in `../readerRoutePaths.ts`, not here — including in
    // comments. The AC 7 gate matches the literal wherever it appears, and this
    // file's whole contract is that it holds no route strings.
    const dispatchNow = !state.inFlight
    if (dispatchNow) state.inFlight = call
    else state.queue.push(call)

    // A throwing `apply` is a programming error, but it must not take the key
    // down with it. Without this guard the throw propagates out of `mutate` into
    // the eight call sites that do `void mark(...)` — an unhandled rejection
    // nobody sees — AND leaves the call registered with nothing to ever settle
    // it. Treated as an immediately-failed mutation instead, so `mutate`'s
    // contract of "always settles, never rejects" holds for every caller.
    try {
      mutation.apply()
    } catch (thrown) {
      // Unregister this exact call, then let the queue carry on without it.
      if (state.inFlight === call) {
        state.inFlight = null
        const next = state.queue.shift()
        if (next) {
          state.inFlight = next
          next.dispatch()
        }
      } else {
        const at = state.queue.indexOf(call)
        if (at !== -1) state.queue.splice(at, 1)
      }
      // Give back the sequence number too. Without this, a queued call whose
      // apply throws leaves `appliedSeq` inflated, and the call AHEAD of it then
      // reads as superseded by a call that no longer exists — so its rollback
      // and its error are both skipped, and its optimistic patch stays on
      // screen with nothing to explain it.
      if (state.appliedSeq === seq) state.appliedSeq -= 1
      if (!state.inFlight && state.queue.length === 0) keys.delete(mutation.key)
      safely(() => mutation.onError(thrown))
      settle({ ok: false })
      return promise
    }

    if (dispatchNow) call.dispatch()

    return promise
  }

  async function run<TBaseline>(
    mutation: Mutation<TBaseline>,
    call: PendingCall,
    state: KeyState,
  ): Promise<void> {
    let ok = false
    let error: unknown = null
    // Hoisted so the success path can hand it to the caller on the outcome.
    // Stays `undefined` when `send` threw or timed out — there is no body then.
    let result: unknown = undefined

    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const sent = mutation.send()
      result =
        timeoutMs > 0
          ? await Promise.race([
              sent,
              new Promise((_resolve, reject) => {
                timer = setTimeout(() => reject(new Error('mutation timed out')), timeoutMs)
              }),
            ])
          : await sent
      ok = isOk(result)
      if (!ok) error = result
    } catch (thrown) {
      ok = false
      error = thrown
    } finally {
      // Cleared on every path, or the timer holds the event loop open for the
      // full window after a fast response — which in a test run means the
      // process hangs long after the assertions passed.
      if (timer !== undefined) clearTimeout(timer)
    }

    // The recovery half runs in a `finally`, and the failure-surface half is
    // wrapped, because THE FAILURE SURFACE MUST NOT BE ABLE TO WEDGE THE QUEUE.
    // Before this guard a throw anywhere in `rollback` or `onError` left
    // `inFlight` set, the queue undrained, the registry entry undeleted and the
    // caller's promise never settled — so that item's key was dead for the rest
    // of the session: every later mark on it painted locally, queued forever,
    // and `markReadWithUndo`'s await never returned. Not hypothetical for
    // phase 3, whose theme rollback writes `localStorage`, and that throws
    // `SecurityError` in Safari private browsing and wherever site data is
    // blocked.
    try {
      if (!ok) {
        // THE PRECEDENCE RULE. A rollback is discarded when a later write to the
        // same key has already APPLIED its local patch — applied, not succeeded.
        // "Succeeded" is unreachable here by construction: same-key dispatch is
        // serialized, so a later write cannot have succeeded while an earlier one
        // is still in flight. A helper testing "succeeded" would therefore roll
        // back in exactly the case that matters and drag the UI backwards.
        const superseded = state.appliedSeq > call.seq
        if (!superseded) {
          safely(() => mutation.rollback(state.baseline as TBaseline))
          safely(() => mutation.onError(error))
        }
      }
    } finally {
      state.inFlight = null

      // A queued write still dispatches after the write ahead of it FAILED. The
      // failure does not revoke the user's later intent.
      const next = state.queue.shift()
      if (next) {
        state.inFlight = next
        next.dispatch()
      } else {
        // The chain is done. Drop the whole entry rather than just resetting it:
        // a reading session marks thousands of items, and a per-item entry that
        // outlives its chain is an unbounded map. Deleting also resets
        // `appliedSeq`, which is correct — precedence only ever compares calls
        // within one chain.
        keys.delete(mutation.key)
      }

      // `result` only when ok — see the `MutationOutcome` comment. A failure
      // resolves the exact same shape it always did.
      call.settle(ok ? { ok: true, result } : { ok: false })
    }
  }

  return {
    mutate,
    pending: (key: string) => {
      const state = keys.get(key)
      if (!state) return 0
      return (state.inFlight ? 1 : 0) + state.queue.length
    },
    size: () => keys.size,
  }
}

// **There is deliberately NO module-level singleton.** `reader.tsx` holds its
// own instance in a ref, one per mount, because a shared registry outlives the
// component: navigate away from the reader and back while a mark is in flight,
// repeat the same mark, and the new mount's call coalesces onto the OLD mount's
// pending call — so the new call's `apply` never runs and its row never paints.
// Per-mount instances make that unreachable and cost nothing, since coalescing
// only ever needs to span one mount's lifetime.
