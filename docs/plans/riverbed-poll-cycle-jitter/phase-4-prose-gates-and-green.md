---
title: "Phase 4: prose, existing gates, the production population and green"
status: approved
spec: ../../specs/poll-cycle-per-feed-jitter.md
phase: 4
jira: RVBD-97
created: 2026-08-26
updated: 2026-08-27
---

# Phase 4: prose, existing gates, the production population, green, and the explicit-null hole

The closing phase. One prose rewrite, one existing gate re-verified without editing it, one attended
production measurement, the suite and typecheck green across all four phases, and **one code fix**:
an explicit `nextDueAt: null` on a write must resolve the same way an absent field does, so that the
collection default phase 3 added cannot be bypassed by clearing the field.

This is the only phase that needs a running dev server and the only one that needs Nick at the
keyboard. Phases 1 to 3 run unattended end to end; this one does not, which is why it is separate.

**The code fix was added on 2026-08-27 and is not in the phase's original scope.** Phase 3's
review-code round 1 found the defect, phase 4's review-plan rounds 1 and 2 held it open, and Nick
decided at this phase's Gate A to close it here rather than open a follow-up ticket. It is Step 6,
and Step 6 runs first. The spec gained AC 19 and FR-B7 for it.

## AC ledger

| AC | Owned here | Proven by |
|---|---|---|
| 14 | Yes | Step 2. `node scripts/gate-poll.mjs` exits 0 against a detached dev server, with `git diff --exit-code scripts/gate-poll.mjs` also exiting 0. |
| 15 | Yes | Step 1. Three counted grep oracles return 0, each with a recorded negative control. |
| 16 | Yes | Step 3. Attended. Real bucket occupancy pasted into the Execution log and graded on AC 16's four-way scale. |
| 17 | Yes | Step 4. `pnpm test` green with a net increase and nothing skipped. |
| 18 | Yes | Step 4. `pnpm typecheck` exits 0. |
| 19 | Yes | Step 6. A `POST` then `PATCH` round-trip carrying an explicit `nextDueAt: null` exits 0 against a detached dev server, with the same command recorded exiting nonzero before the fix. |

ACs 14, 15, 17 and 18 are infrastructure criteria and prove no user story. AC 16 measures S2 against
the real population. **AC 19 is the one criterion in this phase that proves a user story**: it is the
second half of S5, whose first half is phase 3's AC 11.

## Design questions from the spec

**One was open and Nick closed it on 2026-08-27. It is now Step 6.**

**The question.** Phase 3's review-code round 1 recorded that `nextDueAtDefault`, wired as the
`nextDueAt` field's `defaultValue`, is bypassed by an incoming write carrying an explicit
`nextDueAt: null`, and that an admin clearing the prefilled date field in the admin panel submits
exactly that. The stance the plan should take was left to Nick, as bucket B, through two review
rounds. **Nick's decision, at this phase's Gate A: fix it inside phase 4.** The spec gained AC 19 and
FR-B7 on the same date, `_overview.md` gained the AC 19 rollup row, and this file gained Step 6.

Two further things the spec settled that shape this phase:

1. **`scripts/stagger-next-due.ts` is kept, not deleted.** A collection-level default never reaches
   an existing production feed whose value was stamped in lockstep before this fix landed, so the
   script stays as a one-time reset tool. Only its header prose changes. This was approved at the
   spec's gate 1.
2. **`scripts/gate-poll.mjs` needs no edit at all.** An earlier draft proposed widening its
   daily-cap tolerance to a `[1440, 1485]` band; Nick's clamp decision in FR-A7 superseded that, and
   the band collapses back onto the value the gate already asserts. AC 14 exists to prove that
   rather than assume it.

## Steps

### Step 1: rewrite the header prose in `scripts/stagger-next-due.ts`

**Files touched:** `scripts/stagger-next-due.ts`

The rewrite is confined to the "Why this exists (phase 1, step 1)" block at the top of the file. It
currently states two reasons, and this project makes both false:

- that `Feeds.nextDueAt` has no `defaultValue`, so with the poller never scheduled every subscribed
  feed is due on the first tick (phase 3 added the default);
- that `runPollCycle` captures `now` once at cycle start and stamps every feed in that cycle, so
  feeds polled together stay synchronised forever (phase 2 gave every stamp a fresh clock).

The replacement must state what the script is still for, per the approved gate-1 recommendation: a
one-time reset tool for an existing production population whose `nextDueAt` values were stamped in
lockstep **before** this fix landed, which no collection-level default can reach because a default
applies to future creates only and never rewrites an existing document.

Two nearby blocks are **kept**, and knowing why saves an argument in review:

- The `STAGGER_SPREAD_MINUTES` paragraph, describing the script's own convergence to up to four
  stable batches on the 15-minute grid. That is a true statement about what the script does and it
  stays true.
- The "RUN THIS IN THE SAME SITTING AS SCHEDULING THE CRON" warning. Its reasoning is unchanged: the
  script writes absolute timestamps, which go stale regardless of what the poller does.

**⚠ `src/lib/staggerPlan.ts` is deliberately NOT touched, and spec review round 1 is why.** The
draft that went into review named both files and the claim was false for `staggerPlan.ts`. Checked
line by line: its docblock describes why the plan step was lifted out for unit testing, and its
`STAGGER_SPREAD_MINUTES` comment describes the script's own spread. Neither asserts the poller bug,
and none of the three grep patterns below appears in that file at all, so the draft oracle passed
**vacuously** against it before any edit. That was blocking finding B5. `planStagger` is unchanged
and all eight assertions in `staggerPlan.test.ts` pass unedited.

**Oracle, three separate counted greps:**

```
grep -c 'has no `defaultValue`' scripts/stagger-next-due.ts      # expect 0
grep -c 'captures `now` ONCE' scripts/stagger-next-due.ts        # expect 0
grep -c 'stay synchronised forever' scripts/stagger-next-due.ts  # expect 0
```

**Pattern 3 is written `stay`, not `stays`.** The source reads "so feeds polled together stay
synchronised forever", and the draft oracle's `stays synchronised forever` matched nothing anywhere
in the repository. A grep oracle that cannot match the string it polices is the same defect class as
naming the wrong file, and both were found in the same review round.

**Negative control, recorded in the spec on 2026-08-26 and to be re-run before the edit:**

```
$ for p in 'has no `defaultValue`' 'captures `now` ONCE' 'stay synchronised forever'; do
    printf '%-32s -> %s\n' "$p" "$(grep -c "$p" scripts/stagger-next-due.ts)"; done
has no `defaultValue`            -> 1
captures `now` ONCE              -> 1
stay synchronised forever        -> 1
```

Run this **before** the rewrite and paste the output into the Execution log. Without the control, a
typo in any pattern reproduces exactly the vacuous pass this criterion was rewritten to eliminate.

Also run `pnpm test src/lib/staggerPlan.test.ts` and confirm the file is absent from
`git diff --stat`.

### Step 2: re-verify `scripts/gate-poll.mjs` with zero edits

**Files touched:** none. `scripts/gate-poll.mjs` must not be edited, and AC 14 asserts that.

Bring up a detached dev server, **or reuse the one Step 6 already started**. Step 6 runs first despite
its number, and its server is the same server this step needs (Verification checklist item 1). Reuse it
rather than restarting it: a second server on a different port is the exact hazard this step's
environment traps warn about below, and a green run against the wrong port looks like a correct one.
Only if no such server is running, start one:

```
docker compose -f docker-compose.dev.yml up -d

MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 ALLOW_LOOPBACK_FETCH=1 \
  CRON_SECRET=<any> PORT=<free port> nohup pnpm dev > /tmp/rvbd4-dev.log 2>&1 &
disown
```

Then, capturing the exit code **directly**:

```
node scripts/gate-poll.mjs
echo "EXIT=$?"
git diff --exit-code scripts/gate-poll.mjs; echo "DIFF_EXIT=$?"
```

Both must be 0.

**The arithmetic this is proving, worked through at plan time against all three tolerance sites,
each `< 3 * 60_000`:**

| Gate assertion | Interval | Buckets | Raw jitter | Deferral after clamp | Verdict |
|---|---|---|---|---|---|
| `5-minute pollIntervalMinutes override moved nextDueAt` | 5 | `max(1, min(4, floor(5/15)=0)) = 1` | 0 | `min(5 + 0, 1440)` = 5 | passes unchanged |
| `broken feed: backoff capped at the daily interval` | 1440 | 4 | 0, 15, 30 or 45 | `min(1440 + j, 1440)` = 1440 | passes unchanged |
| `interval back to the 5-minute override ... after reset` | 5 | 1 | 0 | `min(5 + 0, 1440)` = 5 | passes unchanged |

**Two independent mechanisms produce that result and both must hold.** The two five-minute
assertions survive because `jitterBucketCount` returns 1 below a 30-minute interval, which is phase
1's AC 2 fourth property doing real work. The daily-cap assertion survives because the clamp makes
the jitter a no-op once the interval is already at the cap, which is phase 2's FR-A7 doing its.
Remove either and this gate breaks, so a failure here points at one of those two rather than at the
gate.

The gate's `nextDueAt advanced past run 1` assertion is likewise unaffected, since a non-negative
jitter can only push a stamp later.

**Environment traps, all hit for real on this repo.** Detach the server from the session or it is
killed mid-suite and the gate records mass false failures. Kill it afterwards **by exact PID**,
never by pattern, because sibling worktrees are each running a `vite dev`. Use `localhost` and never
`127.0.0.1`, since the dev server binds IPv6-only. Never override this lane's database or port: a
green run against a neighbouring lane looks exactly like a correct one. Walk the parent chain before
concluding a listener on the chosen port is your own server.

If the gate does fail, capture which named assertion failed before changing anything. Editing
`gate-poll.mjs` is not an available fix: AC 14's second half requires the file unchanged.

### Step 3: the production population check (attended)

**Files touched:** none

Read the subscribed non-Reddit feed ids out of production, apply `pollJitterMinutes(id, 60)` to each,
and record the four-bucket occupancy and the worst 15-minute tick.

Production Mongo is reachable over Tailscale at `100.77.21.103:27017` and requires auth. The
connection string lives at `~/.config/riverbed/prod-mongo-url`, mode `600`, outside the repository:

```
mongosh "$(cat ~/.config/riverbed/prod-mongo-url)" --quiet --eval '...'
```

**⚠ Do not write it as `VAR="$(cat ...)" mongosh "$VAR"`.** A variable-assignment prefix does not
affect how the same command line expands that variable, so `mongosh` receives an empty string and
fails silently.

**This step is attended.** The permission classifier refused this command during spec authoring, so
it needs Nick. It is the only attended step in the whole project, because there is no unattended way
to reach that data.

**Grading, probabilistic to match phase 1's AC 3, not an absolute pass or fail:**

1. **Fails** if the population lands in fewer than two of the four buckets. At n = 63 the measured
   probability of even one empty bucket is 0.000% over 200 000 populations, so a two-bucket result
   means the implementation is wrong rather than the draw unlucky.
2. **Flags, and does not fail,** if all four buckets are occupied but the worst holds more than half
   the population. AC 3 puts that at 0.004% per population at n = 63, with a measured worst of
   52.4%. Improbable but legitimate. Record the finding, paste the bucket counts, proceed.
3. **Passes** otherwise.
4. **Records "population too small for the bound"**, neither pass nor fail, if the real subscribed
   non-Reddit population is under roughly 25 feeds. No claim is made at that size: at n = 20 the
   failure rate is 1.577% and an empty bucket occurs 1.254% of the time.

If case 2 fires and Nick wants a flatter split, the lever is `POLL_JITTER_MAX_BUCKETS`, and raising
it is a **follow-up ticket rather than a change inside this project**, because it also raises the
worst-case added latency that AC 4 and FR-F4 currently bound at 45 minutes.

Paste the raw bucket counts, the population size and the grade into the Execution log. A summary
without the counts is not the evidence this criterion asks for.

### Step 4: green, across all four phases

**Files touched:** none

```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm test 2>&1 | tail -8
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm typecheck; echo "EXIT=$?"
```

**AC 17.** Expect **79 test files** and more than 1146 tests, with `0 failed` and `0 skipped`. The
**four** files added across this project are `src/lib/pollJitter.test.ts` and
`src/lib/scheduleHash.test.ts` (both phase 1), `src/lib/pollFeedsJitter.test.ts` (phase 2) and
`src/collections/Feeds.defaultValue.test.ts` (phase 3).

**Step 6 adds tests but no file, and that is deliberate.** Its five new cases go into the existing
`src/collections/Feeds.defaultValue.test.ts`, so the count stays at **79 files**. A sixth file would
move it to 80 and force an edit to this step, to the Verification checklist, to `_overview.md`'s
correction-2 ledger and to the spec's AC 17 line, for no gain: the new cases test the same field on
the same collection as the file they join. The test total rises by five and the floor
("more than 1146") is unaffected.

**⚠ Both earlier baselines in this project are stale, and the count is 79 rather than 78.** The
spec recorded 72 files / 1097 tests. This plan corrected that to 75 files / 1113 tests, measured at
`ee159e4`. That correction then went stale itself, because phase 1 shipped **two** test files rather
than the one the plan assumed: `scheduleHash.test.ts` was added during phase 1's review-code round 2,
fixing a blocking finding that the `slotOf` and `hashBucket` refactor had no direct test coverage.
Measured after phase 1, at `61dc174`: **77 files, 1146 tests**. Phase 2 takes it to 78 and phase 3 to
79. `_overview.md`, correction 2, carries the full ledger.

**Pin the file count; treat the test total as a floor.** AC 17's oracle is one-sided and the spec's
"at least 1097" is now far too low to catch anything. The test total is the less reliable figure,
because other lanes commit into this same worktree and it moved from 1141 to 1146 between phase 1's
close and phase 2's start with no file-count change. The assertion that matters is 79 files, nothing
failed and nothing skipped.

**AC 18.** `EXIT=0`.

### Step 5: close the project

**Files touched:** none in `src/` or `scripts/`. This plan folder, the spec's status, and the
deletion of `docs/HANDOFF-riverbed-rvbd-4.md` per item 3 below.

1. Confirm every one of the **thirteen** files in `_overview.md`'s "Touched, by phase" table appears
   somewhere in this branch's change set. This is a **subset check, not an exact-list check**, and
   the distinction is the point: per `_overview.md`'s integration-branch decision this branch carries
   the whole RVBD-4 epic, so `git diff --name-only origin/main...HEAD` returns well over a hundred
   files belonging to `riverbed-feed-add-and-crawl-signal`, `decode-entities-corrections` and
   `opml-import-reused-tally` as well as this spec. Asserting that list *equals* this spec's files
   can never pass. Run:

   ```
   touched=$({ git diff --name-only origin/main...HEAD; git diff --name-only HEAD; } | sort -u)
   miss=0
   while IFS= read -r f; do
     printf '%s\n' "$touched" | grep -qxF "$f" || { echo "MISSING: $f"; miss=1; }
   done <<'LIST'
   src/lib/scheduleHash.ts
   src/lib/pollJitter.ts
   src/lib/pollJitter.test.ts
   src/lib/scheduleHash.test.ts
   src/lib/redditSchedule.ts
   src/lib/pollFeeds.ts
   src/lib/pollFeedsJitter.test.ts
   src/collections/Feeds.ts
   src/collections/Feeds.defaultValue.test.ts
   src/lib/feedActions.ts
   src/lib/feedActions.test.ts
   src/payload-types.ts
   scripts/stagger-next-due.ts
   LIST
   echo "MISS=$miss"
   ```

   `MISS=0` is the pass. The union with `git diff --name-only HEAD` is deliberate, so the check holds
   whether or not Step 1's edit to `scripts/stagger-next-due.ts` has been committed yet.

   **This gate was run for real while this phase file was being written, and it fails correctly.**
   At `2073dc8`, before Step 1's edit exists, it prints `MISSING: scripts/stagger-next-due.ts` and
   `MISS=1`; the other twelve rows already resolve. With that one file dirtied it prints `MISS=0`.
   So the check is proven able to return nonzero, which is what separates it from the vacuous
   exact-list assertion it replaces.

2. Confirm the "explicitly not touched" entries in `_overview.md` are absent from the change set
   **this spec's own commits** produced. Scope matters here for the same reason as item 1: this
   branch's epic-wide diff *does* contain `scripts/gate-poll.mjs`, edited by a sibling spec, so an
   absence check over `origin/main...HEAD` is false before this project starts. Run:

   ```
   own=$(git log --grep='RVBD-32' --name-only --pretty=format: origin/main..HEAD | sort -u)
   for f in src/lib/staggerPlan.ts scripts/gate-poll.mjs src/lib/opml.ts \
            'src/app/app-feeds.$id.refresh.ts'; do
     printf '%s\n' "$own" | grep -qxF "$f" && echo "PRESENT: $f"
   done
   ```

   No `PRESENT:` line is the pass. All four are named, `src/app/app-feeds.$id.refresh.ts` included.
   Verified absent at `2073dc8`. AC 14's `git diff --exit-code scripts/gate-poll.mjs` in Step 2
   covers the working tree for that one file independently.

3. Delete `docs/HANDOFF-riverbed-rvbd-4.md` before the PR opens. A handoff terminates before push
   and must not be tracked in the PR; the plan and spec files still ride.
4. The PR is the RVBD-4 epic's single PR, per `_overview.md`'s integration-branch section.

### Step 6: an explicit `nextDueAt: null` must resolve exactly as an absent field does

**⚠ Execution order: this step runs FIRST, before Steps 1 to 5.** It is numbered 6 and placed last
only because Steps 1 to 5 were already reviewed under those numbers and the Review log below cites
"Step 5 item 1" and "Step 5 item 2" by number. Renumbering would falsify a historical record. The
number is an identifier here, not a position. Steps 4 and 5 both assume this step has landed: Step 4
counts its five new tests, and Step 5's subset check expects both of its files dirty or committed.

**Files touched:** `src/collections/Feeds.ts`, `src/collections/Feeds.defaultValue.test.ts`

**No new file, anywhere.** Both files are already rows in `_overview.md`'s thirteen-row "Touched, by
phase" table, so Step 5 item 1's subset check is unaffected and its recorded `MISS=1` / `MISS=0`
behaviour still holds. The suite stays at 79 files, so Step 4's pinned count is unaffected too.

#### What is broken, verified rather than restated

Phase 3 wired `nextDueAtDefault` as the `nextDueAt` field's `defaultValue`. Payload applies a
`defaultValue` only where the incoming value is `undefined`, and an explicit `null` is not undefined.
The chain, all four links checked against the installed packages in this worktree on 2026-08-27:

| # | Link | Evidence |
|---|---|---|
| 1 | The fallback is gated on `typeof siblingData[field.name] === 'undefined' && !req.context?.isRestoringVersion`, and `typeof null === 'object'` | `node_modules/payload/dist/fields/hooks/beforeValidate/promise.js`, the `getFallbackValue` call |
| 2 | Clearing the admin panel date picker sets the form value to `null` | `node_modules/@payloadcms/ui/dist/fields/DateTime/index.js`, `setValue(incomingDate?.toISOString() \|\| null)` |
| 3 | The submitted body copies every field value across, nulls included | `node_modules/@payloadcms/ui/dist/utilities/reduceFieldsToValuesWithValidation.js`, `state.data[key] = fields[key]?.value` |
| 4 | The adapter writes a null date as a stored null | `node_modules/@payloadcms/db-mongodb/dist/utilities/transform.js` special-cases `updatedAt === null` by **deleting** the key, with the comment "Keeping it as null will cause the database to think we want to set it to null, which we do not". No such special case exists for any other date field. Confirmed against `mongoose@8.24.1` on this lane's Mongo: `Model.create({ d: null })` stores `{ d: null }`, with the key present. |

`Feeds.access.create` and `Feeds.access.update` are both `isAdmin`, and an admin-panel create is one
of the bypass paths the `defaultValue` exists to cover, so the hole is inside AC 11's own stated
purpose rather than beside it.

**⚠ The impact recorded in `docs/review-findings.md` is probably wrong in direction, and the fix is
the same either way.** That entry says the cleared field "reproduces the original immediately-due
bug". Measured against this lane's Mongo on 2026-08-27, a **stored null matches neither branch** of
`runPollCycle`'s due query:

```
$ mongosh "mongodb://127.0.0.1:27019/nulltest" --quiet --eval '...'
docs: {_id:1, d: <a date>}, {_id:2, d: null}, {_id:3, no d key}
{ d: { $lte: <now> } }                              -> [1]
{ d: { $exists: false } }                           -> [3]
{ $or: [ {d: {$lte: <now>}}, {d: {$exists:false}} ] } -> [1, 3]
```

`_id: 2` is missing from every result. `{ nextDueAt: { exists: false } }` compiles to a plain
`$exists: false` for a `date` field, because the null-tolerant `$or` form in
`node_modules/@payloadcms/db-mongodb/dist/queries/sanitizeQueryValue.js` is applied only to
`relationship`, `select` and `upload`. So a feed whose `nextDueAt` is stored as `null` is **silently
never polled again**, which is worse than being polled too often. If some layer between the hook
chain and the adapter strips the null to an absent key instead, the feed matches `$exists: false` and
is due on every tick, which is the recorded reading. **The recorded control below prints the stored
value and settles which it is.** Record the answer in the Execution log either way; do not carry the
review-findings wording forward unchecked.

#### What "the same as an absent field" resolves to

Payload's own fallback, `dist/fields/hooks/beforeValidate/getFallbackValue.js`, is two branches: keep
`siblingDoc[field.name]` when it is defined, otherwise call the `defaultValue`. The hook reproduces
exactly those two branches and nothing else.

| Operation | Stored value | Incoming | Resolves to |
|---|---|---|---|
| create | none | `null` | `nextDueAtDefault()`, one hour out |
| update | a real stamp | `null` | that same stored stamp, unchanged |
| update | none (a pre-phase-3 row) | `null` | `nextDueAtDefault()`, one hour out |
| create or update | either | a real stamp | that stamp, untouched |
| create or update | either | absent | untouched; Payload's own fallback still resolves it |

On update, `previousValue` is `siblingDoc[field.name]` and `siblingDoc` is the existing document
(`dist/collections/operations/utilities/update.js` passes `doc: originalDoc` into the field-level
`beforeValidate`), so the "stored stamp" row needs no lookup of its own.

**The rejected alternative: stamping a fresh `nextDueAtDefault()` on an update clear.** It is not
"the same as an absent field", which is the rule Nick decided, and it would let a clear in the admin
panel silently reschedule a feed the operator only meant to inspect. The cost of the chosen rule is
that a clear is a no-op in the admin UI; that is a Risks row below, not a reason to change the rule.

#### The edit to `src/collections/Feeds.ts`

Extend the existing type-only import, add the hook next to `nextDueAtDefault`, and attach it to the
field. Nothing else in the file changes; the `defaultValue` stays exactly as phase 3 left it.

```ts
import type { CollectionConfig, DefaultValue, FieldHook, TypeWithID } from 'payload'
```

```ts
/**
 * What an incoming `nextDueAt` can be. `Date` is in the union because Payload hands the
 * stored value back as a `Date` on some paths and as an ISO string on others, and this
 * hook passes whichever it is straight through rather than normalising it.
 */
type NextDueAtValue = Date | null | string | undefined

/**
 * Treat an explicit `nextDueAt: null` as an absent field.
 *
 * WHAT IT FIXES. `nextDueAtDefault` above is this field's `defaultValue`, and Payload
 * applies a `defaultValue` only where `typeof siblingData[field.name] === 'undefined'`
 * (`payload@4.0.0-canary.27`, `dist/fields/hooks/beforeValidate/promise.js`, immediately
 * before its `getFallbackValue` call). `typeof null === 'object'`, so a write carrying an
 * explicit `null` skips the default and stores the null. The admin panel produces exactly
 * that write: clearing the picker runs `setValue(incomingDate?.toISOString() || null)`
 * (`@payloadcms/ui/dist/fields/DateTime/index.js`), and the submitted body copies every
 * field value across, nulls included
 * (`@payloadcms/ui/dist/utilities/reduceFieldsToValuesWithValidation.js`). An admin
 * clearing this field is one of the bypass paths the default exists to cover, so without
 * this hook the default has a hole in its own stated purpose.
 *
 * WHAT IT RESOLVES TO. Exactly what `getFallbackValue` produces for an absent field: the
 * stored value when the document already has one, and `nextDueAtDefault()` when it does
 * not. Every other incoming value is returned untouched, including `undefined`, which is
 * what lets Payload's own fallback keep resolving an absent field.
 *
 * WHY A FIELD HOOK AND NOT A COLLECTION HOOK. Collection-level `beforeValidate` hooks run
 * AFTER the field traversal that computes the fallback, on both write paths
 * (`dist/collections/operations/create.js` and
 * `dist/collections/operations/utilities/update.js` each run the field-level
 * `beforeValidate` first and iterate `collectionConfig.hooks.beforeValidate` after). A
 * collection hook cannot hand the value back to the field-level fallback, so it would have
 * to duplicate the fallback rule instead of reusing it.
 *
 * WHY `beforeValidate` AND NOT `beforeChange`. The value is corrected before validation
 * reads it, and the fix sits in the same chain as the mechanism it repairs.
 *
 * Exported so `Feeds.defaultValue.test.ts` can invoke it directly.
 */
export const coalesceClearedNextDueAt: FieldHook<TypeWithID, NextDueAtValue> = ({
  previousValue,
  value,
}) => (value === null ? (previousValue ?? nextDueAtDefault()) : value)
```

The field, inside the "Poll health" collapsible. Its existing "No migration is required" comment
above it is kept as it is:

```ts
{
  name: 'nextDueAt',
  type: 'date',
  index: true,
  defaultValue: nextDueAtDefault,
  hooks: { beforeValidate: [coalesceClearedNextDueAt] },
},
```

**Three type facts, checked so the implementer does not have to.** `FieldHook` and `TypeWithID` are
both exported from `payload` (`dist/index.d.ts`). `FieldHookArgs` declares `previousValue?: TValue`
and `value?: TValue`, so both destructured names exist and both are optional. `FieldBase.hooks` is
`{ beforeValidate?: FieldHook[] }` with `FieldHook` defaulting to `<any, any, any>`, so a hook typed
on a narrower `TValue` is assignable into the array.

#### The edit to `src/collections/Feeds.defaultValue.test.ts`

Five cases in a second `describe`, alongside the three that are already there. The existing
`describe('nextDueAtDefault')` block, its fixtures and its comments are not touched.

```ts
import { Feeds, coalesceClearedNextDueAt, nextDueAtDefault } from './Feeds'

type HookArgs = Parameters<typeof coalesceClearedNextDueAt>[0]

/**
 * The hook reads two of the twenty-odd keys Payload passes. Building the rest would test
 * the cast rather than the hook, so this fills in only what is read, exactly as the
 * `{} as PayloadRequest` casts in the block above do.
 */
const hookArgs = (over: Partial<HookArgs>): HookArgs =>
  ({ operation: 'create', req: {} as PayloadRequest, siblingData: {}, ...over }) as unknown as HookArgs

/** An arbitrary stored stamp, far enough from NOW that a wrong branch cannot coincide with it. */
const STORED = '2026-09-01T09:30:00.000Z'
```

`as unknown as HookArgs` rather than a plain `as`, deliberately: the literal supplies three of the
twenty-odd keys `FieldHookArgs` declares, and `operation: 'create'` widens to `string` in a plain
object literal. Both make a single-step assertion a coin flip on the compiler's comparability rule,
and AC 18 requires a green typecheck. `PayloadRequest` is already imported by this file.

| # | Test name | Assertion |
|---|---|---|
| 1 | `'an explicit null on create resolves to the same stamp an absent field gets'` | `coalesceClearedNextDueAt(hookArgs({ value: null }))` is `ONE_HOUR_OUT`, **and** is `nextDueAtDefault()` under the same frozen clock. Two assertions, so a hard-coded literal in the hook cannot pass by matching the constant. |
| 2 | `'an explicit null on update keeps the stored stamp, exactly as an absent field would'` | `coalesceClearedNextDueAt(hookArgs({ operation: 'update', previousValue: STORED, value: null }))` is `STORED`. |
| 3 | `'a real incoming stamp is passed through untouched'` | `coalesceClearedNextDueAt(hookArgs({ operation: 'update', previousValue: STORED, value: '2026-09-02T04:05:06.000Z' }))` is `'2026-09-02T04:05:06.000Z'`. `previousValue` is deliberately set and deliberately not returned. |
| 4 | `'an undefined value is passed through, so Payload resolves it with its own fallback'` | `coalesceClearedNextDueAt(hookArgs({ value: undefined }))` is `undefined`. Comment the reason: `promise.js` only calls `getFallbackValue` after the hooks when `siblingData[field.name]` is still undefined, and it only overwrites `siblingData[field.name]` when the hook returned something other than `undefined`. Returning the default here instead would break the absent case. |
| 5 | `'is wired onto the nextDueAt field itself, so the export is not dead code'` | Walk `Feeds.fields` to the `collapsible` labelled `Poll health`, find the field named `nextDueAt`, and assert its `hooks?.beforeValidate` contains `coalesceClearedNextDueAt` **and** that its `defaultValue` is still `nextDueAtDefault`. The second half stops the fix being "implemented" by replacing the default. |

The `NOW` / `ONE_HOUR_OUT` fixtures and the `vi.useFakeTimers()` setup already in the file are
reused; test 1 needs the frozen clock and the others do not care.

#### Recorded control, run BEFORE the edit

The dev server Step 2 brings up is a prerequisite. Use the port Step 2 recorded, and never override
this lane's database or port.

```
BASE_URL=http://localhost:<the port Step 2 recorded> node --input-type=module -e '
const BASE = process.env.BASE_URL
let token = null
const api = async (method, path, body) => {
  const res = await fetch(BASE + "/api" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "JWT " + token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}
token = (await api("POST", "/users/login", {
  email: "matrix-admin@riverbed.test",
  password: "matrix-admin-pw-1",
})).json?.token
if (!token) {
  console.error("NO_ADMIN_TOKEN: bootstrap the gate admin first, the way scripts/gate-poll.mjs does")
  process.exit(2)
}
const u = "https://null-clear-" + Date.now() + ".test/rss"
const created = await api("POST", "/feeds", { canonicalUrl: u, url: u, nextDueAt: null })
console.log("CREATE_NULL ->", JSON.stringify(created.json?.doc?.nextDueAt))
const id = created.json?.doc?.id
const patched = await api("PATCH", "/feeds/" + id, { nextDueAt: null })
console.log("PATCH_NULL  ->", JSON.stringify(patched.json?.doc?.nextDueAt))
const read = await api("GET", "/feeds/" + id)
console.log("READBACK    ->", JSON.stringify(read.json?.nextDueAt))
await api("DELETE", "/feeds/" + id)
const ok =
  Boolean(created.json?.doc?.nextDueAt) &&
  Boolean(read.json?.nextDueAt) &&
  patched.json?.doc?.nextDueAt === created.json?.doc?.nextDueAt
console.log("OK          ->", ok)
process.exit(ok ? 0 : 1)
'
echo "NULLCLEAR_EXIT=$?"
```

**Expected before the edit:** `CREATE_NULL -> null`, `OK -> false`, `NULLCLEAR_EXIT=1`. Paste the
whole output into the Execution log. Without this run the gate below is a command that has never been
seen to fail, which is the defect class Step 1's own negative control exists to prevent.

`NULLCLEAR_EXIT=2` means the admin bootstrap is missing, not that the product is fine. Fix the
environment and rerun; do not read a 2 as either a pass or a failure.

The feed it creates is a throwaway on this lane's database, deleted by the last call before the
script exits. It never touches production, and it is not one of Nick's captures.

#### Gate

**The same command, byte for byte**, re-run after the edit. Do not retype it and do not adjust it:
the whole value of the recorded control is that the passing run and the failing run are the same
command. The script body contains no single quote, which is what lets it sit inside the
single-quoted `-e '...'` wrapper unescaped; keep it that way.

```
BASE_URL=http://localhost:<the port Step 2 recorded> node --input-type=module -e '<the script above, unchanged>'
echo "NULLCLEAR_EXIT=$?"
```

**Expected: `NULLCLEAR_EXIT=0`**, with `CREATE_NULL`, `PATCH_NULL` and `READBACK` all printing the
same real ISO timestamp roughly one hour ahead, and `OK -> true`.

The five unit tests are not a second gate here. They ride Step 4's full `pnpm test` run, which is
where AC 17 counts them.

#### Mutation controls, run after the gate passes

Copy `src/collections/Feeds.ts` aside before mutating it, per the standing rule that a
`git checkout` revert takes uncommitted work with it. Record which named check failed for each.

| # | Mutation | Must fail |
|---|---|---|
| M1 | The hook body becomes `value` (a pass-through) | Unit tests 1 and 2, and the gate |
| M2 | The `null` branch becomes `nextDueAtDefault()` with no `previousValue ??` | Unit test 2, and the gate (`PATCH_NULL` stops matching `CREATE_NULL`) |
| M3 | `hooks: { beforeValidate: [...] }` is removed from the field, leaving the export in place | Unit test 5 and the gate. **Neither of unit tests 1 to 4 fails**, and recording that is the point of M3: those four assert against a function, not against the product. |

**The spec and `_overview.md` edits are already done and are not part of this step's work.** The plan
author made them on 2026-08-27 when packaging Nick's Gate A decision: AC 19 and FR-B7 added, FR-B2
given a correction note, S5's citation changed to "AC 11 and AC 19", the approval-log entry written,
and `_overview.md` given the AC 19 rollup row, the phase-4 ledger entry and the two "3, 4" rows.
The implementer touches only the two files named at the top of this step.

**This step does not take on the spec-prose sweep.** Phase 3's review-code round 1 also logged that
the spec is stale in six places against the shipped code, and phase 4's review-plan round 1 relogged
it. That is a carried advisory and stays one. Nothing here widens it.

## Traceability

| Step | ACs | Functional requirements |
|---|---|---|
| 1 | 15 | FR-C (`scripts/stagger-next-due.ts` row, and the `staggerPlan.ts` "None" row) |
| 2 | 14 | FR-A3 (the sub-30-minute no-op), FR-A7 (the clamp), FR-C (`gate-poll.mjs` row) |
| 3 | 16 | FR-F1, FR-F3 |
| 4 | 17, 18 | FR-B6 |
| 5 | none (project hygiene) | none |
| 6 | 19 | FR-B7 (the field hook and why it is not a collection hook), FR-B2 (its corrected "fires only when the field is absent" sentence), FR-B5 (no other field on `Feeds` changes) |

Story advanced: **S5** is completed by Step 6. Phase 3's AC 11 delivered the default; AC 19 closes
the one bypass path that reached past it, which is the admin-panel create and edit that S5 names by
name. **S2** is measured against the real population by AC 16. **S3** is accepted on
FR-F3 rather than proven, since the claim is the absence of an operational step and absence of a
step is not observable from inside a test. AC 15 is the half of S3 this phase does deliver: it stops
`scripts/stagger-next-due.ts` describing itself as the thing that produces the spread.

## Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| `scripts/gate-poll.mjs` is edited to make it pass | Medium | High: AC 14's second half fails, and the edit would hide a real arithmetic break | Step 2 states editing is not an available fix, and gives the two mechanisms a failure would point at. |
| A grep pattern in Step 1 is mistyped and passes vacuously | Medium | Medium: an oracle that cannot fail, which is the exact defect B5 recorded | The negative control is run **before** the edit and pasted, so each pattern is proven able to return nonzero. |
| `src/lib/staggerPlan.ts` gets edited "for consistency" | Medium | Medium: repeats blocking finding B5 | Step 1 states it line by line, and Step 5 item 2 checks the file is absent from this spec's own commits. |
| The dev server is session-owned and dies mid-gate | Medium | Medium: mass false failures read as a product break | Step 2's `nohup ... & disown`, plus the parent-chain check. |
| The gate is run against a neighbouring lane's database or port | Medium | High: a green run that proves nothing | Step 2 forbids overriding the lane's database or port and names the failure mode. |
| The production check is summarised without its counts | Medium | Medium: AC 16 asks for the occupancy, not a verdict | Step 3 requires the raw counts, the population size and the grade in the Execution log. |
| Case 2 fires and someone raises `POLL_JITTER_MAX_BUCKETS` inside this project | Low | Medium: silently raises the worst-case latency AC 4 bounds at 45 minutes | Step 3 makes it a follow-up ticket by name. |
| The handoff file is left tracked when the PR opens | Medium | Low but recurring on this repo | Step 5 item 3. |
| Step 6's hook is written and exported but never attached to the field | Medium | High: unit tests 1 to 4 all pass and the defect ships intact, which is exactly the vacuous pass this repo keeps finding | Unit test 5 asserts the wiring on the config object, the gate asserts it on the running product, and M3 requires both to be seen failing. |
| Step 6's gate is run only after the fix, never before | Medium | Medium: a command that has never been observed failing is not a gate | The recorded control is run **before** the edit and its `NULLCLEAR_EXIT=1` output pasted, the same discipline Step 1's grep control uses. |
| The null branch is "simplified" to always stamp a fresh `nextDueAtDefault()` | Medium | Medium: an admin clear silently reschedules a feed, and the rule stops being "the same as an absent field" | Unit test 2 and the gate's `PATCH_NULL == CREATE_NULL` assertion both fail; M2 proves they do. The rule is Nick's Gate A decision, recorded in the spec's approval log. |
| An operator clears `nextDueAt` in the admin panel and nothing appears to happen | Low | Low: the field silently keeps its stored value | **Accepted, not mitigated.** It is the direct consequence of "an explicit null is an absent field", and the alternative reschedules a feed the operator may only have been inspecting. Named here so it is a known trade rather than a surprise. If it ever needs a real "poll this now" control, that is a follow-up ticket for an explicit action, not a rule change on this field. |
| Another write path is found submitting `nextDueAt: null` and is not covered | Low | Medium | Checked at plan time, 2026-08-27: `grep -rn "nextDueAt: *null" src/ scripts/` returns nothing, and every product write of the field (`addFeedForUser` in `src/lib/feedActions.ts`, the rate-limited and normal-outcome stamps in `src/lib/pollFeeds.ts`) writes a real ISO string. The exposure is REST, GraphQL and the admin panel, all `isAdmin` on this collection, and the hook sits below all three. |
| `docs/review-findings.md`'s "reproduces the immediately-due bug" wording is carried forward unchecked | Medium | Low: a wrong impact statement lands in the PR | Step 6's recorded control prints the stored value, and the step requires the measured answer in the Execution log rather than the inherited one. |

## Verification checklist

Run in order. Capture each exit code directly, never through a pipe or an `if`. Items 1 to 4 belong to
Step 6, which runs first despite its number; item 1 shares the detached dev server that items 9 and 10
(Step 2's `gate-poll.mjs` run and its zero-diff check) also need, so bring the server up before item 1,
reuse that one server at items 9 and 10, and kill it once, at item 15.

1. A detached dev server is up, its PID recorded, and its parent chain checked (prerequisite for Step 6 and Step 2 alike).
2. Step 6's recorded control is run **before** the edit and prints `NULLCLEAR_EXIT=1`, with `CREATE_NULL`'s stored value pasted into the Execution log (AC 19's negative control).
3. After the edit, the same command prints `NULLCLEAR_EXIT=0`, `OK -> true`, and the same real timestamp for all three of `CREATE_NULL`, `PATCH_NULL` and `READBACK` (AC 19).
4. M1, M2 and M3 are each run and the named failing check recorded, including M3's result that unit tests 1 to 4 stay green (AC 19's mutation controls).
5. The three grep negative controls each return a nonzero count **before** the Step 1 edit, and the output is pasted (AC 15).
6. After the edit, all three greps return 0 (AC 15).
7. `MONGODB_URL=... pnpm test src/lib/staggerPlan.test.ts` passes, all eight assertions, and the file is absent from `git diff --stat` (AC 15).
8. `git diff --stat src/lib/staggerPlan.ts` is empty (AC 15's warning).
9. `node scripts/gate-poll.mjs; echo "EXIT=$?"` prints `EXIT=0` (AC 14).
10. `git diff --exit-code scripts/gate-poll.mjs; echo "DIFF_EXIT=$?"` prints `DIFF_EXIT=0` (AC 14).
11. The production bucket occupancy, population size and AC 16 grade are pasted into the Execution log (AC 16).
12. `MONGODB_URL=... pnpm test` reports **79 files**, more than 1146 tests, `0 failed`, `0 skipped` (AC 17). (79, not 78: phase 1 shipped two test files. See Step 4. Step 6 adds five tests and no file.)
13. `MONGODB_URL=... pnpm typecheck; echo "EXIT=$?"` prints `EXIT=0` (AC 18).
14. `MONGODB_URL=... pnpm generate:types` then `git diff --exit-code src/payload-types.ts` exits 0. **Not an AC of this phase** (AC 12 is phase 3's and stays phase 3's); this is the standing repo rule that a stale generated file has previously kept both `tsc` and the full suite green while the application threw at boot. Step 6 edits a collection config, so the rule applies again. Adding `hooks` to a field is not expected to change a generated type, and this proves it rather than assuming it.
15. The dev server is killed **by exact PID**.
16. `docs/HANDOFF-riverbed-rvbd-4.md` is deleted before the PR opens (Step 5).

## Execution log

### Environment (prerequisite for Step 6 and Step 2)

Mongo and Mailpit already running on `:27019`/`:1025`/`:8025`, shared with sibling worktrees per
this repo's convention; no new `docker compose up` needed. Dev server brought up detached:
`MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 ALLOW_LOOPBACK_FETCH=1 CRON_SECRET=<set>
PORT=3010 nohup pnpm dev … & disown`. PID chain walked to confirm detachment: `14847` (vite) →
`14795` (cross-env) → `14760` (pnpm) → `1` (launchd). Killed by exact PID at phase close.

### Step 6 — 2026-08-27, pin: opus, agent ids: implementer a36ddf60177ebfbfd, test-fix ad653d82caaf6d1a1

**Recorded control, before the edit** (checklist item 2, AC 19's negative control):
```
CREATE_NULL -> null
PATCH_NULL  -> null
READBACK    -> null
OK          -> false
NULLCLEAR_EXIT=1
```
Settles the "which reading" question the plan raised: the stored value is a real `null`, matching
neither branch of the due query, so the real-world impact is "silently never polled again," not
"reproduces the immediately-due bug" as `docs/review-findings.md`'s phase-3 entry recorded.

Implemented by the pinned opus subagent exactly per the plan's design: `NextDueAtValue`,
`coalesceClearedNextDueAt` (with its full JSDoc), and the field's `hooks: { beforeValidate:
[coalesceClearedNextDueAt] }` in `src/collections/Feeds.ts`; five new tests in a
`describe('coalesceClearedNextDueAt')` block in `src/collections/Feeds.defaultValue.test.ts`.
Write scope confirmed: only those two files changed. `pnpm test src/collections/Feeds.defaultValue.test.ts`:
8/8 passed (3 existing + 5 new). `pnpm typecheck`: exit 0.

**Gate, after the edit** (checklist item 3, AC 19):
```
CREATE_NULL -> "2026-08-27T15:25:14.136Z"
PATCH_NULL  -> "2026-08-27T15:25:14.136Z"
READBACK    -> "2026-08-27T15:25:14.136Z"
OK          -> true
NULLCLEAR_EXIT=0
```

**Mutation controls, run by the session directly (checklist item 4):**
- M1 (pass-through): unit tests 1 and 2 failed (2 failed | 6 passed); gate failed (`OK -> false`, exit 1). Matches plan.
- M2 (unconditional fresh stamp): unit test 2 failed (1 failed | 7 passed); gate failed, `PATCH_NULL` no longer matched `CREATE_NULL`, exit 1. Matches plan.
- M3 (hook wiring removed, export kept): gate failed correctly (exit 1), but **unit test 5 passed vacuously (8/8 green) — a real surviving mutant**, not what the plan predicted ("Unit test 5 and the gate" must fail). Root cause: `expect(undefined).toContain(<a function>)` does not throw on this repo's installed vitest 4.1.10, unlike `expect(undefined).toContain(<a string>)`, which does. `toContain`'s haystack-must-be-iterable guard does not run when the needle is a function reference, so the assertion was vacuous specifically for `coalesceClearedNextDueAt`, a function. Routed back to the step's implementer (pin: opus, resumed at agent id `a36ddf60177ebfbfd`; original agent id gone, re-spawned at the same pin per C1's fallback, agent id `ad653d82caaf6d1a1`) rather than fixed by the session. Fix: test 5 now asserts `Array.isArray(beforeValidateHooks)` before the `toContain` check. Re-verified independently by the fixing subagent (M3 re-run: 1 failed | 7 passed, the new `Array.isArray` line is what fails) and by the session (full file 8/8 green on the restored, correct `Feeds.ts`; `pnpm typecheck` exit 0; `git diff --stat` shows only the two declared files changed, 147 insertions / 4 deletions across both). Advisory noted by the fixing subagent: the underlying `toContain`-with-a-function-needle quirk is repo-wide, not local to this test; logged to `docs/review-findings.md`.

All three mutations reverted; `src/collections/Feeds.ts` restored via a copy made before mutating
(per the standing rule that `git checkout` reverts destroy uncommitted work).

### Step 1 — 2026-08-27, pin: opus, agent id a19ed4c70bf83b69a

**Negative control, before the edit** (session-run):
```
has no `defaultValue`            -> 1
captures `now` ONCE              -> 1
stay synchronised forever        -> 1
```

Rewrote the "Why this exists" block in `scripts/stagger-next-due.ts`: replaced the two now-false
claims with the one-time-reset-tool framing for a pre-fix production population. Kept the
`STAGGER_SPREAD_MINUTES` paragraph and the "RUN THIS IN THE SAME SITTING" warning byte-identical.
Verified both replacement claims against the shipped code: `pollFeeds.ts` stamps with a fresh clock
plus `pollJitterMinutes`, and `Feeds.ts` carries `defaultValue: nextDueAtDefault`.

**Post-edit oracles, re-run independently by the session:**
```
grep -c 'has no `defaultValue`' scripts/stagger-next-due.ts      -> 0
grep -c 'captures `now` ONCE' scripts/stagger-next-due.ts        -> 0
grep -c 'stay synchronised forever' scripts/stagger-next-due.ts  -> 0
```

`pnpm test src/lib/staggerPlan.test.ts`: 8/8 passed, unedited. `git diff --stat src/lib/staggerPlan.ts`
empty, confirmed independently by the session: `src/lib/staggerPlan.ts` untouched, blocking finding
B5 not repeated.

### Step 2 — 2026-08-27, session-run, no subagent (no files touched)

Reused Step 6's already-running detached dev server (port 3010) rather than starting a second one.
`node scripts/gate-poll.mjs` against `BASE_URL=http://localhost:3010 CRON_SECRET=<set>
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4`: all 27 named assertions passed, including
the three the plan's arithmetic table names by name — `Daring Fireball: 5-minute
pollIntervalMinutes override moved nextDueAt`, `broken feed: backoff capped at the daily interval`,
and `Daring Fireball: interval back to the 5-minute override ... after reset` — each landing inside
the `< 3 * 60_000` tolerance the table predicted. `gate-poll: all assertions passed`, `EXIT=0`.
`git diff --exit-code scripts/gate-poll.mjs`: `DIFF_EXIT=0`, file unedited.

### Step 3 — 2026-08-27, attended (Nick ran the production query)

Nick ran a read-only mongosh script against production over Tailscale, listing every feed with at
least one subscription row (`db.subscriptions.distinct('feed')`, then `db.feeds.find` on those ids)
whose `canonicalUrl`/`url` hostname is not `reddit.com` or a subdomain of it. Result: **37 non-Reddit
subscribed feeds**, out of 50 total subscribed feeds and 50 subscription rows.

`pollJitterMinutes(id, 60)` applied to each of the 37 ids. Computed via a direct line-for-line
transcription of `hashBucket` (`scheduleHash.ts`) and `pollJitterMinutes` (`pollJitter.ts`) run
under plain `node`, since this repo's extension-less TS imports resolve only inside its Vite
bundler, not under `node`'s native ESM resolver. Faithfulness verified against two of phase 1's own
pinned test fixtures before trusting the production numbers: `pollJitterMinutes('feed-2', 1440)` ->
`45` (matches the test's expectation) and `pollJitterMinutes('f1', 60)` -> `0` (matches).

**Raw bucket counts (n = 37):**
```
0 min:  11
15 min:  6
30 min: 12
45 min:  8
```
All 4 of 4 buckets occupied. Worst bucket: 12 of 37 = **32.4%**.

**Grade: PASSES.** Population (37) is well above the "too small for the bound" threshold (~25).
All four buckets are occupied, ruling out the fail case (fewer than two occupied). The worst bucket
holds 32.4%, under the 50% flag threshold from AC 3's improbable-but-legitimate case, so case 3
("passes otherwise") applies cleanly with no flag to record.

### Step 4 — 2026-08-27, session-run, no subagent (no files touched)

`MONGODB_URL=... pnpm test`: **79 test files, 1161 tests, 0 failed, 0 skipped.** Matches the plan's
pinned 79-file count exactly; the test total (1161) exceeds the 1146 floor. `MONGODB_URL=...
pnpm typecheck`: `EXIT=0`.

`MONGODB_URL=... pnpm generate:types` then `git diff --exit-code src/payload-types.ts`: exit 0, no
diff. Step 6's `hooks` addition to the `nextDueAt` field did not change the generated type, as the
checklist predicted.

### Step 5 — 2026-08-27, session-run, no subagent (item 3 deferred)

Item 1, the thirteen-file subset check: `MISS=0`. Item 2, the four-file absence check scoped to
RVBD-32-tagged commits: no `PRESENT:` line, pass. Item 3 (delete `docs/HANDOFF-riverbed-rvbd-4.md`)
and the checklist's item 16 are **deferred to the standard phase-close/push sequence**, per
PIPELINE.md and this skill's own precedence over a phase file where they disagree: the handoff is
written with `status: complete` at phase close and deleted as a separate action immediately before
push, not mid-implementation. Recorded here rather than actioned now; will be performed and
confirmed at push time. Item 4 (the PR is the RVBD-4 epic's single PR) needs no action here.

### Dev server killed — checklist item 15

Killed by exact PID: `14760` (pnpm dev), `14795` (cross-env/vite dev), `14847` (vite). Confirmed dead
(`ps -p` returns nothing) and port 3010 no longer listening.

**All 16 verification checklist items are satisfied**, except items 3 and 16 (the handoff deletion),
deferred to the phase-close/push sequence as recorded above. All six steps implemented, verified and
logged. Ready for `/eng:commit`.

## Review log

- 2026-08-27 — review-plan round 1 — 4 blocking / 2 advisory. Blocking: Step 5 item 1's
  `git diff --name-only origin/main...HEAD` "exactly the twelve files" gate was unsatisfiable (this
  branch carries the whole RVBD-4 epic, 113 files in that diff, not just this spec's); the file count
  itself was wrong (`_overview.md`'s touched table has thirteen rows, not twelve); Step 5's
  `Files touched:` declaration omitted `docs/HANDOFF-riverbed-rvbd-4.md`, which the same step's item 3
  instructs deleting. All three fixed by the pinned plan author (re-spawned, no resumable agent id
  from the original authoring session): item 1 rewritten as a subset check against the correct
  thirteen files, item 2 rescoped from the epic-wide diff to this spec's own RVBD-32-tagged commits
  (the same root cause made it unsatisfiable too — `scripts/gate-poll.mjs` is present in the
  unscoped diff, edited by a sibling spec), and the fourth "explicitly not touched" file
  (`src/app/app-feeds.$id.refresh.ts`) added to item 2's check per the round's advisory. A fourth
  blocking finding, that the plan takes no stance on phase 3's known admin-clears-`nextDueAt`-to-null
  defect, was deliberately left unfixed pending Nick's decision (bucket B). Advisories logged in
  `docs/review-findings.md`.
- 2026-08-27 — review-plan round 2 (cap reached) — 0 blocking / 2 advisory (both carried forward,
  not new). All three round-1 fixes plus the item-2 rescope independently re-verified by running
  every shell snippet live against the repo, in both the passing and failing configurations the file
  claims: item 1 correctly prints `MISS=1` before Step 1's edit and `MISS=0` after; item 2 correctly
  prints no `PRESENT:` line, and was proven non-vacuous by confirming `gate-poll.mjs` sits in the
  unscoped diff but not in the RVBD-32-scoped set, and that a genuinely RVBD-32-tagged file does
  trigger `PRESENT:`. `_overview.md`'s thirteen-row count independently reconfirmed. No new finding
  introduced by the fix. Bucket B item (the null-clear defect stance) remains open, held for Gate A.
  Advisories logged in `docs/review-findings.md`.
- 2026-08-27 — **Gate A decision, not a review round.** Nick closed the bucket B item held open by
  both rounds above: the explicit-`nextDueAt: null` defect is fixed **inside phase 4**, not deferred.
  Packaged by the pinned plan author as **Step 6**, with AC 19 and FR-B7 added to the spec, the AC 19
  row added to `_overview.md`'s rollup, and `src/collections/Feeds.ts` and
  `src/collections/Feeds.defaultValue.test.ts` marked "3, 4" in `_overview.md`'s touched table. The
  touched table stays at thirteen rows and the suite stays at 79 files, so Step 4's pinned count and
  Step 5 item 1's proven `MISS=1` / `MISS=0` behaviour are both untouched. Steps 1 to 5 were not
  renumbered, deliberately: rounds 1 and 2 above cite "Step 5 item 1" and "Step 5 item 2" by number,
  and renumbering would falsify them. **This phase file has changed materially since round 2 and
  should take one more review-plan round before `/eng:implement-plan` runs.** Reconnaissance done
  while packaging the decision also found that the impact recorded in `docs/review-findings.md`
  ("reproduces the immediately-due bug") is probably wrong in direction; Step 6 carries the measured
  evidence and requires the implementer to record the observed answer rather than the inherited one.
- 2026-08-27 — review-plan round 3 (scoped to Step 6 and its spec/`_overview.md` edits, post-Gate-A)
  — 1 blocking / 1 advisory. Verified `coalesceClearedNextDueAt`'s every citation against the real
  installed `payload@4.0.0-canary.27` source (`promise.js`, `getFallbackValue.js`, `create.js`,
  `update.js`, `DateTime/index.js`, `db-mongodb/transform.js`, `sanitizeQueryValue.js`,
  `index.d.ts`), hand-traced all five create/update × null/absent/real-value outcomes, confirmed the
  five new unit tests and the recorded-control script, confirmed AC 19 appears exactly once across
  the phase file, the spec and `_overview.md`'s rollup, confirmed the "no other write path" grep
  claim by re-running it and reading `addFeedForUser` and `pollFeeds.ts`'s two update stamps
  directly, and confirmed `_overview.md`'s "3, 4" markers are phase numbers (correct) not a stale
  step reference. Blocking: the Verification checklist's lead paragraph told an implementer that
  item 1's shared dev server is also needed by item 7 (a plain `pnpm test` unit run needing no
  server); the items that actually need it are 9 and 10 (Step 2's `gate-poll.mjs` checks), and
  Step 2's own bring-up text had nothing pointing back at the server Step 6 already starts. Fixed by
  the pinned plan author: the checklist paragraph now cites items 9 and 10, and Step 2's bring-up
  text now says to reuse Step 6's server rather than start a second one. Advisory (a documentation-
  precision nit on the hook's JSDoc slightly overstating when it receives a literal `undefined`
  versus an already-resolved fallback value; behavior and tests are correct either way) logged in
  `docs/review-findings.md`.
- 2026-08-27 — review-plan round 4 (confirmation only) — 0 blocking. Re-read both corrected passages
  directly (checklist item 7/9/10 numbering, Step 2's reuse note) and confirmed the citations now
  resolve to the correct items. **APPROVED.**
- 2026-08-27 — review-code round 1, commit range `2073dc8..fbbd794` — 1 blocking / 5 advisories.
  Independently re-verified every Payload citation in `coalesceClearedNextDueAt`'s JSDoc against the
  installed `payload@4.0.0-canary.27` source, ran the real test suite and typecheck (79 files / 1161
  tests / 0 failed, exit 0), and ran two mutation controls of its own beyond M1-M3 (a `defaultValue`
  swap, a `== null` vs `=== null` change), both correctly killed. Blocking: the rewritten
  `scripts/stagger-next-due.ts` header claimed a `defaultValue` "applies to FUTURE CREATES ONLY...
  never for a document that already exists," which contradicts `Feeds.ts`'s own neighboring
  docblock and the installed framework source (the default does fire on an update whose stored
  value is absent). Fixed by the pinned Step 1 implementer (resumed at agent id
  `a19ed4c70bf83b69a`): narrowed to the true claim, "a `defaultValue` NEVER REWRITES A STAMP THAT IS
  ALREADY STORED," explicitly conceding it fires on qualifying updates. Advisories logged in
  `docs/review-findings.md`.
- 2026-08-27 — review-code round 2, commit range `2073dc8..517e952` — 0 blocking / 2 advisories.
  **APPROVED.** Independently re-derived the fixed sentence's claim against the installed Payload
  source rather than trusting the round-1 fixer, re-ran the three grep oracles (0/0/0), confirmed
  `staggerPlan.ts` still untouched, and re-ran the full suite and typecheck green. Round 1's five
  advisories and one register finding (JSDoc verbosity, recommended not applied) were not re-raised,
  unaffected by the fix. Two new advisories on the fix's own added sentence, both non-blocking, both
  logged in `docs/review-findings.md`.
