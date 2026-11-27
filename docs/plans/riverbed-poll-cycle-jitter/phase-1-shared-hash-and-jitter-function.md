---
title: "Phase 1: the shared hash bucket and the jitter function"
status: approved
spec: ../../specs/poll-cycle-per-feed-jitter.md
phase: 1
jira: RVBD-93
created: 2026-08-26
updated: 2026-08-26
---

# Phase 1: the shared hash bucket and the jitter function

Two new pure modules and one behaviour-preserving refactor. Nothing in the application calls
`pollJitterMinutes` when this phase ends, so the phase changes no runtime behaviour at all. That
is deliberate: it makes AC 1's oracle ("the Reddit tests pass unedited") a clean signal in a diff
that touches nothing else, and it commits the exact fixture literals that phases 2 and 3 cite
rather than re-derive.

Spec review round 1 lost two of its six blocking findings (B2 and B3) to re-derived fixtures. Every
literal in this phase was reproduced against the real hash while this plan was written, and the
reproduction is pasted in Step 3 so the implementer compares rather than recomputes.

## AC ledger

| AC | Owned here | Proven by |
|---|---|---|
| 1 | Yes | Step 1. `src/lib/scheduleHash.test.ts` pins four absolute `slotOf` values as literals; that pin is what proves equivalence. `src/lib/pollFeedsRedditSchedule.test.ts` and `src/lib/redditSchedule.test.ts` additionally pass with zero edits, which shows no regression in the outputs they exercise but is not sufficient on its own (see the review-code fix entry in the Execution log). |
| 2 | Yes | Steps 2 and 3. `src/lib/pollJitter.ts` matches the spec signature; `src/lib/pollJitter.test.ts` pins the interval table, the five canonical-URL values, `pollJitterMinutes('feed-2', 60) === 45` and repeat-call equality. |
| 3 | Yes | Step 3. The two fixed-population count objects asserted as literals. |
| 4 | Yes | Step 3. The named sweep test over every integer interval from 1 to 1440. |

ACs 5 to 18 are owned by later phases and must not be attempted here. In particular, **do not touch
`src/lib/pollFeeds.ts`, `src/collections/Feeds.ts` or `src/lib/feedActions.ts` in this phase.** A
call site added early would make phase 2's negative control (AC 7) untrustworthy, because the
mutation would no longer be the only change in the file.

## Design questions from the spec

None open for this phase. The one open question in the spec (FR-B4) belongs to phase 3 and is
already resolved there; see `_overview.md`, correction 1.

Two decisions the spec already settled, restated so they are not re-litigated at implement time:

1. **The jitter is one-sided, never centred.** `{0, +15, +30, +45}`, not `{-30, -15, 0, +15}`. The
   rejected alternative preserves the mean interval but polls some feeds twice as often as
   configured, and FR-A10 requires the rejection to be named in the source comment at the stamp
   site (phase 2, Step 2). AC 13's existing assertion,
   `expect(due).toBeGreaterThanOrEqual(before + 60 * 60 * 1000)`, is one-sided and survives only
   because of this choice.
2. **The function is cap-agnostic.** `pollJitterMinutes` returns a raw offset and must not import
   or reference `BACKOFF_CAP_MINUTES`. Clamping belongs to the caller (FR-A7), and the phase 3
   caller has no backoff policy at all.

## Steps

### Step 1: extract `hashBucket` and refactor `slotOf` onto it

**Files touched:** `src/lib/scheduleHash.ts` (new), `src/lib/redditSchedule.ts`

Create `src/lib/scheduleHash.ts` exporting exactly one function:

```ts
export function hashBucket(seed: string, buckets: number): number
// = createHash('sha256').update(seed).digest().readUInt32BE(0) % buckets
```

FR-A1 constrains it: pure in its two arguments, no clock, no environment, no state, and the hash
pinned to SHA-256 **by name in the source** so the implementation and its tests cannot drift onto
different functions. The docblock must state that collisions are accepted rather than prevented:
the guarantee is that seeds do not all map to one bucket, never that any two seeds differ.

Then change `slotOf` in `src/lib/redditSchedule.ts` to `hashBucket(feedId, SLOT_COUNT)` and drop
the now-unused `createHash` import from that file. Move the existing comment block above `slotOf`
(the one explaining the first-4-bytes derivation and the collision policy) into `scheduleHash.ts`
where the derivation now lives, leaving `slotOf` with a one-line comment pointing at the shared
helper. Do not leave the full explanation in both files: two copies of a rule is the drift this
extraction exists to prevent.

**Why this extraction exists, for the docblock.** `src/lib/redditHostClass.ts`'s own docblock
already names a hand-copied predicate as a defect class in this repo, and
`scripts/stagger-next-due.ts` records that a `.mjs` version of it had to hand-copy the hostname
test. Adding a second hash derivation for the poll jitter would be the same defect in a new place.
Say that in `scheduleHash.ts`, and cite `redditHostClass.ts` by symbol name.

**Verification, and what each half actually proves.**

```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 \
  pnpm test src/lib/pollFeedsRedditSchedule.test.ts src/lib/redditSchedule.test.ts
```

Both files must pass **with zero edits**. That is a necessary condition, not a sufficient one, and
review-code round 2 proved the difference: mutating `slotOf` to `hashBucket(feedId + 'x',
SLOT_COUNT)` leaves both files green. Their Reddit assertions are self-referential, comparing a
`nextSlotOccurrence` or `redditNextDueAt` result against a value derived from the same `slotOf`, so
a wrong bucket moves both sides of the comparison at once. `redditSchedule.test.ts`'s three `slotOf`
tests do not close that: `'is stable across runs'` is the tautology `slotOf(x) === slotOf(x)`, and
`'lands inside the grid'` and `'distributes across the grid rather than concentrating'` are
satisfied by any well-spread wrong hash.

**Equivalence is therefore proven by `src/lib/scheduleHash.test.ts`**, which pins four absolute
`slotOf` values as literals — the only values in `src/` or `scripts/` that a changed derivation
cannot move along with them:

```
slotOf('feed-abc') === 4
slotOf('feed-1') === 24
slotOf('f1') === 36
slotOf('68a1f0c2d4e5a6b7c8d9e0f1') === 8
```

Confirm with `git diff --stat` that neither of the two pre-existing test files appears in the diff.
A passing run over an edited test file proves nothing.

**Recorded equivalence check, run 2026-08-26 while this plan was written.** The implementer does
not need to re-derive this, only to reproduce it if the tests surprise them:

```
slotOf === hashBucket(id, 72) over 5000 ids: true
```

### Step 2: add `src/lib/pollJitter.ts`

**Files touched:** `src/lib/pollJitter.ts` (new)

Exactly the spec's AC 2 shape, importing `hashBucket` from Step 1:

```ts
export const POLL_JITTER_STEP_MINUTES = 15   // the cron cadence
export const POLL_JITTER_MAX_BUCKETS = 4     // one hour of cron ticks

export const jitterBucketCount = (intervalMinutes: number): number =>
  Math.max(1, Math.min(POLL_JITTER_MAX_BUCKETS,
    Math.floor(intervalMinutes / POLL_JITTER_STEP_MINUTES)))

export const pollJitterMinutes = (seed: string, intervalMinutes: number): number => {
  const buckets = jitterBucketCount(intervalMinutes)
  return buckets <= 1 ? 0 : hashBucket(seed, buckets) * POLL_JITTER_STEP_MINUTES
}
```

`seed` is typed `string`, not a feed id, and FR-A5 requires the docblock to say why: the two call
sites have different keys available. The poll cycle passes `String(feed.id)` (phase 2) and the
create path has no id yet and passes `canonicalUrl` (phase 3), because under the mongoose adapter
the document id does not exist until insert. The contract is bucket **dispersion across a
population**, not bucket **identity for a given feed**, so a feed seeded on `canonicalUrl` at
creation and on `feed.id` at its first poll may change bucket exactly once. That single move is
permitted and is not a defect. Say so in the docblock, or someone will later "fix" it.

Document the five load-bearing properties in the module docblock, since FR-A4 lists them and each
one is separately asserted in Step 3:

- **Non-negative.** The offset is only ever added, so a feed is never polled earlier than its
  configured interval.
- **Quantised to the cron tick.** Always a whole multiple of 15 minutes. A sub-tick offset would be
  invisible on the cron grid and would achieve nothing.
- **Bounded at 45 minutes.** Never more than three cron ticks past the configured interval, at any
  interval value including the 24-hour backoff cap.
- **Pure and stable.** No `Math.random()`, no clock read. A feed's effective period is constant
  rather than noisy.
- **Cap-agnostic.** No reference to `BACKOFF_CAP_MINUTES`. Clamping the sum is the caller's job.

The docblock must also carry FR-A10's cost statement in one line: an hourly feed polls every 60,
75, 90 or 105 minutes, fixed for that feed, and the one-sided direction was chosen so Riverbed
never polls a host more often than configured.

### Step 3: add `src/lib/pollJitter.test.ts`

**Files touched:** `src/lib/pollJitter.test.ts` (new)

Pin every value below as a literal. All of them were reproduced against the real hash on
2026-08-26 while this plan was written, and the raw output is pasted so the implementer compares
rather than recomputes. **If any value here disagrees with what the implementation produces, stop
and report it.** Do not adjust a fixture to match the code; that is how B2 and B3 reached spec
review.

**3a. The interval table (AC 2, the bucket-count property).**

```
interval 5m -> 1 bucket(s), max jitter 0m
interval 14m -> 1 bucket(s), max jitter 0m
interval 15m -> 1 bucket(s), max jitter 0m
interval 29m -> 1 bucket(s), max jitter 0m
interval 30m -> 2 bucket(s), max jitter 15m
interval 45m -> 3 bucket(s), max jitter 30m
interval 60m -> 4 bucket(s), max jitter 45m
interval 120m -> 4 bucket(s), max jitter 45m
interval 240m -> 4 bucket(s), max jitter 45m
interval 1440m -> 4 bucket(s), max jitter 45m
```

The rows at 15 and 29 are the ones doing real work: `jitterBucketCount` returning 1 below a
30-minute interval is what keeps `scripts/gate-poll.mjs`'s two five-minute assertions green in
phase 4 without editing that gate (AC 14). Do not drop them for being "obvious".

**3b. The canonical-URL seeds at interval 60 (AC 2).**

```
https://example.com/rss                        -> +30m
https://daringfireball.net/feeds/main          -> +0m
https://simonwillison.net/atom/everything      -> +45m
https://www.theverge.com/rss/index.xml         -> +15m
https://blog.example.com/feed.xml              -> +0m
```

The first four land in all four buckets, which is why they are the fixtures phase 3 reuses for
AC 11 and AC 13.

**⚠ Every URL seed is a canonical URL, scheme included.** `canonicalizeFeedUrl` lowers the host,
strips the fragment, drops `utm_*` params and strips a trailing path slash, but it **preserves the
scheme** and returns `url.toString()`. So Daring Fireball is stored as
`https://daringfireball.net/feeds/main`, not `daringfireball.net/feeds/main`, and Simon Willison's
`https://simonwillison.net/atom/everything/` is stored with the trailing slash gone. A scheme-less
or trailing-slashed fixture is a different string and therefore a different bucket. This exact
substitution was blocking finding B3 in spec review round 1.

**3c. The feed-id seeds at interval 60 (AC 2).**

```
68a1f0c2d4e5a6b7c8d9e0f1     -> +0m
68b2e1d3c5f6a7b8c9d0e1f2     -> +30m
feed-1                       -> +0m
feed-2                       -> +45m
feed-3                       -> +45m
feed-4                       -> +0m
```

Plus the two values phase 2 depends on, asserted here so phase 2 can cite them:

```
feed-2 @ 1440m -> +45m          (the bucket-3 fixture AC 8's clamp assertion needs)
f1 @ 60m / 180m / 480m / 1440m -> +0m   (the AC 9 trap: bucket 0 at every interval)
```

**3d. Repeat-call equality (AC 2, the purity property).** Call `pollJitterMinutes` twice with the
same arguments and assert equality, for at least one seed. The spec records this as
`repeat call equal: true`.

**3e. The named non-negativity sweep (AC 4).** The test name must be exactly
`'never returns a negative offset, at any interval from 1 to 1440'`. Loop every integer interval in
that range for a fixed set of seeds and assert `pollJitterMinutes(seed, i) >= 0 &&
pollJitterMinutes(seed, i) <= 45`. Add the quantisation assertion in the same loop
(`% POLL_JITTER_STEP_MINUTES === 0`), since it is the same sweep and the property is separately
load-bearing.

Recorded run over seeds `feed-1`, `feed-2`, `f1` and `https://example.com/rss`, all 1440 intervals
each: `violations: 0`.

**3f. The multinomial split (AC 3), two count objects as literals.**

```
FIXED 24-id population (feed-01..feed-24), interval 60: {"0":9,"15":5,"30":4,"45":6}
n=200 fixed population feed-001..feed-200, interval 60: {"0":60,"15":38,"30":43,"45":59}
```

Note the zero-padding: `feed-01` to `feed-24` for the first, `feed-001` to `feed-200` for the
second. A different padding is a different string and a different bucket.

**⚠ Do not assert `no bucket holds more than ceil(n / 4)`.** That bound is borrowed from
`scripts/stagger-next-due.ts`, which assigns a uniform spread, and it is **not satisfiable by a
hash**. At n = 200 the worst bucket is 60 against a `ceil(n/4)` of 50. AC 3 states the split is
multinomial precisely so this is decided here rather than discovered by a failing test later.

Add a comment in the test file recording why the product-level claim is probabilistic, with the
measured figures from the spec, so a later reader does not mistake the literals for a guarantee:

```
n=20:  P(worst bucket > n/2) = 1.577%  |  P(some bucket empty) = 1.254%
n=63:  P(worst bucket > n/2) = 0.004%  |  P(some bucket empty) = 0.000%  |  measured worst 52.4%
n=150: P(worst bucket > n/2) = 0.000%  |  P(some bucket empty) = 0.000%
```

Those come from 200 000 populations per size. A maximum sampled over a sweep is a draw from an
unbounded tail, not a bound: at n = 63 a 20 000-population sweep contains at least one population
over half with probability `1 - (1 - 0.00004)^20000` = 55.1%, which is why one sweep reported a
49.2% maximum and the next reported over 50%. That reconciliation was blocking finding B1.

### Step 4: record the corrected suite baseline, and close the phase

**Files touched:** none (this phase file only, in its Execution log)

Run and paste into the Execution log:

```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm test 2>&1 | tail -6
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm typecheck; echo "EXIT=$?"
```

**The spec's recorded baseline of 72 files and 1097 tests is stale.** Measured on this branch at
`ee159e4` on 2026-08-26: **75 files, 1113 tests**. See `_overview.md`, correction 2. After this
phase's one new test file the count should read **76 files**. Record the actual numbers; do not
copy these.

`pnpm typecheck` must exit 0. Both new modules are pure TypeScript with no Payload types, so a
failure here is a real error rather than an environment problem.

## Traceability

| Step | ACs | Functional requirements |
|---|---|---|
| 1 | 1 | FR-A1, FR-A2 |
| 2 | 2 | FR-A3, FR-A4, FR-A5, FR-A10 (source comment half) |
| 3 | 2, 3, 4 | FR-A4 (all five properties), FR-F2 |
| 4 | none (phase hygiene; ACs 17 and 18 are owned by phase 4) | none |

Stories advanced: **S8** (deterministic jitter derived from the feed id, so a test can assert an
exact `nextDueAt` with no stubbed random source) and **S9** (reuse the existing hash-derived
pattern rather than introduce a third scheduling idea alongside `redditNextDueAt` and
`planStagger`). Both are proven entirely inside this phase, by AC 2 and AC 1 respectively.

## Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| The `slotOf` refactor changes output for some input, silently | Low | High: every Reddit feed's daily slot moves at once | `src/lib/scheduleHash.test.ts` pins four absolute `slotOf` values as literals, and a mutation negative control confirms it fails when the derivation changes. The two pre-existing test files passing **unedited** is a secondary check only: review-code round 2 showed they stay green under a mutated `slotOf`, because their assertions are self-referential. Confirm with `git diff --stat` that neither appears in the diff. |
| A fixture is quietly adjusted to match the code | Medium | High: pins a value the product never produces, which is exactly B2 and B3 | Step 3 states the rule explicitly: a disagreement is reported, never patched. Every literal is pasted from a recorded run. |
| A scheme-less or differently-padded seed creeps into a fixture | Medium | Medium: a different string, a different bucket, an arithmetic claim that does not follow | The warning in 3b, plus the padding note in 3f. Both are the same defect class and both already reached spec review once. |
| Someone asserts `ceil(n/4)` on the bucket split | Medium | Medium: a test that cannot pass, blamed on the implementation | 3f states the bound is unsatisfiable by a hash and gives the counterexample (60 against 50 at n = 200). |
| `BACKOFF_CAP_MINUTES` gets imported into `pollJitter.ts` as "obviously needed" | Low | High: leaks the poller's backoff policy into a function phase 3 calls with no backoff policy, and makes FR-A7's clamp unenforceable at the stamp site | The cap-agnostic property is in the docblock and in the AC ledger. Phase 2's Step 2 is where the clamp belongs. |
| The phase adds a call site "while we are in there" | Low | High: makes phase 2's negative control untrustworthy | Stated in the AC ledger. `git diff --name-only` at phase close must list only the four files in the Files-touched lines above. |

## Verification checklist

Run in order. Capture each exit code directly, never through a pipe or an `if`.

1. `MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm test src/lib/scheduleHash.test.ts` passes (AC 1). **This is the item that proves the equivalence**, because it pins four absolute `slotOf` values as literals. `MONGODB_URL=... pnpm test src/lib/pollFeedsRedditSchedule.test.ts src/lib/redditSchedule.test.ts` must also pass, which shows no regression in the outputs those two files exercise, but is not sufficient on its own: both stay green under a mutated `slotOf`.
2. `git diff --stat src/lib/pollFeedsRedditSchedule.test.ts src/lib/redditSchedule.test.ts` is empty. Necessary but **not sufficient** for AC 1: an empty diff proves no test was weakened to make something pass, and nothing more. The equivalence proof is item 1's literal pin.
3. `MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm test src/lib/pollJitter.test.ts` passes, covering the interval table, the five canonical-URL values, the six feed-id values, `feed-2 @ 1440 -> 45`, the four `f1` values, repeat-call equality, the named 1-to-1440 sweep and the two population count objects (ACs 2, 3, 4).
4. `grep -c "sha256" src/lib/scheduleHash.ts` returns at least 1, and `grep -c "createHash" src/lib/redditSchedule.ts` returns 0 (FR-A1's named-hash pin, and the import actually removed).
5. `grep -c "BACKOFF_CAP_MINUTES" src/lib/pollJitter.ts` returns 0 (FR-A4's cap-agnostic property).
6. `git diff --name-only ee159e4 -- src/ docs/` lists exactly these five source files — `src/lib/scheduleHash.ts`, `src/lib/scheduleHash.test.ts`, `src/lib/pollJitter.ts`, `src/lib/pollJitter.test.ts`, `src/lib/redditSchedule.ts` — plus this plan file and `docs/review-findings.md`. No call site added. (`scheduleHash.test.ts` joined the list in the review-code round 2 fix. `docs/review-findings.md` is the reviewer's own running artifact, not phase code; it rides the same commits and is expected here.)
7. `MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm test` is green. Measured after the round-2 fix: **77 files, 1141 tests**, against the 76 files / 1140 tests recorded at phase close, the difference being this phase's second new test file and its single `it` block.
8. `MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm typecheck; echo "EXIT=$?"` prints `EXIT=0`.

## Execution log

### Step 1: extract `hashBucket` and refactor `slotOf` onto it — 2026-08-26

Pin: `model: "opus"`. Resumable agent id: `a125210c54de8a865`.

Write scope check: `git status --porcelain` after the step showed only
`M src/lib/redditSchedule.ts` and `?? src/lib/scheduleHash.ts` (plus the pre-existing untracked
spec/plan files from before this phase started). Matches the declared `Files touched:` exactly.

```
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 \
    pnpm test src/lib/pollFeedsRedditSchedule.test.ts src/lib/redditSchedule.test.ts

 Test Files  2 passed (2)
      Tests  26 passed (26)
   Duration  175ms

$ git diff --stat src/lib/pollFeedsRedditSchedule.test.ts src/lib/redditSchedule.test.ts
(empty — neither test file appears in the diff)

$ grep -c "sha256" src/lib/scheduleHash.ts
1
$ grep -c "createHash" src/lib/redditSchedule.ts
0
```

Both test files pass unedited. **Corrected by review-code round 2 (see the fix entry below): that
confirms no regression in the outputs those two files exercise, but it does not prove equivalence.**
Both stay green under a mutated `slotOf`. The equivalence proof is `src/lib/scheduleHash.test.ts`'s
four literal pins plus the mutation negative control recorded below.

`hashBucket` is pinned to `createHash('sha256')` literally in `scheduleHash.ts`, and the
`node:crypto` import is gone from `redditSchedule.ts`.

Committed as `0bd86b9`.

### Step 2: add `src/lib/pollJitter.ts` — 2026-08-26

Pin: `model: "opus"`. Resumable agent id: `a43668f3f3fd17ab5`.

Write scope check: `git status --porcelain` after the step showed only `A src/lib/pollJitter.ts`
(intent-to-add) alongside the same pre-existing untracked spec/plan files noted in Step 1. Matches
the declared `Files touched:` exactly.

```
$ grep -c "BACKOFF_CAP_MINUTES" src/lib/pollJitter.ts
0

$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm typecheck; echo "EXIT=$?"
> tsc --noEmit
EXIT=0
```

One implementation decision worth recording: the packaged inputs for this step suggested that
naming `BACKOFF_CAP_MINUTES` literally inside a comment would be acceptable, since the mechanical
constraint is "don't import or use the cap policy." The implementer correctly overrode that
suggestion, because `grep -c` cannot distinguish a comment from code and this phase's own
verification checklist item 5 (and phase 2's re-run of the same check) requires the literal count
to be exactly 0. The docblock documents the cap-agnostic property fully, describing the constant by
role ("the poller's 24-hour backoff cap constant") rather than by name, which keeps both gates
honest without weakening the documentation FR-A4 requires.

`jitterBucketCount` and `pollJitterMinutes` match the spec's exact signatures. Sanity-checked by the
implementer against a scratch script (deleted after use) against the recorded values: `interval 5m
-> 1 bucket, 0m`, `interval 30m -> 2 buckets, 15m`, `interval 60m -> 4 buckets, 45m`,
`pollJitterMinutes('feed-2', 60) === 45` — all four matched.

Committed as `39e850b`.

### Step 3: add `src/lib/pollJitter.test.ts` — 2026-08-26

Pin: `model: "opus"`. Resumable agent id: `a0f4c9a87d0e6502f`.

Write scope check: `git status --porcelain` after the step showed only
`?? src/lib/pollJitter.test.ts`, alongside the same pre-existing untracked spec/plan files.
Matches the declared `Files touched:` exactly.

```
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm test src/lib/pollJitter.test.ts

 Test Files  1 passed (1)
      Tests  27 passed (27)
   Duration  187ms
```

Every pinned literal in the plan (the 10-row interval table including the 15m and 29m rows, the
five canonical-URL seeds, the six feed-id seeds, `feed-2 @ 1440m -> +45m`, the four `f1` values, the
repeat-call equality check, the named non-negativity/quantisation sweep from 1 to 1440, and both
multinomial split count objects) matched the real implementation on the first run. No fixture value
was adjusted to match the code. The implementer additionally mutation-tested the file (breaking the
24-id count literal and the quantisation assertion, confirming both failed as required, then
restoring the clean file), which is recorded here as extra evidence the assertions are load-bearing
rather than vacuous.

Committed as `58d450d`.

### Step 4: record the corrected suite baseline, and close the phase — 2026-08-26

No files touched (phase file only). Full verification checklist run after Step 3's commit:

```
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm test 2>&1 | tail -6

 Test Files  76 passed (76)
      Tests  1140 passed (1140)
   Start at  18:33:33
   Duration  7.97s (transform 2.35s, setup 567ms, import 5.98s, tests 14.06s, environment 1.45s)

$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm typecheck; echo "EXIT=$?"
> tsc --noEmit
EXIT=0
```

**76 files, 1140 tests** — up from the corrected baseline of 75 files / 1113 tests recorded in the
plan (itself already updated from the spec's stale 72/1097), by exactly the one new test file this
phase adds (`src/lib/pollJitter.test.ts`), consistent with Steps 1-3 adding zero other test files.

Full verification checklist, all eight items:

1. `pnpm test src/lib/pollFeedsRedditSchedule.test.ts src/lib/redditSchedule.test.ts` — passes, 26/26 (Step 1 evidence above).
2. `git diff --stat` on those two files — empty (Step 1 evidence above).
3. `pnpm test src/lib/pollJitter.test.ts` — passes, 27/27, covering every named case (Step 3 evidence above).
4. `grep -c "sha256" src/lib/scheduleHash.ts` = 1; `grep -c "createHash" src/lib/redditSchedule.ts` = 0 (Step 1 evidence above).
5. `grep -c "BACKOFF_CAP_MINUTES" src/lib/pollJitter.ts` = 0 (Step 2 evidence above).
6. `git diff --name-only ee159e4 --cached -- src/` lists exactly `src/lib/pollJitter.test.ts`,
   `src/lib/pollJitter.ts`, `src/lib/redditSchedule.ts`, `src/lib/scheduleHash.ts` — the four files
   this phase is allowed to touch, no call site added anywhere else.
7. `pnpm test` — green, 76 files (matches the corrected baseline + 1).
8. `pnpm typecheck; echo "EXIT=$?"` — prints `EXIT=0`.

All eight pass. Phase 1 is complete: `pollFeeds.ts`, `Feeds.ts` and `feedActions.ts` were not
touched at any point, preserving phase 2's negative control (AC 7).

### Review-code fix: close the `slotOf` coverage gap and correct the overclaim — 2026-08-26

Review-code round 2 raised 2 blocking findings, both rooted in Step 1. Fixed by the resumed Step 1
implementer, per the rule that review fixes come from the agent that wrote the step.

Pin: `model: "opus"`. Resumable agent id: `a125210c54de8a865` (same agent as Step 1).

Write scope: `src/lib/scheduleHash.test.ts` (new), this phase file (wording only, four spots), and a
one-word typo in `src/lib/pollJitter.ts` ("greping" to "grepping"). `src/lib/redditSchedule.ts` and
`src/lib/scheduleHash.ts` were **not** changed: the code was correct, only the coverage and the
prose were wrong. `src/lib/pollFeedsRedditSchedule.test.ts` and `src/lib/redditSchedule.test.ts`
were deliberately **not** touched, so AC 1's "zero edits to those two files" oracle stays intact.

**BLOCKING 1 — the refactor had no test that would catch a real regression.** Every existing Reddit
assertion is self-referential, comparing against a value derived from the same `slotOf`, and the one
direct test is the tautology `slotOf(x) === slotOf(x)`. No literal slot value existed anywhere in
`src/` or `scripts/`. Closed by `src/lib/scheduleHash.test.ts`, pinning four absolute values. All
four were verified independently against the real hash **before** the file was written, and all four
matched on the first run; no fixture was adjusted to match the code.

**Mutation negative control.** `src/lib/redditSchedule.ts` was copied to a scratch path first, since
a `git checkout` revert would have destroyed the other uncommitted work in this worktree. `slotOf`
was then changed to `hashBucket(feedId + 'x', SLOT_COUNT)`:

```
$ # BEFORE (clean code, all three files)
 Test Files  3 passed (3)
      Tests  27 passed (27)

$ # MUTATED — the new pin file alone
     30|     expect(slotOf('feed-abc')).toBe(4)
- 4
+ 27
 Test Files  1 failed (1)
      Tests  1 failed (1)

$ # MUTATED — the two pre-existing files alone (still blind)
 Test Files  2 passed (2)
      Tests  26 passed (26)

$ # RESTORED from the scratch backup, all three files
 Test Files  3 passed (3)
      Tests  27 passed (27)
$ diff <backup> src/lib/redditSchedule.ts
IDENTICAL
```

This reproduces the reviewer's result exactly: the two pre-existing files stay green under a
non-equivalent `slotOf`, and the new pin file is the only thing that catches it. That is the
evidence for BLOCKING 2's rewording.

**BLOCKING 2 — the phase file overclaimed.** Four spots asserted the two unedited test files proved
equivalence, including the phrase "a non-equivalent one cannot pass", which the mutation above
disproves. Reworded, not deleted: the AC 1 ledger row, the Step 1 "Verification" narrative (where
the "cannot pass" claim is now dropped entirely and the four literal pins are stated), the Step 1
Execution log entry above, and the risk-table row for "The `slotOf` refactor changes output for some
input, silently" — which repeated the same claim and was checked and fixed for the same reason.

```
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm test 2>&1 | tail -6

 Test Files  77 passed (77)
      Tests  1141 passed (1141)
   Start at  19:09:55
   Duration  8.26s (transform 2.49s, setup 701ms, import 6.78s, tests 14.39s, environment 1.73s)

$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm typecheck; echo "EXIT=$?"
> tsc --noEmit
EXIT=0
```

**77 files, 1141 tests** — up from the 76 files / 1140 tests recorded at phase close by exactly the
one new test file and the one new `it` block this fix adds.

## Review log

- 2026-08-26 — approved — 0 blocking / 2 advisory (round 1)
- 2026-08-26 — 2 blocking (round 2), both rooted in Step 1: no regression-catching test for the
  `slotOf`/`hashBucket` refactor (proven by mutation), and a phase-file overclaim that the two
  unedited Reddit test files proved equivalence. Both fixed above by the resumed Step 1 implementer.
