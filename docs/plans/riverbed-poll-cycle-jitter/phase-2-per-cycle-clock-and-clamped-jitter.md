---
title: "Phase 2: the per-cycle clock sites and the clamped jitter in runPollCycle"
status: approved
spec: ../../specs/poll-cycle-per-feed-jitter.md
phase: 2
jira: RVBD-94
created: 2026-08-26
updated: 2026-08-26
---

# Phase 2: the per-cycle clock sites and the clamped jitter in `runPollCycle`

The behaviour change. All three per-cycle `now` reads in `src/lib/pollFeeds.ts` become fresh clocks
taken at the write instant, and the normal-outcome non-Reddit stamp gains a hash-derived jitter
clamped underneath `BACKOFF_CAP_MINUTES`. The rate-limited branch gets the fresh clock and no
jitter. Both Reddit sub-branches are untouched.

Depends on phase 1: this phase imports `pollJitterMinutes` from `src/lib/pollJitter.ts`.

## AC ledger

| AC | Owned here | Proven by |
|---|---|---|
| 5 | Yes | Step 3. `grep -n "now\.getTime()" src/lib/pollFeeds.ts` returns nothing and `grep -c "const now = new Date()"` returns 2. |
| 6 | Yes | Step 4. Named test `'a feed later in the cycle is stamped from its own completion instant, not the cycle start'`. |
| 7 | Yes | Step 6. Three separate reversions, each making a named assertion fail, with the failing assertion recorded for each. |
| 8 | Yes | Step 4. Two named tests: the two-bucket pair, and the clamp at the 24-hour cap. |
| 9 | Yes | Steps 1 and 5. The fresh clock reaches the rate-limited branch; the five existing assertions in `src/lib/pollFeedsRateLimit.test.ts` pass unedited. |
| 10 | Yes | Step 5. Three parts, one of which carries a correction; see below. |

## Design questions from the spec

None open. Three decisions the spec already settled, restated because each has a tempting wrong
answer:

1. **The clamp lives at the stamp site, not inside `effectiveIntervalMinutes`** (FR-A7). Moving it
   into the shared helper is the smaller diff and is specifically rejected: the rate-limited branch
   calls that helper too, and FR-A8 requires that branch to receive no jitter. A jitter added there
   would leak into it **silently**, because that branch's five existing tests all use the fixture id
   `'f1'`, which sits in bucket 0 at every interval they exercise. `effectiveIntervalMinutes` keeps
   its current signature and its current body.
2. **The rate-limited branch's exclusion is not about the cap.** An earlier draft argued jitter
   would push that branch above `BACKOFF_CAP_MINUTES`; the clamp makes that impossible by
   construction and the argument is **retired**. The live reasons are that its deferral is a
   negotiated two-input rule (`max(host's Retry-After, our own interval)`, capped) and jitter is a
   third input owned by neither party; that the exclusion must be enforced at the stamp site
   because the shared helper would leak it invisibly; and that the population is a small minority
   already spread by heterogeneous `Retry-After` values. Record this in the source comment so a
   future maintainer who notices the clamp does not conclude that jitter is now safe here.
3. **Capped feeds receive no dispersion, and that is accepted** (FR-A7). Once a feed has backed off
   to 1440 minutes the clamp makes its jitter a no-op. Accepted because capped feeds are failing
   feeds and a small minority, because their completion instants still differ now that every stamp
   reads a fresh clock, and because a recovering feed drops straight back to an interval where the
   jitter applies. Preserving the cap as a hard ceiling is worth more.

## Spec correction owned by this phase

**AC 10's oracle part 1 is unsatisfiable as written, and this was found while authoring the plan
rather than by a failing test.**

AC 10 part 1 requires `src/lib/pollFeedsRedditSchedule.test.ts` to pass **unedited**. It cannot,
once this phase lands. That file contains one non-Reddit control test:

```
src/lib/pollFeedsRedditSchedule.test.ts, describe 'Reddit feeds are scheduled by slot (AC 9a)'
  it('leaves a non-Reddit feed on the ordinary interval')
    fixture id 'plain-1', non-Reddit, consecutiveFailures 0, no override, so interval 60
    cycle at 2026-08-06T00:00:00.000Z
    expect(...toISOString()).toBe('2026-08-06T01:00:00.000Z')
```

`pollJitterMinutes('plain-1', 60)` is **45** (verified 2026-08-26 against the real hash). After this
phase the correct stamp is `2026-08-06T01:45:00.000Z`, so that one assertion must change.

**The whole repository was swept for the same collision before concluding it is the only one.**
`grep -rn "nextDueAt" src/**/*.test.ts` returns assertions in five files, and each was checked:

| File | Verdict |
|---|---|
| `src/lib/pollFeedsRedditSchedule.test.ts` | **One assertion changes** (line cited by symbol above). Every other stamp assertion in the file is on a Reddit feed. |
| `src/lib/pollFeedsRedditFloor.test.ts` | Unaffected. It never calls `runPollCycle`; it asserts `effectiveIntervalMinutes` and `redditFloor` directly, and neither changes. |
| `src/lib/pollFeedsRateLimit.test.ts` | Unaffected. Its stamp assertions are all in the rate-limited branch, which receives no jitter, and its fixture id `'f1'` is bucket 0 at every interval it uses anyway. |
| `src/lib/pollFeedsThrottle.test.ts` | Unaffected. It asserts that a throttled feed produces **no** bookkeeping write at all. |
| `src/lib/feedActions.test.ts`, `src/lib/feedActionsSubreddit.test.ts` | Owned by phase 3, and neither breaks there; see that phase. |

**The required fix, and why the alternative is wrong.** Update the expected value to
`'2026-08-06T01:45:00.000Z'` and rewrite the adjacent comment, which currently reads "Hourly
default, untouched by anything in this phase", to name the jitter and its value. **Do not** instead
swap the fixture id for one in bucket 0 to keep the old expected value. That would preserve the
literal at the cost of making the test blind to whether the jitter reaches the non-Reddit
normal-outcome path at all, which is precisely the `'f1'` trap AC 9 documents. The edit as
specified strengthens the test; the alternative silently weakens it.

**AC 1 is not affected.** Phase 1 adds no call site, so that file still passes unedited there, and
AC 1's oracle stands exactly as the spec writes it.

## Steps

### Step 1: the rate-limited branch reads one fresh clock, shared by the stamp and the delta

**Files touched:** `src/lib/pollFeeds.ts`

Inside `if (result.rateLimited)`, the non-Reddit arm currently reads the cycle's `now` twice: once
as the base of the stamp, and once inside the `Retry-After` remainder. Both become one fresh read,
taken at the write instant:

```ts
const stampedAt = Date.now()
const nextDueAt = reddit
  ? redditNextDueAt(String(feed.id), new Date(), true)
  : new Date(
      stampedAt +
        Math.min(
          Math.max(
            result.retryAfter ? (result.retryAfter.getTime() - stampedAt) / 60_000 : 0,
            ownInterval,
          ),
          BACKOFF_CAP_MINUTES,
        ) * 60_000,
    )
```

**One read, not two.** Two separate `Date.now()` calls would measure the `Retry-After` remainder
against a different instant than the one it is then added to. The drift is small and it is real,
and a single shared `stampedAt` removes the question entirely.

**The Reddit arm is untouched**, including its literal `new Date()` and the long comment above it.
FR-A6 says so explicitly. Do not "tidy" it onto `stampedAt`.

Extend that branch's comment to record FR-A8's three reasons for excluding the jitter here, and to
record the retired cap argument **as retired**. That last part is not decoration: without it, a
maintainer who notices the clamp concludes the objection is handled and that jitter is now safe on
this branch. It is not, for reasons that the clamp does not touch.

### Step 2: the normal-outcome branch gets the fresh clock, the jitter and the clamp

**Files touched:** `src/lib/pollFeeds.ts`

```ts
const deferral = Math.min(
  interval + pollJitterMinutes(String(feed.id), interval),
  BACKOFF_CAP_MINUTES,
)
const nextDueAt = reddit
  ? redditNextDueAt(String(feed.id), new Date(), markLive)
  : new Date(Date.now() + deferral * 60_000)
```

`interval` is the existing `redditFloor(reddit, effectiveIntervalMinutes(...))` result and keeps its
current meaning. The per-feed override, the doubling per consecutive failure and the 24-hour cap all
keep theirs, and the cap keeps its meaning **literally**, as a ceiling no stamp may exceed.

`Math.min` is not decoration: without it a feed already backed off to the cap would be stamped up to
1485 minutes out, which breaks the cap. Step 4's second test is the one that proves the clamp fires.

The Reddit arm keeps its literal `new Date()` and its existing comment.

**Add FR-A10's comment at this stamp site, immediately above the `const deferral` declaration**, so
it sits with the arithmetic it explains rather than above the whole `nextDueAt` ternary, which also
covers the Reddit arm that this comment does not describe. It must state three things: that an hourly feed now
polls every 60, 75, 90 or 105 minutes, fixed for that feed; that the one-sided direction was chosen
deliberately so Riverbed never polls a host more often than configured, which is the direction this
file's own comments already call "the expensive direction to be wrong in"; and that the rejected
alternative was a centred offset of `{-30, -15, 0, +15}` preserving the mean interval. Name the
rejected alternative, or a later reader re-litigates it from scratch.

**Deliberately not changed, recorded so review does not file it.** The failure log line reads
``poll: ${feed.canonicalUrl} failed (${result.error}); backoff ${interval}m`` and still reports
`interval`, not `deferral`. So a failing hourly feed in bucket 3 logs "backoff 120m" while its stamp
is 165 minutes out. The spec does not ask for this line to change, nothing reads it, and widening
the diff into the logging is out of scope. If it is wanted, it is a follow-up.

### Step 3: verify the code shape, and the trap in its oracle

**Files touched:** none

```
grep -n "now\.getTime()" src/lib/pollFeeds.ts        # expect: no output
grep -c "const now = new Date()" src/lib/pollFeeds.ts # expect: 2
```

After the change, `runPollCycle`'s cycle-level `now` is read **only** by the due query. The two
surviving declarations are one in `fetchAndPersistFeed` and one in `runPollCycle`.

**⚠ Half of this oracle already passes before any edit, and must not be read as evidence.**
Measured on this branch at `ee159e4` on 2026-08-26, before any change:

```
now.getTime():           3
const now = new Date():  2
```

So the count of 2 is a **regression guard** against a third declaration being introduced, not proof
that anything moved. The `now.getTime()` count going 3 to 0 is the half that actually moves, and
AC 6 is the behavioural check this code-shape check is deliberately paired with.

**The trap this creates.** If the fresh per-feed clock is declared as `const now = new Date()`
inside the loop, the count becomes 3 and this oracle fails. Both steps above use `Date.now()`
returning a number, which is also what the spec's own AC 8 snippet does. Keep it that way.

### Step 4: add `src/lib/pollFeedsJitter.test.ts`

**Files touched:** `src/lib/pollFeedsJitter.test.ts` (new)

Four named tests. Reuse the harness from `src/lib/pollFeedsRedditSchedule.test.ts`: the `mkPayload`
double that merges updates into stored docs and answers the subscriptions and due-feed queries, the
`vi.mock` of `./feedClaim`, `./feedFetcher` and `./faviconResolver`, `vi.useFakeTimers()` in
`beforeEach` and `vi.useRealTimers()` in `afterEach`. Copying that harness rather than importing it
matches the file-per-concern convention already in this directory.

**4a. AC 6.** Name it exactly:

```
'a feed later in the cycle is stamped from its own completion instant, not the cycle start'
```

Follow the pattern proven by that file's
`'never writes a nextDueAt that is already past, even when the cycle overruns the slot'`: mock
`fetchFeed` with an implementation that advances `vi.setSystemTime` by a fixed amount per call,
drive one cycle over **three non-Reddit feeds whose ids all sit in bucket 0**, and assert the three
recorded `nextDueAt` values are strictly increasing by the mocked per-fetch elapsed time.

**Sharing a bucket is essential and is the whole reason the ids are named rather than arbitrary.**
Without it, the jitter alone would make the stamps differ and the assertion would pass while proving
nothing about the clock. Verified bucket-0 ids at interval 60, recorded 2026-08-26:

```
feed-1, feed-4, feed-9, feed-11, feed-20, feed-22, feed-23, feed-26
```

Use the first three. Add a comment in the test saying they were chosen by asking the real hash, the
way `distinctSlotIds` does in the neighbouring file, so nobody later assumes the choice was
arbitrary and renames them.

**4b. AC 8, part 1.** Name it exactly:

```
'stamps two feeds in one cycle into different cron buckets'
```

Two non-Reddit feeds, ids `'feed-1'` and `'feed-2'`, one cycle, assert the two stamps differ by
**exactly 45 minutes**. Recorded values at interval 60: `feed-1` is `+0m`, `feed-2` is `+45m`, so
`45 - 0 = 45`. Hold the clock still across the cycle (do not use an advancing `fetchFeed` mock
here), or the completion-instant difference from 4a contaminates the arithmetic.

**4c. AC 8, part 2.** Name it exactly:

```
"never stamps past the 24-hour cap, whatever the feed's jitter bucket"
```

One non-Reddit feed, id `'feed-2'`, `consecutiveFailures: 20`, one **failing** cycle. Assert the
stamp is exactly 1440 minutes out and not 1485.

Worked through, so the fixture is understood rather than copied: a failing poll sets
`failures = 20 + 1 = 21`; `effectiveIntervalMinutes(null, 21)` is `min(60 * 2^21, 1440)` = 1440;
`pollJitterMinutes('feed-2', 1440)` is **45**; `min(1440 + 45, 1440)` = 1440.

**`'feed-2'` is required, not incidental.** It is the bucket-3 fixture at interval 1440. A bucket-0
id would satisfy this assertion without exercising the clamp at all, which is a test that cannot
fail for the reason it exists.

**4d. AC 10, part 3.** Name it exactly:

```
'a Reddit feed is stamped by its slot, with no jitter term'
```

One Reddit feed, one cycle, assert the stamp equals `redditNextDueAt(id, <write instant>, false)`
exactly. Import `redditNextDueAt` from `./redditSchedule` and compute the expectation rather than
hard-coding an instant, so the test stays correct if the fake clock in the file changes.

### Step 5: prove the untouched surfaces are untouched

**Files touched:** `src/lib/pollFeedsRedditSchedule.test.ts` (one assertion and one comment, per the
correction above)

**AC 9.** Run `src/lib/pollFeedsRateLimit.test.ts` and confirm its five existing assertions pass
**unedited**: `mins > 1439 && <= 1441`, `> 179 && <= 181`, `> 479 && <= 481`, `> 59`, and the
`consecutiveFailures` pair. Confirm with `git diff --stat` that the file is absent from the diff.

**⚠ Those five tests are evidence for the fresh clock and are not evidence about the jitter.** That
fixture's feed id is `'f1'`, and `f1` hashes to bucket 0 at every interval those tests use
(verified 2026-08-26: `f1 @ 60m, 180m, 480m, 1440m` all `+0m`). They would pass whether or not
jitter were applied to that branch. Anyone who later wants to change the FR-A8 decision needs a new
fixture id, not these tests. Record that sentence in the phase's Execution log, not only here.

**AC 10, parts 1 and 2.**

```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm test \
  src/lib/pollFeedsRedditSchedule.test.ts src/lib/pollFeedsRedditFloor.test.ts \
  src/lib/redditSchedule.test.ts src/lib/staggerPlan.test.ts
```

Three of those four must be **unedited**. `src/lib/pollFeedsRedditSchedule.test.ts` carries the one
corrected assertion described above and nothing else; verify with `git diff` that the change is
exactly one expected value plus its comment.

Part 2: `src/lib/feedActionsSubreddit.test.ts` →
`'is due immediately, so the next cron fills it'` passes unedited. It asserts
`due >= before - 1000 && due <= Date.now() + 1000`, a window a 15-minute jitter would blow out
immediately, so it is a live guard rather than a formality. This phase does not touch
`feedActions.ts`, so it should be untouched here; phase 3 re-runs it after it does.

### Step 6: AC 7, the negative control

**Files touched:** `src/lib/pollFeeds.ts` (mutated and restored three times; net zero)

Revert each of the three sites from Step 1 and Step 2 back to the cycle `now`, **one at a time**,
and record which **named** assertion fails for each. All three must produce a failure. A site whose
reversion leaves the suite green has no test behind it, and this criterion exists precisely because
the current suite has a proven hole there: `grep -rn "nextDueAt" src/lib/*.test.ts` shows no unit
test asserts the non-Reddit normal-outcome stamp value at all today, and the analogous
two-write-site defect on the Reddit path was caught last time only by a code review, with the note
in `pollFeedsRedditSchedule.test.ts` recording that "reverting the RATE-LIMITED write site alone to
the cycle's `now` left all 855 tests green".

The three sites:

1. the rate-limited branch's non-Reddit `nextDueAt` base (`stampedAt` back to `now.getTime()`);
2. the `Retry-After` delta inside that same branch (`- stampedAt` back to `- now.getTime()`);
3. the normal-outcome non-Reddit stamp (`Date.now()` back to `now.getTime()`).

**Procedure, and the two ways it goes wrong on this repo.**

- **Copy the file before mutating it**, for example `cp src/lib/pollFeeds.ts /tmp/pollFeeds.orig.ts`,
  and restore from the copy. Do **not** revert with `git checkout src/lib/pollFeeds.ts`: at this
  point the phase's own work in that file is uncommitted, and the checkout takes it with the
  mutation.
- **Capture each run's exit code directly.** A pipe or an `if` wrapper resets `$pipestatus`, and a
  harness on this repo has reported PASS while the gate failed ten assertions.

Record in the Execution log, for each of the three: the exact mutation, the test file and the
**named** assertion that failed, and the restored `git diff` showing the file is back. Confirm the
net effect is zero with `git diff src/lib/pollFeeds.ts` matching the state at the end of Step 2.

**If a site's reversion leaves the suite green, stop.** That is a missing test, not a passing
control, and the fix is a new assertion in `pollFeedsJitter.test.ts` rather than a note in the log.

### Step 7: phase green

**Files touched:** none

```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm test 2>&1 | tail -6
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm typecheck; echo "EXIT=$?"
```

Expect **78 files** at the end of this phase, and more than 1146 tests.

The arithmetic, because an earlier version of this line got it wrong. **Phase 1 shipped two new test
files, not one**: `src/lib/pollJitter.test.ts` at its phase close, and `src/lib/scheduleHash.test.ts`
added during its own review-code round 2, which fixed a blocking finding that the `slotOf` and
`hashBucket` refactor had no direct test coverage. So the tree already stands at **77 files, 1146
tests** at `61dc174`, before this phase edits anything, and this phase's one new file
(`src/lib/pollFeedsJitter.test.ts`) takes it to 78.

**Measure the starting count before Step 1 rather than trusting the number above.** Other lanes
commit into this same worktree, and the test total has already moved once without the file count
changing (phase 1 closed at 1141 tests; the tree read 1146 by the time this phase started). The
stable, attributable figure is the **file** count; treat the test total as a floor that must rise,
not as a literal to match.

ACs 17 and 18 are formally owned by phase 4. This is a phase-hygiene check, so a break is found here
rather than two phases later.

## Traceability

| Step | ACs | Functional requirements |
|---|---|---|
| 1 | 5, 9 | FR-A6 (sites 1 and 2), FR-A8 |
| 2 | 5, 8 | FR-A6 (site 3), FR-A7, FR-A10 |
| 3 | 5 | FR-A6 |
| 4 | 6, 8, 10 | FR-A6, FR-A7, FR-A9 |
| 5 | 9, 10 | FR-A8, FR-A9 |
| 6 | 7 | FR-A6 |
| 7 | none (phase hygiene; ACs 17 and 18 belong to phase 4) | none |

Stories advanced: **S1** (each feed stamped from its own completion instant, by ACs 5, 6 and 7),
**S2**, **S4** and **S6** (load spread across the hour, by AC 8, with the cost bounded by phase 1's
AC 4), **S10** (every write site reads the same fresh clock, by ACs 5, 6 and 7) and **S12** (the
Reddit schedule left exactly as it is, by ACs 9 and 10).

## Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| The jitter is added inside `effectiveIntervalMinutes` because it is the smaller diff | Medium | High: leaks into the rate-limited branch **silently**, and the `'f1'` fixture makes the leak invisible to that branch's five tests | FR-A7 rejects it by name; Step 2 puts the clamp at the stamp site; Step 5 records why those five tests cannot detect it. |
| The fresh clock is declared `const now = new Date()` in the loop | Medium | Medium: AC 5's grep count goes to 3 and the oracle fails, and the failure looks like a tooling problem | Step 3 names the trap and both code snippets use `Date.now()`. |
| The `Retry-After` delta and the stamp base read two different clocks | Medium | Low but real: the remainder is measured against a different instant than it is added to | Step 1 requires one shared `stampedAt` and says why. |
| A Reddit sub-branch is "tidied" onto the new clock variable | Medium | High: FR-A6 forbids touching them, and AC 10 part 1 would fail | Stated in Steps 1 and 2. `git diff` on the two `redditNextDueAt` call lines must be empty. |
| The negative control is reverted with `git checkout` | Medium | High: takes the phase's uncommitted work with the mutation | Step 6 requires a file copy and says why. This has happened on this repo. |
| A negative-control site comes back green and is logged as a pass | Low | High: records a control that proves nothing, which is the exact hole this AC exists to close | Step 6 says to stop and add an assertion instead. |
| The one corrected assertion in `pollFeedsRedditSchedule.test.ts` is "fixed" by swapping the fixture id to a bucket-0 one | Medium | Medium: keeps the literal, makes the test blind to the jitter reaching that path | The correction section spells out both options and rejects the id swap, citing the `'f1'` trap. |
| Review flags the unchanged failure log line as a defect | Medium | Low: churn | Step 2 records it as a deliberate, out-of-scope decision with the reasoning. |

## Verification checklist

Run in order. Capture each exit code directly, never through a pipe or an `if`.

1. `grep -n "now\.getTime()" src/lib/pollFeeds.ts` returns no output (AC 5).
2. `grep -c "const now = new Date()" src/lib/pollFeeds.ts` returns 2, understood as a regression guard rather than evidence (AC 5).
3. `grep -c "BACKOFF_CAP_MINUTES" src/lib/pollJitter.ts` still returns 0, and `effectiveIntervalMinutes` in `src/lib/pollFeeds.ts` is unchanged in `git diff` (FR-A7's rejected alternative was not taken).
4. `MONGODB_URL=... pnpm test src/lib/pollFeedsJitter.test.ts` passes all four named tests (ACs 6, 8, 10 part 3).
5. `MONGODB_URL=... pnpm test src/lib/pollFeedsRateLimit.test.ts` passes and `git diff --stat` shows the file absent (AC 9).
6. `MONGODB_URL=... pnpm test src/lib/pollFeedsRedditSchedule.test.ts src/lib/pollFeedsRedditFloor.test.ts src/lib/redditSchedule.test.ts src/lib/staggerPlan.test.ts` passes, with three of the four absent from `git diff --stat` and the fourth showing exactly one changed expected value plus its comment (AC 10 part 1, as corrected).
7. `MONGODB_URL=... pnpm test src/lib/feedActionsSubreddit.test.ts` passes and the file is absent from `git diff --stat` (AC 10 part 2).
8. The three negative-control reversions are recorded in the Execution log, each naming the assertion that failed, and `git diff src/lib/pollFeeds.ts` shows the file restored (AC 7).
9. `MONGODB_URL=... pnpm test` is green at **78 files**, with more tests than the count measured before Step 1, `0 failed`, `0 skipped`. (78, not 77: phase 1 shipped two test files, `pollJitter.test.ts` and `scheduleHash.test.ts`, so the pre-phase tree is already at 77 files / 1146 tests. See Step 7.)
10. `MONGODB_URL=... pnpm typecheck; echo "EXIT=$?"` prints `EXIT=0`.

## Execution log

### Step 1: the rate-limited branch reads one fresh clock — 2026-08-26

Pin: `model: "opus"`. Resumable agent id: `a255c2ade5d0336d8`.

Write scope check: `git status --porcelain` after the step showed only `M src/lib/pollFeeds.ts`.
Matches the declared `Files touched:` exactly.

```
$ grep -n "now\.getTime()" src/lib/pollFeeds.ts
489:      : new Date(now.getTime() + interval * 60_000)
```

One remaining hit, the normal-outcome site Step 2 owns; down from 3 before this step. The
rate-limited branch's two former `now.getTime()` reads are now one shared `stampedAt = Date.now()`.

```
$ grep -c "const now = new Date()" src/lib/pollFeeds.ts
2
$ pnpm test src/lib/pollFeedsRateLimit.test.ts
 Test Files  1 passed (1)
      Tests  24 passed (24)
$ git diff --stat -- src/lib/pollFeedsRateLimit.test.ts
(empty)
$ pnpm typecheck
EXIT=0
```

The Reddit arm's `redditNextDueAt(...)` call and its AC 9a comment are byte-identical, confirmed by
reading the diff: they appear only as unchanged context. The branch's comment now records FR-A8's
three reasons and explicitly retires the cap-based argument, per the plan's requirement.

Gate met.

### Step 2: the normal-outcome branch gets the fresh clock, the jitter and the clamp — 2026-08-26

Pin: `model: "opus"`. Resumable agent id: `a8fcdc68166345728`.

Write scope check: `git status --porcelain` after the step showed only `M src/lib/pollFeeds.ts`.
Matches the declared `Files touched:` exactly.

```
$ pnpm typecheck
EXIT=0
```

The Reddit arm's `redditNextDueAt(String(feed.id), new Date(), markLive)` call and its existing
comment are byte-identical, confirmed as unchanged context in the diff. `effectiveIntervalMinutes`
is untouched (FR-A7's rejected alternative was not taken). The out-of-scope failure log line still
reports `interval`, not `deferral`, per the plan's explicit instruction to leave it. FR-A10's
comment sits immediately above `const deferral`, naming the 60/75/90/105 outcome, the "expensive
direction to be wrong in" rationale (quoting the phrase already used at the rate-limited branch),
and the rejected centred-offset alternative by name.

Gate met.

### Step 3: verify the code shape — 2026-08-26

Pin: none (session-run, no code change; `Files touched: none` per the plan).

```
$ grep -n "now\.getTime()" src/lib/pollFeeds.ts
(no output)
$ grep -c "const now = new Date()" src/lib/pollFeeds.ts
2
$ grep -c "BACKOFF_CAP_MINUTES" src/lib/pollJitter.ts
0
$ pnpm typecheck
EXIT=0
```

`now.getTime()` went 3 (baseline) to 1 (after Step 1) to 0 (after Step 2), confirming `runPollCycle`'s
cycle-level `now` is now read only by the due query. The surviving two `const now = new Date()`
declarations are `fetchAndPersistFeed`'s and the due-query one in `runPollCycle`, both outside this
phase's scope, per the plan's own regression-guard framing (the count alone is not evidence; the
`now.getTime()` count going to 0 is what moved). `effectiveIntervalMinutes` remains cap-agnostic on
the jitter side too, confirmed by the zero-count grep on `pollJitter.ts`.

Gate met.

### Step 4: add `src/lib/pollFeedsJitter.test.ts` — 2026-08-26

Pin: `model: "opus"`. Resumable agent id: `a9222c07650726de9`.

Write scope check: `git status --porcelain` after the step showed only
`?? src/lib/pollFeedsJitter.test.ts`. Matches the declared `Files touched:` exactly.

All fixture values were independently re-derived against the real `src/lib/pollJitter.ts` and
`src/lib/scheduleHash.ts` before writing, not copied on trust: the bucket-0 id set at interval 60,
`pollJitterMinutes('feed-1', 60) === 0`, `pollJitterMinutes('feed-2', 60) === 45`,
`pollJitterMinutes('feed-2', 1440) === 45`, and the spec-correction premise
`pollJitterMinutes('plain-1', 60) === 45` that Step 5 depends on. Each is additionally asserted
inside the test file as a fixture guard.

```
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm test src/lib/pollFeedsJitter.test.ts
 Test Files  1 passed (1)
      Tests  4 passed (4)
$ pnpm typecheck
EXIT=0
```

Mutation-tested all four, each reverted from a scratchpad copy and restored, never `git checkout`:
reverting the normal-outcome stamp to `now.getTime()` fails only 4a; dropping the jitter term from
`deferral` fails only 4b; removing the `BACKOFF_CAP_MINUTES` clamp fails only 4c; adding jitter to
the Reddit arm fails only 4d. `git diff --stat src/lib/pollFeeds.ts` empty after each restore.

Gate met.

### Step 5: prove the untouched surfaces are untouched — 2026-08-26

Pin: `model: "opus"`. Resumable agent id: `ac35dfeca68deef24`.

Write scope check: `git status --porcelain` shows exactly `M src/lib/pollFeedsRedditSchedule.test.ts`,
matching the declared scope. `git diff` on that file is exactly one changed expected value plus its
comment (7 lines, 5 insertions, 2 deletions), nothing else. The fixture id stayed `'plain-1'`; it
was not swapped for a bucket-0 id.

`pollJitterMinutes('plain-1', 60)` independently re-derived by two routes (manual SHA-256 bucket
arithmetic, and calling the real module) both give 45, confirming `00:00 + 60 + 45 = 01:45` is the
correct post-fix stamp.

```
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm test \
  src/lib/pollFeedsRateLimit.test.ts src/lib/pollFeedsRedditSchedule.test.ts \
  src/lib/pollFeedsRedditFloor.test.ts src/lib/redditSchedule.test.ts \
  src/lib/staggerPlan.test.ts src/lib/feedActionsSubreddit.test.ts
 Test Files  6 passed (6)
      Tests  79 passed (79)
```

`git diff --stat` confirms `pollFeedsRateLimit.test.ts`, `pollFeedsRedditFloor.test.ts`,
`redditSchedule.test.ts`, `staggerPlan.test.ts`, and `feedActionsSubreddit.test.ts` are all absent
from the diff (unedited); `pollFeedsRedditSchedule.test.ts` carries only the one corrected
assertion. The named assertions `'leaves a non-Reddit feed on the ordinary interval'` and
`'is due immediately, so the next cron fills it'` both pass individually, not just as part of a
file-level count.

**Recorded per the plan's explicit instruction:** the five `pollFeedsRateLimit.test.ts` assertions
are evidence for the fresh clock and are NOT evidence about the jitter. That fixture's id is `'f1'`,
which is bucket 0 at 60m, 180m, 480m and 1440m, so those tests pass whether or not jitter reaches
the rate-limited branch. Anyone later changing the FR-A8 decision (whether that branch should
receive jitter) needs a new fixture id, not these tests.

Gate met.

### Step 6: AC 7, the negative control — 2026-08-26

Pin: `model: "opus"`. Resumable agent id: `a84b33baaf9f2a18c`.

**First pass found the exact hole the plan's Risks table warned about.** Reverting site 1 (the
rate-limited stamp base, `stampedAt` back to `now.getTime()`) and site 2 (the `Retry-After` delta,
`- stampedAt` back to `- now.getTime()`) each left the full suite green: `src/lib/pollFeedsRateLimit.test.ts`'s
five assertions are tolerance windows of about a minute against real timers with no clock advance,
so a sub-millisecond shift cannot move any of them. Per the plan's explicit instruction ("If a
site's reversion leaves the suite green, stop... the fix is a new assertion in
`pollFeedsJitter.test.ts`"), this was not logged as a passing control. Site 3 (the normal-outcome
stamp, `Date.now()` back to `now.getTime()`) failed correctly on the first pass, naming
`'a feed later in the cycle is stamped from its own completion instant, not the cycle start'`.

**Remedy, per the plan's own prescription:** two new named tests added to
`src/lib/pollFeedsJitter.test.ts` (extending that step's write scope, since the fix belongs there
by the plan's own words), each isolating one site with an advancing-clock `fetchFeed` mock:

- `'the rate-limited stamp base reads a fresh clock, not the cycle start'` — a 429 with no usable
  `Retry-After`, so `Math.max` picks `ownInterval` and the delta term is dead, isolating the test to
  site 1 only.
- `'the Retry-After remainder is measured against the same fresh clock it is added to'` — a 429
  whose `Retry-After` beats `ownInterval`, so the remainder term drives the stamp.

**Fixture id deviation, deliberate and correct.** The plan's other rate-limit tests use `f1`
(bucket 0), but bucket 0 would make these new tests blind to an FR-A8 jitter leak (the exact trap
that branch's own comment warns about). The implementer used `feed-2` (bucket 3, +45m at interval
60) instead, guarded in-test with `expect(pollJitterMinutes('feed-2', 60)).toBe(45)`, so the exact-
value assertions also serve as the FR-A8 no-jitter guard. Session concurs this is the correct call,
not a deviation to revert.

**Full re-run with the new tests as oracle**, copy-before-mutate throughout (`cp` to scratchpad,
never `git checkout`), every exit code captured directly:

| Site | Mutation | Result |
|---|---|---|
| 1, stamp base | `stampedAt` → `now.getTime()` | FAILS. `'the rate-limited stamp base...'`: `expected 1785978000000 to be 1785978420000` (the 420000ms gap is exactly the mocked 7-minute elapse). |
| 2, Retry-After delta | `- stampedAt` → `- now.getTime()` | FAILS, exactly one test, clean isolation. `'the Retry-After remainder...'`: `expected 1785986040000 to be 1785985620000`. |
| 3, normal-outcome stamp | `Date.now()` → `now.getTime()` | FAILS (proven on the first pass). `'a feed later in the cycle...'`: `expected 1785978000000 to be 1785978420000`. |

```
$ git diff src/lib/pollFeeds.ts
(empty — 0 bytes, restored)
$ shasum src/lib/pollFeeds.ts
631ebb35d7d2f6b864386121bb4362bdc3fac785   (identical to the pre-step-6 copy)
$ git status --porcelain
 M src/lib/pollFeedsJitter.test.ts
$ pnpm test
 Test Files  78 passed (78)
      Tests  1152 passed (1152)
$ pnpm typecheck
EXIT=0
```

Gate met, after closing a real coverage hole the plan itself predicted and the negative control
correctly caught.

### Step 7: phase green — 2026-08-26

Pin: none (session-run, no code change; `Files touched: none` per the plan).

```
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm test
 Test Files  78 passed (78)
      Tests  1152 passed (1152)
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm typecheck
EXIT=0
```

78 files, exactly the target the plan's own corrected arithmetic set (77 pre-phase, +1 for
`pollFeedsJitter.test.ts`; the file's two new negative-control tests added to that same file, not a
new one). 0 failed, 0 skipped.

Gate met. Phase 2 complete: all 7 steps landed with recorded evidence, all AC 5-10 gates verified,
one real coverage hole found and closed by the negative control itself.

## Review log

- 2026-08-26 — review-plan — changes requested — 1 blocking / 1 advisory (pass 1, bucket A: stale end-of-phase file count fixed by the pinned plan author; advisory: FR-A10 comment placement resolved)
- 2026-08-26 — review-plan — approved — 0 blocking / 0 advisory (pass 2, cap reached, confirms pass 1's fixes and finds nothing new)
- 2026-08-26 — review-code — approved — 0 blocking / 5 advisory (round 1, commit range 61dc174..c087a65, independently reproduced every negative-control mutation and the coverage-hole fix)
