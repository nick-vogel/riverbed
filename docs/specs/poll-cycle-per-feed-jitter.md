---
title: stamp nextDueAt per feed instead of per cycle (thundering herd)
status: approved
jira: RVBD-32
created: 2026-08-26
updated: 2026-08-27
---

# stamp nextDueAt per feed instead of per cycle (thundering herd)

## Problem / Goal

`runPollCycle` captures one `const now = new Date()` at cycle start and writes `nextDueAt = now +
interval` for every feed it polls, so every feed processed in the same cycle receives a
near-identical due time and the whole population stays welded into the same 15-minute cron bucket
forever: one long sequential burst every hour rather than a spread. The defect is compounded by
`Feeds.nextDueAt` having no `defaultValue` while the due query treats a null as due, so any feed
created by a path that does not stamp the field explicitly reads as immediately due and joins
whichever cycle runs next. The background-poll project's Phase 1 mitigates this with
`scripts/stagger-next-due.ts`, seeded before the cron starts, but that is not the fix: it converges
to at most four stable batches plus drifting outliers, and its absolute timestamps decay if the cron
is not scheduled within roughly an hour of running it. The real fix is to stamp each feed's
`nextDueAt` from its own completion instant plus a deterministic per-feed jitter, seeded by the feed
id, matching the two deterministic-scheduling precedents already in this codebase.

## In scope

- Extracting the shared `hashBucket` derivation into `src/lib/scheduleHash.ts` and refactoring
  `slotOf` in `src/lib/redditSchedule.ts` onto it, with no change to its output.
- The new `pollJitterMinutes` and `jitterBucketCount` functions in `src/lib/pollJitter.ts`.
- All three per-cycle clock sites in `runPollCycle`: the normal-outcome stamp, the rate-limited
  stamp, and the `Retry-After` delta.
- The `Feeds.nextDueAt` `defaultValue`, covering a create path that bypasses `addFeedForUser`.
- `addFeedForUser`'s creation stamp, which becomes jittered so a large OPML import does not bunch.
- The header prose update to `scripts/stagger-next-due.ts`, whose "why this exists" section asserts
  the bug this spec removes.
- Re-verifying `scripts/gate-poll.mjs` against the new arithmetic. Under the clamp decision in
  FR-A7 it needs no edit, and AC 14 is the criterion that proves that rather than assumes it.

## Out of scope

- Any change to Reddit's own scheduling. `redditNextDueAt` and both of its call sites stay exactly
  as they are.
- Any change to the manual-refresh path, which already never writes `nextDueAt`.
- Retiring or deleting `scripts/stagger-next-due.ts`. It is kept as a one-time reset tool, because a
  collection-level default never reaches an existing production feed whose value was stamped in
  lockstep before this fix landed. Only its header prose changes.

## Client / external dependencies

None.

## Constraints

- pnpm only.
- No em-dashes in any copy this spec produces.
- The suite baseline is 72 test files and 1097 tests passing. It must grow by the three new files
  named in AC 17 and must not shrink or skip.
- Any `pnpm generate:types` run needs the `MONGODB_URL=mongodb://127.0.0.1:27019/riverbed` prefix.
  Without it the config falls back to the demo's Postgres adapter and rewrites every collection's
  `id: string` to `id: number`.
- `scripts/gate-poll.mjs` needs a live detached dev server, Mongo on `:27019` and
  `ALLOW_LOOPBACK_FETCH=1` to verify. That verification is deferred to implementation time.
- The production population check (AC 16) needs manual Mongo access over Tailscale. The permission
  classifier refused `mongosh "$(cat ~/.config/riverbed/prod-mongo-url)" …` during spec authoring,
  so it is an attended step.

## Open questions

1. **Does Payload v4 canary.27 populate `data` in a `defaultValue` function on a Local API create
   with `overrideAccess: true`?** FR-B1 seeds the default on `data.canonicalUrl`, because the
   document id does not exist at default-evaluation time under the mongoose adapter. If `data` is
   not populated there, the fallback chain is `req?.data?.canonicalUrl`, and if neither is available
   the field falls back to an unjittered `+60m`, which is still strictly better than the current
   null. The named test in AC 11 is what decides it. Owner: implementer.

That is the only open question. Review round 1 raised six blocking findings on 2026-08-26; all six
are resolved in this revision and the round is recorded in the Review log at the end of this
document, not here. B4 was the one that needed a design decision, and Nick took it: the 24-hour cap
stays a hard ceiling, with the jitter clamped underneath it (FR-A7).

The twelve advisory findings from the same pass are recorded in `docs/review-findings.md` and were
deliberately not applied, per the standing rule that advisories are logged and not looped on.

---

# User stories

Every story below carries the criterion that proves it. A story with no proving criterion is not
allowed to stand unmarked: the two that have none carry an explicit acceptance statement instead,
naming the functional requirement they rest on and why no criterion can reach them.

**Operator (Nick, running the production instance)**

- **S1.** As the operator of a production Riverbed instance, I want each feed's `nextDueAt` stamped
  from that feed's own completion instant rather than from one timestamp captured at cycle start, so
  that feeds polled together in one cycle do not stay locked in the same 15-minute cron bucket
  forever. *(Proven by AC 5, AC 6 and AC 7.)*
- **S2.** As the operator, I want the poll load spread across the hour instead of arriving as one
  long sequential burst, so that no single cron tick has to fetch the whole subscribed population
  inside one synchronous `/api/payload-jobs/run` call. *(Proven by AC 3 and AC 8; measured against
  the real population by AC 16.)*
- **S3.** As the operator, I want the spread to be a property of the poller itself, so that I do not
  have to run `scripts/stagger-next-due.ts` in the same sitting as scheduling the cron, and so that
  the herd cannot silently reform when I do not.

  *No criterion proves this directly, and it is accepted on FR-F3 instead.* The claim is the absence
  of an operational step, and absence of a step is not observable from inside a test. What AC 8 and
  AC 11 do establish is that the dispersion arises entirely from the poll cycle and the collection
  default, with no script invocation anywhere in either path, which is the mechanism FR-F3 requires.
  AC 15 is the other half: it is what stops `scripts/stagger-next-due.ts` still describing itself as
  the thing that produces the spread.
- **S4.** As the operator, I want per-feed poll times spread across the hour rather than bunched, so
  that Riverbed's total outbound rate is flatter, which incidentally thins the load on any one
  upstream host without promising anything about a specific host. *(Proven by AC 3 and AC 8.)*

  ⚠ This story was corrected during review round 1 and is deliberately weaker than it looks. It
  originally claimed that outbound requests to **any one upstream host** are spread over time. The
  design does not deliver that and cannot: `pollJitterMinutes` seeds on the feed id or the canonical
  URL, never on the host, so two feeds on the same host land in independent buckets and may well
  land in the same one. Same-host load thins in expectation only. A per-host guarantee would need
  host-aware bucketing, which is a different design and is out of scope here. The story now claims
  what the mechanism actually delivers.
- **S5.** As the operator, I want a feed created outside the normal add flow (an admin-panel create,
  a script, a migration) to receive a sane `nextDueAt` rather than a null, so that it does not read
  as immediately due and join whatever cycle happens to run next. *(Proven by AC 11 and AC 19.)*

**End user (a Riverbed subscriber)**

- **S6.** As a Riverbed reader, I want my feeds polled on a steady spread rather than all at once,
  so that my newest items arrive at a predictable cadence instead of arriving only after a long
  sequential burst has worked through every other subscribed feed. *(Proven by AC 3 and AC 8; the
  cost side of the same trade is bounded by AC 4.)*
- **S7.** As a Riverbed reader who imports a large OPML file, I want my imported feeds to receive
  spread-out first-poll times, so that the import does not create a permanent batch that competes
  with itself on every later cycle. *(Proven by AC 13.)*

**Maintainer**

- **S8.** As a maintainer, I want the jitter derived deterministically from the feed id, matching
  `slotOf` in `src/lib/redditSchedule.ts`, so that the schedule is a pure function of the feed id
  and the clock, and a test can assert an exact `nextDueAt` without stubbing a random source.
  *(Proven by AC 2.)*
- **S9.** As a maintainer, I want the non-Reddit schedule to reuse the existing hash-derived pattern
  rather than introduce a third scheduling idea alongside `redditNextDueAt` and `planStagger`, so
  that the codebase keeps one way to answer "when is this feed next due". *(Proven by AC 1.)*
- **S10.** As a maintainer, I want every `nextDueAt` write site in `runPollCycle` (the normal
  outcome, the rate-limited stamp, and the `Retry-After` delta) to read the same fresh clock, so
  that a long cycle cannot stamp a slot that has already passed and earn a feed an extra fetch,
  which is the failure the Reddit branch's existing `new Date()` comment already documents.
  *(Proven by AC 5, AC 6 and AC 7.)*
- **S11.** As a maintainer, I want the collection's own `nextDueAt` default to be the backstop
  rather than the only fix, so that `addFeedForUser`'s explicit stamp stays authoritative for the
  add flow and the default only covers paths that write nothing. *(Proven by AC 11 and AC 13.)*
- **S12.** As a maintainer, I want the Reddit schedule left exactly as it is, so that a fix aimed at
  the non-Reddit population cannot regress a cadence contract that was hardened against a live
  rate-limiting host. *(Proven by AC 9 and AC 10.)*

## Criteria that prove no story

AC 12, AC 14, AC 15, AC 17 and AC 18 are **infrastructure criteria**. They prove no user story and
are not expected to. They exist to keep the repo green, to keep generated files in step with the
config, to prove an existing gate still holds against the new arithmetic, and to stop the source
prose from asserting a bug that no longer exists.

---

# Acceptance criteria

## Recorded baseline (before any edit)

```
$ pnpm test 2>&1 | tail -30
 Test Files  72 passed (72)
      Tests  1097 passed (1097)
   Start at  11:12:09
   Duration  8.05s (transform 2.14s, setup 610ms, import 5.59s, tests 13.62s, environment 1.47s)

$ pnpm typecheck 2>&1 | tail -20; echo "EXIT=$?"
> tsc --noEmit
EXIT=0
```

`scripts/gate-poll.mjs` was **not** run for this baseline. It needs a detached dev server, Mongo on
`:27019` and `ALLOW_LOOPBACK_FETCH=1`, none of which are up in this session. Its baseline is an
implementation-time step (AC 13).

Production Mongo was **not** read. `mongosh "$(cat ~/.config/riverbed/prod-mongo-url)" …` was
refused by the permission classifier, so every distribution figure below comes from synthetic ids.
AC 16 carries the production check as a separate, explicitly-not-run item.

---

## A. The jitter function

**AC 1. A shared hash-bucket helper exists, and the Reddit slot derivation is refactored onto it
with byte-identical output.**

New `src/lib/scheduleHash.ts` exports:

```ts
export function hashBucket(seed: string, buckets: number): number
// = createHash('sha256').update(seed).digest().readUInt32BE(0) % buckets
```

`slotOf` in `src/lib/redditSchedule.ts` becomes `hashBucket(feedId, SLOT_COUNT)`. The extraction
exists so this spec does not create a second, hand-copied hash derivation, which
`redditHostClass.ts`'s docblock already names as a defect class in this repo.

*Oracle:* `pnpm test src/lib/pollFeedsRedditSchedule.test.ts src/lib/redditSchedule.test.ts` passes
with **zero edits to either test file**. Those files already pin exact slot values (for example
`expect(new Date(docs[0].nextDueAt as string).toISOString()).toBe('2026-08-06T01:00:00.000Z')`), so
an equivalent refactor is proven by their surviving untouched, and a non-equivalent one cannot pass.

**AC 2. `pollJitterMinutes` is defined with this exact signature and formula.**

New `src/lib/pollJitter.ts`:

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

Five properties are load-bearing and each is asserted separately below: the jitter is
**non-negative** (a feed is never polled earlier than its configured interval), **quantised to the
15-minute cron tick** (sub-tick jitter is invisible on the grid and would achieve nothing), **capped
at 3 steps** (so no feed is ever delayed more than 45 minutes beyond its interval, at any interval),
**zero below a 30-minute interval** (a feed already polling at or near the tick cadence needs no
spread), and **cap-agnostic** (the function returns a raw offset and knows nothing about
`BACKOFF_CAP_MINUTES`; clamping the sum underneath that ceiling is the caller's job, per FR-A7).

`seed` is a string rather than a feed id, because the two call sites have different keys available:
the poll cycle passes `String(feed.id)`, and the create path has no id yet and passes `canonicalUrl`
(AC 8). The guarantee is that feeds do not all share one bucket, not that a given feed owns a
particular bucket, so a feed moving bucket once on its first poll is by design and not a defect.

⚠ **Every URL seed in this spec is a canonical URL, scheme included.** `canonicalizeFeedUrl` lowers
the host, strips the fragment, drops `utm_*` params and strips a trailing path slash, but it
**preserves the scheme** and returns `url.toString()`. So the stored `canonicalUrl` for Daring
Fireball is `https://daringfireball.net/feeds/main`, not `daringfireball.net/feeds/main`, and
`https://simonwillison.net/atom/everything/` is stored as `https://simonwillison.net/atom/everything`
with the trailing slash gone. A scheme-less or trailing-slashed fixture is a different string and
therefore a different bucket, so fixtures that do not round-trip through `canonicalizeFeedUrl` would
pin values the product never produces.

*Oracle (run now):*

```
$ node -e '…pollJitterMinutes…'
--- bucket count per interval ---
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

--- canonical-URL seeds at interval 60 (raw -> canonical -> jitter) ---
https://example.com/rss                     -> https://example.com/rss                     -> +30m
https://daringfireball.net/feeds/main       -> https://daringfireball.net/feeds/main       -> +0m
https://simonwillison.net/atom/everything/  -> https://simonwillison.net/atom/everything   -> +45m
https://www.theverge.com/rss/index.xml      -> https://www.theverge.com/rss/index.xml      -> +15m
https://blog.example.com/feed.xml           -> https://blog.example.com/feed.xml           -> +0m

--- feed-id seeds at interval 60 ---
68a1f0c2d4e5a6b7c8d9e0f1     -> +0m
68b2e1d3c5f6a7b8c9d0e1f2     -> +30m
feed-1                       -> +0m
feed-2                       -> +45m
feed-3                       -> +45m
feed-4                       -> +0m

--- worked stamp example ---
feed-1: from 2026-08-26T12:03:07.000Z interval 60 -> 2026-08-26T13:03:07.000Z
feed-2: from 2026-08-26T12:03:07.000Z interval 60 -> 2026-08-26T13:48:07.000Z
feed-3: from 2026-08-26T12:03:07.000Z interval 60 -> 2026-08-26T13:48:07.000Z
feed-4: from 2026-08-26T12:03:07.000Z interval 60 -> 2026-08-26T13:03:07.000Z
```

The four canonical URLs above land in all four buckets (`+0m`, `+15m`, `+30m`, `+45m`), which is why
they are the fixtures used throughout AC 11 and AC 13.

`src/lib/pollJitter.test.ts` pins the whole interval table above as a literal, plus
`pollJitterMinutes('feed-2', 60) === 45`, the five canonical-URL values, and the repeat-call
equality (recorded above as `repeat call equal: true`).

**AC 3. The spread is a four-way split, not an even partition, and the spec says so.**

A hash split is multinomial, so bucket occupancy is uneven. This is stated in the criterion rather
than discovered later, because the obvious oracle borrowed from `scripts/stagger-next-due.ts`
(`no bucket holds more than ceil(n / 4)`) is **not satisfiable** by a hash and must not be reused.

*Oracle (run now), fixed populations, exact counts, zero flake:*

```
FIXED 24-id population (feed-01..feed-24) buckets: {"0":9,"15":5,"30":4,"45":6}
n=200 fixed population feed-001..feed-200, interval 60: {"0":60,"15":38,"30":43,"45":59}  worst = 60  n/4 = 50
```

`src/lib/pollJitter.test.ts` asserts those two count objects as literals. Evidence that `ceil(n/4)`
would be the wrong bound, from 20 000 random 12-byte-ObjectId populations per size:

```
n=20:  ceil(n/4)=5   mean worst bucket=7.39   max worst over 20000 trials=14 (70.0% of n)  trials with an empty bucket=270
n=63:  ceil(n/4)=16  mean worst bucket=19.93  max worst over 20000 trials=31 (49.2% of n)  trials with an empty bucket=0
n=150: ceil(n/4)=38  mean worst bucket=43.88  max worst over 20000 trials=60 (40.0% of n)  trials with an empty bucket=0
```

⚠ **Those maxima are sampled, not guaranteed, and the distinction was found the hard way.** Review
round 1 independently reran the n = 63 sweep and saw the worst bucket exceed half the population in
2 of 5 runs, which contradicts a naive reading of the 49.2% figure above. Both observations are
correct. Rerun at 200 000 populations per size, the per-population probability is what matters:

```
n=20:  P(worst bucket > n/2) = 1.577%  |  P(some bucket empty) = 1.254%  |  max worst over 200000 populations = 15 (75.0%)
n=63:  P(worst bucket > n/2) = 0.004%  |  P(some bucket empty) = 0.000%  |  max worst over 200000 populations = 33 (52.4%)
n=150: P(worst bucket > n/2) = 0.000%  |  P(some bucket empty) = 0.000%  |  max worst over 200000 populations = 67 (44.7%)
```

At n = 63 a single population exceeds half with probability 0.004%, but a **sweep** of 20 000
populations contains at least one such population with probability `1 - (1 - 0.00004)^20000` =
**55.1%**, which is exactly why one 20 000-trial run reported a 49.2% maximum and the next reported
over 50%. A maximum over a sweep is a sample of an unbounded tail, not a bound.

The product-level claim this spec makes is therefore **probabilistic, and is stated as such**: for a
subscribed population of roughly 60 or more non-Reddit feeds on the default interval, all four
buckets are occupied and the worst 15-minute cron tick holds fewer than half the population **in the
large majority of cases**, with a measured per-population failure rate of 0.004% at n = 63 and a
measured worst case of 52.4%. It is **not a guarantee**, and a single unlucky population can exceed
it. Below roughly 25 feeds no claim is made at all: at n = 20 the failure rate is 1.577% and an
empty bucket occurs 1.254% of the time.

Even in the worst measured case the fix still does its job. A 52.4% worst bucket is a cron tick
fetching just over half the population instead of all of it, against a pre-fix baseline of 100%.

**AC 4. Effective period, stated as a behaviour change rather than left implicit.**

Because the jitter is a pure function of a stable seed, a feed's period is constant, not noisy: an
hourly feed polls every 60, 75, 90 or 105 minutes, fixed for that feed. This is a deliberate trade,
one-sided so that Riverbed never polls a host **more** often than configured, which is the direction
`pollFeeds.ts`'s own comments already call "the expensive direction to be wrong in". The rejected
alternative was a centred jitter of `{-30, -15, 0, +15}`, which keeps the mean at the configured
interval but polls some feeds twice as often as asked.

*Oracle:* a named test `src/lib/pollJitter.test.ts` → `'never returns a negative offset, at any
interval from 1 to 1440'`, looping every integer interval in that range and asserting
`pollJitterMinutes(seed, i) >= 0 && pollJitterMinutes(seed, i) <= 45` for a fixed set of seeds. Plus
a rubric line in the spec body naming the 60/75/90/105 outcome, so review sees the cost rather than
inferring it.

---

## B. The three per-cycle `now` sites

**AC 5. All three sites in `runPollCycle` read a fresh clock.**

The three are, by symbol rather than line: in the rate-limited branch, the non-Reddit `nextDueAt`
arithmetic and the `Retry-After` delta inside it (`result.retryAfter.getTime() - now.getTime()`);
and in the normal-outcome path, the non-Reddit `nextDueAt` arithmetic. The Reddit sub-branches
already call `new Date()` and are untouched. After the change, `runPollCycle`'s cycle-level `now` is
read **only** by the due query.

*Oracle:* `grep -n "now\.getTime()" src/lib/pollFeeds.ts` returns nothing, and
`grep -c "const now = new Date()" src/lib/pollFeeds.ts` returns 2 (one in `fetchAndPersistFeed`, one
in `runPollCycle` for the due query). This is a code-shape check and is deliberately paired with
AC 6, which is the behavioural one.

**AC 6. A feed processed later in the `due.docs` loop receives a later stamp than one processed
earlier.**

*Oracle:* a new named test in `src/lib/pollFeedsJitter.test.ts` → `'a feed later in the cycle is
stamped from its own completion instant, not the cycle start'`. It follows the pattern already
proven in `src/lib/pollFeedsRedditSchedule.test.ts`'s `'never writes a nextDueAt that is already
past, even when the cycle overruns the slot'`: mock `fetchFeed` with an implementation that advances
`vi.setSystemTime` by a fixed amount per call, drive a cycle over three **non-Reddit** feeds whose
ids are chosen to share bucket 0 (so jitter contributes nothing and the test isolates the clock),
and assert the three recorded `nextDueAt` values are strictly increasing by the mocked per-fetch
elapsed time.

Sharing a bucket is essential: without it, jitter alone would make the stamps differ and the
assertion would pass while proving nothing about the clock.

**AC 7. Negative control on AC 6, recorded as evidence.**

Reverting each of the three sites in AC 5 back to the cycle `now`, one at a time, must make a
**named** assertion fail; the finding must record which assertion failed for each of the three.

**Cannot be run this round** (no write access). It must be run at implementation time and its output
pasted into the phase file. This criterion exists because the current suite has a proven hole here:
`grep -rn "nextDueAt" src/lib/*.test.ts` shows **no unit test asserts the non-Reddit normal-outcome
stamp value at all**, and the analogous two-write-site defect on the Reddit path was caught last
time only by a code review, with the note in `pollFeedsRedditSchedule.test.ts` recording that
"reverting the RATE-LIMITED write site alone to the cycle's `now` left all 855 tests green".

---

## C. Where the jitter is and is not applied

**AC 8. The normal-outcome non-Reddit stamp is jittered, and the jitter is clamped under the cap.**

```ts
const deferral = Math.min(
  interval + pollJitterMinutes(String(feed.id), interval),
  BACKOFF_CAP_MINUTES,
)
const nextDueAt = new Date(Date.now() + deferral * 60_000)
```

The `Math.min` is not decoration. Without it a feed already backed off to the 24-hour cap would be
stamped up to 1485 minutes out, which breaks the cap as a hard ceiling. See FR-A7 for the mechanism
and why the clamp lives at the stamp site rather than inside `effectiveIntervalMinutes`.

*Oracle, two parts:*
1. `src/lib/pollFeedsJitter.test.ts` → `'stamps two feeds in one cycle into different cron buckets'`:
   two non-Reddit feeds with ids in different buckets, one cycle, assert the two stamps differ by
   exactly 45 minutes for the pair `('feed-1', 'feed-2')` recorded above (`+0m` and `+45m` at
   interval 60).
2. `src/lib/pollFeedsJitter.test.ts` → `'never stamps past the 24-hour cap, whatever the feed's
   jitter bucket'`: a non-Reddit feed with `consecutiveFailures: 20` (so `effectiveIntervalMinutes`
   already returns 1440) and id `'feed-2'`, one failing cycle, assert the stamp is exactly 1440
   minutes out and not 1485. `feed-2` is the required fixture because it is in bucket 3 at interval
   1440 (recorded run: `feed-2 1440m -> +45m`). A bucket-0 id would pass this assertion without
   exercising the clamp at all.

**AC 9. The rate-limited branch gets the fresh clock but NOT the jitter, and the reason is
recorded.**

The reason is FR-A8's, in short: this branch's deferral is a negotiated two-input rule,
`max(host's Retry-After, our own interval)` capped, and jitter is a third input belonging to
neither party. The exclusion also has to be enforced at the stamp site rather than inside the shared
`effectiveIntervalMinutes`, because a jitter added in that shared helper would reach this branch
silently and the tests below could not see it. Rate-limited feeds are in any case a minority, and
heterogeneous `Retry-After` values already spread them.

⚠ **Not because of the cap.** An earlier draft of this criterion argued that jitter here would push
the deferral above `BACKOFF_CAP_MINUTES`. FR-A7's clamp makes that impossible by construction, so
that argument is retired. The requirement stands on the reasons above, none of which the clamp
affects.

*Oracle:* the five existing assertions in `src/lib/pollFeedsRateLimit.test.ts` (`mins > 1439 &&
<= 1441`, `> 179 && <= 181`, `> 479 && <= 481`, `> 59`, and the `consecutiveFailures` pair) pass
**unedited**.

⚠ Trap, verified now and stated so no one leans on it: that fixture's feed id is `'f1'`, and `f1`
hashes to bucket 0 at every interval those tests use:

```
  f1 @ 60m -> +0m
  f1 @ 180m -> +0m
  f1 @ 480m -> +0m
  f1 @ 1440m -> +0m
```

So those five tests would pass **whether or not** jitter is applied to that branch. They are
evidence for the fresh clock, and they are not evidence about the jitter. Anyone who later wants to
change this decision needs a new fixture id, not these tests.

**AC 10. Reddit feeds are wholly unaffected.**

`redditNextDueAt` keeps both of its call sites and never receives a jitter term; the Reddit branch of
`addFeedForUser` keeps its due-immediately stamp.

*Oracle, three parts:*
1. `pnpm test src/lib/pollFeedsRedditSchedule.test.ts src/lib/pollFeedsRedditFloor.test.ts
   src/lib/redditSchedule.test.ts src/lib/staggerPlan.test.ts` passes with those files unedited.
2. `src/lib/feedActionsSubreddit.test.ts` → `'is due immediately, so the next cron fills it'` passes
   unedited; it asserts `due >= before - 1000 && due <= Date.now() + 1000`, a window a 15-minute
   jitter would blow out immediately.
3. A new named regression test in `src/lib/pollFeedsJitter.test.ts` → `'a Reddit feed is stamped by
   its slot, with no jitter term'`: one Reddit feed, one cycle, assert the stamp equals
   `redditNextDueAt(id, <write instant>, false)` exactly.

---

## D. The creation-time gap

**AC 11. `Feeds.nextDueAt` gets a Payload `defaultValue` function, not a `beforeChange` hook.**

```ts
{
  name: 'nextDueAt',
  type: 'date',
  index: true,
  defaultValue: ({ data }) =>
    new Date(Date.now() + (60 + pollJitterMinutes(String(data?.canonicalUrl ?? ''), 60)) * 60_000).toISOString(),
}
```

`defaultValue` is the right mechanism for three reasons. It fires only when the field is absent from
the incoming data, which is exactly the bypass-path semantic wanted, so `addFeedForUser`'s explicit
stamp stays authoritative with no coordination between the two. It never fires on update, so no
existing write path changes. And it surfaces in the admin panel as a prefilled value, which matters
because `Feeds.access.create` is `isAdmin` and an admin-panel create is one of the real bypass
paths. A `beforeChange` hook would fire on every write and would need an `operation === 'create' &&
value == null` guard to reproduce that, which is more code for the same result.

The seed is `data.canonicalUrl` and not the feed id because under the mongoose adapter the document
id does not exist until insert. `canonicalUrl` is `required: true` and `unique: true` on this
collection, so it is always present and always distinct.

*Oracle:* a new named test `src/collections/Feeds.defaultValue.test.ts` → `'a create that omits
nextDueAt gets a jittered stamp at least one hour out'`, invoking the exported `defaultValue`
function directly with **canonical URLs, scheme included**, per the fixture rule in AC 2:

| `data.canonicalUrl` | Jitter | Expected offset |
| --- | --- | --- |
| `https://example.com/rss` | `+30m` | exactly 90 minutes |
| `https://daringfireball.net/feeds/main` | `+0m` | exactly 60 minutes |
| `https://simonwillison.net/atom/everything` | `+45m` | exactly 105 minutes |

The three cases together also prove the default is not a constant, which a single case cannot.

*Implementation risk to resolve at build time, not now:* whether Payload v4 canary.27 populates
`data` in a `defaultValue` function on a Local API create with `overrideAccess: true`. If it does
not, the fallback is `req?.data?.canonicalUrl`, and if neither is available the field falls back to
an unjittered `+60m`, which is still strictly better than the current null. The named test above is
what decides it.

**AC 12. Regenerating types after the `Feeds.ts` change produces no diff. Infrastructure criterion;
proves no user story.**

*Oracle:*
```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed pnpm generate:types
git diff --exit-code src/payload-types.ts
```
must exit 0. `nextDueAt` has no `required: true`, so adding a `defaultValue` should not change its
generated optionality; this criterion exists to prove that rather than assume it, per the standing
rule about stale generated files passing a green check.

**Cannot be run this round:** no write access, and Docker/Mongo on `:27019` is not up in this
session.

**AC 13. `addFeedForUser`'s flat `+60m` becomes jittered, and no existing assertion regresses.**

```ts
nextDueAt: isRedditUrl(feedUrl)
  ? new Date().toISOString()
  : new Date(Date.now() + (60 + pollJitterMinutes(canonicalUrl, 60)) * 60_000).toISOString(),
```

Seeded on `canonicalUrl` so it agrees with AC 11 and a feed created through either path lands in the
same bucket.

*Oracle, checked now:* `src/lib/feedActions.test.ts` → `'leaves a non-Reddit feed on the existing
one-hour delay'` asserts

```ts
expect(due).toBeGreaterThanOrEqual(before + 60 * 60 * 1000)
```

a one-sided `toBeGreaterThanOrEqual`, so a non-negative jitter keeps it green **unedited**. That is
a direct consequence of the AC 2 decision to make the jitter one-sided; a centred jitter would have
broken it. The test's name becomes inaccurate ("the existing one-hour delay") and must be updated to
say "no sooner than an hour", which is a rename, not an assertion change.

*Second oracle:* a new named test in `src/lib/feedActions.test.ts` → `'spreads two OPML-imported
feeds into different cron buckets'`, adding two feeds whose canonical URLs fall in different buckets
and asserting the stamps **differ by exactly 45 minutes**:

| Feed | `canonicalUrl` | Jitter | Stamp |
| --- | --- | --- | --- |
| Daring Fireball | `https://daringfireball.net/feeds/main` | `+0m` | now + 60 minutes |
| Simon Willison | `https://simonwillison.net/atom/everything` | `+45m` | now + 105 minutes |

`105 - 60 = 45`. Both fixtures are canonical forms per the AC 2 rule, and both values are from the
recorded run. An earlier draft of this criterion used the scheme-less strings
`daringfireball.net/feeds/main` and `simonwillison.net/atom/everything`, which are different strings,
hash to different buckets, and produced an arithmetic claim that did not follow from its own figures.
That is the exact failure mode the AC 2 fixture rule now exists to prevent.

**AC 19. An explicit `nextDueAt: null` on a write is treated exactly as an absent field, so the
collection default cannot be bypassed by clearing the field.**

⚠ **Numbered 19 but placed in section D.** It was added on 2026-08-27, after ACs 14 to 18 were
approved, and renumbering an approved list would rot every reference to it. The number is an
identifier; section D is where it belongs topically, because it closes a hole in AC 11's own
mechanism rather than opening a new subject.

AC 11 chose a Payload `defaultValue`, and FR-B2 justified that choice on the sentence "it fires only
when the field is absent from the incoming data". That sentence is true of an **undefined** field and
false of an explicit **null**. Payload gates the fallback on `typeof siblingData[field.name] ===
'undefined'` (`payload@4.0.0-canary.27`, `dist/fields/hooks/beforeValidate/promise.js`, immediately
before its `getFallbackValue` call), and `typeof null === 'object'`, so a write carrying
`nextDueAt: null` skips the default entirely and the null is written through.

The admin panel produces exactly that write, which matters because `Feeds.access.create` and
`Feeds.access.update` are both `isAdmin` and an admin-panel create is one of the bypass paths AC 11
exists to cover. Verified in the installed packages: clearing the picker runs
`setValue(incomingDate?.toISOString() || null)` (`@payloadcms/ui/dist/fields/DateTime/index.js`), and
the submitted body is built by copying every field value straight across, nulls included
(`@payloadcms/ui/dist/utilities/reduceFieldsToValuesWithValidation.js`).

**This is not a re-litigation of FR-B2.** The `defaultValue` stays the mechanism. FR-B7 adds a
field-level `beforeValidate` hook whose only job is to normalise one input value, so that the
semantic FR-B2 describes actually holds on every write. FR-B2 rejects a `beforeChange` hook as a
*replacement* for the default, and nothing here replaces it.

*Oracle, two parts, because neither part can police the other:*

1. **Unit, in the existing `src/collections/Feeds.defaultValue.test.ts`** (no new file, so AC 17's
   file count is unaffected). Four named tests over the exported hook: an explicit null on create
   resolves to the one-hour default; an explicit null on update resolves to the stored stamp; a real
   incoming stamp passes through untouched; an undefined value passes through untouched so Payload's
   own fallback still resolves it. A fifth walks the exported `Feeds` config down to the `nextDueAt`
   field and asserts the hook is actually in its `hooks.beforeValidate`, so the export cannot become
   dead code.
2. **Real path, against a detached dev server.** An authenticated `POST /api/feeds` carrying
   `nextDueAt: null`, then a `PATCH /api/feeds/:id` carrying `nextDueAt: null`, then a read-back.
   All three must report a real timestamp, and the patched value must equal the created one.

Part 1 asserts against the config object, so the deepest thing it can prove is that the hook is
attached. It cannot prove the framework calls a field `beforeValidate` hook with a `null` and honours
what it returns, and that assumption is the whole fix. Part 2 is the only oracle that reaches it,
which is why both are required.

*Negative control:* part 2's command is run **before** the fix and must exit nonzero, printing the
stored value the defect produces. Without that run, a command that cannot fail is being called a
gate.

---

## E. Existing gates and scripts

**AC 14. `scripts/gate-poll.mjs` needs no edit at all, and this criterion proves it. Infrastructure
criterion; proves no user story.**

The draft of this spec that went into review round 1 proposed widening the gate's daily-cap
tolerance to a `[1440, 1485]` band. **Nick's clamp decision in FR-A7 supersedes that**: the 24-hour
cap stays a hard ceiling for every branch, so a backed-off feed is stamped at exactly 1440 minutes
and the band collapses back onto the value the gate already asserts. Worked through against all
three tolerance sites, each `< 3 * 60_000`:

| Gate assertion | Interval | Buckets | Raw jitter | Deferral after clamp | Verdict |
| --- | --- | --- | --- | --- | --- |
| `5-minute pollIntervalMinutes override moved nextDueAt` | 5 | `max(1, min(4, floor(5/15)=0)) = 1` | 0 | `min(5 + 0, 1440)` = 5 | **passes unchanged** |
| `broken feed: backoff capped at the daily interval` | 1440 | 4 | 0, 15, 30 or 45 | `min(1440 + j, 1440)` = 1440 | **passes unchanged** |
| `interval back to the 5-minute override … after reset` | 5 | 1 | 0 | `min(5 + 0, 1440)` = 5 | **passes unchanged** |

Two independent mechanisms produce that result and both must hold. The 5-minute assertions survive
because `jitterBucketCount` returns 1 below a 30-minute interval, which is AC 2's fourth property
doing real work. The daily-cap assertion survives because the clamp makes the jitter a no-op once
the interval is already at or past `BACKOFF_CAP_MINUTES`, which is AC 2's fifth property and FR-A7
doing theirs. Remove either one and this gate breaks.

`gate-poll.mjs` line 203 (`nextDueAt advanced past run 1`) is likewise unaffected, since a
non-negative jitter can only push a stamp later.

*Oracle:* `node scripts/gate-poll.mjs` exits 0 against a detached dev server, with **zero edits to
`scripts/gate-poll.mjs`**. A `git diff --exit-code scripts/gate-poll.mjs` must also exit 0 at the
end of the phase. **Cannot be run this round.** The gate's exit code must be captured directly, not
through a pipe or an `if`, per the standing `$pipestatus` rule.

**AC 15. `scripts/stagger-next-due.ts` loses the prose that asserts this bug. Infrastructure
criterion; proves no user story.**

`planStagger` is unchanged and all eight assertions in `staggerPlan.test.ts` pass unedited. The
prose rewrite is confined to the "Why this exists (phase 1, step 1)" block at the top of
`scripts/stagger-next-due.ts`, which states two reasons this spec retires: that `Feeds.nextDueAt`
has no `defaultValue` so every subscribed feed is due on the first tick, and that `runPollCycle`
captures `now` once so feeds polled together stay synchronised forever. Both become false when this
lands. The replacement states what the script is still for, per the approved gate-1 recommendation:
a one-time reset tool for an existing production population whose values were stamped in lockstep
before this fix, which no collection-level default can reach.

⚠ **`src/lib/staggerPlan.ts` is deliberately NOT in this criterion, and review round 1 is why.** The
draft that went into review named both files, and the claim was false for `staggerPlan.ts`. Checked
line by line: its docblock describes why the plan step was lifted out of the script for unit
testing, and its `STAGGER_SPREAD_MINUTES` comment says the spread "converges to up to four stable
batches on the 15-minute cron grid". That is a true statement about what the script does, and it
stays true after this spec lands. None of the three grep patterns the draft oracle used appear in
that file at all, so the oracle passed vacuously against it **before any edit**, which is a gate
that proves nothing. `staggerPlan.ts` needs no change and is listed as "None" in FR-C.

*Oracle:*
1. `pnpm test src/lib/staggerPlan.test.ts` passes unedited.
2. `grep -c 'has no `defaultValue`' scripts/stagger-next-due.ts` returns 0.
3. `grep -c 'captures `now` ONCE' scripts/stagger-next-due.ts` returns 0.
4. `grep -c 'stay synchronised forever' scripts/stagger-next-due.ts` returns 0.

Pattern 4 is written `stay`, not `stays`. The source reads "so feeds polled together stay
synchronised forever", and the draft oracle's `stays synchronised forever` matched nothing anywhere
in the repo. A grep oracle that cannot match the string it is policing is the same defect class as
naming the wrong file, and both were found in the same review.

*Negative control, run now:* each of patterns 2 to 4 returns a nonzero count against the **current**
`scripts/stagger-next-due.ts`, so each oracle can actually fail:

```
$ for p in 'has no `defaultValue`' 'captures `now` ONCE' 'stay synchronised forever'; do
    printf '%-32s -> %s\n' "$p" "$(grep -c "$p" scripts/stagger-next-due.ts)"; done
has no `defaultValue`            -> 1
captures `now` ONCE              -> 1
stay synchronised forever        -> 1
```

Without this control, a typo in any pattern reproduces exactly the vacuous pass this criterion was
rewritten to eliminate.

**AC 16. The production population is checked once, by hand, before the fix is called done.**

Read the subscribed feed ids out of production, apply `pollJitterMinutes(id, 60)`, and record the
real four-bucket occupancy and the worst 15-minute tick. **Not run this round:**
`mongosh "$(cat ~/.config/riverbed/prod-mongo-url)" …` was refused by the permission classifier.
This is an attended step, and it is the only place an attended step appears in this spec, because
there is no non-attended way to reach that data.

*Oracle, graded probabilistically to match AC 3, not as an absolute pass or fail:*

1. **Fails** if the population lands in fewer than two of the four buckets. That is not bad luck; at
   n = 63 the measured probability of even one empty bucket is 0.000% over 200 000 populations, so
   a two-bucket result means the implementation is wrong, not that the draw was unlucky.
2. **Flags, and does not fail,** if all four buckets are occupied but the worst holds more than half
   the population. AC 3 puts that at 0.004% per population at n = 63, with a measured worst of
   52.4%. It is improbable but legitimate, and failing a phase on one draw from a known tail would
   be grading noise. The finding is recorded, the bucket counts are pasted into the phase file, and
   the work proceeds.
3. **Passes** otherwise.
4. **Records "population too small for the bound"**, neither pass nor fail, if the real subscribed
   non-Reddit population is under roughly 25 feeds. AC 3 makes no claim at that size: the measured
   failure rate at n = 20 is 1.577% and an empty bucket occurs 1.254% of the time.

If case 2 fires and Nick wants a flatter split anyway, the lever is `POLL_JITTER_MAX_BUCKETS`, and
raising it is a follow-up ticket rather than a change inside this spec, because it also raises the
worst-case added latency that AC 4 and FR-F4 currently bound at 45 minutes.

---

## F. Green

**AC 17. `pnpm test` passes, with a net increase in test count and no file skipped. Infrastructure
criterion; proves no user story.**

*Oracle:* `pnpm test` reports at least `1097` tests passing (baseline recorded above: 72 files, 1097
tests) and `0 failed`, `0 skipped`. The new files are `src/lib/pollJitter.test.ts`,
`src/lib/pollFeedsJitter.test.ts` and `src/collections/Feeds.defaultValue.test.ts`.

**AC 18. `pnpm typecheck` exits 0. Infrastructure criterion; proves no user story.**

*Oracle:* `pnpm typecheck; echo "EXIT=$?"` prints `EXIT=0`. Baseline recorded above.

---

# Functional requirements

## FR-A. Business logic

**FR-A1. `hashBucket(seed: string, buckets: number): number`** (new, `src/lib/scheduleHash.ts`) must
return the first four bytes of the SHA-256 digest of `seed`, read big-endian, modulo `buckets`. It
must be a pure function of its two arguments: no clock, no environment, no state. The hash must be
pinned to SHA-256 by name in the source, so the implementation and its tests cannot drift onto
different functions. Callers must accept collisions: the function guarantees that seeds do not all
map to one bucket, and it does not guarantee pairwise distinctness.

**FR-A2. `slotOf` in `src/lib/redditSchedule.ts`** must delegate to `hashBucket(feedId, SLOT_COUNT)`
and must return the same value for every input it returns today. This is a refactor with no
behaviour change. Its purpose is to leave exactly one hash derivation in the codebase, so that the
Reddit slot and the poll jitter cannot drift onto different hashes later.

**FR-A3. `jitterBucketCount(intervalMinutes: number): number`** (new, `src/lib/pollJitter.ts`) must
return `Math.max(1, Math.min(POLL_JITTER_MAX_BUCKETS, Math.floor(intervalMinutes /
POLL_JITTER_STEP_MINUTES)))`, with `POLL_JITTER_STEP_MINUTES = 15` and `POLL_JITTER_MAX_BUCKETS = 4`.
It must return 1 for any interval below 30 minutes, which is what makes the jitter a no-op for a
feed already polling at or near the cron cadence. It must never return more than 4, which is what
bounds the added delay at 45 minutes for every interval including the 24-hour backoff cap.

**FR-A4. `pollJitterMinutes(seed: string, intervalMinutes: number): number`** (new,
`src/lib/pollJitter.ts`) must return `0` when `jitterBucketCount(intervalMinutes)` is 1, and
otherwise `hashBucket(seed, jitterBucketCount(intervalMinutes)) * POLL_JITTER_STEP_MINUTES`. It must
satisfy four properties:

- **Non-negative.** The returned offset is only ever added, so a feed is never scheduled earlier
  than its configured interval.
- **Quantised to the cron tick.** The returned offset is always a whole multiple of 15 minutes. A
  sub-tick offset would be invisible on the cron grid and would achieve nothing.
- **Bounded at 45 minutes.** No feed is ever delayed more than three cron ticks past its configured
  interval, at any interval value.
- **Pure and stable.** Same arguments, same result, forever. No `Math.random()`, no clock read. A
  feed's effective period is therefore constant, not noisy.
- **Cap-agnostic.** The function returns a raw offset in minutes and must not know about
  `BACKOFF_CAP_MINUTES`. Clamping the sum of interval and offset underneath that ceiling belongs to
  the caller, at the stamp site, per FR-A7. Building the cap into this function would make it
  depend on the poller's backoff policy, and the collection default in FR-B1 calls it with no
  backoff policy at all.

**FR-A5. The `seed` parameter must be typed as a string, not as a feed id.** The two call sites have
different keys available: the poll cycle has `feed.id`, and the create paths do not, because the
document id does not exist until insert. The contract the function offers is bucket dispersion
across a population, not bucket identity for a given feed, so a feed that is seeded on
`canonicalUrl` at creation and on `feed.id` at its first poll may change bucket exactly once. That
single move is permitted by this requirement and is not a defect.

**FR-A6. `runPollCycle` must read a fresh clock at each of its three remaining per-cycle `now`
sites.** After this change, the cycle-level `const now = new Date()` in `runPollCycle` must be read
by the due query only. The three sites are, named by branch rather than by line:

- the rate-limited branch's non-Reddit `nextDueAt` arithmetic;
- the `Retry-After` delta inside that same branch, which currently subtracts the cycle `now` from
  the header's absolute instant and therefore mis-measures the remaining wait by however long the
  cycle has been running;
- the normal-outcome branch's non-Reddit `nextDueAt` arithmetic.

The two Reddit sub-branches already call `new Date()` at the write instant and must not be touched.

**FR-A7. The normal-outcome non-Reddit stamp must be `writeInstant + min(interval +
pollJitterMinutes(String(feed.id), interval), BACKOFF_CAP_MINUTES)`,** where `interval` is the
existing `effectiveIntervalMinutes` result after `redditFloor`. The jitter is applied on top of the
existing interval arithmetic and must not replace or reshape it: the per-feed override, the doubling
per consecutive failure, and the 24-hour cap all keep their current meanings, and the cap keeps its
current meaning **literally**, as a hard ceiling that no stamp may exceed.

**The clamp lives at the stamp site, not inside `effectiveIntervalMinutes`.** That is the mechanism
decision, and the alternative is specifically rejected. `effectiveIntervalMinutes` already applies
`Math.min(backed, BACKOFF_CAP_MINUTES)`, and moving the jitter inside that `Math.min` would be the
smaller diff, but `effectiveIntervalMinutes` is shared: the rate-limited branch calls it too, and
FR-A8 requires that branch to receive no jitter at all. Jittering inside the shared helper would
leak the offset into a branch this spec deliberately excludes, and it would do so silently, because
the fixture id in that branch's five existing tests is `'f1'`, which sits in bucket 0 at every
interval those tests use (recorded in AC 9). `effectiveIntervalMinutes` therefore keeps its current
signature and its current body, and the clamp is written once, at the one call site that jitters.

**Accepted consequence, stated rather than discovered:** once a feed has backed off to the 24-hour
cap, its jitter is clamped to nothing and every capped feed is stamped at exactly 1440 minutes, so
capped feeds receive no dispersion from this mechanism. This is accepted for three reasons. Capped
feeds are failing feeds and a small minority. Their completion instants still differ, because FR-A6
gives every stamp a fresh clock, so they are not identical the way they are today. And a feed that
recovers drops straight back to an interval where the jitter applies again. Preserving the cap as a
hard ceiling is worth more than dispersing the feeds least likely to return anything.

**FR-A8. The rate-limited branch must receive the fresh clock but must not receive the jitter.** Its
deferral must remain `min(max(RetryAfterRemaining, ownInterval), BACKOFF_CAP_MINUTES)`.

Three reasons, in the order that matters:

1. **The deferral is a negotiated two-input rule and jitter is an unowned third input.** Both
   existing inputs have an owner: `RetryAfterRemaining` is the host telling us when to come back,
   and `ownInterval` is the feed's own configuration. Jitter is neither. Adding it would mean this
   branch defers by an amount that is not our interval and not the host's request, on precisely the
   feeds where a host has just told us we are asking too often.
2. **The exclusion must be enforced at the stamp site, and the existing tests cannot police it.**
   This branch shares `effectiveIntervalMinutes` with the normal-outcome branch, so an
   implementation that adds the jitter inside that shared helper (the smaller diff, rejected in
   FR-A7) applies it here too, silently. The five assertions in `src/lib/pollFeedsRateLimit.test.ts`
   would not catch that leak, because their fixture id `'f1'` sits in bucket 0 at every interval
   they exercise. See the trap recorded in AC 9.
3. **The population here is small and already spread.** Rate-limited feeds are a minority, and
   heterogeneous `Retry-After` values disperse them without help.

⚠ **The pre-clamp reason for this requirement is retired and must not be reinstated.** An earlier
draft justified the exclusion by claiming a jitter term would push the deferral above
`BACKOFF_CAP_MINUTES` and break the cap. Under FR-A7's clamp that is false by construction, since
`min(interval + jitter, BACKOFF_CAP_MINUTES)` cannot exceed the cap. The requirement is unchanged
and still correct; only that one justification was wrong. It is recorded here so a future maintainer
who notices the clamp does not conclude that the objection is now handled and that jitter is
therefore safe on this branch. It is not, for reasons 1 and 2, neither of which the clamp touches.

**FR-A9. The Reddit host class must keep `redditNextDueAt` as its sole scheduler.** No jitter term
may be added at either Reddit write site, and `redditNextDueAt` itself must not change. Its daily
slot already provides deterministic per-feed dispersion, and a second offset stacked on top would
break its exactly-1440-minutes property.

**FR-A10. A feed's effective period changes, and the change must be documented in the source.** An
hourly feed will poll every 60, 75, 90 or 105 minutes, fixed for that feed. The comment at the stamp
site must state this outcome and must record that the one-sided direction was chosen deliberately,
so that Riverbed never polls a host more often than configured. The rejected alternative, a centred
offset of `{-30, -15, 0, +15}` that preserves the mean interval, must be named in that comment so a
later reader does not re-litigate it from scratch.

## FR-B. Data

**FR-B1. `Feeds.nextDueAt` must gain a `defaultValue` function** returning `now + (60 +
pollJitterMinutes(String(data?.canonicalUrl ?? ''), 60))` minutes as an ISO string. The field keeps
`type: 'date'` and `index: true`, and must not gain `required: true`.

**FR-B2. The mechanism must be a Payload `defaultValue` function and not a `beforeChange` hook.**
`defaultValue` fires only when the field is absent from the incoming data, which is precisely the
bypass-path semantic wanted: `addFeedForUser`'s explicit stamp stays authoritative with no
coordination between the two, and no update path is touched. It also surfaces as a prefilled value
in the admin panel, which matters because `Feeds.access.create` is `isAdmin` and an admin-panel
create is one of the real bypass paths. A `beforeChange` hook would fire on every write and would
need an `operation === 'create' && value == null` guard to reproduce the same result.

⚠ **Correction, 2026-08-27: "fires only when the field is absent from the incoming data" is true of
an undefined field and false of an explicit `null`.** Payload gates the fallback on `typeof
siblingData[field.name] === 'undefined'`, and `typeof null === 'object'`. The requirement above is
unchanged and still correct; only that one sentence overstated what the mechanism gives for free.
FR-B7 restores it.

**FR-B3. The default must seed on `canonicalUrl`.** The document id does not exist at
default-evaluation time under the mongoose adapter. `canonicalUrl` is `required: true` and
`unique: true` on this collection, so it is always present and always distinct.

**FR-B4. If `data.canonicalUrl` proves unavailable in the `defaultValue` arguments on a Local API
create,** the implementation must fall back to `req?.data?.canonicalUrl`, and if neither is
available it must fall back to an unjittered `+60m`. An unjittered default is still strictly better
than the current null, which the due query reads as immediately due.

**FR-B5. No other field on `Feeds` changes, and no other collection changes.** `nextDueAt` appears
in exactly one collection file. No migration is required: the default applies to future creates only
and never rewrites an existing document.

**FR-B6. The generated `src/payload-types.ts` must be regenerated after the `Feeds.ts` edit and must
produce no diff.** Adding a `defaultValue` to a field that is not `required` should leave the
generated type optional and unchanged. The regeneration is required regardless, because a stale
generated file has previously kept both `tsc` and the full suite green while the application threw
at boot.

**FR-B7. An explicit `null` on `Feeds.nextDueAt` must resolve to whatever an absent field resolves
to.** The field gains a `beforeValidate` **field** hook that returns `previousValue ??
nextDueAtDefault()` when the incoming value is `null`, and returns the incoming value unchanged in
every other case. Those two branches reproduce Payload's own fallback exactly: `getFallbackValue`
keeps `siblingDoc[field.name]` when it is defined and calls the `defaultValue` when it is not.

**It must be a field hook and not a collection hook.** Verified against the installed
`payload@4.0.0-canary.27`: collection-level `beforeValidate` hooks run **after** the field traversal
that computes the fallback, on both write paths
(`dist/collections/operations/create.js` and `dist/collections/operations/utilities/update.js` each
call the field-level `beforeValidate` first and iterate `collectionConfig.hooks.beforeValidate`
after). A collection hook therefore cannot hand the value back to the field-level fallback and would
have to duplicate the fallback rule instead of reusing it.

**It must be `beforeValidate` and not `beforeChange`,** so the value is corrected before validation
reads it and so the fix sits in the same chain as the mechanism it repairs.

**No other write path in this repository needs the same treatment,** checked rather than assumed:
`grep -rn "nextDueAt: *null" src/ scripts/` returns nothing, and every product write of the field
(`addFeedForUser` in `src/lib/feedActions.ts`, and the two `payload.update` sites in
`runPollCycle`) writes a real ISO string. The exposure is the admin panel and any other REST or
GraphQL caller, both of which are `isAdmin` on this collection.

## FR-C. Integration

Consumers whose behaviour changes, and what each one needs:

| Consumer | Change needed |
| --- | --- |
| `runPollCycle`, normal-outcome branch (`src/lib/pollFeeds.ts`) | **Code.** Fresh clock plus the jitter term. |
| `runPollCycle`, rate-limited branch, non-Reddit stamp | **Code.** Fresh clock only, no jitter. |
| `runPollCycle`, rate-limited branch, `Retry-After` delta | **Code.** Fresh clock only. |
| `runPollCycle`, both Reddit sub-branches | **None.** Already correct. |
| `addFeedForUser` (`src/lib/feedActions.ts`), non-Reddit arm | **Code.** The flat `+60m` becomes `+ (60 + pollJitterMinutes(canonicalUrl, 60))`. |
| `addFeedForUser`, Reddit arm | **None.** Keeps its due-immediately stamp. |
| `importOpml` (`src/lib/opml.ts`) | **None.** It calls `addFeedForUser` per entry and inherits the jitter for free. This is the whole reason the fix lands in `addFeedForUser` rather than in the import loop. |
| `src/collections/Feeds.ts` | **Code.** The `defaultValue` from FR-B1. |
| `src/lib/redditSchedule.ts` | **Code, behaviour-preserving only.** `slotOf` delegates to `hashBucket`. |
| `src/lib/staggerPlan.ts` | **None.** Checked line by line during review round 1. `planStagger` is unchanged, and its prose describes the script's own spread rather than asserting the poller bug, so it stays true after this lands. See the warning in AC 15. |
| `scripts/stagger-next-due.ts` | **Prose only.** Its "why this exists" header states two reasons, both of which this spec retires, and it must instead state what the script is still for: an existing production population whose values were stamped before this fix, which no collection-level default can reach. |
| `scripts/gate-poll.mjs` | **None.** Under the FR-A7 clamp all three of its tolerance assertions still hold, the two five-minute ones because `jitterBucketCount(5)` is 1 and the daily-cap one because the clamp makes the jitter a no-op at the cap. AC 14 proves this rather than assuming it. |
| `scripts/migrate-reddit-canonical.ts` | **None.** Reddit-only, and it carries its own spread. |
| `src/app/app-feeds.$id.refresh.ts` and the manual-refresh path | **None.** A manual refresh already never writes `nextDueAt`, and that isolation must survive this change unchanged. |

## FR-D. API

**Does not apply.** No route is added, removed or changed. No request or response shape changes.
`nextDueAt` is already a readable field on the `feeds` collection and stays one, with the same type
and the same index.

## FR-E. UI

**Does not apply.** Confirmed rather than assumed: `grep -rn 'nextDueAt' src/app/_frontend` returns
zero hits. No component reads the field, no copy describes poll timing in terms a user could check
against it, and the add-feed flow's existing "expect the first batch within a day" wording stays
accurate under a jitter bounded at 45 minutes.

## FR-F. Performance

**Applies, and the direction is the point of the work.** The requirement is a load-shape change, not
a latency change:

**FR-F1.** After one poll cycle, a subscribed non-Reddit population on the default interval must
occupy all four 15-minute cron buckets rather than one, so that the worst single cron tick fetches a
fraction of the population instead of all of it.

**FR-F2.** The per-call cost of the jitter must be negligible: one SHA-256 over a short string per
feed per cycle, against a cycle that already performs a network fetch and at least one database
write per feed.

**FR-F3.** The dispersion must be self-sustaining. It must not depend on a bootstrap script having
been run, and it must not decay if no script is run within any particular window. This is the
property the Phase 1 mitigation lacks, since its absolute timestamps go stale within about an hour.

**FR-F4.** The cost side must be stated and bounded: a feed's latency to fresh items increases by at
most 45 minutes, by 0 minutes for any feed configured below a 30-minute interval, and by 0 minutes
for any feed already backed off to the 24-hour cap, where FR-A7's clamp makes the jitter a no-op.

## FR-G. Security

**Applies only as a confirmation, and the confirmation is negative.** Checked rather than assumed:

**FR-G1. No access control changes.** `Feeds.access` keeps `create: isAdmin`, `update: isAdmin`,
`delete: isAdmin` and `read: canReadFeed`. `grep -rn 'nextDueAt' src/access` returns zero hits, so no
access function reads or filters on this field.

**FR-G2. No user input reaches the jitter.** Both seeds are system-controlled: `feed.id` is
generated by the database, and `canonicalUrl` is produced by `canonicalizeFeedUrl` and is documented
as never edited by hand. A user cannot choose their own bucket by crafting a URL in any way that
matters, because bucket assignment carries no privilege and no resource.

**FR-G3. The hash carries no secret and needs none.** `hashBucket` is a dispersion function, not an
authentication or an obfuscation one. Its output being predictable from a public feed id is
intended, since determinism is what makes the schedule testable and stable. SHA-256 is used because
the codebase already pins it for `slotOf`, not for any security property.

**FR-G4. Every write stays in system context.** The poll cycle and `addFeedForUser` already write
`feeds` with `overrideAccess: true` from server-side code, and this change adds no new write site
and no new caller. The `defaultValue` function runs server-side inside the create operation and
receives no client-controlled branch.

**FR-G5. No new outbound requests.** The change alters when existing fetches happen, never whether
they happen or where they go. The SSRF guard at the shared fetch boundary is untouched.

---

## Approval log

- 2026-08-26: Gate 1, user stories. Approved on the first round, no adjustments. The
  `scripts/stagger-next-due.ts` recommendation (keep it, rewrite its header to a one-time reset tool
  for an already-stamped population) was approved with it.
- 2026-08-26: Gate 2, all 18 acceptance criteria. Approved on the first round, no adjustments.
- 2026-08-26: Gate 3, functional requirements. Approved on the first round, no adjustments.
- 2026-08-26: Nick decided the one open design question raised by review round 1. **The 24-hour cap
  stays a hard ceiling for every branch.** Jitter is applied before the cap check and clamped
  underneath it, exactly as FR-A8 already protects the rate-limited branch. FR-A7 carries the
  mechanism, FR-A4 carries the matching cap-agnostic property on the function, and AC 8 and AC 14
  carry the criteria.
- 2026-08-27: Gate A of phase 4. Phase 3's review-code round 1 found that an explicit
  `nextDueAt: null` bypasses the collection default, and that an admin clearing the prefilled date
  field in the admin panel submits exactly that. **Nick decided: fix it inside phase 4**, expanding
  that phase past prose and gates. Recorded here because it adds an acceptance criterion to an
  approved spec: **AC 19** (section D) and **FR-B7**, with a correction note on FR-B2's
  "fires only when the field is absent" sentence and S5 now citing AC 11 and AC 19. No other AC,
  requirement or story changed, and the `defaultValue` mechanism FR-B2 chose is untouched.

## Review log

### Round 1, 2026-08-26. Independent review-spec pass. 6 blocking findings, all resolved.

| # | Finding | Resolution |
| --- | --- | --- |
| B1 | AC 3 presented a sampled maximum as a bound. An independent rerun at n = 63 exceeded half the population in 2 of 5 sweeps. | AC 3 restated probabilistically against 200 000 populations per size: per-population failure rate 0.004% at n = 63, measured worst 52.4%, and the sweep-level explanation (`1 - (1 - 0.00004)^20000` = 55.1%) that reconciles both observations. AC 16's oracle regraded to flag rather than fail on a single overage. |
| B2 | AC 13 claimed two feeds "differ by exactly 30 minutes" from its own recorded jitter values of `+15m` and `+0m`, which is 15. | Fixed with correct fixtures and arithmetic: `+0m` and `+45m`, differing by exactly 45 minutes, shown as a table so the subtraction is visible. |
| B3 | AC 2, AC 11 and AC 13 mixed scheme-ful and scheme-less strings for the same feed, which hash to different buckets. `canonicalizeFeedUrl` preserves the scheme. | All URL fixtures replaced with real canonical forms, re-verified through a local reimplementation of `canonicalizeFeedUrl`, and every jitter value recomputed. A fixture rule was added to AC 2 so the class of error cannot recur. |
| B4 | The design let a capped feed be stamped up to 1485 minutes out, breaking the 24-hour cap as a hard ceiling, and FR-A7's claim that the cap "keeps its current meaning" was false. | Nick decided: clamp. FR-A7 now specifies `min(interval + jitter, BACKOFF_CAP_MINUTES)` at the stamp site, with the rejected alternative (moving the clamp into the shared `effectiveIntervalMinutes`) and its silent-leak failure mode recorded. AC 14 rewritten: `gate-poll.mjs` now needs no edit at all. AC 8 gained a clamp assertion with a bucket-3 fixture. |
| B5 | AC 15 claimed `src/lib/staggerPlan.ts` carries prose asserting this bug. It does not; all three grep patterns live only in `scripts/stagger-next-due.ts`, so the oracle passed vacuously before any edit. One pattern (`stays synchronised forever`) also matched nothing anywhere, since the source reads `stay`. | `staggerPlan.ts` dropped from AC 15 and marked "None" in FR-C, with the line-by-line check recorded. Grep patterns corrected and split into three separate counted oracles, plus a negative control run now showing each returns 1 against the current file. |
| B6 | No traceability in either direction. Two operator stories had no proving criterion, and one of them claimed a per-host guarantee the design cannot deliver. | Every story numbered S1 to S12 with its proving criteria cited. AC 12, 14, 15, 17 and 18 marked as infrastructure. S3 carries an explicit acceptance statement on FR-F3, since the absence of an operational step is not testable. S4 was **corrected, not proven**: the jitter seeds on feed id or canonical URL and never on host, so the per-host claim was withdrawn and replaced with the per-feed spread the mechanism actually delivers. |

12 advisory findings from the same pass are recorded in `docs/review-findings.md` and were
deliberately not applied.

*Round 1 status: changes requested (6 blocking, 12 advisory), 2026-08-26. All 6 blocking findings
addressed in this revision, same day. The 12 advisories remain recorded and unapplied.*

### Round 2, 2026-08-26. Independent re-review. 1 blocking finding, resolved.

**N1.** FR-A8 and AC 9 gave the pre-clamp reason for excluding the rate-limited branch from jitter
("would push the result above `BACKOFF_CAP_MINUTES`"), which the clamp decision has made false:
under `min(interval + jitter, BACKOFF_CAP_MINUTES)` that overshoot can no longer happen by
construction. FR-A7 already states the real, stronger reason (jittering inside the shared
`effectiveIntervalMinutes` would leak the offset into this branch silently, since the branch's
existing test fixture id `'f1'` hashes to bucket 0 at every interval it exercises). FR-A8 and AC 9
needed the same corrected rationale; the requirement itself is unambiguous and correct, only the
justification was wrong.

*Resolution, prose only, no design change.* FR-A8 now carries three numbered reasons: the deferral
is a negotiated two-input rule (`max(host's Retry-After, our own interval)`, capped) and jitter is a
third input owned by neither party; the exclusion must be enforced at the stamp site because a
jitter added inside the shared `effectiveIntervalMinutes` reaches this branch silently and the
`'f1'` fixture makes the leak invisible to the existing tests; and the population is a small
minority already spread by heterogeneous `Retry-After` values. AC 9 carries the same reasoning in
short form. Both now also record the retired cap argument **explicitly as retired**, so a future
maintainer who notices the clamp cannot conclude that the objection is handled and that jitter is
therefore safe here. The requirement itself is unchanged.

6 new advisory findings recorded in `docs/review-findings.md`, deliberately not applied (12 from
round 1 also remain unapplied, unchanged).

*Round 2 status: changes requested (1 blocking, 6 advisory), 2026-08-26. Blocking finding resolved
same day. 18 advisories total across rounds 1-2 remain recorded and unapplied.*

### Round 3, 2026-08-26. Independent re-review. Zero blocking findings. APPROVED.

Every acceptance criterion carries a check at the highest tier it supports; every command-tier
oracle reproduced exactly against the current repo; both deferred browser/production oracles state
their deferral with a reason; every user story traces to a proving criterion in both directions;
every functional-requirement category carries a reasoned answer verified against the code. 3 new
advisory findings recorded in `docs/review-findings.md` (21 total across three rounds), deliberately
not applied.

*Round 3 status: approved, 2026-08-26.*
