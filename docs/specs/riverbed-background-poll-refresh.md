---
title: Refresh as background-poll model
status: approved
asana: 1216787680399129
created: 2026-07-26
updated: 2026-08-02
---

# Refresh as background-poll model

## Problem / Goal

Refresh today does live external RSS fetches in the request path: `refreshScope`
(`src/app/_frontend/reader.tsx:667`) walks the scope's feeds in batches of 6 at up to 10s
each, so 30 feeds is ~60 seconds of watching a progress bar. Feedly feels instant because
reading and fetching are different jobs — a background poller keeps feeds fresh on its own
schedule, and the reader only ever reads what is already there. Riverbed has the poller half
built and hardened (`runPollCycle`, heartbeat, stale-job recovery, shipped in v1.1.0) but
**nothing fires it in production** (Phase 6 Step 11 never ran), and the reader still fetches
live.

Target model: **reading never waits on the network.** A background poller keeps feeds fresh on
its own schedule, and the reader only ever reads what is already there. While the reader is open
a cheap existence probe asks whether anything new has arrived and lights an orange dot on the
Refresh control when it has; tapping Refresh re-reads the list from already-polled data, clears
the dot, and enqueues a background fetch of the current scope so the next read is fresher still.
The sidebar shows a dot on feeds that got something new since you last had the reader open, and
a user returning after hours away finds posts already waiting on first paint.

Decisions bound by Nick (kickoff 2026-07-26, then after four spec review rounds and a devtools
session on Feedly 2026-07-27):

- The kick **force-fetches the current scope** rather than due-feeds-only, and runs as a **queued
  job** so a lost kick leaves a visible row. It does NOT inherit single-ownership guarantees —
  `enableConcurrencyControl` is off, and the stale-job reclaim covers only tasks that heartbeat
  (`RECLAIMABLE_TASK_SLUGS`, which `main` widened to `['pollFeeds', 'importOpml']` on 2026-07-27;
  see design question 2, which now has two candidate answers rather than one). Safety comes from a
  trigger scoped to the kick's own job (AC 14) and an atomic per-feed claim (AC 17), both
  falsifiable. *(Corrected 2026-07-30: said "a dedicated queue", which names one of the two
  mechanisms AC 14 permits. Phase 3's review chose `runByID`; see the Constraints note.)*
- The **cadence seam is cut**: feeds are deduped across subscribers, so a per-user fetch cadence
  cannot differ between the subscribers of one shared feed.
- **The client does NOT prefetch content, and Refresh is a read.** This reverses the design three
  spec rounds were built on. Feedly's own client, inspected 2026-07-27, polls
  `/v3/streams/ids?newerThan=<ms>&unreadOnly=true&count=1` — an existence probe returning at most
  one id — shows an orange dot on its refresh control, and fetches content only on click. Refresh
  feels instant there because the read is small and served from already-polled data, which is
  exactly Riverbed's situation: `computeUnreadSummary` measures **32-47ms** at reference-fixture
  scale. The elaborate prefetch-and-merge design solved a latency problem that does not exist.
  Deleting it also deletes viewport anchoring, the per-item "new" marker and its collision with
  River auto-mark, undated merge ordering, and a contradiction where one AC required the
  read-state exclusion another forbade — four of the nine carried design questions, gone rather
  than answered.
- **A dot, not a count.** The probe asks whether, never how many; a count would need the expensive
  query for information that does not change whether you look.
- **Polling continues while the tab is hidden**, with an immediate check on becoming visible —
  observed in Feedly with the tab fully backgrounded. An earlier draft stopped on hide, which was
  invented rather than measured.
- The sidebar dot means **new since you last had the reader open**, cleared on reader load.
- **The read answers; the kick stays quiet unless it failed** (2026-07-31, from the AC 31
  walkthrough — AC 34). An empty read says "Nothing new" instead of narrating the background job;
  the kick renders only failure. **Refresh always acts** — a no-op-when-nothing-pending rule was
  proposed and withdrawn (see the log; the dot it would have keyed on updates only every 120s).
- **The failure message is TRANSIENT; the durable signal lives on the feed row** (2026-08-01,
  from the Phase E walkthrough — the second scope change this AC family's walkthroughs have
  produced, and this one REJECTED the built Phase E). Nick, on mobile, watching "Could not reach
  some feeds" hold the button: *"I'd rather the 'could not reach some feeds' be temporary instead
  of taking over the button forever. That should be a warning icon next to the dead feed, no?"* —
  and, on shipping as-was: *"it looks broken as it is, so we should not ship it like this."* A
  control whose label indefinitely stops saying "Refresh" reads as a broken button, not a message.
  AC 34's persistence clauses are superseded (bounded transience; **channels CHANGED again on
  2026-08-02 — the failure moved off the button's label onto a warning toast**, round 4 B6 having
  found this parenthetical still saying "channels unchanged"); **AC 38 /
  Phase F** adds the per-feed health mark that takes over the durable half. **They ship together,
  deliberately:** the persistence existed only because the button was the sole actionable failure
  signal anywhere, so removing it before the mark exists would leave a build with no durable
  signal at all — the same two-halves-of-one-design coupling the first amendment review
  established for AC 34 itself.

## User stories

- **S1** — As a reader with the app open, I want a quiet signal that something new has arrived,
  so I know there is a reason to refresh without anything moving under me. → AC 6, 7, 8, 9, 10
- **S2** — As a reader tapping Refresh, I want the new posts on screen immediately, so the tap
  reads as revealing rather than starting something. → AC 11, 12
- **S3** — As a reader who tapped Refresh, I want the scope's feeds fetched in the background so
  "fresh now" costs me nothing, and I want to be told when it could NOT be done **while I am still
  waiting on it**. → AC 13-20, 34
  *(Bounded 2026-07-31, round 9 A5: "told when it could not be done" is delivered for a failure
  observed inside AC 8's 90-second acceleration window, and for an enqueue that fails outright.
  A job that takes longer than that to fail is silent in the session — the deferral argued under
  Phase E's "Deferred" and listed in Out of scope. The story is written with its bound rather than
  as an absolute it cannot keep.)*
  *(Amended 2026-07-31: "know when it finished" was written when Refresh triggered the fetch and
  its progress was the only feedback a tap gave. Refresh is now a read that puts the articles on
  screen immediately, so the READ's completion announces itself and only failure needs saying.
  Precisely — round 8 A10 — the KICK's completion does not announce itself: what it fetched
  surfaces through the dot, up to one steady cadence later. That is the designed behaviour, since
  the kick exists to make the NEXT read fresher, not this one.)*
- **S4** — As a reader returning after hours away, I want posts already waiting on first paint,
  so arrival never starts with a fetch. → AC 1, 2, 12
- **S5** — As a reader glancing at the sidebar, I want a dot on feeds that received something
  since I last had the reader open, so I can see *where* the new things are. → AC 21-26
- **S6** *(infrastructure)* — As the operator, I want scheduled polling proven alive in production
  across a redeploy, so the whole model's premise holds. → AC 1, 2, 3, 4, 5
- **S8** — As a reader with a feed the poller cannot reach, I want that feed marked where it
  lives, so a dead feed is something I notice and can act on rather than a recurring mystery
  message on a shared button. → AC 38
  *(Added 2026-08-01 at the Phase E walkthrough. The tap's own failure feedback stays S3's; this
  story is the DURABLE half — which feed, visible without tapping anything, surviving until the
  feed actually recovers.)*
- **S7** *(infrastructure)* — As the operator, I want the regression set, indexes and mutation
  evidence to match what was actually built. → AC 27, 28, 29, 30, 31

## In scope

- Scheduling and proving the production poll cron (inherits Phase 6 Step 11 / v1 AC 29).
- A **cheap existence probe** endpoint and a server-issued cursor.
- The orange dot on the Refresh control, driven by that probe.
- Reworking Refresh: re-read the list, clear the dot, enqueue a background fetch.
- A `scopeRefresh` job reached by a job-scoped trigger, its atomic per-feed claim, and its outcome
  signal.
- Sidebar dots with a per-user `dotsSeenAt` baseline.
- Test fixtures that do not exist today: a seeded 30-feed scope and a controllable slow feed
  served locally (never a live external URL).
- Any index the probe query needs, declared and asserted in the same commit.
- Updating the gates the old refresh path anchors, preserving their unrelated coverage.
- **Phase E only:** the read's own answer to a tap ("Nothing new" / the arrival count); the kick's
  failure-only rendering in the scope-Refresh label, which also **deletes the merged
  `refreshing || awaitingKick ? 'Checking…'` label** (`reader.tsx:3254`), **narrows the `sr-only`
  live region** from `(awaitingKick || kickStatus)` to failure only (`:3294-3301`), **drops
  `awaitingKick` from the spinner** (`:3235`, today `refreshing || awaitingKick`), and leaves the
  `KICK_STATUS_VISIBLE_MS` auto-clear effect (`:749-753`) **without a consumer**, since failures
  persist and `ok`/`all-throttled` set nothing; **changes the outcome-consuming effect** (`:529`,
  today `setKickStatus(kickOutcome === 'failed' ? 'Could not reach some feeds' : 'Up to date')`)
  to set nothing for `ok`/`all-throttled`, which is what makes the preceding clause true and what
  keeps a later kick from clearing a standing failure; and leaves the constant
  `KICK_STATUS_VISIBLE_MS` (`:172`) and the derived boolean `awaitingKick` (`:518`) **wholly
  unused** once the effect, spinner, label and live region stop reading them (both symbols are
  confined to `reader.tsx` repo-wide, verified round 12). Also: moving the failure-label clear to the
  tap's first synchronous step in **both** Refresh controls (a wording requirement only — the
  per-feed path already complies); and rebuilding `gate-kick-outcome-latency` around a forced
  failure plus re-deriving `gate-mark-all`'s second-tap block. *(Extended in round 11. Two
  successive rounds found this list short while it read as complete; treat it as the best current
  enumeration rather than a proof of exhaustiveness, and re-derive by grep at implementation time
  — the same standing instruction AC 22 and AC 27 already carry.)*
  *(AMENDED 2026-08-01, Phase F: two clauses above are superseded by the walkthrough rejection.
  Failures no longer persist — a bounded auto-revert RETURNS, so the auto-clear effect regains its
  consumer instead of being deleted, and `KICK_STATUS_VISIBLE_MS` (or its successor constant) is
  live again. Phase 6's commits already deleted both per the old text; Phase F restores a bounded
  timer. Everything else in the bullet stands. The one-artifact-one-instruction rule is why this
  correction sits HERE and not only in the log.)*
  *(AMENDED AGAIN 2026-08-02, second walkthrough, and this supersedes BOTH readings above.
  **"The kick's failure-only rendering in the scope-Refresh label" is dead** — the failure is a
  warning toast and the label is a constant. The 2026-08-01 note is therefore also wrong where it
  says the auto-clear effect "regains its consumer": the toast owns the transience clock (AC 34,
  "One clock, and it is the toast's"), so a label-driving `KICK_STATUS_VISIBLE_MS` has no consumer
  again, and what remains of that state exists only to drive the `sr-only` live region, cleared
  from the toast's dismissal callbacks. Everything else in the bullet — the deleted `'Checking…'`
  ternary, the narrowed live region, the spinner dropping `awaitingKick`, the outcome-consuming
  effect setting nothing for `ok`/`all-throttled`, the tap-first clear in both controls — still
  stands. This bullet has now been corrected twice; treat it as the current enumeration, not as
  proof of exhaustiveness, and re-derive by grep.)*
- **Phase F only:** the per-feed health mark (AC 38) — surfacing the poller's existing
  `consecutiveFailures` verdict (**that field alone**, corrected round 13: `lastStatus` was named
  here at first, and `lastStatus` is written by BOTH paths — `pollFeeds.ts:86-88` sets it before
  the scheduled/manual branch — so keying on it would re-import the kick-written health signal
  Out of scope rejects) on the feed's row in the sidebar and in Manage feeds, delivered per
  AC 38's per-surface rule, **and in the main pane while that feed is the scope** (added
  2026-08-02); and the kick's failure message rendered as a **warning toast** rather than on the
  button's label (AC 34 as amended twice), with `gate-kick-failure` rebuilt to measure the toast
  and `gate-refresh-read` re-pointed at the read toast's marker.

## Out of scope

- **Per-user poll cadence**: cut at review round 1 (feeds are deduped across
  subscribers, so one subscriber's cadence would apply to every subscriber of a shared feed). Needs
  per-subscription *delivery* gating; returned to `docs/monetization.md`.
- **Prefetching item content to the client, merge-on-arrival, and a per-item "new" marker** —
  cut 2026-07-27 on the devtools evidence below. They solved a latency problem the measurement
  says does not exist, and carried four of the nine design questions with them.
- **A count on the dot** — the probe deliberately asks only whether anything exists; a real count
  needs the expensive unread query, for information that does not change the decision.
- **Push/realtime infra (SSE, WebSockets)** — confirmed unnecessary: Feedly's own client shows no
  EventStream, it polls.
- **Service-worker background sync while the app is closed** — the cron's job.
- **Removing `POST /app-feeds/:id/refresh`** — it stays (v1 AC 33's contract).
- **Reducing `computeUnreadSummary`'s cost** — a real long-run scaling limit (its read-exclusion
  array grows with every article read), but it measures 32-47ms at reference-fixture scale.
- **The adjacent reading-model changes** in Asana (`1216902817578658`) — separate tasks.
- **Phase E's three deferrals**, hoisted here so the budget boundary is visible without reading
  the Phase E block: delivery-until-acknowledged, a kick failure that lands after the 90-second
  acceleration window, and the sidebar per-feed control's own feedback — success silent, and its
  failure rendered in a **global warning toast that names no scope**, so a per-feed failure and a
  whole-scope failure read identically. *(Corrected 2026-08-02 round 3. This read "failure
  rendered on the toolbar label", which is superseded AND names the half of the gap the toast
  CLOSED — a toast is not behind the mobile sidebar. Round 2 found this; its fix was reported
  applied but never written to disk, and round 3 caught the discrepancy.)* Each is argued in full
  under "Deferred" in Phase E.
- **A kick-written feed-health field** — considered at the 2026-08-01 amendment and REJECTED, so
  it is named here to stop the obvious re-proposal. It would let the mark appear on the tap that
  failed instead of a poll cycle later. But the mark means "the POLLER cannot keep this feed
  fresh"; the tap's own failure already reports in-session through its warning toast (AC 34)
  *(was "through the button" — superseded 2026-08-02)*, so a second write
  path buys immediacy the interaction already has, at the price of two sources of health truth
  with different semantics — and it walks the same line the bookkeeping split (v1 AC 32, restated
  in Constraints) exists to keep bright. The lag is stated and accepted in AC 38.
- **A retry/fix affordance on the marked row** (tap the warning to re-fetch or edit the URL) —
  a real idea, its own feature; the mark is a signal, not a control.
- **Feed-health history or uptime display** — the mark is binary and as fresh as the poller's
  last attempt, never a chart.

## Acceptance criteria

### Phase A — scheduled polling live in production *(infrastructure)*

1. A production scheduler hits `GET /api/payload-jobs/run` with the `CRON_SECRET` bearer every
   15 minutes. Verify: scheduler exists; one manual curl and `lastPolledAt` advances on a due feed.
2. `lastPolledAt` advances across **at least 48 hours** with no interactive session (closes v1
   AC 29, which says 48h — not "two calendar days", which an 11pm→1am pair would satisfy).
   Verify: both timestamps recorded with their gap.
3. ~~A redeploy inside that window does not stop polling, and the reclaim is **proven** to have
   run.~~ **DROPPED 2026-08-02, on Nick's call.** Never met, and never will be: it is cut, not
   deferred.

   **What it asked for:** a no-op redeploy of the image already in production, then evidence that a
   cycle completed after the redeploy timestamp AND that the boot log carried
   `boot: reclaimed N stale poll job(s)` — which `onInit` emits only on a genuine reclaim
   (`src/payload.config.ts:112`, guarded by `if (reclaimed > 0)`), because the completed cycle alone
   passes whether or not the reclaim fired.

   **What dropping it costs, stated so nobody has to rediscover it.** This was the only criterion
   covering restart recovery. If the poller ever fails to resume after a container restart, or a
   stale in-flight job wedges it, **the feature keeps looking fine and quietly stops working**:
   Refresh still reads instantly, because it reads the database, and the database just stops getting
   fresher. No gate in this project detects that, and the reclaim path
   (`payload.config.ts` `onInit`) now ships with no production evidence behind it.

   **Why it was cut anyway.** It never earned its place in practice. It sat open across three
   sessions; it could not be tested during the observation window because no deploy happened; this
   plan's own review already recommended dropping its boot-log clause as over-specified; and taking
   it required a by-hand production Mongo read over Tailscale, which no automation here is permitted
   to do. **The cost of holding an epic open on it exceeded the value of the evidence.**

   **If it is ever wanted back, the cheap version is monitoring, not an AC** — an alert on
   `lastPolledAt` going stale across all feeds catches the same failure continuously, instead of once
   per redeploy and only when someone remembers to look.

   **POSTSCRIPT 2026-08-03 — the first clause was informally OBSERVED after all, on the v1.3.0
   deploy.** The release workflow finished at `2026-08-02T23:59:22Z`, which restarted the container.
   Nick then found feed items waiting for him in production. A poll cycle therefore completed on the
   NEW container, which is the "a redeploy does not stop polling" half of what this AC asked.

   **This is NOT AC 3 met, and it is deliberately not recorded as such.** The second clause — the
   reclaim is *proven* to have run — remains unevidenced and cannot be inferred from arrivals.
   `onInit` emits `boot: reclaimed N stale poll job(s)` only when a job was genuinely mid-flight at
   boot (`if (reclaimed > 0)`), so a deploy landing between cycles reclaims nothing and prints
   nothing. Items arriving cannot distinguish "the reclaim worked" from "there was nothing to
   reclaim". Phase 1's plan warns about exactly this conflation, and the warning still stands.

   **What it does change:** the risk named above was the poller never coming back after a restart.
   That specific failure was observed NOT to happen, once, in production. The residual exposure is
   narrower than when this AC was cut — it is now the stale-in-flight-job wedge alone, not restart
   recovery in general.
4. AC 2's window is observed against the pre-feature image, before this feature's PR merges.
   Verify: AC 2's timestamps predate the merge commit. A human gate, stated as one.
5. `docs/monetization.md` gains a dated entry recording the cadence lever's cut and why.
   Verify: the diff.

### Phase B — the new-items probe and the dot

6. A **probe endpoint** answers "is there anything new?" and nothing more: given a server-issued
   cursor it returns a boolean (or at most one id) plus the next cursor — plus the kick-outcome
   field AC 19 defines, when a kick is outstanding — scoped to the caller's subscriptions, with
   **no unbounded read-exclusion query and no per-feed count fan-out**.
   Verify: gate asserts the response shape; that it returns true after one item is inserted and
   false otherwise; that a non-subscriber's scope yields nothing; a query-shape assertion pinning
   that `computeUnreadSummary`'s whole-history `not_in` never appears on this path; and a
   recorded cost measurement at the reference fixture.
   *Shape confirmed against Feedly's own client (2026-07-27):
   `/v3/streams/ids?newerThan=<ms>&unreadOnly=true&count=1` → `{"ids":[]}` or one id. `count=1`
   is the design: it asks whether, never how many.*
7. **The cursor is server-issued at every seam** — the SSR bootstrap seeds it, every probe
   response returns the next one, and a full list read returns one so a reload advances rather
   than re-reporting. The client never derives it from its own clock, which skews against the
   server clock minting `createdAt`. Verify: gate asserts the SSR payload carries a cursor and
   that a client with a deliberately skewed clock neither misses an arrival nor re-reports one.
8. The client polls the probe **every 2 minutes while the reader is open, including while the tab
   is hidden**, and performs one immediate check on becoming visible. Verify: gate counts requests
   **to the probe endpoint only** (the reader also runs a 4s outbox interval when that view is
   open, now `reader.tsx:1616-1621` — re-grep, it has moved twice) over 6 minutes visible and
   6 minutes hidden — roughly 3 in each,
   wall clock — and asserts one fires within 2s of a visibility change. The cadence gate must not
   issue a kick during its measurement window, since the acceleration below would pollute the count.
   *Continuing while hidden matches Feedly, observed 2026-07-27 with the tab fully backgrounded,
   and means the dot is already right when you return. Browsers throttle background timers to
   about once a minute, which a 2-minute cadence absorbs; the immediate check on reveal covers
   any suspension beyond that.*
   **After a kick the probe accelerates to every 3 seconds for 90 seconds, then returns to the
   2-minute cadence.** Without this the kick's outcome (AC 19) surfaces up to one full cycle after
   a fetch that took seconds, which is the delay S2 exists to remove. The window is bounded so a
   kick cannot leave the client polling fast indefinitely, and it ends on its own whether or not
   the job ever reports. Verify: gate counts probe-endpoint requests in the 90s after a kick
   (roughly 30, wall clock), asserts the rate has returned to the 2-minute cadence by 120s, and
   asserts the acceleration ends on time when the job never completes. Both budgets are asserted
   by wall clock, never by importing the interval constants — a gate that reads the
   implementation's own value cannot fail.
9. When the probe reports something new, an **orange dot appears on the Refresh control** —
   a dot, no number. Verify: gate asserts the dot appears within one cadence of a server-side
   insert, and that it carries an accessible name rather than being colour-alone.
10. The dot clears when the list is re-read, and does not reappear until something newer arrives.
    Verify: gate asserts clear-on-refresh and no immediate reappearance.
11. Tapping Refresh re-reads the list and clears the dot **within 1 second at the reference
    fixture**, with no external feed fetch in that path. Reference fixture: 30 seeded feeds,
    ~1,500 items, ~500 read, warmed dev server on local Mongo, median of 5 runs.
    *This is a read, not a splice — the earlier no-network design was built on a false premise.*
    Verify: timing gate asserts the budget and that zero outbound feed fetches occur.
12. A user arriving at `/reader` after being away gets **pre-polled items** on first paint.
    Verify: a gate that polls feeds server-side, loads `/reader` cold, and asserts those items are
    in the first paint with zero client data requests before it. `gate-scope-persist.mjs:153`
    asserts only the absence of a `Loading…` string and is green on a never-polled database, so
    it is not sufficient evidence; it still runs as non-regression.

### Phase C — Refresh as a queued kick

13. The kick endpoint **enqueues a `scopeRefresh` job and returns in under 200ms**, then triggers
    the runner in-process, following `app-feeds.import-opml.ts:46`
    (`void payload.jobs.run(...)`, a Local API call defaulting to `overrideAccess: true`, needing
    neither an HTTP `/run` hit nor the `CRON_SECRET`). Verify: response time; job row present.
14. **The trigger cannot claim any job but its own.** `payload.jobs.run()` defaults to
    `queue: 'default', limit: 10` and `pollFeeds` lives there, so a bare trigger would let a
    Refresh tap execute an uncapped `runPollCycle` inside a user request. Use `runByID`, or a
    dedicated queue with `limit: 1`. Verify: a seeded pending `pollFeeds` job and another user's
    pending `scopeRefresh` are both untouched after a kick.
15. The job uses the `manual` path of `fetchAndPersistFeed` and **never writes `nextDueAt`,
    `consecutiveFailures`, or `lastPolledAt`**; the caller's user id travels in the job input,
    since `refreshLimit` keys `userId:feedId`. Verify: items appear while those three fields are
    byte-unchanged; the throttle row is keyed to the caller.
16. **The kick is authorized against the caller's own subscriptions**, mirroring
    `app-feeds.$id.refresh.ts:31`. Verify: a kick naming another user's feed fetches nothing and
    is refused; `access-matrix.mjs` gains the row.
17. **Double-fetch is prevented per FEED and atomically.** A read of `lastPolledAt` is not
    sufficient — it is written *after* the fetch (`pollFeeds.ts:62-63, 94`), so concurrent kicks
    both pass; and `refreshLimit`'s per-(user, feed) key lets two subscribers of one deduped feed
    both through. Claim before fetching, as `refreshLimit.ts:22` does with a unique-index insert.
    Verify: two different users kicking one shared feed within 60s produce one fetch; concurrent
    kicks produce one fetch; a kick overlapping `runPollCycle` leaves each feed fetched once.
18. The job bounds its own concurrency. `feedFetcher.ts:67` enforces a process-global 2s per-host
    spacing and the client's old `CONCURRENCY = 6` disappears with `refreshScope`. Verify: the
    bound is observed under a scope larger than it.
19. **The kick's outcome is legible** — `pending`, `ok`, `all-throttled`, `failed` — carried on
    the probe response (AC 6) rather than a new endpoint, since the kick returns before the job
    runs. A lost job is report-only: `reclaimStalePollJobs` reclaims only tasks that **heartbeat**
    (`RECLAIMABLE_TASK_SLUGS`, `pollJobRecovery.ts:79`), and nothing sweeps wedged rows today, so
    this phase adds an age-based cleanup scoped to `scopeRefresh` — **or gives `scopeRefresh` a
    heartbeat and adds it to that set, which `importOpml` now demonstrates; design question 2 owns
    the choice.**
    *(Corrected 2026-07-30: this clause previously said the reclaim "is scoped to `pollFeeds`",
    which `main` falsified — the set is now `['pollFeeds', 'importOpml']`. The rule the module
    actually enforces is the heartbeat one, which is what the sentence now states. Mechanism, not
    scope, so the spec is not reopened; design question 2 already recorded that judgement.)*
    **A terminal outcome
    (`ok`, `all-throttled`, `failed`) reaches the client within 5 seconds of the job reaching it,
    while AC 8's acceleration window is live** — that acceleration is what delivers the budget, so
    the budget cannot outlive it. A job still running when the 90s window closes surfaces on the
    next steady-cadence probe instead, up to 2 minutes later; that is accepted rather than fixed
    by extending the window, because an unbounded window is the failure mode AC 8's bound exists
    to prevent. **The window runs its full 90 seconds regardless of outcome** — it does not end
    early when a terminal outcome arrives, so AC 8's request-count gate stays meaningful.

    **AMENDED 2026-07-31 at the AC 31 walkthrough. See AC 34 below**, which carries the new
    rendering contract; the paragraph above is retained as the record of what this AC required
    before the walkthrough. Two clauses are superseded: "all four outcomes surfaced" (only failure
    renders) and the "up to 2 minutes later" fallback, which is unreachable — the acceleration ends
    at 90s, `KICK_WAIT_CEILING_MS` fires at 100s, and the next steady probe is ~210s.
    **The 5-second budget survives, scoped to failure** *(settled round 8, B4 — an earlier draft
    said only that it "does not survive intact", which left the rebuilt gate with no number to
    measure)*: a `failed` outcome observed while AC 8's acceleration window is live renders within
    5 seconds. Outside that window nothing is rendered in-session and no budget applies, per
    AC 34's delivery bound and the deferral it points at. `ok` and `all-throttled` have no
    observable and therefore no budget.
    **Verify** *(added round 9, A7 — this AC's budget was measurable only through AC 34's verify,
    which is brittle if AC 34 is ever re-cut. Round 9's worry was right and has now fired twice:
    re-cut 2026-07-31, and re-cut again 2026-08-02 when the render moved to a toast.)*: a gate
    forces a scope to `failed` with the acceleration window live and asserts the failure text is
    visible **in the kick's warning toast** within 5 seconds of the job row reaching `failed`,
    measured by wall clock and never by importing the interval constants.
    **This AC's closure is VOID until that gate is rebuilt** *(2026-08-02)*. Phase 7 re-closed it
    at 1581ms through `gate-kick-outcome-latency`, whose `visibleLabel()` walks the BUTTON's
    non-`sr-only` child nodes (`gate-kick-outcome-latency.mjs:226-236`) and regexes the failure
    text against them (`:260-269`). With the label a constant that match can never succeed, so the
    gate goes red — it is the one gate this amendment hard-breaks, and it closes a different AC
    than the one being amended. Re-pointing it at the toast and re-running it green is a required
    output of Phase F, and until then AC 19 is open.
20. `refreshScope` (now `reader.tsx:998-1042`) and the per-feed sidebar `refreshFeed` (now
    `:797-799`) both become kicks, so the UI does not ship two contradictory refresh models.
    Verify: each issues one enqueue and no blocking fetch.
    *(Line references re-derived in round 11 — Phase 3 moved both functions after round 9's
    correction, which is the rot this spec's own standing note predicts. Re-grep, do not trust.)*
    *(Corrected 2026-07-30: this AC also required that "the `Refreshing x/y` state and its
    progress bar are gone" and that "the x/y element is absent". **Phase 2 already removed
    both** when it converted `refreshScope` to a pure read, so that clause was satisfied before
    Phase 3 began and is not Phase 3's to prove. Line references updated to where the two
    functions actually sit after Phase 2 reshaped the file.)*

### Phase D — sidebar dots

21. The dot baseline is a per-user `dotsSeenAt`, **read once at mount, held for the session, and
    only then advanced.** It is mount, NOT the route loader: `feed`/`folder` are in `loaderDeps`
    (`reader.tsx:101`) and every scope change calls `navigate({search})`, so the loader re-runs on
    navigation
    (`@tanstack/router-core/dist/esm/router.js:891-898`). Verify: advances once per document
    load, not on scope change, mark-all or undo.
22. Later dot computations in a session use the **session-held** baseline, not the stored value.
    The sidebar is recomputed by `loadUnread()` from **roughly 20 call sites** — scope change
    (`reader.tsx:1091`), per-feed refresh (`:588`), OPML import (`:860`), rename feed (`:872`),
    rename folder (`:899`), delete folder (`:925`), move to folder (`:989`), plus mark-all, undo
    and the manage-feeds panel. Comparing against the already-advanced stored value zeroes the
    dots seconds after load, while a check watching only the stored value passes.
    *An earlier draft pinned five of these line numbers to the wrong actions (round 6): `:860` is
    OPML-import completion and `:872`/`:899` are the two renames, not the scope change and
    mark-all they were labelled. The claim held; the mapping did not. Derive the list by grep at
    implementation time rather than trusting this one — call-site line numbers rot.*
    Verify: dots after scope change, mark-all, undo, add-feed and folder move still reflect the
    session baseline.
23. First-ever load (`dotsSeenAt` null) → **no dots**. Verify: a fresh user sees zero dots
    despite unread items.
24. A feed dots when it has unread items that **arrived** (`createdAt`, not `publishedAt`) after
    the baseline, **or** when the subscription is newer than the baseline AND the feed has an
    unread item. A folder dots when any member feed dots. Verify: all four cases.
25. **A dot is never unloadable:** opening a dotted feed shows at least one unread item satisfying
    the clause that dotted it — an item whose `createdAt` postdates the baseline for AC 24's first
    disjunct, or any unread item for the new-subscription disjunct. The invariant is that a dot
    always has something behind it, not that the something is always new.
    *The universal "postdating the baseline" phrasing was false by construction (round 6): feeds
    are deduped across subscribers, and `feedActions.ts:155-169` floors a new subscription with
    `seededFrom` over the newest `postLimit` items ALREADY in the pool, whose `createdAt` came
    from another subscriber's earlier poll. So a user adding a shared feed mid-session dots it
    correctly under AC 24 while holding zero items that postdate the baseline, and the gate would
    have failed a correct implementation.*
    Verify: asserted for every dotted feed, per the clause that dotted it; and specifically that a
    mid-session subscription to an already-polled shared feed both dots and opens non-empty.
26. Dots are not colour-alone: an accessible name, and **WCAG 1.4.11 non-text contrast (3:1)**
    against the sidebar background in **both** themes (`--sidebar` `#EEF3F6` / `#0A1013`,
    `docs/design/brief.md`). `access-matrix.mjs` gains rows for another user's `dotsSeenAt`.
    Verify: accessible-name assertion (axe cannot see colour-as-only-signal), computed contrast
    against both tokens, axe clean, matrix green.

### Cross-phase *(infrastructure)*

27. The gates that touch Refresh run green, the set **grep-derived, not recalled** — two review
    rounds produced lists wrong in both directions. Known at 2026-07-27: `gate-refresh`,
    `gate-manage-feeds`, `gate-post-limit`, `gate-pwa-touch`, plus `gate-mark-all:132` (clicks
    `[data-testid="refresh-scope"]`), `gate-favicons:206` (POSTs `/app-feeds/:id/refresh`) and
    `gate-density:156` (measures the Refresh/Mark-all bar). Non-regression: `gate-mode`,
    `gate-mobile`, `gate-scope-persist`, `gate-card-click`, `gate-sheet-swipe`, `gate-save`,
    `gate-outbox-view`. **No `gate-*.mjs` runs in CI**, so the evidence is a self-reported run log.
    *(The named list is dated evidence of what the grep returned on 2026-07-27 and is now six
    gates short — Phase E's block enumerates them. Not falsifying: this AC's contract is the
    grep, not the list.)*
28. `gate-refresh.mjs`'s live `https://xkcd.com/atom.xml` fetch is replaced by the local
    fixture; its mark-all/undo coverage survives.
    *(Round 11: **already satisfied** — the gate runs on a local fixture and xkcd survives only in
    comments (`:10`, `:43`, `:75`, `:227`). The old `:58` citation was stale; `:58` is the OTP
    polling loop. Closed by phase 5 Step 2; recorded here so the AC is not re-opened.)*
29. Any index the probe query needs is declared and asserted in `check-indexes.mjs` in the same
    commit, after a restart, with an `explain()` showing it used. A single-field `createdAt` index
    already exists from Payload's schema build, so asserting that one would prove nothing.
30. Every new gate assertion is mutation-tested — reverted once and shown to fail. Verify: a
    mutation table, one row per assertion.
    *(Amended 2026-07-31 by Nick, recorded here because it had been living only in the phase-5 plan
    and `docs/HANDOFF.md`, which left this AC reading as false to anyone consulting the spec alone:
    an inventory found ~423 gate assertions plus ~250 unit expects, of which only ~85-100 were
    mutation-proven, making the literal reading 15+ hours. The contract is now **every assertion has
    a table row carrying EITHER a mutant result OR a recorded reason it was not mutated**, with no
    assertion absent from the table. Where an AC requires a SPECIFIC mutant — AC 34 and AC 38 both do — that
    mutant must be **executed and shown to fail**, not accounted for.)*
31. An attended walkthrough by Nick on desktop and iPhone: the dot is noticeable but not nagging,
    Refresh reads as instant, dots behave. Verify: walkthrough notes.
    *(Re-scoped 2026-07-31, round 8 A11: **Phase E gets its own walkthrough pass** rather than
    riding the original. Phase E exists BECAUSE this walkthrough produced a scope change, so the
    behaviour it changed — what a tap says when nothing is new, and what a kick failure looks
    like — had not been seen by Nick at the time this was written. *(Round 3 A3: false twice over
    now. He has since seen TWO shapes of the failure — the permanent label, rejected 2026-08-01,
    and the transient label, rejected 2026-08-02 — and each rejection produced an amendment. The
    warning toast is the third shape and is what the Phase F pass must put in front of him.)* The Phase E pass covers those two plus the
    per-feed control's known silence on success. Phases A-D's closure of this AC is unaffected.)*

### Phase E — Refresh answers the question it was asked *(added 2026-07-31, cut back to one AC after three review rounds)*

The AC 31 walkthrough: *"it still went to checking, but is that necessary if it's polling?"* It is
not. Once Refresh is a read that puts articles on screen, narrating the background **kick** reports
on a job the user never requested, on top of a result already visible.

**This phase is ONE AC on purpose.** Three attempts to amend AC 19 failed review (5, 8 and 11
blocking), and every one failed in its own replacement rather than in the original text. The third
review's verdict was that the amendment had stopped being an amendment: delivery-until-acknowledged
and the per-feed re-read are features, with unanswered design questions of their own, and they were
dragging a two-line correction down with them. They are **out of this spec** — see "Deferred" below.

**ACs 32, 33, 35 are deliberately unused.** The pre-2026-07-27 numbering ran to 36 and stale phase
files still cite "AC 32"/"AC 33"; 35 held the withdrawn no-op rule. Leaving them vacant stops a
stale reference resolving to a live AC, in a document whose log records renumber rot in four rounds.

32. *(deliberately unused)*
33. *(deliberately unused)*
35. *(deliberately unused — held the withdrawn no-op rule; listed here because reserving it in
    prose alone is the exact rot this paragraph exists to prevent, round 8 A5)*

34. **The read answers; the kick stays quiet unless it failed.**

    **The read.** A tap always re-reads and always enqueues — Refresh is never a no-op (AC 11 and
    AC 20 are unchanged; an earlier draft made it conditional and was withdrawn, see the log).
    - A read that surfaces **items not already on screen** reports the count, as today
      (`arrived` is minted at `reader.tsx:1016` and reported at `:1022`; it is ids absent from the
      prior set — this is the discriminator, NOT list length: a full list with no arrivals is not
      "populated").
    - A read that surfaces none reports **"Nothing new"**, replacing `'Checking your feeds'`
      (`reader.tsx:1022`), which describes the background job rather than answering the tap.
    - A **superseded** read (`loadUnread` returns `null` when a newer read started —
      `if (seq !== loadSeqRef.current) return null`, `reader.tsx:828`) reports **nothing at all**.
      It currently collapses into `arrived = 0`, which under this AC would state "Nothing new"
      about a response that was discarded, for a scope the user may have left.
    - **A dot with an empty read is expected, not a contradiction to suppress.** Two documented
      paths produce it: the cursor is taken before the list query (`unreadSummary.ts:339-358`), and
      the probe omits the read-state exclusion (`newItemsProbe.ts:157-160`). "Nothing new" is the
      honest answer in both, and the dot clears on the same read.

    **The kick.** `ok`, `all-throttled` and `pending` render nothing. **Failure renders, visibly.**
    - Visibly means a **warning toast** *(2026-08-02; this bullet previously named the toolbar
      control's LABEL, which the amendment below moved away from — a superseded rule surviving
      beside the clause that replaced it is this document's most-repeated defect, caught in review
      rather than shipped)*. The `sr-only` live region stays as the ANNOUNCEMENT and is not the
      render; specifying failure into it alone would make it invisible to sighted users while
      gates that sample by presence stayed green. **Both Refresh controls report through this one
      channel** — the toolbar `refreshScope` and the sidebar's per-feed `refreshFeed`, which
      routes into the same state (`refreshFeed` → `kickRefresh`); see the per-feed bullet below.
      A toast is not scoped to the control that raised it: see "The warning names no scope".
    - **THE FAILURE IS A WARNING TOAST. THE BUTTON'S LABEL IS ALWAYS `Refresh`.**
      *(Amended 2026-08-02, second walkthrough. The first amendment moved the failure from a
      permanent label to a transient one; Nick's verdict on seeing that shipped: "maybe the button
      isn't the place for that. we could do a warning toast instead." A control whose label is
      sometimes a sentence about feeds is doing two jobs, and the message is a notification, so it
      belongs where notifications go. The transience band survives unchanged in intent — it now
      governs the TOAST rather than the label.)*
      Concretely: the kick renders failure as a **warning-styled sonner toast**, separate from the
      read's own toast, carrying the same two texts as before. It stays **at least 2 seconds and
      at most 10**, 4 being the sensible default; both bounds are wall-clock-gateable and neither
      may be delivered by importing the constant. It is **user-dismissible**, which the label
      never was.
      **The tap outranks the floor** *(round 13 A1, retargeted)*: a Refresh tap landing inside the
      window dismisses the standing warning immediately per the tap-clear rule below — the floor
      binds the TIMER, not the user, and a gate asserting the floor must not tap during it.
      **This applies to both failures** — the job's `failed` and the enqueue failure below — and
      the rule is stated once, above the split, governing both.
    - **The read answers first; the warning follows.** The two axes stay independent, which is
      what made the read fast. The read's toast resolves on its own schedule ("Nothing new",
      "N new items"); the kick's warning arrives when the kick resolves, seconds later, as a
      SECOND toast. Two alternatives were put to Nick at the same walkthrough and both were
      rejected: a single combined toast would have to hold the read's answer behind the kick's
      network round trip, which is exactly the coupling phase 6 removed; and suppressing the
      read's answer on failure would drop the answer to the question the tap actually asked.
    - **⚠ THIS BREAKS AN EXISTING GATE'S SELECTOR, AND THE FIX IS PART OF THIS CLAUSE.**
      `kickRefresh` was forbidden from using a toast, and not as a style rule: `gate-refresh-read`
      measures the FIRST `[data-sonner-toast]` in the DOM to time AC 11's sub-second read budget,
      so a kick toast landing inside that window can be measured as the read's and produce a
      falsely FAST pass. A second toast is now required, so **the read's toast must carry a stable
      identifying marker and `gate-refresh-read` must select on that marker** rather than on the
      first toast in document order. AC 11's budget is unchanged; what changes is how its gate
      identifies the thing it times.
      **⚠ "RE-RUN IT GREEN" IS NOT A SUFFICIENT CHECK, AND ROUND 4 MEASURED WHY** *(B5)*. That
      gate's own fixtures never resolve, so kicks fail and warnings fly during its run; without the
      marker fix a warning standing at `t0` ends its measurement loop at ~0ms — a median far under
      its 1000ms budget, i.e. **green and wrong**, the precise category this amendment had to
      invent for it. Green therefore cannot distinguish the fixed build from the unfixed one.
      **The required output is a DISCRIMINATING assertion**: the element the gate settles on must
      be asserted in-page to carry the read's marker, plus an AC 30 mutant — "point the selector
      back at bare `[data-sonner-toast]`" — shown to fail with a warning raised first. The three
      wait-until-no-toast sites need the same treatment; re-pointing the primary selector does not
      fix them.
      **⚠ SONNER PREPENDS. THE NEWEST TOAST IS FIRST IN THE DOM.** Measured directly in
      `node_modules/sonner/dist/index.mjs` (2.0.7): the new-toast branch of the Toaster's
      subscribe handler returns `[toast, ...toasts]`, and the `<ol>` renders the array in order,
      so index 0 is the first `[data-sonner-toast]` in document order. *(This is the correction of
      a correction. The first draft of this bullet reasoned about a same-tap misread; review round
      1 "corrected" it to say sonner APPENDS and therefore nothing breaks; review round 2 read the
      source and found the opposite. The append claim was taken on trust and propagated into the
      spec — the standing rule against exactly that is why round 2 caught it.)*
      **This makes the exposure WIDER, not narrower.** Any warning on screen — from this tap, a
      previous tap, or a previous test — is the FIRST toast, in front of whatever a positional
      consumer is looking at. The single-tap case is safe only by SEQUENCING (`kickRefresh` is
      issued after the read's `finally`, so the read's toast exists first and the warning arrives
      later), never by ordering. `gate-refresh-read` is the sharp edge: it breaks its measurement
      loop on the first toast whose `data-type` is not `loading`, so an in-front warning ends the
      loop immediately and reports a falsely FAST AC 11 time — the exact defect the no-toast rule
      existed to prevent, reachable by a different route than originally described.
      **Every positional toast consumer, re-grepped** *(recounted twice: A1 found the first count
      wrong, and round 4 B1 found the recount stale after A6 added a gate to the list — the same
      defect as the "Four mutants" header, in the list whose whole purpose is exhaustiveness)*:
      **14 sites across 8 gates**, plus the three wait-until-no-toast sites below for **17 total**. `gate-refresh-read:250` (times AC 11),
      `gate-read-answers:149` (`.first()`), `gate-pwa-touch:161,162,166,175,185,377,379`,
      `gate-folder-kebab:103`, `gate-dots-baseline:223` **and `gate-mark-all:128`** (the identical
      Undo locator — named together in round 3 A6, since neither is actually at risk, a warning
      toast having no button, and naming one but not the other is the inconsistency),
      `gate-kick-quiet:214`, `gate-feeds-add:244` (which asserts `count() >= 1` and is therefore
      SATISFIED by a stray prepended warning — named in the consumer list and previously left
      unclassified, round 4 A4)
      and `gate-feeds-add:244` (counts).
      **Plus three "wait until no toast" sites, which prepending makes the important ones**:
      `gate-refresh-read:237` and `:268`, `gate-read-answers:162` — each a `waitForFunction` with a
      swallowed `.catch(() => {})`, so a lingering warning makes them time out SILENTLY and then
      hands the measurement a warning sitting first in the DOM.
      `gate-pwa-touch:175` asserts a toast count of ZERO after an auto-dismiss, which a stray
      warning breaks outright.
      **The previous clause's rationale is answered, not overridden:** persistence existed because
      the button was the ONLY actionable failure signal and 4 seconds is a poor window for the
      only one. AC 38's per-feed mark is now the durable signal, in the place the fault actually
      lives, which also bounds the recurrence this AC previously recorded as unbounded ("a
      permanently unreachable feed will say so every time"). **This clause therefore may not ship
      without AC 38** — see the Phase F coupling note.
    - **Two different failures render, and both are in scope.** The job's own
      `failed` outcome ("Could not reach some feeds"), and the **enqueue failing outright** —
      a non-ok kick endpoint or a thrown fetch, which already sets
      `'Could not start a refresh'` (`reader.tsx:1067`, `:1077`). The second is local and
      synchronous, has no job id and no probe involvement, and is therefore unaffected by every
      delivery bound below. It was absent from the first draft of this AC's table, which is the
      same "looked only at the states it was changing" defect the table exists to close.
    - **The delivery bound is stated, not left implied.** A `failed` outcome renders **only when
      it is observed while AC 8's acceleration window is live** — 3-second ticks for 90 seconds
      after the kick (`useNewItemsProbe.ts`: `STEADY_MS 120_000`, `ACCEL_MS 3_000`,
      `ACCEL_WINDOW_MS 90_000`). Inside that window the render lands **within 5 seconds** of the
      job reaching `failed`; this is AC 19's budget, surviving scoped to failure, and it is what
      the rebuilt `gate-kick-outcome-latency` measures. **Outside it, the failure is not rendered
      in this session at all**, because there is no channel: the next steady probe is at ~210s and
      `KICK_WAIT_CEILING_MS = 100_000` (`reader.tsx:168`) has already cleared `awaitingJobId` and
      `kickStatus` (`:574-575`). **That gap is a known accepted gap, deferred, not an obligation
      this AC imposes** — see "Deferred" below. AC 6 is therefore unchanged and stays consistent:
      an outcome is only ever consumed while a kick is outstanding, which is exactly when AC 6
      carries the field.
    - **Partial failure renders**, and the honest bound is stated rather than invented:
      `aggregateOutcome` returns `failed` when ANY feed errored (`scopeRefresh.ts:65`), so one dead
      feed in a large scope produces "Could not reach some feeds" on every tap.
      *(Re-qualified 2026-08-01, round 14 B-1 — this bullet previously said the message "clears on
      the next tap" with recurrence unbounded, which was the superseded persistence lifetime
      surviving in prose beside the table that fixed it.)* Each showing now lives the transience
      window (or until a tap, whichever first); the RECURRENCE — it returns on every tap while
      the feed stays dead — is bounded by AC 38's mark, which takes over as the standing signal
      so the repeated toast-length message reads as confirmation, not as the only notice. A feed
      that cannot be reached is still worth being told about on every attempt.

    **The rendered state, exhaustively — two independent axes.** The read and the kick overlap in
    time by design: the kick is enqueued after the read's `finally` (`reader.tsx:1029-1041`) while
    the read's toast is still up on its `duration: 3000` (`:1024`). So one flat table would make
    "read done, none" and "kick outstanding" both true and prescribe different things. **They are
    two axes, each owning its own channels**, and a rendered frame is one row from each:

    *Read axis — owns the spinner (`reader.tsx:3235`) and the toast.*

    | Read state | Spinner | Toast |
    |---|---|---|
    | idle | no | — |
    | in flight | **yes** | loading (`Refreshing…`, `reader.tsx:1003`) |
    | done, items arrived | no | `N new items` |
    | done, no arrivals | no | **`Nothing new`** |
    | superseded | no | **dismissed, no message** |
    | **rejected** | no | `Could not refresh, try again` (`reader.tsx:1027`) |

    The **rejected** row is unchanged behaviour, listed because the axis claims to be exhaustive
    and the read genuinely can reject — offline, a 502, a non-JSON body (`reader.tsx:1007-1013`).
    **A rejected read still enqueues its kick**, because `void kickRefresh()` (`:1041`) sits
    outside the `try`/`catch`/`finally` (`:1014`-`:1029`); that is deliberate and unchanged, so a
    read that failed for a local reason does not also cancel the background fetch. The axis needs
    no "tap while a read is in flight" row: the control is `disabled={refreshing}`.

    *Kick axis — owns a WARNING TOAST and the `sr-only` live region. It no longer owns the
    button's label, which is now a constant.*

    | Kick state | Button label | Warning toast | sr-only region |
    |---|---|---|---|
    | idle | `Refresh` | — | absent |
    | outstanding | `Refresh` | — | absent |
    | `ok` / `all-throttled` | `Refresh` | — | absent |
    | `failed` (inside the window) | `Refresh` | **`Could not reach some feeds`**, warning-styled, for the transience window | **present**, then unmounts with the toast |
    | enqueue failed | `Refresh` | **`Could not start a refresh`**, warning-styled, for the transience window | **present**, then unmounts with the toast |

    *(Table amended twice. 2026-08-01: the two failure rows carried no time qualifier, which
    asserted the superseded persistence — the round-8 B6 defect class recurring. 2026-08-02: the
    Label column became a constant and the message moved to a new Warning-toast column, per the
    clause above. The button's label is now a PURE constant — not a function of the kick axis at
    all — which is what makes "the button is an affordance" true rather than aspirational.)*

    **The `sr-only` live region STAYS. Settled here, not deferred to the plan** *(amended within
    the same review that raised it: the first draft of this clause left removal open, which
    contradicted this AC's own pin below — two clauses of one AC prescribing opposite outcomes for
    one element)*. Sonner renders its own `aria-live` container, so retention looks like
    duplication, and it is not: `gate-mark-all` reads `[data-testid="kick-outcome"]` and its text
    to prove the first tap's outcome, this AC already pins that contract explicitly ("the live
    region keeps the attribute and the text"), and removing it would red a block this same
    amendment lists as merely needing re-verification. The gate still asserts the failure is
    ANNOUNCED rather than which element announces it — but the element is no longer optional.

    *(Citation note, round 14 A-4, extended round 15 A3: this AC's `reader.tsx` line numbers
    predate phase 6's commits, which reshaped the file. Five re-pinned as worked examples — the
    enqueue-failure setters are now `:1099`/`:1109`, the clear is `clearKickStatusForTap` at
    `:755` plus `kickRefresh`'s `:1088`, the outcome consumer `:533` — and this remap is
    DELIBERATELY PARTIAL: roughly fifteen more drifted (`refreshFeed` to `:799-801`, `arrived`
    to `:1041`/`:1053`, the button to `:3262`, the live region to `:3340`, among others), and a
    list that looks complete while being short is this document's most-repeated defect. The
    standing rule is the fix: re-grep at implementation time, never trust pinned numbers.)*

    The spinner tracks the READ only — it is the tap's acknowledgement, and the read is the part
    the user waits on. This removes the vestigial second label the walkthrough flagged: *"there is
    flicker between states… I think there's a vestigial step in there"*.

    **A standing failure still clears on the next tap, and the clear belongs to the TAP, not to
    the read** *(the persistence half of this paragraph was superseded 2026-08-01; the tap-clear
    half survives, because a tap inside the transience window must still never leave the previous
    tap's verdict on screen beside a spinner)*: *every* Refresh tap dismisses the standing warning
    as its first synchronous step, before it does anything else. **The required action is
    `toast.dismiss(<the kick's warning id>)` together with clearing the state the live region
    renders from** *(named 2026-08-02: this rule was written entirely as "the failure LABEL", so
    after the move to a toast the action it demanded was undefined)*. That means **both** controls AC 20 ships — the
    toolbar `refreshScope` and the sidebar per-feed `refreshFeed` (`reader.tsx:797-799`), which
    reaches `kickRefresh` with **no read at all**. Phrasing this in terms of the read was round
    9's error and round 10's blocking finding: it left the read-less per-feed path with no clear
    site, so a per-feed tap taken while a failure stood would have produced a kick `outstanding`
    beside a stale failure label — a frame the kick-axis table above declares impossible.
    Today's single clear site is inside `kickRefresh` (`reader.tsx:1056`), which for the toolbar
    path runs only after the read's `finally` (`:1028`, kick at `:1041`); combined with the
    auto-clear being suppressed while `refreshing` (`:750`), that leaves a stale failure label on
    the button for the whole duration of the next read, spinning under a message about the
    previous tap. **This AC requires the clear at the tap's first synchronous step for both
    controls**, which is what makes the two axes independent: **the WARNING is a pure function of
    the kick axis** — the label is a constant and no longer participates at all *(corrected
    2026-08-02 round 2: this sentence still read "the label is a pure function of the kick axis",
    contradicting the table four lines above it, in a paragraph round 1 had already edited)* — and
    no frame shows a spinner or an outstanding kick beside a stale verdict **that belongs to the
    tap now in progress**.
    *(Mechanism note for the plan, round 12: `reader.tsx:1056`'s clear must STAY — it is the
    per-feed control's compliant clear site — so a toolbar tap will run two clears, one at tap
    start and one at enqueue. A first kick's failure consumed during the second tap's read is
    therefore wiped by the second clear, which is a failure that rendered and vanished without a
    tap. Judged acceptable: the second tap is already in flight and will report its own outcome.
    Named so review-plan decides it deliberately rather than meeting it as a surprise.)*

    **One frame does show both, and it is resolved by precedence rather than by exclusion**
    *(round 11 A1)*. Two kicks can be alive at once: the toolbar button is disabled only while
    `refreshing` (`reader.tsx:3231`), so a second tap can land seconds after the first, and a 3s
    acceleration tick can deliver the FIRST kick's `failed` while the second's POST is still in
    flight. That frame is genuinely kick-`outstanding` and `failed` together. **Failure wins**,
    and after 2026-08-02 it wins on a channel of its own: the warning toast renders while the
    outstanding kick shows nothing, and the button's label is a constant that does not
    participate. *(This paragraph previously delivered "failure wins" through
    `label = kickStatus ?? 'Refresh'`, which asserted the superseded label render.)* Stated
    because the two axis tables read as mutually exclusive and this one overlap is reachable; it
    lasts up to the window's ceiling rather than indefinitely. **Under the single-id rule below, a
    second failure UPDATES the standing warning in place rather than stacking a second toast.**

    **The dot is governed by the READ axis, not this one** — it is suppressed while `refreshing`
    (`reader.tsx:3266`) and otherwise shows whenever `hasNew`, independent of any kick state. It
    is therefore not a Label-column entry (an earlier draft put "+ dot if `hasNew`" on the idle
    row, which made the column a function of both axes and quietly undid the split).

    **The control's accessible name is "Refresh", plus "New items available" when the dot shows,
    and nothing else** *(rewritten 2026-08-02. This passage previously required a THREE-part name
    composing the failure text, and separately required that the name "must still contain
    Refresh" while a failure label shows. Both die with the label render, and
    `gate-kick-failure:238-239` asserts the dead constraint today.)* Moving the failure out of the
    name strictly improves the voice-control case the old rule existed to protect: "click Refresh"
    now always matches. **The obligation to ANNOUNCE the failure does not disappear, it moves** —
    whole, to the live region and the toast, and it is verified there rather than here.

    Verify: an empty read renders "Nothing new" and a populated one the count, discriminated on
    arrivals rather than list length; a superseded read renders neither; a forced-failure scope
    renders the message **in a warning toast**, asserted on that toast's visible text rather than
    on element presence, **within 5 seconds** of the job reaching `failed` with the acceleration
    window live; a kick endpoint returning non-ok renders `Could not start a refresh` in the same
    channel; `ok` and `all-throttled` render **no toast of their own** (asserted by toast COUNT,
    not by the button's label, which is now a constant and can no longer discriminate anything);
    **the button's label reads `Refresh` throughout every one of those cases**; both warnings are
    still on screen **2 seconds after appearing** (the readability floor) and gone **by 10
    seconds** (the ceiling), asserted by wall clock, never by importing the interval constant, and
    **without hovering the toast or backgrounding the document** (see the pause exception below);
    a tap landing inside that window leaves a spinner with **no standing warning**; the warning is
    **dismissible by the user** before its ceiling; a SECOND failure while one stands updates it
    in place rather than stacking a second toast, **and that update restarts the band — the floor
    and the ceiling are both measured from the LATEST appearance** (see the update rule below);
    the failure is **announced** to assistive tech; **and under a COARSE-POINTER context, a
    second identical failure raised on the standing id is still on screen 2 seconds after ITS OWN
    appearance** *(round 3 B5 — the one defect round 2 found had no check anywhere, so as written
    it could have shipped green; `gate-pwa-touch` already builds a coarse-pointer context and
    asserts `(hover: none) and (pointer: coarse)`, so the harness exists)*;
    and the control's accessible name is `Refresh`, plus "New items available" when a dot shows.
    *(Amended 2026-08-01: the persistence assertion became the floor-and-ceiling pair. The floor
    exists so "transient" cannot be implemented as "one frame", which would satisfy a
    ceiling-only gate while being invisible. Amended again 2026-08-02: every clause that named
    the LABEL was re-aimed at the toast — left as it was, this Verify would have failed a
    compliant build, which is the defect the amendment review caught.)*

    **The ceiling has a stated exception, because the mechanism has one** *(2026-08-02)*. Sonner
    pauses its own dismiss timer while the toaster is expanded, while the pointer is interacting,
    and while the document is hidden — measured in this repo, not assumed: `touchAutoDismiss.ts`
    records a bubbling `mouseover`+`mousemove` keeping a 3-second toast alive past 9, and the
    workaround component is gated to coarse pointers, so **desktop hover and a backgrounded tab
    both hold the warning past 10 seconds**. That is correct behaviour — a user reading the
    message is not being misled by it — so the ceiling is specified as binding **absent user
    interaction**, exactly parallel to "the tap outranks the floor". The gate must therefore not
    hover the toast and must not hide the document while measuring; a gate that does is measuring
    sonner's pause, not this contract.

    **One clock, and it is the toast's** *(2026-08-02)*. The live region and the toast must not
    run separate timers, or a paused toast leaves the region gone while the message is on screen
    and a user-dismissed toast leaves the region up. The toast owns the lifetime; the live
    region's state is cleared from the toast's own dismissal callbacks, so "unmounts with the
    toast" is true by construction rather than by two timers agreeing. Verified in both
    directions: auto-expiry and user dismissal each leave no live region behind.
    **Scope of the region, stated so "announced" is not read as unconditional** *(A7)*: the live
    region renders only inside the unread view, while the per-feed control is reachable from
    Manage feeds, history and settings — where the toast renders and the region does not exist.
    Not a regression (the label had exactly the same scope), and sonner's own `aria-live` covers
    the announcement there. "The failure is announced" is therefore satisfied by the toast on those
    views and by both channels on the unread view.

    **What makes it a WARNING is specified, because this repo flattens sonner's own COLOUR**
    *(2026-08-02; premise corrected in round 2, which read the component)*. `sonner.tsx` passes an
    `icons` map with a distinct glyph per type — `TriangleAlert` for warning against `CircleCheck`
    for success — and sonner stamps `data-type="warning"` on the element, so a typed toast is NOT
    indistinguishable from a success toast as the first draft claimed. What the repo flattens is
    `bg`/`text`/`border`: every toast paints on `--background` with `--foreground` text, so the
    glyph differs in SHAPE while carrying no colour at all. That is the weaker, true reason to pin
    the colour — shape alone is a thin signal for "something is wrong", and the icon inherits
    `text-foreground` today.
    So: the warning renders its **icon in `--warning-strong`**, the same token AC 38's mark uses,
    so one warning vocabulary serves both surfaces. It comes under AC 26's non-text contrast rule:
    **≥3:1 against `--background`** — the toast's actual painted background, not the sidebar's —
    computed, in both themes. Independently recomputed in round 2 and exact: `--warning-strong`
    gives **5.76:1** light and **8.81:1** dark; plain `--warning` gives **2.86:1** light and would
    fail. The shipped token satisfies this and no colour work is required.
    **Verify** *(added round 2: mutant (5) previously pointed at a "warning-styling assertion"
    that did not exist, making it unfalsifiable under AC 30)*: the warning toast carries
    `data-type="warning"`, and its icon's COMPUTED colour is `--warning-strong` at ≥3:1 against
    the toast's computed background, asserted in both themes.
    **The DARK half cannot discriminate the two tokens** *(round 4 A2)*: `globals.css` aliases
    `--warning-strong: var(--warning)` in dark, so a build that wrongly used `--warning` passes
    dark and fails only light. The light assertion is the one doing the work; keep both, and do
    not read a green dark result as evidence the right token was used.

    **User-dismissible means the SWIPE, and no close button is added** *(A4)*. `sonner.tsx` sets
    no `closeButton` and sonner's default is `false`, so the only dismissal affordance today is a
    pointer swipe. Adding `closeButton` would change every toast in the app, which is out of scope
    for a failure-message change, so the requirement is satisfied by the existing gesture and the
    gate must DRAG to prove it rather than click a control that does not exist.

    **THE SINGLE-ID RULE, stated here because three clauses above already reference it and none
    of them defined it** *(round 3 B3 — a dangling normative reference is a defect, not a style
    nit: the tap-clear rule's required action is `toast.dismiss(<the kick's warning id>)`,
    singular, while this AC carries TWO failure texts)*. **One stable id for the kick's entire
    warning channel**, shared by both texts. Consequences, stated rather than left to be
    discovered: an enqueue failure landing while a job failure stands REPLACES it, which is
    correct — both describe the same tap's kick and the newer one is the current truth; a single
    `toast.dismiss` on that id therefore clears whichever is showing, which is what makes the
    tap-clear rule expressible at all; and **the read's toasts are never on this id**, so the
    read's answer can never be replaced by a warning or dismissed by a tap-clear.

    **The in-place update restarts the band, and on a coarse pointer that needs explicit work**
    *(2026-08-02 round 2, which measured it)*. The single-id rule and the readability floor
    collide on touch: the `TouchAutoDismiss` component in `src/components/ui/sonner.tsx` arms its own
    per-id timer and SHORT-CIRCUITS re-arming when the content key is unchanged
    (`if (pending.get(entry.id)?.key === key) return`), and that key is
    `type|duration|title|description`. *(File corrected round 3 A1: round 2 attributed this to
    `touchAutoDismiss.ts`, which holds only pure functions. The quote and the mechanism were
    exact — the citation was not, in the very clause whose point is that it was measured.)* Two identical `Could not reach some feeds` failures
    on one id therefore produce an identical key, the net is not re-armed, and it dismisses on the
    FIRST toast's deadline — so a second failure landing at t=3.5s is gone at t=4.5s, **1.0s after
    appearing, under the 2-second floor**. Sonner's own timer does restart, so the touch net is
    the earlier of the two and wins. This is reachable through the two-kicks-alive overlap this AC
    already documents, and **iPhone is a required walkthrough surface**, so it is not theoretical.
    **The requirement: every APPEARANCE gets the full band, including an in-place update.** The
    implementation must re-arm the coarse-pointer net on update **by making the content key
    differ** — and that has **almost no room** *(round 4 A1)*: the key is
    `type|duration|title|description`, this AC pins `type` and both `title` strings, and
    `description` is user-visible, which leaves `duration` as effectively the only free field,
    itself bounded by the 2-10s band. Named so the plan meets the constraint knowingly.
    **Dismiss-and-re-raise is NOT an available remedy, and this is measured** *(round 3 B4, which
    read sonner's source; round 2 offered it as an alternative)*: `ToastState.dismiss(id)` marks
    the toast and publishes `{id, dismiss: true}` but never removes it from the store, and the
    Toaster keeps the entry for `TIME_BEFORE_UNMOUNT = 200ms`. A re-raise inside that window takes
    the already-exists branch and is merged as `{...existing, ...toast}` — the incoming object
    carries no `delete` key, so `delete: true` SURVIVES the spread and **the re-raised warning
    never renders**. That window is reachable: the per-feed control clears at its first
    synchronous step and AC 13 budgets the enqueue under 200ms, so a per-feed tap that dismisses a
    standing warning and then fails to enqueue lands inside it.
    **This is a REQUIREMENT on the tap-clear path, not a footnote** *(round 4 B4)*. The tap-clear
    rule runs `toast.dismiss` on EVERY tap, and AC 13 budgets the enqueue under 200ms, so a tap
    taken while a warning stands whose enqueue then fails would silently render NOTHING — while
    the kick-axis table asserts that warning is present. **A warning raised within
    `TIME_BEFORE_UNMOUNT` of dismissing the same id must still render.** How is the plan's, within
    two constraints: "use a distinct id" is NOT available (the single-id rule forbids it and mutant
    (6) is written to fail it), and neither is dismiss-and-re-raise. The workable shapes are to
    dismiss only when a warning actually stands, or to defer the raise past the window.
    **Verify:** with a warning standing, a tap whose enqueue fails renders the enqueue-failure
    warning — the existing enqueue-failure case runs from a clean DOM and cannot see this.
    **Mutant (8):** "dismiss unconditionally on every tap, then raise immediately" must fail it.

    **One tap can raise TWO failure toasts, and that is accepted** *(A6)*. A read that rejects
    raises `Could not refresh, try again` on the read axis, and the same tap's kick can raise
    `Could not start a refresh`, because the kick is issued outside the read's `try`. They carry
    different ids, so both stand and say near-identical things. Accepted rather than collapsed:
    they are two genuinely different failures (the list read, and the background enqueue), a user
    seeing both has correctly learned that nothing about the tap worked, and suppressing one would
    require the axes to know about each other — the coupling this AC exists to prevent.

    **The warning names no scope, and that is accepted** *(2026-08-02)*. The label sat inside the
    scoped toolbar; a toast is global. A failure enqueued for feed A can therefore surface after
    the reader has moved to feed B or All, under a message that names neither. Accepted rather
    than solved: the message is about reachability, AC 38's mark is the per-feed signal that says
    WHICH feed, and naming the scope in the toast would re-couple the kick to a scope it may have
    left. Stated so it is a decision rather than a surprise at the walkthrough.
    **Six mutants executed and shown to fail** under AC 30 *(count corrected 2026-08-02 round 2:
    it still read "four" after round 1 added (5) and (6), and AC 30 makes the count load-bearing)*
    — the second pair added in round 9,
    because the first pair covered only the terminal-status axis and left the two most
    mis-implementable additions resting on AC 30's weaker "accounted for" clause:
    (1) "render the outcome for every terminal status" must fail the absence assertions;
    (2) "render nothing for any outcome" must fail the failure assertion;
    (3) *(re-aimed 2026-08-01, both directions; re-aimed again 2026-08-02 at the toast)* "make
    the warning permanent again" must fail the ceiling assertion, AND "dismiss it in under a
    second" must fail the floor assertion — a one-direction mutant proves only half the window;
    (4) "**dismiss the standing warning anywhere later than the tap's first synchronous step**"
    must fail the stale-warning assertion, asserted for the per-feed control as well as the
    toolbar one;
    (5) *(added 2026-08-02)* "**render the warning with no type/icon distinction**" must fail the
    warning-styling assertion — without it "warning-styled" is unenforced prose. *(Rationale
    corrected round 4 B9, which found it still carrying the premise round 2 disproved: a typed
    toast is NOT visually identical to an untyped one — `sonner.tsx` gives each type its own glyph
    and an untyped toast gets none. The true reason is that the glyph differs in SHAPE while
    carrying no colour, and shape alone is a thin signal for "something is wrong".)*;
    (6) *(added 2026-08-02)* "**raise each failure as a new toast instead of updating one id**"
    must fail the no-stacking assertion;
    (7) *(added 2026-08-02 round 3)* "**leave the coarse-pointer auto-dismiss net un-re-armed on
    an in-place update**" must fail the coarse-pointer floor assertion above. Without it the
    single-id rule's own collision with the floor rests on prose, and a desktop-only gate cannot
    see it — which is exactly how it would reach the iPhone the walkthrough requires.
    **Mutant (4) must be sited where it can actually fail for each control, and the two differ**
    *(round 11)*. For the toolbar control the natural mutant — moving the clear back to
    `kickRefresh` (`reader.tsx:1056`) — leaves a real window, because that runs only after the
    read; but the window is AC 11's sub-second read, which `gate-refresh-read` measures in the
    hundreds of milliseconds, so a Playwright poll can miss it. Sample synchronously in-page, or
    slow the list response so the read's duration is the window. **For the per-feed control that
    same mutant does not fail at all**: `refreshFeed` (`:797-799`) awaits `kickRefresh` directly
    and `setKickStatus(null)` at `:1056` already precedes its first `await`, so today's clear site
    IS that tap's first synchronous step. Its mutant therefore has to move the clear later still —
    past the enqueue's `await fetch` — where the window is AC 13's sub-200ms enqueue and needs the
    same in-page sampling. An earlier draft claimed this control "needs no such trick"; it needs
    more of one. **Corollary, stated so the plan does not hunt for a bug that is not there:**
    AC 34's "both controls" clause imposes **no code change on the per-feed path**, which already
    complies. Round 10's finding was that the round-9 WORDING left that path unspecified, not that
    the code was wrong.

    **Gates the 2026-08-01 amendment invalidates, in BOTH directions** — the red direction and
    the vacuous one, and the second is the dangerous one because running the gates will not
    surface it: they pass *(round 13 B4)*.
    **Reds:** `gate-kick-failure.mjs`'s two persistence cases ("persists past the old 4s
    auto-clear", both failure kinds) become the floor-and-ceiling pair.
    **Goes VACUOUS:** any clear-timing assertion whose sample lands after the transience window,
    because the auto-revert then clears the label before the tap does and the assertion passes
    against the compliant build AND its mutant alike. **One known instance** *(the first draft of
    this list named three; round 14 measured the other two INSIDE the 2-second floor this same
    amendment guarantees, so they remain discriminating — the list's own over-claim was the
    round-9 "verified rather than assumed" failure, third occurrence, caught this time by the
    reviewer measuring the gates rather than reading the prose)*:
    - `gate-kick-failure` **case 3** is vacuous AGAINST THE 4-SECOND DEFAULT (round 15 A1: an 8s
      or 10s revert, both inside this AC's own window, would leave it discriminating — the
      vacuity is implementation-conditional where the other two survivals are contract-guaranteed
      by the floor): case 2's deliberate `sleep(6_000)` sits immediately before it, so its
      sample lands at ~t+6.7s. Its tap must move up behind the failure detection either way,
      which the sequencing constraint below requires unconditionally.
    - `gate-kick-failure` **case 5** samples ~0.9-1.5s after the failure appears — inside the
      floor, so it survives — but it races the timer with no stated margin; give it one.
    - `gate-mark-all`'s `clearedDuringTap` samples ~0.7-1.0s after capture — inside the floor,
      **NOT vacuous**, still discriminating against mutant (4) in both directions.
    **The constraint that keeps mutant (4) executable, stated because it is new:** every
    clear-timing verification must establish the failure and take its sample **inside the
    transience window** — tap within the 2-second floor of the failure appearing, sample during
    the held request — or it proves nothing in either direction. This bounds the gates' own
    sequencing, and it is the amendment's price: the persistence that made those samples easy is
    the thing being removed.
    **Expected to survive:** `gate-mark-all`'s first-tap block (its poll-and-capture-in-one-step
    shape tolerates the live region unmounting after the window) and its "still absent after tap
    2's job settles" identity check (nothing renders for `all-throttled` either way) —
    **verify by running them, never by this paragraph**; this document has twice recorded a gate
    claim nobody had executed. `gate-read-answers` is unaffected **by the 2026-08-01 amendment**
    (it measures the read's toast) — *scoped explicitly in round 3 A7, because the 2026-08-02 list
    below names `gate-read-answers:149` and `:162` among the consumers that prepending endangers,
    and an unscoped "unaffected" ~330 lines above it reads as a live all-clear.*

    **The 2026-08-02 amendment's own invalidation list, because the same enumeration is owed
    again and the vacuous direction is the one running the gates will not reveal:**
    - **Goes RED, and must be rebuilt:** `gate-kick-outcome-latency` (see AC 19 above — its
      `visibleLabel()` can never match once the label is constant); every one of
      `gate-kick-failure`'s six cases, all of which key on `visibleLabel()`.
    - **Goes VACUOUS, and this is the dangerous half:** `gate-kick-quiet`'s label assertions —
      `labelText` (`gate-kick-quiet.mjs:155`), the sampled label in its watcher (`:185`, regexed
      at `:186`), and `sawStatusLabel === null` (`:208-211`) with `/^Refresh\b/` (`:213`)
      *(line refs tightened round 3 A5)*. Once the label is a literal
      constant these pass against EVERY build, including one that wrongly renders `ok` in a
      toast. They must be re-aimed at the toast. **Three assertions in that gate survive intact
      and are what the re-aim builds on** *(A3, which found the first list named only one)*: the
      zero-toast count (`:214` counts, `:215` asserts — round 4 A5), `sawOutcomeEl === 0` (`:207`, fed by `:184`), and the pre-tap
      control (`:167`) — the middle one surviving precisely because the live region is retained.
    - **Also RED** *(round 4 B2)*: **`gate-pwa-touch`**. Its fixtures are `.invalid`, so kicks
      fail during its run, and `:175` asserts a toast count of ZERO nine seconds after a tap — the
      warning band lands squarely inside that window. This AC's own prose already said a stray
      warning "breaks it outright" and then did not list it.
    - **Also measuring the wrong thing** *(round 4 B2)*: **`gate-read-answers`**. Its fixtures are
      `.invalid` too, so a warning is GUARANTEED during the run, and `settledToastText()` settles
      on the first non-`loading` toast — which prepending makes the warning. A case asserting
      "Nothing new" can therefore read "Could not reach some feeds". Both need marker-scoped
      selectors.
    - **Passes while measuring the WRONG THING, a third category this list has not needed
      before** *(round 3 A2)*: `gate-refresh-read`. It breaks its measurement loop at the first
      toast whose `data-type` is not `loading`, and sonner PREPENDS, so a warning in front of the
      read's toast ends the loop early and reports a falsely FAST AC 11 time — green, and wrong.
      It is the gate this amendment most endangers and it belongs in the enumeration rather than
      only in the prose above.
    - **Survives, verified rather than assumed:** `gate-mark-all`'s first-tap block, which reads
      `[data-testid="kick-outcome"]` and its text — and only because the live region is retained
      (see the pin below). That is a dependency, not a coincidence, and it is why the region's
      retention is settled in this spec rather than deferred.
    The phase-6 comment in `gate-mark-all.mjs:160-167` saying the transience race "is gone" is
    falsified by this amendment and flips back — fix it in the same commit.

    **Gates the 2026-07-31 change invalidated**, named because a spec change that silently reds a
    green gate is the
    defect: `gate-kick-outcome-latency.mjs` measures AC 19's 5-second budget as the time until the
    terminal element appears against a **working** loopback fixture (`:60-88`) sampled at
    `[data-outcome="terminal"]` (`:176`), so its outcome is `ok`, which this AC makes invisible —
    rebuild it around a forced failure, and **phase 5's AC 19 closure is void until that lands**.
    `gate-mark-all.mjs`'s **second-tap block is also invalidated**, and this is the round-8
    application's own error, corrected in round 9: it was recorded as "survives, verified rather
    than assumed" on the reasoning that its `.invalid` fixture feed (`:66`) puts both taps on the
    failure branch. **The first tap survives; the second does not.** The gate creates a fresh user
    with exactly one subscription (`:106`), taps at `:143`, then taps again seconds later (`:189`)
    — inside `CLAIM_WINDOW_SECONDS = 60` (`feedClaim.ts:27`). The first tap holds the claim, so
    the second returns `{ throttled: true }` **before any network work** (`pollFeeds.ts:77-80`),
    and `aggregateOutcome` (`scopeRefresh.ts:64-68`) yields `all-throttled`, not `failed` — which
    this AC makes invisible. `:231` (`the second kick surfaced a terminal outcome within 60s`)
    then fails, and `:232`'s `expected` ternary carries `'Up to date'`, a string this AC deletes
    from every channel. **Its stale-outcome coverage is load-bearing and must be re-derived, not
    deleted**: the assertion that the second tap shows ITS OWN outcome rather than a leftover is
    the only place that identity check exists.

    **The contract the re-derivation must satisfy, stated instead of a mechanism** *(round 11 —
    two successive rounds each found a defect in the mechanism the previous round prescribed, which
    is this spec operating below its altitude; `/eng:review-plan` owns HOW, with the code in front
    of it)*: **the second tap's outcome must be distinguishable from a leftover of the first by
    something other than the rendered outcome TEXT.** That constraint is new and is what makes this
    non-trivial — today the two taps render different strings (`failed` then `all-throttled` →
    "Could not reach some feeds" then "Up to date"), and the existing assertion discriminates on
    exactly that difference. This AC deletes every rendered outcome string but the failure one, so
    **any re-derivation that simply makes both taps fail again leaves the assertion textually
    vacuous** — passing whether the DOM holds the second tap's outcome or the first's leftover,
    which is the inverted-gate failure this repo's discipline exists to catch. Candidates for the
    plan to settle and prove by mutation, and they are **not equally cheap**:
    (a) assert the terminal element is ABSENT immediately after the second tap and then reappears
    — **needs no app change**, because this AC's own tap-start clear unmounts the failure-only
    live region (`reader.tsx:3294-3303`) and the next failure remounts it, with an absence window
    of at least a second (read + enqueue + a 3s accel tick); or (b) key on the job id the gate
    already captures (`gate-mark-all.mjs:188-190`), which **would need the id exposed in the DOM**
    — the region carries only `data-testid` and `data-outcome` today, and In scope does not list
    that addition. Candidate (a) is the reason the contract is safe as a deferral.
    Two mechanism notes carried for the plan rather than prescribed: dropping the claim between
    taps needs a **direct Mongo delete of `feedFetchClaims`** (precedent
    `gate-kick-outcome-latency.mjs:167`) and NOT `releaseFeedClaim` (`feedClaim.ts:68`), which is
    a TypeScript export a `.mjs` gate cannot reach; and that precedent's `deleteMany({})` is
    unscoped, so **scope it to the fixture feed id** — global deletion reopens AC 17's double-fetch
    race for any concurrent poll cycle or parallel gate.
    **The first tap's survival rests on an unpinned contract**, so pin it: `gate-mark-all:161`
    selects `[data-testid="kick-outcome"][data-outcome="terminal"]` and reads its text. This AC's
    kick-axis table says only "sr-only region present" for `failed`, so a narrowing that drops
    `data-outcome` — now single-valued, since `pending` never renders — or that renders something
    other than `kickStatus` would red the first-tap block too. The live region keeps the attribute
    and the text.
    *The general lesson, since this is the second time this document has recorded a gate claim it
    had not run: "verified rather than assumed" may only be written by whoever opened the gate and
    followed its fixture through the code path. Round 8 wrote it from a summary.*
    **No other gate is red by the 2026-07-31 change** *(scoped round 4 B3; it read "by this AC",
    an unscoped all-clear sitting 85 lines above the 2026-08-02 list that contradicts it — see
    that list for the gates the toast move reds, including `gate-refresh-read`, which this
    sentence calls text-agnostic and which the amendment calls the gate it most endangers)*,
    established by independent grep in rounds 8 and 9: no
    gate asserts `data-outcome="pending"`, the `'Checking…'` label, or `'Checking your feeds'`;
    `gate-pwa-touch:201` samples `/refreshing/i` on the retained loading toast; `gate-refresh-read`
    is text-agnostic; `gate-dot:369` asserts only the absence of a digit in the label.
    AC 27's illustrative list predates **six** gates that tap `refresh-scope` — `gate-cold-arrival`,
    `gate-cursor-clock`, `gate-dot`, `gate-dots-baseline`, `gate-kick-outcome-latency`,
    `gate-refresh-read` — and must be re-grepped, which is AC 27's own contract.

    **Stale in-code comments this AC falsifies**, named because this document has twice been bitten
    by two build instructions living in one artifact — they document the deleted rendering and must
    be corrected in the same commit, though none is contract: `scopeRefresh.ts:58` ("Rows 3 and 4
    both surface 'Up to date'"), `app-feeds.$id.refresh.ts:48`, and `reader.tsx:543-553`, `:745`,
    `:3238-3253`, `:3273-3280` — **plus four found in round 11**, since the first list read as
    complete and was not: `reader.tsx:169-171` (the `KICK_STATUS_VISIBLE_MS` doc comment, whose
    constant loses its only consumer), `:507-512` and `:557-570` (both narrate the deleted
    `'Checking…'` label), and `:1017-1021` ("'Up to date' is now a terminal outcome… never the
    instant response", falsified by that string's deletion from every channel) — **plus two in
    `scripts/` found in round 12**, since the list had been scoped to `src/` without saying so:
    `gate-kick-refresh.mjs:305` ("instead of sitting at 'Checking…' forever") and
    `gate-refresh.mjs:227` ("A's xkcd feed", now a local fixture).
    Related: after this AC, `awaitingKick` drives no render and `data-outcome` can only be
    `'terminal'` — stated so the plan retires the unreachable `pending` branch rather than carrying
    it.

    **Stale in-code comments the 2026-08-02 amendment falsifies**, listed for the same reason and
    to be corrected in the same commit. The first two are the load-bearing ones, because they
    state as a HARD RULE the exact thing the amendment now requires:
    - `reader.tsx` — `kickRefresh`'s docstring ("Nothing here uses a sonner toast, and that is a
      hard rule rather than a style choice"), and `refreshFeed`'s "No toast here either". Both
      must be rewritten to state the NEW rule and why it is now safe: the read's toast carries a
      marker and `gate-refresh-read` selects on it.
    - `reader.tsx` — the kick-after-read comment justified by `gate-refresh-read` waiting on the
      read's loading toast; `KICK_STATUS_VISIBLE_MS`'s docstring (its consumer changes again);
      the button's label and accessible-name comments; and the live region's "deliberately NOT a
      toast — see `kickRefresh`" plus "The VISIBLE render is the button's label", which is now
      simply false.
    - `scripts/gate-kick-failure.mjs` — its entire header describes measuring the label.
    - `scripts/walkthrough-phase6.mjs` — **its `--mark` console output is the load-bearing one**
      *(round 4 B8; the earlier entry cited a "Phase 7 note" that says nothing about the button)*:
      it instructs Nick to check exactly TWO surfaces ("The warning icon should be on its sidebar
      row, and on its row in Manage feeds. Check both"), which AC 38's third surface falsifies —
      in the very script that drives the Phase F attended pass. Also the seeded item summary ("Tap
      Refresh and read what the button says") and the button comment near it.
    - **`docs/plans/riverbed-background-poll-refresh/phase-7-failing-feed-wears-the-mark.md`**
      *(round 3 A4 — the falsified-artifact list was scoped to `src/` and `scripts/` and missed the
      plan that is mid-flight)*. Its AC ledger closes AC 34's amended clauses on a label-measuring
      gate, and its walkthrough step hands Nick "its failure renders on the toolbar label behind
      the open mobile sidebar" as a known gap — precisely the gap the toast CLOSES, so presenting
      it would walk him through a defect that no longer exists.
    - `src/app/_frontend/FailingMark.tsx` ("ONE COMPONENT, TWO SURFACES") and
      `src/globals.css` (`--warning-strong` justified as "a MARK ON THE SIDEBAR … the row's only
      two backgrounds"), both falsified by AC 38's third surface and by the toast reusing the
      token. See the accounting correction in AC 38's Owns clause.
    Re-grep rather than trusting this list: it is the fourth such enumeration in this document and
    the previous three were all found short while reading as complete.

**Deferred to their own spec, not dropped.** All three were specified here, failed review as
under-designed, and need designing rather than amending:
- **Delivery until acknowledged** — a failure landing while the reader is closed, or lost to the
  ownership clobber, reaching the user later. It needs a mount-time delivery channel that does not
  exist today (the probe's first tick is at t+120s and the SSR bootstrap carries no outcome), plus
  multi-tab, multi-device and staleness rules. Four open questions; not an amendment.
- **A failure that lands after the acceleration window closes** *(joined 2026-07-31, round 8
  B1-B3)*. AC 34 originally required that the wait ceiling "may not discard a failure that has
  arrived". Round 8 established that the requirement had no channel: no probe fires between ~90s
  and the next steady tick at ~210s, `KICK_WAIT_CEILING_MS` nulls `awaitingJobId` at 100s, and
  that id is the only key an outcome is consumed by (`reader.tsx:521-524`) — so the clause was
  demanding the very delivery path AC 19's own amendment, two hundred lines earlier, declares
  unreachable. It also read two ways: "do not clear `kickStatus` at the ceiling" satisfies the
  words while fixing nothing, since a failure arriving after 90s never *arrived*. **The clause is
  cut.** A `scopeRefresh` job that takes longer than ~90 seconds to fail is silent in that
  session, and that is the accepted bound until this deferral is designed. It belongs with
  delivery-until-acknowledged because it is the same problem — a terminal outcome with no live
  listener — differing only in whether the reader is open. This is the spec's own standing
  instruction from the 2026-07-31 log applied: a fourth failed round is the evidence that the
  remaining change belongs in its own spec.
- **The sidebar per-feed Refresh's feedback** — it has no toast and does not re-read
  (`reader.tsx:797-799`), so under this AC a successful per-feed refresh does nothing observable.
  The obvious fix (re-read on completion) reinstates content moving under the reader, which S1
  forbids and the 2026-07-27 cut removed with viewport anchoring; and the kick endpoint reuses an
  in-flight wider job, so the control cannot currently tell its own completion from another's.
  **Accepted for now:** that control stays silent on success. **Its FAILURE is not silent but WAS
  poorly placed** (round 8 B7, **largely CLOSED by the 2026-08-02 amendment** — recorded here
  because a deferral whose justification has been overtaken is worse than no deferral): a per-feed
  failure used to render in the toolbar scope-Refresh label, which on mobile sits behind the open
  off-canvas sidebar the user just tapped in and could be missed entirely. It is now a toast,
  which is not behind the sidebar, so the placement half of this gap is gone. **What remains is
  narrower and stays deferred:** the toast names no scope, so a per-feed failure and a whole-scope
  failure read identically. AC 38's mark is the per-feed answer. The Phase F walkthrough should
  hand Nick the REMAINING gap, not the old one. Relocating it
  needs the per-feed control to distinguish its own job from a wider in-flight one, which is the
  same unsolved problem as the success case, so it defers with it. Named here so the walkthrough
  reads it as a known gap rather than a defect.

### Phase F — the failing feed wears the mark *(added 2026-08-01, from the Phase E walkthrough)*

Nick, on mobile, with the built Phase E in hand: the transient answer was right and the permanent
button takeover was wrong — *"that should be a warning icon next to the dead feed, no?"* This
phase is the durable half of failure reporting, moved to where the fault lives, **shipping
together with AC 34's amended transience** because each is only honest with the other present.

**ACs 36 and 37 remain vacant** (they held the withdrawn delivery-until-acknowledged and per-feed
feedback ACs; stale references may still resolve to them), and they are RENDERED as list entries
below, not reserved in prose alone — prose-only reservation is the rot round 8 A5 fixed for AC 35
and round 13 A2 caught recurring here. This phase is **AC 38**.

36. *(deliberately unused — held the withdrawn delivery-until-acknowledged AC)*
37. *(deliberately unused — held the withdrawn per-feed-feedback AC)*

38. **A feed the scheduled poller cannot reach is marked at the feed itself.**

    **The mark and its meaning.** A warning mark renders on the feed's row when the poller's own
    bookkeeping records **at least 2 consecutive failed scheduled attempts**
    (`Feeds.consecutiveFailures >= 2`), and clears when a scheduled poll of that feed succeeds
    (the poller resets the counter, `pollFeeds.ts:195`).

    **The timescale, with the poller's real arithmetic** *(corrected at round 13 — the first
    draft said "~30 minutes", computed from the 15-minute CRON cadence, which is the cycle's
    cadence and not the feed's; `runPollCycle` selects on `nextDueAt`, and
    `effectiveIntervalMinutes` (`pollFeeds.ts:7-18`) is a per-feed HOURLY default doubled per
    consecutive failure, capped at 24h)*:
    - **Appearing:** failure #1 schedules the retry at +2h, so the counter reaches 2 — and the
      mark appears — roughly **3 hours after the feed's last success** at the default cadence.
      That is the durable signal's timescale, deliberately: the tap's own in-session message
      (AC 34) covers the minutes, the mark covers the days. The threshold is 2 so a single blip —
      a deploy, a DNS wobble — never flaps it.
    - **Clearing, and this is the sticky direction:** the mark clears only on a successful
      SCHEDULED poll, and backoff stretches those — at 2 failures the next attempt is +4h, at 3
      it is +8h, capped at 24h. **A feed that RECOVERS therefore wears the mark for up to 4-24
      hours until its next scheduled attempt, and nothing the user does clears it sooner** (the
      kick's manual path never writes the counter, and the retry affordance is out of scope).
      Accepted, stated at its real magnitude, and the fix when it grates is the out-of-scope
      retry affordance, not a second write path.
    The mark is binary, and exactly as fresh as the poller's last attempt: no counts, no history,
    no secondary freshness mechanism.

    **Where it renders, and every surface is load-bearing.** (a) On the feed's sidebar row,
    whenever that row is visible. (b) In the **Manage feeds** panel, always — because a feed at
    zero unread DISAPPEARS from the sidebar (`reader.tsx` filters to `unreadCount > 0` unless
    selected), and a dead feed drains to zero unread and then has no sidebar row to wear the
    mark. Without (b), the mark vanishes exactly when the feed has been dead longest. A row
    carrying the mark still carries its unread count and its dot; none displaces another, and the
    accessible name composes across all three.
    **(c) In the main pane, whenever that feed is the current scope** *(added 2026-08-02, second
    walkthrough: "it should persist to the feed page")*. Reading a feed is the moment you are most
    likely to wonder why it has gone quiet, and it is the one place the answer was missing: the
    sidebar row can be scrolled away or hidden behind the mobile sidebar, and the mark was
    therefore invisible for the entire time the user was looking at the feed.
    **This is new UI, not a new binding.** Selecting a feed today only filters the item list —
    there is no per-feed header in the main pane to hang a mark on, and `scopeLabel()`
    (`reader.tsx:1037`) is defined but never rendered, so nothing on screen currently names the
    scope. The plan owns the shape; what this AC requires is that while a marked feed is the
    scope, the mark and its meaning are visible in the main pane without scrolling the item list,
    and that it disappears when the scope changes to a healthy feed. The mark is the SAME
    treatment as the other two surfaces — one component, three call sites — so the three cannot
    drift into different-looking warnings.
    **Scope, precisely:** feed scope only. A FOLDER scope containing a marked feed shows nothing
    in the main pane, for the same reason folders carry no rollup — "something in here is broken"
    aimed at a folder reads as the folder being broken. `All` likewise.
    **No folder rollup, decided rather than omitted** *(round 13 A5)*: a folder containing a
    marked feed carries no mark of its own. Folder dots roll up because "something new in here"
    aggregates; "something in here is broken" pointing at a closed folder reads as the FOLDER
    being broken, and Manage feeds is already the canonical complete surface where every marked
    feed is visible regardless of unread counts or folder state.

    **Whose verdict it is — the POLLER's, never the kick's.** The kick may not write
    `consecutiveFailures` (the v1 AC 32 bookkeeping split in Constraints; AC 19's cron-liveness
    proof depends on it), so **the mark lags an interactive failure by up to a poll cycle, and
    that is accepted and stated**: the tap that failed already reported in-session through the
    kick's warning toast (AC 34) *(was "through the button"; line-wrapped across `the`/`button`,
    which is how three rounds of greps missed it)*; the mark answers the slower question — "is this feed STILL broken?" — on the
    poller's clock, which is the clock that fact lives on. A kick-written health field was
    considered and rejected (see Out of scope).

    **Delivery — per surface, because the two differ and a single rule was unsatisfiable**
    *(round 13 B3)*. **(a) Sidebar:** the mark's data travels in the SSR-seeded sidebar payload
    with counts and dots, present in the first paint — never fetched after mount and flashed in,
    the defect class AC 24 exists to prevent. `computeUnreadSummary` carries no health fields
    today (`unreadSummary.ts:15-29`), so that payload extends; mechanism is design question 6.
    **(b) Manage feeds:** the panel is client-fetched on open by construction
    (`ManageFeedsPanel.tsx:40-78`, mounted only when its view is selected), so the SSR rule does
    not apply to it — and no new plumbing does either: its existing
    `/api/subscriptions?depth=2` fetch already populates the full feed doc including
    `consecutiveFailures`, which subscribers can read (`Feeds.access.read`). The mark there
    renders from data the panel already holds.
    **(c) Main pane:** no new delivery at all — the scoped feed is already in the `folders` the
    sidebar renders from, so the verdict shipped for (a) is the same value read from the same
    place. The SSR half holds without qualification: the bootstrap always computes the UNSCOPED
    summary, so a first paint that lands already scoped carries the verdict.
    **Two staleness bounds, both stated rather than left to be met** *(review, A3/A6)*:
    (i) `folders` is replaced only by an UNSCOPED read, so while you sit scoped to the marked feed
    nothing refreshes its verdict — a clear that happens mid-session becomes visible on the next
    unscoped read or a reload, and the Verify clause below says "reload" for exactly this reason
    rather than implying live updates; (ii) a feed scoped before any unscoped read has populated
    `folders` — a mid-session subscription, say — renders NO mark, a false negative until the next
    unscoped read. Both are bounded and both are consistent with (a)'s already-accepted bound:
    hours-scale signal, session-scale lag.

    **Accessibility, mirroring AC 26's contract for dots:** an accessible name (not colour- or
    icon-alone), WCAG 1.4.11 non-text contrast (3:1) in both themes, axe clean. **Measured against
    each surface's own background, all THREE of them** *(A5: the enumeration named two while the
    rule said "each")* — the sidebar row paints on `--sidebar` and `--sidebar-accent`, Manage feeds
    and the main pane both on `--background`. A token that clears 3:1 on one is not thereby cleared
    on another, and the light theme is where this has already bitten once. **No new `access-matrix.mjs` rows are required, stated so the omission
    reads as a decision:** the mark derives from poller-owned fields on the shared `feeds`
    collection with no user-writable surface — there is no per-user state to isolate.

    Verify: seeding `consecutiveFailures` to 0, 1 and 2 via the admin API renders no mark, no
    mark, and the mark, in the sidebar AND in Manage feeds AND in the main pane while that feed is
    the scope (threshold mutants off-by-one in both directions, executed and shown to fail); a
    successful scheduled poll of a marked local fixture clears it on every surface; a marked feed
    drained to zero unread still shows the mark in Manage feeds; the mark is present in the SSR
    first paint with zero client data requests before it; **selecting a HEALTHY feed shows no mark
    in the main pane, and a folder scope containing a marked feed shows none either** — the
    inverse transitions, without which the main-pane surface could be a constant; the accessible
    name carries the mark's meaning alongside the feed title on every surface; computed contrast
    ≥ 3:1 against each surface's own background in both themes; axe clean with a marked row and
    with a marked scope.

    **Owns, jointly with the AC 34 amendment** (whose amended clauses are Phase F work even
    though AC 34 sits under the Phase E heading): rebuilding `gate-kick-failure` so it measures
    the WARNING TOAST rather than the button label — the band's floor and ceiling, the tap-clear
    at both controls, and the enqueue-failure path — plus re-pointing `gate-refresh-read` at the
    read toast's new marker and re-running it green, re-verifying `gate-mark-all`'s first-tap
    block, and a **Phase F attended pass**: Nick sees the warning toast, the mark on all three
    surfaces, desktop and iPhone, since this scope change (like Phase E itself, and like the
    2026-08-02 amendment above) came from exactly such a pass.
    **Superseded by the 2026-08-02 amendment, stated so the rework is visible rather than
    discovered:** the label-based transience shipped in phase 7 step 1 — `KICK_STATUS_VISIBLE_MS`
    driving the button's text, and ALL SIX `gate-kick-failure` cases, every one of which keys on
    its `visibleLabel()` helper — is replaced, not extended. What survives is that step's
    FINDINGS, which the toast inherits and which the rebuild must carry rather than rediscover:
    the band itself; the tap-outranks-the-timer rule; **case 6's overlap staging**, which is the
    only case that forbids a `refreshing` guard on the countdown and which the toast's own
    pause-on-hover behaviour now threatens from a second direction; and the sample-margin
    discipline that made cases 3 and 5 non-vacuous.
    **Accounting correction** *(within the same review; the first draft of this clause said the
    mark work was "untouched")*: **step 2 stands as shipped** — the threshold module, the summary
    field and its tests are unaffected. **Step 3 is EXTENDED, not untouched**: it shipped two
    render surfaces and this amendment adds a third, so its component gains a call site and two of
    its own comments become false (`FailingMark.tsx`'s "ONE COMPONENT, TWO SURFACES" and
    `globals.css`'s token justification scoped to "the row's only two backgrounds"). Both
    corrections belong to this work, not to a later tidy.
    **The attended pass needs a stated way to produce and clear the mark** *(round 13 A6; the
    clear lever completed round 14 A-3, which found it was a silent NO-OP)*, because nothing
    drives the poller in dev:
    - **produce:** seed `consecutiveFailures >= 2` on the walkthrough's dead fixture feed via
      the admin API;
    - **clear:** point that feed at a serving local fixture, **backdate its `nextDueAt`** — the
      cycle selects on `nextDueAt <= now` (`pollFeeds.ts:157-170`), add-time sets it +1h and
      backoff pushes it to +2h/+4h/…, so without the backdate the `/run` hit polls nothing and
      the "broken clear" is the lever, not the mark — clear any `feedFetchClaims` row a recent
      kick left (60s TTL), then hit `GET /api/payload-jobs/run` with the `CRON_SECRET` bearer so
      a real scheduled poll succeeds.
    The same levers the verify clause uses, handed to the walkthrough instead of rediscovered at
    it — and the verify clause's "a successful scheduled poll clears it" step carries the same
    backdate requirement, where getting it wrong reds the gate rather than passing falsely.

## Client / external dependencies

- **Nick schedules the cron in Dokploy** (Phase A, ~5 minutes in the UI). The 48-hour AC 2
  window starts only when this lands, so it must be the first thing done. If late: Phases B/C
  can be built and gated against dev, but AC 1-3 stay open and AC 4 blocks the merge.
- **Nick performs the AC 3 no-op redeploy** inside the window.
- **Nick's attended walkthrough** (AC 31) before the work is considered done.
- No new services, credentials, or third-party decisions.

## Constraints

- Stack per repo `CLAUDE.md`: Payload v4 internal build on TanStack Start, Mongo via
  `mongooseAdapter`; pnpm; generated `payload-types.ts` for any new field; `req` +
  `overrideAccess: false` on user-scoped Local API calls (last-seen and the kick endpoint are
  both user-scoped).
- **No new realtime infrastructure.** Detection is interval polling.
- **The scheduled poller's bookkeeping stays exclusive** — the kick job uses the `manual` path
  and must never write `nextDueAt`, `consecutiveFailures`, or `lastPolledAt` (v1 AC 32's
  split; v1 AC 29's liveness signal depends on it).
- **Single poll ownership is load-bearing** (single-replica, stop-first deploys, Phase 6
  Step 6). The kick is a queued job precisely so it is scheduled by the same machinery rather
  than racing it — and **the trigger must be scoped to the kick's own job**, because
  `payload.jobs.run()` defaults to `queue: 'default', limit: 10` and `pollFeeds` lives there, so
  an unscoped trigger would let a Refresh tap execute a full poll cycle in-request (AC 14).
  *(Corrected 2026-07-30: this bullet previously said the queue "must be a DEDICATED one", which
  over-specified a mechanism AC 14 itself leaves open — AC 14 permits `runByID` OR a dedicated
  queue with `limit: 1`. Phase 3's just-in-time review chose `runByID` on the `default` queue,
  because keeping the job on `default` is what lets the existing reclaim and the ordinary cron
  `run` recover a wedged job; a dedicated queue is unreachable by the cron `/run`. The contract
  here is "cannot claim any job but its own", which `runByID` satisfies by resolving a single id
  and bypassing the queue filter entirely. Mechanism, not scope.)* Payload's `enableConcurrencyControl`
  is NOT enabled in this repo, so there is no job-level mutual exclusion to inherit. **The actual
  double-fetch guard is an atomic per-FEED claim taken before fetching (AC 17)** — not the
  per-(user, feed) 60s throttle, which `refreshLimit.ts:20-22` keys `${userId}:${feedId}`, so two
  subscribers of one deduped feed both pass it. An earlier draft named the throttle here while
  AC 17 ruled it insufficient, which is two build instructions in one document (round 5).
- **`feedFetcher` enforces a process-global 2s per-host spacing**, so a large kick can delay
  the scheduled cycle's fetches on shared hosts. The kick job must bound its own concurrency;
  the old client-side `CONCURRENCY = 6` has no automatic server-side equivalent.
- **`computeUnreadSummary`'s cost is not this spec's risk, and an earlier draft said it was.**
  It does build an `id: { not_in: [...] }` of every item the user has ever read plus one
  `payload.count()` per subscribed feed — but measured against the dev database at or above
  the reference fixture (30 feeds, 1,615 items, 1,270 read states) the whole shape runs in
  **32-47ms** (review round 2). It is a genuine long-run scaling cliff, since the exclusion
  array grows with every article read forever, but it is not what would make this interaction
  feel slow today. This spec removes it from the interaction path entirely (AC 6 puts the probe
  on a cheap query, AC 11 budgets the read) rather than optimizing it; the cliff stays tracked
  elsewhere.
- **`items` already carry a single-field `createdAt` index** — from Payload's mongoose schema
  build, not a Mongo automatic (only `_id` is automatic), verified on live dev Mongo — so
  asserting that index would be a check that cannot fail, and like any declared index it does
  not exist until the process restarts. **The compound shape the probe query needs is AC 29's to
  settle (with design question 5), not this section's**: an earlier draft named `[feed, createdAt]`
  here while that question records the compound as insufficient for the floored form, which is two
  different build instructions in one document (round 4).
- Restart the dev server after any collection/config change (`payload.config.ts` is not
  hot-reloaded), and remember a declared index does not exist until that restart.
- Gate hygiene: run with all of `BASE_URL`/`MAILPIT_URL`/`MONGODB_URL` set; clear the
  `rateLimit`/`authOtpCounters` collections between runs; never let a destructive script infer
  its target.
- Design checkpoint (PIPELINE.md): this was chrome on an existing reader (the Refresh-control dot,
  sidebar dots, button state), not reshaped UI, so the Claude Design pass was skipped and AC 31 is
  the visual gate.
  **⚠ RE-OPENED 2026-08-02, ROUND 4 B7 — THIS NOW CONTRADICTS AC 38 AND IT GATES A PIPELINE
  STEP.** AC 38's third surface says in terms: "**This is new UI, not a new binding** … there is no
  per-feed header in the main pane to hang a mark on, and `scopeLabel()` is defined but never
  rendered" — verified, `reader.tsx:1037` is its sole occurrence. PIPELINE.md requires a Claude
  Design pass with Nick's sign-off BEFORE the plan is written for any deliverable that is new or
  reshaped UI. "Button state" is stale too, the label now being a constant.
  **SETTLED 2026-08-02 — Nick WAIVED the design pass.** The main-pane surface is planned and built
  like the rest of this work, and **the attended walkthrough is its visual gate**, exactly as it
  was for the mark itself. Recorded as an explicit waiver rather than an omission, because
  PIPELINE.md's default for new UI is the opposite and a future reader should see that the rule was
  considered and set aside rather than missed.
  **What the waiver puts on the walkthrough.** Two of the three shapes this AC has taken were
  rejected AT a walkthrough, so it is doing real work here rather than rubber-stamping: the pass
  must show the scoped-feed header on desktop and iPhone, and a rejection there is a spec follow-up,
  not an absorbed edit.

## Open questions

- **Mark treatment** *(round 4 A3: this entry is ROW-scoped and does not cover the main-pane
  surface, which is the amendment's only genuinely new UI — see the re-opened design checkpoint)* —
  what the AC 38 warning mark looks like (icon choice, placement in the row,
  how it sits beside the count and the dot) is the phase plan's to propose within AC 38's a11y
  constraints; Nick's veto at the Phase F attended pass. Same ownership split as dot styling
  below. One bound from the walkthrough that produced it: the row already carries a count and may
  carry a dot, so the mark must read as *warning*, not as a third variety of activity.
- **Dot styling** — the treatment of the Refresh-control dot and the sidebar dots (the pill was
  cut at round 3, the per-item marker at the 2026-07-27 redesign) is the phase plan's to propose,
  within AC 9's and AC 26's constraints. Owner: create-plan; Nick's veto at the AC 31 walkthrough.
- **`dotsSeenAt` storage** — a field on `Users` versus a small dedicated collection.
  Mechanism, not contract; owner: create-plan. Constraint: per-user, indexed where queried,
  and write-access-controlled (AC 26's `access-matrix.mjs` rows are what prove it).
- **Does the kick warm extraction?** Kicked fetches create items with
  `extractionStatus: 'none'` like any poll, and read-time rendering self-heals captures. No
  action unless the AC 31 walkthrough surfaces slow first-opens. Owner: Nick at the walkthrough.

### Round 9 blocking findings (2026-07-31) — all three applied, kept as the record

The re-review of the round-8 fixes. All three sat in the round-8 replacement text, which is this
document's documented failure mode; all three were closable inside the one-AC scope.

1. **B1 — the round-8 application claimed `gate-mark-all` "survives, verified rather than
   assumed", and it was wrong.** The first tap holds a 60-second feed claim
   (`feedClaim.ts:27`), so the second tap seconds later returns `throttled` before any network
   work (`pollFeeds.ts:77-80`) and aggregates to `all-throttled`, not `failed` — which AC 34
   makes invisible, failing `gate-mark-all.mjs:231`. The gate's second-tap block is invalidated
   and its stale-outcome identity check must be re-derived. Applied in AC 34's gate block,
   with the lesson: "verified rather than assumed" may only be written by whoever opened the
   gate and followed its fixture through the code path.
2. **B2 — the new read axis omitted the rejected read** (`toast.error('Could not refresh, try
   again')`, `reader.tsx:1027`), which is B5's defect relocated onto the axis the B6 fix created.
   Row added, plus the unchanged fact that a rejected read still enqueues its kick.
3. **B3 — the label-clear rule cited a line that does not deliver its stated timing.**
   `setKickStatus(null)` lives in `kickRefresh` (`reader.tsx:1056`), which runs after the read's
   `finally`, while the auto-clear is suppressed during `refreshing` — so a stale failure label
   sits on the button through the whole next read, and the verify passed under either reading.
   AC 34 now requires the clear at the start of the tap and pins it with a mutant.

### Round 10 blocking finding (2026-07-31) — applied, kept as the record

1. **The round-9 label-clear rule was unsatisfiable for the per-feed control, and reading it
   literally broke AC 34's own table.** Round 9 specified the clear "at the start of the tap,
   before the read" and forbade the current site (`kickRefresh`, `reader.tsx:1056`) by mutant.
   But `refreshFeed` (`:797-799`) reaches `kickRefresh` with **no read**, so under that rule the
   per-feed path had no clear site at all — and since AC 34 removes the 4-second auto-clear for
   failures, the next tap is the only clear. A per-feed tap made while a failure stood would have
   produced a kick `outstanding` beside a stale failure label, which the kick-axis table declares
   impossible. **This is round 9's own B3 fix relocated onto the shared-`kickStatus` path AC 34
   had already identified two paragraphs earlier.** Closed by making the clear belong to the TAP
   rather than to the read, for both controls, with mutant (4) rephrased as "anywhere later than
   the tap's first synchronous step".

### Round 11 blocking findings (2026-07-31) — both applied, and they changed how this AC writes

Both sat in the round-10 replacement text, and **both were defects in a GATE MECHANISM the spec
had prescribed** rather than in the product contract. That is the pattern worth naming: round 9
named `releaseFeedClaim`, round 10 replaced it with a `feedFetchClaims` delete, round 11 showed
that delete makes the assertion vacuous. Each round picked a mechanism and the next round found a
flaw in it. **The generator was the spec working below its altitude** — PIPELINE.md puts HOW in
`/eng:review-plan`, just-in-time with the code in front of it — so the fix raises the altitude
instead of picking a third mechanism.

1. **B1 — the prescribed re-derivation would have deleted the coverage this AC declares
   load-bearing, while keeping the gate green.** Today `gate-mark-all`'s two taps render different
   strings (`failed` then `all-throttled`), and the identity assertion discriminates on exactly
   that. This AC deletes every rendered outcome string but the failure one, so a re-derivation
   that merely makes both taps fail again leaves the assertion passing whether the DOM holds the
   second tap's outcome or the first's leftover. **Replaced by the contract** — the second tap
   must be distinguishable from a leftover by something other than the rendered text — with two
   candidate mechanisms offered and the choice handed to the plan.
2. **B2 — mutant (4) could not fail for the per-feed control at the site the spec named.**
   `refreshFeed` awaits `kickRefresh` directly, and `setKickStatus(null)` (`reader.tsx:1056`)
   already precedes its first `await`, so today's clear site IS that tap's first synchronous step.
   The "needs no such trick" claim was doubly wrong: that control's mutant must move the clear
   past the enqueue's `await fetch`, where the window is AC 13's sub-200ms budget and needs MORE
   in-page sampling, not less. Also recorded: AC 34's "both controls" clause therefore imposes no
   code change on the per-feed path — round 10's finding was that the round-9 wording left that
   path unspecified, not that the code was wrong.

### Round 5 blocking findings (2026-07-27) — all five applied, kept as the record

Findings 1-4 were mechanical (renumber rot and deletion residue) and were edited directly.
Finding 5 was a real design gap and was settled by Nick: **the probe accelerates after a kick**
(AC 8), with a 5-second outcome budget on AC 19 that the acceleration is what delivers.

1. **The Problem / Goal "target model" paragraph still describes the deleted design** — it says
   the client keeps items in hand, merges them on arrival, marks them new and anchors them, which
   is the prefetch/merge/marker model this spec's own decisions and Out of scope cut. A planner
   reads the goal statement as the model. Must be rewritten around probe/dot/read.
2. **Constraints names the wrong double-fetch guard** — the single-ownership bullet calls the
   per-(user, feed) 60s throttle "the actual double-fetch guard," which AC 17 explicitly rules
   insufficient (`refreshLimit.ts:20-22` keys `${userId}:${feedId}`, so two subscribers of one
   deduped feed both pass). Two contradictory build instructions in one document.
3. **Renumber rot — ten stale AC references** beyond the known AC 36, several now pointing at an
   AC that says something else. Verified list: Client dependencies "AC 36" → 31; Constraints
   design-checkpoint "AC 36" → 31; Constraints index bullet "AC 33" ×2 → AC 29 / design question 5;
   Constraints single-ownership "(AC 9)" → 14 and "(AC 12)" → 17; Constraints
   `computeUnreadSummary` "(AC 5)" → AC 6/11; Open question 1 "AC 28" → AC 26/9 and "AC 23" → 31;
   Open question 2 "(AC 29)" → AC 26; Open question 3 "AC 23" → 31.
4. **Open question 1 instructs the plan to design the deleted new-item marker**, as does the
   Constraints design-checkpoint parenthetical. This is live cut scope, and the failure is already
   real: `phase-4-sidebar-dots.md:68-69` still treats the marker as a live signal.
5. **The kick's outcome has no timeliness contract.** AC 19 carries the outcome on the probe
   response, AC 8 fixes the probe at 2 minutes, and nothing says what cadence applies after a kick
   — so the user may learn the outcome up to ~2 minutes after a fetch that took seconds. The
   deleted design had an explicit mechanism (3s for 90s, still specified in the stale phase-3
   plan), and this gap is NOT one of the five recorded deferrals. AC 19's verify passes at any
   latency, so no gate sees it. **Resolved by Nick 2026-07-27: accelerate the probe after a kick**
   — 3s for 90s, bounded so a kick cannot leave the client polling fast indefinitely, ending on
   time whether or not the job ever reports. AC 8 carries the cadence and its wall-clock gate;
   AC 19 gains a 5-second budget from job completion to visible outcome. AC 8's steady-cadence
   gate is now explicitly barred from kicking during its measurement window.

> **Rounds 8-12 (the Phase E re-review) are CLOSED — 0 blocking at round 12, spec `approved`.**
> The five sections below are kept as the record of how, not as open items. The one question that
> genuinely carries forward to `/eng:review-plan` is the `gate-mark-all` re-derivation MECHANISM,
> stated as a contract in AC 34.

### Round 14 blocking findings (2026-08-01) — both applied, kept as the record

Both sat in round-13 replacement text, on pattern.

1. **B-1 — AC 34's partial-failure bullet still asserted the superseded lifetime** ("clears on
   the next one — nothing bounds its recurrence") three bullets above the table round 13 fixed
   for the identical reason. Re-qualified: each showing lives the transience window; the
   recurrence is bounded by AC 38's mark taking over as the standing signal.
2. **B-2 — the round-13 "goes VACUOUS" list was wrong for two of its three entries, falsified by
   the amendment's own 2-second floor.** The reviewer MEASURED the gates: `gate-mark-all`'s
   `clearedDuringTap` samples ~0.7-1.0s after capture and `gate-kick-failure` case 5 at
   ~0.9-1.5s — both inside the floor, both still discriminating. Only case 3, behind a
   deliberate 6-second sleep, is genuinely vacuous. **Third occurrence of the "verified rather
   than assumed" failure, this time in a list created to fix the previous one** — the vacuity
   claim was itself unexecuted. Corrected to one vacuous, one needs-margin, one survives.

### Round 13 blocking findings (2026-08-01) — ALL APPLIED, kept as the record

The first review of the walkthrough amendment (AC 34 transience + AC 38). All five sat in the
newest text, per the document's standing pattern; all five were applied without needing a decision
from Nick, because each was a factual correction rather than a judgment call.

1. **B1 — the threshold arithmetic was false by ~6× in one direction and silent in the other.**
   "~30 minutes" was computed from the CRON's 15-minute cadence, but the per-feed cadence is an
   HOURLY default doubled per failure and capped at 24h (`pollFeeds.ts:10-18`) — the mark appears
   ~3h after a feed's last success, and a RECOVERED feed wears it up to 4-24h until its next
   scheduled attempt, with nothing the user can do to clear it sooner. Both timescales now stated
   at their real magnitude; "binary and current" corrected to "as fresh as the poller's last
   attempt".
2. **B2 — In scope named `lastStatus` as a mark source, re-importing the rejected kick-written
   signal**: `pollFeeds.ts:86-88` sets `lastStatus` on BOTH paths, before the scheduled/manual
   branch. The mark keys on `consecutiveFailures` alone; In scope corrected with the reason.
3. **B3 — the SSR delivery rule was unsatisfiable for Manage feeds**, which is client-fetched on
   open by construction. Split per surface: SSR-seeded for the sidebar; Manage feeds renders from
   the feed docs its existing `depth=2` fetch already carries — scoping, not new work.
4. **B4 — the gate-invalidation list missed the VACUOUS direction.** Transience clears the label
   before the next tap does, so three clear-timing assertions (gate-kick-failure cases 3 and 5,
   gate-mark-all's `clearedDuringTap`) now pass against compliant build and mutant alike — and
   running the gates will not surface that, because they pass. The list now names them, and AC 34
   states the new sequencing constraint that keeps mutant (4) executable: establish the failure
   and sample INSIDE the transience window.
5. **B5 — the kick-axis table still asserted persistence** (no time qualifier on the failure
   rows) while claiming exhaustiveness, and "pure function of the kick axis" was false under a
   timer. Rows qualified; the claim now reads with the timer.

### Round 8 blocking findings (2026-07-31) — ALL APPLIED, kept as the record

The fourth review of the Phase E amendment (see the log). Every code citation in the new material
verified true; the defects were in the requirements, not the facts. B1-B3 were one cluster on the
wait-ceiling bullet and are resolved by **cutting that clause to the Deferred block** — the spec's
own standing instruction, that a fourth failed round is evidence the remaining change belongs in
its own spec, applied to the one clause that earned it. B4-B7 were the state table failing its own
exhaustiveness claim and are closed inside AC 34.

1. **B1 — AC 34 requires a delivery path AC 19's own amendment declares unreachable, and names no
   channel for it.** No probe fires between ~90s and ~210s, and the ceiling nulls `awaitingJobId`
   at 100s (`reader.tsx:571-576`) — the only key an outcome is consumed by (`reader.tsx:521-524`).
   "A failure arriving after the wait ceiling still reaches the client in-session" has no stated
   channel, no latency bound, and no gate that can fail.
2. **B2 — the ceiling bullet supports two materially different products.** "May not discard a
   failure that has arrived" is satisfied by merely not clearing `kickStatus` — which does not fix
   the stated defect, because a kick failing after ~90s never *arrived*. The verify line demands
   the opposite reading (retain the job id past the ceiling, consume a late outcome). A two-line
   change and a new late-delivery path both satisfy the text.
3. **B3 — AC 6 is unchanged and contradicts AC 34.** AC 6 carries the outcome field "when a kick
   is outstanding"; post-ceiling delivery needs it when none is. The 2026-07-31 log records this
   exact dependency for the withdrawn AC 36; AC 34 inherits the need without amending AC 6.
   (`readOutcome`, `newItemsProbe.ts:197-223`, already filters by user only — the code is ahead of
   the contract, which is not the same as the contract being right.)
4. **B4 — AC 19's 5-second budget is left in two states at once.** The amendment says it "does
   not survive intact"; AC 34 orders `gate-kick-outcome-latency` rebuilt around a forced failure,
   which is only meaningful if a budget survives scoped to failure — and no number is stated for
   failure delivery anywhere. Phase 5's AC 19 closure is declared void against an unspecified
   replacement.
5. **B5 — the "exhaustive" table omits a shipped, reachable rendered state.**
   `setKickStatus('Could not start a refresh')` (`reader.tsx:1067`, `:1077` — kick endpoint
   non-ok, and fetch throw) renders in the button label and the sr-only region today, is not one
   of the four `RefreshOutcome` statuses, and has no row — the identical defect class the table
   exists to close.
6. **B6 — the table's rows are not mutually exclusive, and overlapping rows disagree on the Toast
   column.** The kick is enqueued after the read's `finally` (`reader.tsx:1029-1041`) and the
   read's toast carries `duration: 3000` (`reader.tsx:1024`), so "read done" rows (a toast) and
   "kick outstanding"/"kick failed" rows (no toast) are simultaneously true for ~3s and prescribe
   different renders.
7. **B7 — "the button label" is unqualified, and AC 20 establishes two Refresh controls.** A
   failing sidebar per-feed kick (`reader.tsx:797-799`) renders on the toolbar `refresh-scope`
   label (`reader.tsx:3254`), which on mobile sits behind the open off-canvas sidebar — the only
   actionable message in the interaction can render out of view. The Deferred block defers only
   that control's *success* feedback; failure feedback is required by S3 and is unlocated.

## Design questions the PLAN must resolve, with the evidence

Four spec review rounds converged on nine of these. **The 2026-07-27 redesign deleted four
outright** — viewport anchoring, the marker's storage, the marker's collision with River
auto-mark, and undated merge ordering all belonged to a prefetch-and-merge model that no longer
exists. A fifth (cursor derivation) shrank from a data-loss risk to a benign one: the probe only
decides whether to show a dot, so a bad cursor shows a spurious dot or delays one by a cycle.

What remains is recorded with the evidence each reviewer produced, for `/eng:review-plan` to
settle just-in-time. **A phase plan that does not answer its own question is not ready to
implement.**

1. **What claims a feed atomically?** (AC 17) `refreshLimit.ts:22` is atomic via a unique-index
   insert; a read of `lastPolledAt` is not, because it is written after the fetch
   (`pollFeeds.ts:62-63, 94`). And the existing per-(user, feed) key lets two subscribers of one
   deduped feed both through.
2. **What removes wedged `scopeRefresh` rows?** (AC 19) Nothing does today — the wedged-row branch
   only LOGS jobs outside the reclaimable set, and the module argues the reclaim must not be
   widened to a task that does not heartbeat. A job on a dedicated queue is also unreachable by the
   cron `/run`, so only the originating request ever executes it.

   **Updated 2026-07-27 against `main`, after this spec was approved — the premise has moved.**
   The reclaim is no longer scoped to a single slug. `pollJobRecovery.ts:79` now exports
   `RECLAIMABLE_TASK_SLUGS = ['pollFeeds', 'importOpml']` and the reclaim filters
   `taskSlug: { in: [...] }` (`:170`), because `importOpml` was given a heartbeat when its handler
   was extracted into `src/lib/jobTasks.ts`. So "the reclaim must stay scoped to one task" is now
   false as stated; the real rule the module enforces is **only reclaim tasks that heartbeat**, and
   there is now a worked pattern for adding one.
   That gives this question a second candidate answer it did not have at spec time: give
   `scopeRefresh` a heartbeat and add it to `RECLAIMABLE_TASK_SLUGS`, instead of the age-based
   cleanup AC 19 currently describes. AC 19's contract (a lost job is report-only and its row is
   cleaned on a later pass) is satisfiable either way, so this is a mechanism change, not a scope
   change, and does not reopen the spec.
   **SETTLED — phase 3 chose the heartbeat** *(status corrected at round 15 A2; this question had
   read "both remain open" against shipped code)*: `RECLAIMABLE_TASK_SLUGS` is now
   `['pollFeeds', 'importOpml', 'scopeRefresh']` (`pollJobRecovery.ts:96` — the line number also
   moved from `:79`). Kept for the evidence trail, not as an open item.
3. **What bounds the kick's concurrency?** (AC 18) `feedFetcher.ts:67` enforces a process-global
   2s per-host spacing and the client's `CONCURRENCY = 6` disappears with `refreshScope`.
4. **Which response carries the sidebar dots?** (AC 24) `computeUnreadSummary` returns no
   `createdAt` and no per-feed arrival data (`unreadSummary.ts:13-26`), so this needs either an
   extension to the summary or its own endpoint. **If dots are fetched after mount they flash in
   over the SSR-seeded sidebar** — the defect class v2's AC 24 exists to prevent.
5. **Does the probe need its own index, and of what shape?** (AC 29) `[feed, createdAt]` serves
   the unfloored form; a subscription carrying a `seededFrom` floor emits per-feed `publishedAt`
   range clauses (`unreadSummary.ts:81`) that compound cannot serve. Pick from the real query.

   **Updated 2026-07-27 against `main`.** PR #19 (`01413c9`) dropped `items.feed`'s single-field
   index as redundant, and in doing so documents that **`{feed, guidHash}` and `{feed, publishedAt}`
   both already exist** on `items`. The second is the shape the floored form's per-feed
   `publishedAt` range clauses want, so the answer may be "an index that already exists" rather
   than a new one — measure the real query before declaring anything. Two cautions carried from
   that PR, in opposite directions: removing `index: true` does NOT drop an index from a database
   that already has it (production still carries `feed_1` until a `dropIndex` is run against it
   directly), and a newly declared index does not exist until the process restarts.
   `check-indexes.mjs` is the assertion surface for both.

6. **Which response carries the health mark?** (AC 38, added 2026-08-01 — the same shape as
   question 4 was for dots, and it should land the same way.) `computeUnreadSummary` returns
   neither `consecutiveFailures` nor `lastStatus` (`unreadSummary.ts:15-29`, the whole `SummaryFeed` type), so the sidebar
   payload must be extended or joined. The evidence for "extend the summary": the summary already
   iterates the user's feeds and `consecutiveFailures` (the mark's ONLY source — never
   `lastStatus`, which the kick also writes) sits on the `feeds` docs it has in hand, so the
   marginal cost is near zero, and a separate endpoint would re-open the flash-in-after-mount
   defect AC 24 closed for dots. The poller writes the counter with exponential backoff
   (`pollFeeds.ts:16`, `:195` — `error ? n+1 : 0`, scheduled path only, verified 2026-08-01), so
   the mark's data is exactly as fresh as the last poll and no fresher; the plan must not add a
   secondary freshness mechanism.

## Review log

- 2026-07-26 — changes requested — 13 blocking / 14 advisory. The load-bearing finding was
  B2: the cadence seam's resolution rule could not deliver the per-user cadence it existed
  for, because feeds are deduped across subscribers, so one subscriber's cadence would apply to every subscriber of a shared feed. Related, B10: `Users.access.update` is
  `adminOrSelf`, so the proposed field had no field-level guard and a reader could have set
  their own floor to 1 — with an AC whose check passed either way.
- 2026-07-26 — findings applied. **Three decisions by Nick:** the cadence seam is CUT to Out
  of scope (removing B1, B2, B3, B10, A2, A3 outright); the kick becomes a QUEUED JOB rather
  than a detached promise (B5, A14, and the single-owner constraint now evidenced by AC 10
  rather than asserted in prose); the dot clears on READER LOAD with one per-user timestamp
  (B11, A4, A13 — pill and dot now share a clock by construction). Also fixed: the two
  contradictory "< 1s" budgets are now one 1s repaint budget at a *defined reference fixture*
  plus a separate 200ms enqueue budget, with concurrency stated (B4, and AC 8 no longer
  claims the impossible); the AC 12/AC 14 visible-vs-hidden contradiction is resolved into a
  45s visible budget and an explicit hidden-tab rule with an immediate check on reveal (B6),
  with the 30s interval a named exported constant so its gate cannot measure the
  implementation against itself (B7); pill detection gets a purpose-built count endpoint,
  since `computeUnreadSummary` exposes neither `createdAt` nor scoped counts and carries an
  unbounded read-exclusion array (B8); the scroll assertion anchors on the viewport item
  rather than `scrollTop` (B9); the a11y AC requires an accessible name and a computed
  contrast check because axe cannot see colour-as-only-signal, and now cites
  `docs/design/brief.md`, which exists, rather than a document that did not (B12); AC 3's
  redeploy is explicitly a no-op redeploy of the current production image and AC 4 makes the
  phase ordering the enforcement point (B13); AC 2 says 48 hours, matching v1 AC 29 (A1); the
  fabricated "outbox wake-lock" citation is removed (A6); CI's lack of gate coverage is
  stated rather than assumed (A7); `gate-refresh`'s mark-all/undo coverage and its live
  external fetch are both called out (A8); fixtures are named In scope (A9); infrastructure
  ACs are marked and every AC traces to a story (A10); the `createdAt` index is In scope
  (A5); and cross-user isolation gets an `access-matrix.mjs` AC (A12) with kick failure
  surfaced by AC 11 (A11). AC 22 adds a mutation-testing requirement the first draft lacked.
- 2026-07-26 — changes requested — 12 blocking / 12 advisory. **The spec changed mid-review**
  (Nick's "Feedly shows the posts on tap, so they must continually poll" reframed Refresh from
  a fast read into a no-network splice), so a few round-2 findings landed on text already
  replaced. The substantive ones all survived and are applied.
  **The queued kick, round 1's own fix, was the weakest part and produced most of the round:**
  its justification was factually wrong (`app-feeds.import-opml.ts:46` already triggers jobs
  in-process with `void payload.jobs.run()`, needing neither `/run` nor `CRON_SECRET`), and
  the consequence was worse than the wrong sentence — `payload.jobs.run()` defaults to
  `queue: 'default', limit: 10`, the queue `pollFeeds` sits on, so the natural implementation
  had a Refresh tap executing an uncapped `runPollCycle` inside a user request, concurrently
  with the cron. Fixed by a dedicated queue (AC 9). Two further claims about inherited safety
  were also false: `enableConcurrencyControl` is off, and `reclaimStalePollJobs` is
  deliberately scoped to `pollFeeds` because only that task heartbeats, so a dead
  `refreshScope` job is report-only. Rather than widen a reclaim the recovery module argues
  must stay narrow, AC 13 makes report-only the designed behaviour and AC 12 moves the
  double-fetch guard onto the 60s throttle, which is falsifiable.
  **Dots had a live ordering bug:** one `lastReaderLoadAt` cannot be both "now" and "the
  previous value" dots compare against, and "reader load" was undefined in a codebase where
  `loadUnread()` fires on navigation, mark-all, undo and post-refresh. AC 22 now specifies
  read-then-write against the SSR loader only; AC 23 defines first-load as no dots; AC 25
  drops the false "pill and dot share a clock" claim and replaces it with the one relationship
  that matters (a dot is never unloadable).
  **Two claims were disproved by measurement, and both were mine.** `computeUnreadSummary`
  runs in 32-47ms at reference-fixture scale, not the hundreds of ms the Constraints implied —
  so that section was defending the wrong risk. And `items.createdAt` is **already indexed**
  (Mongo auto-creates it on every collection), which made an In-scope work item a no-op and
  its `check-indexes` assertion incapable of failing; the index actually needed is the
  `[feed, createdAt]` compound (AC 30).
  Also applied: AC 5 gets a run protocol (median of 5) and endpoint-scoped request counting,
  as do AC 7/17/18, since the reader runs an unconditional 4s outbox interval that would make
  unscoped counts flaky; AC 17 stops importing the interval constant, which was the same
  circularity round 1 asked to remove, and asserts wall-clock timing instead; AC 20 stops
  citing `gate-scope-persist.mjs:153`, which asserts only the absence of a `Loading…` string
  and is green on a database that was never polled; AC 16 requires held items to be
  list-eligible so a splice cannot insert something the river would never show; AC 11 adds the
  kick's missing authorization and AC 10 carries the caller's user id into the job, since
  `refreshLimit` keys on `userId:feedId` and the job's `req` is not the caller's; AC 26 names
  the 3:1 WCAG 1.4.11 threshold against both theme tokens; AC 28's gate list is rebuilt by
  inspection after round 2 found it wrong in both directions; AC 29 drops the false premise
  that `gate-refresh` needs rewriting for a changed contract; AC 31 adds the monetization
  ledger entry the round-1 log claimed as done but never wrote; and AC 4 states plainly that
  the ship-ordering gate is a human one, because the repo's single-PR convention makes any
  automated phrasing of it unfalsifiable. AC 27 records the accepted multi-device consequence
  of a per-user (not per-device) dot baseline.
- 2026-07-26 — changes requested — 10 blocking / 14 advisory. **Third round, and again the
  defects concentrated in whatever was written most recently** — the post-round-2 material was
  named as the highest-value target and is where nearly every finding landed. Two pieces of it
  held up (the dedicated-queue mechanism, verified against
  `node_modules/payload/dist/queues/operations/runJobs/index.js:52-58`, and AC 13's
  report-only reasoning); the rest did not.
  **The held-items buffer is GONE, and that is the round's real outcome.** Round 3 established
  it was not underspecified but undesigned: no cursor origin (a client `Date.now()` seed skews
  against the server clock that mints `createdAt` — behind you double-count, ahead you miss
  items permanently), no invalidation rule against the 23 `loadUnread()` call sites that each
  replace the list wholesale, and no splice ordering (the list sorts `-publishedAt` while the
  buffer selected on `createdAt`, so a backdated item must land mid-list, which also broke
  AC 19's prepend-based rationale and AC 5's "painted within 100ms" for a row below the fold).
  **Nick's call, given the alternative of merging everything on arrival: merge, but mark.**
  Items now merge into the same `items` state `loadUnread` populates — one source of truth, so
  the sync problem stops existing rather than being solved — anchored so they never move the
  reader's place, and marked as new until roughly a second after they have actually been in
  view. That replaces the pill entirely and closes six of the ten blocking findings by
  deletion.
  **Two ACs contradicted each other outright.** AC 16 required the incremental endpoint to
  apply "the read-state exclusion the river applies" while AC 21 forbade exactly that query —
  the river's exclusion IS the unbounded `not_in` — and AC 16's only code citation pointed at
  `feedScopeWithFloors`, the `seededFrom` helper, which contains no read-state logic. Resolved
  in one direction and the trade-off stated: the floor is applied, the read-state exclusion is
  not, and the rare item read on another device self-corrects on the next full load.
  **The dot baseline was attached to the wrong hook.** AC 22 named the SSR loader precisely
  because it does not fire on navigation — but `feed`/`folder` are in `loaderDeps`
  (`reader.tsx:99-100`) and every scope change calls `navigate({search:{feed}})`
  (`reader.tsx:1094-1098`), so TanStack mints a new match and re-invokes the loader
  server-side (verified in `@tanstack/router-core/dist/esm/router.js:891-898`). It is now mount,
  and the gate asserts non-advance on scope change, mark-all, undo and back/forward.
  **Also fixed:** the cursor is now server-issued at every seam including `loadUnread`'s
  response (AC 23); AC 5's "zero requests" is scoped to tap-CAUSED requests, since AC 15's own
  ambient poll is a data request and the unscoped reading contradicted it; AC 12 closes a
  cross-user hole its own gate was built not to see (`refreshLimit` keys `userId:feedId`, so
  two subscribers of one deduped feed both force-fetch — the job now skips any feed touched
  within 60s by anyone); AC 14 gets a real mechanism, since AC 8 returns before the job runs
  and no status endpoint existed to report failure; AC 9 names `runByID` because any limit
  above 1 would execute another user's job in this user's request; AC 32 converts the per-feed
  sidebar refresh (`reader.tsx:576-593`), which round 3 found would otherwise have shipped a
  second, contradictory refresh model in the same UI; AC 33 stops naming `[feed, createdAt]` as
  the answer, because the floored form of the query emits per-feed `publishedAt` clauses that
  compound cannot serve; AC 22 now measures the cost it calls "cheap"; and the task is renamed
  `scopeRefresh` to avoid colliding with the client function this work deletes.
  **Six ACs had no story**, despite the round-2 log claiming every AC traced — the third
  consecutive round in which a coverage claim about this spec's own completeness was false.
  S7 now owns the cross-phase infrastructure set explicitly.
  **Two round-2 log claims were themselves wrong** and are corrected here: the reader's 4s
  outbox interval is gated on `view === 'outbox'`, not unconditional (the endpoint-scoping
  conclusion survives on the detection poll's account, the premise does not); and Mongo does
  not auto-create `createdAt` — that index comes from Payload's schema build, and so carries
  the same "does not exist until a restart" caveat as any declared index.
- 2026-07-26 — changes requested — 13 blocking / 8 advisory. **Fourth round; 11 of the 13
  landed on material written after round 3, the fourth consecutive round in which the newest
  writing was the defective part.** Blocking counts across the four rounds: 13, 12, 10, 13 — not
  converging, because each round replaced a section and the replacement is what failed next.
  **Decision: the review loop STOPS HERE, and this spec's approval is explicitly NOT clean.**
  The applicable findings are applied; the ones that remain are recorded above as design
  questions for `/eng:review-plan` to settle just-in-time, because they are questions about
  runtime behaviour in a fixed-height virtualizer, a React state machine and a job queue — the
  kind that are answered by building and observing, not by another round of prose. Continuing to
  specify was producing new defects at the rate it was removing them.
  **Applied this round:** AC 5's request window is now "before the acknowledgement paints",
  since both earlier phrasings contradicted another AC (round 2's "zero requests" fought AC 15's
  ambient poll; round 3's "zero tap-caused requests" fought AC 19's accelerated poll, every one
  of which the tap causes). AC 6 no longer claims "up to date" within 100ms of a tap — it
  resolves to AC 14's outcome, because the earlier wording told the user nothing was new before
  the fetch it had just enqueued had run. AC 12 now requires an ATOMIC claim rather than a read
  of `lastPolledAt`, which is written after the fetch and so lets two concurrent kicks both pass.
  AC 13 drops a false claim that wedged rows are already swept — `pollJobRecovery.ts:169-191`
  only logs them and no sweep exists in `src/` — and records that a dedicated-queue job is
  unreachable by the cron. AC 15 stops asserting a universal ("neither duplicates nor drops")
  that is false for the backdated item AC 16 itself introduces, given the river's
  `limit: 500, sort: '-publishedAt'`. AC 24 holds the baseline for the SESSION, because
  advancing it on mount destroys the value every later `loadUnread()` recompute needs — round
  2's "one field cannot be both now and previous" bug relocated one level down. AC 30's gate
  list is now grep-derived after the REBUILT list was again wrong both ways: `gate-mark-all:132`
  clicks the very control AC 7 deletes, `gate-favicons:206` POSTs the refresh endpoint, and
  `gate-density:156` measures the bar AC 7 changes. Constraints stops naming an index AC 33
  calls insufficient. Cross-reference rot from the round-3 renumbering is fixed, pill residue is
  gone, the call-site count is corrected to 20, and the `createdAt` index provenance is Payload's
  schema build rather than a Mongo automatic — with the restart caveat that implies.
  **What held up under verification, for the record:** the story↔AC mapping is complete and
  correct for the first time (all 36 trace, no orphan stories, checked number by number), and
  five factual claims verified exactly as logged — the queue/`runByID` mechanism, the
  `createdAt` index, the outbox interval's `view === 'outbox'` gate, `loaderDeps` re-invocation,
  and `refreshLimit`'s `userId:feedId` key.
- 2026-07-26 — **APPROVED by Nick, with the approval explicitly recorded as NOT clean.** Round
  4 ended CHANGES REQUESTED; its applicable findings are applied and the rest are carried as the
  nine numbered design questions above, each with the evidence that produced it. This is a
  deliberate handoff of open questions from spec-time to plan-time, not a claim that they are
  resolved. `/eng:review-plan` owns them just-in-time, per phase, with the code in front of it,
  and **a phase plan that does not answer its own question is not ready to implement.** Phase A
  is unblocked and independent of every one of them.
- 2026-07-27 — **material redesign on empirical evidence; re-review required.** Nick inspected
  Feedly's own client in devtools, and it falsified the premise three review rounds had been
  built on. The client does **not** prefetch content: it polls
  `/v3/streams/ids?newerThan=<ms>&unreadOnly=true&count=1` — an existence probe returning at most
  one id — shows an **orange dot** on the refresh control, and fetches content only on click,
  per-feed at `count=6&hours=8`. Refresh feels instant because the read is small and served from
  already-polled data, not because the client held it. That is Riverbed's situation exactly:
  `computeUnreadSummary` measures 32-47ms at reference-fixture scale. **The prefetch-and-merge
  design solved a latency problem that does not exist**, and the four review rounds spent
  hardening it were hardening the wrong thing — no amount of reviewing would have found this,
  because it was a question about the world rather than about the text.
  **What the redesign deletes:** the held-items buffer, merge-on-arrival, viewport anchoring in a
  fixed-height virtualizer, the per-item "new" marker and its collision with River auto-mark,
  undated merge ordering, and the AC pair where one required the read-state exclusion another
  forbade. Four of the nine carried design questions are gone rather than answered, and a fifth
  (cursor derivation) degrades from silent data loss to a spurious dot.
  **Two further corrections from the same session:** polling continues while the tab is fully
  hidden (observed with the tab backgrounded), so the earlier stop-on-hide rule was invented
  rather than measured and is replaced by continue-plus-immediate-check-on-reveal; and the dot
  carries **no count**, because the probe asks whether and never how many.
  ACs renumbered 1-31 (was 36). Phase A and the queued-kick work survive intact; Phase B is
  rebuilt around the probe; Phases D and E are unchanged in substance.
  **Status returned to `in-review`** — this is a scope change to an approved spec, so per
  PIPELINE.md it needs review-spec again, and phases 2 and 3 need re-planning before their
  just-in-time review.
- 2026-07-27 — changes requested — 5 blocking / 3 advisory. **Round 5, run on Fable rather than
  the pinned Opus** (Nick's call: four Opus rounds had not converged, and the redesigned document
  is far smaller). The reviewer's mandate was to verify the spec's code citations rather than
  trust this log, and **every citation held** — `reader.tsx` 667 / 99-100 / 576-593, the
  view-gated outbox interval, `payload.config.ts:110-111`, `app-feeds.import-opml.ts:46`,
  `app-feeds.$id.refresh.ts:31`, `pollFeeds.ts:62-63/94`, `refreshLimit.ts:22`,
  `pollJobRecovery.ts:140/169-191`, `feedFetcher.ts:67`, `unreadSummary.ts:13-26/81`,
  `payload.jobs.run()`'s `queue: 'default', limit: 10` defaults in the installed package, the
  loaderDeps re-invocation in router-core 1.171.13, all four named gate line numbers, AC 27's
  gate list against an independent grep, the absence of any `gate-*.mjs` in CI, the
  `docs/design/brief.md` sidebar tokens, and the live `createdAt_1` index on `items`. The
  story↔AC mapping is complete in both directions, checked number by number. **This is the first
  round in which no factual claim was disproved**, and the first whose findings are not
  concentrated in the newest design work.
  **The five blocking findings are recorded above under "Round 5 blocking findings".** Four are
  mechanical fallout of the 36→31 renumber and the prefetch deletion: the goal paragraph, two
  Constraints bullets and two Open questions still speak the deleted design or cite pre-renumber
  numbers. The fifth is a genuine gap the deletion opened — the kick's outcome inherited no
  timeliness contract when the 3s/90s acceleration was removed with the design that carried it.
  **Advisory:** `phase-3-refresh-as-queued-kick.md` is half-updated and reads as current (new
  numbering in its AC ledger, old numbering throughout its body, and it still depends on the
  deleted incremental endpoint and acceleration) — a trap for a JIT reviewer who checks the
  ledger and trusts the rest; `phase-4-sidebar-dots.md:68-69` carries marker residue, to be cut
  at its JIT review; and a claim that AC 12's `gate-scope-persist.mjs:153` was off by one —
  **which round 6 disproved and which is struck here.** Line 153 IS the `Loading…` assertion
  (verified directly: `:151` is the AlphaItemZero assertion, `:152` the B-control negative,
  `:153` the `Loading…` regex, `:154` the active-scope marker). The spec's citation was right and
  the advisory was wrong; it was correctly not acted on.
- 2026-07-27 — round 5 findings applied. Findings 1-4 were mechanical and edited directly: the
  Problem / Goal paragraph is rewritten around the probe/dot/read model; the single-ownership
  constraint now names the atomic per-feed claim (AC 17) as the double-fetch guard instead of the
  throttle AC 17 rules insufficient; every stale AC cross-reference is remapped to the 1-31
  numbering (the `v1 AC 32` / `v1 AC 33` references are left alone — they point at the v1 spec,
  not this one); and the deleted new-item marker is gone from Open question 1 and the
  design-checkpoint constraint. **Finding 5 is Nick's decision: the probe accelerates to 3s for
  90s after a kick**, then returns to the 2-minute cadence. AC 8 carries the cadence, its
  wall-clock gate, and the bound that ends the window whether or not the job reports; AC 19 gains
  a 5-second budget from job completion to visible outcome, which the acceleration is what
  delivers. AC 8's steady-cadence gate is explicitly barred from kicking during its measurement
  window, since the acceleration would otherwise pollute the count. Both budgets are asserted by
  wall clock, never by importing the interval constants — the circularity round 1 asked to remove.
  The three advisories are recorded but not acted on here: two are phase-plan defects owned by
  the JIT review, and the third is a line-number correction with no effect on the contract.
- 2026-07-27 — changes requested — 1 blocking / 3 advisory (round 6, Fable, re-review of the
  round-5 fixes). **All five round-5 findings verified as genuinely landed**, the renumber
  re-derived independently against the 1-31 list with zero stale references remaining, the
  story↔AC mapping complete in both directions, and every code citation opened saying what the
  spec claims — the second consecutive round with no factual claim disproved. Blocking counts
  across six rounds: 13, 12, 10, 13, 5, 1.
  **The one blocking finding was latent, not fix fallout: AC 24 and AC 25 could not both pass.**
  AC 24 dots a feed when the subscription is newer than the baseline and the feed has an unread
  item; AC 25 demanded that opening any dotted feed show an item postdating the baseline. Feeds
  are deduped across subscribers, and `feedActions.ts:155-169` floors a new subscription with
  `seededFrom` over the newest `postLimit` items ALREADY in the pool — items carrying a
  `createdAt` from another subscriber's earlier poll (verified directly). So adding a shared feed
  mid-session dots it correctly while holding nothing that postdates the baseline, and AC 25's
  universal gate would have failed a correct implementation — the inverse of this repo's
  gates-must-fail discipline. AC 25 now asserts per the clause that dotted it, with the
  shared-feed case called out as its own check.
  **Advisories applied:** AC 19's 5-second budget is scoped to the live acceleration window, with
  the post-window fallback named and the window's full-90s run made explicit so an implementer
  cannot fail AC 8's count gate by ending it early on a terminal outcome; AC 6's response shape
  admits the kick-outcome field so a shape gate written to its letter cannot fail AC 19; and
  AC 22's five misattributed call-site line numbers are corrected against a grep (`:860` is OPML
  import, `:872`/`:899` the two renames — the claim held, the mapping did not), with a standing
  note to re-derive by grep rather than trust pinned line numbers.
- 2026-07-27 — **APPROVED** — 0 blocking / 0 advisory (round 7, Fable, confirmation pass on the
  round-6 edits plus a whole-document coherence sweep). All four edits verified SOUND against the
  real files. The AC 25 fix was checked specifically for the failure mode this class of fix
  invites — an invariant weakened into unfalsifiability to close a contradiction — and holds:
  a dot on a feed with zero unread items fails both clauses, a dot computed off `publishedAt`
  instead of `createdAt` fails the first-disjunct assertion, and the reviewer confirmed the
  opposite contradiction is closed too (the `seededFrom` floor sits at the `postLimit`-th newest
  item, so the newest `postLimit` are list-eligible and unread for a new subscriber by
  construction). Eighteen code citations opened this round, all correct — the **third consecutive
  round with no factual claim disproved**, against a document whose first four rounds disproved
  claims in every log including inside corrections. Story↔AC coverage complete in both
  directions; human gates (AC 4, AC 27's self-reported run log, AC 31) stated as human rather
  than dressed as automation.
  **Blocking counts across seven rounds: 13, 12, 10, 13, 5, 1, 0.** Rounds 1-4 did not converge
  because each round replaced a section and the replacement failed next; what broke that pattern
  was not more review but an empirical check on the world (the 2026-07-27 devtools session), after
  which three rounds converged cleanly. **Unlike the round-4 approval, this one IS clean.** The
  five numbered design questions remain deliberately deferred to `/eng:review-plan`, each with its
  evidence and owner — that is a decision, not an open defect, and a phase plan that does not
  answer its own question is still not ready to implement.
  Carried into planning: `phase-3-refresh-as-queued-kick.md` needs re-derivation (its AC ledger
  uses the new numbering while its body uses the old and depends on the deleted incremental
  endpoint and acceleration), and `phase-4-sidebar-dots.md:68-69` carries new-item-marker residue
  to cut at its just-in-time review.
- 2026-07-31 — **scope change from the AC 31 walkthrough; status returned to `in-review`.** Nick,
  using the built product: *"it still went to checking, but is that necessary if it's polling?"*
  Once Refresh is a read that puts articles on screen, narrating the background fetch reports on a
  job the user never requested, on top of a result already visible. **AC 19's rendering contract is
  superseded by new AC 34-37** (its data contract and 5s budget survive intact); S3 amended; a
  Decisions bullet added. This is a genuine scope addition to an approved spec, not a correction,
  and phases 1-4 shipped against the old contract.
  **First amendment attempt was CHANGES REQUESTED (5 blocking) and the findings are why AC 34-37
  are four ACs rather than one.** Recorded because each was a hole in the reasoning, not the prose:
  (B1) the amendment claimed an empty tap would produce "no visible change whatsoever" while
  `refreshScope` opens a loading toast on every tap and resolves it to **"Checking your feeds"** —
  a louder instance of the exact narration being deleted, and the author had looked only at the
  button and the live region. AC 35 now owns it. (B2) removing `pending` collided with the
  same-day fix that merged `refreshing` and `awaitingKick` into one label, whose rationale
  collapses if the kick half goes; the amendment picked neither resulting product. (B3) silence
  becomes the success signal while three paths still drop a terminal outcome — the 100s wait
  ceiling (which also makes AC 19's own "up to 2 minutes later" fallback unreachable), the
  ownership clobber, and unmount. AC 36 owns it. (B4) the amendment invalidated two green,
  mutation-proven gates and named neither. (B5) the sidebar per-feed Refresh has no toast and no
  re-read, so its only feedback is the outcome; failure-only makes it a control that does nothing
  observable on success. AC 37 owns it.
  **The reviewer's advisory that shaped the result:** failure-only rendering and no-op-when-nothing-
  pending are two halves of one design, and shipping the first alone leaves a live button that
  silently does nothing. Nick had independently proposed the second half earlier in the same
  walkthrough, where it had been parked as a separate open question. AC 34-37 are explicitly marked
  as shipping together.
- 2026-07-31 — **re-review of the AC 34-37 amendment: changes requested, 8 blocking. AC 35 is
  WITHDRAWN.** The amendment's diagnosis held (every code citation verified, and the unreachability
  arithmetic on AC 19's 2-minute fallback was confirmed exactly), but three findings had been
  relocated rather than closed and AC 35 introduced a defect larger than any it fixed.
  **Why AC 35 died, recorded at length because it is superficially attractive and will be
  re-proposed.** It made Refresh a no-op when no dot was showing. But `hasNew` is not a live signal:
  it updates only on a probe tick (120s at steady cadence) and is force-cleared on every cursor
  change, which includes any list read and any scope switch. So the rule made the primary control
  **dead for up to two minutes after every scope switch**, and dead for ~115s whenever items landed
  just after a tick — while those items sat fetched in the database. Worse, it inverted the
  control: the dot rises only when items are ALREADY stored, so gating the kick on it made the
  force-fetch reachable only when fetching was unnecessary, and unreachable exactly when the poller
  was behind or a feed was failing. It also red two green gates (`gate-refresh-read`,
  `gate-pwa-touch`) that AC 35 had itself cited as the reason not to remove the read's toast — both
  tap in the empty case. And it falsified AC 11, AC 20 and S2, none of which the amendment amended.
  **What replaced it, and it keeps the coupling argument the first review made.** AC 34's honesty
  problem — silence could mean "broken" — does not need a dead button. It needs the READ to answer
  the question the tap asked: an empty read now says **"Nothing new"**, replacing
  `'Checking your feeds'`. The user always gets a response, the kick still stays silent unless it
  failed, and no gate is invalidated by the read path.
  **Also settled rather than deferred**, after the reviewer correctly objected that "decide and
  record" language hands the plan a hole this repo's convention says it must not have: partial
  failure RENDERS (any-feed-errored is what `aggregateOutcome` returns, and a dead feed is worth
  fixing), bounded by AC 36's acknowledgement rule so it cannot become a permanent banner; the
  sidebar per-feed Refresh RE-READS on completion rather than growing its own feedback vocabulary;
  and AC 34 now carries an exhaustive table of the button's rendered state, because "renders
  nothing" was ambiguous between "no label change" and "no spinner either" and two materially
  different products satisfied the earlier text.
  **Three corrections to the amendment's own claims:** AC 6 IS changed by AC 36 (it carried the
  outcome only "when a kick is outstanding"; delivery-until-acknowledged needs it when none is), and
  the earlier draft asserted the opposite; AC 19's 5-second budget does NOT "survive intact" once
  only failure renders, since it then has no observable except failure; and AC 30's amended meaning
  is now IN the spec rather than only in the phase plan, where it left this AC reading as false to
  anyone consulting the spec alone.
  **Named rather than discovered later:** `gate-kick-outcome-latency` must be rebuilt around a
  forced failure (it measures against a working fixture, so its outcome is `ok`, which AC 34 makes
  invisible — and it is the gate `docs/HANDOFF.md` records as closing AC 19), `gate-mark-all`'s
  second-tap block must be re-derived without losing its stale-outcome coverage, and AC 27's gate
  list must be re-grepped for Phase E. **Phase 5's AC 19 closure is void** until the first of those
  lands.
  **Status stays `in-review`.** This revision has NOT been re-reviewed; it answers an 8-blocking
  pass and is exactly the kind of rewrite whose replacement is where the next defect lives — four
  of this spec's own rounds failed that way. `/eng:review-spec` before any Phase E planning.
- 2026-07-31 — **third review: changes requested, 11 blocking. Phase E cut back from four ACs to
  one, and the reason is the pattern rather than any single finding.** Blocking counts across the
  three attempts at this amendment: **5, 8, 11** — rising, and every round's defects sat in the
  previous round's *replacement* rather than in the original text. That is the same shape as this
  spec's rounds 1-4, which the round-7 log records as broken only by an empirical check rather than
  more review. The correct response is to stop amending, not to attempt a fourth.
  **The finding that settled it: AC 36 reintroduced AC 35's defect verbatim.** AC 35 was withdrawn
  because `hasNew` updates only on a 120-second probe tick, so treating it as a live signal made the
  primary control dead for two minutes. AC 36 then specified failure as "rendered on mount" — and
  the probe's FIRST tick is also at t+120s, with no mount-time channel and no outcome in the SSR
  bootstrap. "Appears on next open" meant "two minutes after next open, if the reader stays open".
  The author applied the tick arithmetic to AC 35 and not to its own replacement.
  **Second finding worth keeping:** AC 34's table specified failure as "status element present",
  but that element is the `sr-only` live region the same day's work moved it to — the visible
  channel is the button label. Failure would have rendered **invisibly to sighted users**, and both
  gates would have stayed green, because both sample it by presence rather than visibility. AC 34
  now names the label as the render and keeps `sr-only` as the announcement.
  **Also corrected:** the "Nothing new" discriminator is `arrived` (ids not already on screen), not
  list length, or a full list with no arrivals would report "0 new items"; a **superseded** read now
  renders nothing rather than claiming "Nothing new" about a discarded response for a scope the user
  may have left; a dot with an empty read is recorded as EXPECTED (two documented paths produce it)
  rather than a contradiction; and partial failure's bound is stated honestly — it is per-tap and
  clears on the next tap, and nothing bounds its recurrence, where the previous draft wrongly
  credited AC 36's acknowledgement rule with bounding it.
  **What was deferred, and why it is a deferral rather than a drop:** delivery-until-acknowledged
  (old AC 36) and the sidebar per-feed control's feedback (old AC 37) are features with unanswered
  design questions — a mount-time delivery channel that does not exist, multi-tab/multi-device and
  staleness semantics, and a per-feed re-read that reinstates content moving under the reader, which
  S1 forbids and the 2026-07-27 cut removed with viewport anchoring. They were dragging a two-line
  correction down with them. The per-feed control staying silent on success is recorded in AC 34 as
  a known accepted gap.
  **Status stays `in-review`. This cut is UNREVIEWED**, and given three consecutive rounds found
  defects in the replacement, that caveat is load-bearing rather than boilerplate: run
  `/eng:review-spec` before any Phase E planning, and treat a fourth failure as evidence the
  remaining change belongs in its own spec rather than in this one.
- 2026-07-31 — changes requested — 7 blocking / 11 advisory (round 8, Opus, independent review of
  the one-AC cut). **Factually the strongest of the four amendment attempts**: all eleven code
  citations in the new material opened and verified true (two line numbers drifted without
  falsifying their claims), the 90s/100s/120s/~210s timing arithmetic confirmed exactly as the
  spec states it, the gate-invalidation list accurate and complete against an independent grep
  (the "six gates" count exact; no un-named gate is red by AC 34), and the withdrawn no-op rule
  has not leaked back in any form. **And the defects again sit in the newest writing.** B1-B3
  cluster on one clause: the wait-ceiling bullet requires an in-session late-failure delivery
  whose only possible channel is the ~210s steady probe AC 19's own amendment declares
  unreachable, and which AC 6's unchanged "when a kick is outstanding" qualifier does not supply —
  the author applied the tick arithmetic to the fallback being deleted and not to the requirement
  being added, the same shape as the finding that killed AC 36. B4-B7 are the state table failing
  its own exhaustiveness claim: an unbudgeted failure latency, a shipped label state
  (`'Could not start a refresh'`) with no row, overlapping rows that disagree on the Toast column
  during the ~3s a read's toast and an outstanding kick coexist, and an unqualified "the button
  label" in a UI that ships two Refresh controls. Full findings under "Round 8 blocking findings"
  in Open questions. Advisories worth naming: the vacancy paragraph reserves 32/33/**35** but the
  list renders only 32 and 33, so 35 is unreserved — the exact rot the paragraph exists to
  prevent; a persistent failure label permanently replaces the primary control's accessible name
  with a non-actionable status string (WCAG 4.1.2/2.5.3) and AC 34's verify has no a11y assertion
  for it; the reachable `failed`+`hasNew` combination has no row; and AC 31 is not re-scoped, so
  nothing says whether the walkthrough re-runs against Phase E. **The reviewer's verdict on the
  standing instruction above: this IS the fourth failure (5, 8, 11, 7), all seven findings are
  closable inside the one-AC scope, but the B1-B3 cluster is the ceiling/late-delivery clause
  pressing against the deferred delivery-until-acknowledged spec — the evidence threshold the
  previous entry named.** Resolution is Nick's; status stays `in-review`.
- 2026-07-31 — round 8 findings applied, **the spec's own standing instruction followed rather
  than a fifth amendment attempted.** B1-B3 were one clause and it is **cut**: the wait-ceiling
  bullet demanded a late-failure delivery with no channel (no probe between ~90s and ~210s, and
  the ceiling nulls the only key an outcome is consumed by at 100s), so it now sits in the
  Deferred block beside delivery-until-acknowledged, which is the same problem differing only in
  whether the reader is open. The bound that replaces it is stated rather than implied: a `failed`
  outcome renders only when observed while AC 8's acceleration window is live, and a job taking
  longer than ~90s to fail is silent in that session. That also closes B3 — AC 6 is unchanged and
  now consistent, since an outcome is only consumed while a kick is outstanding, exactly when
  AC 6 carries the field.
  **B4-B7 are closed inside AC 34.** AC 19's 5-second budget survives **scoped to failure inside
  the acceleration window**, giving the rebuilt `gate-kick-outcome-latency` a number to measure
  (it previously read "does not survive intact" against an order to rebuild the gate, which is a
  hole). The enqueue failure `'Could not start a refresh'` (`reader.tsx:1067`, `:1077`) gains a
  row, having been the one shipped, reachable label state the "exhaustive" table omitted. The
  table is **split into two axes** — the read owns the spinner and toast, the kick owns the label
  and the live region — because the kick is enqueued after the read's `finally` while the read's
  3-second toast is still up, so a single flat table made two rows true at once and prescribed
  different renders; a tap clearing any standing failure label (`reader.tsx:1056`) is what keeps
  the axes from both claiming the label. And "the button label" is qualified as the **toolbar
  scope-Refresh control**, with the per-feed control's failure rendering there named as a known
  placement gap (on mobile it sits behind the open sidebar) and deferred with that control's
  success feedback, which is blocked on the same unsolved problem.
  **Advisories applied:** AC 35 is now reserved in the LIST, not only in prose (A5 — the exact rot
  that paragraph exists to prevent); the two drifted citations are corrected to `:1016` and `:828`
  (A1/A2); the spinner (`:3235`) and `KICK_STATUS_VISIBLE_MS` (`:171`, effect `:749-753`) are
  cited (A3/A4); the reachable `failed`+`hasNew` accessible name is stated and accepted (A6); the
  verify line gains an accessible-name assertion for the label change (A7); In scope and Out of
  scope carry Phase E's additions and its three deferrals (A8); AC 27 records that its named list
  is dated evidence and six gates short, with the contract restated as the grep (A9); S3's
  rationale distinguishes the READ's self-announcing completion from the kick's, which surfaces
  through the dot (A10); and AC 31 is re-scoped to give Phase E its own walkthrough pass, since
  Phase E exists because of that walkthrough and its changes have never been seen (A11).
  The gate block also absorbs round 8's verification: no un-named gate is red, and the six
  re-grepped gates are enumerated. *(One claim in this entry — that `gate-mark-all` survives —
  was disproved by round 9 and is corrected there and in AC 34.)*
- 2026-07-31 — changes requested — 3 blocking / 8 advisory (round 9, Opus, re-review of the
  round-8 fixes). **Blocking counts across the Phase E attempts: 5, 8, 11, 7, 3 — converging for
  the first time**, and the reviewer confirmed the round-8 work as factually sound where it
  mattered most: the 90/100/120/~210s arithmetic is exact, the B1-B3 cut is a **genuine deferral
  with a stated accepted bound** rather than an invariant weakened into unfalsifiability, S3 still
  traces to an AC that can fail, the six-gate count is exact by independent grep, and neither
  withdrawn idea has leaked back. **All three blocking findings sat in the round-8 replacement
  text**, the documented failure mode, and all three are recorded under "Round 9 blocking
  findings" and applied.
  **B1 is the load-bearing one and it is a factual disproof of this document's own words.** Round
  8 recorded `gate-mark-all` as surviving "verified rather than assumed" — and that verification
  had not been run. Its second tap lands inside the first tap's 60-second feed claim, so it
  aggregates `all-throttled`, not `failed`, and AC 34 renders it invisible. The gate is
  invalidated and its stale-outcome identity check needs re-deriving, most likely via
  `releaseFeedClaim`. The standing lesson is now written into AC 34's gate block: only whoever
  opened the gate and followed its fixture through the code path may write "verified".
  **B2 and B3 are the two-axis split reproducing, on the axis it created, the exact defects it was
  written to close** — the read axis was missing the rejected-read row (B5's defect, relocated),
  and the sentence connecting the axes cited `reader.tsx:1056` for a clear that happens after the
  read rather than at the start of the tap, with a verify that could not fail either reading. Both
  closed: the row is added with the unchanged "a rejected read still enqueues" fact, and the clear
  is specified at tap start and pinned by a mutant.
  **Advisories applied:** two more drifted citations corrected (`:172`, `:3228`); the persistence
  rule is stated once and explicitly governs both failure labels; the dot is moved off the kick
  axis's Label column, where it had quietly made the column a function of both axes; the
  accessible name is required to retain "Refresh" so voice control keeps working, with the
  treatment left to create-plan and flagged for the Phase E walkthrough; S3 is rewritten to carry
  its own bound rather than an absolute it cannot keep; In scope names the two shipped-code
  changes AC 34 requires in gated code (deleting the merged `'Checking…'` label, narrowing the
  live region to failure only); AC 19 gains its own Verify line; and the mutant set grows from two
  to four, covering the enqueue-failure persistence and the label-clear timing, which were the two
  additions most likely to be mis-implemented and were resting on AC 30's weaker
  "accounted for" clause.
- 2026-07-31 — changes requested — 1 blocking / 7 advisory (round 10, Opus, re-review of the
  round-9 fixes). **Blocking counts across the Phase E attempts: 5, 8, 11, 7, 3, 1.** The
  reviewer verified round 9's highest-risk claim — the `gate-mark-all` invalidation — as **true in
  every link of the chain**, including the direction that would have been the inverted defect (the
  gate really is green today, and really does go red under AC 34), and confirmed independently
  that no other gate is red, that the six-gate count is exact, that a rejected read really does
  still enqueue, that S3 traces both ways with AC 19 now independently falsifiable, and that
  neither withdrawn idea has returned.
  **The one blocking finding was, again, in the replacement text, and in the most on-the-nose way
  yet: round 9's B3 fix relocated its own defect onto the path AC 34 names two paragraphs
  earlier.** The clear was specified in terms of a read while the sidebar per-feed control reaches
  `kickRefresh` with no read at all, leaving it no clear site and making a state the AC's own
  table forbids reachable. Closed in one sentence: the clear belongs to the TAP, not the read, in
  both controls, with mutant (4) rephrased accordingly.
  **Advisories applied:** In scope's Phase E list was incomplete and read as exhaustive — it now
  names the spinner dropping `awaitingKick` and the auto-clear effect losing its last consumer;
  `gate-mark-all`'s FIRST-tap survival is pinned to `data-outcome` plus text, since a narrowing
  would red it too; mutant (4) gains a discriminating window, because under the mutant the toolbar
  label reverts inside AC 11's sub-second read budget and a Playwright poll would miss it (the
  per-feed control needs no such trick, having no read); four more citations corrected (`:1007-1013`,
  the `try`/`finally` span `:1014`-`:1029`, the fixture feed at `:66` not `:77`, the subscription
  POST at `:106` not `:104`); **`releaseFeedClaim` is replaced as the named re-derivation** by a
  direct Mongo delete of `feedFetchClaims`, since it is a TypeScript export a `.mjs` gate cannot
  reach and `gate-kick-outcome-latency.mjs:167` is the working precedent; six stale in-code
  comments documenting the deleted rendering are named for correction in the same commit; and the
  now-unreachable `pending` branch and single-valued `data-outcome` are stated so the plan retires
  them rather than carrying them.
- 2026-07-31 — changes requested — 2 blocking / 6 advisory (round 11, Opus, re-review of the
  round-10 fixes). **Blocking counts across the Phase E attempts: 5, 8, 11, 7, 3, 1, 2** — the
  first tick upward since the cut-back. The reviewer verified the whole document independently:
  every round-10 citation correction true, all six named stale comments genuinely present and
  falsified, the gate-invalidation claim and the eight-gates-tap-`refresh-scope` count exact,
  `refreshLimit` confirmed absent from the kick path (so the claim really is the second tap's only
  throttle), story↔AC complete both directions, no scope creep, and neither withdrawn idea
  returned. The frame walk over the clear rule came back clean for every combination except one
  overlap, recorded below.
  **What matters more than the count: both findings were defects in a GATE MECHANISM this spec had
  prescribed, not in the product contract** — and they are the third and fourth such in a row.
  Round 9 named `releaseFeedClaim`; round 10 replaced it with a `feedFetchClaims` delete; round 11
  showed that delete makes `gate-mark-all`'s identity assertion textually vacuous, because AC 34
  removes every rendered outcome string but the failure one, so both taps become indistinguishable
  by the only signal the assertion reads — deleting the coverage the AC declares load-bearing while
  keeping the gate green. And mutant (4) could not fail for the per-feed control at the site named,
  since `setKickStatus(null)` already precedes `kickRefresh`'s first `await`.
  **The response is an altitude correction rather than a third mechanism.** PIPELINE.md puts HOW in
  `/eng:review-plan`, just-in-time with the code in front of it, and this spec had drifted into
  prescribing gate internals — which is exactly what generated the last three rounds. AC 34 now
  states the CONTRACT the re-derivation must satisfy (the second tap must be distinguishable from a
  leftover by something other than rendered text, which is a real and newly-created constraint),
  offers candidates, and hands the choice to the plan. Mutant (4) is likewise sited by requirement
  per control, with the per-feed window named as the harder one.
  **Advisories applied:** the one reachable two-kicks-alive overlap (a first kick's `failed`
  arriving while a second's POST is in flight) is stated and resolved by precedence — failure wins,
  which the In-scope edit delivers by construction once the merged `'Checking…'` ternary is gone;
  four more stale in-code comments named (`reader.tsx:169-171`, `:507-512`, `:557-570`,
  `:1017-1021`); In scope gains the outcome-consuming effect at `:529` plus the now-dead
  `KICK_STATUS_VISIBLE_MS` and `awaitingKick`, with a standing instruction to re-grep rather than
  trust the list, since two rounds running found it short while it read as complete; AC 20's two
  code citations are corrected to `:998-1042` and `:797-799` (Phase 3 moved both after round 9
  fixed them); and AC 28 is recorded as ALREADY SATISFIED with its stale `:58` citation dropped.
- 2026-07-31 — **APPROVED** — 0 blocking / 6 advisory (round 12, Opus, confirmation pass on the
  round-11 altitude correction, with the rubric explicitly calibrated so a deferred MECHANISM is
  advisory and only a broken CONTRACT is blocking — the miscalibration that had been generating
  rounds).
  **The altitude correction is what closed this.** The reviewer confirmed the `gate-mark-all`
  constraint is precisely stated, genuinely NEW (AC 34 deleting every rendered outcome string but
  the failure one really does make the existing text assertion vacuous), and satisfiable —
  specifically by candidate (a), which needs no app change because **AC 34's own tap-start clear
  creates the absence signal** by unmounting the failure-only live region. That internal coherence
  was checked rather than assumed, which is the difference between a real deferral and a hole
  dressed as one. Mutant (4)'s per-control siting verified down to the `onSelect` handler, and the
  "no code change on the per-feed path" corollary holds against every other clause in the AC.
  "Failure wins" resolves the one reachable two-kicks-alive overlap in **both** channels by
  construction, since the narrowed `sr-only` condition is the same predicate as the label's.
  **Blocking counts across the Phase E attempts: 5, 8, 11, 7, 3, 1, 2, 0.** Every code and gate
  citation opened this round said what the spec claims — the **fourth consecutive round with no
  factual claim disproved**. The reviewer's own reading, recorded because it is the distinction
  that matters: this "reads as the amendment actually landing rather than the review running out
  of things to say."
  **Six advisories folded in:** the illustrated accessible name now includes "Refresh", which a
  gate written to the old illustration would have failed a compliant implementation over; the two
  `gate-mark-all` candidates are marked as unequal, with (b) flagged as needing a `data-job-id`
  the DOM does not carry and In scope does not list; two more falsified comments in `scripts/`
  (`gate-kick-refresh.mjs:305`, `gate-refresh.mjs:227`) join a list that had been silently scoped
  to `src/`; the "all their uses" claim is restated as the verified fact (both symbols confined to
  `reader.tsx`); the double-clear frame — a first kick's failure wiped by a second tap's enqueue
  clear — is named as a deliberate acceptance for review-plan rather than a surprise; and three
  stale citations in already-shipped ACs are re-derived (AC 8's outbox interval to `:1616-1621`,
  AC 21's `loaderDeps` to `:101`, AC 21's navigate reference dropped as relocated).
  **The five original design questions remain deferred to `/eng:review-plan`**, unchanged and with
  their evidence; Phase E adds one more of the same kind (the `gate-mark-all` re-derivation
  mechanism). A phase plan that does not answer its own question is still not ready to implement.
  **Next: `/eng:create-plan` for Phase E.** Phase 5 remains mid-flight and independent — it owns
  AC 27/28/30/31, Phase E owns AC 34 plus AC 19's re-closure.
- 2026-08-01 — **scope change from the Phase E attended walkthrough; status returned to
  `in-review`. The walkthrough REJECTED the built Phase E's failure rendering** — phase 6 is
  implemented, gated, mutation-proven, and marked do-not-merge on its branch. Nick, on mobile:
  the read's "Nothing new" is right *("good")*; the failure persisting in the button label until
  the next tap is wrong — *"I'd rather the 'could not reach some feeds' be temporary instead of
  taking over the button forever. that should be a warning icon next to the dead feed, no?"* and
  *"it looks broken as it is, so we should not ship it like this."*
  **This is the second scope change produced by an attended walkthrough on this AC family**, and
  like the first it falsified a premise no review round could have — every one of rounds 8-12
  reviewed the persistence clause and none flagged it, because the question was about how the
  built thing FEELS in hand, not about the text. The walkthrough gate keeps earning its place as
  necessary where scripted gates are only ever sufficient-for-behaviour.
  **The rejection dissolves the persistence rationale rather than contradicting it.** Persistence
  existed because the button was the only actionable failure signal and 4 seconds is a poor
  window for the only one (AC 34's own words). Moving the durable signal to the feed row answers
  that argument at its root — and bounds the recurrence this spec had recorded as unbounded and
  accepted ("a permanently unreachable feed will say so every time").
  **Amended:** the Decisions list and S8 (new story); AC 34's persistence clause becomes bounded
  transience (floor 2s / ceiling 10s, wall-clock-gated both directions, mutant 3 re-aimed at both
  bounds so "transient" cannot be implemented as one frame); the tap-clear rule survives intact;
  **AC 38 / Phase F added** — the per-feed health mark, threshold `consecutiveFailures >= 2`
  (verified 2026-08-01: the poller resets to 0 on success and increments on error,
  `pollFeeds.ts:195`, scheduled path only), rendered on the sidebar row AND in Manage feeds
  (load-bearing second surface: a feed drained to zero unread has no sidebar row), SSR-seeded like
  dots, a11y mirroring AC 26, no new access-matrix rows (stated as a decision — no user-writable
  surface). **Coupling is explicit:** the amended AC 34 may not ship without AC 38, because
  removing persistence before the mark exists leaves a build with no durable failure signal —
  the two-halves-of-one-design rule from this AC's own first amendment review, applied to itself.
  **Named as invalidated:** `gate-kick-failure`'s two persistence assertions (become the
  floor/ceiling pair) and `gate-mark-all`'s phase-6 comment claiming the transience race "is
  gone"; `gate-kick-quiet`, `gate-read-answers` and the rebuilt `gate-kick-outcome-latency` are
  unaffected (the 5s budget measures appearance, not lingering — AC 19 untouched).
  **Rejected alternative recorded in Out of scope:** a kick-written health field (immediacy the
  interaction already has, two sources of health truth, and it walks the bookkeeping-split line).
  Design question 6 added (which response carries the mark — same shape as question 4 for dots).
  **This revision is UNREVIEWED**; `/eng:review-spec` next, then `/eng:create-plan` for Phase F.
- 2026-08-01 — changes requested — 5 blocking / 7 advisory (round 13, Opus, first review of the
  walkthrough amendment). **All five blocking findings sat in the newest text, on pattern — and
  the reviewer's verification list confirmed every individual code citation TRUE while the
  contract built on them was wrong**, which is this document's most repeatable lesson stated once
  more: accurate facts do not compose into a sound requirement by themselves.
  **B1 is the instructive one:** the mark's threshold was justified by "~30 minutes", computed
  from the CRON cadence (15 min) when the FEED's cadence is hourly-doubled-capped-daily — off by
  ~6×, and the recovery direction (a healed feed wearing the mark 4-24h with no user recourse) was
  entirely silent. The consequence AC 38 declared "stated and accepted" had been accepted at the
  wrong order of magnitude. Both timescales now stated honestly; threshold kept at 2 with the
  corrected rationale (the mark is the durable signal — the tap's message covers the minutes, the
  mark covers the days); the Phase F attended pass is where Nick vetoes it if 3-hours-to-appear
  grates.
  **B2** closed a one-word back door (`lastStatus` is kick-written; the mark keys on
  `consecutiveFailures` alone). **B3** split delivery per surface after the SSR rule proved
  unsatisfiable for a panel that is client-fetched by construction — the fix was scoping, since
  the panel's existing `depth=2` fetch already carries the counter. **B4** is the dangerous
  class: three clear-timing assertions go VACUOUS under transience (they pass either way), so the
  gate list now names the vacuous direction separately from the red one, and AC 34 carries the
  sequencing constraint that keeps mutant (4) executable. **B5** qualified the two table rows
  that still asserted persistence.
  **Advisories applied:** the tap-outranks-the-floor rule moved into the clause; ACs 36/37
  rendered as list entries rather than prose-reserved (round 8 A5's rot, recurring); citation
  ranges corrected to the whole `SummaryFeed` type; AC 30's specific-mutant sentence now names
  AC 38; **no folder rollup, decided rather than omitted** (a mark on a closed folder reads as
  the folder being broken; Manage feeds is the canonical complete surface); and the Phase F
  attended pass gains its two levers for producing and clearing the mark in dev, where nothing
  drives the poller.
  **This revision is itself UNREVIEWED**; re-run `/eng:review-spec`.
- 2026-08-01 — changes requested — 2 blocking / 5 advisory (round 14, Opus, re-review of the
  round-13 fixes). **The reviewer verified every round-13 correction positively** — the poller
  arithmetic exact against `pollFeeds.ts` with no add-time override, `consecutiveFailures` the
  sole mark source, the Manage-feeds delivery split satisfiable end to end through the panel's
  existing `depth=2` fetch with subscriber read access and no field-level guard — and found both
  defects in round-13 replacement text.
  **B-2 is the one to remember: the "goes VACUOUS" list, added to fix an unexecuted verification
  claim, was itself an unexecuted verification claim.** Two of its three entries sample inside
  the 2-second floor the same amendment guarantees, so they remain discriminating; only the case
  behind a deliberate 6-second sleep is truly vacuous. The reviewer measured the gates' actual
  sample timing instead of reading the prose, which is the entire difference. Corrected, with
  the sequencing constraint kept as the general rule.
  **B-1** was the round-13 B5 class surviving in prose three bullets from the table it fixed —
  the partial-failure bullet still said "clears on the next tap, recurrence unbounded".
  Re-qualified against the window and AC 38's mark.
  **Advisories applied:** Out of scope's "binary and current" caught up with AC 38's own
  staleness correction; design question 6 stopped saying "the two fields" (the last surviving
  `lastStatus` back door, in mechanism prose); the walkthrough's clear lever gained the
  `nextDueAt` backdate without which the `/run` hit is a silent no-op that would read as a
  broken clear; AC 34's pre-phase-6 line citations annotated with their current homes; and the
  two-kicks-alive overlap's "durable" corrected to the window's ceiling.
  **This revision is UNREVIEWED**; re-run `/eng:review-spec`. Blocking counts on this
  amendment: 5, 2.
- 2026-08-01 — **APPROVED** — 0 blocking / 5 advisory (round 15, Opus, confirmation pass on the
  round-14 fixes). **The verdict's phrase, kept because it is the standard the last three rounds
  were fought over: "the round-14 fixes land, and they land on evidence rather than on prose."**
  All five re-pinned `reader.tsx` citations exact; the corrected vacuity list survived
  independent re-measurement of both gates' actual sample offsets (case 3 ≈ +6.7s, case 5 ≈
  +0.9s, `clearedDuringTap` ≈ +0.85s against the 2s floor); the `nextDueAt` backdate plus
  `feedFetchClaims` clear traced end to end through the due-query, the claim boundary and
  `ensurePollJobQueued` as genuinely what turns the `/run` hit into a real clear; the
  `lastStatus` back door closed in all three surviving mentions; story↔AC complete both ways;
  the coupling stated identically in five places; no withdrawn idea re-entered.
  **Blocking counts on this amendment: 5, 2, 0.** Rounds 13-15 repeated the document's standing
  lesson in miniature — every blocking finding sat in the newest text, and the decisive reviewer
  behaviour was measuring (gate sample offsets, poller arithmetic) rather than reading.
  **Advisories folded:** case 3's vacuity qualified as conditional-on-the-default where the
  other two survivals are contract-guaranteed by the floor; design question 2 marked SETTLED
  (phase 3 shipped the heartbeat — `RECLAIMABLE_TASK_SLUGS` now carries `scopeRefresh`); the
  round-14 citation note now says plainly that its remap is partial and why that is the point;
  three range nits fixed. In-scope's discharged-in-place persistence phrase left as round 15
  judged it: named, not silently standing.
  **Next: `/eng:create-plan` for Phase F** (the plan owns design question 6's mechanism and the
  mark's treatment; the phase ships AC 38 together with AC 34's amended transience, and phase 6's
  branch stays do-not-merge until Phase F lands). Phase 5's outstanding steps still follow
  Phase F per the cross-phase ordering in the phase-6 plan.
- 2026-08-02 — **reopened by a second walkthrough** — amendment authored, awaiting review.
  Phase 7 shipped AC 38's mark and AC 34's label-based transience; Nick saw both running and
  gave two verdicts. On the mark: *"the warning icon is good"* — unchanged, and steps 2-3 stand
  as shipped. On the message: *"maybe the button isn't the place for that. we could do a warning
  toast instead"*, and *"it should persist to the feed page"*.
  **Two amendments, both material, which is why this is a spec change and not an edit.**
  (1) AC 34's failure moves OFF the button label and into a **warning toast**; the label becomes a
  pure constant. The transience band (≥2s, ≤10s, 4s default) survives intact, retargeted from the
  label to the toast, as does the tap-outranks-the-timer rule. Two alternatives were put to Nick
  and both were rejected: one combined toast (it would hold the read's answer behind the kick's
  round trip — the coupling phase 6 removed) and suppressing the read's answer on failure.
  (2) AC 38 gains a **third surface**: the main pane, while that feed is the current scope. This
  is new UI — selecting a feed today only filters the list, and `scopeLabel()` is defined but
  never rendered — so the AC states the requirement and the plan owns the shape. Folder and `All`
  scopes show nothing, consistent with the existing no-rollup decision.
  **Two consequences recorded rather than left to be discovered.** The kick was forbidden a toast
  because `gate-refresh-read` times AC 11 by selecting the FIRST `[data-sonner-toast]`; a second
  toast makes that selector unsafe, so the read's toast must carry a marker, the gate must select
  on it, and re-running it green is a required output of this work. And the label-based
  transience shipped in phase 7 step 1 is **superseded, not extended** — its findings survive
  (the band, the tap rule, the overlap case forbidding a `refreshing` guard, the sample-margin
  discipline), its implementation does not.
  **Open for the reviewer:** whether the `sr-only` live region survives beside sonner's own
  `aria-live` or is deliberately removed; the AC states the announcement must hold either way and
  leaves the determination to the plan, which may be too loose to be verifiable as written.
- 2026-08-02 — changes requested — **12 blocking / 7 advisory**, all applied. The amendment
  changed two rules and left the machinery that enforces them asserting the old ones — this
  document's most-repeated defect, caught in review rather than shipped, but caught in the newest
  text yet again.
  **The pattern, stated plainly:** eight of the twelve were the same failure. AC 34's Verify
  clause still gated the label (B1); AC 19's Verify and closure still gated the label (B2);
  `gate-kick-quiet`'s label assertions go VACUOUS and no invalidation list had been written for
  this amendment at all (B3); four prose sites still asserted the label render beside the table
  that replaced it (B5); In-scope's Phase E bullet still shipped the label, and its own 2026-08-01
  correction was now wrong too (B6); no stale in-code comment was named, in an AC that maintains a
  dedicated list of them (B11).
  **Four were genuine design gaps, and all four are now settled in the spec rather than deferred
  to the plan:** the `sr-only` live region STAYS — the first draft left removal open, which
  contradicted this AC's own pin and would have red-ed a gate block the same amendment listed as
  merely needing re-verification (B4); "warning-styled" was unenforceable because `sonner.tsx`
  flattens per-type styling, so the warning is now defined as its icon in `--warning-strong` under
  a 3:1 rule against `--background`, measured at 5.76:1 light and 8.81:1 dark (B7); the ≤10s
  ceiling is unenforceable on sonner's own timer, which pauses on hover and on a hidden document,
  so the ceiling now binds **absent user interaction** — parallel to "the tap outranks the floor" —
  and the gate is forbidden from hovering (B8); the toast and the live region were two clocks, and
  the toast now owns the single one, with the region cleared from its dismissal callbacks (B9).
  **Two were accounting errors in my own record of the rework:** `gate-kick-outcome-latency` goes
  RED and was unlisted while the spec still claimed it unaffected — it is the one gate this
  amendment hard-breaks, and AC 19's closure is void until it is rebuilt (B2); and the claim that
  "the mark work stands untouched" was wrong, since step 3 gains a third surface and two of its own
  comments (B10). Repeat failures could stack toasts, undefined until now (B12).
  **Advisories folded:** the gate-selector rationale was wrong in the direction that matters —
  sonner appends, so the same-tap misread cannot occur and the real exposure is a leftover warning
  (A1) — **⚠ THAT CLAIM IS FALSE AND WAS OVERTURNED BY ROUND 2 BELOW: sonner PREPENDS. Left in
  place as the record of what round 1 said, annotated so no one reads it as fact**; all nine positional toast consumers re-grepped and named rather than one (A2); the main
  pane's two staleness bounds stated (A3, A6); round 8 B7's mobile-placement deferral is largely
  CLOSED by the move to a toast, so the walkthrough must hand Nick the remaining gap and not the
  old one (A4); the warning names no scope, accepted and recorded (A5); case 6 restored to the
  rebuild list, and it is the case the hover-pause exception most threatens (A7).
  **Next: re-review.**
- 2026-08-02 — changes requested — **6 blocking / 7 advisory**, all applied. Round 2 reviewed
  round 1's FIXES rather than the original text, which is where this document's remaining bugs
  have always been, and it earned that framing immediately.
  **The finding that matters most is a correction of a correction.** Round 1 told me sonner
  APPENDS, so a kick toast lands behind whatever a positional gate selector is looking at and
  "none breaks today". I wrote that into the spec. Round 2 read `sonner/dist/index.mjs` and found
  the new-toast branch returns `[toast, ...toasts]` — sonner **PREPENDS**, so the newest toast is
  FIRST in the DOM and the exposure is wider, not narrower. Confirmed independently at the source
  before applying. `gate-refresh-read` breaks its measurement loop on the first non-`loading`
  toast, so an in-front warning ends the loop early and reports a falsely FAST AC 11 time — the
  precise defect the old no-toast rule existed to prevent, reachable by a different route than
  either round described. **A reviewer's factual claim is not evidence; the source is.** Round 1's
  claim was taken on trust and propagated, and the standing rule against doing that is the only
  reason it was caught.
  **The other five were mine, and four are the same repeat:** a fifth prose site still called the
  label "a pure function of the kick axis", four lines below the table that made it a constant, in
  a paragraph round 1 had already edited (B2); Out of scope shipped the label twice and its hoisted
  summary now instructed the opposite of the clause it hoists — including a deferral the toast
  actually CLOSED (B3) **— ⚠ B3'S FIX WAS REPORTED HERE AS APPLIED AND WAS NOT. See round 3 B1:
  the edit script printed success for it and then aborted on a later anchor before writing, so
  nothing reached disk while this entry claimed it had. Corrected in round 3.**; the mutant block said "Four" while listing six (B5); and mutant (5) pointed
  at a "warning-styling assertion" that did not exist, making it unfalsifiable under AC 30, on top
  of a premise round 2 disproved by reading the component — `sonner.tsx` passes distinct per-type
  GLYPHS, so a typed toast is not visually identical to a success toast; what is flattened is the
  COLOUR (B4). The warning styling now has a real Verify clause.
  **One was a genuine defect in a rule round 1 introduced (B6).** The single-id update rule
  collides with the readability floor on coarse pointers: `touchAutoDismiss` short-circuits
  re-arming when the content key is unchanged, so a second identical failure on one id is
  dismissed on the FIRST toast's deadline — **1.0s after appearing, under the 2s floor**, on the
  iPhone that the walkthrough requires. The band now explicitly restarts on update, measured from
  the latest appearance, and re-arming the coarse-pointer net is a stated requirement with its own
  check, because a desktop gate cannot see it.
  **Advisories folded:** the positional-consumer count was wrong in the enumeration whose purpose
  is exhaustiveness (13 sites across 7 gates, not 9 across 6) and omitted the three
  wait-until-no-toast sites that prepending makes the dangerous ones (A1, A2); `gate-kick-quiet`
  keeps three surviving assertions, not one (A3); "dismissible" means the existing swipe and no
  close button is added, so the gate must drag (A4); Manage feeds' background named, since the rule
  says "each surface" (A5); two failure toasts from one tap accepted and argued (A6); the live
  region is view-scoped, so "announced" is satisfied by the toast on the other views (A7).
  **Verified clean by round 2, recorded because they were measured rather than assumed:** the three
  contrast figures are exact (5.76:1 / 8.81:1 / 2.86:1); sonner's pause conditions and the ceiling
  exception are correctly grounded; `gate-kick-outcome-latency` genuinely goes red; all six
  `gate-kick-failure` cases genuinely key on `visibleLabel()`; `gate-kick-quiet`'s vacuous set is
  exactly as listed; re-raising a dismissed fixed id works; and a toast is not behind the mobile
  sidebar (`z-index: 999999999`).
  **Next: re-review.**
- 2026-08-02 — changes requested — **5 blocking / 7 advisory**, all applied AND VERIFIED ON DISK.
  **The first finding is about the review process itself, not the spec.** Round 3 opened by
  checking `git diff` and finding that round 2's Out-of-scope fix had never been written: the edit
  script printed success for it, then aborted on a later anchor mismatch before its single
  end-of-script write, so two correct edits evaporated while the review log recorded them as
  applied. **A tool that reports success is not evidence the change landed** — the same class of
  error as trusting round 1's sonner claim, one layer down. Every edit in round 3 writes
  independently and was re-grepped on disk afterwards, and round 2's entry above is annotated
  rather than quietly repaired.
  **Two more sites still asserted the label render**, bringing the total across three rounds to
  seven: Out of scope twice (B1, the lost fix), and AC 38's own justification for its accepted lag
  (B2) — which three rounds of greps missed because it wraps across `the`/`button`.
  **Three were real defects in round 2's own additions.** The "single-id rule" was referenced by
  three clauses and defined by none, while this AC carries TWO failure texts and the tap-clear rule
  says `toast.dismiss(<the id>)`, singular — now stated: one id for the kick's whole warning
  channel, an enqueue failure replaces a standing job failure, the read's toasts are never on it
  (B3). One of the two remedies round 2 prescribed for the coarse-pointer re-arm is **broken at the
  source**: `dismiss` does not remove the toast from the store and the Toaster holds it for 200ms,
  so a re-raise inside that window merges over `delete: true` and never renders — reachable,
  because AC 13 budgets the enqueue under 200ms (B4). And the one defect round 2 found had **no
  check anywhere** — not in Verify, not among the mutants — so it could have shipped green; it now
  has both, plus mutant (7), since a desktop-only gate cannot see it (B5).
  **Advisories folded:** the measured short-circuit cited the wrong file, in the clause whose point
  is that it was measured (A1); `gate-refresh-read` was missing from the invalidation enumeration
  and needed a third category, "passes while measuring the wrong thing" (A2); the
  never-seen-by-Nick claim is now false twice over (A3); the falsified-artifact list was scoped to
  `src/` and `scripts/` and missed the phase-7 plan, which still hands Nick a gap the toast closes
  (A4); citation drift in the vacuity list (A5); both Undo locators named rather than one (A6); the
  2026-08-01 "unaffected" claim scoped to its own amendment (A7).
  **Next: re-review.**
- 2026-08-02 — changes requested — **9 blocking / 5 advisory**, all applied and re-grepped on disk.
  **I am stopping the review loop here, and the counts are the reason.** Blocking findings across
  this amendment ran 12, 6, 5, **9** — it stopped converging and went back up. More telling is what
  round 4 found: of its nine, three change what gets BUILT (B4, B5, B7) and six are the spec's own
  bookkeeping — a count stale after a previous round added an item to the list it counts, an
  unscoped all-clear, an eighth prose site, citation drift, a mutant rationale carrying a premise a
  previous round had already disproved elsewhere. That is the documented signal that the review is
  now improving the HARNESS rather than the deliverable, and the standing lesson from this project
  is to stop there rather than keep buying rounds.
  **The three that change the build.** A tap dismisses the standing warning and AC 13 budgets the
  enqueue under 200ms, so a tap taken while a warning stands whose enqueue then fails renders
  NOTHING — sonner keeps the dismissed toast for `TIME_BEFORE_UNMOUNT = 200ms` and merges over
  `delete: true`. It now has a requirement, a Verify clause and mutant (8), and the "use a distinct
  id" escape hatch is deleted because the single-id rule forbids it (B4). "Re-run `gate-refresh-read`
  green" is not a check at all: its own fixtures never resolve, so warnings fly during its run, and
  without the marker fix a warning standing at t0 ends its loop at ~0ms — green and wrong. It now
  requires a discriminating in-page assertion plus a mutant (B5). And two gates were missing from
  the invalidation list, one of which this AC's own prose says a stray warning "breaks outright"
  (B2).
  **One is a decision for Nick and the spec deliberately does not answer it (B7).** The Constraints
  design-checkpoint bullet says this work "is chrome … not reshaped UI, so the Claude Design pass is
  skipped". AC 38's third surface says the opposite in terms: "This is new UI, not a new binding …
  there is no per-feed header in the main pane to hang a mark on". PIPELINE.md requires a Claude
  Design pass with sign-off BEFORE the plan is written for new UI. **The plan may not be written for
  the main-pane surface until Nick decides: run the design pass, or waive it and let the attended
  walkthrough be the visual gate as it was for the mark.**
  **Advisories folded:** "make the content key differ" has almost no room, `duration` being
  effectively the only free field (A1); the dark half of the warning-styling assertion cannot
  discriminate the two tokens, since `--warning-strong` aliases `--warning` in dark (A2); Open
  questions' mark-treatment entry is row-scoped and does not cover the new surface (A3);
  `gate-feeds-add:244` asserts `count() >= 1`, which a stray warning satisfies (A4); citation drift
  (A5).
  **Status: `in-review`, with exactly one open item — the design checkpoint.** Everything else in
  this amendment is applied. Nothing further should be reviewed before that decision, because the
  answer changes whether a design pass precedes the plan.
  **RESOLVED same day — Nick waived the design pass**, so the main-pane surface is planned like the
  rest and the attended walkthrough is its visual gate. No open items remain; the amendment is
  **approved**. Next: `/eng:create-plan` for this amendment's work, which is phase 8 (the warning
  toast, AC 38's third surface, and the gate rework the four rounds enumerated).
