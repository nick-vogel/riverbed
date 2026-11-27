---
title: Phase 2 — crawl-complete signal for the scheduled poll cycle
status: approved
spec: ../../specs/riverbed-feed-add-and-crawl-signal.md
jira: RVBD-80
phase: 2
created: 2026-08-21
updated: 2026-08-23
---

# Phase 2 — crawl-complete signal for the scheduled poll cycle

The reader's new-items dot (`data-testid="new-items-dot"` in `ReaderActionBar.tsx`, driven by
`probeNewItems`) is a live "is anything newer than my cursor" query and nothing more. During a
scheduled poll cycle it lights the instant the FIRST feed persists an item, and it can re-light
repeatedly as later feeds land. It should be one event: "the crawl finished and it found things".

The fix mirrors the `RefreshOutcomes` pattern the manual Refresh path already has. A durable
server-side record marks the cycle `pending`, every item the cycle persists is tagged with that
cycle's job id, and while the record is `pending` and its job is LIVE the probe excludes exactly
that tagged set and nothing else. The cycle's own arrivals therefore raise the dot once, at cycle
end, and every other path stays untouched.

Three shapes were tried and rejected during spec review. They are recorded here because each one
looks correct until you check it:

- **A blanket `hasNew: false` while pending.** `nextProbeState`'s no-lower rule protects only a
  SUPERSEDED answer; a current-cursor false DOES lower the dot. So this hides an already-raised dot
  for a whole cycle and re-raises it at cycle end, which is a new flicker at cron cadence, the
  exact failure US-6 exists to remove. AC 10a pins this.
- **A `createdAt < startedAt` time bound.** Source-blind. A manual Refresh kick landing mid-cycle
  persists items after `startedAt`, so its arrivals sit suppressed for the rest of the cycle, and a
  successful kick's outcome toast is SILENT, so the dot is its only success signal. AC 12 pins this.
- **Tagging without threading.** Adding the field and the exclusion clause but never threading the
  job id down the persist path leaves every item untagged. Mongo's `$ne` matches an absent field, so
  the dot lights per feed exactly as today, US-6 entirely unfixed, and every read-side AC still
  green because they all seed the tag by hand. AC 9a pins this, and it is the single most important
  test in this phase.

## AC ledger

- **Closes:** AC 9, 9a, 10, 10a, 11, 12, 13
- **Closed before this phase:** AC 1-8 (phase 1)
- **Open after this phase:** AC 14-19 (phase 3)

## Design questions from the spec

One, and it is answered in the overview: **no Playwright gate is written for the mid-crawl
suppression.** A browser gate would need a multi-feed staggered fixture plus a way to hold a cycle
`pending`, and would cost suite minutes for a behaviour fully pinned at unit level by Steps 4, 6
and 7. AC 13's existing `gate-dot.mjs` continues to guard the unsuppressed path, which is what
proves suppression bites ONLY during a live cycle.

## Steps

### Step 1 — The `poll-outcomes` collection, registered and typed  **[claude]**

**Output:** `MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm generate:types` produces a
`PollOutcome` interface carrying `status`, `jobId`, `startedAt` and all seven counts, and
`pnpm typecheck` passes.

Create `src/collections/PollOutcomes.ts`, slug `poll-outcomes`. The slug is free: the spec's
collision grep found one hit, a prose comment in `src/lib/feedFetcher.test.ts`.

It is the `RefreshOutcomes` mirror MINUS the `user` relationship. The cycle is system-wide, so
there is no tenancy dimension and no owner to force. Fields per FR-D2:

| Field | Type | Notes |
|---|---|---|
| `status` | select `pending` / `ok` / `failed`, required | |
| `jobId` | text | The `payload-jobs` id. It is the AC 11 liveness handle AND the key FR-B4's item exclusion matches against. A string, not a relationship: the job row is deleted on completion. |
| `startedAt` | date, **required** | Stamped by the `pending` write. It is the operator record of when this cycle began, and it needs its own field because the singleton is UPSERTED: `createdAt` is the first-ever cycle's date forever, and `updatedAt` moves on the terminal write too. Since round 3 it is NOT the suppression mechanism. |
| `due`, `fetched`, `notModified`, `failed`, `throttled`, `rateLimited`, `newItems` | number, **optional** | Written on the terminal write only. |

The counts are deliberately OPTIONAL, unlike `startedAt`, and the reasoning must survive into the
collection's own comment: `required` cannot fit the two-phase lifecycle. The `pending` write happens
before the cycle runs, when no counts exist, and stamping zeros there would make an unfinished cycle
read as a finished-empty one. Absent counts on a `pending` row, or on a thrown-`failed` row, are
meaningful. What `required` would have enforced for the terminal write, **Step 6's test enforces
instead**, by equality against the returned summary.

Access, per FR-S2: all four rules `() => false`. It carries no user data, but a reader-writable
"the crawl finished" would let a client silence or force everyone's dot. `timestamps: true`;
`updatedAt` is the "cycle last finished at" answer. `admin.group: 'Riverbed'`.

⚠ **Admin descriptions carry no em-dashes.**

Register it in `src/payload.config.ts` next to `RefreshOutcomes`, then run
`pnpm generate:importmap`.

**Files touched:** `src/collections/PollOutcomes.ts` (new), `src/payload.config.ts`,
`src/payload-types.ts` (generated), `src/importMap.js` (generated).

### Step 2 — `items.createdByJob`  **[claude]**

**Output:** `Item['createdByJob']` is present in the regenerated `src/payload-types.ts`, and
`pnpm typecheck` passes.

Add a text field `createdByJob` to `src/collections/Items.ts`, per FR-D4. **Optional and
unindexed**, and both choices need their reason in the field's own admin description:

- No index, because FR-B4's `not_equals` is a residual clause on a query already bounded by the feed
  scope and the `createdAt` range at `limit: 1`.
- No backfill, because Mongo's `$ne` matches documents where the field is ABSENT, so every
  pre-existing item in the live database is already correctly "not this cycle's".

Paths that set it: the scheduled `pollFeeds` job, and the `scopeRefresh` job. Paths that
deliberately do not: the `addFeed` job (FR-B1), the OPML import,
`src/app/app-feeds.$id.refresh.ts` (which calls `fetchAndPersistFeed(..., 'manual')` with no job in
scope), and direct fixture seeding.

**Files touched:** `src/collections/Items.ts`, `src/payload-types.ts` (generated).

### Step 3 — Thread the job id down both persist paths  **[claude]**

**Output:** `pnpm typecheck` passes with the three widened signatures, and AC 12's twelve-file
vitest command still passes unchanged.

Per FR-B3, widen three signatures by an OPTIONAL job-id parameter, and thread it:

- `fetchAndPersistFeed(payload, feed, source, createdByJob?)` in `src/lib/pollFeeds.ts`. When the
  parameter is set, spread `createdByJob` into the `payload.create({ collection: 'items', ... })`
  data. When it is not set, write no such key at all: an absent field is what makes every other path
  correctly unsuppressed.
- `runPollCycle(payload, jobId?)` in `src/lib/pollFeeds.ts`, handing it to `fetchAndPersistFeed`.
- `runScopeRefresh(payload, input, jobId?)` in `src/lib/scopeRefresh.ts`, handing it to its own
  `fetchAndPersistFeed` call inside the worker pool.
- `pollFeedsHandler` passes `String(job.id)`; `scopeRefreshHandler` passes `String(job.id)` (it
  already holds `job` for `writeRefreshOutcome`).

Optional rather than required, so the other `fetchAndPersistFeed` callers
(`app-feeds.$id.refresh.ts`, and the tests) compile untouched.

The manual path's tag is **observably inert** for FR-B4, and the comment on the `runScopeRefresh`
parameter should say so: FR-B4 treats tagged-with-any-other-job and untagged identically, so the tag
exists as provenance. AC 12's guarantee would hold even for an untagged manual item.

**Files touched:** `src/lib/pollFeeds.ts`, `src/lib/scopeRefresh.ts`, `src/lib/jobTasks.ts`.

### Step 4 — AC 9a: prove the write half, in all three directions  **[claude]**

**Output:** `npx vitest run src/lib/jobProvenance.test.ts src/lib/feedActions.test.ts` passes,
and the mutation control below fails as required.

This is the step that stops the whole mechanism from being a no-op. Every other AC in this phase
seeds `createdByJob` by hand; an implementation with the field and the exclusion clause but no
threading would leave every item untagged and every one of those ACs still green.

The assertion tier is a **call-argument assertion on a recording `create` stub**, not a read-back.
The existing pollFeeds harness (`mkPayload` in `src/lib/pollFeedsThrottle.test.ts`) stubs `create`
as `async () => ({ id: 'x' })`: it discards its arguments and stores nothing, so "read the persisted
doc back" is not executable there, and inventing a Mongo-backed integration harness this repo does
not have would be a much larger change than the defect warrants.

Create `src/lib/jobProvenance.test.ts` with its own harness modelled on `mkPayload` but recording
every `create` call's arguments. **Do not extract `mkPayload` into a shared helper**: four other
pollFeeds test files share that file, and the churn buys nothing here.

Three assertions:

1. **Scheduled.** Drive `runPollCycle(payload, 'job-cycle-1')` through the recording harness and
   assert that EVERY `items` create the cycle issued carried `createdByJob === 'job-cycle-1'`. No
   hand-seeded tag anywhere in the test.
2. **Manual.** The same shape through `runScopeRefresh(payload, input, 'job-kick-1')`: the recorded
   `items` creates carried `'job-kick-1'`.
3. **Untagged by design.** Extend the EXISTING "seeds one item row per feed entry the post limit
   allows" test in `src/lib/feedActions.test.ts` to assert that the `items` creates it records
   carry NO `createdByJob` key. That test already drives the real `addFeedForUser` through a
   `counting` stand-in whose `create` pushes `data` into `createdItems` whenever
   `collection === 'items'`, so the new assertion sits one line under the existing
   `expect(createdItems).toHaveLength(2)` and reads the recorded objects directly: no recorded
   create satisfies `'createdByJob' in data`. This verifies FR-B1's deliberate decision rather than
   assuming it: a just-added feed's seed items are exactly what the user is waiting to see, and
   must raise the dot even when a scheduled cycle is mid-flight.

   **Not `src/lib/jobTasksAddFeed.test.ts`**, which is where the overview's "One AC that spans a
   file boundary" note placed this assertion. Verified at plan-review time by reading both files:
   that file mocks `addFeedForUser` wholesale
   (`addFeedForUser: vi.fn(async () => ({ ok: true, ... }))`), so the `payload.create` calls that
   actually seed items never execute inside it, and its `mkPayload` stand-in implements `logger`,
   `findByID` and `update` with no `create` at all. The assertion there is therefore either not
   executable or vacuously true against zero creates. The overview's AC-boundary point is unchanged
   and still holds (phase 2 owns AC 9a, and phase 1 must not write the assertion early against a
   field that does not exist); only the host file moves.

⚠ **Mutation control, mandatory.** Delete the `createdByJob` argument from `fetchAndPersistFeed`'s
`payload.create` data and require assertions 1 and 2 to fail. Copy the file before mutating it:
reverting with `git checkout` takes the uncommitted work with it.

**Files touched:** `src/lib/jobProvenance.test.ts` (new), `src/lib/feedActions.test.ts`.
`feedActions.test.ts` is also the eleventh file in AC 12's regression command, so Step 8 re-runs it
a second time with no extra list to maintain.

### Step 5 — `writePollOutcome`, the singleton upsert  **[claude]**

**Output:** `npx vitest run src/lib/pollOutcome.test.ts` passes, covering create, update and the
duplicate-race fallback.

Create `src/lib/pollOutcome.ts` exporting `writePollOutcome(payload, data)`, following
`writeRefreshOutcome`'s established shape in `src/lib/scopeRefresh.ts` INCLUDING its ownership
guard. The guard is per-user there because the refresh row is one-per-user; here the single
system-wide row is shared across CYCLES instead, so the same clobber is available along a different
axis:

- find the single existing row, `limit: 1`, `depth: 0`, `overrideAccess: true`;
- drop a terminal write that does not own the row: a non-`pending` write carrying a `jobId` is
  discarded silently when the row's own `jobId` is present and differs. `pending` writes skip the
  check, because that write IS the ownership transfer;
- update it if it exists;
- otherwise create, catching a duplicate-key collision and falling through to an update, because
  find-then-create is a race and the loser's error would otherwise surface as a failed job. The
  same ownership check applies again on that fallback, since the winner's row can belong to another
  cycle.

The guard is not optional: this step originally assumed one writer, and that premise is false. A
zombie invocation of an earlier cycle can still be mid-flight when a new cycle stamps `pending`, and
the caller's own `stillOwnsTheClaim` fails open when its `payload-jobs` row is already deleted
(`deleteJobOnComplete` defaults true, so that is the routine case). The zombie's stale terminal
would then land on the live cycle's row and reintroduce the flicker this phase removes. Full account
in the Execution log, under the "review-code round 1 fix" heading for `writePollOutcome`.

Upsert, never append. Growth is bounded at one row.

Also export `readPollOutcome(payload)` returning `{ status, jobId } | null`, selecting only those
two fields at `depth: 0`, `limit: 1`. Step 7 consumes it.

**Files touched:** `src/lib/pollOutcome.ts` (new), `src/lib/pollOutcome.test.ts` (new).

### Step 6 — `pollFeedsHandler` writes `pending`, then the terminal  **[claude]**

**Output:** `npx vitest run src/lib/jobTasksPollOutcome.test.ts src/lib/jobTasks.test.ts` passes,
including the counts-equality assertion, terminal-on-throw, both directions of the ownership check
and its deleted-row branch, with every pre-existing assertion in `jobTasks.test.ts` unchanged.

Rewrite `pollFeedsHandler` in `src/lib/jobTasks.ts` on `scopeRefreshHandler`'s exact pattern, per
FR-B3:

1. Before `runPollCycle`, write `{ status: 'pending', jobId: String(job.id), startedAt: new Date().toISOString() }`.
2. `const summary = await runPollCycle(req.payload, String(job.id))`, using the SAME id. That is
   what stops the exclusion key and the tag key from diverging.
3. After it resolves, write `{ status: 'ok', jobId, ...summary }`, subject to the ownership check
   below. "Resolved" means every due feed reached one of its five outcomes (fetched, 304, failed,
   claim-throttled, rate-limited) AND the favicon passes at the end of `runPollCycle` have run. A
   cycle with per-feed failures is still a completed cycle; the counts carry the detail.
4. On a throw: log, write `{ status: 'failed', jobId }` with **no counts** under the SAME ownership
   check, and rethrow. Absent is the honest answer when no summary exists.

#### The terminal write is ownership-checked, because ANY JOB CAN BE EXECUTED TWICE

`PROCESSING_LEASE_MS`'s docblock in `src/lib/pollJobRecovery.ts` quantifies the live route:
`sendHeartbeat` extends the lease only for rows whose `processingUntil` still exceeds
`now + safetyBuffer`, and it swallows a failed write, so a run of consecutive FAILED beats loses the
lease while the process is still running and the next `/run` selects a job that is still executing.
Both copies then carry the same `job.id`. Unguarded, the first copy to finish flips the singleton to
`ok` while the second is still persisting items tagged with that same id, which un-suppresses the
dot mid-cycle: exactly the flicker this phase exists to remove, for that cycle. `addFeedHandler` in
this same file already guards the same class of risk with `if (doc.status === 'done') return`, and
its comment is the canonical statement of the premise. This step is the analogous guard, not a new
argument.

The mechanism is Payload's own claim token, not a lock this repo would have to build. The runner
mints one `processingToken` per claim (`uuid()` in
`payload/dist/queues/operations/runJobs/index.js`) and stamps it on every row that claim covers;
`getUpdateJobFunction` in the same package reads `job.processingToken` straight off the handler's
job object, so the token this invocation was claimed under is already in hand. Verified at
plan-review time by reading both files on `4.0.0-canary.27`. Before EITHER terminal write, the check
runs, and it is CONDITIONAL on the handler's own `job.processingToken`. The order matters:

1. `job.processingToken` is ABSENT: **no read happens at all.** Write the terminal directly. There
   is no token to compare a row against, so the read would buy nothing, and skipping it is also what
   keeps the existing `jobTasks.test.ts` stand-in viable below.
2. `job.processingToken` is PRESENT: read the row with
   `payload.findByID({ collection: 'payload-jobs', id: job.id, overrideAccess: true, depth: 0, disableErrors: true })`
   and branch on what comes back.
   - `null` (the row is gone): write the terminal.
   - a row whose own `processingToken` is absent, or EQUALS `job.processingToken`: write the
     terminal. This invocation still owns the claim.
   - a row whose own `processingToken` is present and DIFFERS: another runner has re-claimed this
     row, so this invocation is the zombie. It writes no terminal status at all. It still returns
     its summary, or still rethrows, and the owning invocation writes the terminal when it finishes.

**`disableErrors: true` is load-bearing, and the missing row is the ROUTINE case, not an edge.**
Payload's `findByID` THROWS on a document that does not exist unless errors are disabled:
`node_modules/payload/dist/collections/operations/findByID.js` reads
`if (!docWithLocales && !args.data) { if (!disableErrors) { throw new NotFound(req.t) } return null }`.
And the missing row is exactly what the guard's own scenario produces. `deleteJobOnComplete`
defaults to true, which `RefreshOutcomes.ts`'s 2026-07-27 incident note already records, so when the
OWNER copy of a double-fired job finishes normally, its `payload-jobs` row is deleted, and the
zombie's read then lands on nothing. Without the flag, that read throws INSIDE this handler's own
`try`, and the throw path in item 4 above then writes `{ status: 'failed', jobId }` for a cycle that
actually succeeded, purely because its row had been cleaned up first. That is a worse defect than
the one the guard removes.

A `try/catch` around the read would also work, but it would have to nest inside the cycle-failure
catch and prove it swallows only the not-found case, and a reader has to hold two catches apart.
`disableErrors: true` turns "row is gone" into a `null` return that the branch list above handles as
data, so **no second catch exists to confuse with the cycle-failure one**. Step 7's probe reads the
same collection with a `try/catch` instead, and correctly so: that function has no surrounding
cycle-failure catch for a swallowed throw to collide with.

**Fail-open is deliberate.** A false SKIP leaves the singleton `pending` against a jobId whose row
is eventually deleted, and Step 7's liveness guard would then be the only thing between the user and
a permanently suppressed dot. A false WRITE costs one premature un-suppression. The write is the
cheaper failure, so anything short of a positive token mismatch writes: an absent
`job.processingToken`, a `null` read and a matching token all fall through to the terminal write.

**The `pending` write is deliberately NOT guarded.** A zombie is claimed strictly EARLIER than its
owner, so its `pending` write lands before the owner exists and can never overwrite an owner's
terminal. Guarding it would spend a read to check a token that was just handed over.

**What this does not fix, stated so it is not mistaken for a lock.** An owner can finish while an
earlier zombie is still persisting, and its terminal write then un-suppresses items the zombie has
not written yet. Those late items keep an already-raised dot raised, because `nextProbeState` lowers
the dot only on a current-cursor false, so the visible cost is one extra raise for a user who clears
the dot inside that window. Closing it needs coordination across invocations that this repo does not
have, and the defect does not warrant it. What the guard removes is the whole class that does not
depend on finish order: a zombie can no longer un-suppress a cycle its owner is still running.

The test, per AC 9:

- pending-then-terminal write order, asserted on a recording payload stub;
- terminal-on-throw, with the handler still rethrowing;
- the job id recorded on the singleton EQUALS the id passed into `runPollCycle` (stub
  `runPollCycle` and capture its second argument);
- **counts equality.** Stub `runPollCycle` to return a `PollSummary` with distinct NONZERO values in
  all seven counts, and assert the `ok` write carries exactly those values. Equality, not presence:
  the counts are schema-optional, so a `{ status: 'ok' }` write with everything left at its default
  must fail this test. This assertion is the only thing standing in for the `required` that FR-D2
  could not use.
- the thrown-`failed` write carries no counts;
- **the ownership check, both directions.** With `findByID` on `payload-jobs` returning a
  `processingToken` that MATCHES the handler's `job.processingToken`, the `ok` write happens as
  above. With a DIFFERENT token, `runPollCycle` still runs and its summary still comes back as the
  job output, but the only `poll-outcomes` write recorded for that invocation is the `pending` one.
  The same mismatch on the throw path records no `failed` write and still rethrows. A guard that
  skipped the cycle instead of the write, or that skipped the write on a matching token, fails one
  of these two.
- **the deleted row still writes the terminal, and the flag that makes that possible is asserted.**
  With `job.processingToken` PRESENT and the `findByID` stand-in returning `null`, which is the shape
  `disableErrors: true` produces for a row the owner already deleted, the `ok` write happens exactly
  as on a matching token. Make the same stand-in THROW a not-found error unless it is called with
  `disableErrors: true`, so an implementation that omits the flag records `{ status: 'failed' }` for
  a cycle that resolved, and fails this test. This is the guard's own scenario, not a hypothetical:
  `deleteJobOnComplete` means the owner's success is what deletes the row the zombie then reads.

**The pre-existing `src/lib/jobTasks.test.ts` must be updated in this step, and it is not
optional.** Its `describe('pollFeeds task handler', ...)` block drives `pollFeedsHandler` against a
`mkPayload()` stand-in that implements `logger` and `update` and nothing else. `writePollOutcome`
calls `payload.find` first, so the moment this step lands, that currently-green test throws on a
missing `find`. Extend the stand-in with
`find: async () => ({ docs: [{ id: 'poll-outcome-1' }], totalDocs: 1 })`, which sends the upsert
down the UPDATE branch the stand-in's existing `update` already records, and the block's existing
assertion (the summary survives into `output`) passes untouched. No `findByID` is needed there: that
test's job stand-in is `{ id: 'job-7' }` with no `processingToken`, and branch 1 of the ownership
check does not read the row when the token is absent. Leaving the stand-in without a `findByID` is
itself the assertion that the read is conditional, and it should stay missing for that reason: an
implementation that read the row unconditionally throws `payload.findByID is not a function` here.
**No assertion in that file may be weakened or deleted to make it pass**; only the stand-in grows a
`find` method.

**Files touched:** `src/lib/jobTasks.ts`, `src/lib/jobTasksPollOutcome.test.ts` (new),
`src/lib/jobTasks.test.ts`.

### Step 7 — `probeNewItems` excludes the live cycle's own items  **[claude]**

**Output:** `npx vitest run src/lib/newItemsProbeCycle.test.ts` passes all four scenarios, and
`git diff --stat src/app/_frontend/useNewItemsProbe.ts src/app/app-reader.probe.ts` is empty.

In `src/lib/newItemsProbe.ts`, before the items `find`, read the singleton and decide whether to
filter, per FR-B4:

1. `readPollOutcome(payload)`. If there is no row, or its status is not `pending`, the query runs
   unfiltered, exactly as today.
2. If `pending`, check LIVENESS with `readPendingKick`'s three rules
   (`src/lib/scopeRefresh.ts` holds the canonical statement of them): the `payload-jobs` row must
   exist, must not have `completedAt`, and must not have `hasError === true`. A `findByID` on
   `payload-jobs` that throws means the row is gone. Any of the three means NOT live, and the query
   runs unfiltered.
3. Only when `pending` AND live, add ONE clause alongside the existing ones:
   `{ createdByJob: { not_equals: <the pending record's jobId> } }`.

The liveness guard is not defensive padding. `deleteJobOnComplete` defaults to true, so no job row
survives success either; without the check, a container death mid-cycle would leave that cycle's
exclusion applied FOREVER, permanently hiding the items it had already persisted before dying.

**The response shape does not change** (FR-A3). Suppression is entirely server-side inside this
function, so `useNewItemsProbe.ts`, `nextProbeState` and `/app-reader/probe` need no edit. Not
editing them is part of the output: an empty diff on those files is the check.

`src/lib/newItemsProbeCycle.test.ts` covers four scenarios, each seeding the singleton by hand:

| # | Seeded | Expected | AC |
|---|---|---|---|
| a | live `pending` with jobId J, only items tagged J newer than the cursor | `hasNew: false` | 10 |
| b | the same items after the terminal write (status `ok`) | `hasNew: true` | 10 |
| c | an item newer than the cursor that is untagged or tagged with an older cycle, plus a live `pending` with a DIFFERENT jobId | `hasNew: true` | 10a |
| d | a `pending` row whose `jobId` names a nonexistent job, plus an item newer than the cursor TAGGED with that same dead id | `hasNew: true` | 11 |
| e | a live `pending` with jobId J-cycle, plus an item newer than the cursor tagged J-kick | `hasNew: true` | 12 |

Scenario (c) is the one a blanket-false implementation fails, and (e) is the one a time-bound
implementation fails. Keep both, and keep the comment saying why.

**Files touched:** `src/lib/newItemsProbe.ts`, `src/lib/newItemsProbeCycle.test.ts` (new).

### Step 8 — Phase close  **[claude]**

**Output:** both commands recorded green in the execution log below.

```
# AC 12's unchanged-semantics half. Spec baseline: 12 files, 132 tests, all passed.
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 npx vitest run \
  src/lib/scopeRefresh.test.ts src/lib/scopeRefreshConcurrency.test.ts \
  src/lib/scopeRefreshPending.test.ts src/lib/scopeRefreshReddit.test.ts \
  src/lib/pollFeedsThrottle.test.ts src/lib/pollFeedsRateLimit.test.ts \
  src/lib/pollFeedsRedditFloor.test.ts src/lib/pollFeedsRedditSchedule.test.ts \
  src/lib/pollFeedsSubredditTitle.test.ts src/lib/pollJobRecovery.test.ts \
  src/lib/feedActions.test.ts src/lib/feedActionsSubreddit.test.ts

# AC 13. Spec baseline on this lane: 49 ok, 0 failure(s), exit 0.
# Dev server detached, Docker up, SMTP pointed at Mailpit :1025 (load-bearing: the
# gate's OTP login fails without it).
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 BASE_URL=http://localhost:<port> \
  node scripts/gate-dot.mjs
```

`gate-dot.mjs` must pass UNCHANGED. Its fixture seeds items directly with no cycle record in
flight, so its appear, clear and reappear assertions are exactly the regression guard proving
suppression bites only during a live cycle. If it needed edits to pass, the exclusion is too wide.

⚠ Before spending a whole suite run on a flaky result, repeat this ONE gate five times. Run 1
passing and the rest failing means warm-server setup order, not the product.

**`src/lib/jobTasks.test.ts` is deliberately NOT added to the twelve-file command above, and the
reason is recorded rather than assumed.** That list is AC 12's own regression set, and it carries a
spec-recorded baseline (12 files, 132 tests); widening it would invalidate the number the AC
compares against. Phase 2 does touch that file, in Step 6, so it is covered by Step 6's own gate,
which names it in its Output, in its Files touched and in the checklist below. `feedActions.test.ts`,
which Step 4 now extends, needs no such carve-out: it is already the eleventh file in this list.

**Files touched:** none.

## Traceability

| Spec AC | Proved by |
|---|---|
| AC 9 | Step 6's test (pending-then-terminal, terminal-on-throw, job-id identity, counts equality, no counts on the thrown failure, and both directions of the ownership check) |
| AC 9a | Step 4's three call-argument assertions, plus its mandatory mutation control. The first two live in `src/lib/jobProvenance.test.ts`; the third extends `src/lib/feedActions.test.ts`, NOT `jobTasksAddFeed.test.ts` (Step 4 argues why) |
| AC 10 | Step 7's scenarios (a) and (b) |
| AC 10a | Step 7's scenario (c) |
| AC 11 | Step 7's scenario (d) |
| AC 12 | Step 7's scenario (e) for the overlap half, Step 8's twelve-file command for the unchanged-semantics half |
| AC 13 | Step 8's `gate-dot.mjs` run |

## Risks

| Risk | Why it is real | Mitigation |
|---|---|---|
| The field and the clause land, the threading does not | Mongo's `$ne` matches an absent field, so the dot lights per feed exactly as today while every read-side AC stays green. This exact defect got through four spec review rounds. | Step 4 is non-negotiable, and its mutation control is what proves the test has teeth |
| A dead cycle wedges the dot permanently | `deleteJobOnComplete` means no job row survives success either, so liveness must be checked, never assumed. A container death mid-cycle would hide its own already-persisted items forever. | Step 7's three liveness rules, pinned by scenario (d) |
| The exclusion lowers an already-raised dot | `nextProbeState` lowers the dot on a current-cursor false. A blanket-false implementation reintroduces flicker at cron cadence. | Step 7 never returns a blanket false; scenario (c) fails any implementation that does |
| A manual kick's items get held back by an overlapping cycle | A successful kick's toast is SILENT, so the dot is its only success signal, and cycles run every ~15 minutes | The clause matches the cycle's job id only. Scenario (e) pins it. |
| A double-executed `pollFeeds` job un-suppresses the dot mid-cycle | `PROCESSING_LEASE_MS`'s docblock quantifies it: a run of failed heartbeats drops the lease while the process is still running, so two invocations run with the SAME `job.id`, and the first to finish would flip the singleton to `ok` while the second is still persisting that cycle's items | Step 6 ownership-checks both terminal writes against `job.processingToken`, so a re-claimed (zombie) invocation writes no terminal status. Both directions are asserted in Step 6's test. The residual, an owner finishing ahead of an earlier zombie, is bounded to one extra raise and is stated in Step 6 rather than left implied. |
| `jobTasks.test.ts` breaks and nothing re-runs it | Step 6 makes `pollFeedsHandler` call `writePollOutcome`, which needs `find`; that file's `mkPayload()` stand-in has only `logger` and `update`, and the file is in neither AC 12's twelve-file command nor `gate-dot.mjs` | Step 6 names it in its Output and its Files touched, Step 8 records why it stays out of AC 12's list, and the checklist below carries it |
| The exclusion key and the tag key diverge | Two separate `String(job.id)` expressions in one handler is all it would take | Step 6's test asserts the recorded id equals the id passed into `runPollCycle` |
| `gate-dot.mjs` is quietly edited to make it pass | It is the regression guard, and an edited guard guards nothing | Step 8 requires it to pass unchanged; an edit means the exclusion is too wide |
| One extra bounded read per probe tick | Runs at 120s steady, 3s accelerated, in every open tab | Same cost class as the existing `readOutcome`: singleton find, `limit: 1`, `depth: 0`, plus a `findByID` on `payload-jobs` only in the rare pending case. The items query keeps `limit: 1` in both states. |

## Verification checklist

- [x] `MONGODB_URL=…/riverbed-rvbd-4 pnpm generate:types` run; `PollOutcome` and `Item['createdByJob']` both present
- [x] `pnpm generate:importmap` run after the `payload.config.ts` change
- [x] `pnpm typecheck` passes
- [x] Step 4's mutation control was run: the `createdByJob` argument was removed and assertions 1 and 2 failed
- [x] Step 6's counts assertion is equality against the returned summary, not presence
- [x] Step 6's ownership check was exercised BOTH ways: a matching `processingToken` writes the terminal, a differing one writes no terminal status and still rethrows on the throw path
- [x] Step 6's deleted-row branch was exercised: with `job.processingToken` present, a `null` `findByID` return still writes the terminal, and a stand-in that throws unless called with `disableErrors: true` proves the flag is passed
- [x] `src/lib/jobTasks.test.ts`'s `pollFeeds task handler` block passes with its `mkPayload()` extended by `find` ONLY, no `findByID`, and with no pre-existing assertion in that file weakened or deleted
- [x] `git diff` shows NO change to `src/app/_frontend/useNewItemsProbe.ts` or the probe route
- [x] All five of Step 7's probe scenarios pass
- [x] AC 12's twelve-file vitest command passes unchanged
- [x] `scripts/gate-dot.mjs` passes UNCHANGED, exit 0, captured directly rather than through a pipe
- [x] No em-dash appears in any admin label or description added by this phase
- [x] The detached dev server started for the gate run was killed by exact PID

## Execution log

### Step 1 — The `poll-outcomes` collection, registered and typed

2026-08-23. Pin: opus (agent id ae0b27d055761d207). Created `src/collections/PollOutcomes.ts`
(status/jobId/startedAt/seven optional counts, all four access rules `() => false`, `timestamps:
true`, `admin.group: 'Riverbed'`, no em-dash). Registered next to `RefreshOutcomes` in
`src/payload.config.ts`. One deliberate divergence from the `RefreshOutcomes` mirror: no
`index: true` on `status`, since the collection is a singleton and an index buys nothing;
recorded in the field's own comment.

Evidence:
```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm generate:types
[19:18:03] INFO: Compiling TS types for Collections and Globals...
[19:18:03] INFO: Types written to src/payload-types.ts
```
`PollOutcome` present with `status`, `jobId?`, `startedAt`, all seven counts as `number | null`
optional. `grep -c "id: number" src/payload-types.ts` → 0 (no Postgres-fallback corruption).
```
pnpm generate:importmap
[19:18:22] INFO: Generating import map
[19:18:22] INFO: No new imports found, skipping writing import map
```
```
pnpm typecheck
> tsc --noEmit
EXIT=0
```
Write-scope check: `git status --short` / `git diff --stat` show only
`src/collections/PollOutcomes.ts` (new), `src/payload.config.ts`, `src/payload-types.ts` — the
declared set. (The phase file and `docs/review-findings.md` also show modified, but those are this
session's own review-plan edits from earlier today, not this step's.)

### Step 2 — `items.createdByJob`

2026-08-23. Pin: opus (agent id a57d0737ea1bae839). Added an optional, unindexed text field
`createdByJob` to `src/collections/Items.ts`, placed after `publishedAt`. Its admin description
states both design choices (no index because `not_equals` in Step 7 is a residual clause on a
query already bounded and `limit: 1`; no backfill because Mongo's `$ne` matches an absent field).
Schema-only: `src/lib/pollFeeds.ts`, `src/lib/scopeRefresh.ts`, `src/lib/jobTasks.ts` untouched.

Evidence:
```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm generate:types
[19:20:23] INFO: Types written to src/payload-types.ts
```
`grep -n "createdByJob" src/payload-types.ts` → `createdByJob?: string | null;` present on `Item`.
IDs stayed `string` (no Postgres-fallback corruption).
```
pnpm typecheck
EXIT=0, zero errors
```
Write-scope check: only `src/collections/Items.ts` and `src/payload-types.ts` changed, additions
only (2 files, 23 insertions).

### Step 3 — Thread the job id down both persist paths

2026-08-23. Pin: opus (agent id a9e0b6426b131017a). Widened `fetchAndPersistFeed` (spreads
`createdByJob` into the create data only when set, never an explicit `undefined`),
`runPollCycle(payload, jobId?)`, and `runScopeRefresh(payload, input, jobId?)` by an optional job
id, threaded from `pollFeedsHandler`/`scopeRefreshHandler` as `String(job.id)`. `runScopeRefresh`'s
docblock gained an `@param jobId` note stating the tag is observably inert for FR-B4. No Step
5/6 material in `jobTasks.ts` touched.

Evidence:
```
pnpm typecheck
EXIT=0, zero errors
```
AC 12's twelve-file command, unchanged baseline:
```
Test Files  12 passed (12)
     Tests  132 passed (132)
```
Write-scope check: only `src/lib/pollFeeds.ts`, `src/lib/scopeRefresh.ts`, `src/lib/jobTasks.ts`
changed (43 insertions, 10 deletions). No existing caller of `fetchAndPersistFeed` needed an edit.

### Step 4 — AC 9a: prove the write half, in all three directions

2026-08-23. Pin: opus (agent id a4dd4850907087e4a). Created `src/lib/jobProvenance.test.ts` with
its own recording harness (not extracted from `mkPayload`): scheduled assertion via
`runPollCycle(payload, 'job-cycle-1')`, manual assertion via
`runScopeRefresh(payload, input, 'job-kick-1')`. Extended the existing "seeds one item row per
feed entry the post limit allows" test in `src/lib/feedActions.test.ts` with the untagged-by-design
assertion (`'createdByJob' in data` false for every recorded create).

**Bug found and fixed during this step, added as a test case per repo rule.** The manual test
failed 10/10 before diagnosis: `fetchAndPersistFeed` reaches the feed claim through a dynamic
`await import('./feedClaim')`, and `runScopeRefresh` drives feeds through a concurrent worker
pool; on vitest 4.1.10 one of two concurrent dynamic importers got the real module instead of the
`vi.mock` factory, so the second feed's outcome was decided by a leftover `feedFetchClaims` row in
the dev Mongo database. Fixed by using one feed in the manual test (no import race) and a guard
assertion on `claimFeedForFetch`'s call count so a future bypass fails loudly instead of flaking.
Verified 10/10 clean runs afterward with `feedFetchClaims` staying empty.

**Mutation control (mandatory), plus one beyond the plan.** Deleted the `createdByJob` spread from
`fetchAndPersistFeed`; both `jobProvenance.test.ts` assertions failed on the tag itself
(`expected undefined to be 'job-cycle-1'` / `'job-kick-1'`), not a vacuity guard. Restored
byte-for-byte from a pre-mutation copy (SHA-256 match, `git diff` empty). Additionally added
`createdByJob: 'mutation-control'` to `addFeedForUser`'s seed-item create in
`src/lib/feedActions.ts` (outside declared scope, backed up first, restored byte-for-byte,
SHA-256 match) to prove assertion 3 has teeth too: it failed as required
(`expected true to be false`), then passed again after restore.

Evidence:
```
npx vitest run src/lib/jobProvenance.test.ts src/lib/feedActions.test.ts
Test Files  2 passed (2)  |  Tests  16 passed (16)
```
Mutation control (createdByJob spread deleted):
```
FAIL  jobProvenance.test.ts > scheduled path > tags EVERY item...
AssertionError: expected undefined to be 'job-cycle-1'
FAIL  jobProvenance.test.ts > manual kick path > tags EVERY item...
AssertionError: expected undefined to be 'job-kick-1'
Test Files  1 failed (1)  |  Tests  2 failed (2)
```
After restore: full suite green, **71 files, 1107 tests passed**. `pnpm typecheck` zero errors.
Write-scope check: only `src/lib/jobProvenance.test.ts` (new) and `src/lib/feedActions.test.ts`
changed; `src/lib/pollFeeds.ts` and `src/lib/feedActions.ts` both clean.

### Step 5 — `writePollOutcome`, the singleton upsert

2026-08-23. Pin: opus (agent id ab890bbc51a9ab504). Created `src/lib/pollOutcome.ts` exporting
`writePollOutcome(payload, data)` (find-then-update-or-create, duplicate-key race caught and
falls through to update, mirroring `writeRefreshOutcome` minus its per-user guard) and
`readPollOutcome(payload)` (`{ status, jobId } | null`, `select`-scoped to those two fields).
Decision: the create branch stamps `startedAt` when absent from the write data, since the field
is `required` on the collection and a terminal write (`{ status: 'ok', jobId, ...summary }`, no
`startedAt`) would otherwise fail validation on the rare row-deleted-mid-cycle create path; the
update path never re-stamps it.

Evidence:
```
npx vitest run src/lib/pollOutcome.test.ts
Test Files  1 passed (1)  |  Tests  10 passed (10)
```
```
pnpm typecheck
EXIT=0, zero errors
```
Mutation controls: skipping the update branch (2 failures), deleting the race try/catch (2
failures), dropping `select` from `readPollOutcome` (1 failure) — module restored, `git diff`
identical to pre-mutation copy.
Write-scope check: only `src/lib/pollOutcome.ts` (new) and `src/lib/pollOutcome.test.ts` (new).

### Step 6 — `pollFeedsHandler` writes `pending`, then the terminal

2026-08-23. Pin: opus (agent id aa027614447279bc7). Rewrote `pollFeedsHandler`: `pending` write
before `runPollCycle` (outside the try, so a pending-write failure fails the job with no outcome
row rather than a false `failed`, matching `scopeRefreshHandler`'s catch scope), same `jobId`
computed once and used for the tag, the pending write and both terminal writes, `ok`/`failed`
terminal writes each gated by `stillOwnsTheClaim()`. Re-verified against source before writing:
`findByID.js` throws `NotFound` without `disableErrors: true`; `runJobs/index.js` mints
`processingToken` via `uuid()` and `getUpdateJobFunction` reads it off the handler's job object,
so it is reachable with no cast. No unsoundness found in the plan's twice-reviewed mechanism.
Extended `jobTasks.test.ts`'s `mkPayload()` stand-in with `find` only, no `findByID`; no existing
assertion weakened.

Evidence:
```
npx vitest run src/lib/jobTasksPollOutcome.test.ts src/lib/jobTasks.test.ts
Test Files  2 passed (2)  |  Tests  16 passed (16)
```
```
pnpm typecheck — EXIT=0, zero errors
```
```
MONGODB_URL=…/riverbed-rvbd-4 pnpm test
Test Files  73 passed (73)  |  Tests  1129 passed (1129)
```
Six mutation controls, all caught: drop `disableErrors: true` (1 fail, deleted-row test); force
the ownership check to always return true (2 fails); drop `...summary` from the ok write (1 fail,
counts equality); read the row unconditionally (8 fails, including `jobTasks.test.ts`'s
pre-existing assertion via `findByID is not a function`); write pending after the cycle (4 fails,
including order); guard the cycle instead of the write (3 fails). Source restored from a
scratchpad copy after each.
Write-scope check: only `src/lib/jobTasks.ts`, `src/lib/jobTasksPollOutcome.test.ts` (new),
`src/lib/jobTasks.test.ts` changed (111 insertions, 4 deletions).

### Step 7 — `probeNewItems` excludes the live cycle's own items

2026-08-23. Pin: opus (agent id ab29c7c1dea780898). Added `liveCycleJobId(payload)` to
`src/lib/newItemsProbe.ts`: reads the singleton via `readPollOutcome`, returns `null` unless
`pending` with a `jobId`, then checks the three `readPendingKick` liveness rules via
`findByID`/try-catch (not `disableErrors`, since this function has no surrounding cycle-failure
catch to protect). When live, adds `{ createdByJob: { not_equals: liveCycleJob } }` to the
existing items `where.and` alongside the pre-existing clauses, unchanged. `useNewItemsProbe.ts`
and `app-reader.probe.ts` untouched, proven by an empty diff.

Evidence:
```
npx vitest run src/lib/newItemsProbeCycle.test.ts
Test Files  1 passed (1)  |  Tests  8 passed (8)
```
```
git diff --stat src/app/_frontend/useNewItemsProbe.ts src/app/app-reader.probe.ts
(empty)
```
```
pnpm typecheck — zero errors
```
No regression: `useNewItemsProbe.test.ts`, `unreadSummary.test.ts`, `dotRule.test.ts`,
`dotsSeen.test.ts`, `pollOutcome.test.ts`, `jobTasks.test.ts`, `jobTasksPollOutcome.test.ts` →
7 files, 113 tests, all passed.
Four mutation controls, all caught: exclusion clause deleted (scenario a fails); blanket
`hasNew: false` while pending (scenario c fails); liveness guard removed (scenarios d/d2 fail); a
time-bound instead of tag-bound answer (scenario e fails on `hasNew`, clause-shape assertions
still pass, proving semantics are what's caught). Restored after each.
Write-scope check: only `src/lib/newItemsProbe.ts` and `src/lib/newItemsProbeCycle.test.ts` (new)
changed.

### Step 8 — Phase close

2026-08-23. Run by the session directly (no code changes, Files touched: none). Dev server
started detached on this worktree's own isolation, `PORT=3004` (3000/3001 occupied by sibling
lanes), `MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4`, `ALLOW_LOOPBACK_FETCH=1`,
`CRON_SECRET` set, SMTP defaulting to Mailpit per the repo's dev config.

Evidence:
```
MONGODB_URL=…/riverbed-rvbd-4 npx vitest run <AC 12's twelve files>
Test Files  12 passed (12)  |  Tests  132 passed (132)
```
Matches the spec's recorded baseline (12 files, 132 tests) exactly, unchanged.
```
MONGODB_URL=…/riverbed-rvbd-4 BASE_URL=http://localhost:3004 node scripts/gate-dot.mjs
0 failure(s)
EXIT: 0
```
49 assertions, all `ok`, matching the spec's recorded baseline (49 ok, 0 failure(s), exit 0)
exactly. Single clean run; no repeat needed (the phase file's five-repeat instruction guards
against trusting a flaky result, not a mandate on a clean one). Fixture cleanup confirmed: "this
run's fixtures are gone (0 items, 0 feeds, 0 subs, 0 users left behind)".
Dev server killed by exact PID (81357) after the gate run, not by pattern.

### review-code round 1 fix — cross-cycle clobber in `writePollOutcome`

2026-08-23. Pin: opus (agent id a48ee9c21e4279365, re-spawn of Step 5's author, whose id was
gone). Fixed the round 1 BLOCKING finding: `writePollOutcome` had no row-ownership guard, so a
zombie cycle's terminal write (fail-opened by `stillOwnsTheClaim` because its own job row was
already deleted) could clobber a DIFFERENT, currently-running cycle's `pending` row, reintroducing
the per-feed flicker this phase removes and corrupting the operator record. Added a guard mirroring
`writeRefreshOutcome`'s: a non-`pending` write carrying a `jobId` is dropped silently if the
current row's own `jobId` is present and differs. Applied identically to the create-race fallback.
`pending` writes stay unguarded (that write is the ownership transfer).

Evidence:
```
npx vitest run src/lib/pollOutcome.test.ts
Test Files  1 passed (1)  |  Tests  13 passed (13)   (was 10; +3 new cases: the regression, its
                                                        inverse, the no-owner case; plus one
                                                        rename of an existing test, not counted)
```
Mutation control (guard predicate forced false): 1 failure, the new regression test
(`expected [find, update] to deeply equal [find]`). Restored via scratchpad copy, re-ran green.
```
npx vitest run src/lib/jobTasksPollOutcome.test.ts src/lib/newItemsProbeCycle.test.ts
Test Files  2 passed (2)  |  Tests  20 passed (20)
```
```
pnpm typecheck — zero errors
MONGODB_URL=…/riverbed-rvbd-4 pnpm test — 74 files, 1140 tests (baseline 1137; +3 new cases)
```
Write-scope check: only `src/lib/pollOutcome.ts` and `src/lib/pollOutcome.test.ts` changed.

### review-code round 2 fixes

2026-08-23. Round 2 re-reviewed the whole phase diff adversarially against the round-1 fix and
found 3 blocking findings, all lighter than round 1 (no new design defect; the guard logic itself
was confirmed correct in every branch):

1. **Missing test coverage on the fallback (create-race) branch's guard.** Pin: opus (agent id
   aa69ee8506c3cdeea, re-spawn). The guard applies correctly to both the update path and the
   duplicate-key race fallback, but only the update path had a regression test; deleting the
   fallback's guard call left the full suite green. Added
   `DROPS a zombie terminal write that loses the create race to another cycle`, reusing the
   existing `mkPayload` stub's `racedRows` and `duplicateKeyError()` helper. Mutation control:
   guard forced off on the fallback branch only, 1 failure (the new test, extra `update` op
   observed), restored via scratchpad copy, re-ran green.
   ```
   npx vitest run src/lib/pollOutcome.test.ts
   Test Files  1 passed (1)  |  Tests  14 passed (14)
   pnpm typecheck — zero errors
   MONGODB_URL=…/riverbed-rvbd-4 pnpm test — 74 files, 1141 tests
   ```
   Write-scope check: only `src/lib/pollOutcome.test.ts` changed.
2. **Step 5's own prose still said `writePollOutcome` was built WITHOUT a per-user ownership
   guard**, unamended after the round-1 fix added exactly that guard (mirrored per-cycle instead
   of per-user). Pin: opus (agent id a140523a540691430, re-spawn of the plan's author). Rewrote
   Step 5 to state the guard is included, its predicate, the `pending` exemption, and why the
   original one-writer premise was false, with a pointer to this Execution log's round-1 fix entry
   rather than duplicating it. Scope confirmed to Step 5's own prose only.
3. **This Execution log's own round-1 fix entry had the wrong test-count arithmetic** (`was 9;
   +4` when the true baseline was 10, delta +3; also self-contradicted a `+3 new cases` line
   elsewhere in the same entry). Fixed directly by the session (not delegated: this is the
   session's own evidence record, not a plan body or a code fix).

Evidence for finding 1 above; findings 2 and 3 are documentation-only, no new test required.

### review-code round 3 fixes

2026-08-23. Round 3 re-reviewed the whole diff fresh, verified empirically against a real
database, and found 2 blocking findings:

1. **Stale counts survived onto `pending`/`failed` writes because `payload.update` is a partial
   merge, contradicting FR-D2's and the collection's own "absent counts are meaningful" claim.**
   Pin: opus (agent id a19250d2430467b1b, re-spawn). Added `clearedCounts()` to
   `src/lib/pollOutcome.ts`: every write not `status: 'ok'` sends explicit `null` for any of the
   seven counts the caller didn't supply, actually clearing them in Mongo rather than omitting
   the keys. Derived from `PollOutcome` via an exhaustive `Record<CountField, true>` registry so a
   future count field breaks `tsc` here instead of silently going unclearead. Added five tests
   with a merge-simulating stand-in that asserts the resulting ROW, not just the write argument
   (the argument-only assertion is exactly what let this survive two prior rounds). Required one
   change outside declared scope: `jobTasksPollOutcome.test.ts`'s
   `writes NO counts on the thrown-failed path` asserted the ABSENCE of count keys, which is the
   old buggy contract; renamed and flipped to assert explicit `null`.
   ```
   npx vitest run src/lib/pollOutcome.test.ts — 19 passed (19)
   npx vitest run src/lib/jobTasksPollOutcome.test.ts — 12 passed (12)
   pnpm typecheck — zero errors
   MONGODB_URL=…/riverbed-rvbd-4 pnpm test — 74 files, 1146 tests
   ```
   Real-database confirmation (isolated lane DB, rows cleaned up after): cycle-1 `ok` write
   carries its seven counts; cycle-2 `pending` and cycle-2 `failed` writes both read back with all
   seven counts `null`, not cycle-1's stale values.
2. **`poll-outcomes` had zero automated access-control coverage**, escalated from round 2's
   advisory on the strength of `dots-seen`'s existing 8-assertion precedent for the identical
   fully-closed shape. Pin: opus (agent id a3ca9350daad00111, re-spawn of Step 1's author). Added
   a 16-assertion `poll-outcomes` block to `scripts/access-matrix.mjs`, mirroring `dots-seen`'s
   two-actor (reader + admin) coverage of all four rules, with a real singleton row seeded via raw
   Mongo (the only way to get one past `create: () => false`) and read back the same way. Mutation
   tested: each of the four rules flipped to `() => true` in turn, all four mutants caught (2 to 5
   failures each).
   ```
   MONGODB_URL=…/riverbed-rvbd-4 BASE_URL=http://localhost:3014 node scripts/access-matrix.mjs
   110 assertions, all pass, exit 0
   ```
   Dev server started detached on port 3014 (3000/3001 held by sibling worktrees), killed by exact
   PID afterward.

A residual noted by the round-3 fix agent, not itself blocking: `PollOutcomes.ts`'s field
descriptions and FR-D2 still say "absent" where the mechanism is now "explicitly nulled" — same
observable result for a reader, flagged for round 4 to judge rather than pre-emptively touched.

Write-scope note: both fixes ran concurrently in separate subagents, on disjoint files
(`src/lib/pollOutcome.ts`/`.test.ts`/`jobTasksPollOutcome.test.ts` vs `scripts/access-matrix.mjs`);
neither declared this phase file in scope, and both explicitly confirmed they left it untouched.
This file's own `## Review log` heading was found missing when the session went to append this
round's entry, cause not conclusively identified (most likely an earlier session edit); restored
by the session immediately below before this round's evidence was appended.

### review-code round 4 — CLEAN

2026-08-23. Round 4 re-reviewed the whole diff fresh and found zero blocking findings, verified
by real evidence rather than a rubber stamp: it confirmed FR-B4's foundational premise
(`not_equals` reaching Mongo as bare `$ne`, matching absent fields) end to end against the live
lane database, which no prior round had done, ruling out a suppression-adapter mismatch that every
unit test's hand-written `$ne` matcher would have hidden. It also independently re-judged the
persistent advisory (`stillOwnsTheClaim()` unguarded in the catch, flagged in rounds 1 and 3) and
confirmed it stays advisory on merit, not on repetition: the job's own `hasError: true` on rethrow
is itself one of `liveCycleJobId`'s three liveness rules, so the failure mode self-heals within
one probe tick. Three new advisories raised, logged in `docs/review-findings.md`; one prompted
`docs/payload-v4-feedback.md` entry 22 (a versions-sidecar collection that materializes and grows
with no cap for a collection declaring no `versions` key), mirrored to the field-feedback gist.

**Exit condition reached: zero BLOCKING findings across 4 rounds.** Round classifications: round 1
(1 blocking, new finding), rounds 2-3 (each narrower than the last, no repeated root cause), round
4 (clean). All slow progress; no stall.

## Review log

- 2026-08-23 — review-plan round 1 — 2 blocking / 0 advisory — fixed: Step 4's AC 9a assertion
  moved to its correct host test file; Step 6 gained an ownership-check guard against
  `pollFeedsHandler` double-execution
- 2026-08-23 — review-plan round 2 (pass cap reached; last pass) — 2 blocking / 0 advisory —
  fixed: resolved a self-contradiction in the ownership-check's read condition; corrected the
  "row is gone" branch to account for Payload's `findByID` throwing `NotFound` rather than
  returning null, via `disableErrors: true` — status: approved
- 2026-08-23 — review-code round 1, commit range a7fc351..2f73551 — 1 blocking / 7 advisory —
  fixed: `writePollOutcome` gained a row-ownership guard against a zombie cycle's terminal write
  clobbering a different, currently-running cycle's row. Advisories logged in
  `docs/review-findings.md`.
- 2026-08-23 — review-code round 2, commit range a7fc351..aae72e1 — 3 blocking / 6 advisory —
  fixed: added the missing regression test on the fallback path's ownership guard; corrected
  Step 5's stale prose to match the shipped guard; fixed a test-count error in the round-1 fix's
  own Execution log entry. Classified slow progress (each round narrower, no design defect
  survived to round 2). Advisories logged in `docs/review-findings.md`.
- 2026-08-23 — review-code round 3, commit range a7fc351..f71e078 — 2 blocking / 4 new advisory —
  fixed: `writePollOutcome` now sends explicit null for the seven counts on any non-ok write,
  closing a partial-merge bug verified against a real database; `poll-outcomes` gained
  access-matrix coverage mirroring `dots-seen`'s precedent, escalated from advisory. Classified
  slow progress: verified by real-database evidence, no repeat of a prior defect. Advisories
  logged in `docs/review-findings.md`.
- 2026-08-23 — review-code round 4, commit range a7fc351..c69b1b4 — **CLEAN, 0 blocking / 3 new
  advisory.** Verified FR-B4's `$ne` premise against the live database end to end; re-judged the
  persistent `stillOwnsTheClaim()` advisory on merit and confirmed it self-heals. Exit condition
  reached. Advisories logged in `docs/review-findings.md`; one produced
  `docs/payload-v4-feedback.md` entry 22, mirrored to the field-feedback gist.
