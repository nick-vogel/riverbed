---
title: Phase 1 — the mutation helper and every mark read/unread path
status: approved
spec: ../../specs/riverbed-optimistic-mutations.md
phase: 1
asana: 1217205457144793
created: 2026-08-05
updated: 2026-08-06
---

# Phase 1 — the mutation helper and every mark read/unread path

This phase builds the thing the other two phases consume. Everything downstream is a call-site
conversion; the semantics that make those conversions correct — coalescing, serialization,
rollback precedence, the explicit failure signal — are decided once, here, in a unit-tested
module.

Mark read/unread is also the highest-frequency action in the product, so it is both the helper's
first consumer and its hardest one: twelve call sites, three `MarkAction` values, a manual/auto
split, a deferred sheet removal, and an Undo toast. If the helper's semantics are wrong, they are
wrong visibly here rather than quietly in phase 3.

**Scope note, 2026-08-05:** the swipe gesture's MOTION no longer changes in this phase. AC 5 and
AC 6 were deferred to phase 1b after four review rounds; see the AC ledger. The swipe still marks
read exactly as it does today, and only its toast changes (Step 5b).

**Read the spec's AC 1 and AC 9 in full before writing a line of the helper.** They are the
output of five review rounds; every clause in them exists because an earlier draft got that
clause wrong. In particular: the key includes the field group, same-key-different-intent is
serialized (not merely ordered), a dropped duplicate resolves with the in-flight call's outcome,
the `send` failure signal is explicit rather than inferred from a `Response`, a local patch
applies at CALL time not dispatch time, and a rollback is discarded when a later same-key write
has already APPLIED (not succeeded).

## Lane isolation — applies to every command in this file

This work runs in the `~/Desktop/JavaScript/riverbed-optimistic` worktree while
`chore/carried-advisories` is live in the main checkout. Every gate command below passes
`BASE_URL` and `MONGODB_URL` explicitly. **Gate defaults are not uniform** (most default to
`localhost:3000`, at least one to `3200`, and `MONGODB_URL` defaults to `…/riverbed`), so a gate
run without both variables drives the other checkout's server and reports a result about the
wrong tree.

    pnpm dev --port 3100
    BASE_URL=http://localhost:3100 \
      MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic \
      node scripts/<gate>.mjs

## AC ledger

- **Closes:** AC 1, 2, 3, 4, 7, 8, 9, 10
- **Open after this phase:** **AC 5 and AC 6** (the mark-read swipe slide-out and the post-swipe
  Undo, both deferred — see below), AC 11–17 (phase 2, save), AC 18–22 (phase 3, settings, feed
  and folder management, close-out)

> ### ⚠ AC 5 and AC 6 were REMOVED from this phase on 2026-08-05, by decision, after four review rounds
>
> Step 5a (the slide-out) is deferred to a phase that does not exist yet. **This is a real ledger
> change with consequences outside this file, and they are not done yet:**
>
> - **AC 5 and AC 6 currently have no owning phase file.** They must be given one before phase 3
>   closes, because PIPELINE.md forbids the final phase leaving open ACs. The intended owner is a
>   new phase file (`phase-1b-swipe-slide-out.md`) written by `/eng:create-plan` **after** this
>   phase's code exists, so it can be planned against real code rather than against projections.
> - The spec's phase grouping under "Acceptance criteria" still lists AC 5 and AC 6 under
>   "Phase 1 — helper + mark read/unread". That grouping is now wrong and must be corrected when
>   1b is planned.
> - Phase 2's and phase 3's own ledgers are unaffected (they still own 11–17 and 18–22), but
>   **phase 3 is no longer the last phase unless 1b lands before it.**
>
> **Why, in one line:** four consecutive review rounds each found a defect in the slide-out
> mechanism, and in rounds 2, 3 and 4 the defect lived inside the previous round's fix. Every one
> of them surfaced only on contact with existing `reader.tsx` machinery. The full record is in the
> Review log and in Step 5a below, which is kept verbatim as the input to that re-plan.

## Open questions from the spec

- **Question 1 — AC 5 sampling detail. RESOLVED, but now CARRIED TO PHASE 1b** with AC 5 itself.
  The resolution below stands and is still correct; it simply is not exercised in this phase. The
  gate installs an
  **in-page `requestAnimationFrame` recorder** on the swiped row's `[data-swipe-surface]` before
  the gesture commits, capturing `DOMMatrix(getComputedStyle(el).transform).m41` every frame into
  a page-global array, **12 samples** (roughly 200ms at 60Hz, which spans both the 180ms
  `SWIPE_SETTLE_MS` settle and the slide-out). The gate reads the array afterwards. Two properties
  make this the right mechanism and both are load-bearing: it samples at frame rate rather than at
  Playwright's round-trip granularity, and the samples survive the row's unmount because they were
  captured while it was mounted, which is exactly the trap recorded at
  `scripts/gate-swipe-feedback.mjs:18`. Full specification in Step 5.
- **Question 2 — AC 8 measurement mechanism. Owner: this phase, Step 1.** Decided and recorded in
  the Execution log when Step 1 runs, not now. The constraint is fixed by the spec: it must
  measure the same request the UI sends.

## Clarifications

### Session 2026-08-05

Decisions taken at Gate A. Each is applied into the steps it touches below; this block is the
record, not the instruction.

Decisions 2 and 3 were taken after review-plan round 1. **Decision 1 was taken twice**: once
after round 1, and again after round 3, because the loop stalled on it. Rounds 1, 2 and 3 each
found a defect in this one mechanism, and in rounds 2 and 3 the defect was inside the previous
round's fix — PIPELINE.md's stall shape (b), twice running. The loop was stopped and escalated
rather than run a fourth time. The root cause, named so it is not rediscovered: **the row's
unmount was being driven by an animation clock that had no coupling to the mutation's outcome**,
so every fix moved the race instead of removing it. The revised decision removes it by
conjunction. The two wrong versions are written up inline below, deliberately, because both are
plausible enough to be reinvented.

**1. The swipe path DEFERS its `setItems` filter to slide end (review finding 1).** `apply` runs
`setItems(prev => prev.filter(...))` synchronously (`reader.tsx:2228`), and the virtualizer's
count is `visibleItems.length` (`:2618`), so the row's `[data-swipe-surface]` node unmounts
before a slide can be seen or sampled.

**Decision (revised at Gate A round 2, after review-plan round 3): the row leaves the unread list
when the slide has finished AND the mutation has settled ok. Both, never either alone.** On a
swipe-committed read, `apply` does not run the `setItems` filter. The filter runs later, in one
place, once both conditions hold. On failure it never runs at all.

> **Three review rounds died on this one mechanism. Read the whole clarification before
> implementing, because two plausible versions of it are wrong and both have already been tried.**
>
> **Wrong version 1 (round 2):** `apply` filters the row out and an `exitingIds` set keeps it
> rendered. Impossible. `visibleItems` (`:2523`-`:2532`) is a `.filter()` over `items` in every
> branch, so once the item is out of `items` no predicate can select it back. **The row survives
> because it was never removed yet, not because a second collection re-adds it.** `visibleItems`
> therefore needs NO change and there is no snapshot map.
>
> **Wrong version 2 (round 3):** defer the filter, then run it when the slide ends. This removes
> the row on a fixed ~180ms animation clock with **no coupling to the mutation's outcome**. Any
> mark slower than the slide — which is this epic's entire premise, and the reason AC 8 measures
> it — removes the row before the outcome is known, so a failure can no longer restore it. That
> is an AC 3 violation on exactly the path AC 5 and AC 10 are about.

`adjustUnreadCount` (`:2216`) and `setStateById` (`:2219`) are already separate `setState` calls
that never depended on array membership, so **the count and the dimming stay immediate under this
decision** and AC 2 keeps its "before the response" assertion for them. Only array membership
waits for the conjunction.

**How `apply` knows the call is the swipe one, without changing `mark`'s signature.** It cannot
tell from its arguments: a swipe commits via `markReadWithUndo` → `mark(item.id, 'read')`
(`:2271`-`:2272`), which is byte-identical to the row toggle's and keyboard `m`'s call. So the
`onTouchEnd` handler records the id in a **ref** immediately before committing, and `apply` reads
that ref. A ref, not `useState`: `apply` runs synchronously at call time per AC 9, and a state
update queued in the same tick is not readable there. This keeps `mark(itemId, action, source)`
unchanged, which Clarification 2, Step 3 and Step 5b all depend on.

What this costs, stated plainly: on a mark slower than the slide, the row finishes sliding
out of view and then waits, still occupying its slot, until the server answers. If the mark
failed it returns to rest and stays in the list. That snap-back is visible, and it is what AC 3
asks for. This is also why Step 4's Case A is pinned to a non-swipe path.

**Rollback on this path clears the ref entry and returns the surface to rest. It never needs to
restore `items`, because the filter never ran** — and unlike the round-2 version, that claim is
now true unconditionally rather than only when the failure beats a 180ms timer.

**No spec amendment is needed, and this was checked rather than assumed.** Spec AC 2 already
reads "The swipe path is the one exception: AC 5 defers its unmount to the end of the slide."
The spec anticipated this split; the PLAN was the artifact out of sync with it, by carrying AC
2's "drive the removal assertion from a list row" guidance without ever naming which path that
left. Step 4 now names it.

*Rejected:* dropping AC 5 (it is a spec criterion carrying an unwaivable mutation check, so it
would need review-spec, not a plan edit); and sliding first then applying (it makes the highest
frequency action in the product non-optimistic, which is the epic's whole point).

**2. Toast identity is a deterministic id derived from the mutation key (review finding 2).**
`` `mark-${itemId}` ``. The swipe path creates its optimistic toast with that id, and the shared
`onError` always resolves that id. `mark`'s signature does not change, so all twelve call sites
stay uniform and AC 7 is untouched. The eleven callers that never created such a toast correctly
get a fresh error toast, because sonner's `create()` falls through to a new entry when the id is
absent.

*Verified in `sonner@2.0.7`* (`package.json:80`, resolved through
`node_modules/.pnpm/sonner@2.0.7_.../dist/index.mjs`): the bare `toast()` calls `addToast`, which
appends unconditionally with **no id dedup**, so a bare `toast(msg, { id })` cannot resolve an
existing toast. The type variants (`toast.error`, `.success`, `.message`, `.loading`) call
`create()`, which finds an existing entry by id and **shallow-merges** it. Both halves of AC 10
therefore have to use type-setting variants.

**One deliberate wording divergence from the spec, recorded here so review-code does not read it
as drift.** Spec AC 10 says "capture its id so the failure path can address it." A derived id is
not captured; it is computed identically at both sites. The AC's actual criterion is unchanged
and fully met (the same toast id, replaced in place, with a type set), and deriving it is what
lets `mark` keep one shared `onError` across all twelve callers. If a later reviewer prefers the
literal reading, the fallback below satisfies both.

*Rejected:* an optional per-call `onError`/`toastId` parameter. It works, carries no collision
risk, and matches AC 10's "capture" wording literally, but it grows the helper's public shape and
phases 2 and 3 inherit that parameter. Keep it as the fallback if the id scheme collides in
practice, specifically on a rapid unread-then-read of one item.

**3. A failed mark's toast DROPS the Undo action.** The error call passes `action: undefined`
explicitly. This is a decision, not a default: sonner's shallow merge CARRIES THE ACTION THROUGH
unless the key is present, so omitting it leaves an Undo button on the error toast. The mark
failed and rolled back, so the item is already unread and an Undo would act on a change that
never landed.

*Rejected:* replacing it with a Retry (new behavior no AC covers, and it needs its own gate case
plus a defined outcome for a failed retry); and keeping the Undo (which is only what the code
does if nobody decides).

## Module layout — decided here, because AC 7's gate depends on it

AC 7 requires the literal `'/app-items/mark'` to occur **zero times under `src/app/_frontend/`
outside a named allowed-path list**. Today it occurs once in that tree, at `reader.tsx:2201`. So
the route literal must leave `reader.tsx` entirely; a helper that only wraps the existing inline
`fetch` cannot satisfy AC 7.

The spec anticipates the split and requires the gate to name every allowed file by path. Two new
modules, both under the established `reader/` extraction target (`SavePrompt.tsx` is the
precedent):

| Module | Contents | Route literals |
|---|---|---|
| `src/app/_frontend/reader/optimisticMutation.ts` | The generic core: `mutate(...)`, the key registry, coalescing, serialization, rollback precedence. Framework-free, no route strings, no React. | **None.** A route literal in this file is a bug — it is the generic core. |
| `src/app/_frontend/reader/mutationTransports.ts` | The `send` transports that own the route literals: `sendMark(itemId, action)` this phase; `sendSave` (phase 2) and `sendUserPref` (phase 3) join it. | `'/app-items/mark'` lives here and nowhere else in `src/app/_frontend/`. |

**AC 7's allowed-path list is therefore exactly one file:
`src/app/_frontend/reader/mutationTransports.ts`.** Not "the helper's module" as a phrase — a
path, named in the gate. If a later phase moves a transport, the list changes in the same commit
and the gate is re-run.

Unit tests: `optimisticMutation.test.ts` beside the core. `vitest.config.ts` includes
`src/**/*.test.ts`, and `src/app/_frontend/reader/shared.test.ts` already proves a test in this
folder is picked up.

## Steps

### Step 1 — the AC 8 baseline latency reading, taken BEFORE any code changes

**Output:** a dated median and max for `POST /app-items/mark` over ≥10 real production marks,
plus the explicit confirmation that the same items were marked unread again, both recorded in
this file's Execution log.

This is first because AC 8 says "before the conversion lands", and because it is the only step
that touches production. It is a **write**: it stamps `readAt` on real items in
`https://riverbedfeed.com`. The un-mark is not optional and not deferrable to a later sitting.

Resolve spec Open question 2 here and record the choice with its reasoning:

- **Browser Performance API** on the real reader — `performance.getEntriesByName()` filtered to
  `/app-items/mark`, read from DevTools after marking ≥10 items by hand. Measures exactly the
  request the UI sends, including the session cookie, the service worker pass-through and real
  network conditions. This is the default choice; the alternative needs a reason.
- **curl with a session cookie** — simpler to script, but it is a different client: no service
  worker, no browser connection reuse, and a hand-copied cookie is a place to get the auth wrong
  silently.

Record **median and max**, explicitly not p95: at n = 10 a p95 is the max under most
interpolation rules, and reporting it as a p95 overstates what was measured. If a p95 is wanted,
raise n first and say so.

**Verify:** this file's Execution log contains (a) the mechanism chosen and why, (b) n, the
median and the max in milliseconds, (c) the date, and (d) a line confirming the same ≥10 items
were marked unread again in the same sitting, with the count. A reading without the un-mark
confirmation does not close AC 8.

### Step 2 — the helper core and its unit tests

**Output:** `pnpm vitest run src/app/_frontend/reader/optimisticMutation.test.ts` green, with one
test per AC 1 clause and one per AC 9 shape, and a recorded mutation check for each showing it
fails when its clause is broken.

Build `src/app/_frontend/reader/optimisticMutation.ts`. The shape, derived clause by clause from
AC 1 and AC 9:

```ts
type MutationOutcome = { ok: boolean }

mutate<T>({
  key,        // string: route + entity id + field group. AC 1.
  intent,     // string: the full argument tuple that determines body AND local patch. AC 1.
  apply,      // () => void — runs SYNCHRONOUSLY at call time, never at dispatch time. AC 9.
  rollback,   // () => void — reconciles against CURRENT state, not a blind snapshot. AC 9.
  send,       // () => Promise<unknown> — fails on reject OR on a falsy/non-ok resolution. AC 1.
  onError,    // (err) => void — the failure surface. Skipped when superseded. AC 9.
}): Promise<MutationOutcome>
```

Clause-by-clause requirements, each of which is one test:

1. **Patch before send.** `apply` has run before `send` is invoked. Assert ordering, not timing.
2. **Non-ok response rolls back and surfaces.** `send` resolving `{ ok: false }` → `rollback` ran,
   `onError` ran.
3. **Network rejection rolls back and surfaces.** `send` rejecting → same.
4. **Boolean transport.** `send` resolving `true` is a SUCCESS and `false` is a FAILURE. This test
   exists because `renameSubscription` and `moveSubscriptionFolder` return `Promise<boolean>`
   (`src/lib/feedManageActions.ts:6`, `:17`); a helper testing `result.ok` would read both as
   failure and roll back every successful rename in phase 3. Cover it now, in phase 1, so phase 3
   does not discover it.
5. **Identical repeat drops.** Same key, same intent, while in flight → exactly one `send`, exactly
   one `apply`'s worth of net effect.
6. **A dropped duplicate resolves with the in-flight call's outcome.** It never resolves early and
   never hangs. `markReadWithUndo` awaits `mark` before toasting (`reader.tsx:2278`), so an
   early-resolving duplicate would toast before the server answered.
7. **Cross-item independence.** `read` on item A and `read` on item B never interact — different
   keys, two sends, both apply. This is Story 1's rapid-flick sequence.
8. **Manual behind auto is NOT dropped.** Same key, intents `('read','manual')` and
   `('read','auto')` are DIFFERENT intents, so the manual call is not suppressed by an in-flight
   River auto-read (`reader.tsx:2360`). Dropping it would leave a row on screen that should have
   been removed.
9. **Same key, different intent SERIALIZES.** Assert the second `send` **is not issued until the
   first settles** — not merely that they are ordered. `/app-items/mark` is a read-modify-write
   (`findByID` + `find` + `update`-or-`create`, `app-items.mark.ts`), so two concurrent marks on
   one item can terminate on the wrong `readAt`.
10. **Same route, different field group are different keys.** A stand-in for phases 2 and 3: two
    calls on route `/api/users/u1` with field groups `theme` and `density` run concurrently and
    neither drops the other. Keyed on route + id alone they would collide.
11. **AC 9 shape A — list swapped between send and failure.** The rollback reconciles against
    current state: no stale row is reinserted into a list it no longer belongs to, and counts stay
    consistent.
12. **AC 9 shape B — the queued supersede.** From `light`: write `dark` (applies, PATCH1 in
    flight), write `system` (applies immediately, request queued), PATCH1 fails. Assert three
    things: the UI ends on `system`, PATCH1's rollback is **discarded**, and **no error surfaces**.
    The discard test is "a later same-key write has APPLIED", never "has succeeded" — serialization
    makes "succeeded" unreachable while an earlier write is in flight, so a helper testing
    "succeeded" would fail this test in exactly the case that matters.
13. **AC 9 shape C — a queued write still dispatches after its predecessor failed.** A failure does
    not revoke the user's later intent.
14. **Chained-failure rollback targets the last CONFIRMED-GOOD value.** From `light`: `dark`
    (PATCH1), `system` (PATCH2, queued), both fail → the UI ends on `light`, not on `dark`. Rolling
    PATCH2 back to the value it saw at call time strands the UI on a value the server never
    accepted.
15. **AC 4 — the double-tap count shapes.** Two overlapping calls against a delayed `send`, both
    real shapes: `read` + `read` (coalesced; exactly one net decrement) and `read` + `unread`
    (serialized; zero net change). The second shape is what a real double-tap on the toggle now
    produces, because the optimistic apply flips `isRead` at `reader.tsx:2260` between the two
    taps.

**The count arithmetic must be structurally safe, not carefully written.** The evaluation bug at
`reader.tsx:2213` is `const wasRead = Boolean(stateById[itemId]?.readAt)` read from a stale
closure inside an async body. Export a pure `markCountDelta(wasRead, action)` from
`mutationTransports.ts` (or the core) and unit-test it, and have the call site derive `wasRead`
**inside the state updater at apply time** rather than from a captured closure. A test that only
drives a fake counter through the helper does not prove the closure is gone; the pure function
plus the apply-time read does.

**There is deliberately no sixteenth clause for the swipe exit mechanism, and this is the
reason.** The deferred-removal mechanism from Clarification 1 lives entirely in `reader.tsx` as a
ref, a `transitionend` handler and a timer. The helper core is framework-free by design (see
Module layout) and never learns that a row is sliding: it sees an `apply` that adjusts a count and
a `stateById`, and a `rollback` that undoes them. Testing it here would mean pulling React and
DOM APIs into the core's test file, and `vitest.config.ts` runs `environment: 'node'`, where
`transitionend` and `getComputedStyle` do not exist at all. Its coverage is Step 5's held-open
gate cases, which are browser assertions because the thing under test is a race between an
animation and a network round trip.

**Verify:** `pnpm vitest run src/app/_frontend/reader/optimisticMutation.test.ts` — all tests
pass. Then, for each of the fifteen clauses, break the clause in the helper, re-run, record which
test failed, and revert. Those fifteen mutation-check lines go in the Execution log; AC 22 counts
them at close-out.

### Step 3 — `mark` on the helper, and all twelve call sites

**Output:** `node scripts/gate-optimistic-sources.mjs` passes its AC 7 check, with
`pnpm typecheck` and the full `pnpm test` suite green.

Move the transport: `sendMark(itemId, action)` in `mutationTransports.ts` owns
`'/app-items/mark'`. Rewrite `mark` (`reader.tsx:2200`) as a `mutate(...)` call:

- **Key:** `` `/app-items/mark:${itemId}` `` — route + entity id, field group constant for marks.
  Never the route alone, or a `read` on item A would suppress a `read` on item B.
- **Intent:** `` `${action}:${source}` `` — the full tuple. `source` changes client behavior
  without changing the request; `undo` and `unread` have identical server effect and different
  client effect (`reader.tsx:133`). `MarkAction` is exactly three values — `'read' | 'undo' |
  'unread'`, verified at `reader.tsx:133`. (`'save'` is a server-side `ItemStateAction`,
  `app-items.mark.ts:7`, and never reaches the client `mark()`.) All three values and both
  sources are distinct intents, so six intents share the key.
- **`apply`:** everything currently after the `json.ok` guard that is not derived from the
  response — the count adjustment, `setStateById`, the manual/auto row removal, the deferred
  `pendingSheetRemovalRef` branch, the `justMarked` deletion. Preserve every load-bearing comment
  at `:2210`, `:2221`-`:2224`, `:2236`-`:2238` verbatim; the spec's Constraints make those
  behaviors and their comments non-negotiable.
- **`rollback`:** the inverse, reconciled against current state per AC 9 — never a blind snapshot
  restore.
- **`onError`:** an error toast. This replaces `if (!json?.ok) return` at `reader.tsx:2208`; no
  path may return silently, **except the River auto path** — spec AC 3 was amended on 2026-08-05
  to except it, because a scroll past thirty items offline would queue thirty toasts. The rollback
  still runs there in full, including the `justMarked` badge.

**This step stays ONE step, and the reason is a fact about the tree rather than a preference.**
The exact literal `'/app-items/mark'` occurs exactly once in `reader.tsx`, at `:2201`, inside
`mark` itself (verified 2026-08-05; 14 occurrences under `src/`, 12 of them in the generated
`src/routeTree.gen.ts` and one in the route definition `app-items.mark.ts:101`). So all twelve
sites ALREADY route through `mark`, and `mark`'s signature does not change here. The twelve-site
work is therefore a **behavior-preservation review**, not twelve rewrites, and splitting it out
would produce an intermediate step whose only gate is the same `pnpm typecheck` that Step 3
already runs. Splitting is rejected for that reason, not because the step is small.

Review all twelve call sites against the converted `mark`, confirming each still gets the
behavior it had: the shared read toggle
(`:2260`), swipe mark-read (`:2272` via `markReadWithUndo`), swipe Undo (`:2288`), Recently Read
un-read (`:2300`), River auto-mark (`:2360`), history-sheet un-read (`:2413`), the sheet keyboard
toggle (`:2800`), the list keyboard `m` on the focused row (`:2834`), the card Undo (`:4440`), the
row Undo (`:4499`), swipe mark-unread (`:4667`), and the sheet toggle button (`:5043`).

Write `scripts/gate-optimistic-sources.mjs`. Phase 1 adds one check; phase 3 extends the same file
with AC 21's three AST checks:

```js
// AC 7 — the exact literal, scoped to the client tree, one named allowed path.
const ALLOWED = ['src/app/_frontend/reader/mutationTransports.ts']
// Match the exact literal '/app-items/mark', NOT a substring: a substring match
// also hits the out-of-scope '/app-items/mark-all'.
// Scope to src/app/_frontend/: the literal legitimately occurs 14 times across
// src/ today (12 in the generated src/routeTree.gen.ts, once in the route
// definition src/app/app-items.mark.ts:101, once at reader.tsx:2201), so a
// repo-wide "exactly once" assertion can never pass — and a gate that cannot
// pass gets loosened into one that cannot fail.
```

Assert **zero** occurrences under `src/app/_frontend/` outside `ALLOWED`, and assert the literal
**does** occur inside the allowed file — a check that only counts absences passes vacuously
against a tree where the feature was deleted.

**Verify:**

    node scripts/gate-optimistic-sources.mjs        # AC 7 check passes
    pnpm typecheck
    pnpm test

Mutation check for the gate: point one converted call site back at a direct `fetch('/app-items/mark', …)`
in `reader.tsx`, show the gate fails, revert. Plus a review pass over the diff confirming each of
the twelve sites individually — the gate proves the literal moved, not that every caller was
found.

### Step 4 — paint before the response, and never fail silently

**Output:** `node scripts/gate-optimistic-mark.mjs` passes, covering AC 2 and AC 3, with both
mutation checks recorded.

New gate, following the `scripts/gate-*.mjs` convention (OTP login via Mailpit, Mongo fixture,
`_fixture-cleanup.mjs`). **Launch its context with `serviceWorkers: 'block'`** — `public/sw.js` is
a pass-through registered at `reader.tsx:1836` and it silently defeats `page.route`, so without
the block the delay never applies and the gate passes against unfixed server-first code. See
`scripts/gate-mark-all.mjs:107` for the precedent and its written warning.

**Case A — AC 2, the optimistic paint.** `page.route('**/app-items/mark', …)` holding the response
for ≥2s. Drive the mark, then assert **while the request is still open**: the row's read state
flipped, the row is dimmed, the sidebar unread count decremented, and the row was removed from the
unread list. That "before the response" ordering is the oracle. The 150ms perceptual budget is a
walkthrough criterion, not a timing assertion — Playwright's poll granularity puts 150ms at the
noise floor.

**Drive the removal assertion with the keyboard `m` on a FOCUSED LIST ROW, in an unread scope,
with no article sheet open.** That is `reader.tsx:2834` (`mark(it.id, 'read')` on
`visibleItems[cur]`, verified 2026-08-05).

**The row's own "Mark read" button is an equally valid subject and is NOT excluded.** `readToggle`
is defined at `:2255`-`:2265` and rendered at three sites: the card (`:4441`), the **list row**
(`:4484`), and the sheet (`:5227`). Clicked on a list row whose sheet is not open, it takes the
same immediate branch of the `openItem?.id === itemId` guard at `:2220` that keyboard `m` takes,
so the two are the same code path. `m` is chosen for targeting convenience only: a keyboard
dispatch needs no hover, and the row toggle's visibility depends on layout. Either is correct;
what matters is the branch, not the affordance.

The exclusions below are about the BRANCH each path takes, not about the control:

| Path | Why it must not be the gate's subject |
|---|---|
| River auto-mark (`:2360`) | `source === 'manual'` guard at `:2220` leaves the row dimmed in place |
| Any `readToggle` or `m` **while that item's sheet is open** | Takes the deferred `pendingSheetRemovalRef` branch (`:2226`, sheet paths `:2800`, `:5043`, `:5227`). This is a per-item condition, not a property of the control. |
| `m` in Recently Read (`:2822`) | Un-reads instead of reading |
| **The swipe commit (`:2272` via `markReadWithUndo`)** | **Clarification 1: its `setItems` filter is deferred to slide end, so it is asserted in Step 5 after settle, never here as "before the response".** |

Add a positive assertion for the deferred branch too: with the sheet open, the row stays and dims,
and leaves on the next article change. That is existing behavior AC 2 must not regress.

**Case B — AC 3, the failure surface.** Force a 500 on the route. Assert the prior visible state is
restored — the row is back in the list and undimmed, the sidebar count is back — and an error
toast is showing. Repeat with `route.abort()` for the network-failure shape; AC 3 names both.

**Verify:**

    BASE_URL=http://localhost:3100 \
      MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic \
      node scripts/gate-optimistic-mark.mjs

Two mutation checks, recorded: (1) revert `mark` to await the response before applying → Case A
fails; (2) restore the `if (!json?.ok) return` early return → Case B fails.

### Step 5 — a failed swipe leaves one toast (AC 10)

**Output:** `node scripts/gate-swipe-feedback.mjs` passes with its new AC 10 case.

**Scope, revised 2026-08-05:** this step is now 5b only. **5a, the slide-out, is DEFERRED** with
AC 5 and AC 6 — see the AC ledger. 5a's text is kept below the line, unedited, because it is the
input to the re-plan and because two of its rejected mechanisms are worth not reinventing.

5b does not depend on 5a. `markReadWithUndo`'s toast is hoisted above the await and given a
deterministic id; nothing in that touches the swipe's motion or the row's removal timing. The
swipe still commits exactly as it does today, with `settleRowSwipe()` on every outcome.

One code change, one gate.

#### 5b — one toast, not two (AC 10). THIS IS THE PART THAT SHIPS IN PHASE 1.

Its full specification is below, after the deferred 5a block. Read past 5a.

---

## DEFERRED — Step 5a and the AC 5 / AC 6 gate cases

> **Nothing in this section is implemented in phase 1.** It is preserved verbatim as the input to
> `/eng:create-plan` for phase 1b, to be written once this phase's code exists. Four review rounds
> are recorded against it; the two rejected mechanisms in Clarification 1 and the two defects in
> the third are the reason it is deferred rather than shipped.
>
> **The two open defects, both confirmed against the tree, that phase 1b must solve:**
>
> 1. **The success filter has no state re-check.** During the exit window the row is still in
>    `visibleItems` by design, so it is still reachable by keyboard `m` (`:2834`) and by its own
>    `readToggle` (`:4484`). A superseding `unread` applies immediately (AC 9's eager-apply rule),
>    but `maybeFinish`'s success branch then filters the row out unconditionally, silently
>    reverting the user's later action. The keyboard path issues no refetch, so nothing self-heals.
> 2. **`settleRowSwipe()` cannot serve an arbitrary-later async callback.** Verified at
>    `reader.tsx:829`-`:841`: it reads the single shared `rowTouchRef`, nulls it, and returns early
>    when it is null. `onTouchStart` on ANY row calls it and then overwrites that ref (`:4564`,
>    `:4577`-`:4584`). So an `ok: false` arriving after any subsequent touch either no-ops (leaving
>    the failed row translated off-screen but still in the list — invisible but present, worse than
>    the bug it replaces) or rewrites an unrelated row's gesture styles. **The held-open gate case
>    below would NOT catch this**, because a clean single-row Playwright script never touches
>    another row, so the ref stays valid in the gate's own conditions and nowhere else.
>
> **The root cause to design against, stated once so phase 1b starts from it rather than
> rediscovering it:** AC 5 requires a row's DOM and its animation to outlive the gesture, but
> `reader.tsx`'s swipe machinery is built on ONE shared ref explicitly scoped to the currently
> active gesture (its own comment at `:824`-`:828` says so). The animation lifetime, the gesture
> lifetime and the mutation lifetime are three different things, and the code today has a concept
> of only one of them. Any mechanism that borrows the gesture ref for the other two will fail the
> same way a fourth time.

**5a — slide-out motion (AC 5).** Today `onTouchEnd` (`reader.tsx:4628`) calls `settleRowSwipe()`
for every outcome, which sets `transform: ''` and springs the surface back through its resting
position over `SWIPE_SETTLE_MS` (180ms, `:210`) before the row vanishes. For a committed **`read`**
outcome only, replace the settle with a slide: continue the transform in the gesture direction
past the row width. The row is unmounted **when the slide has ended AND the mutation has settled
ok**, never on the slide alone (Clarification 1). `unread` and `save` commits, every
under-threshold gesture, and every `rowSwipeAction` → `null` no-op keep `settleRowSwipe()`
exactly as today (`reader/shared.ts:128` returns `read` only for left-on-unread).

**The mechanism is Clarification 1's `exitingRef`, and it is not optional — without it the
row unmounts before the first `requestAnimationFrame` sample and the AC 5 oracle below has
nothing to watch.** Concretely:

- Add `const exitingRef = useRef<Map<string, { slideDone: boolean; ok: boolean | null }>>(new Map())`.
  **A ref, not state.** Nothing here needs to trigger a render: the slide transform is written
  imperatively by the touch handlers exactly as `settleRowSwipe` (`:829`-`:841`) already does, and
  the one state change this mechanism eventually causes is the `setItems` filter itself.
- `onTouchEnd`, on a committed `read` outcome only, seeds `exitingRef` with
  `{ slideDone: false, ok: null }` **before** calling `markReadWithUndo`. This is what lets `apply`
  recognise the swipe path without a signature change (see Clarification 1).
- `apply` checks `exitingRef` for the id. Present means **skip the `setItems` filter at `:2228`**
  and let everything else in `apply` run unchanged. Absent means behave exactly as today.
- **`visibleItems` (`:2523`) is NOT modified.** It stays a plain `.filter()` over `items`. Any
  revision that starts editing `visibleItems` has reintroduced the round-2 defect.
- Two independent completions write into the entry, and **neither one removes the row on its own**:
  - the slide finishing sets `slideDone: true` — the surface's `transitionend`, with a
    `SWIPE_SETTLE_MS` timer as a backstop because `transitionend` never fires if the node
    unmounts first. Exactly one of the two may win per id; guard on the entry still being present.
  - the mutation settling sets `ok: true` or `ok: false`.
- After either write, call one `maybeFinish(id)`: if `slideDone && ok === true`, run the
  `setItems` filter and delete the entry. If `ok === false`, delete the entry, call
  `settleRowSwipe()` so the surface returns to rest, and **never filter**. Otherwise do nothing
  and wait for the other signal.
- **Cancel the backstop timer on unmount and on a repeat swipe of the same row**, or a late timer
  fires into a dead component.
- **Every non-swipe path is untouched** and keeps filtering at apply time. Do not route the
  keyboard, toggle, River or sheet paths through `exitingRef`.
- **`justMarked` and `pendingSheetRemovalRef` need no undo on this path, and here is why rather
  than an assurance.** `pendingSheetRemovalRef.current.add` (`:2226`) fires only when
  `openItem?.id === itemId`, which a row swipe cannot reach. `setJustMarked`'s deletion
  (`:2230`-`:2234`) fires unconditionally, but membership requires the item to have been
  auto-marked read already, and `rowSwipeAction` returns `null` rather than `'read'` for a
  left-swipe on an already-read row (`reader/shared.ts:128`-`:131`). Both are mutually exclusive
  with a committed `read` swipe. If either of those conditions ever changes, this bullet is the
  thing that has to be revisited.

The count and the dimming are unaffected by all of this: `adjustUnreadCount` (`:2216`) and
`setStateById` (`:2219`) are already independent `setState` calls that never read the `items`
array, so they stay immediate and AC 2 keeps its "before the response" assertion for them. Only
array membership waits.

Two consequences to build for rather than discover. **The rows below the exiting row jump up one
row height in a single frame** when the entry finishes, because `visibleItems.length` (and
therefore the virtualizer's `count`) is one too high until then. **And a scroll during the
exit window can push the exiting row outside the virtualizer's `overscan: 6` window (`:2622`),
which unmounts it outright and cuts the animation short.** The transform is an imperative style
write with no React state behind it, so a remount starts at rest.

**Note that the exit window is now the slide OR the round trip, whichever is longer** — the
conjunction in Clarification 1 means a slow mark holds the row in place after the slide has
finished, which widens the scroll exposure above from ~200ms to however long the request takes.
Both consequences are still accepted rather than mitigated: the row is keyed `item.id` (`:4526`),
never `row.index`, so a recycled node can never show a DIFFERENT item's content mid-slide. The
failure mode is a cut-short animation, not corrupted content, and a row whose slide was cut short
still leaves the list correctly when its mutation settles, because removal is driven by
`maybeFinish` rather than by the animation.

Keep the existing `swipeHandledRef` click suppression (declared `:847`, written `:4664`, read
`:4544`) and the shared-ref settle semantics around `:824`-`:846` (`rowTouchRef` and
`settleRowSwipe`); a second finger landing on another row must still not strand this one.

**The AC 5 gate oracle, fully specified.** Extend `scripts/gate-swipe-feedback.mjs` (the row-swipe
gate — *not* `gate-sheet-swipe.mjs`, which covers the article sheet's pager). Before dispatching
the committing `touchend`, install an in-page recorder on the row's `[data-swipe-surface]`:

```js
await page.evaluate(() => {
  const s = document.querySelector('[data-swipe-surface]')
  window.__dx = []
  const tick = () => {
    window.__dx.push(new DOMMatrix(getComputedStyle(s).transform).m41)
    if (window.__dx.length < 12) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
})
```

12 samples at frame rate spans roughly 200ms, covering both the 180ms settle and the slide-out.
The samples are captured while the node is mounted, so reading `window.__dx` after the row
unmounts is safe — which is the whole point, and the exact trap written up at
`scripts/gate-swipe-feedback.mjs:18`.

**The predicate is the gate, not a tolerance detail.** "The transform is non-zero" is NOT an
acceptable oracle: a settle-back is also non-zero mid-animation, decaying from the gesture offset
toward 0. Assert **|dx| strictly increasing across the sampled frames, or final |dx| exceeding the
row's own `offsetWidth`** (read the width before the gesture). A settle-back fails both halves; a
slide-out passes both.

Also add:

> **Every case below that concerns the removal rule MUST hold its response open for ≥2s**, the
> same technique Step 4 Case A already uses. This is the single most important sentence in this
> step. A `route.fulfill()` resolves in well under the 180ms slide, so a gate that forces a fast
> 500 or a fast 200 **cannot distinguish the required "slide AND outcome" rule from the wrong
> "slide alone" rule** — both builds pass. The delay is what makes the two conditions separable
> in time, and therefore what makes these assertions capable of failing at all. Review-plan round
> 3 caught exactly this: the earlier version of these cases would have gone green against the
> defect they exist to catch.

- **The swipe path's removal, asserted with the response held open.** Delay the mark ≥2s. While
  the request is open and after the slide has visibly finished, assert **both halves**: the
  optimistic half that did not move (read state flipped, row dimmed, sidebar count decremented)
  **and that the row is STILL IN THE LIST**, because only one of the two conditions is met.
  Then release the response and assert the row leaves. That middle assertion is the whole oracle:
  a build that removes on the animation clock alone fails it, and a build with no optimism at all
  fails the first half.
- **The failure case, also held open.** Force a 500 delayed ≥2s on a swipe-committed mark. Assert
  the row is still present while the request is open, then after the 500 lands assert it is back
  at rest, undimmed, interactive, and **still present well past `SWIPE_SETTLE_MS`**. A build that
  filters on the animation clock removes it before the 500 ever arrives, which is the AC 3
  violation this case exists for. Mutation-check by making `maybeFinish` ignore `ok` and remove on
  `slideDone` alone; this case must fail.
- **AC 5 negative cases:** a committed `unread` swipe and a committed `save` swipe each show
  **decreasing** |dx| — today's settle-back, unchanged. Plus an under-threshold gesture.
- **AC 6:** the post-swipe Undo toast still restores the row to the list, including when the
  optimistic removal has already run. The existing `markReadWithUndo` Undo contract refetches the
  scope (`:2288`); assert the row is back on screen after Undo. **Note for phase 1b:** review
  round 4 found this case is exposed to defect 1 above and can flicker (row vanishes, then the
  refetch brings it back). An end-state-only assertion will not see that, so 1b's version must
  sample mid-window.

**Deferred mutation checks**, both belonging to phase 1b:

1. **AC 5's, mandated and not waivable** — revert 5a so a committed `read` swipe settles back,
   show the gate fails, revert the revert.
2. **The removal rule** — make `maybeFinish` ignore `ok` and remove on `slideDone` alone. The
   held-open failure case must fail. This is the check that proves the ≥2s delay is doing its
   job; if this mutant survives, the delay is not actually holding and the case is vacuous.

The subjective feel of the slide closes on the attended walkthrough, not on this gate.

## END OF DEFERRED SECTION — everything below ships in phase 1

**5b — one toast, not two (AC 10).** `markReadWithUndo` (`:2271`-`:2294`) fires its toast AFTER
`await mark(...)` and captures no id (`toast(...)` at `:2278`, no `id` field). Hoist the toast
above the await so it is optimistic, and give it Clarification 2's deterministic id.

Three things are load-bearing here, all three verified against `sonner@2.0.7`'s
`dist/index.mjs`, not assumed:

1. **The id is `` `mark-${itemId}` ``, derived, never captured.** `mark`'s signature does not
   change; both the optimistic toast and the shared `onError` compute the same id from data they
   already hold. This is what keeps all twelve call sites uniform for AC 7.
2. **Both calls must use a TYPE-SETTING variant.** The optimistic toast is `toast.message(...)`
   (or `.success`), never the bare `toast(...)`: the bare export calls `addToast`, which appends
   with no id lookup at all, so a bare call can neither be merged into nor merge into anything.
   The failure path is `toast.error(msg, { id })`, which routes through `create()` and
   shallow-merges the existing entry. The related type-merge trap is already recorded at
   `reader.tsx:1429`.
3. **The error call passes `action: undefined` explicitly** (Clarification 3). The merge is
   shallow, so omitting the key leaves the Undo button sitting on an error toast for a mark that
   never landed.

The eleven other call sites need no change. They never created a toast with that id, so
`create()` falls through and each gets its own fresh error toast, which is the correct behavior
for them and does not violate AC 10 (which is scoped to the swipe-committed path).

**The swipe itself is UNCHANGED in phase 1.** `onTouchEnd` keeps calling `settleRowSwipe()` for
every outcome, and the row's removal keeps its current timing. 5b touches only which toast is
shown, when, and under which id.

**The AC 10 gate case**, added to `scripts/gate-swipe-feedback.mjs` with
`serviceWorkers: 'block'`: force a 500 on a swipe-committed mark, assert **exactly one** toast
remains and it is the error, and assert it carries no Undo action. Then assert the success path
shows **exactly one** toast with a working Undo.

**Verify:**

    BASE_URL=http://localhost:3100 \
      MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic \
      node scripts/gate-swipe-feedback.mjs

**AC 10's mutation check, recorded:** show the toast after the await again without an id, show two
toasts remain, revert. Second mutant: drop `action: undefined` from the error call and show the
Undo button survives onto the error toast.

## Traceability

| Spec AC | Proven by |
|---|---|
| 1 — helper module, unit tests, coalescing rule | Step 2, clauses 1–10 and 14 |
| 2 — full visible change before the response | Step 4, Case A (keyboard `m` on a focused list row). **With 5a deferred the swipe path is unchanged in phase 1, so AC 2's removal assertion holds on every path with no exception and no retiming.** The spec's swipe carve-out becomes live only when phase 1b lands. |
| 3 — failed mark restores state and toasts | Step 4, Case B (500 and abort) |
| 4 — double-tap cannot mis-adjust the count | Step 2, clause 15 (both shapes) |
| 5 — mark-read swipe slides out | **DEFERRED to phase 1b** (2026-08-05). Not closed by this phase. |
| 6 — post-swipe Undo restores the row | **DEFERRED to phase 1b** (2026-08-05). Not closed by this phase. |
| 7 — all twelve call sites route through the helper | Step 3, `gate-optimistic-sources.mjs` AC 7 check + review pass |
| 8 — production baseline latency reading | Step 1, Execution log entry with the un-mark confirmation |
| 9 — late rollback reconciles; precedence rule | Step 2, clauses 11–13 |
| 10 — one toast on a failed swipe | Step 5b, forced-500 case in `gate-swipe-feedback.mjs` |

## Risks

**Four rows below are marked DEFERRED.** They describe risks of the slide-out mechanism, which is
no longer in this phase. They are kept here as input to phase 1b rather than deleted, because
three of them were earned by review rounds and would otherwise be re-derived.

| Risk | Fallback |
|---|---|
| **DEFERRED (1b).** The slide-out fights the virtualizer: the row wrapper's `transform` is the virtualizer's `translateY` (`reader.tsx:4682`-`4688` states this explicitly), so the slide must live on `[data-swipe-surface]`, not the wrapper. | The surface already carries the gesture transform today, so it is the only correct host. If the slide needs to outrun the surface's `overflow: hidden` clip, animate opacity and height alongside translateX rather than moving the transform up a level. |
| **DEFERRED (1b).** **A stranded `exitingRef` entry leaves one row that never leaves the list again.** The entry is deleted only by `maybeFinish`, which needs both signals. If the mutation never settles (a hung request, an aborted navigation) or the backstop timer is cancelled without the slide ever completing, the entry survives and `apply` will keep skipping the filter for that id. It is invisible, one row wide, and survives until reload. | Delete the entry in the same effect cleanup that owns the timer, key it by item id so a repeat swipe replaces rather than stacks, and guard both writers on the entry still being present so exactly one of `transitionend` and the backstop wins. The helper already guarantees the mutation settles exactly once (it resolves a dropped duplicate with the in-flight call's outcome, AC 1), so `ok` cannot be left unset by coalescing. Detector: Step 5's failure case asserts the row is still present long past `SWIPE_SETTLE_MS`, which a stranded entry passes but an animation-clock filter fails, and the success case asserts the row DOES leave once the response lands, which a stranded entry fails. The two cases together are what pin it; neither alone does. |
| **DEFERRED (1b).** **A fast scroll during the slide unmounts the exiting row** by pushing it outside `overscan: 6` (`:2622`), cutting the animation short. | Accepted, not mitigated. The row is keyed `item.id` (`:4526`), never `row.index`, so a recycled node can never render a different item's content mid-slide; the failure mode is a cut-short animation, which is no worse than today's behavior. Do not add a scroll lock for this. |
| **DEFERRED (1b).** The rAF recorder yields fewer than 12 usable samples on a throttled headless run, making "strictly increasing" flaky. | Fall back to the second half of the predicate — final \|dx\| > `offsetWidth` — which needs one sample, not a monotone series. Keep both halves in the gate; either passing is a pass. Never loosen to "non-zero". |
| Serializing same-key different-intent slows a rapid toggle to one round trip per flip, which the user feels as lag on the toggle. | The local patch still applies at call time (AC 9), so the UI is never gated on the wire. Only the request queues. If the queue depth is ever visible, collapse a queue of more than one to its last intent — but that is a spec change, so stop and re-review rather than doing it here. |
| The AC 8 production reading marks real items read and the un-mark is forgotten. | Do Step 1 in a single sitting, capture the ten item ids before marking, and record the un-mark confirmation in the same Execution log entry as the reading. AC 8 does not close without it. |
| Converting twelve call sites drifts one of the load-bearing behaviors (deferred sheet removal, `justMarked`, manual/auto split). | **The existing suite does NOT cover two of these three, so this fallback is a step, not a reassurance.** Verified 2026-08-05 against `scripts/`: (1) *deferred sheet removal* — no existing gate asserts the timing. `gate-toggle.mjs:126`-`:139` clicks the sheet toggle and confirms the mark via `readAt` and Recently Read, which proves the mark happened, not that the row stayed. Step 4's positive assertion is therefore the FIRST coverage of this branch and may not be dropped. (2) *`justMarked`* (`reader.tsx:792`, `:4437`, `:4498`, `:4793`-`:4798`) — no gate references it at all; the converted `apply` must preserve the deletion and Step 3's twelve-site review pass is the only check. (3) *manual/auto split* — no gate asserts that a River auto-mark leaves the row dimmed in place; Step 4's own table names this path only to exclude it as the gate's subject. So: run the full suite (`gate-toggle`, `gate-recently-read`, `gate-keyboard`, `gate-sheet`, `gate-reader-unread`, `gate-mark-all`, `gate-sheet-swipe`) to catch regressions in what IS covered, and treat behaviors 2 and 3 as covered by review only. If that is judged too thin, the honest fix is a gate case, not a stronger sentence here. |

## Verification

Run before calling phase 1 done, in this order:

1. `pnpm typecheck`
2. `pnpm test` (full unit suite, including the new `optimisticMutation.test.ts`)
3. `node scripts/gate-optimistic-sources.mjs` (AC 7 check)
4. `node scripts/gate-optimistic-mark.mjs` (AC 2, AC 3)
5. `node scripts/gate-swipe-feedback.mjs` (**AC 10 only** — its AC 5 and AC 6 cases go to phase
   1b). Its existing cases must stay green: the swipe's motion is unchanged in this phase, so a
   regression there is a real one, not an expected diff.
6. The existing mark-adjacent suite, unchanged and passing: `gate-toggle.mjs`,
   `gate-reader-unread.mjs`, `gate-recently-read.mjs`, `gate-keyboard.mjs`, `gate-sheet.mjs`,
   `gate-mark-all.mjs`, `gate-sheet-swipe.mjs`
7. Every mutation check from Steps 2, 3, 4 and 5b recorded in the Execution log. **That is fifteen
   from Step 2, one for the AC 7 gate in Step 3, two in Step 4, and two in Step 5b — twenty in
   total.** AC 5's unwaivable check is NOT among them; it moves to phase 1b with AC 5.
8. AC 8's reading and un-mark confirmation present in the Execution log
9. A statement in the Execution log that AC 5 and AC 6 were deferred, so close-out's AC 22 count
   reconciles against eight closed ACs rather than ten

Gates 3–6 all take `BASE_URL=http://localhost:3100` and
`MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic` explicitly.

## Execution log

### Scope, 2026-08-05

Implementing Steps 2, 3, 4 and 5b. **Step 1 (AC 8) is NOT done** — it is a production reading that
needs Nick at `riverbedfeed.com` with DevTools. **Step 5a and ACs 5 and 6 are deferred to phase
1b** by decision, after four review-plan rounds. Phase 1 therefore closes AC 1, 2, 3, 4, 7, 9, 10,
with AC 8 open pending Nick and AC 5 and AC 6 open pending 1b.

> **Superseded in part on 2026-08-06: Step 1 is now DONE and AC 8 is CLOSED.** See the Step 1 entry
> immediately below. This scope note is kept unedited because it was accurate on its own date.
> Phase 1 closes AC 1, 2, 3, 4, 7, **8**, 9 and 10. AC 5 and AC 6 remain phase 1b's.

### Step 1 — the AC 8 baseline latency reading — 2026-08-06 — PASS

Taken by Nick at `https://riverbedfeed.com` in Chrome on the Mac, DevTools console.

**(a) Mechanism chosen: the Browser Performance API**, the plan's default. No reason arose to
prefer the curl alternative, and the curl path would have measured a different client (no service
worker, no browser connection reuse, a hand-copied cookie). `getEntriesByType('resource')` was used
rather than `getEntriesByName()`, because the mark endpoint's URL carries a per-item path and a
single name lookup cannot span ten different items. Filter applied:

    performance.getEntriesByType('resource')
      .filter(e => e.name.includes('/app-items/mark') && !e.name.includes('mark-all'))
      .map(e => Math.round(e.duration))

The `mark-all` exclusion is load-bearing: `POST /app-items/mark-all` is a different request with a
different cost, and its substring contains the filtered one.

**(b) n = 10.** Durations in ms, in request order:

    68, 56, 57, 47, 66, 67, 64, 59, 60, 51

    median  59.5 ms      max  68 ms      min  47 ms

Median and max only, explicitly **not a p95**, per the plan: at n = 10 a p95 is the max under most
interpolation rules and reporting it as a p95 would overstate the measurement.

**(c) Date: 2026-08-06.**

**(d) Un-mark confirmation: 10 items marked unread again in the same sitting, and all 10 returned
to unread.** Same count as the reading, so no item was left with a `readAt` this measurement put
there. This is the clause that closes AC 8.

**The reading is a valid PRE-conversion baseline even though it was taken after the code was
written.** AC 8 requires the measurement "before the conversion lands", and `riverbedfeed.com` runs
**v1.5.0**. This branch is 39 commits ahead and **unpushed**, so production served no optimistic
code at the time of the reading. The date is later than the implementation; the deployed code is
not.

**What the number means for the epic's premise.** A user-visible 47 to 68 ms round trip is the
delay the optimistic path removes from every mark. That is the whole premise this epic was
justified on, and it is now measured rather than assumed.

### Step 2 — the helper core and its unit tests — 2026-08-05 — PASS

Built `src/app/_frontend/reader/optimisticMutation.ts` (framework-free core, no route literals)
and `src/app/_frontend/reader/mutationTransports.ts` (`sendMark`, `markCountDelta`, and the
`MarkAction` type, moved here from `reader.tsx:133` so the transport and the component share one
definition without a circular import).

    $ pnpm vitest run src/app/_frontend/reader/optimisticMutation.test.ts
    Test Files  1 passed (1)
    Tests  18 passed (18)

    $ pnpm typecheck
    (clean, no output)

**Two of my own tests were vacuous on first write, found by reading them before mutating.** Clause
10 asserted only that both sends were called once, which also passes when the two keys collapse
and serialize — the exact defect it exists to catch; it now asserts CONCURRENCY against a held-open
first send. Clause 11's reconciled rollback is a no-op by design, so the end-state assertion alone
passed against a helper that never called `rollback`; it now asserts the call happened too.

**A design addition beyond the plan's stated shape, recorded because it changes the helper's
contract.** The plan's signature was `mutate({key, intent, apply, rollback, send, onError})`, but
clause 14 (chained failure rolls back to the last CONFIRMED-GOOD value) is not satisfiable with
that shape: the call site cannot know when a key goes idle, so it cannot know when to re-capture a
baseline. Added an optional `snapshot?: () => T`, captured only on the idle→busy transition and
handed to `rollback(baseline)`. Phases 2 and 3 inherit it. Mutant 14 confirms it is load-bearing.

**Mutation checks — 15 of 15, each mutant killed by its own clause's test.** Applied one at a time
by `scratchpad/mutants.mjs`, restored from a pristine FILE COPY each time (never
`git checkout --`, per the standing rule that it stages the old blob). Restore verified identical
by `diff -q` afterwards.

| # | Mutant applied to the helper | Tests that failed |
|---|---|---|
| 1 | `apply()` deferred to a microtask, so it no longer precedes `send` | 1, 8, 11, 12, 15b |
| 2 | `isOk` returns true for `{ ok: false }` | 2, 6, 11, 14 |
| 3 | the `catch` in `run` sets `ok = true` | 3 |
| 4 | `isOk` returns true for a falsy resolution | 4 |
| 5 | the coalescing guard disabled | 5, 15a |
| 6 | a dropped duplicate resolves `{ ok: true }` immediately instead of returning the in-flight promise | 6 |
| 7 | every key collapsed to one global key | 7, 10 |
| 8 | intents compared on the action only, ignoring `source` | 8 |
| 9 | a queued call dispatched immediately instead of queued | 9 |
| 10 | the field group stripped off the key | 7, 10 |
| 11 | `rollback` never invoked | 2, 3, 4, 11, 14 |
| 12 | `superseded` hard-coded false | 12 |
| 13 | the queue only advances after a SUCCESS | 12, 13, 14 |
| 14 | the baseline re-captured on every call instead of on idle→busy | 14 |
| 15 | `onError` moved outside the `superseded` guard | 12 |

### Step 3 — `mark` on the helper, and all twelve call sites — 2026-08-05 — PASS

`MarkAction` moved out of `reader.tsx:133` into `mutationTransports.ts`; `mark` rewritten as one
`mutate({...})` call; `itemsRef` added beside the existing `stateByIdRef` mirror (`:2651`).

    $ node scripts/gate-optimistic-sources.mjs
    ok: AC 7: '/app-items/mark' occurs nowhere under src/app/_frontend/ outside
        src/app/_frontend/reader/mutationTransports.ts
    ok: AC 7: the literal is present in the allowed transport (2 occurrence(s))
    ok: AC 7: allow-listed path exists (src/app/_frontend/reader/mutationTransports.ts)
    gate-optimistic-sources: PASS   (exit 0)

    $ pnpm typecheck        (clean)
    $ pnpm test             Test Files 43 passed (43) | Tests 655 passed (655)

655 = the 637 that were green before this phase, plus the 18 new helper tests.

**The gate failed on its first real run and the failure was correct.** `optimisticMutation.ts`
mentioned the route inside a COMMENT, in backticks. The core's whole contract is that it holds no
route strings, so the comment was fixed rather than the gate loosened — a matcher that skipped
comments would be a gate weakened to fit the code it is meant to constrain.

**Mutation check, recorded:** pointed `send` back at an inline `fetch('/app-items/mark', …)` in
`reader.tsx`. Gate FAILED as required (`reader.tsx (1)`, exit 1), then restored from a pristine
file copy and re-run to PASS.

**Twelve-site review** — the gate proves the literal moved, not that every caller was found. All
twelve still route through `mark`, at their shifted lines: 2339 (shared read toggle), 2351
(`markReadWithUndo`), 2367 (swipe Undo), 2379 (Recently Read un-read), 2439 (River auto-mark),
2492 (history-sheet un-read), 2885 (sheet keyboard), 2919 (list keyboard `m`), 4525 (card Undo),
4584 (row Undo), 4752 (swipe mark-unread), 5128 (sheet toggle button).

**Three observations from that review, none of which stop Step 3:**

1. **`markReadWithUndo` currently shows TWO toasts on a failed swipe** — its unconditional success
   toast plus the new `onError` toast. That is precisely the defect AC 10 exists for, and Step 5b
   fixes it. Against `main` this is not a regression: `main` showed a FALSE success toast on
   failure, because `mark` returned silently.
2. **⚠ The swipe's motion changed as a side effect of making the mark optimistic, and AC 5 is
   deferred.** `onTouchEnd` calls `settleRowSwipe()` and then `markReadWithUndo`, and the removal
   is now synchronous rather than post-response, so the row unmounts part-way through its 180ms
   settle instead of after it. It no longer springs back through its resting position (AC 5's
   complaint), but it does not slide out either — it simply goes. This is user-visible, it was NOT
   an intended deliverable of this phase, and it is flagged for the attended walkthrough.
3. **Two callers drop a row from `history` even when the mark failed** (`markUnreadFromRecentlyRead`
   `:2379`, `markUnreadInHistorySheet` `:2492`). Pre-existing and unchanged by this work — `main`
   does the same, because the old early-return still let the caller continue. Out of this phase's
   ACs; left for review-code to judge rather than widened into here.

### Step 4 — paint before the response, and never fail silently — 2026-08-05 — PASS

Wrote `scripts/gate-optimistic-mark.mjs`. `serviceWorkers: 'block'` on the context, the mark route
held open by a release-gated `page.route` handler, and fixtures cleaned via `_fixture-cleanup.mjs`.

    $ BASE_URL=http://localhost:3100 \
        MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic \
        node scripts/gate-optimistic-mark.mjs
    ok: all 4 fixture rows are in the unread list
    ok: sidebar unread count starts at 4 (saw 4)
    ok: the mark request was issued and is still open (1 in flight)
    ok: AC 2: the row left the unread list BEFORE the response
    ok: AC 2: the sidebar count decremented BEFORE the response (4 -> 3)
    ok: AC 2: the read state flipped BEFORE the response (the shared toggle now reads "Mark unread")
    ok: AC 2: the row is dimmed BEFORE the response
    ok: AC 2 (deferred): the row STAYS in the list while its sheet is open
    ok: AC 2 (deferred): the row leaves on the next article change, as before
    ok: AC 3 (500): the row is BACK in the list after the failure
    ok: AC 3 (500): the sidebar count is restored (2 -> 2)
    ok: AC 3 (500): an error toast is showing — no path fails silently
    ok: AC 3 (abort): the row is BACK in the list after the failure
    ok: AC 3 (abort): an error toast is showing — no path fails silently
    gate-optimistic-mark: all assertions passed          (exit 0)

**AC 2 is asserted across TWO paths because no single path shows all four parts.** Case A1 drives
keyboard `m` on a focused list row (removal + count observable; dim is not, the row is gone). Case
A2 drives the deferred branch with the sheet open (read state + dim observable, and the row
correctly stays). Both assert while the request is still open.

**The gate CRASHED twice before it failed honestly, and both are the repo's known trap.** First,
a click at `x: 5` on a row hit the sidebar rail's invisible overlay and threw a Playwright
timeout — and a thrown gate prints no FAIL line, so it reads as a pass to anything grepping for
one. The click existed only to focus the list, which the DOCUMENT-level key handler never needed;
removed. Second, the failure cases were passed fixed indices (`itemIds[2]`, `itemIds[3]`), but `j`
selects the FIRST RENDERED row and the list sorts newest first, so case A1 had already consumed
`itemIds[3]` and the abort case waited 30s for a row that was read. Targets are now resolved from
the DOM at run time, and a failed precondition returns instead of pressing on into a throw.

**Mutation checks — 3 of 3, recorded, restored from pristine file copies (verified by `diff -q`):**

| Mutant | Assertions that failed |
|---|---|
| `apply` moved to AFTER the response (server-first ordering restored) | all 6 AC 2 "BEFORE the response" assertions, plus the 4 optimistic preconditions in the failure cases |
| `onError` shows no toast (the old `if (!json?.ok) return` silent failure) | AC 3 (500) and AC 3 (abort) "an error toast is showing" |
| `rollback` made a no-op | AC 3 (500) row-is-back, count-restored, no-row-lost |

The third mutant's reported failures stop after the 500 case; with rollback disabled the earlier
case permanently consumes a row, so the run does not reach the same assertions again for `abort`.
Recorded as observed rather than assumed — the mutant is killed either way, by the 500 case.

### Step 5b — one toast, not two (AC 10) — 2026-08-05 — PASS

`markReadWithUndo`'s toast hoisted above the `await`, given the derived id `mark-${item.id}`, and
the AC 10 case added to `scripts/gate-swipe-feedback.mjs` in its own `serviceWorkers: 'block'`
context.

    $ BASE_URL=http://localhost:3100 \
        MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic \
        node scripts/gate-swipe-feedback.mjs
    ok: AC 10: a failed swipe leaves exactly ONE toast (saw 1)
    ok: AC 10: and that one toast is the error (saw 1)
    ok: AC 10: the error toast carries no Undo — the mark never landed, so there is nothing to undo
    ok: AC 10: a successful swipe shows exactly ONE toast (saw 1)
    ok: AC 10: the success toast has an Undo
    ok: AC 10: the Undo works — the row is back in the list
    gate-swipe-feedback: all assertions passed          (exit 0)

The gate's PRE-EXISTING assertions are unchanged and still pass. The AC 10 case runs in a separate
context rather than adding `serviceWorkers: 'block'` to the existing one, because those assertions
are about transforms and computed style and re-pointing a passing gate's context to prove an
unrelated claim is how a green check stops meaning what its name says.

**`toast.message` was the wrong variant and an existing test caught it.** The first implementation
used `toast.message(..., { id })`, which broke
`src/components/ui/touchAutoDismiss.test.ts` → "the reader never updates an existing toast id with
a variant that sets no type". That guard exists because a no-type variant leaves any prior `type`
in place through sonner's shallow merge, which is how a resolved toast becomes a permanent
spinner. The guard is right and my call was the odd one out, so the call changed to
`toast.success` — type-setting, merges by id identically, and the honest label for the action.
**The guard was not widened**, which would have traded a real shipped-bug defence for one line of
convenience.

**Sonner semantics re-verified first-hand, not taken from the plan.** In
`sonner@2.0.7/dist/index.mjs`: `this.message` and `this.error` both call `create`; `create` finds
`alreadyExists` by id and returns `{...toast, ...data, id, dismissible, title}` — a shallow merge,
so a key present with value `undefined` DOES override. That is what makes `action: undefined`
clear the Undo. (A first check via `require.resolve` reported sonner **1.7.4** and was wrong: that
resolved a nested copy. The top-level `node_modules/sonner` symlink and `realpathSync` both
confirm **2.0.7** is what the app builds against, and the semantics were read from that file.)

**A bug I introduced and caught in the same step:** hoisting the toast initially deleted the
`await mark(item.id, 'read')` call entirely, so the swipe showed a confirmation and marked
nothing. Restored below the toast, where awaiting only orders the failure path behind the toast it
must replace.

**Mutation checks — 2 of 2, restored from a pristine file copy (verified by `diff -q`):**

| Mutant | Assertions that failed |
|---|---|
| the pre-AC-10 shape: toast fires AFTER the await, with no id | "a failed swipe leaves exactly ONE toast (**saw 2**)" and the no-Undo assertion — the exact two-toast defect AC 10 exists for |
| the error call omits `action: undefined` | "the error toast carries no Undo" — the shallow merge carries the Undo through, as predicted |

### Full verification — 2026-08-05

Run in the plan's stated order, all against the lane (`BASE_URL=http://localhost:3100`,
`MONGODB_URL=mongodb://localhost:27019/riverbed-optimistic`).

| # | Check | Result |
|---|---|---|
| 1 | `pnpm typecheck` | clean |
| 2 | `pnpm test` | 43 files, **655 passed** (637 pre-existing + 18 new) |
| 3 | `node scripts/gate-optimistic-sources.mjs` | PASS, exit 0 |
| 4 | `node scripts/gate-optimistic-mark.mjs` | all assertions passed, exit 0 |
| 5 | `node scripts/gate-swipe-feedback.mjs` (AC 10 case; its pre-existing cases unchanged) | all assertions passed, exit 0 |
| 6 | `gate-toggle`, `gate-reader-unread`, `gate-recently-read`, `gate-keyboard`, `gate-sheet`, `gate-mark-all`, `gate-sheet-swipe` | **all 7 exit 0, 0 failures** |
| 7 | Mutation checks recorded | **21**: 15 (Step 2) + 1 (Step 3) + 3 (Step 4) + 2 (Step 5b), plus 1 inert mutant found and corrected |
| 8 | AC 8's reading and un-mark confirmation | NOT DONE as of this dated run. **DONE 2026-08-06** (Step 1 entry above): n = 10, median 59.5 ms, max 68 ms, 10 un-marked and all returned |
| 9 | Statement that AC 5 and AC 6 were deferred | recorded in the Scope note above and in the AC ledger |

Item 6 matters more than its one line suggests: this diff rewires the function all seven of those
gates drive, and the standing rule here is to re-run the gates you TOUCHED, not only the gates you
wrote.

**Open at the end of this phase:**

- ~~**AC 8 — the production latency baseline. Blocked on Nick, not on engineering.**~~ **CLOSED
  2026-08-06.** It needed a real sitting at `https://riverbedfeed.com` with DevTools: mark ≥10 real
  items read, read the median and max for `POST /app-items/mark`, then mark the same items unread
  again in the same sitting. Done, with the un-mark confirmed. Full record in the Step 1 entry
  above. **Phase 1 now has no open AC of its own**; AC 5 and AC 6 remain owned by phase 1b.
- **AC 5 and AC 6 — deferred to phase 1b**, to be planned against this phase's now-real code.

### Code review — 2026-08-05 — four rounds, and what they cost

Rounds 1 to 4 produced 4 + 1 + 0 + 1 blocking findings and 0 + 4 + 7 + 1 advisories. Every
blocking finding was fixed with a regression test whose mutant was confirmed to kill it, and every
advisory was decided with Nick rather than carried forward.

**One function accounts for four of the six blocking findings, and the pattern is the lesson.**
`restoreRemovedRow` — the rollback that puts a failed row back — was wrong in four different ways
across four consecutive rounds, and in three of them the previous round's FIX carried the next
defect:

| Round | What it got wrong | Why the tests did not see it |
|---|---|---|
| 1 | Demanded the list be exactly what it left behind, so a second concurrent failure made it decline and the first row vanished | The test supplied its own reconciler and only asserted the helper called it |
| 2 | The subsequence rule that replaced it lost the OTHER row, in the mirror image | The test ran one of the two rollbacks and stopped |
| 3 | Position: two rows removed at different moments have disjoint snapshots, so relative order is unrecoverable (444 of 708 orderings misordered) | The test varied response order but not mark order |
| 4 | The `publishedAt` anchor skipped undated rows and ties | Every fixture row had a distinct date, so both were structurally unreachable |

**The escalation, per PIPELINE.md's stall rule.** The fourth defect stopped the loop rather than
producing a fifth patch. The root cause was not any of the four rules: it was that the list's sort
contract had been re-derived by hand four times, while an authoritative, verified statement of it
already existed in prose at `src/lib/unreadSummary.ts:222-242`. Nick's decision was to make that
contract executable. `src/lib/unreadOrder.ts` now holds it once — `publishedAt` descending, undated
last, `createdAt` as the tiebreak the Mongo adapter appends — and both the server query and the
client reconciler reference it. The reconciler has no ordering opinion left to get wrong.

**The second half of that fix is the fixtures.** The test table gave every row a distinct date, so
no test could express an undated row or a tie, which is why three mutants died against a suite that
looked thorough. It now carries both by default.

**Round 4 also produced a spec amendment with a defect inside it.** Nick amended AC 3 to except the
River auto-mark from the error toast (a scroll past thirty items offline would otherwise queue
thirty). Reviewing the amendment found that `autoMarkRead` wrote its in-row Undo badge OUTSIDE the
mutation, so a failed auto-mark rolled the row back to unread and undimmed but left a pinned Undo
attached — and after the amendment, without even a toast to explain it. The badge now applies and
rolls back inside the mutation, and AC 3's Verify clause gained the auto-path case it had no oracle
for.

**Three defects found in the GATES, each of which had reported as a product defect.** The route
handler released only the last held request, so River's multi-row auto-mark left earlier requests
hung and their rollbacks never ran; the auto case was starved of rows by the cases before it; and
the AC 7 gate's own exemption matched a byte-identical line in `doSave`, which would have excused a
writer it was written to check. All three are recorded in the gate files at the point they bit.

**Mutant 15 survived its first form and that was my error, not the code's.** The first version added
a second `onError` call guarded by `state.appliedSeq > call.seq` INSIDE the `if (!superseded)`
block, where that condition is unreachable by construction, so the mutant was inert and 18/18 still
passed. Rewritten to move `onError` out of the guard entirely, which kills clause 12. Recorded
because an inert mutant reads exactly like a surviving one, and the difference is the whole value
of the check.

## Review log

*(review-plan and review-code entries: date — verdict — N blocking / M advisory.)*

- 2026-08-05 — review-plan round 1 — NOT APPROVED — 3 blocking / 4 advisory. Blocking: the AC 5
  slide-out unmounts the row before it can animate; AC 10's single-toast requirement has no
  mechanism reaching the shared `onError`; `MarkAction` miscounted as four values. Bucket A closed
  from the codebase, bucket B taken to Gate A.
- 2026-08-05 — review-plan round 2 (fact-checking round 1's edits) — NOT APPROVED — 2 blocking /
  1 advisory. Blocking: the `exitingIds` fix was self-contradictory, since `visibleItems` filters
  over `items` and cannot re-select a removed member; Step 4's "the only qualifying path" claim
  was false, the row's own `readToggle` qualifies too. Confirmed as correct: the sonner 2.0.7
  internals, the spec's own swipe-path exception in AC 2, and the three round-1 fixes.
- 2026-08-05 — review-plan round 3 (scoped to round 2's fixes) — NOT APPROVED — 2 blocking /
  1 advisory. Blocking: `apply` had no way to distinguish the swipe call while three other
  sections promised `mark`'s signature would not change; and the deferred filter ran on an
  animation clock uncoupled from the mutation, so any mark slower than 180ms removed the row
  before a failure could restore it (an AC 3 violation), with a gate that would have passed
  against it because `route.fulfill` resolves faster than the slide.
- 2026-08-05 — **STALL declared** after round 3, per PIPELINE.md "The re-review loop" shape (b),
  twice running, all three rounds in the AC 5 removal mechanism. Loop stopped, root cause
  escalated to Nick rather than re-reviewed. Decisions: removal requires slide-finished AND
  mutation-settled-ok; AC 5 stays in phase 1. Applied above; round 4 scoped to verifying this.
- 2026-08-05 — review-plan round 4 (scoped to the decided mechanism) — NOT APPROVED — 2 blocking /
  0 advisory, **both new, both in the same mechanism for the fourth consecutive round.** Blocking:
  `maybeFinish`'s success branch filters unconditionally, so a superseding `unread` taken during
  the exit window (still reachable by `m` at `:2834` and `readToggle` at `:4484`, since the row is
  deliberately still in `visibleItems`) is silently reverted with no refetch to heal it; and
  `settleRowSwipe()` cannot serve an arbitrary-later async callback, because it reads the single
  shared `rowTouchRef` that `onTouchStart` nulls and overwrites on every touch of any row
  (`:829`-`:841`, `:4564`, `:4577`-`:4584`), so a late `ok: false` either no-ops and leaves the row
  invisible-but-present or corrupts an unrelated row's gesture. The round also found the proposed
  gate could not catch the second defect, since a single-row Playwright script never invalidates
  the ref. **Both independently re-verified against the tree by the main session before acting.**
  The round confirmed the conjunction DECISION is right and that Steps 1–4, Step 2, Step 3,
  Clarifications 2 and 3 and 5b carry no defects.
- 2026-08-05 — review-code rounds 1 to 4 — 4 / 1 / 0 / 1 blocking, 0 / 4 / 7 / 1 advisory. Four of
  the six blocking findings were in `restoreRemovedRow`, three of them inside the previous round's
  fix. Round 4's finding stopped the loop per PIPELINE.md's stall rule and went to Nick as a design
  decision rather than a fifth patch; he chose to make the list's sort contract executable
  (`src/lib/unreadOrder.ts`) so the reconciler stops re-deriving it. Full table in the Execution
  log. All advisories decided, none carried.
- 2026-08-05 — review-spec (scoped to AC 3's amendment) — 2 blocking / 4 advisory. Blocking: the
  amendment's own claim that the rollback restores the full prior state was FALSE, because
  `autoMarkRead` wrote the in-row Undo badge outside the mutation; and AC 3's Verify clause had no
  oracle for the auto path at all. Both fixed, in the code and in the spec.
- 2026-08-05 — **AC 5 and AC 6 DEFERRED to a phase 1b, by Nick's decision.** Four rounds, four
  defects, all in one mechanism, each surfacing only on contact with existing `reader.tsx`
  machinery. Root cause recorded in the deferred section: AC 5 needs the row's DOM and its
  animation to outlive the gesture, while the swipe machinery is built on one shared ref scoped to
  the active gesture. 1b is to be planned AFTER this phase's code exists, so it is written against
  real code rather than projections. **The reduced scope is APPROVED on round 4's own finding that
  everything outside 5a is defect-free.**
