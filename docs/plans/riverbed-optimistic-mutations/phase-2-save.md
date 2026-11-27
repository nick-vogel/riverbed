---
title: Phase 2 — save on the helper, with a lossless failure path
status: approved
spec: ../../specs/riverbed-optimistic-mutations.md
phase: 2
asana: 1217205134594944
created: 2026-08-05
updated: 2026-08-06
---

# Phase 2 — save on the helper, with a lossless failure path

Save is the one hot-path mutation where a failure can destroy user input. `doSave`
(`reader.tsx:2515`) awaits a live article extraction with no pending state, and the why-line the
user typed lives in a single-valued `whyDraft` (`:956`). Phase 1's helper gives it paint-first
behavior; this phase's real work is making the failure path lossless, and doing it without
inventing a fake outbox row or a reopened prompt.

Three things here are decided in the spec and are not open: the failure surface is a **toast with
a Retry action carrying the why-line**, never a reopened prompt (AC 12); the Outbox badge uses a
**separate in-flight counter**, never a synthetic row in `outbox` (AC 15); and `/demo` stays
byte-identical in behavior (AC 17).

Phase 1's helper, its coalescing semantics and its `mutationTransports.ts` module are
prerequisites. This phase adds `sendSave(itemId, why)` to that module.

**It also makes one ADDITIVE change to the core, decided 2026-08-06 (see Clarifications).** Save is
the first mutation that needs the server's response body back — `readAt`, the fallback flag and the
save id — and `MutationOutcome` currently carries `{ ok: boolean }` only, with `run()` discarding
the resolved `send()` value on success (`optimisticMutation.ts:18`, `:256`-`257`). `MutationOutcome`
gains an optional `result?: unknown` carrying that value. **No existing semantics change**: mark
ignores the new field, every phase 1 assertion holds unchanged, and the standing rule that a
SEMANTICS change to the core signals incomplete phase 1 tests is untouched — this is a widened
return type, not a behavior change. Step 1 states the required test additions.

## Lane isolation

Same as phase 1. Every gate command passes `BASE_URL=http://localhost:3100` and
`MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic` explicitly; the defaults point at the
other checkout.

## AC ledger

- **Closed before this phase:** AC 1, 2, 3, 4, 7, 9, 10 (phase 1) and AC 5, 6 (phase 1b). **AC 8 is
  a production reading only Nick can take and may still be open when this phase runs — it blocks
  nothing here.** Corrected 2026-08-05: this line previously read "AC 1–10 (phase 1)", which stopped
  being true when AC 5 and AC 6 moved to phase 1b.
- **Closes:** AC 11, 12, 13, 14, 15, 16, 17
- **Open after this phase:** AC 18–22 (phase 3)

## Open questions from the spec

None owned by this phase. The former Open question 1 (the failed-save restore shape) is closed in
AC 12: a toast with Retry, because `savingItemId`, `whyDraft` and `saveError` are single-valued
(`reader.tsx:955`-`957`), so once AC 11 closes the prompt optimistically the user may already
have a prompt open for a different item when the failure lands — a reopened prompt would either
clobber that draft or have nowhere to render.

## Clarifications

### Session 2026-08-06

Taken at the just-in-time review gate, before implementation. Each is applied into the steps, gates
and risks it touches, not only recorded here.

1. **`MutationOutcome` gains an optional `result`, rather than `doSave` capturing the body in a
   closure.** Save is the first mutation needing the server's response back, and the core discarded
   it. The closure alternative breaks on a coalesced duplicate: the second call's `send` never runs,
   so its captured variable stays null and it cannot distinguish that from an empty body — while
   still owing Step 4 a server save id for the badge token it minted. Carrying the value on the
   outcome hands the coalesced caller the first call's body, which is the correct answer for it.
   Applied in the intro, Step 1 (mechanism, the closure rejection, test additions) and the Risks
   table.

   **Corrected at review pass 2, and the correction matters.** "Additive" was first written as
   "every phase 1 assertion passes unmodified", and that is FALSE: the suite asserts exact outcome
   shape with `toEqual`, so five success-path expectations widen. Two things came out of it. The
   settle call now carries `result` only when `ok` — without that guard a failed `send`'s resolved
   body would ride on the failure outcome too, breaking eleven more assertions and putting the
   failure body somewhere it does not belong. And the five widening assertions are enumerated by
   line, so the diff check in Verification item 7 became "exactly these five, plus additions"
   instead of "additions only". A guard nobody can satisfy gets waived during implementation; a
   guard with a number in it does not.

2. **The Outbox badge's second clear clause is DISPATCHED-after-the-response, not settled-after.**
   `loadOutbox` has three overlapping callers including a 4-second poll, so a refetch dispatched
   before the response can settle after it while carrying pre-save data; a settle-time rule clears
   against data that cannot contain the save and dips the badge. Rejected alternatives: accepting
   the dip (it fails Case E assertion 3, the plan's own gate), and dropping the clause (a save a
   bridge client drains never appears in a refetch, so the badge would stay high until reload).
   Applied in Step 4's clear rule with a dispatch-counter mechanism, the entry's `clearFromSeq`
   field, new Case E assertion 5, a second mutation check, and a new Risks row.

3. **Save's own single-row removal must stop bumping `listGenRef`** (`reader.tsx:2544`), matching
   `mark`. Discovered while wiring the rollback to `restoreRemovedRow`: left in, save's `apply`
   invalidates its own generation snapshot, its `rollback` reads `listReplaced === true`, and a
   failed save silently never restores its row. Applied in Step 2 with a third mutation check.

Bucket-A items closed from the codebase in the same pass, not listed individually here: thirteen
stale `reader.tsx` citations (phases 1 and 1b moved the code roughly 210 lines), one citation naming
the wrong route, the AC 16 fix description corrected to the shipped `stateByIdRef` mechanism, the
rollback pointed at `restoreRemovedRow`/`compareUnreadOrder`/`listGenRef`, the in-flight structure
stated as one concrete shape, and Step 5's review pass extended to `SavePrompt`'s own prop contract.

## Steps

### Step 1 — the prompt closes and the item reaches its terminal state before the response

**Output:** `node scripts/gate-optimistic-save.mjs` passes Case A (AC 11), with its mutation check
recorded.

Add `sendSave(itemId, why)` to `src/app/_frontend/reader/mutationTransports.ts`, owning the
`'/app-save'` literal for this call site. Note the literal legitimately stays in `reader.tsx` at
`:1562` — the out-of-scope `removeSave` Undo re-save keeps its own `fetch`. So this phase adds no
repo-wide `/app-save` count assertion; AC 21's phase-3 check is function-scoped for exactly this
reason.

Rewrite `doSave` (`reader.tsx:2515`) as a `mutate(...)` call:

- **Key:** `` `/app-save:${itemId}` `` — route + entity id; field group constant for saves.
- **Intent:** the why-line is part of what determines the request body, so the intent is
  `` `save:${why}` ``. Two confirms of the same why-line on the same item coalesce; a different
  why-line is a different intent and serializes.
- **`apply`, at call time:** close the prompt (`setSavingItemId(null)`, `setWhyDraft('')`,
  `setSaveError(null)`), apply the terminal-state UI — **an optimistic `readAt` write** (added
  2026-08-06 during implementation; see the Execution log. Without it the deferred branch shows the
  user nothing until the response, because the row stays put and only the read state would have
  dimmed it), the feed count decrement guarded by
  `stateById[itemId]?.readAt`, and the row removal, taking the **deferred**
  `pendingSheetRemovalRef` branch when `openItem?.id === itemId` and the immediate
  `setItems(filter)` branch otherwise. Both branches and their comments at `:2537`-`:2546` are
  preserved behavior per the spec's Constraints.
- **`send`:** `() => sendSave(itemId, why)`.
- **Response-derived work stays after the response**, not in `apply`: `setStateById` from
  `json.state.readAt`, the fallback warning (Step 3), the outbox refetch, and the `save_created`
  event (Step 3).

**How `doSave` gets `json` — the additive core change.** `mutate()` resolves to a `MutationOutcome`,
so the response body has to travel on it:

    export type MutationOutcome = { ok: boolean; result?: unknown }

In `run()`, hoist the resolved `send()` value out of the `try` block and pass it through the single
existing settle call in the `finally` (`optimisticMutation.ts:310`), **carrying it only on
success**:

    call.settle(ok ? { ok: true, result } : { ok: false })

**The `ok ?` guard is load-bearing, not tidiness.** A failed send still RESOLVED a value in the
`!isOk(result)` case — `run()` assigns it to `error` at `:257` — so an unguarded
`call.settle({ ok, result })` would put that body on the failure outcome too. Besides being wrong
(the body is the failure, and it is already delivered to `onError`), it would break eleven phase 1
assertions that pin the exact failure shape. With the guard, the failure shape is byte-identical to
today. The two early-settle paths need no change: the apply-throw path (`:227`) never called `send`,
and a timed-out or rejected `send` has no body to carry.

`doSave` then reads it once:

    const outcome = await mutate({ … })
    if (!outcome.ok) return
    const json = outcome.result as SaveResponse

**Why this and not a variable `send` closes over.** A closure would work for a single call and fail
for a coalesced one. An identical repeat on the same key+intent is dropped and resolves with the
FIRST call's promise (`optimisticMutation.ts:153`-`154`), so the second `doSave`'s `send` never
runs, its captured variable stays `null`, and it cannot tell that case apart from a genuine empty
body. Carrying the value on the outcome means the coalesced caller receives the first call's parsed
body, which is the correct answer for it — and Step 4 depends on exactly that, because the second
confirm also minted an in-flight badge token that needs the same server save id.

**Three test additions to phase 1's suite, all in
`src/app/_frontend/reader/optimisticMutation.test.ts`:** a success resolves with `result` set to
what `send` resolved; a coalesced duplicate resolves with the SAME `result` as the call it merged
into; a failure and an apply-throw both resolve with `result` absent.

**⚠ FIVE existing success-path assertions widen, and they are enumerated because the count is the
gate.** The suite asserts exact outcome shape with `toEqual`, so every assertion on a SUCCESSFUL
outcome changes from `toEqual({ ok: true })` to `toEqual({ ok: true, result: <what that test's
send resolved> })`. They are lines **95, 476, 491, 547 and 575** (verified 2026-08-06). This is a
widening, not a weakening: each one goes from pinning one field to pinning two, so the suite gets
stronger. **No failure-path assertion may change** — the `ok ?` guard above exists so that all
eleven of them (`:71`, `:82`, `:99`, `:140`, `:141`, `:469`, `:486`, `:516`, `:517`, `:539`, `:569`)
stay byte-identical. Editing any assertion outside those five, or weakening any of the five to
`toMatchObject`, means the change stopped being additive — that is a defect, not a test update.

The why-line validation (`if (!why) setSaveError(...)`) stays **before** the `mutate` call — an
empty why-line is not a mutation at all, and it is the one case where the prompt must stay open.

**Gate — new `scripts/gate-optimistic-save.mjs`.** `serviceWorkers: 'block'` on the context: the
pass-through worker at `public/sw.js` (registered `reader.tsx:1869`) defeats `page.route`, and
without the block the delay silently never applies and the gate passes against unfixed
server-first code.

**Case A.** `page.route('**/app-save', …)` holding the response ≥2s. Confirm a save from a list
row with no sheet open, then assert **while the request is still open**: the prompt is gone, the
row has left the unread list, and the sidebar feed count decremented. Add a second sub-case from
the **open sheet**: the row stays, dims, and the removal defers — existing semantics AC 11 must
not regress.

**Verify:**

    BASE_URL=http://localhost:3100 \
      MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic \
      node scripts/gate-optimistic-save.mjs

Mutation check: revert `doSave` to await the response before closing the prompt → Case A fails.

### Step 2 — a failed save gives the why-line back, and cannot clobber a second draft

**Output:** the gate passes Case B (AC 12) and the AC 16 regression test is green.

**`rollback` and `onError`.** Rollback restores the row (or un-dims it) and re-increments the feed
count, reconciled against current state per AC 9 — never a blind reinsert. Reuse the machinery
`mark` already uses rather than reinventing an ordering rule: `restoreRemovedRow`
(`src/app/_frontend/reader/mutationTransports.ts:81`), which takes the current list, the snapshot
captured at apply time, the item id and a `listReplaced` flag, returns `current` untouched when the
list was replaced or the row is already back, and otherwise splices the row in at the position the
`compareUnreadOrder` / `UNREAD_SORT` contract gives it (`src/lib/unreadOrder.ts:78`, `:43`). The
`listReplaced` flag comes from the list-generation guard `listGenRef` (declared `reader.tsx:2904`,
snapshotted in `mark`'s `apply` at `:2299`/`:2302`, compared in its `rollback` at `:2360`), which
every writer of `items` other than the mutation's own single-row removal bumps.

**⚠ `doSave` currently bumps `listGenRef` at `reader.tsx:2544`, immediately before its own
`setItems(filter)`. That bump MUST be removed as part of the Step 1 rewrite** — `mark` deliberately
does not bump on its own single-row removal, and the three OTHER bump sites (`:1083`, `:1405`,
`:2734`) are all foreign writers. Left in place, save's `apply` would increment the
generation and its own `rollback` would then read `listReplaced === true`, so `restoreRemovedRow`
returns the list untouched and **a failed save never restores its row** — silently, and only on the
failure path the whole step exists to make lossless. Verify by grep that exactly the sites above
remain after the rewrite. `onError` raises a
toast carrying a **Retry action that closes over the original `itemId` and the original why-line**
and re-invokes the same `mutate` call. It must not touch `savingItemId`, `whyDraft` or
`saveError`: those three are single-valued and by the time a failure lands they may belong to a
different item's open prompt.

**AC 16 — the save-path stale-closure double-decrement (`reader.tsx:2535`).** Identical shape to
the mark bug phase 1 closed: `stateById[itemId]?.readAt` read from a closure inside an async body,
so two overlapping saves both see "not read" and both decrement. The fix is the same two-part one
phase 1 actually shipped: the prior read state comes from the **live ref mirror**
`stateByIdRef.current[itemId]`, read synchronously inside `apply` (`stateByIdRef` is declared at
`reader.tsx:2872` and reassigned every render at `:2873`; `mark` reads it at `:2264`-`:2265`), and
the count delta comes from a pure tested function (`markCountDelta`,
`src/app/_frontend/reader/mutationTransports.ts:122`). Note save has no state updater to nest the
read into: its count adjustment goes through `adjustUnreadCount`, not a `setState` callback, so the
ref mirror is the half of the pattern that carries over. Add a unit test alongside phase 1's,
driving two overlapping saves on one item against a delayed `send` and asserting exactly one net
decrement.

**Gate Case B — the second-prompt case, which is the whole point of AC 12.** Force a 500 on
`/app-save` for item A **while a prompt for item B is open with text typed in it**. Assert all
four:

1. item A's row is restored to the list and its count is back,
2. an error toast is showing,
3. **item B's open prompt and its typed draft are untouched**,
4. clicking Retry re-sends **item A's original why-line** (assert on the intercepted request body,
   not on the UI), and on success item A reaches its terminal state.

**Verify:**

    node scripts/gate-optimistic-save.mjs      # Case B
    pnpm vitest run src/app/_frontend/reader/optimisticMutation.test.ts

Three mutation checks: (1) make `onError` write `setWhyDraft` → assertion 3 fails; (2) restore the
closure read of `stateById` in the save count path → the AC 16 unit test fails; (3) reinstate the
`listGenRef.current += 1` ahead of save's own removal → Case B assertion 1 fails, because the
rollback reads the list as replaced and declines to restore the row.

### Step 3 — the fallback warning still lands, and `save_created` still means "saved"

**Output:** the gate passes Cases C and D (AC 13, AC 14), with both mutation checks recorded.

Both of these are response-derived and must run **after** reconciliation, not at apply time.

**AC 13 — the fallback warning.** `setTemplateFallbackWarning(...)` is driven by
`json.save?.usedFallbackTemplate` (`app-save.ts:194` returns it). The prompt is already closed by
then, so the warning must render on a surface that survives the prompt's close. Case C stubs a
response with `usedFallbackTemplate: true` and asserts the warning reaches the user; keep the
existing v1 AC 23 wording and its Settings pointer.

**AC 14 — analytics ordering.** `op()?.track('save_created')` fires **only** past a confirmed
successful response: never at optimistic-apply time, never on failure. The comment at
`reader.tsx:2563`-`2566` explaining the `save_created`/`demo_save` split is preserved verbatim.
Case D asserts it on both branches: one confirmed save fires exactly one `save_created`, and a
forced 500 fires none. Assert on the tracking call, following `scripts/gate-analytics.mjs`'s
existing interception approach.

**Verify:** `node scripts/gate-optimistic-save.mjs` (Cases C, D). Mutation checks: (1) move the
`track` call above the await → Case D's failure branch fails; (2) drop the fallback flag handling
→ Case C fails.

### Step 4 — the Outbox badge counts the pending save without faking a row

**Output:** the gate passes Case E (AC 15) with its five assertions and both mutation checks.

`outboxPending` is `outbox.length` (`reader.tsx:2821`). **Do not insert a synthetic record into
`outbox`.** That list is keyed by `o.id` by the out-of-scope retry (`:1526`) and remove (`:1546`)
handlers, and the 4-second poll while the Outbox view is open (`:1931`) overwrites it wholesale
from `/app-reader/outbox` (`loadOutbox`, `:1502`), so a fake row is both actionable and
short-lived.

Add a **separate in-flight structure**, held outside `outbox`: a `Map<string, { serverId: string |
null; clearFromSeq: number | null }>` keyed by a client-side token minted at confirm time. The badge is
`outbox.length + inFlight.size` — `Map#size`, so the arithmetic is unchanged by the entry's value
shape.

**The clear rule, both clauses, because either alone is broken:**

- **Clear by save id, never by count.** `/app-save` returns the save id (`app-save.ts:194`) and
  `loadOutbox` keys rows by `o.id` (`:1508`). A count-based clear double-counts when two saves are
  in flight.
- **Clear when a row with that id appears in a refetch, OR on the first refetch DISPATCHED after
  the response landed, whichever comes first.** The second clause is not belt-and-braces: the outbox
  holds only unsynced saves, so a capture a bridge client drains before the refetch lands **never
  appears in it**, and an appearance-only rule would leave the badge permanently high with no
  recovery short of a reload.

  **DISPATCHED after, not settled after — corrected 2026-08-06 (see Clarifications), and the
  distinction is the whole clause.** `loadOutbox` is invoked from three independent, overlapping
  call sites: the mount/view-change effect, the 4-second poll (`:1931`) and `doSave`'s own
  un-awaited call (`:2562`). A poll dispatched BEFORE the response can therefore settle AFTER it
  while still carrying outbox state from before the save existed server-side. Under a settle-time
  rule that in-flight entry clears against data that could not contain it, and the badge drops by
  one until the next poll — the exact dip Case E assertion 3 forbids, reached by a path the
  response-time clear was never the only cause of.

  **Mechanism:** `loadOutbox` takes a monotonic dispatch counter, incremented as its first
  synchronous act and captured per call. When a save's response lands, the entry records the
  counter's CURRENT value; a settling refetch may clear that entry only if its own captured value
  is strictly greater. That is exactly "started after the response", and it is a comparison rather
  than a timer, so it holds under any interleaving.
- **Never clear at response time.** `doSave` fires `void loadOutbox()` un-awaited (`:2562`), so
  clearing on the response drops the badge before the refetch arrives and the count visibly dips
  then rises.
- **On failure, clear immediately.**

Because the entry exists before the response returns the id, it is created at confirm time as
`inFlight.set(token, { serverId: null, clearFromSeq: null })`. "Re-key" means only this: when the
response lands, the entry's two fields are filled in — `serverId = json.save.id` and `clearFromSeq`
= the outbox dispatch counter's current value. The Map key stays the token and the Map's size never
changes, so the badge cannot dip at that moment. Both clear clauses then read those fields: the
appearance clause matches `serverId` against a refetched row's `o.id`, and the dispatched-after
clause fires when a settling refetch's own captured dispatch value exceeds `clearFromSeq`. Both
delete the entry by its token. An entry still carrying `serverId: null` is not yet eligible for
either clause, and can only leave via the failure clause above.

**Gate Case E** asserts five things, all of them:

1. the badge increments **before** the delayed `/app-save` response lands,
2. the outbox list renders **no extra row** meanwhile,
3. the badge **never decreases** between confirm and the reconciled count (sample it repeatedly
   across the window, not just at the endpoints),
4. it does **not double-count** after the 4-second poll fires — hold the view on the Outbox long
   enough for at least one poll cycle,
5. **a poll that spans the response does not clear the entry.** Hold the Outbox view open so the
   poll is running, then time the `/app-save` release and a held `/app-reader/outbox` response so
   that outbox refetch is DISPATCHED before the save response and SETTLES after it, returning a
   body that does not contain the new save. The badge must not drop. This is the assertion that
   distinguishes the dispatched-after rule from the settle-after rule, and without it the corrected
   rule is untested.

   **Choreograph it by counting route invocations, not by racing wall-clock timers** — this case
   holds two `page.route` handlers concurrently against a real 4-second interval, and a
   timer-based script is exactly the shape that goes flaky. `/app-reader/outbox` is fetched from
   one place only (`loadOutbox`, `:1503`), so the handler can count its own invocations, park the
   Nth one on a deferred promise, and hand the test a resolver. The sequence is then deterministic
   and assertion-driven: park the outbox call → confirm the save → release `/app-save` → await
   the badge sample → resolve the parked outbox response with a pre-save body → assert the badge
   did not drop. **If this proves flaky in practice, split it into its own case rather than
   loosening it**; a sampling assertion that passes because it never reached the interleaving is
   the failure mode this whole phase's lore warns about.

**Verify:** `node scripts/gate-optimistic-save.mjs` (Case E). Two mutation checks: (1) clear the
in-flight entry at response time instead of on the refetch → assertion 3 fails on the dip; (2)
compare the refetch's dispatch value with `>=` instead of `>`, or clear on settle order rather than
dispatch order → assertion 5 fails.

### Step 5 — `/demo` is provably untouched

**Output:** `node scripts/gate-demo.mjs` passes **unchanged**, plus a recorded review pass over
`demo.tsx`'s two `SavePrompt` callers AND over `SavePrompt`'s own prop contract.

`demo.tsx` passes its own `confirmSave` into the shared `SavePrompt` (`demo.tsx:313`, `:371` — the
`onConfirm` prop lines; the elements open at `:310` and `:368`) and
fires `demo_save`, never `save_created`. It runs on local state with no `fetch`. It is out of
scope, and the risk this step covers is that a change to the shared `SavePrompt` component's props
or close semantics leaks into it.

The review pass records, for each of the two callers: the prop surface it passes, that no
`mutate(...)` call reaches it, and that the analytics event is still `demo_save`. It records a third
item, because the named risk is a change to the shared component and the two call sites cannot show
that on their own: a diff of `SavePrompt`'s own prop types and signature
(`src/app/_frontend/reader/SavePrompt.tsx:15`-`45`, `SavePromptProps` plus the destructured
parameter list) proving the contract did not move.

**Verify:**

    BASE_URL=http://localhost:3100 \
      MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic \
      node scripts/gate-demo.mjs

`gate-demo.mjs` is **not** modified by this phase. If it needs a change to pass, the demo's
behavior changed, which AC 17 forbids — stop and treat it as a defect, not a gate update.

## Traceability

| Spec AC | Proven by |
|---|---|
| 11 — prompt closes and terminal state applies before the response | Step 1, gate Case A (list row and open sheet) |
| 12 — failed save restores, surfaces, preserves the why-line | Step 2, gate Case B, four assertions |
| 13 — fallback warning survives the optimistic close | Step 3, gate Case C |
| 14 — `save_created` fires only on a confirmed success | Step 3, gate Case D, both branches |
| 15 — Outbox badge via a separate in-flight counter | Step 4, gate Case E, five assertions |
| 16 — save-path stale-closure double-decrement closed | Step 2, unit regression test |
| 17 — `/demo` behaviorally unchanged | Step 5, `gate-demo.mjs` unchanged + review pass over both callers and `SavePrompt`'s prop contract |

## Risks

| Risk | Fallback |
|---|---|
| The Retry toast's closure holds a why-line the user has since edited elsewhere, re-sending stale text. | The why-line is captured at confirm time and is exactly what the user confirmed. Re-sending it is the correct semantic; the gate asserts on the intercepted request body so this is proven rather than assumed. |
| The in-flight badge entry never clears because neither clause fires (the response is lost and no refetch is dispatched afterwards). | The failure path clears immediately, and the "first refetch DISPATCHED after the response" clause covers the drained-by-bridge case. If both are somehow missed, the on-mount `loadOutbox` recovers on the next reader load — the badge is not persisted. |
| A refetch already in flight when the response lands settles against pre-save data and clears the entry early, dipping the badge. | Closed by the dispatched-after rule rather than mitigated: the comparison is against a dispatch counter captured per `loadOutbox` call, so an earlier-dispatched refetch can never satisfy it whatever the settle order. Case E assertion 5 forces that exact interleaving and its mutation check reverts the comparison. |
| `/app-save` runs a live article extraction, so its real latency is seconds, not the ≥2s the gate forces — the delayed-route case may be indistinguishable from real behavior and hide a regression. | Assert on ordering against the intercepted request (state changed while the route is held), never on wall-clock timing. The route is held under gate control, so the window is deterministic regardless of real extraction cost. |
| The shared `SavePrompt` gains a prop for the optimistic close and `/demo` inherits it. | AC 17's gate runs unchanged, and the review pass covers both callers by line PLUS a diff of `SavePrompt`'s own prop types — the call sites alone cannot show a contract change, which is why the third item exists. Prefer keeping the change entirely in `doSave` so `SavePrompt`'s contract does not move. |
| The additive `MutationOutcome.result` widens a type every mutation shares, so a mistake there reaches all of them rather than just save. | Of the twelve `mark` call sites, eight are `void mark(...)` and never touch the type; the four that consume the outcome (`reader.tsx:2470`, `:2480`, `:2509`, `:2632`, verified 2026-08-06) read `.ok` only, so ignoring the new field is the unchanged behavior. The guards are the `ok ?` settle guard (failure shape byte-identical) and the enumerated five-assertion diff in Verification item 7. Phase 1's full gate set re-runs in Verification item 6. |

## Verification

1. `pnpm typecheck`
2. `pnpm test`
3. `node scripts/gate-optimistic-save.mjs` (Cases A–E)
4. `node scripts/gate-demo.mjs` — unchanged
5. `node scripts/gate-save.mjs`, `node scripts/gate-outbox-view.mjs`,
   `node scripts/gate-outbox-render.mjs`, `node scripts/gate-analytics.mjs` — existing suite,
   unchanged and passing
6. Phase 1's gates still passing: `gate-optimistic-sources.mjs`, `gate-optimistic-mark.mjs`,
   `gate-swipe-feedback.mjs`
7. **`git diff` over `src/app/_frontend/reader/optimisticMutation.test.ts` shows added cases plus
   EXACTLY the five widened success expectations named in Step 1** (lines 95, 476, 491, 547, 575).
   Any other modified assertion — in particular any of the eleven failure-shape ones — means the
   `MutationOutcome` change was not additive. Treat that as a defect, not a test update.
8. `grep -n "listGenRef" src/app/_frontend/reader.tsx` shows `listGenRef.current += 1` at `:1083`,
   `:1405` and `:2734` ONLY — save's bump is gone. The grep also matches the declaration, `mark`'s
   snapshot and compare, and **`doSave`'s own new snapshot/compare reads**, which Step 2 requires:
   save reads the generation to compute `listReplaced`, it just must not bump it. Only the `+= 1`
   sites are what this check counts.
9. Every mutation check from Steps 1–4 recorded in the Execution log

All gate commands take `BASE_URL=http://localhost:3100` and
`MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic` explicitly.

## Execution log

### Step 1 — 2026-08-06 — DONE

Landed: `MutationOutcome.result` (carried on success only), `sendSave`/`saveKey`/`SaveResponse` in
`mutationTransports.ts`, and `doSave` rewritten as `mutate()` — split into `doSave` (why-line
validation) and `runSave(itemId, why)` so Step 2's Retry can re-run the same mutation with the
original why-line.

    pnpm typecheck                                          clean
    pnpm vitest run .../optimisticMutation.test.ts          40 passed  (37 + 3 new)
    pnpm test                                               44 files, 687 passed  (was 684)
    gate-optimistic-save (Case A)          exit 0    15 ok    0 FAIL

Test file diff is the three added cases plus exactly the five widened success expectations named in
Step 1 (lines 95, 476, 491, 547, 575). No failure-shape assertion changed.

**Mutation checks — two, and the first one found a GATE defect rather than confirming the code.**

1. *Prompt close moved to after the response* (the plan's specified check). Case A2's "the prompt
   closed BEFORE the response" FAILED, as intended. **Case A1's identical assertion PASSED**, and
   that is the finding: the prompt renders inside the row, and A1's branch removes the row before
   the response, so a `save-prompt` count of 0 held whether the prompt closed or was carried off
   with its container. The assertion was removed from A1 with the reasoning recorded in the gate;
   A2 keeps the row, so it is the branch that can carry the claim. This is the phase's own lore
   (a green assertion is not evidence until a mutant has failed it) reproducing itself immediately.
2. *Fully server-first `apply`* (removal, count and read-state all moved past the response).
   **6 assertions FAILED** — both branches' removal, both counts, the dim, and the post-response
   persistence check. Confirms every AC 11 claim is load-bearing.

Both mutants restored from a file copy, never `git checkout --`, and the tree re-verified clean
(`grep -c MUTANT` → 0, typecheck clean, gate back to PASS).

### Step 2 — 2026-08-06 — DONE

Landed: the Retry toast carrying the original `itemId` and why-line, the reconciled `rollback`
(count, deferred-removal cancel, read-state undo, `restoreRemovedRow`), and the AC 16 fix.

    pnpm typecheck                                          clean
    pnpm test                                               44 files, 689 passed  (was 687)
    gate-optimistic-save (Cases A + B)     exit 0    29 ok    0 FAIL

**Mutation checks.**

1. *`onError` writes `setWhyDraft`/`setSaveError`* → **3 assertions FAILED**, including both AC 12
   (3) draft-preservation claims. The specified check, confirmed.
2. *The stale-closure read in the save count path.* Pinned PERMANENTLY rather than as a one-off:
   `optimisticMutation.test.ts` runs the identical two-overlapping-saves sequence against both the
   live-mirror read and the stale-closure read, and asserts the second one double-decrements
   (9 vs 8). The mutant cannot rot out of the suite because it IS the suite.
3. *Remove the `savingItemIdRef` guard* → the retry clobbers item B's draft. Not run as a synthetic
   mutant: this is how the defect below was found, on real code.

### Step 3 — 2026-08-06 — DONE

No product change was needed: step 1 already placed both response-derived effects past the
`!outcome.ok` guard. This step is the gate that proves it.

    gate-optimistic-save (Cases A–D)       exit 0    46 ok    0 FAIL

**Mutation checks.**

1. *`track` moved above the `!outcome.ok` guard* → **2 AC 14 assertions FAILED**.
2. *Fallback flag handling dropped* → AC 13's warning assertion FAILED.

**⚠ AC 14's CHECK IS STRUCTURAL, NOT RUNTIME, and the reason is recorded because it is a real
limitation rather than a shortcut.** `op()` constructs the SDK with `disabled: !clientId`
(`src/lib/op.ts`), and `disabled` in this SDK means events QUEUE until `ready()`, which this app
never calls. A dev build has no `VITE_OPENPANEL_CLIENT_ID`, so nothing is ever posted and a
network-level assertion would observe zero requests whether the code was right or wrong — a vacuous
assertion of exactly the kind this phase already caught once. `scripts/gate-analytics.mjs` answers
the same problem the same way, by parsing rather than observing. The check asserts the call exists
once, sits past the guard, and is not inside any hook. **What it cannot prove is the runtime claim
that a forced 500 fires zero events.** Recorded as a known limit of the gate, not as coverage.

**⚠ A MUTATION CHECK CRASHED THE GATE INSTEAD OF FAILING IT.** Mutant 2 removed the warning, and
the next line read `textContent()` off a locator matching nothing — which THROWS, ending the run
with no `FAIL` line printed. A crashed gate reads as a pass to anything grepping for failures. The
read is now resolved through `count()` first and defaulted. This is the repo's own standing
advisory reproducing itself; the mutation check is what surfaced it.

### Step 4 — 2026-08-06 — DONE

Landed: `inFlightSaves` (a `Map` from client token to `{ serverId, clearFromSeq }`), the
`outboxFetchSeqRef` dispatch counter incremented as `loadOutbox`'s first synchronous act, and
`outboxPending = outbox.length + inFlightSaves.size`.

    pnpm typecheck                                          clean
    gate-optimistic-save (Cases A–E)       exit 0    59 ok    0 FAIL

Two implementation details the plan did not specify, both load-bearing:

- **`settleInFlightSave` reads the counter OUTSIDE its state updater.** An updater runs during
  render, by which time the counter may have advanced — and a `clearFromSeq` already passed makes
  the very next refetch clear the entry, which is the settle-time rule this design exists to avoid.
- **A superseded call drops its own entry after the await.** The helper SKIPS `rollback` and
  `onError` when a later write to the same key has already applied, so the rollback path alone
  would leak an entry that has no server id and that no refetch can account for.

**Mutation checks — the first one failed to kill its assertion, and that was the finding.**

1. *Clear the entry at response time instead of on the refetch.* **First run: assertion 3 PASSED.**
   Against a local dev server the save's own refetch settles within milliseconds of the response, so
   `outbox.length` rose again before the next 100ms sample and the dip was never observed. The
   assertion was decorative. Fixed by PARKING the save's own refetch, which turns the window from a
   race into a state the test controls. **Re-run: assertion 3 FAILED**, as it always should have.
2. *`>=` instead of `>` in the dispatch comparison* → assertion 5 FAILED.

**Assertion 5 needed BOTH refetches parked to mean anything.** The first version parked only the
stale poll, and it failed for the wrong reason: the save's own refetch settled first and
legitimately cleared the entry, so by the time the stale one landed there was nothing left for it to
wrongly clear. Parking the save's own refetch too, and releasing the STALE one first, is what
actually puts the question.

**A `page.goto` in the middle of the case cancelled the in-flight save**, so the save never landed,
the outbox never gained its row, and assertions 4 and 5 failed for a reason unrelated to the badge.
Navigation inside a case is now done through the SPA.

### Step 5 — 2026-08-06 — DONE

    gate-demo.mjs (UNMODIFIED)             exit 0    all assertions passed

Review pass, three items:

1. **`git diff main..HEAD -- src/app/_frontend/demo.tsx` is EMPTY.** The file is untouched across
   the whole branch, not merely across this phase.
2. **`SavePrompt`'s prop contract did not move.** `git diff main..HEAD --
   src/app/_frontend/reader/SavePrompt.tsx` is also empty; `SavePromptProps` still carries its
   twelve props (`SavePrompt.tsx:15`-`31`). The named risk was that an optimistic-close prop would
   be added and `/demo` would inherit it — the change stayed entirely inside `doSave`/`runSave`, so
   the contract never moved.
3. **No `mutate(` occurs in `demo.tsx` or `SavePrompt.tsx`** (grep: 0 in each). `demo.tsx` fires
   `demo_start` (`:56`) and `demo_save` (`:141`), never `save_created`.

### Verification — 2026-08-06, whole phase

    pnpm typecheck                          clean
    pnpm test                               44 files, 689 passed  (was 684 at phase start)
    gate-optimistic-save    exit 0   59 ok   0 FAIL
    gate-demo               exit 0   all ok  0 FAIL   (unmodified)
    gate-save               exit 0   54 ok   0 FAIL
    gate-outbox-view        exit 0   38 ok   0 FAIL
    gate-outbox-render      exit 0   60 ok   0 FAIL
    gate-optimistic-sources exit 0    5 ok   0 FAIL
    gate-optimistic-mark    exit 0   37 ok   0 FAIL
    gate-analytics          exit 1   33 ok   7 FAIL  ← environmental, see below

All with `BASE_URL=http://localhost:3100` and
`MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic` explicitly.

**`gate-optimistic-sources` needed a change, and it is a real one rather than a gate patched to go
green.** Its anti-vacuity counter derived the expected number of listGenRef-exempt writers from
`EXEMPT.length`, which conflated "how many distinct markers" with "how many exempt writers" — equal
only while `mark` was the only optimistic mutation touching the list. `doSave` is now a second one,
legitimately exempt for exactly `mark`'s reason, so the count is an explicit `EXEMPT_WRITERS = 5`
that has to be updated deliberately. A drift in the markers still fails the check.

**⚠ `gate-analytics` fails 7 assertions and they are NOT this phase's.** Every one is a marketing
page returning 404 (`/`, `/features`, `/faq`, `/privacy`, `/blog/null`, the SSR check, and the
published-blog-post fixture). That is the documented condition of this lane: the marketing page has
slug `home` and the lane database is empty, so those routes 404 by construction (see
`docs/HANDOFF-riverbed-optimistic.md` → Dev environment). None of the 7 touches `reader.tsx`,
`save_created` or `demo_save`, and the gate's 33 passing assertions include all of its AST checks.
**Recorded as environmental and pre-existing rather than verified green** — it was not re-run
against the branch point to prove that, so review-code should confirm it rather than take this line
as evidence.

**⚠ PRODUCT DEFECT FOUND BY AN ASSERTION THE PLAN DID NOT ASK FOR — the Retry path clobbered the
second draft, which is the exact loss AC 12 exists to prevent.** The plan guarded `onError` against
writing `savingItemId`/`whyDraft`/`saveError`, and that guard was correctly implemented. But
**Retry re-enters `apply`**, and `apply` closes the prompt — legitimately on a first save, and
destructively on a retry, because by then the open prompt belongs to a different item. The plan's
four Case B assertions all passed with the bug present; a fifth assertion (item B's draft still
intact *after the retry succeeds*) is what caught it. `apply` now closes the prompt only when
`savingItemIdRef.current === itemId`, read from a new live mirror because the call's own render
closure is stale by retry time. **Generalisable: guarding the failure surface is not enough when the
recovery re-runs the mutation. Any hook that re-enters `apply` inherits everything `apply` does.**

**⚠ PLAN DEFECT FOUND AND FIXED IN THE CODE — Step 1's `apply` list was incomplete.** It named the
prompt close, the count and the row removal, but NOT the read-state write. Without it the DEFERRED
branch (save from the item's own open sheet) shows the user nothing at all until the response: the
row stays in place, undimmed, for the several seconds `/app-save`'s live extraction takes — which is
the exact latency AC 11 exists to remove. Caught by the gate's dim assertion, which failed on the
first run. `apply` now writes an optimistic `readAt` and `rollback` reconciles it against the value
this call wrote, both mirroring `mark`. Step 1's text above should be read with that fourth item
included.

### Code review — 2026-08-06 — three passes to CLEAN

Four blocking findings in pass 1, two in pass 2 (both defects in pass 1's own fixes), zero in pass 3.

**What the review caught that the phase's own gates did not, and why.** Every pass-1 blocking
finding lived on the RETRY path, and the reason they were invisible is structural: Cases A–E each
drive one action in one world. A retry re-runs the whole mutation in a world that has MOVED — a
different article open, a different prompt on screen, a newer save already confirmed. Nothing in
the plan asked for a case shaped like that.

1. **`apply` read `openItem` from a stale render closure** while every other value it needs had
   already been moved to a live ref. Both directions broke: confirm from the sheet then retry from
   the list deferred a removal that never flushed; confirm from the list then retry with the sheet
   open ripped the row out from under it.
2. **A stale Retry toast outlived a later successful save**, and `/app-save` upserts by
   (user, item) — so clicking it re-sent the abandoned why-line OVER the corrected one. The
   affordance offered to protect the capture was the thing that destroyed it.
3. **Two failing saves on one item corrupted the count irrecoverably.** `markCountDelta` is
   stateful, so the second call's delta is 0; the core skips the first's rollback as superseded.
   Net: count permanently short, item stuck read, row unrestorable. Closed by REFUSING to chain
   (Nick's call) rather than by rewriting the rollback — a chain longer than one call is now
   unreachable instead of handled.
4. **AC 14's "never on a failure" had no oracle at all.** The structural-only check rested on the
   premise that `op()` is disabled in dev so no beacons are posted. **That premise is false** —
   `.env` sets `VITE_OPENPANEL_CLIENT_ID`, and `gate-analytics.mjs` already intercepts beacons and
   asserts `save_created`. The runtime half was added; it asserts one event on success and zero on
   a forced 500.

**Pass 2 found two defects in pass 1's fixes**, which is exactly the shape PIPELINE.md warns about:

5. **The toast-reachability fix was applied to the whole toaster** and was worse than the bug. The
   toaster is bottom-right, the article sheet is a full-height right-hand panel, and
   `toast.loading` never auto-dismisses — so an OPML import's permanent toast would sit inside the
   sheet swallowing clicks and wheel, under copy telling the user to keep reading. Scoped to the
   action button alone.
6. **B3's guard had no behavioural test.** The structural assertion slices from `const runSave`,
   and `doSave`'s guard sits above it — so deleting `doSave`'s guard left every check green while
   the behavior became a SILENT CAPTURE LOSS. Case G drives it now, and the mutant kills exactly
   the three assertions that describe the loss.

**One advisory was fixed rather than waived, on Nick's explicit call (A11/A19).** A failed save's
Retry was mouse-only whenever a sheet was open. The review attributed that to Radix marking the
toaster `aria-hidden`; **checked directly, it does not** — the toast has no `aria-hidden` ancestor.
The real mechanism is the focus trap, so the failure now has a second home inside the sheet's own
focus scope, and Case H asserts the mechanism it actually depends on: forty Tabs from inside the
sheet never reach the toast's Retry, while the in-sheet control takes focus and fires on Enter.

**11 further mutation checks across the three passes**, every one confirmed to kill its own
assertion, including `doSave`'s guard, the `openItemRef` read, the toast dismissal, the AC 16 ref
read, the off-stack pointer-events override and the in-sheet failure surface.

### Verification after the review — 2026-08-06

    pnpm typecheck                          clean
    pnpm test                               44 files, 689 passed
    gate-optimistic-save    exit 0  103 ok   0 FAIL   (Cases A-H)
    gate-demo               exit 0   25 ok   0 FAIL   (UNMODIFIED, AC 17)
    gate-save               exit 0   54 ok   0 FAIL
    gate-outbox-view        exit 0   38 ok   0 FAIL
    gate-outbox-render      exit 0   60 ok   0 FAIL
    gate-optimistic-sources exit 0    5 ok   0 FAIL
    gate-optimistic-mark    exit 0   37 ok   0 FAIL
    gate-swipe-feedback     exit 0   92 ok   0 FAIL
    gate-toggle 14 · gate-mark-all 17 · gate-recently-read 16 · gate-sheet 15
    gate-keyboard 30 · gate-sheet-swipe 10        all exit 0, 0 FAIL

The four toast-driven gates were re-run deliberately, because `sonner.tsx` is shared by the whole
app and this phase changed it.

**`gate-analytics` still fails 7 assertions and they remain unproven-environmental.** All seven are
marketing-page 404s in an empty lane database, none touches `reader.tsx` or either save event, and
the AST checks all pass. It was NOT re-run against the branch point, so this stays recorded as
believed-environmental rather than verified. Carried into the handoff as an open item.

## Review log

*(review-plan and review-code entries: date — verdict — N blocking / M advisory.)*

- 2026-08-06 — review-plan pass 1 — BLOCKED — 11 blocking / 4 advisory. Almost entirely staleness:
  phases 1 and 1b moved `reader.tsx` roughly 210 lines, so 13 of 18 citations pointed at unrelated
  code and one named the wrong route. Two substantive: the core discards the response body save
  needs (B9), and the badge's clear clause races the outbox poll (B10). Both went to Nick.
- 2026-08-06 — review-plan pass 2 — BLOCKED — 1 blocking / 6 advisory. Re-ran against the edits
  pass 1 caused, which is what caught it: the "every phase 1 assertion passes unmodified" claim
  written into Step 1 was false, because five success-path expectations assert exact outcome shape.
  Resolved by the `ok ?` settle guard plus enumerating the five widening assertions by line.
  Classified SLOW PROGRESS, not a stall: the finding was new, in a file pass 1 had no reason to
  read, and it was reachable only after the decision was integrated.
- 2026-08-06 — review-plan — **APPROVED** — 0 blocking / 0 advisory outstanding. All six pass-2
  advisories applied (miscounts at "six bump sites" and "eleven call sites" corrected to three and
  four, Verification item 8 reworded to count `+= 1` sites only, the in-flight Map type given its
  `clearFromSeq` field, Case E assertion 5 given invocation-counting choreography, `demo.tsx`
  citations restored to the `onConfirm` lines). The five widening assertions and the `listGenRef`
  bump sites were verified by grep in the main session rather than taken from a subagent.
  Next: `/eng:implement-plan docs/plans/riverbed-optimistic-mutations/phase-2-save.md`.
- 2026-08-06 — review-code pass 1 — BLOCKED — 4 blocking / 9 advisory. All four blocking were on
  the RETRY path or its consequences: `apply` read `openItem` from a stale render closure; a stale
  Retry toast survived a later successful save and would overwrite it (`/app-save` upserts by
  user+item); two failing saves on one item corrupted the count irrecoverably; and AC 14's
  "never on a failure" had no oracle, because the structural-only check rested on a premise
  (`disabled: !clientId`, no beacons in dev) that is FALSE in this tree.
- 2026-08-06 — review-code pass 2 — BLOCKED — 2 blocking / 6 advisory. **Both were defects in pass
  1's own fixes**, which is the shape PIPELINE.md names: the toast-reachability fix was applied to
  the whole toaster and made every toast swallow clicks over a modal, and B3's guard had no
  behavioural test, so deleting half of it left every check green while the behavior became a
  silent capture loss. Pass 2 also CONFIRMED B3's unreachability claim by tracing every path.
- 2026-08-06 — review-code pass 3 — **0 BLOCKING** / 4 advisory. Converged: no pass-2 fix
  reintroduced a pass-1 defect. Classified SLOW PROGRESS throughout, never a stall — pass 2 found
  new defects in new code rather than the same root cause returning.
- 2026-08-06 — review-code — **CLEAN.** Zero blocking, every advisory decided rather than carried:
  A16 (an off-stack toast's action stayed a hit target), A17 (a `process.exit` inside the new
  `try` skipped fixture cleanup), A18 (one `saveBusy` predicate replacing three copies) and A12,
  A13, A14, A15 all FIXED; A11/A19 (the Retry unreachable by keyboard over a sheet) FIXED on
  Nick's explicit call rather than waived, by giving the failure a second home inside the sheet's
  focus scope.
