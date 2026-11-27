---
title: Phase 3 — Refresh as a queued kick
status: approved
spec: ../../specs/riverbed-background-poll-refresh.md
asana: 1216899157818160
phase: 3
created: 2026-07-26
updated: 2026-07-30
---

# Phase 3 — Refresh as a queued kick

Phase 2 made the items already be there and made the tap a fast read. This phase moves the
fetching off the request path entirely: the tap enqueues a job and returns, the job does the
network work under an atomic per-feed claim, and its outcome comes back on the probe Phase 2
already built.

**Re-derived 2026-07-27.** The previous version of this file was written before the redesign and
was stale in two ways that would have misled implementation: its AC ledger used the current
1-31 numbering while every gate label in its body still used the pre-redesign 1-36 numbering, and
it routed the kick's outcome through an "incremental response" endpoint that no longer exists.
The 3s/90s acceleration it specified DID survive — spec round 5 restored it onto the probe — but
it is Phase 2's mechanism now, and this phase only pulls the trigger.

**Do not start this phase before Phase 2 is review-clean.** Both surfaces this phase depends on
are Phase 2's: AC 19's outcome rides the probe response (whose conditional outcome slot Phase 2
builds), and the acceleration this phase triggers is Phase 2's callable.

## AC ledger

- **Closes:** AC 13, 14, 15, 16, 17, 18, 19, 20
- **Open after this phase:** AC 21-26 (Phase 4), 27, 28, 30, 31 (Phase 5)

## Design questions this phase answers

| # | Question | Answer (settled 2026-07-30 at review round 1) |
|---|---|---|
| 1 | What claims a feed atomically? | A new feed-keyed TTL collection, unique-index insert, **placed inside `fetchAndPersistFeed`** so the scheduled cycle is covered too — Step 3 |
| 2 | What removes wedged `scopeRefresh` rows? | Nothing sweeps them: the task **gets a heartbeat and joins `RECLAIMABLE_TASK_SLUGS`**, so a wedged job is reclaimed and re-run instead of deleted — Step 4 |
| 3 | What bounds the kick's concurrency? | An explicit bound picked and measured against the 90s window — Step 3 |

Question 4 (which response carries the sidebar dots) is Phase 4's; question 5 (the probe's index
shape) was Phase 2's.

## Steps

### Step 1 — The `scopeRefresh` task and its targeted trigger  → closes AC 13, 14, 16

**Output:** a kick endpoint that enqueues, authorizes, returns in under 200ms, and cannot run
anything but its own job.

- Task named **`scopeRefresh`**, not `refreshScope` — the latter collides with the client
  function at `reader.tsx:726` that this phase rewires.
- Endpoint enqueues then triggers **in-process**, following `app-feeds.import-opml.ts:46`
  (`void payload.jobs.run(...).catch(() => {})`). That is a Local API call defaulting to
  `overrideAccess: true`; it needs neither an HTTP `/run` hit nor the `CRON_SECRET`. An earlier
  spec draft claimed jobs only run when `/run` is hit — false, and the false version implied a
  much more complicated design.
- **The trigger must target only this job, and it must be `runByID` — not a dedicated queue.**
  `payload.jobs.run()` defaults to `queue: 'default', limit: 10`
  (`node_modules/payload/dist/queues/operations/runJobs/index.js:52-58`, which filters on `queue`
  whenever `allQueues !== true`), and `pollFeeds` lives on `default` — so a bare trigger lets a
  Refresh tap execute an uncapped `runPollCycle` plus its favicon phases inside a user request,
  concurrently with the cron. **Use `payload.jobs.runByID({ id })`**, verified present on this
  build at `payload/dist/queues/localAPI.js:153`; it resolves by id via a direct `updateJob` and
  bypasses the queue filter entirely (`operations/runJobs/index.js:128`).
- **The dedicated-queue alternative is now RULED OUT** (decided 2026-07-30, review round 1). It
  was the original fallback, but Step 4's resolution of design question 2 depends on
  `scopeRefresh` staying on `default`: that is what lets the existing reclaim and the ordinary
  cron `run(limit: 10)` recover a wedged job for free. A dedicated queue is unreachable by the
  cron `/run`, so choosing it would mean building AND separately triggering a bespoke sweep.
  `runByID` gives the same targeting guarantee with none of that. If `runByID` turns out to
  misbehave on this internal build, that is a **stop-and-decide**, not a silent fall back to the
  queue — the two choices are coupled and Step 4 would have to be re-planned with it.
- **Authorize against the caller's own subscriptions**, mirroring the 403 at
  `app-feeds.$id.refresh.ts:31`.

**Gate (AC 13, 14, 16):** response under 200ms with the `payload-jobs` row present on return; a
seeded pending `pollFeeds` job on `default` AND a second user's pending `scopeRefresh` are both
**still pending and untouched** after a kick, while the caller's own job completed; a kick naming
another user's feed fetches nothing and is refused; `scripts/access-matrix.mjs` gains the row.

### Step 2 — The job body  → closes AC 15

**Output:** fetching that behaves exactly like a manual refresh and touches none of the
scheduler's bookkeeping.

`manual` path of `fetchAndPersistFeed`, so `lastManualRefreshAt` moves and **`nextDueAt`,
`consecutiveFailures` and `lastPolledAt` do not** (v1 AC 32's split; v1 AC 29's liveness signal
depends on it — Phase 1's 48-hour observation reads exactly those fields, so a kick that wrote
them would corrupt the evidence for AC 2).

The **caller's user id travels in the job input** — `refreshLimit.ts:22` keys `${userId}:${feedId}`
and the job's own `req` is not the caller's.

**Gate (AC 15):** item rows appear while those three fields are byte-unchanged (the assertion
`gate-refresh.mjs` already makes for manual refresh), and the throttle row is keyed to the
calling user.

### Step 3 — The atomic feed claim and the concurrency bound  → closes AC 17, 18

**Output:** a feed is fetched once per 60s no matter who asks or how concurrently, and a
scope-wide kick cannot starve the scheduled cycle.

**Design question 1, and the read-based version does not work.** `lastManualRefreshAt` and
`lastPolledAt` are both written only AFTER the fetch completes (`pollFeeds.ts:62-63, 94`), so
two concurrent kicks — or a kick landing while `runPollCycle` is mid-fetch on that feed — both
read "not touched" and both fetch. The per-user throttle does not cover it either:
`refreshLimit.ts:22` keys `userId:feedId`, so two subscribers of one deduped feed both pass.

**Claim before fetching, the way `refreshLimit` does** — a unique-index insert into a TTL
collection keyed on the feed alone, which is atomic by construction. That module is the working
exemplar; reuse its shape rather than inventing one. **This means a NEW feed-keyed TTL
collection, not a change to `manualRefreshLimits`** — that one stays as it is, keyed
`${userId}:${feedId}`, because it serves a different purpose (per-user rate limiting).

**WHERE the claim lives — decided 2026-07-30 (Nick), review round 1.** The claim goes **inside
`fetchAndPersistFeed`**, the shared single-fetch boundary where the SSRF guard already sits, NOT
in the kick's own loop. `runPollCycle` (`pollFeeds.ts:148-169`) calls `fetchAndPersistFeed` with
no claim check today, so a claim held only by the kick would leave the scheduled cycle free to
fetch a feed the kick just claimed — which makes this step's own overlap gate unsatisfiable and
AC 17's "once per 60s no matter who asks" false across the kick/cron boundary.

**The accepted consequence, stated so it is not discovered later:** `POST /app-feeds/:id/refresh`
(`app-feeds.$id.refresh.ts`) also routes through `fetchAndPersistFeed`, so its effective throttle
changes from per-(user, feed) to **per-feed-global**. A second subscriber of a shared feed who
taps refresh within the window now gets a no-op rather than a fetch. **That must not read as a
silent failure** — the endpoint reports it the same way the kick does, as the `all-throttled`
outcome ("Up to date"), which is honest: the feed genuinely was fetched seconds ago. Nick
accepted this trade explicitly; the spec's design question 1 owns the choice and this is its
answer. Gate it: a second user's refresh of a just-fetched shared feed performs zero outbound
fetches and reports `all-throttled`, never a 500 or a silent 200-with-nothing.

**The return contract, and every caller — added 2026-07-30, review round 2.** Putting the claim
inside `fetchAndPersistFeed` is useless unless a denied claim is *distinguishable* from a fetch,
and `FetchAndPersistResult` (`pollFeeds.ts:36-41`) currently carries only
`status`/`error`/`notModified`/`newItems` — none of which means "throttled". **Add an explicit
`throttled: true` result** (denied claim, no `fetchFeed` attempted, `error` unset), and handle it
at all three call sites. Getting this wrong is silent misreporting, not a crash, which is why it
is spelled out:

| Caller | Required handling |
|---|---|
| `runPollCycle` (`pollFeeds.ts:148-169`) | Today it computes `consecutiveFailures`/`nextDueAt` from `result.error` and buckets into `fetched`/`notModified`/`failed`. A throttled feed is **none of those**. It must NOT count as a failure (that would inflate backoff and eventually mark healthy feeds dead) and must NOT advance `nextDueAt` as though polled. Add a `throttled` bucket to the summary and leave the feed's bookkeeping untouched, so the next cycle retries it normally. |
| `app-feeds.$id.refresh.ts:39` | Reads `throttled` and returns the `all-throttled` outcome, which is what makes the gate above assertable. |
| the Step 2 job body | Needs it per feed to aggregate Step 4's outcome. |

A fourth consideration: the claim must be taken **before** the SSRF guard and `fetchFeed`, but
**after** any cheap validation that would reject the feed outright, so a permanently-invalid feed
does not burn a 60s claim every cycle.

**Design question 3 in the same step:** the job must bound its own concurrency. The client's old
`CONCURRENCY = 6` disappears with the fan-out, and `feedFetcher.ts` enforces a process-global 2s
per-host spacing (`PER_HOST_SPACING_MS`, `:72` — note `:67` is `FETCH_TIMEOUT_MS`, which an
earlier draft of this file cited by mistake), so an unbounded scope-wide kick also delays the
scheduled cycle on shared hosts. Pick a bound, state it, and assert it.

**Note the interaction with AC 19's 5-second outcome budget:** the bound and the per-host spacing
together set how long a 30-feed kick actually takes, and the budget only holds while Phase 2's
90-second acceleration window is live. A bound low enough to push a full-scope kick past 90
seconds does not violate any AC — AC 19 names the post-window fallback — but it does mean the
common case stops feeling instant. Record the measured wall-clock time for a reference-fixture
scope kick when picking the bound.

**Gate (AC 17, 18):** kicks from **two different users** for the same shared feed within 60s — the
second performs zero outbound fetches; **concurrent** kicks (fired together, not sequentially)
still produce one fetch; a kick overlapping a live `runPollCycle` leaves each feed fetched once
per cycle (v1 AC 14) — **satisfiable only because the claim sits in the shared boundary, which is
what makes this assertion worth writing**; the direct `POST /app-feeds/:id/refresh` from a second
subscriber inside the window performs zero fetches and reports `all-throttled`; and the
concurrency bound is observed under a scope larger than it.

### Step 4 — Outcome, and what happens to a lost job  → closes AC 19

**Output:** four distinct user-visible outcomes, delivered within 5 seconds, and no unbounded row
growth.

The kick returns in 200ms, before the job runs, so the response can never carry the result.
**The outcome rides the probe response** — `pending`, `ok`, `all-throttled`, `failed` — read from
the job row, in the conditional slot Phase 2 built into the shape. No new endpoint.

**The 5-second budget is what the acceleration buys.** AC 19 requires a terminal outcome to reach
the client within 5 seconds of the job reaching it, *while Phase 2's 90-second acceleration window
is live*; at the accelerated 3-second cadence that is one-to-two polls. A job still running when
the window closes surfaces on the next steady-cadence probe instead, up to 2 minutes later — named
and accepted in AC 19, and explicitly NOT to be fixed by extending the window, since an unbounded
window is the failure mode the bound exists to prevent.

**Design question 2 — ANSWERED 2026-07-30 (Nick), review round 1: give `scopeRefresh` a
heartbeat and add it to `RECLAIMABLE_TASK_SLUGS`.** The age-based sweep this file previously
prescribed is dropped.

The rule `pollJobRecovery.ts` actually enforces is **only reclaim tasks that heartbeat** — not
"only `pollFeeds`". `RECLAIMABLE_TASK_SLUGS` is already `['pollFeeds', 'importOpml']` (`:79`,
filtered at `:170`), because `importOpml` was given a heartbeat when its handler moved into
`src/lib/jobTasks.ts`. That is the worked pattern to copy.

**Concretely, three edits:** add `'scopeRefresh'` to `RECLAIMABLE_TASK_SLUGS`; build the
heartbeat with `createJobHeartbeat` in the task handler exactly as `importOpml` does in
`jobTasks.ts`; and **call it from inside the per-feed loop**, the way `runPollCycle` does — a
heartbeat created but never called on a long scope is worse than none, because the job looks
alive to nothing and gets reclaimed mid-run. The reclaim gate below is what proves it is wired.

Why this beats the sweep:
- A wedged job is un-wedged by `reclaimStalePollJobs`, which already runs on every cron `/run`
  and at boot, and is then re-selected by the next ordinary `run(limit: 10)` — because Step 1
  keeps `scopeRefresh` on the `default` queue. Self-healing, with **no new sweep to build and no
  new trigger to wire**.
- It fixes the stuck-`pending` UX for free. The reclaimed re-run reaches its write-the-outcome
  step and updates the row, where the sweep would only have deleted it — the user's refresh
  actually completes instead of vanishing.

**What re-execution actually costs — corrected 2026-07-30, review round 2.** An earlier version of
this section claimed a reclaimed re-run would be "idempotent per feed, every feed the first run
already claimed is simply skipped, the only cost a redundant `refresh-outcomes` overwrite."
**That is false, and the codebase's own constants say so:** the per-feed claim's TTL is 60
seconds, while `STALE_AFTER_MS` is 5 minutes (`pollJobRecovery.ts:51`, with
`HEARTBEAT_INTERVAL_MS = 60_000` at `:36`). A job is only reclaimable after ≥5 minutes of missed
heartbeats, by which point **every claim it held has already expired**. So a reclaimed re-run
re-fetches the *entire* scope from scratch.

**Accepted, not mitigated.** The duplicate work is bounded (one extra pass over one user's scope),
it only happens when a runner actually died, `guidHash` dedup means no duplicate item rows, and
the alternative — persisting per-feed progress so a re-run can resume — is real complexity for a
crash path. Two things follow that an implementer must not skip:
- **Do not cite idempotency as the justification** for this design; the justification is that the
  re-run completes the user's request while a sweep would only delete it.
- **Step 3's wall-clock measurement is of a first run.** Note in the execution log that a
  reclaimed re-run doubles the outbound fetches for that scope, so the recorded number is a floor.

**This decision is coupled to Step 1's `runByID`.** A dedicated queue would put the job out of
reach of the cron `/run`, which is exactly the mechanism this answer depends on.

**Outcome → UI mapping — decided 2026-07-30 (Nick).** The plan previously specified four outcome
values and no UI for them, which is why `gate-mark-all` had no defined correct behaviour.

| Outcome | Surfaced as |
|---|---|
| `pending` | in-flight indicator, "Checking…" |
| `ok`, new items found | the dot plus the refreshed rows (Phase 2's existing path) |
| `ok`, nothing new | "Up to date" |
| `all-throttled` | **"Up to date"** — same string as above, deliberately |
| `failed` | "Could not reach some feeds" |

`all-throttled` reads as **success, not failure**: it means every feed in scope was fetched within
the last 60s, so the user's data genuinely is current, and the distinction between "we checked and
found nothing" and "we didn't check because it was too soon" is not one the user has any use for.
This is also the outcome the direct per-feed endpoint now reports for a second subscriber inside
the window (Step 3).

**Aggregation across a multi-feed scope — added 2026-07-30, review round 2.** The table above
describes one status, but a scope kick touches N feeds with N independent results, and
`RefreshOutcomes.status` (`src/collections/RefreshOutcomes.ts:59-74`) is a single select field. So
a precedence rule is required, or an implementer invents one and the gate cannot be written
deterministically. **Collapse the per-feed results in this order, first match wins:**

| Order | Condition across the scope | Stored status |
|---|---|---|
| 1 | the job has not reached a terminal state | `pending` |
| 2 | **any** feed errored | `failed` |
| 3 | **any** feed returned new items | `ok` |
| 4 | **every** feed was claim-denied | `all-throttled` |
| 5 | otherwise (all reached, nothing new) | `ok` |

Rows 2 and 3 are ordered so a partial failure is never hidden by a partial success — the copy
"Could not reach **some** feeds" is written for exactly that case, and Nick chose it knowing it
reports partial failure. Rows 4 and 5 both surface "Up to date", so a mixed
throttled-plus-nothing-new scope stores `ok` and the user sees no difference, which is the point:
`all-throttled` is reserved for the case where nothing was attempted at all.

**Gate each row of that table** — a scope built to hit rows 2, 3, 4 and 5 in turn, asserting the
stored status and the surfaced string. Row 2 is the one `gate-mark-all`'s `.invalid` fixture
exercises for free.

**A terminal outcome must not replay forever — added 2026-07-30, review round 2.** The
`refresh-outcomes` row is **one per user, upserted** (`RefreshOutcomes.ts:50-57`, `user` is `unique: true`), so once a user has ever kicked, their row exists permanently.
`readOutcome` (`newItemsProbe.ts:190-209`) returns whatever `status` it finds, with no
condition attached — so after any completed kick, **every** subsequent probe keeps returning
`ok`/`failed`/`all-throttled`. Left alone, that re-surfaces a stale "Up to date" on every cadence
for the rest of the session.

The collection's own docblock (`RefreshOutcomes.ts:25-29`) is misleading about this on two
counts, and both should be corrected while implementing: it says phase 3 "sweeps rows older than
its retention window" (**no sweep is needed or wanted** — upsert bounds growth by user count, and
this phase deliberately builds none), and it says "a row's mere EXISTENCE is what 'a kick is
outstanding' means to the probe", which cannot be true of a row that never goes away.

**The stance: the CLIENT owns outstandingness, not the row.** The reader already knows it issued
a kick — it is the thing that called the enqueue and `accelerateProbe()`. So it consumes the
outcome only while its own kick is in flight, and clears that expectation the moment a terminal
status arrives. A probe response carrying a status the client is not waiting on is ignored. This
needs no schema change, no sweep, and no delete path on a collection whose access rules
deliberately forbid both.

**Consuming the outcome does NOT stop the acceleration.** An earlier draft of this paragraph said
it did; that was wrong and contradicted a decision the spec makes deliberately —
*"the window runs its full 90 seconds regardless of outcome — it does not end early when a
terminal outcome arrives, so AC 8's request-count gate stays meaningful"* (spec AC 19). Ending it
early would also mean a fast `all-throttled` truncates the window and delays detection of any
*other* arrival inside it. **The window's lifetime and the outcome's consumption are independent:
consume once, keep accelerating until the 90 seconds are up.**

**This needs new client state, and Phase 2's hook does not provide it.** `useNewItemsProbe.ts`
mirrors whatever the server returns on every tick (`:96-107`, with its behaviour locked in by
`useNewItemsProbe.test.ts:43-52, 67-71`) and has no notion of "was I waiting for this". So the
tracking belongs in **`reader.tsx`**, alongside the already-staged unused `kickOutcome` at `:411`
— not in a hook change, which would disturb a shipped, tested Phase 2 surface.

**Gate it explicitly**, because it is invisible otherwise: after a kick has resolved, let the
probe run at least two further cadences and assert the outcome is surfaced **exactly once** — not
on every poll.

**Gate (AC 19):** all four outcomes forced and each surfaced state asserted against the mapping
above; the 5s budget measured by wall clock from job completion to the outcome being visible, for
a scope whose fetches complete well inside the acceleration window; and **the runner killed
mid-kick is reclaimed on the next cron tick or at boot and completes automatically, with its
`refresh-outcomes` row reaching a terminal status rather than sitting at `pending`** (this
replaces the previous "leaves no reclaim, holds at `pending`, row removed by the cleanup", which
the heartbeat decision makes false). Mutation-test the reclaim path by killing the runner and
asserting the row is still `pending` with the heartbeat REMOVED — proving the gate fails without
the mechanism.

### Step 5 — The Refresh interaction  → closes AC 20 (Refresh half)

**Output:** the tap that started this whole spec.

**Corrected 2026-07-30, review round 1 — this step is AUGMENTATION, not deletion.** An earlier
draft said to delete `refreshScope` along with its `Refreshing x/y` state and progress bar. **That
work is already done.** Phase 2 Step 6 converted `refreshScope` to a pure read (now
`reader.tsx:726-754`); there is no `x/y` state, no progress bar and no per-feed fan-out left to
remove. An implementer hunting for that code will not find it, which is why the step is restated
here in terms of the current file.

What the tap does today: re-reads the list and clears the dot (AC 11). What this step **adds**:

1. issue the enqueue (AC 13),
2. trigger Phase 2's `accelerateProbe()` so the outcome comes back at the 3s cadence,
3. surface the outcome via the hook's `outcome` value — `reader.tsx:411` already destructures it
   as `kickOutcome` and leaves it unused, staged for exactly this.

**Fix the "Up to date" lie while here.** The current read-only tap can report "Up to date" before
any fetch has been attempted. Under the mapping in Step 4 that string belongs to a *terminal*
outcome (`ok`-with-nothing-new, or `all-throttled`), never to the instant response — telling the
user nothing is new before the fetch they just asked for has run is a claim the outcome
contradicts seconds later.

**Constraint that protects an already-shipped gate (AC 11) — corrected 2026-07-30, review round 2.**
An earlier version of this constraint said the *`disabled` attribute* must stay scoped to the
read. **That named the wrong signal.** `gate-refresh-read.mjs`'s `measureOnce` (`:238-258`) does
not look at `disabled` at all — it polls `document.querySelector('[data-sonner-toast]')` and stops
when that element's `data-type` leaves `loading`. And `refreshScope` (`reader.tsx:731`) opens
`toast.loading('Refreshing…')`, keeps the `toastId`, and resolves it with `toast.success(..., { id: toastId })`.

So the real hazard is the obvious implementation: reusing that same `toastId` for the kick's
`pending` state (`toast.loading('Checking…', { id: toastId })`) keeps the toast at
`data-type="loading"` until the *outcome* arrives, not until the read completes — and AC 11's
sub-second budget breaks even though `disabled` cleared on time.

**Two rules, both load-bearing:**
1. **The read's toast resolves on the read**, exactly as it does today. Do not extend its
   lifetime to cover the kick.
2. **Nothing in the kick's lifecycle may be a sonner toast** — not the `pending` indicator, and
   **not the terminal outcome either**. The gate takes the *first* `[data-sonner-toast]` in the
   DOM, so any additional toast can become the one it measures. Use a distinct affordance — a
   state on the Refresh control itself, or an inline status element — so `[data-sonner-toast]` is
   only ever the read's.

**Why rule 2 has to cover the terminal outcome, not just `pending` (extended 2026-07-30, review
round 3).** The obvious implementation renders "Up to date" / "Could not reach some feeds" through
sonner, because `reader.tsx:747` renders those very strings that way today. But an outcome can
land *inside the window the gate is measuring*: `accelerateProbe()` reschedules from the stale
`lastRunAt` (`useNewItemsProbe.ts:43-47, 56-57`), so once more than one accel-interval has passed
the next probe fires effectively immediately, and an `all-throttled` resolves with zero network
I/O when the feeds are already claimed. `gate-refresh-read.mjs`'s runs 2-5 are spaced ~3.6s apart,
right at the accel cadence, with the fixture's feeds already claimed by the previous run. An
outcome toast appearing there would be measured instead of the read's, giving a **falsely fast**
number rather than a hard failure — the worst kind, because it passes.

**While here, the "Up to date" lie is in that same toast.** `reader.tsx:747` resolves the read's
toast to `'Up to date'` when nothing arrived, which is the premature claim this step exists to
fix. The read's toast should report only what the READ found (the arrival count); "Up to date"
belongs to the terminal outcome per Step 4's mapping.

**Gate (AC 20, Refresh half):** exactly one enqueue request and no per-feed loop; no blocking
fetch in the tap path; rows scrollable/openable immediately; `pending` shows while the kick is in
flight and resolves to the outcome per Step 4's mapping; **and `gate-refresh-read.mjs` still
passes unchanged**, which is what proves the disabled state stayed scoped to the read.

*The AC 11 sub-second re-read budget and the AC 8 accelerated request count are both gated in
Phase 2 and are not re-asserted here — this step only proves the tap wires them together.*

### Step 6 — The per-feed sidebar refresh  → closes AC 20 (sidebar half)

**Output:** one refresh model in the UI, not two.

`refreshFeed` (`reader.tsx:612-629` — the line range moved when Phase 2 reshaped this file) still
does a blocking fetch, its own `loadUnread()` and a `Refreshing…` toast. Leaving it ships a
second, contradictory model in the same interface. Convert it to a scoped kick, reporting through
the same outcome mapping Step 4 defines.

**Gate (AC 20, sidebar half):** the sidebar per-feed refresh issues one enqueue and no blocking
fetch.

## Traceability

| AC | Proven by |
|---|---|
| 13, 14, 16 | Step 1 gate — <200ms enqueue, foreign jobs untouched, non-subscriber refused |
| 15 | Step 2 gate — manual path, scheduler fields byte-unchanged, user id in input |
| 17, 18 | Step 3 gate — atomic per-feed claim under concurrency, bound observed |
| 19 | Step 4 gate — four outcomes surfaced, 5s budget measured, killed runner cleaned |
| 20 | Steps 5 and 6 gates — both refresh entry points become kicks (the `x/y` clause was satisfied by Phase 2; see the spec's AC 20 correction) |

## Risks

| Risk | Fallback |
|---|---|
| `runByID` behaves differently on this Payload internal build | **Stop and re-plan Step 4, do not silently fall back to a dedicated queue** — the two are coupled (see Step 1). `runByID` is verified present at `payload/dist/queues/localAPI.js:153`, resolving by id via a direct `updateJob` that bypasses the queue filter (`operations/runJobs/index.js:128`) |
| The feed-level claim suppresses a legitimate user Refresh (cron polled 30s ago) | Reports `all-throttled`, which Step 4 maps to "Up to date" — success, not failure. Decided, no longer open |
| The claim's move into `fetchAndPersistFeed` changes `POST /app-feeds/:id/refresh` behaviour for a second subscriber | Accepted deliberately (Step 3). It reports `all-throttled` rather than failing silently, and Step 3's gate asserts exactly that |
| The 60s feed claim collides with `gate-refresh.mjs`'s own 60s-window assertions | Run `gate-refresh` early in this phase, not at the end; adjust the fixture window rather than the product rule |
| **Rewiring the Refresh tap breaks gates that drive it** | The complete survey, re-derived 2026-07-30 — the earlier version of this row was wrong on one gate and missed two. `gate-refresh-read.mjs` and `gate-dot.mjs` (both Phase 2, both green) drive `[data-testid="refresh-scope"]` directly and are the **most exposed**; `gate-refresh-read` in particular keys AC 11's budget on the **sonner toast's `data-type` leaving `loading`** (`measureOnce`, `:238-258`) — NOT on the button's `disabled` attribute, which it never inspects. Step 5's constraint is what protects it. `gate-mark-all.mjs:132-133` is handled in its own row below. `gate-density.mjs:156` is **not** a risk: it is a comment, not an assertion, and the progress bar it mentions was already removed in Phase 2 |
| **`gate-mark-all.mjs:132-133` asserts the literal text "Up to date" against a `.invalid` feed** | It passes today only because the tap never fetches. Once the kick really attempts that feed, DNS fails and the honest outcome is `failed`. Update the fixture's expectation to "Could not reach some feeds" per Step 4's mapping — **this is a corrected expectation, not a loosened one**. Do it in this phase, not in Phase 5 |
| A full-scope kick outruns the 90s acceleration window, so the common case reports late | Step 3 measures it when picking the concurrency bound. If a reference-scope kick does not finish inside the window, the lever is the bound, not the window |

## Verification

- [ ] `pnpm exec tsc --noEmit` exit 0; `pnpm vitest run` green
- [ ] Kick gate: <200ms, job row present, foreign jobs untouched, non-subscriber refused
- [ ] `runByID` confirmed targeting only this job (a seeded `pollFeeds` on `default` stays pending)
- [ ] Scheduler bookkeeping (`nextDueAt`, `consecutiveFailures`, `lastPolledAt`) byte-unchanged after a kick
- [ ] Concurrent same-feed kicks produce one fetch; two-user case green
- [ ] A kick overlapping a live `runPollCycle` fetches each feed once (proves the claim sits in the shared boundary)
- [ ] A second subscriber's `POST /app-feeds/:id/refresh` inside the window reports `all-throttled`, not a silent no-op
- [ ] Concurrency bound observed, and a reference-scope kick's wall-clock time recorded
- [ ] `fetchAndPersistFeed` returns a distinguishable `throttled` result, and all three callers handle it (a throttled feed does NOT count as a failure in `runPollCycle` or advance `nextDueAt`)
- [ ] All five aggregation rows in Step 4's precedence table forced and asserted; 5s budget measured
- [ ] A killed runner is reclaimed on the next cron tick or boot and its outcome row reaches a terminal status
- [ ] Tap: one enqueue, no blocking fetch, `pending` resolves to the outcome
- [ ] A resolved outcome is surfaced exactly ONCE, not replayed on every subsequent probe
- [ ] The kick's `pending` indicator is NOT a sonner toast, and the read's toast still resolves on the read
- [ ] `gate-refresh-read.mjs` passes UNCHANGED (this is what proves the two rules above held)
- [ ] Sidebar per-feed refresh converted
- [ ] `gate-refresh`, `gate-dot`, `gate-mark-all` updated and green (`gate-density` needs no change)
- [ ] Every new assertion mutation-tested, including the heartbeat/reclaim path

## Review rounds 1-2 findings — 2026-07-30, ALL RESOLVED

Five blocking findings, all actioned in the steps above. Kept in full rather than deleted, because
three were resolved by a decision that a later reader would otherwise have to re-derive, and two
recorded genuine drift between the file and the code. **Where a finding and a step now disagree,
the step is current.**

Resolutions: **B1** → Step 5 rewritten as augmentation, with the already-shipped state named.
**B2** → Risks table's gate survey re-derived; Step 5 carries the disabled-scoped-to-read
constraint. **B3** → Step 4 now carries the outcome → UI mapping, and the Risks table says exactly
what `gate-mark-all` should expect. **B4** → Nick chose the shared `fetchAndPersistFeed` boundary,
accepting the per-feed endpoint's throttle change, which is now gated. **B5** → Nick chose the
heartbeat + reclaim path, which also pinned Step 1 to `runByID` and rewrote Step 4's gate.

**Confirmed sound first, so a later reader does not re-verify it:** both Phase 2 surfaces this
phase depends on are genuinely built as described — `src/app/app-reader.probe.ts`,
`src/lib/newItemsProbe.ts`, `src/collections/RefreshOutcomes.ts` (its `status` field carries
exactly AC 19's four values), and `useNewItemsProbe.ts`'s `accelerateProbe()` /
`resetProbeAcceleration()`. `reader.tsx:411` already destructures `outcome: kickOutcome` from the
hook and leaves it unused, evidently staged for this phase. `runByID` also exists on this build
(`payload/dist/queues/localAPI.js:153`), and it resolves by id via a direct `updateJob`,
bypassing the queue filter entirely (`operations/runJobs/index.js:128`).

**B1 — Step 5 is written against code that no longer exists.** It says to delete `refreshScope`
and its `Refreshing x/y` state and progress bar. Phase 2 Step 6 already converted `refreshScope`
to a pure read (now `reader.tsx:726-754`); there is no `x/y`, no progress bar and no per-feed
fan-out left to delete. The remaining work is different in kind: **augment** the existing read
with the enqueue and the `accelerateProbe()` trigger, and fix the "Up to date told too early"
defect the step itself names. Rewrite the step around that.

**B2 — the Risks table's gate survey is wrong and incomplete.** `gate-density.mjs:156` is a
*comment*, not an assertion, and the progress bar it refers to is already gone, so that row is
moot. It misses the two gates most exposed: `gate-refresh-read.mjs` and `gate-dot.mjs`, both
Phase 2 artifacts driving `[data-testid="refresh-scope"]` directly. `gate-refresh-read.mjs`
measures AC 11's budget by waiting for the button's `disabled` to clear, which passes today
because the button re-enables the moment the READ finishes. Phase 3 layers an async kick and
outcome on the same tap. **Constraint to state in the plan: the disabled/loading state stays
scoped to the read and must not be tied to the kick's outcome**, or an already-shipped AC 11
gate breaks.

**B3 — `gate-mark-all.mjs:132-133` will break, and the plan cannot say what the fix is.** It
clicks `refresh-scope` and waits for the literal text "Up to date" against a feed seeded at a
`.invalid` domain, which is a guaranteed DNS failure. That is harmless today because
`refreshScope` never fetches. Once the kick really attempts that feed the honest outcome is
`failed`, not `ok`. **The plan never maps the four outcomes to UI copy/state**, so this is an
unspecified product decision that is also concretely gate-breaking.

**B4 — where the atomic per-feed claim lives is undecided, and the choice gates Step 3's own
gate.** `runPollCycle` (`pollFeeds.ts:148-169`) calls `fetchAndPersistFeed` with no claim check.
Two readings diverge materially:
- claim only inside the kick's loop → nothing stops a concurrent scheduled poll fetching a feed
  the kick just claimed, so the gate "a kick overlapping a live `runPollCycle` leaves each feed
  fetched once per cycle" is **unsatisfiable**;
- claim inside the shared `fetchAndPersistFeed` (consistent with its single-fetch-boundary
  design, same as the SSRF guard) → it silently also converts the pre-existing
  `POST /app-feeds/:id/refresh` from a per-(user, feed) throttle to a per-feed-global one,
  changing an endpoint the spec says stays, and turning a would-be 429 into a silent no-op.

**B5 — design question 2 is presented as settled when the spec says it is open.** Step 4 states
flatly "Do not widen it to a task that does not heartbeat" and prescribes only the age-based
delete. The spec (AC 19 and design question 2, corrected 2026-07-30) records two live candidates
and assigns the choice to this review. Separately the age-based path has a **trigger gap**: if
Step 1 takes its own stated dedicated-queue fallback, that queue is by the plan's own words
unreachable by the cron `/run`, so nothing periodically runs the cleanup either. It is also
ambiguous which collection "the cleanup" targets — `payload-jobs` (which mostly self-deletes via
`deleteJobOnComplete`, leaving only wedged rows) or `refresh-outcomes` (whose docblock already
says phase 3 sweeps it, and which is what actually matters, since a lost job otherwise leaves
that row at `pending` forever).

**Reviewer's recommendation on design question 2:** give `scopeRefresh` a heartbeat and add it to
`RECLAIMABLE_TASK_SLUGS`, provided Step 1 uses `runByID` rather than a dedicated queue. Staying on
`default` means a wedged job is both un-wedged by `reclaimStalePollJobs` (already called every
cron `/run` and at boot) and re-selected by the next ordinary `run(limit:10)` — self-healing, no
new sweep to build or trigger, and it clears the stuck `pending` row for free. Re-execution is
safe here in a way it is not for `importOpml` because AC 17's atomic per-feed claim, which Step 3
builds regardless, makes a second execution idempotent per feed. Cost: Step 4's gate text ("leaves
no reclaim, holds at `pending`") becomes false and must be rewritten to "is reclaimed on the next
cron tick or boot and completes automatically."

**Citation drift to fix while editing (advisory):** `refreshScope` 667 → 726; `refreshFeed`
576-593 → 612-629; `feedFetcher.ts:67` is `FETCH_TIMEOUT_MS`, the 2s per-host spacing is
`PER_HOST_SPACING_MS` at :72. Every other citation verified exact. Also worth one sentence:
"reuse `refreshLimit`'s shape" should say explicitly that it means a NEW feed-keyed TTL
collection, not altering `manualRefreshLimits`.

## Execution log

### 2026-07-30 — Steps 1-4, server side built; unit-level gates green

**New modules.** `src/lib/feedClaim.ts` (the atomic per-feed claim — a
`feedFetchClaims` TTL collection keyed on the feed alone, unique-index insert,
`refreshLimit.ts`'s shape, 60s window); `src/lib/scopeRefresh.ts`
(`runScopeRefresh`, `aggregateOutcome`, `writeRefreshOutcome`,
`SCOPE_REFRESH_CONCURRENCY = 4`); `src/app/app-feeds.kick-refresh.ts` (the kick
endpoint, triggering with `runByID`).

**The claim went inside `fetchAndPersistFeed`** as decided, with the `throttled`
result the plan specifies, and all three callers handle it:

- `runPollCycle` — `continue`s on throttled into its own `summary.throttled`
  bucket, writing **no** feed bookkeeping at all.
- `app-feeds.$id.refresh.ts` — returns `{ ok: true, outcome: 'all-throttled' }`,
  and now labels its other outcomes `ok`/`failed` to match the kick's vocabulary.
- `scopeRefresh`'s job body — aggregates per feed.

**`scopeRefresh` is reclaimable.** Added to `RECLAIMABLE_TASK_SLUGS`, with
`createJobHeartbeat` built in the handler and threaded into the per-feed worker
loop. The handler writes its outcome as its last act **on the throw path too**,
so a failed job cannot leave the row at `pending` forever.

**Concurrency bound: 4**, deliberately below the client's old `CONCURRENCY = 6`.
The binding constraint is not this number — `feedFetcher`'s process-global 2s
per-host spacing is, and this job shares that budget with the scheduled cycle, so
a higher bound would not finish a shared-host scope sooner, it would just make the
cron wait behind it. Implemented as a fixed-size worker pool rather than a chunked
`Promise.all`, because chunking makes every worker wait for the slowest feed in
its chunk.

**Types regenerated** (`pnpm generate:types`) after registering the task —
`TaskScopeRefresh` carries `{ userId, feed?, folder? }`, and the handler's `input`
is deliberately uncast so a drift in that schema fails `tsc`.

```
$ pnpm typecheck     → exit 0
$ pnpm test          → Test Files 24 passed (24), Tests 359 passed (359)
```

**11 new assertions, all mutation-tested. Three mutants, all killed:**

| Mutant | Killed by |
|---|---|
| drop `runPollCycle`'s throttled short-circuit | 3 of 4 — the bucket, the untouched-bookkeeping, and the other-feeds-still-poll assertions |
| swap `aggregateOutcome`'s failed/newItems precedence | "reports failed when any single feed errored, even among successes" |
| drop the `results.length > 0` empty-scope guard | "reports ok for an empty scope rather than all-throttled" |

The second mutant is the one worth having: with the order swapped, a scope where
one feed 404s while another returned items reports `ok`, and the user is told
everything worked. The third catches that `[].every(…)` is `true`, which would
make an empty scope report `all-throttled`.

### 2026-07-30 — Steps 5-6 (client) + `gate-kick-refresh`; the exposed gates reconciled

**Client.** `refreshScope` is now read-then-kick: the read keeps its own toast
(resolving on the read, unchanged), then `kickRefresh()` enqueues and calls
`accelerateProbe()`. `refreshFeed` became the same kick scoped to one feed, so
the two refresh entry points share one model. Consume-once tracking lives in
`reader.tsx` (`awaitingKick` / `kickStatus`), NOT in Phase 2's hook.

**The premature "Up to date" is gone.** The read's toast now resolves to the
arrival count, or "Checking your feeds" when the read found nothing — it reports
the READ. "Up to date" moved to the terminal outcome, where it is true.

**Nothing in the kick lifecycle is a sonner toast**, per Step 5's rule. The kick
reports through an inline `[data-testid="kick-outcome"]` element with
`role="status"`, carrying `data-outcome="pending" | "terminal"`.

**`node scripts/gate-kick-refresh.mjs` — 23 assertions, all pass.**

```
ok: the kick returns in under 200ms (39ms) — the fetch is NOT on the request path
ok: the seeded pollFeeds job is STILL PENDING and untouched — the trigger did not
    run the poll cycle in a user request (AC 14)
ok: another user's pending scopeRefresh is STILL PENDING and untouched
ok: a second user's kick inside the window reports all-throttled (all-throttled)
ok: exactly one of two CONCURRENT kicks for the same feed was throttled, so the
    feed was fetched once (1 throttled of 2)
```

**Mutation results, and one of them is the reason the gate is shaped this way:**

| Mutant | Result |
|---|---|
| `runByID` → bare `run()` | **5 killed**, incl. both foreign-job assertions |
| claim disabled inside `fetchAndPersistFeed` | 3 killed (all-throttled, zero-fetch, concurrent) |
| kick takes the `scheduled` source | 1 killed in `gate-refresh-read` (AC 15's `lastPolledAt`) |

**The `runByID` mutant is the finding worth keeping.** Under it the latency
assertion STILL PASSED at 23ms, because the trigger is fire-and-forget — so a
gate that only measured "the kick returns fast" would have shipped a Refresh tap
that runs an uncapped poll cycle inside a user request. Only the seeded-job
assertion catches it. That is why AC 14 is gated on a foreign job's survival
rather than on timing.

#### The three exposed gates, reconciled

`gate-dot` and `gate-density` pass **unchanged** — the risk table was right that
`gate-density:156` is a comment about an already-removed progress bar.

**`gate-refresh-read` — assertion corrected, not loosened.** Its blanket "these
feed docs are byte-identical afterwards" was an exact statement of AC 11 only
while Refresh fetched nothing ever. AC 11's actual words are "no external feed
fetch **in that path**", and the kick fetches *off* that path, so the blanket
form now conflates "in the read's path" with "at any point in this run". What
replaced it has more teeth, not less: exactly ONE kick per tap (the old form
could not tell one kick from none), `lastPolledAt` byte-unchanged (AC 15 — a kick
taking the `scheduled` source would corrupt the cron-liveness signal, and this
catches it), and the pre-existing sub-second median at a 30-feed scope, which no
synchronous fetch of 30 feeds could ever meet. **The AC 11 budget still passes at
249ms median**, which is the real proof that Step 5's constraint held and the
read's toast was not tied to the kick.

**`gate-mark-all` — expectation corrected.** It waited for the literal "Up to
date" against a feed seeded at a `.invalid` domain, which passed only because the
tap never fetched. Now that it does, the honest outcome is `failed`. It asserts
"Could not reach some feeds", which also proves the outcome flows end to end
(job → `refresh-outcomes` → probe → consume-once → UI). Its old `assert(true, …)`
was a tautology recording a pass regardless; both halves are real assertions now.

**`gate-refresh` — a latent vacuous assertion found and closed.** It asserted
`Boolean(feedAfter.lastManualRefreshAt)`, which passes the moment that feed has
*ever* been refreshed by any earlier run. Phase 3 made that reachable: a
claim-throttled refresh returns 200/ok while doing no work, so the truthiness
form would have gone green on a refresh that never happened. It now compares
against the prior value and asserts `outcome === 'ok'`. Proven by mutation —
holding a claim and dropping the cleanup fails both, where the old assertion
passed. The gate also clears `feedFetchClaims` in its preamble, the same fixture
hygiene it already applies to `manualRefreshLimits`.

```
$ pnpm typecheck                     → exit 0
$ pnpm test                          → 24 files, 359 tests, all pass
$ node scripts/gate-kick-refresh.mjs → all assertions passed (23)
$ node scripts/gate-refresh.mjs      → all assertions passed
$ node scripts/gate-refresh-read.mjs → 0 failures (AC 11 median 249ms)
$ node scripts/gate-dot.mjs          → 0 failures
$ node scripts/gate-mark-all.mjs     → all assertions passed
$ node scripts/gate-density.mjs      → all assertions passed
```

### 2026-07-30 — Step 4's reclaim path and the reference-scope measurement

**The reclaim is proven, and it is design question 2's whole justification.** A
`scopeRefresh` job seeded at `processing: true` with `updatedAt` six minutes back
(one minute past `STALE_AFTER_MS`) is reclaimed on an ordinary cron `/run` hit,
**runs to completion**, and its user's stuck `refresh-outcomes` row reaches a
terminal state. Seeded rather than genuinely killed: a real container death is an
ops action, and what needed proving is the reclaim's behaviour, not the kill.

```
ok: a wedged scopeRefresh job is reclaimed rather than left processing forever (completed)
ok: the reclaimed job's outcome row reaches a terminal state rather than sitting at pending (ok)
```

**Mutation — dropping `'scopeRefresh'` from `RECLAIMABLE_TASK_SLUGS` kills both,
and the failure text is the defect stated plainly:** `still processing after 30s`
and `still pending`. That is exactly the outcome the age-based sweep would have
left behind (minus the row), and it is why the heartbeat route was chosen.

**The four outcomes, and where each is proven** — they are NOT all observable in
one place, which a final sweep would have hidden:

| Outcome | Proven by |
|---|---|
| `pending` | asserted at enqueue; **transient**, gone once the job settles |
| `ok` | the first kick |
| `all-throttled` | the second user's kick inside the claim window |
| `failed` | `gate-mark-all`'s `.invalid` fixture, driven through to the rendered string |

A first draft of this assertion swept all rows at the end and failed, reporting
`pending` missing. The naive fix would have been to drop `pending` from the
check; the right one was to assert it where it actually exists.

**Reference-scope measurement (Step 3's open item).** 30 feeds, concurrency 4:

```
enqueue returned in 13ms
30-feed scope reached terminal 'failed' in 1448ms (1.4s)
acceleration window is 90s — INSIDE it
```

**Read this number for what it is.** The feeds were seeded at unreachable hosts
deliberately — pointing 30 concurrent fetches at real publishers to time our own
job would be rude and would measure their servers instead of ours. So 1.4s is the
job's **orchestration** cost (queueing, a claim insert per feed, the worker pool,
the per-feed persist, the outcome write), and it establishes that the bound of 4
adds no meaningful overhead of its own. Real-world wall clock is dominated by
network plus `feedFetcher`'s 2s per-host spacing, and will be larger. It stays
inside the 90s window comfortably unless a scope concentrates many feeds on one
host, which is the case the spacing serialises. **A real-world number has to come
from a production observation, and is not claimed here.**

**Still open, and both need a browser:** AC 19's 5-second budget measured by wall
clock from job completion to the outcome being visible, and the attended
walkthrough. `gate-mark-all` proves the outcome reaches the rendered string, but
not the 5s bound.

### 2026-07-30 — review round 1 (escalated tier): 6 blocking, all fixed

Two were proven live against the running dev server by the reviewer, and both
were real defects rather than review opinion.

**B1 — cross-tenant authorization bypass (the serious one).** The kick endpoint
authorizes correctly, but it was never the only way to create the job.
`payload-jobs` carried Payload's default access — any authenticated user — so
`POST /api/payload-jobs` with `{taskSlug:'scopeRefresh', input:{userId:<victim>}}`
followed by a `/run` hit drove fetches across the victim's entire subscription
scope and overwrote their `refresh-outcomes` row, which their UI then displayed.
`GET /api/payload-jobs` also returned the whole table, exposing every user's job
input and output. **This diff created the exposure**: `scopeRefresh` is the first
task in the repo to take a bare principal from job input, where `importOpml`
takes an `importId` and resolves the owner from the stored doc.
Fixed by locking the collection in `jobsCollectionOverrides`
(`create`/`update`/`delete` false, `read` admin-only). Nothing legitimate
regresses — every internal caller goes through the Local API with
`overrideAccess: true`. Verified against the fixed build: forge `403`, read `403`.

**B2 — every tap after the first reported the PREVIOUS kick's outcome.**
Deterministic, not a race, and my own design error. The outcome row is permanent,
so the prior terminal value sits in client state; flipping a bare `awaitingKick`
boolean to true re-fired the effect against it and consumed it within
milliseconds. The user saw the old result, never saw "Checking…", and the real
outcome was discarded. Fixed by carrying `outcomeJobId` on the probe response and
consuming only the outcome whose job id matches the one this tap's kick returned.

**B3 — the diff broke `gate-manage-feeds.mjs` and it was never run.** Its
`waitForResponse` for `/app-feeds/:id/refresh` hung 30s and threw, crashing the
gate and leaving everything after it (panel refresh, unsubscribe, the in-reader
manage view) unexercised. A fourth exposed gate my survey missed. Now expects the
kick **and asserts its scope** — a kick that dropped the feed id would refresh
the whole subscription list from a menu item that says "refresh this feed".

**B4 — a hand-written status union**, in the one place the codebase had already
written a docblock warning about it, naming this exact phase as the drift
scenario. Replaced with the derived type.

**B5 — missing tests**, all node-expressible. Added: the `scopeRefresh` handler's
heartbeat (the property `jobTasks.test.ts` already asserts for the other two
`RECLAIMABLE_TASK_SLUGS` members — the newest member was the only one unproven)
plus its throw path; **AC 18's concurrency bound, which had no verification at
all** — wall-clock cannot measure max-in-flight, so it needed a unit test
counting entries and exits at the call boundary; and `feedsInScope`, including
the `__ungrouped__` sentinel and the not-subscribed guard.

**B6 — `writeRefreshOutcome`'s find-then-create raced on a unique key.** Two
concurrent first-ever kicks both created; the loser returned a 400 the client
showed as "Could not start a refresh" while its job ran anyway. Now catches the
collision and falls through to an update.

**Also fixed (advisory, but the same failure class):** `feedClaim`'s bare `catch`
treated ANY insert failure as "someone else holds the claim", so a transient
Mongo blip would make an entire poll cycle report every feed throttled — fetching
nothing, recording no failure, touching no bookkeeping, and logging it as normal.
Now only duplicate-key (11000) means throttled; anything else throws.

**Mutation results for the fixes:**

| Mutant | Killed by |
|---|---|
| drop the job-id match in the consume-once effect | `gate-mark-all`'s new second-tap assertion, reporting the leftover "Could not reach some feeds" against its own `all-throttled` |
| remove the concurrency bound | AC 18's peak-in-flight assertion |
| treat `__ungrouped__` as an ordinary folder id | the sentinel test |
| drop the not-subscribed guard | the out-of-scope backstop test |

```
$ pnpm typecheck              → exit 0
$ pnpm test                   → 26 files, 371 tests, all pass
$ gate-kick-refresh           → all assertions passed
$ gate-manage-feeds           → all assertions passed (previously CRASHED)
$ gate-refresh-read           → 0 failures
$ gate-refresh                → all assertions passed
$ gate-mark-all               → all assertions passed, incl. the new second-tap case
```

### 2026-07-30 — review round 2: 5 of 6 confirmed, and my B2 fix was worse than the bug

Round 2 re-ran the bypass live and confirmed **B1, B3, B4, B5, B6 genuinely fixed**
(every REST verb on `payload-jobs` now 403s for a non-admin; six concurrent
first-ever kicks all returned 200 with exactly one row). It also mutation-tested
the new tests rather than reading them.

**But it found that B2's fix traded a wrong answer for a reachable HANG.** Matching
on job id stopped a tap reporting the previous tap's result — and introduced a
worse failure: the outcome row is one-per-user, so two concurrent kicks share it,
and whichever job finished first wrote its terminal only for the slower sibling to
overwrite it. A client waiting on the loser's id then never matched and sat on
"Checking…" **indefinitely**. Reachable by ordinary double-tapping, because the
Refresh button re-enables after the sub-second read, well before the kick finishes.
The old boolean did not hang here — it consumed the first terminal, wrongly but not
stuck. **Proven live, and my own first attempt at a fix did not close it:**

```
concurrent kicks -> A=…96bd B=…96bb
the awaited job reached terminal: NEVER — client would hang
```

Fixed at the cause, in three parts:

1. **Ownership on the terminal write** (`scopeRefresh.ts`). A terminal may only be
   written by the job that currently owns the row; ownership is taken by the
   `pending` write at enqueue, so the LATEST kick owns it — which is the one a
   client is waiting on. An older sibling finishing later simply does not write.
   Its work is not wasted: the items it fetched are already persisted, only its
   report is dropped. Re-measured: `STABLE — no sibling clobber`.
2. **Reuse an in-flight kick** (`readPendingKick`, used by the endpoint). A second
   tap while the first is genuinely still running returns the first job's id
   instead of stacking a second job. The subtle half is the STALE pending row —
   `deleteJobOnComplete` removes a job on success, so a `pending` outcome with no
   job behind it means the writer died, and treating that as outstanding would
   block the user's refreshes forever. That case is tested and mutation-tested.
3. **A floor under the client's wait** (`KICK_WAIT_CEILING_MS`). Reuse narrows the
   race but two requests can still pass the check simultaneously, so the wait is
   bounded just past the acceleration window. Past it the indicator CLEARS rather
   than inventing a result that cannot be attributed to this tap — silence beats a
   spinner that never resolves.

Four more mutants killed: dropping the ownership guard, guarding `pending` writes
too (which would freeze ownership on the first kick of a session forever), and the
two `readPendingKick` staleness cases.

```
$ pnpm typecheck        → exit 0
$ pnpm test             → 27 files, 379 tests, all pass
$ gate-kick-refresh     → all assertions passed
$ gate-mark-all         → all assertions passed
$ gate-manage-feeds     → all assertions passed
$ gate-refresh-read     → 0 failures
```

### 2026-07-30 — review round 3: APPROVED, and both advisories actioned

Round 3 reproduced the concurrent-tap scenario live across several interleavings
and confirmed the hang is fixed at the write site, not papered over: an ordinary
double-tap (250ms and 1.5s apart) reuses one job, and simultaneous taps enqueue
two but the terminal is written once by the owner and **never flips**. It
mutation-tested the new assertions itself, killing four.

**Both advisories were actioned rather than carried**, because the first is the
same failure class as the bug this phase's rework fixed:

**A permanent, silent wedge.** `readPendingKick` checked only `completedAt`, but a
permanently failed job is `{hasError: true, processing: false, completedAt: null}`.
Payload's runner skips `hasError` jobs and `reclaimStalePollJobs` only touches
`processing: true`, so **nothing in the system ever resolves it** — every future
kick reused the dead id and the user silently never refreshed again. Demonstrated
live by the reviewer, including that a cron `/run` does not rescue it. Rare (it
takes a job failure *plus* the handler's `failed` write also failing), but rarity
is the wrong bar when the consequence is a permanently un-refreshable account, and
the fix is one clause.

**Reuse silently narrowed the scope.** Confirmed live: a single-feed kick in
flight, then an all-feeds tap 1.2s later, returned `reused: true` on the narrow
job and the other feeds were never fetched — the user asked for more and got less,
with a success report. Now reuse requires the in-flight kick's scope to be at
least as wide as the request.

Two more mutants killed: dropping the `hasError` clause, and reusing regardless of
scope width.

```
$ pnpm typecheck        → exit 0
$ pnpm test             → 27 files, 383 tests, all pass
$ gate-kick-refresh     → all assertions passed
$ gate-mark-all         → all assertions passed
$ gate-manage-feeds     → all assertions passed
$ gate-refresh          → all assertions passed
```

**Known residual, bounded and deliberate.** Sub-50ms simultaneous taps can leave
the client waiting on the non-owner's id, because the two `pending` writes race
each other while `awaitingJobId` is set by whichever HTTP response resolves last —
which need not be the same job. The ownership guard's read-then-update is likewise
non-atomic across a millisecond window. Both end the same way: the client waits
out `KICK_WAIT_CEILING_MS` and the indicator clears to silence rather than showing
a result it cannot attribute. Feeds still refresh; only the report is lost.

**Carried, not fixed:** `ManageFeedsPanel.tsx:195` still calls the blocking
`refreshFeedNow` with its own `Refreshing…` state. AC 20 names only two entry
points so this is outside its letter, but its stated purpose — "the UI does not
ship two contradictory refresh models" — is not fully met while the panel differs
from the sidebar. Also: the kick path writes no `manualRefreshLimits` row, so the
primary refresh path now has no per-user rate limit. Both are follow-ups.

## Review log

- 2026-07-27 — re-derived against the post-redesign spec (rounds 5-7). Gate labels renumbered from
  the pre-redesign 1-36 scheme to 1-31; the outcome channel re-pointed from the deleted
  incremental endpoint to the probe's conditional slot; the 3s/90s acceleration reassigned to
  Phase 2 as its owner with this phase only triggering it; AC 19's 5-second budget and its
  post-window fallback added; the Step 5 gate stripped of budgets that belong to Phase 2's ACs.
- 2026-07-30 — just-in-time review round 1 — **NOT APPROVED, 5 blocking / 3 advisory.** Status
  stays `in-review`. Phase 2's two dependency surfaces verified genuinely built. Blocking: Step 5
  describes work Phase 2 already did; the gate-impact survey is wrong on one gate and misses two;
  `gate-mark-all` breaks under real fetch semantics with no specified outcome mapping; the atomic
  claim's placement in the call graph is undecided and one reading makes Step 3's own gate
  unsatisfiable; design question 2 is stated as closed against the spec's own text.
- 2026-07-30 — round 2 — **NOT APPROVED, 5 blocking / 4 advisory.** B1 and B3 resolved; B2, B4
  and B5 judged *incompletely* resolved, which is the round's real value — each decision was
  right but its follow-through was missing. **B4:** the claim's placement was decided but
  `fetchAndPersistFeed` had no way to *report* a denied claim, and none of its three callers'
  handling was specified — `runPollCycle` would have silently misfiled a throttled feed as
  fetched or failed. **B5:** the heartbeat choice stands, but its stated justification was
  falsified by the repo's own constants — the 60s claim TTL expires long before the 5-minute
  `STALE_AFTER_MS`, so a reclaimed re-run re-fetches the whole scope rather than skipping claimed
  feeds. **B2:** the constraint protecting `gate-refresh-read.mjs` named `disabled`, but that gate
  actually measures the sonner toast's `data-type`. Plus two new: no aggregation rule for a
  multi-feed scope against a single-select status field, and a spec Constraints bullet still
  demanding a dedicated queue. A third surfaced while actioning them — the upserted
  `refresh-outcomes` row is permanent, so a terminal outcome would replay on every probe forever;
  Step 4 now gives the client ownership of outstandingness and gates it. All actioned; the two
  spec corrections are mechanism-level and do not reopen the spec (AC 14 already permitted
  `runByID`).
- 2026-07-30 — round 3 (narrow verification of round 2's fixes) — **NOT APPROVED, 4 blocking / 3
  advisory.** Findings 1, 2, 3 and the Constraints correction verified genuinely resolved —
  including an independent enumeration confirming `fetchAndPersistFeed` has exactly two existing
  callers, and confirmation that leaving `nextDueAt` untouched on a throttled feed does NOT
  hot-loop (a 15-minute cron cadence against a 60s claim TTL). Blocking, all text-level: **the
  round-2 "consume once" stance said consuming the outcome also stops the acceleration, which
  contradicts the spec's deliberate "the window runs its full 90 seconds regardless of outcome"**
  — an error introduced by the round-2 fix itself; the Risks table still asserted the debunked
  `disabled` mechanism a few dozen lines from Step 5's correction of it; Step 5's toast
  prohibition covered only `pending` and not the terminal outcome, which can land inside the very
  window `gate-refresh-read` measures and produce a falsely FAST pass; and two further spec
  locations still described the ruled-out dedicated queue. All four fixed, plus advisories on
  where the heartbeat is wired and on the consume-once tracking needing new state in `reader.tsx`
  rather than a change to Phase 2's shipped hook.
- 2026-07-30 — round 4 (narrow verification of round 3's fixes) — **APPROVED, 0 blocking /
  0 advisory.** All four round-3 fixes verified present and correct with no surviving
  contradiction in either document, checked against the shipped code rather than the text:
  `resetProbeAcceleration()` exists as a test-only seam and nothing in the plan implies calling it
  from the consume-once logic; `gate-refresh-read.mjs:269`'s `sleep(3600)` confirms the "~3.6s
  apart" figure the toast prohibition reasons from; the heartbeat instruction matches
  `jobTasks.ts:42-56`'s `createJobHeartbeat` pattern for `importOpml`; and `fetchAndPersistFeed`
  independently re-confirmed to have exactly two callers. Status set to `approved`.
- 2026-07-30 — code review round 1 (escalated tier) — **6 blocking / several advisory.** Two proven
  live against the dev server: a cross-tenant authorization bypass (`payload-jobs` carried Payload's
  default any-authenticated-user access, so a forged job with another user's id drove fetches across
  their whole scope), and a deterministic bug where every tap after the first reported the previous
  kick's outcome. Plus a gate the diff broke and never ran, a hand-written union where a docblock had
  already warned against one, a unique-key race, and missing tests including AC 18's bound, which had
  no verification at all. All actioned.
- 2026-07-30 — round 2 — **1 blocking.** Five confirmed fixed by live re-testing. The sixth: the
  round-1 fix for the stale-outcome bug traded a wrong answer for a reachable HANG — two concurrent
  kicks share one outcome row, the slower sibling clobbered the winner's terminal, and a client
  waiting on the loser sat on "Checking…" indefinitely. Reworked at the cause (ownership on the
  terminal write) plus in-flight reuse and a bounded client wait.
- 2026-07-30 — round 3 (narrow) — **APPROVED, 0 blocking / 2 advisory, both actioned.** Reproduced
  the concurrent scenario across several interleavings and confirmed the terminal is written once and
  never flips. Advisory 1 was a permanent silent wedge (`hasError` jobs are never resolved by anything,
  so a stale `pending` row made every future kick reuse a dead id) — actioned, being the same failure
  class as the bug the rework fixed. Advisory 2, reuse silently narrowing a requested scope, also
  actioned. Final: 383 tests, four gates green, twelve mutants killed across the phase.
