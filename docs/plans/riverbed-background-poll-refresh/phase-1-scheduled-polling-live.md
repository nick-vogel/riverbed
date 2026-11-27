---
title: Phase 1 — scheduled polling live in production
status: approved
spec: ../../specs/riverbed-background-poll-refresh.md
asana: 1216899157826729
phase: 1
created: 2026-07-26
updated: 2026-07-27
---

# Phase 1 — scheduled polling live in production

The whole spec rests on one premise: **items are already in the database before the user asks
for them.** Nothing after this phase is true if the poller is not running. Riverbed's poller has
been built, hardened and shipped since v1.1.0 — heartbeat, stale-job reclaim, backoff — and has
never been fired in production, because Phase 6 Step 11 was deferred with the companion-app
track. This phase fires it and proves it stayed alive.

It is also the phase that costs **calendar time rather than work time**: AC 2 needs a 48-hour
observation window. Do this first and let it run while Phase 2 is built.

## AC ledger

- **Closes:** AC 1, 2, 3, 4, 5
- **Open after this phase:** AC 6-31

## Design questions from the spec

None. Phase 1 touches none of the nine — deliberately, which is why it can start immediately
while they are still open.

## Steps

### Step 1 — Stagger `nextDueAt`, immediately before scheduling  **[claude]**

**Output:** every SUBSCRIBED production feed spread across the poll interval, verified against
production, in the same sitting as Step 2.

**Why this step exists.** `Feeds.nextDueAt` has no `defaultValue` (`src/collections/Feeds.ts:70`)
and the due query treats a null as due (`src/lib/pollFeeds.ts:132`), so with the poller never
scheduled **every feed is due on the first tick**. And it is not only a first-run problem:
`runPollCycle` captures `const now = new Date()` once at cycle start (`pollFeeds.ts:111`) and
stamps `nextDueAt = now + interval` on every feed in that cycle (`:161`), so feeds polled
together stay synchronised.

**What the stagger actually achieves, stated correctly.** For feeds on the DEFAULT 60-minute
cadence, `HOURLY_MINUTES` is an exact multiple of the 15-minute tick, so feeds whose offsets fall
in the same tick are re-stamped to that tick's shared `now` on their first poll and the spread
**converges to up to four stable, permanently-offset batches** — not a continuous per-feed
spread. Feeds with a `pollIntervalMinutes` override or a backed-off
`effectiveIntervalMinutes` (`pollFeeds.ts:11-18`) do not join those buckets: an interval that is
not a multiple of 15 drifts across ticks instead. Neither affects Step 1's gate, which is checked
once against the uniform initial assignment, but the steady state is "up to four buckets **plus
drifting outliers**", not four buckets full stop. An earlier draft called the whole thing
"self-perpetuating", which overstated it.

Write `scripts/stagger-next-due.mjs`:

- **Population: feeds with at least one subscriber**, matching `runPollCycle`'s own due query
  (`pollFeeds.ts:130` scopes to `subscribedFeedIds`). Unsubscribed feeds are never polled and are
  deliberately left with a null `nextDueAt`. **Do not use a hard-coded feed count** — an earlier
  draft said "63 production feeds", a figure taken from a stale dev-clone snapshot in
  a stale dev-clone snapshot (the `riverbed_pwa` lane database, itself a clone of production), not from production. Resolve `n` at run time.
- Assign `nextDueAt = now + (i / n) * HOURLY_MINUTES` over that population.
- Feeds with a `pollIntervalMinutes` override or `consecutiveFailures > 0` get an offset drawn
  from the 60-minute default window regardless of their true effective interval. That is correct
  and self-correcting: each reverts to its own cadence after its first poll
  (`effectiveIntervalMinutes`, `pollFeeds.ts:11-18`).
- **The script must PROVE its target before writing, by WRITING — not by reading.** The standing
  rule is in this spec's own Constraints (*never let a destructive script infer its target*) and
  the repo has recorded incidents of exactly that (a lane run whose `MONGODB_URL` defaulted to the neighbouring install and wiped its fixtures, and the
  "destructive script must PROVE its target" entry in `docs/HANDOFF.md` — deliberately not line-
  pinned, since PIPELINE.md declares that file overwritten on every phase close, so any line
  number into it rots by design). `MONGODB_URL` and the base URL default independently, so a
  wrong-target run either silently no-ops — leaving production unstaggered while the run reports
  success — or corrupts a neighbouring lane.

  **A read-only presence check is NOT sufficient and an earlier draft of this step specified one.**
  This repo routinely builds point-in-time clones that preserve ObjectIds
  (the `riverbed_pwa` lane database was a clone of production, so its feed counts are a snapshot rather than live), and a
  "confirm this feed id exists" probe passes against every one of them. Only a write made THROUGH
  the server, read back OUT of the connected database, distinguishes the real install from a copy
  of it.

  Follow what `gate-post-limit.mjs:106-135` actually does — authenticate, write through the live
  server, then confirm that specific write landed in the Mongo about to be touched, and refuse
  otherwise. Adapted here, the probe is **self-cleaning because it writes the very field being
  staggered**: authenticate as admin against production; through the HTTPS API set ONE subscribed
  feed's `nextDueAt` to a distinctive sentinel value; read that exact value back from the Mongo
  connection; refuse unless it matches. The real stagger then overwrites the sentinel moments
  later, so the probe leaves nothing behind.

  **What this proves, stated precisely:** that `BASE_URL` and `MONGODB_URL` point at the same
  install — which is exactly what defeats the preserved-ObjectId clone, since a write through the
  real production server cannot appear in a separately-connected clone database. It does NOT prove
  the `BASE_URL` you supplied is production rather than some other self-consistent deployment.
  That residual is inherited from `gate-post-limit.mjs`'s established pattern rather than
  introduced here, and the mitigation is operator care with the URL, not a further check.

  **Auth is a real dependency, not an implementation detail** — `Feeds.access.read`
  (`src/access/subscribed.ts:22-26`) requires `req.user` and admin-or-subscribed, and
  `/api/health` deliberately leaks nothing, so there is no unauthenticated path that could serve
  as a probe. Production admin credentials are needed for this step; if they are not to hand,
  Step 1 stops rather than proceeding on an unproven target.

  `migrate-capture-templates.mjs` does NOT do any of this — it falls back to
  `MONGODB_URL || 'mongodb://localhost:27019/riverbed'`. It is the live bad precedent in this
  repo, not the model.
- Idempotent; safe to re-run.

**Run it in the same sitting as Step 2, not before.** The values are absolute timestamps, so if
the cron is not scheduled within roughly the hour, every staggered feed is already past due and
the herd reforms silently — the original bug, with a log line claiming it was fixed. If Step 2
slips, **re-run Step 1**. This is not left to judgement: **Step 2's gate re-runs this step's
assertion query unconditionally**, after the cron is confirmed scheduled, so a slip is caught by
a command rather than by anyone's sense of how long the Dokploy UI took.

**Gate:** query production Mongo directly (not the script's own output) and assert, over feeds
**with at least one subscriber**: zero have a null `nextDueAt`, and no fixed-grid 15-minute
window holds more than `ceil(n / 4)` of them, where `n` is the resolved subscribed count. The
target-proof must appear in the script's output for the run that is recorded.

**This does not touch `runPollCycle`.** Fixing the lockstep at its source — stamping each feed
from its own completion time plus jitter — is the better long-term shape but changes shipped,
hardened polling code this phase is scoped away from. Follow-up, not now.

### Step 2 — Schedule the cron **[nick]**

**Output:** a scheduler hitting `GET /api/payload-jobs/run` with the `CRON_SECRET` bearer every
15 minutes, in production.

Dokploy's scheduled-jobs UI (or system cron on main-box). The endpoint is Payload's own job
runner, wrapped in `src/payload.config.ts` so a single hit reclaims stale jobs, enqueues a
`pollFeeds` job iff none is pending, then runs the queue. **GET, not POST** — `payload`'s
endpoint registers `method: 'get'` and a POST does not match the route at all.

Cadence is 15 minutes, decided 2026-07-24: the tick only fetches feeds past `nextDueAt`, so a
tighter tick costs almost nothing and buys tighter jitter (worst-case staleness ≈ feed interval
+ cadence).

**`GET /run` executes the cycle SYNCHRONOUSLY before responding.** Even after Step 1's stagger,
one tick's worth of feeds at a 10s per-feed timeout plus the trailing favicon phase can run for
minutes. Use `curl --max-time 2000` (that is 2000 SECONDS, ~33 minutes — curl's units, matching the
~30-minute favicon worst case), and **treat a client-side timeout as INCONCLUSIVE, never as a
failure** — the cycle continues server-side regardless. Confirm the outcome in the admin, not
from curl's exit code.

**Gate (AC 1), three parts:**
1. **Re-assert Step 1's stagger, unconditionally**, after the scheduler is confirmed in place and
   BEFORE the manual curl: re-run the same production query — over subscribed feeds, none null,
   no fixed-grid 15-minute window over `ceil(n / 4)`. If it fails, the stagger decayed between
   steps; re-run Step 1 and re-assert. This is a command, not a judgement call about elapsed time.
   *Narrow race worth avoiding rather than handling: if the schedule is saved right at a 15-minute
   clock boundary, its own first automatic tick can fire in the gap between "confirmed in place"
   and this query running, so one cycle executes before decay is checked. Recovery is unchanged
   (the assertion catches the decay, re-run Step 1), but the cheap fix is to not save the schedule
   on a boundary, or to run this query immediately after saving.*
2. One manual `curl` with the bearer either returns 200 or times out client-side; in both cases
   `lastPolledAt` advances on at least one due feed, verified in the admin.
3. Record the feed, both timestamps, and how long the request actually took — that number is the
   input to whether the 15-minute cadence has enough headroom.

### Step 3 — Observe for 48 hours **[nick]** schedules, **[claude]** reads

**Output:** evidence the cron survived unattended, across a restart.

- **Do not touch production interactively during the window.** An interactive session that
  hits `/run` would make the evidence prove nothing about the scheduler.
- **Perform one no-op redeploy inside the window** — a redeploy of the image ALREADY in
  production, never this feature's own ship. AC 3 exists to exercise the Step 6 reclaim in
  production, and the feature must not be live before AC 2 closes, so the feature's own deploy
  cannot be the thing that tests it.

**Gate (AC 2):** two `lastPolledAt` readings **at least 48 hours apart** with no interactive
session between them. 48h is the v1 AC 29 wording and is deliberate: "two calendar days" would
be satisfied by an 11pm→1am pair.
**Gate (AC 3):** two pieces of evidence, because one of them can pass without the reclaim ever
running. (a) **`lastPolledAt` advances on at least one feed after the redeploy timestamp.**
*Corrected 2026-07-27 during implementation: this said "a `payload-jobs` row shows a cycle
completed AFTER the redeploy timestamp", which is unsatisfiable. Payload's `deleteJobOnComplete`
defaults to `true` (`node_modules/payload/dist/config/defaults.js:54`) and this repo does not
override it, so a COMPLETED job row is deleted — verified empirically: a successful cycle at
17:08:23Z left `payload-jobs` with zero rows. Only in-flight (`processing: true`) and errored rows
persist, which is why Step 3's redeploy-timing guidance still works while this assertion did not.
`lastPolledAt` is the durable proof a cycle completed, and it is the same signal AC 2 already
uses.* (b) **The
boot log carries `boot: reclaimed N stale poll job(s)`** — `onInit` emits that line ONLY on a
genuine reclaim (`src/payload.config.ts:112`, guarded by `if (reclaimed > 0)`), so it is the only
signal that distinguishes "the deadlock fix worked" from "the redeploy happened to land between
cycles."

*Citation re-verified against `main` on 2026-07-27, AFTER this phase was approved: the line moved
from `:110-111` to `:112` when `jobTasks.ts` was extracted out of the config. The mechanism and the
gate are unchanged. Re-grep for `boot: reclaimed` rather than trusting the pin.*

**Time the redeploy INTO a cycle** rather than hoping: watch `payload-jobs` for a row at
`processing: true` and redeploy while it is there. **Do not wait for a long backlog-clearing
cycle — Step 1 exists precisely to prevent one**, so after a prompt Step 1 → Step 2 there is no
such window (an earlier draft pointed at it, leftover text from before Step 1 existed). Cycles
are now bounded but not instantaneous; the trailing favicon phase is the longest reliable window
(`pollFeeds.ts:166-184`, unbounded by design and measured at up to ~30 minutes in v1 Phase 6).

**The ~30-minute favicon window is a FIRST-CYCLE phenomenon — do not plan the whole 48 hours
around it.** That worst case assumes many domain-less feeds needing backfill (`BACKFILL_K = 20`,
`src/lib/faviconResolver.ts:15`); OPML import already resolves favicons inline
(`pollFeeds.ts:180-182`), so most existing feeds already have one, and `revalidateDueDomains` is
bounded far tighter (`REVALIDATE_K = 5` at a 3s ceiling). Expect the window to collapse toward
`ceil(n / 4) × 10s` — roughly 90 seconds at ~36 feeds — within a cycle or two. Aim the redeploy at
an early cycle, and if you are attempting it later in the window, watch for `processing: true`
rather than assuming half an hour of slack.

If (b) is absent the reclaim was not exercised — say so and retry, rather than recording (a)
alone as if it proved the fix.

### Step 4 — Record the merge precondition **[claude]**

**Output:** AC 4's evidence, written where the PR can point at it.

AC 2's timestamps must predate this feature's merge commit. There is no automated enforcement
and the spec says so plainly: the repo's one-long-branch/one-PR convention gives exactly one
merge, so any "Phase A closes before Phase B/C merges" phrasing is satisfied by the convention
regardless of what actually happened. The mechanism is calendar ordering plus Nick applying the
precondition at merge time.

**Gate (AC 4):** the Execution log carries AC 1-3 evidence with timestamps, and the eventual PR
description links this file. Checkable after the fact against `git log` and the Dokploy record.

### Step 5 — Monetization ledger entry **[claude]**

**Output:** the dated entry `CLAUDE.md` mandates for a pricing-relevant decision.

Append to `docs/monetization.md`: the per-user cadence lever was considered for this spec and
**cut**; why (feeds are deduped across subscribers, so one subscriber's cadence would apply to every subscriber of a shared feed,
which is most of them); and what a real
implementation needs instead (per-subscription *delivery* gating, a feature rather than a seam).

Round 1 of spec review claimed this entry as already written and round 2 found no such entry —
which is why it is a step with a gate rather than a footnote.

**Gate (AC 5):** `git diff docs/monetization.md` shows the dated entry.

## Traceability

| AC | Proven by |
|---|---|
| 1 | Step 2 gate — `lastPolledAt` advances (curl timeout is inconclusive, not failure) |
| 2 | Step 3 gate — two readings ≥48h apart, no interactive session |
| 3 | Step 3 gate — completed cycle after the redeploy AND the `boot: reclaimed` log line |
| 4 | Step 4 gate — evidence recorded, timestamps predate merge |
| 5 | Step 5 gate — `docs/monetization.md` diff |

Step 1 closes no spec AC — it is a precondition that makes AC 1's and AC 3's gates meaningful
rather than a criterion of its own.

## Risks

| Risk | Fallback |
|---|---|
| Dokploy's scheduled jobs prove unreliable or unavailable | System cron on main-box hitting the same URL; the endpoint is the mechanism, the scheduler is not |
| The 48h window slips and blocks the feature | It does not block BUILDING phases 2-5, only merging them. Start Step 1 first and build in parallel |
| A redeploy inside the window lands between cycles, so no job was mid-flight | The `boot: reclaimed` line is absent and the gate is NOT met. Retry the redeploy against an observed `processing: true` row rather than recording the completed-cycle half alone |
| Step 2 slips more than ~an hour after Step 1, so every staggered feed is past due and the herd reforms | Re-run Step 1. The values are absolute timestamps, and this failure is SILENT — the only signal is the gate, so re-assert it at cron-start rather than trusting the earlier run |
| The stagger script points at the wrong database | It refuses to write: the write-through probe (sentinel set via the live server, read back from the connected Mongo) is a precondition, not a log line. A read-only check would pass against a clone, which this repo builds routinely |
| Production admin credentials are not to hand when Step 1 runs | Step 1 stops. There is no unauthenticated read path to probe with, so an unproven target means no run |
| One tick's worth of feeds still overruns the 15-minute cadence | Step 2's recorded duration is the input. If a tick cannot finish inside the cadence, widen the stagger (spread across two intervals) before blaming the cadence. **But check WHICH phase overran first:** widening the stagger only shrinks per-feed fetch load. A favicon-phase overrun is bounded by the cycle's distinct-domain count, not its due-feed count, so the stagger is the wrong lever for it — `BACKFILL_K` / `REVALIDATE_K` are |
| An interactive session accidentally hits `/run` during the window | Restart the window. Record the contamination rather than reporting a clean run |

## Verification

- [ ] Over SUBSCRIBED feeds only: none has a null `nextDueAt`; no fixed-grid 15-minute window
      holds more than `ceil(n / 4)`, with `n` resolved at run time (not a hard-coded 63)
- [ ] The stagger script's write-through target-proof appears in the recorded run's output
- [ ] Stagger assertion re-run and green AFTER the cron was confirmed scheduled (unconditional)
- [ ] Manual curl run with `--max-time 2000`; `lastPolledAt` advanced (feed id + before/after
      recorded) and the request's real duration noted
- [x] Two `lastPolledAt` readings ≥48h apart, no interactive session between — **AC 2 CLOSED
      2026-07-30**, see the execution log entry below
- [ ] One no-op redeploy performed inside the window, timestamp recorded — **no deploy occurred
      between 2026-07-27 and 2026-07-30 (confirmed by Nick 2026-07-30), so AC 3 is UNTESTED
      rather than failed. It rides the next real production deploy**
- [ ] A `payload-jobs` cycle completed after that timestamp
- [ ] `boot: reclaimed N stale poll job(s)` present in the boot log for that redeploy —
      **contested and recommended for removal; read "AC 3(b) is over-specified" in the execution
      log before spending anything chasing this line**
- [ ] `docs/monetization.md` carries the dated cadence-cut entry
- [ ] Execution log holds all of the above with real timestamps

## Execution log

### 2026-07-30 — AC 2 CLOSED; AC 3 untested and its (b) clause contested

**AC 2 — GATE GREEN.** Closing reading taken 2026-07-30T12:06:35Z against production Mongo,
**66.6 hours** after the 2026-07-27T17:08Z baseline (the gate needs ≥48h):

```
subscribed feeds: 54                       (31 at baseline — the user added 23 during the window)
null lastPolledAt: 0
oldest lastPolledAt: 2026-07-30T06:00:00.394Z
newest lastPolledAt: 2026-07-30T11:45:00.365Z     (21 minutes before the reading)
lastPolledAt >= window close (2026-07-29T17:08Z): 54 of 54
lastPolledAt still pre-baseline (NEVER polled since stagger): 0
payload-jobs rows: 0                       (expected — deleteJobOnComplete defaults true)
```

**The scheduler, specifically, is what produced this** — not merely "polling happened". Every
`nextDueAt` in the reading lands on a clean `:00 / :15 / :30 / :45` boundary, which is the `*/15`
cron's grid and nothing else. A 41-feed batch shares the identical `nextDueAt` of
`2026-07-30T12:30:00.298Z`, the same single-`now`-per-cycle lockstep the 07-27 entry observed.

**The "no interactive session between readings" clause is satisfied by construction, which is
stronger than attesting to it.** The original worry was that a human hitting `/run` (or Refresh)
could forge scheduler evidence. It cannot: `app-feeds.$id.refresh.ts:5-6` writes items,
observation fields and `lastManualRefreshAt` only, and pointedly **never** `lastPolledAt`,
`nextDueAt` or `consecutiveFailures` — those are reserved to the scheduled poller. So every
timestamp above has exactly one possible author. This matters because the window was NOT
interaction-free — 23 subscriptions were added inside it — and under the original reading of the
clause that alone would have voided the window and cost another 48 hours for nothing.

**AC 3 is UNTESTED, not passed.** Nick confirmed on 2026-07-30 that no deployment occurred between
07-27 and now. AC 3 exists to prove a container restart cannot permanently wedge the poller, so
with no restart there is nothing to assess. Per this plan's own Step 3 note it rides the next real
production deploy rather than earning a dedicated one — which, with Actions minutes out until
~08-01, arrives on its own when background-poll or OPML ships.

**Do not read the 54/54 result as AC 3 evidence.** It proves the poller ran continuously for three
days; it says nothing about restart recovery, because no restart happened. Conflating the two
would close AC 3 on a reading that cannot speak to it.

#### AC 3(b) is over-specified — recommend dropping the boot-log clause

Recorded as a decision so the absence reads as judgment rather than an oversight. Three findings,
all from reading `src/lib/pollJobRecovery.ts`:

1. **The boot reclaim is the redundant recovery path, not the primary one.**
   `reclaimStalePollJobs` is called from `onInit` *and* from `recoverBeforeRun` at the top of the
   `/run` wrapper (`pollJobRecovery.ts:141`), which fires on every 15-minute cron hit. A job wedged
   at `processing: true` therefore self-heals within one cadence whether or not any container ever
   reboots. AC 3(b) was written as though boot were the only door.
2. **The line is unobservable without manufacturing the failure.** `onInit` emits it only when
   `reclaimed > 0` (`payload.config.ts:113`), so seeing it requires a container to die inside the
   *seconds* a cycle actually runs — and the 07-27 entry above already established that a cycle is
   3-4 seconds, not the 30 minutes originally assumed. **Absence of the line is the expected
   result, so it can never discriminate.** That is the opposite of what the clause was added for.
3. **The mechanism has ~30 unit tests** in `pollJobRecovery.test.ts`, including
   `case 5 — the deadlock cannot return` and a test pinning the standoff that existed without the
   reclaim.

Cheaper substitute if the boot line is ever wanted specifically: `docker kill` the local container
mid-poll and restart it. That reproduces the wedge deliberately, needs no production window, and
is repeatable — where the production version is a coin flip on timing that mostly returns nothing.

#### One finding outside this epic's scope

All 13 feeds carrying `consecutiveFailures > 0` are Reddit feeds, 12 of them at exactly 3 —
a blocked datacenter IP, not a poller defect. Backoff caps at daily (`pollFeeds.ts:17`) so they
degrade rather than die. Logged separately by Nick.

### 2026-07-27 — Steps 1, 2 and 5 COMPLETE against production

**Step 1 — stagger — GATE GREEN.** `node scripts/stagger-next-due.mjs --commit`, 16:27Z:

```
authenticated as <the production admin>
target-proof: https://riverbedfeed.com writes to mongodb://100.77.21.103:27017/riverbed
  (sentinel round-tripped on feed 6a6414edac3e7c1a3e479a50, prior value restored)
assigned nextDueAt across 31 subscribed feeds
ok: every subscribed feed has a nextDueAt (31/31 read back, 0 null)
ok: no fixed-grid 15-minute window holds more than ceil(31/4)=8 feeds (worst=8, 5 windows)
```

**Step 2 — cron scheduled — GATE GREEN.** Dokploy schedule, `*/15 * * * *`, UTC. Manual run
returned HTTP 200. Verified from production Mongo, not from the command's exit code:

```
baseline 17:05:15Z — 31 feeds, 4 due, most recent lastPolledAt 2026-07-25T01:46:46Z, 0 job rows
after    17:08:49Z — 5 feeds advanced, 0 due, consecutiveFailures 0 on all five
  UXmatters                  -> 17:08:23.716Z   next 18:08:22.925Z
  Martin Fowler              -> 17:08:23.654Z   next 18:08:22.925Z
  moz (en-US)                -> 17:08:23.486Z   next 18:08:22.925Z
  Banking Dive - Latest News -> 17:08:23.314Z   next 18:08:22.925Z
  Detailed                   -> 17:08:22.937Z   next 18:08:22.925Z
```

Five rather than four because `Detailed` came due in the 3.5 minutes between snapshot and run.

**Request duration (AC 1, part 3): 3 seconds for the 5-feed cycle, 4 seconds for a later
0-feed cycle.** Recorded because it is the input to whether the 15-minute cadence has headroom.
It has a great deal: a full tick is bounded at `ceil(31/4) = 8` feeds by the stagger, and even the
pathological case where all 8 time out at `feedFetcher`'s 10s ceiling lands near 80 seconds, under
10% of the 900-second cadence. The 4-second floor on a cycle with nothing due is fixed overhead
(job queue plus the trailing favicon phase), not per-feed cost.

Note this also settles the review advisory about the favicon phase: v1's ~30-minute worst case was
first-cycle backfill of domain-less feeds, and these cycles confirm it has collapsed now that
favicons are resolved. **Do not plan the redeploy timing around a 30-minute window — the real one
is seconds**, so Step 3's "watch for `processing: true`" needs a tight loop, not a leisurely check.

**Three things the run established that the plan had wrong or unstated.**

1. **The poller HAD already run in production once** — every feed carried a `lastPolledAt` of
   2026-07-25T01:44-01:46Z, a single ~2.5-minute burst. This file's premise that it "has never
   been fired in production" is false as written; the SCHEDULED poller had never run, but
   something triggered one manual cycle during provisioning. The conclusion is unaffected and the
   herd was real: 30 of 31 feeds were left permanently past due by that burst.
2. **Half of Step 1's gate could not fail.** "Zero feeds have a null `nextDueAt`" was already true
   for all 31 before the stagger ran, because that 7/25 cycle stamped every one of them. The
   bucket assertion (`worst=8 <= ceil(31/4)=8`) is the only half doing work. Recorded rather than
   removed, since it is still the right assertion for a database where the poller never ran.
3. **The lockstep is confirmed, live.** All five feeds polled in this cycle received the IDENTICAL
   `nextDueAt` of 18:08:22.925Z — `runPollCycle` capturing `now` once at cycle start and stamping
   every feed from it. That is the batch formation this step's stagger exists to bound, observed
   directly rather than inferred. The four-bucket convergence the header describes is now visible
   in the data.

**AC 3's gate was unsatisfiable as written and is corrected above** — completed job rows are
deleted (`deleteJobOnComplete` defaults true), proven by this cycle leaving zero `payload-jobs`
rows behind. `lastPolledAt` replaces the job row as evidence (a).

**Step 5 — monetization ledger — DONE.**
Gate: `git diff docs/monetization.md` → `1 file changed, 19 insertions(+)`, a `## 2026-07-27`
block recording the cadence lever's cut, the structural reason (feeds are deduped across
subscribers, so one subscriber's cadence would apply to every subscriber of a shared feed), and that a real version needs per-subscription delivery gating.

**Now open: AC 2's 48-hour window, started 2026-07-27T17:08Z.** No interactive session may hit
`/api/payload-jobs/run` until it closes, or the evidence proves nothing about the scheduler.

### Superseded — earlier entry from this session



Branch `feat/background-poll-refresh`, off `main` after PR #17 landed the spec and plans
(`a82b5c4`). Steps are being taken out of numeric order deliberately: Step 5 has no dependency on
Steps 1-4, and Steps 1-4 are blocked on inputs only Nick can supply. That deviation from strict
gate order is recorded here rather than left implicit.

**Step 5 — monetization ledger entry — DONE.**
Gate: `git diff docs/monetization.md` shows the dated entry. Result: `1 file changed, 19
insertions(+)`, a `## 2026-07-27` block recording the per-user cadence lever's cut, the structural
reason (feeds are deduped across subscribers, so one subscriber's cadence would apply to every subscriber of a shared feed), and what a real version needs instead
(per-subscription delivery gating, a feature rather than a seam). Supersedes the 2026-07-20 entry
that had floated the lever as ready-made.

**Step 1 — `scripts/stagger-next-due.mjs` written, NOT yet run. Gate cannot pass yet.**
`node --check` clean; `pnpm exec tsc --noEmit` exit 0; `pnpm vitest run` 21 files / 323 tests
passed. The script implements the plan as written: subscribed-feed population resolved at run time
via `subscriptions.distinct('feed')` (never a hard-coded count), uniform
`nextDueAt = now + (i / n) * 60min` assignment, and the write-through target-proof modeled on
`gate-post-limit.mjs` — authenticate as admin, PATCH one feed's `nextDueAt` to a far-future
sentinel through the HTTPS API, read that exact value back from the connected Mongo, refuse
otherwise. `BASE_URL`, `MONGODB_URL`, `ADMIN_EMAIL` and `ADMIN_PASSWORD` have **no defaults** by
design, since an inferred target is the documented failure mode. It defaults to a dry run and
writes only under `--commit`; the dry-run path warns that the sentinel is still in place, because
only the real assignment overwrites it.

**Blocked, and why the gate is not merely "not run yet":** the gate asserts against PRODUCTION
Mongo, and Step 1 must run in the same sitting as Step 2's cron scheduling — the values are
absolute timestamps, so a stagger seeded more than roughly an hour before the cron exists is
already past due and the herd reforms silently. Running it now, ahead of the Dokploy work, would
produce a green log line for a state that had already decayed.

Needed from Nick:
- Production `ADMIN_EMAIL` / `ADMIN_PASSWORD` and the production `BASE_URL` / `MONGODB_URL`.
  `Feeds.access.read` requires a user and `/api/health` leaks nothing, so there is no
  unauthenticated path to prove the target with.
- The Dokploy scheduled job (Step 2), in the same sitting.

**Staleness caught while setting up, worth recording because it post-dates this phase's approval.**
`main` moved between the just-in-time review and implementation:
- `boot: reclaimed` moved from `payload.config.ts:110-111` to `:112` when `jobTasks.ts` was
  extracted. Mechanism and AC 3 gate unchanged; citation corrected.
- The stale-job reclaim is no longer scoped to a single slug. `pollJobRecovery.ts:79` now exports
  `RECLAIMABLE_TASK_SLUGS = ['pollFeeds', 'importOpml']`, because `importOpml` was given a
  heartbeat. This **falsifies a load-bearing claim in the approved spec** (AC 19 and design
  question 2 both said the reclaim must stay scoped to `pollFeeds` because only it heartbeats).
  The real rule is "only reclaim tasks that heartbeat," and there is now a worked pattern for
  adding one — giving design question 2 a second candidate answer. Recorded in the spec for phase
  3's just-in-time review; AC 19's contract is satisfiable either way, so it is a mechanism change,
  not a scope change, and the spec was not reopened.
- PR #19 (`01413c9`) documents that `{feed, guidHash}` and `{feed, publishedAt}` already exist on
  `items`, which bears directly on design question 5 (phase 2's index). Recorded in the spec.
None of these affect Phase 1's own ACs.

### 2026-08-02 — AC 3's route to closure decided (Nick)

**AC 3 will close on the merge deploy of PR #21, not on a dedicated redeploy.** Nick's call, taken
once every phase was built and review-clean.

This is what this plan's own Step 3 note already anticipated — AC 3 "rides the next real production
deploy rather than earning a dedicated one" — so the decision confirms the plan rather than
departing from it. Merging PR #21 IS that deploy.

**So there is no pre-merge production task.** Merge, then take the reading.

**What the reading must show**, restated here because it is easy to take the wrong half: polling
resumes after the container restart, AND the reclaim is PROVEN to have run. This plan's risk table
warns that a redeploy landing between cycles leaves no job mid-flight, in which case the
`boot: reclaimed` line is absent and the gate is **not** met — retry against an observed
`processing: true` row rather than recording the completed-cycle half alone.

**Also still unactioned:** this plan recommends dropping AC 3's (b) boot-log clause as
over-specified. That recommendation stands and has not been applied to the spec.

**Correcting the record:** `docs/HANDOFF.md` had been saying AC 2, 3 and 4 were all open. AC 2 and
AC 4 both closed on 2026-07-30, in the entry above. Only AC 3 is open. The handoff is fixed.

### 2026-08-02 — AC 3 DROPPED (Nick), and phase 1 closes

**AC 3 is cut, not deferred.** Nick's call, taken after v1.3.0 shipped: "I still don't know what
we're doing with this. I think we should scratch it. still seems unnecessary."

It had been open across three sessions and was never met. The reasons it never landed are all
recorded above: no deploy occurred during the observation window, so there was nothing to observe;
this plan's own review recommended dropping its (b) boot-log clause as over-specified; and taking the
reading required a by-hand production Mongo read over Tailscale that no automation here may perform.

**The cost, stated plainly rather than buried.** AC 3 was the only criterion covering restart
recovery. If the poller fails to resume after a container restart, or a stale in-flight job wedges
it, the feature keeps looking correct and quietly stops working — Refresh still returns instantly
because it reads the database, and the database simply stops getting fresher. No gate in this project
detects that, and the reclaim path in `payload.config.ts`'s `onInit` now ships with no production
evidence behind it.

**The cheap replacement, if it is ever wanted, is monitoring rather than an AC:** an alert on
`lastPolledAt` going stale across all feeds catches the same failure continuously, instead of once
per redeploy and only when someone remembers to look.

**Phase 1 is therefore complete.** AC 1, 2, 4 and 5 are closed; AC 3 is cut. Its Asana subtask and
the epic's parent close with it.

## Review log

- 2026-07-26 — **changes requested — 2 blocking / 3 advisory** (independent Sonnet subagent,
  code verified live). AC ledger cross-checked against all five phase files: 1–36 each owned
  exactly once, Phase 5 leaves none open, and Phase 1's "touches none of the nine design
  questions" claim holds (all nine belong to Phases 2–4). Two findings block:
  1. **Step 1/2 — first-run backlog is unaddressed.** `Feeds.nextDueAt` has no `defaultValue`
     (`src/collections/Feeds.ts:70`), and the due query treats a null `nextDueAt` as due
     (`src/lib/pollFeeds.ts:132`: `or: [{ nextDueAt: { less_than_equal: now } }, { nextDueAt:
     { exists: false } }]`). Since the poller has never fired, EVERY currently-subscribed feed
     is due on tick one. `GET /run` runs the cycle synchronously before responding
     (`scripts/gate-poll.mjs:8`), each feed carries a 10s fetch timeout
     (`src/lib/feedFetcher.ts:62`), and the trailing favicon phase was measured at up to ~30
     minutes worst case in v1 Phase 6. Nick's real subscription list (~36 feeds, per the
     second-brain riverbed hub) is about to hit this path for the first time. Step 1's gate
     ("one manual curl... returns 200") gives no expectation-setting for a long-running first
     hit and no guidance on curl/proxy timeouts that could make the request look like it failed
     while the cycle completes server-side anyway.
  2. **Step 2 — the AC 3 gate can pass vacuously and the plan leaves a disambiguating signal
     uncaptured.** The gate ("a `payload-jobs` row shows a cycle completed after the redeploy
     timestamp") is satisfied identically whether or not the reclaim path actually fired. The
     Risks table already admits this ("note it honestly... re-run nearer a tick if the evidence
     matters") but the plan never instructs capturing the one signal that would prove reclaim
     ran: `onInit` logs `boot: reclaimed ${n} stale poll job(s)` only when a genuine reclaim
     happens (`src/payload.config.ts:110-111`). Step 2 should require pulling Dokploy's boot
     logs for that line as part of the gate's evidence, and should give concrete guidance for
     timing the redeploy to land mid-cycle (e.g. watching the admin for a `processing: true`
     row, or deliberately targeting the long first backlog-clearing cycle from finding 1).
  Three advisory (not blocking, no action required to proceed): `access.run` grants any
  logged-in user regardless of `CRON_SECRET` (`payload.config.ts:119-121`) — pre-existing
  behavior, unchanged by this phase, low blast radius single-user-first; a pre-existing
  non-atomic double-queue race in `ensurePollJobQueued` (`pollJobRecovery.ts:209-227`) could
  produce a duplicate `payload-jobs` row early in the observation window if Step 1's manual
  curl and the newly-scheduled cron's first tick land close together — idempotent by design,
  worth knowing so it isn't mistaken for a new defect; Step 2 bundles two ACs/gates (AC 2, AC
  3) in one step, defensible since both ride the same 48h window.
  Status stays `in-review`; resolving finding 1 and 2 with Nick before implementation.
- 2026-07-26 — changes requested — 2 blocking / 3 advisory. Both blocking findings were real and
  both are applied.
  **B1 — the first tick would have fetched every feed at once, and the plan said nothing about
  it.** `Feeds.nextDueAt` has no `defaultValue` and a null reads as due, so with the poller never
  scheduled all 63 production feeds come due together; `GET /run` then executes the cycle
  SYNCHRONOUSLY before responding, so Step 1's original gate ("one manual curl returns 200")
  could have meant a curl hanging for tens of minutes, or timing out client-side while the cycle
  continued server-side — and the plan gave no timeout guidance and no stance on either.
  **Verifying it turned up something the review did not:** this is not a first-run problem.
  `runPollCycle` captures `now` once at cycle start (`pollFeeds.ts:111`) and writes
  `nextDueAt = now + interval` for every feed in that cycle (`:161`), so feeds polled together
  stay in lockstep **permanently** — all 63 in one sequential burst every hour, forever.
  Nick's call: a new **Step 1** seeds staggered `nextDueAt` values against production before the
  cron exists, which bounds the first tick AND de-synchronizes the herd for good (the stagger is
  self-perpetuating, since each feed's next due time comes from the cycle that actually polled
  it). Fixing the lockstep at its source inside `runPollCycle` is the better long-term shape and
  is deliberately NOT done here — that is shipped, hardened polling code this phase is scoped
  away from. Recorded as a follow-up.
  **B2 — the AC 3 gate could pass without the reclaim ever running.** A completed cycle after the
  redeploy timestamp is equally true whether the deadlock fix fired or the redeploy simply landed
  between cycles, and the original Risks table admitted as much while still accepting it. The
  gate now also requires the `boot: reclaimed N stale poll job(s)` line, which `onInit` emits
  ONLY on a genuine reclaim (`payload.config.ts:110-111`), plus guidance to time the redeploy
  against an observed `processing: true` row rather than hoping.
  **Advisories, recorded not actioned:** `jobs.access.run` grants any logged-in user regardless
  of `CRON_SECRET` (pre-existing, low blast radius, not this phase's to change); a pre-existing
  non-atomic double-queue race in the `/run` wrapper can leave a benign duplicate job row if the
  manual curl and the first cron tick land together — idempotent, so do not mistake it for a new
  defect during the window; and Step 3 bundles AC 2 and AC 3, which is defensible since both are
  observations of the same 48-hour window.
- 2026-07-26 — changes requested — 4 blocking / 4 advisory. **All four landed on the Step 1 that
  round 1 added** — the same pattern the spec's four review rounds showed, and the reason this
  phase got a second pass rather than being approved on the strength of "a fix was applied."
  - **Time decay.** The stagger writes absolute timestamps, so if the cron were not scheduled
    within roughly the hour, every feed would already be past due and the herd would reform —
    the original bug, SILENTLY, with a log line claiming otherwise. Step 1 now runs in the same
    sitting as Step 2, says to re-run if that slips, and the gate is re-asserted at cron start.
  - **Wrong population, and a gate that would fail a correct implementation.** "63 production
    feeds" came from a stale dev-clone snapshot (the `riverbed_pwa` lane database), not production;
    the script touches only SUBSCRIBED feeds (`runPollCycle` scopes to `subscribedFeedIds`,
    `pollFeeds.ts:130`). So "zero feeds have a null `nextDueAt`", read literally against the
    whole collection, fails against the unsubscribed rows a correct script deliberately leaves
    alone. Population and gate are both scoped now, with `n` resolved at run time.
  - **No target proof on a script that writes every subscribed feed row.** This is the one worth
    naming: the rule *never let a destructive script infer its target* is in this spec's own
    Constraints, and the repo has TWO recorded incidents of precisely that failure
    (`docs/HANDOFF.md:242`, and a recorded lane incident where a run reached the neighbouring lane's server and wiped its fixtures). `MONGODB_URL` defaults
    independently, so a wrong-target run either silently no-ops — leaving production unstaggered
    while the run reports success — or corrupts a neighbouring lane. The script must now prove
    its target the way `gate-post-limit.mjs` does: read a known feed through the production HTTPS
    API and confirm that same id is in the Mongo it is about to write. `migrate-capture-templates.mjs`
    does not do this and is the bad precedent, not the model.
  - **Step 3 contradicted Step 1.** It told Nick to time the redeploy into "the long first
    backlog-clearing cycle" — the very thing Step 1 exists to eliminate. Leftover text from
    before the round-1 fix. Now points at the trailing favicon phase, which is genuinely
    unbounded (`pollFeeds.ts:166-184`).
  **Advisories folded in:** "self-perpetuating" overstated the mechanism — because 60 is an exact
  multiple of the 15-minute cadence, feeds sharing a tick are re-stamped to that tick's `now` and
  the spread converges to up to FOUR stable batches rather than a continuous per-feed spread (the
  ~n/4 bound holds, the description was wrong); per-feed interval overrides and backed-off feeds
  take an offset from the 60-minute default window and self-correct after their first poll;
  `--max-time 2000` is seconds, not milliseconds; and "any 15-minute window" is now specified as
  fixed-grid so the implementer does not have to choose unaided.
  **Verified sound and unchanged:** the AC ledger across all five phase files, re-enumerated
  rather than trusted — 1-36 each owned exactly once — and round 1's B2 fix (the
  `boot: reclaimed` requirement) which closes the vacuous-pass hole on its own.
- 2026-07-26 — changes requested — 2 blocking / 1 advisory. Two of round 2's four fixes held
  (population scoping, and Step 3's contradiction); the other two did not, and both failures were
  the same kind — an intent written down rather than a mechanism built.
  - **The target-proof was the wrong SHAPE, and misattributed.** It specified read-then-verify
    ("confirm this feed id is present in the connected Mongo") and credited that to
    `gate-post-limit.mjs`. That file actually does **write**-then-verify (`:106-135`): authenticate,
    POST through the live server, then confirm THAT SPECIFIC WRITE landed in the database about to
    be touched. The difference is the whole point — this repo routinely builds point-in-time clones
    that preserve ObjectIds (as the `riverbed_pwa` lane clone did), and a presence check passes against
    every one of them. Only a fresh write distinguishes the real install from a copy of it. The
    probe is now a write-through sentinel on `nextDueAt` itself, so it is self-cleaning: the real
    stagger overwrites it moments later. **Auth is also now named as a dependency** rather than
    assumed — `Feeds.access.read` requires a user and `/api/health` leaks nothing, so there is no
    unauthenticated path to probe with, and without production admin credentials Step 1 stops.
  - **The time-decay fix was advice, not a gate.** The re-assertion lived only in the Risks table
    as a conditional, triggered by Nick's own read of "roughly the hour", for a failure mode the
    plan itself calls silent. Step 2's gate now re-runs Step 1's assertion query
    **unconditionally**, after the scheduler is confirmed and before the manual curl.
  - **Advisory folded:** the four-bucket convergence claim holds only for feeds on the default
    60-minute cadence. A `pollIntervalMinutes` override or a backed-off `effectiveIntervalMinutes`
    that is not a multiple of 15 drifts across ticks instead of settling. The gate is unaffected
    (it checks the uniform initial assignment once), but the steady state is "up to four buckets
    plus drifting outliers".
  **Re-verified sound:** the AC ledger across all five phase files, enumerated directly again —
  1-36 each owned exactly once; every code citation fresh against the live tree; the ~30-minute
  favicon worst case traced to v1 Phase 6's pass-4 log rather than fabricated; and `--max-time
  2000` consistent with `ceil(36/4) x 10s` plus that tail.
- 2026-07-27 — **APPROVED** — 0 blocking / 4 advisory (just-in-time review, independent Sonnet
  subagent, every code citation re-opened against the live tree). The two fixes from the prior
  round were verified real and sufficient: `Feeds.nextDueAt` still has no `defaultValue`
  (`Feeds.ts:70`), the null-is-due clause (`pollFeeds.ts:132`) and the lockstep re-stamp
  (`:111`, `:161`) are unchanged, so the stagger addresses a live problem; and
  `payload.config.ts:110-111` confirms `onInit` emits `boot: reclaimed` only when `reclaimed > 0`,
  so the AC 3 evidence requirement is the real discriminator it claims to be. The write-through
  target-proof was confirmed to match `gate-post-limit.mjs:106-135`'s actual write-then-verify
  shape, not the read-only shape an earlier draft misattributed to it. Every citation held except
  one incidental line pointer.
  **All four advisories applied:**
  1. Dropped the `docs/HANDOFF.md:242` line pin — it had already rotted (that line is now
     unrelated text; the incident moved to `:294-299`). This was structural, not a slip:
     PIPELINE.md declares `HANDOFF.md` overwritten on every phase close, so ANY line-pinned
     citation into it rots by design. The lane-incident citation carries the point
     alone and was verified accurate.
  2. Named the favicon window as a **first-cycle phenomenon**. The ~30-minute v1 figure assumes
     many domain-less feeds needing backfill (`BACKFILL_K = 20`, `faviconResolver.ts:15`), but
     OPML import resolves favicons inline (`pollFeeds.ts:180-182`) and `revalidateDueDomains` is
     bounded far tighter (`REVALIDATE_K = 5`, 3s ceiling) — so the real redeploy window collapses
     toward ~90s at ~36 feeds within a cycle or two. Planning the whole 48 hours around half an
     hour of slack would have burned several redeploy attempts.
  3. Split the cadence-overrun fallback by phase: widening the stagger only shrinks per-feed fetch
     load, while a favicon-phase overrun is bounded by distinct-domain count, so the stagger is
     the wrong lever there.
  4. Stated what the target-proof actually proves — that `BASE_URL` and `MONGODB_URL` agree, which
     is what defeats the preserved-ObjectId clone, but NOT that the supplied `BASE_URL` is
     production rather than another self-consistent deployment. Residual inherited from
     `gate-post-limit.mjs`'s pattern, not introduced here.
  Also noted, not actioned: a narrow race where saving the Dokploy schedule on a 15-minute clock
  boundary lets its first tick fire before the decay assertion runs. Recovery is unchanged, so it
  is recorded inline as "don't save on a boundary" rather than given a gate.
