---
title: Rate-limit-aware polling (Reddit)
status: approved
asana: 1217157900587607
created: 2026-08-04
updated: 2026-08-06
---

# Rate-limit-aware polling (Reddit)

Asana: [Riverbed — Reddit feeds fail on 429](https://app.asana.com/1/1212911291748732/project/1216862089782589/task/1217157900587607)

## Problem / Goal

Reddit subreddit feeds are showing the red "Cannot be reached" mark in production (observed
2026-08-04). They are not broken; Reddit rate-limits its `.rss` endpoints to roughly one request
per IP every 30 to 60 seconds, and Riverbed's poller treats the resulting HTTP 429 exactly like a
dead feed. Verified against the code the same day.

⚠ **THIS BLOCK IS DATED EVIDENCE, AS OF 2026-08-04, AND AC 10 HAS SINCE OVERTAKEN THE FIRST TWO
BULLETS.** It is kept as the measurement that motivated the spec, not as a description of the code
today. Line anchors are deliberately omitted from the two superseded bullets: pointing them at the
current file would attach a pre-fix claim to post-fix code, which is worse than no anchor.

- Per-host politeness was one uniform constant, `PER_HOST_SPACING_MS = 2_000`, far under Reddit's
  window, and `politeWait` keyed its budget by **exact hostname**, so `www.reddit.com`,
  `old.reddit.com` and bare `reddit.com` each got an independent 2s budget while Reddit limits by IP
  across all of them. **Both halves are now false by design:** `hostGroupOf` collapses every Reddit
  host onto one `group:reddit` key, and that group's spacing is `REDDIT_SPACING_MS = 60_000`.
- There is **no upstream 429 handling anywhere in the server path**. Every 429 in `src/` is
  Riverbed's own inbound limiting (waitlist, refresh endpoint, auth). The old client-side
  per-feed 429 handling was deliberately removed in Phase 2 of the background-poll project
  (`reader.tsx`, the `refreshScope` docblock).
- So a 429 falls through as a generic failure: `error: HTTP 429` (`feedFetcher.ts`, `fetchFeed`, its non-ok return) →
  `consecutiveFailures + 1` (`pollFeeds.ts`, `runPollCycle`, where it computes `failures`) → `FEED_FAILING_THRESHOLD = 2`
  (`feedHealth.ts`, `FEED_FAILING_THRESHOLD`) → the red mark after two cycles, with exponential backoff growing as if
  the feed were dead.

The goal is to make the poller rate-limit-aware — a throttle is a third health state, distinct
from ok and failing — and to give Reddit a host-class contract that fits inside its limits
instead of fighting them: **each subreddit is fetched once per day via Reddit's own
top-of-the-last-24-hours endpoint**, and the UI explains the schedule instead of showing a
warning.

**MEASURED IN PRODUCTION, 2026-08-06 (Phase 0, AC 1). The premise holds: it is 429, and the
production IP is not blocked.** The diagnosis above began as an inference from the code path; it is
now an observation.

Every production `feeds` doc whose host is in the Reddit host class and whose `consecutiveFailures`
is at or above `FEED_FAILING_THRESHOLD` was read straight from Mongo, before any Refresh was tapped
(both fetch paths write `lastStatus`, so a tap would have destroyed the reading). **Eleven docs
matched, and all eleven carry `lastStatus: 429`. Not one 403, and no `0`.** The same query widened
from an anchored hostname test to a bare `/reddit/i` substring returned the same eleven, so the host
class dropped nothing.

Timestamps are to the millisecond, as Mongo returned them. That precision is load-bearing. Host is
`www.reddit.com` throughout; all `lastPolledAt` are 2026-08-06 UTC.

| Feed | `consecutiveFailures` | `lastStatus` | `lastPolledAt` (2026-08-06 UTC) | gap to previous |
|---|---|---|---|---|
| `/r/nextjs.rss` | 11 | 429 | `07:15:00.305` | — (first of the cycle) |
| `/r/devops.rss` | 11 | 429 | `07:15:00.443` | 0.138s |
| `/r/cscareerquestions.rss` | 11 | 429 | `07:15:02.436` | 1.993s |
| `/r/ExperiencedDevs.rss` | 11 | 429 | `07:15:04.404` | 1.968s |
| `/r/webdev.rss` | 11 | 429 | `07:15:06.403` | 1.999s |
| `/r/technews/.rss` | 11 | 429 | `07:15:08.402` | 1.999s |
| `/r/PayloadCMS/.rss` | 11 | 429 | `07:15:10.410` | 2.008s |
| `/r/technology/.rss` | 11 | 429 | `07:15:12.413` | 2.003s |
| `/r/astrojs.rss` | 5 | 429 | `05:45:00.468` | separate cycle |
| `/r/reactjs.rss` | 5 | 429 | `11:00:00.334` | separate cycle |
| `/r/selfhosted.rss` | 6 | 429 | `12:15:00.337` | separate cycle |

**Those timestamps are the mechanism, caught in the act.** Eight feeds in one cycle spanning 12.1
seconds, with six consecutive gaps between 1.993s and 2.008s. That is `PER_HOST_SPACING_MS = 2_000`
pacing a burst straight through a limit measured in tens of seconds. The spacing constant is not
merely too small in theory; production is visibly running the burst it permits.

**The 0.138s gap is not an exception to that pattern, it is part of it.** `lastPolledAt` is captured
at the top of `fetchAndPersistFeed` (`pollFeeds.ts`, `fetchAndPersistFeed`, its cycle `now`, written at `fetchAndPersistFeed`, its `lastPolledAt` write), before `politeWait` runs, so it marks when a
feed's turn began. `politeWait` sleeps only when `last + 2000 - now` is positive, which is never true
for the first fetch of a host in a cycle. `/r/nextjs.rss` is that first fetch: it did not wait, and
its turn took 138ms. Everything after it waited the full 2 seconds.

That shape is **consistent with, and best explained by, a single paced process** — but it does not
strictly exclude a second app instance, which would break the single-replica posture AC 10's
in-process spacing budget depends on. A denied claim writes no observation (`pollFeeds.ts`, `fetchAndPersistFeed`, its denied-claim return), so an
instance that won one race and lost the rest would leave the same trace. **Timing is the wrong
instrument for that question. Phase 2 must confirm `replicas=1 order=stop-first` directly** (the
`docker service inspect` check at `docs/plans/riverbed-v1-phase-6-deploy.md`, its `docker service inspect` check) before relying on
an in-process budget.

Then, **from the production host itself** (`main-box`, over SSH, so the source IP under test is the
real one), `https://www.reddit.com/r/technology/.rss` with Riverbed's exact `USER_AGENT` returned
**HTTP 200**. The same request from a residential laptop also returned 200.

That 200 is the finding that de-risks the whole spec. **Reddit serves the production IP.** The VPS
is not on a datacenter blocklist, so the failure is a throttle Riverbed provokes and can stop
provoking, not a wall it cannot pass. Had this come back 403, AC 12 would have carried the fix and
would have had to move into Phase 1; had it come back 403 *because the IP is blocked*, this spec
would have fixed nothing while every gate passed. Neither is the case. **The phase order stands
unchanged, and AC 12 stays in Phase 2.**

What a live check the same day (from a residential IP, using `curl`) additionally established:

- Reddit's **HTTP 403 is a User-Agent block, not an auth wall.** An empty User-Agent and curl's
  default User-Agent both return 403; Riverbed's own `USER_AGENT`
  (`RiverbedBot/0.1 (+https://riverbedfeed.com/about-bot; feed reader)`, `feedFetcher.ts`, `USER_AGENT`) and a
  browser User-Agent both return 200. Every Riverbed server fetch sets that header via
  `guardedFetch` (`feedFetcher.ts`, `guardedFetch`, where it sets the header), so Riverbed never sends a User-Agent Reddit blocks. This
  explains Asana task 1216985099198823 ("custom feeds from Reddit hit a 403 (needs auth)"): there
  is no auth wall and no OAuth work to do.
- **Reddit also blocks by source IP**, and Riverbed production runs on a VPS. A datacenter-IP 403
  could not be ruled out from a residential IP, which is why Phase 0 measured from the production
  host. **It is now ruled out: production got a 200.** Because Riverbed always sends a valid
  User-Agent, a 403 *from Reddit* can only be an IP-level block, which is a throttle rather than a
  dead feed. AC 12 therefore still classifies a Reddit-host-class 403 as rate-limited, and it stays
  in Phase 2: it is now defensive cover for a state production is not currently in, rather than the
  criterion carrying the fix.
- The rate limit itself is confirmed. Two requests seconds apart returned 200 then 429; four
  requests spaced 70 seconds apart all returned 200, consistent with the 60s budget in AC 10.
- **Multi-subreddit "combo" URLs work and support the canonical endpoint.**
  `https://www.reddit.com/r/programming+rust/.rss` returns 200, and
  `https://www.reddit.com/r/programming+rust/top/.rss?t=day` returns 200 with a full Atom body. So
  the `+` form is subreddit-shaped in every way that matters here and is canonicalized (AC 8).

Two facts settled with Nick on 2026-08-04, both verified live against Reddit:

1. `https://www.reddit.com/r/<sub>/top/.rss?t=day` returns HTTP 200 with entries **submitted in
   the last 24 hours, ranked by votes** (checked: 7 entries, oldest 2026-08-03T16:46Z, newest
   2026-08-04T15:02Z, fetched 2026-08-04 ~15:00Z). A post from last week that trends again does
   not appear. So one daily fetch of this endpoint captures the day's best posts — strictly
   better for a daily snapshot than `new`'s newest-25-at-poll-time, which can miss a busy day's
   best.
2. Nick chose to **canonicalize every subreddit subscription to that endpoint** (over respecting
   a pasted `/new` sort): one contract, no per-feed variance, and the flexibility lost is only
   the sort choice, which Reddit's limits already break at any faster cadence.

Rejected alternative, recorded here so it stays rejected: self-hosted RSS-Bridge (the original
Asana task 1217004478934029, closed 2026-08-04). It adds a PHP service to a Node/TS stack and,
per its own open bug #4866, reduces but does not eliminate Reddit's limit. The in-app fix is
smaller and addresses the actual defect.

**Naming hazard the implementation must respect. There are THREE colliding concepts, not two:**

1. `FetchAndPersistResult.throttled` (`pollFeeds.ts`, `FetchAndPersistResult.throttled`) means the per-feed **claim was denied**
   because someone else fetched seconds ago. The `all-throttled` refresh outcome derives from it.
2. `RefreshResult.refreshDenied` (`feedManageActions.ts`, `RefreshResult`, set at `refreshFeedNow`, its 429 branch) means **Riverbed refused
   your refresh tap** via its own inbound limiter on `/app-feeds/:id/refresh`. It is consumed at
   `ManageFeedsPanel.tsx`, `doRefresh`, its `setError` — the same component AC 14 edits.
3. The new state in this spec: **the upstream host throttled us**.

Left alone, one 200-line component would hold two unrelated `rateLimited` fields. Resolved
2026-08-06: **concept 2 is renamed `refreshDenied`** (AC 3, Phase 1), and concept 3 takes the
distinct name **`rateLimitedAt`** (a date, so the UI can say since when) end to end: collection
field, types, summary accounting, UI. `throttled` keeps meaning claim-denied and nothing else.
After Phase 1 no identifier called plain `rateLimited` survives. A reviewer seeing any of these
names must always be able to tell which concept is meant.

## User stories

- As a **Riverbed user subscribed to subreddits**, I want each subreddit to update once a day
  with that day's top posts instead of going red, so that Reddit is genuinely usable in
  Riverbed. → AC 2, 8, 9, 11, 12, 17
- As a **Riverbed user watching feed health**, I want a rate-limited feed shown as rate-limited
  (with the reason) rather than as broken, so that the red mark keeps meaning "actually
  unreachable". → AC 2, 3, 14, 15
- As a **Riverbed user adding a subreddit**, I want to be told at add time that Reddit feeds
  update once daily with the day's top posts, and I want the add to succeed without waiting on
  Reddit at all and fill within minutes rather than tomorrow, so that adding several subreddits in
  a row just works. → AC 9, 16, 16a, 17
- As a **Riverbed user with any feed whose host throttles** (GitHub, a Cloudflare-fronted blog),
  I want a 429 to defer the next poll rather than march the feed toward "failing", and I want a
  manual refresh not to report it as unreachable, so that temporary throttling never misreports a
  healthy feed. → AC 2, 4, 5, 7
- As **Nick-as-operator**, I want the real production failure measured before the fix is built,
  rate-limited accounted distinctly from failed and from claim-denied in the poll summary, Reddit
  requests on one shared spacing budget, and existing Reddit feeds migrated to the canonical
  endpoint, so that the contract holds for feeds that predate it, and Reddit feeds spread across
  the day instead of herding into one cycle. → AC 1, 6, 9a, 10, 13 *(infrastructure)*

## In scope

**Phase 0 — measure the production failure (gate, no code)**

- Read the actual status code behind the red mark on production Reddit feeds and record it in
  this spec. Everything downstream assumes 429; this is the step that proves or corrects it.

**Phase 1 — rate-limit-aware polling (any host)**

- Upstream HTTP 429 becomes a first-class `rateLimitedAt` poll outcome: never a failure, never a
  `consecutiveFailures` increment, and never the failing mark at any counter value.
- The existing `RefreshResult.rateLimited` is renamed `refreshDenied` so the new name is
  unambiguous in the component that carries both.
- `Retry-After` honored in both its forms (delta-seconds and HTTP-date) as a **floor, not a
  schedule**, bounded above; a sane deferral when absent.
- The feed records its last poll outcome distinctly enough that the UI and admin can tell
  ok / failing / rate-limited apart.
- Poll-cycle summary and logs account rate-limited separately from `failed` and from the
  existing claim-denied `throttled`, and a manual refresh stops reporting a throttled feed as
  unreachable.

**Phase 2 — Reddit host class**

- **The Reddit host class, defined once for ACs 8 to 13:** the parsed hostname equals `reddit.com`
  or ends with `.reddit.com`. Compared on the parsed hostname, never as a substring, so
  `notreddit.com` is not in the class. Every "reddit.com hosts", "any reddit.com subdomain" and
  "Reddit-hosted" in this spec means exactly this predicate.
- Subreddit URL canonicalization on add: any recognizable subreddit form, including `+` combos,
  lands as `https://www.reddit.com/r/<sub>/top/.rss?t=day` with a lowercased subreddit segment,
  written to **both** the fetched `url` and the `canonicalUrl` dedupe key.
- Daily cadence floor for reddit.com-hosted feeds (default and minimum 1440 minutes), applied at
  all three `nextDueAt` write sites, with a newly added subreddit due immediately so its first
  fill lands on the next cron rather than a day later.
- A deterministic daily slot per feed, written at the poll's own `nextDueAt` stamp, so a cohort of
  Reddit feeds that came due together (a bulk add, an OPML import, the migration) spreads across the
  day instead of staying synchronised forever.
- One shared outbound spacing budget of at least 60s across all reddit.com subdomains, applied to
  **background poll fetches only**; other hosts keep current behavior.
- Interactive Refresh stops fan-out-fetching Reddit-hosted feeds; the reader reads what the
  daily poll stored.
- An HTTP 403 from the Reddit host class classifies as rate-limited, since Riverbed always sends a
  valid User-Agent and a Reddit 403 can therefore only be an IP-level block.
- One-time migration that rewrites every non-colliding Reddit feed doc onto the canonical
  endpoint and REPORTS, rather than merges, any docs that collapse to the same canonical URL.

**Phase 3 — surfaces**

- Manage feeds renders a distinct rate-limited state with explanatory copy; Reddit-hosted feeds
  get Reddit-specific copy (why, and the once-daily top-posts schedule).
- Sidebar and scope strip show no warning mark for a rate-limited feed.
- The add flow shows the Reddit schedule notice when a reddit.com URL is pasted, and a subreddit
  add succeeds without contacting Reddit at all.
- A Refresh on an all-Reddit scope explains the daily schedule instead of appearing to do nothing.
- The scheduled poll corrects a placeholder feed title from the fetched title.

## Out of scope

- **Self-hosted RSS-Bridge** — rejected; rationale in Problem/Goal and on Asana task
  1217004478934029.
- **X/Twitter feeds** — no working self-hosted RSS route exists (RSS-Bridge removed its Twitter
  bridge in Jan 2024, #3935; replacement request #4674 still open). Separate investigation if X
  is ever prioritized.
- **Reddit's official Data API / OAuth** — non-commercial-only free tier with closed
  registration; commercial tier starts ~$12k/month. Recorded on the closed Asana task.
- **`Retry-After` on statuses other than 429** (e.g. 503) — a 503 usually is a real outage and
  should keep counting toward failing. Revisit only if a real feed shows otherwise.
- **Treating a 403 as rate-limited for any host other than the Reddit host class** — for a general
  host a 403 is a real authorization failure and must keep counting toward failing. The Reddit
  carve-out (AC 12) rests on Riverbed always sending a valid User-Agent, which makes an IP block
  the only remaining explanation there.
- **Canonicalizing non-subreddit Reddit feeds** (user pages `/u/<name>`, true multireddits at
  `/user/<name>/m/<name>/`, comment feeds) — excluded from URL rewriting. Note the honest state of
  the evidence: a live check on 2026-08-06 did **not** establish how multireddits behave (the test
  URL returned 404 because that multireddit does not exist), so this is a scope decision, not a
  finding. They still get the daily cadence floor and the shared spacing budget, which key on host
  rather than URL shape. The `+` combo form is **not** covered by this exclusion; it is
  subreddit-shaped, its `top?t=day` variant is verified working, and AC 8 canonicalizes it.
- **A user-facing cadence control** — `pollIntervalMinutes` stays an admin-only field.
- **Generalizing host-class config into a UI or collection** — the host-class table is code; a
  second throttling host can motivate promotion later.

## Acceptance criteria

### Phase 0 — measure the production failure (gate, no code)

1. The actual HTTP status behind the red mark on production Reddit feeds is measured and written
   into this spec's Problem/Goal before Phase 1 planning begins. Verify: on production, read
   `lastStatus` for every `feeds` doc whose host is a reddit.com subdomain and whose
   `consecutiveFailures` ≥ `FEED_FAILING_THRESHOLD` (`lastStatus` is the only status Riverbed
   persists; there is no `lastError` field); record the observed values, the feed URLs and the date
   in this spec.

   **The gate is binary.** It PASSES only if **at least one** matching feed doc is observed and
   every observed status is 429 or 403. The non-empty requirement matters: an empty result set
   would satisfy "every observed status" vacuously, and is reachable if a poll happens to succeed
   just before the measurement, leaving the AC 12 reorder decision with no evidence behind it. An
   empty set is **inconclusive, not disproved**: re-measure after the next failing cycle rather than
   returning the spec to review. Only an observed status outside {429, 403} disproves the premise,
   and that is what returns the spec to `/eng:review-spec` rather than proceeding to
   `/eng:create-plan`. Note also that `lastStatus` is written by both fetch paths
   (`pollFeeds.ts`, `fetchAndPersistFeed`, its `observation`), so a manual refresh can overwrite the value the gate reads; measure
   before tapping anything.

   **A 403 needs a second measurement, because a 403 and a throttle demand opposite responses.**
   The spec's own reasoning is that a Reddit 403 can only be an IP-level block, and an IP block is
   permanent: no cadence change fixes it. But AC 12 classifies 403 as rate-limited and AC 2 then
   suppresses the failing mark forever, so a permanently blocked VPS would ship all three phases,
   lose the red mark, fetch nothing ever again, and report success. To separate the two: from the
   **production host**, `curl` a canonical subreddit URL with Riverbed's exact `USER_AGENT`. Read
   the result **by status, never as "200 versus non-200"**:

   - **200** — Reddit serves this IP. AC 12's classification is right; proceed.
   - **429** — Reddit serves this IP and is throttling it, which is this spec's premise, so this is
     a PASS, not a block. It is also the likeliest result of a manual curl near a poll cycle (the
     live evidence shows two requests seconds apart returning 200 then 429). Wait 70 seconds and
     re-curl; a 200 confirms it.
   - **403, or a connection-level refusal** — the production IP is blocked. This spec does not fix
     that, so it returns to `/eng:review-spec` rather than reordering AC 12.

   **The 403 branch reorders the work, it does not merely get recorded.** If any observed status is
   403, AC 12 moves from Phase 2 into Phase 1 and ships with it, **and the Reddit host-class
   predicate moves with it**, since AC 12 cannot be evaluated without knowing which hosts are in
   the class. Otherwise Phase 1 would ship a
   429-only fix and the production feeds would stay red until Phase 2 landed, which is the exact
   failure this gate exists to prevent. *(infrastructure)*

### Phase 1 — rate-limit-aware polling (any host)

2. A poll receiving HTTP 429 does not change `consecutiveFailures`, and a rate-limited feed does
   not render the failing mark **whatever that counter holds**. The counter rule alone is not
   enough: every feed this spec exists to fix is already at `consecutiveFailures` ≥
   `FEED_FAILING_THRESHOLD` (AC 1's gate query selects them that way), and a 429 neither succeeds
   nor resets, so leaving the mark keyed on the counter alone would leave those feeds red forever.
   The suppression goes **into `isFeedFailing` itself**, widening it to take the feed rather than the
   bare counter, so both derivation sites — `SummaryFeed.failing` (`unreadSummary.ts`, `computeUnreadSummary`, where it sets `failing`) and
   Manage feeds (`ManageFeedsPanel.tsx`, its `FailingMark`) — inherit it. `feedHealth.ts`'s own docblock records
   that the threshold has exactly two derivations through one shared predicate and calls a third
   importer "a review finding, not a style call", so adding `&& !rateLimitedAt` at each call site
   would be the drift that docblock exists to prevent. The counter is preserved rather than zeroed, so a feed's real failure history survives
   the throttle and returns if the feed is genuinely dead. Verify: unit test through the
   `runPollCycle` bookkeeping path with a mocked 429 response asserting the counter is unchanged
   from its pre-poll value (0 stays 0, and a prior value stays put rather than resetting or
   growing); plus a test at `consecutiveFailures = 3` with `rateLimitedAt` set asserting both
   derivation sites report not-failing.
3. The feed's last poll outcome is recorded on the `feeds` doc as a **new `date` field** named
   `rateLimitedAt` — a date rather than a boolean so AC 14's copy can say since when, at no extra
   cost — and NOT a reuse of the existing `lastStatus`, which `Feeds.ts`, the `lastStatus` field, records a prior
   decision never to key health on. The scheduled poll is the only path that **sets** it, and **any poll outcome
   that RESOLVED A FETCH and is not rate-limited clears it — a success OR a failure**, not a 200
   alone. A denied claim clears nothing: it resolves no fetch, returns at `pollFeeds.ts`, `fetchAndPersistFeed`, its denied-claim return before
   an observation exists, and `runPollCycle` continues at `runPollCycle`'s `result.throttled` branch, under the denied-claim comment above it requiring that
   feed's bookkeeping be left completely untouched.
   Clearing only on 200 would mean a feed that 429s and then starts returning 500 keeps
   `rateLimitedAt` forever, and AC 2 would suppress its mark forever, so the red mark would stop
   meaning anything for any feed throttled once. A manual kick never sets the field, but a manual
   fetch that resolves either way clears it, so a recovered feed carries no stale badge. In the same
   phase, `RefreshResult.rateLimited` is renamed `refreshDenied` at all three sites
   (`feedManageActions.ts`, `RefreshResult` and `refreshFeedNow`'s 429 branch; `ManageFeedsPanel.tsx`, `doRefresh`'s `setError`), so `rateLimited` never means two
   things. Verify: regenerated `payload-types.ts` carries `rateLimitedAt`; a unit test asserts a
   429 poll writes it, a subsequent 200 poll clears it, and a 429 followed by a 500 also clears it
   with the failing mark returning at counter ≥ `FEED_FAILING_THRESHOLD`; a **file-scoped** gate asserts the
   identifier rateLimited (deliberately unbackticked: this sentence asserts its ABSENCE, and a
   backticked name beside a file reads as a claim that it is present) no longer
   appears in `feedManageActions.ts` or in `ManageFeedsPanel.tsx`, `doRefresh` (a bare repo-wide grep is not a gate, since the new
   field legitimately spreads the string; typecheck proves the rest of the rename).
4. A 429 carrying `Retry-After` sets `nextDueAt = now + max(Retry-After, effectiveInterval)` — a
   **floor, never a schedule** — in both header forms, bounded above by `BACKOFF_CAP_MINUTES`
   (`redditSchedule.ts`, `REDDIT_INTERVAL_MINUTES`, 24h), with unparseable or already-past values falling through to AC 5.
   Verify: unit tests for `Retry-After: 120` on a feed whose effective interval is 1440 minutes
   (assert `nextDueAt` is the 1440-minute value, **not** now + 120s), for an HTTP-date value, for
   `Retry-After: 999999` (assert the 24h cap), and for `Retry-After: notanumber` (assert AC 5's
   path). This is the criterion that stops Phase 1 from undoing AC 9 for the host this spec exists
   for. **From Phase 2 onward the Reddit host class takes AC 9a's slot stamp instead of this rule**,
   so a Reddit `Retry-After` longer than the distance to the next slot is not honoured. That is
   reachable only in the transient right after an add or a migration and it self-corrects within one
   cycle, because the slot cadence is already far longer than any `Retry-After` Reddit sends.
5. A 429 without `Retry-After` defers `nextDueAt` by at least the feed's effective interval — a
   throttled feed is never retried sooner than a healthy one. **From Phase 2 onward the Reddit host
   class takes AC 9a's slot stamp instead of this rule**, exactly as in AC 4: a Reddit feed's first
   slot can legitimately fall under 1440 minutes away, so a `Math.max` applied here would make
   AC 9a's own test unsatisfiable. Verify: unit test asserting the deferral ≥
   `effectiveIntervalMinutes(override, consecutiveFailures)` for a non-Reddit feed.
6. The poll-cycle summary counts `rateLimited` separately from `failed` and from the
   claim-denied `throttled`, and the cycle log line includes it. Verify: unit test on
   `PollSummary` with a mixed cycle (one ok, one failed, one claim-denied, one 429) asserting
   all four land in the right buckets. *(infrastructure)*
7. A 429 during an interactive refresh does not report the feed as unreachable:
   `FetchAndPersistResult` carries the rate-limited signal, and `aggregateOutcome`
   (`scopeRefresh.ts`, `aggregateOutcome`, called at `runScopeRefresh`, where it calls `aggregateOutcome`) treats it as not-failed. Verify: unit test on
   `runScopeRefresh` with one healthy feed and one 429ing non-Reddit feed asserting the outcome
   is not `failed`. Assert the outcome only, never the rendered string: "Could not reach some
   feeds" renders at `reader.tsx`, where `raiseKickWarning` is called, gated solely on `kickOutcome === 'failed'`, which a server
   unit test cannot observe, and AC 7 is a CI unit test rather than a local browser gate.

### Phase 2 — Reddit host class

8. Adding a subreddit URL in any common form — bare `/r/sub`, trailing slash, `/r/sub/.rss`,
   `/r/sub/new/.rss`, `/r/sub/top/.rss?t=week`, the `+` combo form `/r/a+b/.rss`, on `www.`,
   `old.`, `np.` or no subdomain — writes **both** the feed's fetched `url` and its
   `canonicalUrl` as `https://www.reddit.com/r/<sub>/top/.rss?t=day`. The subreddit segment is
   normalized so that any two spellings of one Reddit resource produce one identical string:
   **split on `+`, lowercase each part, drop duplicates, sort, rejoin with `+`.** Reddit resolves
   subreddit names case-insensitively and `/r/a+b` and `/r/b+a` are the same resource, so without
   both rules one subreddit would occupy two feed docs and burn two 60-second fetches a day, which
   is what AC 13's migration reports for hand resolution. The rewrite happens in the add path **before**
   `canonicalizeFeedUrl`, which stays a pure dedupe-key function with its existing contract intact.
   The matcher's positive set is closed: after `/r/<sub>` it accepts only an empty segment, `.rss`,
   or one of `new`, `hot`, `top`, `rising`, `controversial` (optionally with `.rss` and a `t=`
   query). A comment permalink (`/r/<sub>/comments/<id>/<slug>/.rss`) is `/r/`-shaped but is not a
   subreddit listing, so it passes through unchanged.
   Verify: unit tests enumerating each form; a comment permalink asserting pass-through;
   `/r/Programming/.rss` vs `/r/programming/.rss`,
   `/r/rust+programming/.rss` vs `/r/programming+rust/.rss`, and `/r/rust+rust/.rss` vs
   `/r/rust/.rss` each asserting one identical result; an assertion that the persisted `url` (the
   field `runPollCycle` actually fetches) carries the canonical endpoint, not just `canonicalUrl`;
   non-subreddit reddit URLs and non-Reddit URLs pass through unchanged.
9. Reddit-hosted feeds have a daily cadence floor: default effective interval 1440 minutes, and a
   `pollIntervalMinutes` override below 1440 is clamped **up** to 1440 for reddit.com hosts.
   `BACKOFF_CAP_MINUTES` keeps its current meaning (`pollFeeds.ts`, `BACKOFF_CAP_MINUTES`, applied at `effectiveIntervalMinutes`): it caps the computed
   interval at 1440, so an override above 1440 is already capped there today and this spec does
   **not** change that — a shared function every feed depends on is not re-cut for Reddit's sake.
   Verify: unit test on the effective-interval computation for a Reddit host with no override
   (assert 1440), a 60 override (assert clamped up to 1440) and a 720 override (assert clamped up
   to 1440); do not assert a 2880 override returns 2880, which the existing cap forbids.

   **The failing mark's timescale changes for this host class, and that is accepted.**
   `feedHealth.ts`'s docblock reasons about a dead feed earning the mark in about three hours, which
   holds at the default cadence. At a 1440-minute floor with `FEED_FAILING_THRESHOLD = 2`, a
   genuinely dead subreddit (a 404 after a ban, which AC 12 does not reclassify) takes about two
   days to be marked. That is the unavoidable cost of a daily cadence, not a defect; update the
   docblock when Phase 2 lands so its stated numbers stay true.

   **First fill.** The floor governs the steady state, not the first poll. A newly added subreddit
   sets `nextDueAt` to **now**, so the next 15-minute cron populates it and the user sees posts
   within minutes rather than tomorrow. From that first poll onward **AC 9a's slot rule governs
   every poll stamp for this host class**; this AC owns the floor's meaning (the steady-state
   interval is 1440 minutes) and AC 9a owns the value written. Note what that leaves the clamp
   doing: once AC 9a owns every Reddit poll stamp and ACs 4 and 5 defer to it, the clamped effective
   interval feeds nothing but the failure log line at `pollFeeds.ts`, `runPollCycle`, its `backoff ${interval}m`
   warning. It records the floor's
   semantics and is covered by its own unit test; it is not the scheduling mechanism, and it is not
   dead code to be removed.
   Without this, AC 17's no-fetch add and this AC's daily floor would compose into a feed that sits
   empty for a full day. Because several adds in one sitting all land on `now`, AC 9a is what stops
   that cohort from becoming permanent. There are **three** `nextDueAt` write sites, and all three respect this:
   `pollFeeds.ts`, `runPollCycle`, both its rate-limited and its ordinary `nextDueAt` write, the add path's own write (`feedActions.ts`, `addFeedForUser`, the `nextDueAt` in its `payload.create`, now Reddit-aware), and
   the ops script `scripts/stagger-next-due.ts`, which must not hand a Reddit feed a sub-daily due
   time when it staggers. Verify: a test asserting a newly added subreddit's `nextDueAt` is at or
   before now; a test asserting the same feed's *second* `nextDueAt`, written by the poll, equals
   that feed's next slot occurrence per AC 9a (which owns the value, and which is at most 1440
   minutes out, never more); and a test asserting the stagger script writes **no Reddit feed at
   all**. It
   must **skip the Reddit host class entirely, excluded from the script's subscribed-feed
   population rather than from its write loop**. The script derives `n`, its `(i/n)*60min` spread
   and both read-back gates from one `subscribedIds` list, and its null gate asserts no subscribed
   feed has a null `nextDueAt` (`stagger-next-due.ts`, its null gate); filtering only at the write step
   leaves Reddit feeds in that list, so the script can fail its own assertion and exit 1. Filtering
   the population rescales `n`, the spread and both gates together. A `.mjs` script cannot import
   the TypeScript host-class predicate, which is the other reason to convert the script to `.ts`
   rather than duplicate the hostname check. Under AC 9a every Reddit feed's next due time is
   already correct by construction, so the script has nothing to contribute and any value it wrote
   would be wrong: a window-based rule goes wrong in both directions (AC 9's first fills are `now`
   and already past when the script runs, so a future-only window restamps them and undoes the first
   fill, while a slot stamp can sit outside any fixed window), and a `≥1440 minutes out` write
   contradicts "the next occurrence" outright. Note the script's own gate
   (`worst <= ceil(n/4)` per 15-minute window, `stagger-next-due.ts`, its packing gate) rejects a packing
   tighter than that, so its existing `(i/n)*60min` spread must not be applied to Reddit feeds
   unchanged. **RESOLVED as implemented (recorded 2026-08-06):** this clause was written as a fork,
   either a seeded-Mongo gate alongside AC 13 or a conversion to `.ts` with an exported plan
   function, because the script was then a `.mjs` that exported nothing and connected to Mongo at
   its top level. Both halves happened. The script is `stagger-next-due.ts`, and the planning rule,
   including the Reddit exclusion, lives in `src/lib/staggerPlan.ts` (`planStagger`), which the
   script imports and which is unit tested by `src/lib/staggerPlan.test.ts`. The script itself still
   needs a seeded Mongo and remains a local gate, so BOTH kinds of coverage exist and neither is
   outstanding work.
9a. **Every Reddit feed polls at its own deterministic daily slot.** Decided by Nick 2026-08-06,
    after three rounds of blocking findings on one-time phase shifts (F1, G1/G2, H1). A Reddit
    feed's `nextDueAt` is always **the next occurrence of `slot(feedId)`**, where `slot` maps the
    feed id onto one of the 72 fixed times of day spaced 20 minutes apart. Not `now + interval`.

    **This needs no detection, which is why it ends the stall.** The previous three attempts all
    shifted the schedule once and then had to detect *when* to do it, and detection is where each
    one broke — most recently on `lastPolledAt`, which `addFeedForUser` already stamps at creation
    (`feedActions.ts`, `addFeedForUser`, the `nextDueAt` in its `payload.create`) despite `Feeds.ts`, the `lastPolledAt` field claiming only the poll writes it. A slot is a pure
    function of the feed id, evaluated fresh at every stamp, so there is no first-poll condition, no
    marker, no cross-phase ordering requirement, and nothing to ship inert.

    **It cannot compound and it cannot gap.** Consecutive occurrences of one slot are exactly 24
    hours apart on absolute time, so the steady-state interval is exactly 1440 minutes. One stated
    assumption: the slot pins `nextDueAt`, but the fetch happens at the first cron tick at or after
    it, so fetch-to-fetch equals 1440 only while the cron grid stays wall-clock aligned. It is
    today, which makes the per-feed lag constant. If the cron schedule is ever re-aligned, one day's
    interval exceeds 1440 and a sub-15-minute publish window can fall in no `t=day` fetch. A grid
    step dividing 15 minutes would remove even that residual path. That is the only value that
    works: AC 10's budget forbids less, and `top/.rss?t=day` ranks only the 24 hours before a fetch,
    so anything more would leave posts in no fetch ever. G2's compounding drift and round 7's
    one-time uncovered window are both structurally impossible here.

    **The slot grid is absolute-time, not local-time:** `slot(feedId) = hash(feedId) mod 72`,
    multiplied by 20 minutes, on epoch/UTC arithmetic. Computing "times of day" in local time would
    give a 25-hour gap at the autumn DST change, and an interval over 24 hours leaves posts inside no
    `t=day` window, which is the exact harm this rule exists to prevent. "Next occurrence" is
    computed from the instant of the stamp, not from `runPollCycle`'s once-captured cycle `now`
    (`pollFeeds.ts`, `runPollCycle`, its rate-limited `nextDueAt` write), so a cycle that overruns a feed's slot does not write a time already past.

    **The one exception, stated deliberately.** A feed's first slot after its AC 9 first fill (or
    after an AC 13 rewrite) may be less than 1440 minutes away — greater than zero and at most 1440
    minutes, depending only on where the stamp instant falls relative to the feed's slot. That is a
    single early extra fetch per new feed, never a late one, so it costs one Reddit request and
    never loses coverage. AC 9's floor is a floor on the steady state, and this first interval is
    the explicit carve-out.

    **Collisions are accepted, not prevented.** Hashing ids into 72 slots is a birthday problem, not
    a bijection: 36 feeds hashed into 72 slots collide somewhere with near-certainty (roughly nine
    colliding pairs expected), and a genuinely collision-free assignment would need to know the whole
    feed set, which contradicts "a pure function of the feed id". The cost of a collision is small
    and bounded: a colliding pair polls in the same cycle, 60 seconds apart under AC 10, and each
    feed still runs at exactly 1440 minutes. What the slot rule guarantees is that feeds do not
    ALL share one time, which is the defect F1 raised; it does not guarantee pairwise uniqueness.

    Verify: unit test asserting `slot(feedId)` is stable across runs and **distributes across the
    grid rather than concentrating** (not that it is collision-free, which the paragraph above
    rejects); a test polling three Reddit feeds **whose ids are chosen to occupy distinct slots** in
    one simulated cycle, **with a 429 mocked for at least one**, asserting each written `nextDueAt`
    equals that feed's own next slot occurrence and the three differ; a test polling the same feeds again 24 hours later
    asserting the interval is exactly 1440 minutes with no drift (the compounding guard); a test
    asserting a first stamp after an add may be under 1440 minutes but never over; and a test
    asserting a non-Reddit feed's stamp is unchanged. *(infrastructure)*
10. Outbound **background poll** requests to any reddit.com subdomain share one spacing budget of
    at least 60 seconds — two poll fetches to `www.reddit.com` and `old.reddit.com` back to back
    are spaced ≥60s apart — while non-Reddit hosts keep the existing 2s spacing. **The budget is
    scoped to background poll fetches, so no interactive path can ever block on it.** (Stating it
    that way rather than "the add path has no fetch": AC 17 removes the fetch only for
    subreddit-shaped URLs, and a `/u/<name>` or comment-feed reddit.com add still fetches.)
    The **favicon resolver skips reddit.com hosts entirely** rather than fetching them off-budget.
    Two reasons, and the second is the one that matters: its loops heartbeat once per domain across
    up to three `guardedFetch` calls (`faviconResolver.ts`, `revalidateDueDomains`, its heartbeat, `resolveMissingFavicons`, its heartbeat), which would spend up to
    180s of the ~300s `STALE_AFTER_MS` window between beats; and an off-budget favicon fetch would
    still consume the same per-IP allowance immediately before a poll fetch, producing the very 429
    the spacing exists to avoid. Favicon errors are swallowed, so that cost would land on the feed,
    not the favicon. Verify: unit test on the politeness layer with fake timers asserting the
    shared key and both spacings, plus a test asserting the favicon resolver issues no request to a
    reddit.com host. **The exclusion happens in the selection query, not after selection.**
    `resolveMissingFavicons` (`faviconResolver.ts`, `resolveMissingFavicons`, its `feeds` query) selects subscribed feeds with
    `domain: { exists: false }` at a limit of `BACKFILL_K` (20) widened by the over-select this AC
    mandates below (the query now reads `limit: k + redditish.totalDocs`); a Reddit feed selected and then skipped
    stays domain-less forever and permanently occupies a slot, so once ~20 subreddits exist no other
    feed's favicon is ever backfilled. **The same applies to the other loop:** `revalidateDueDomains`
    (`faviconResolver.ts`, `revalidateDueDomains`, its `domains` query) selects from `domains` at a limit of `REVALIDATE_K` (5), likewise widened by the over-select, sorted by
    oldest `fetchedAt`, so a reddit.com domain doc skipped after selection never updates `fetchedAt`,
    stays the oldest, and consumes a slot every cycle forever. Production almost certainly already
    holds that doc, since today's Reddit feeds resolve favicons normally.

    **The skip is of the network fetch, not of the domain link.** `resolveFeedFavicon` is also called
    inline from the add path (`feedActions.ts`, `addFeedForUser`, its `resolveFeedFavicon` call) and is what links `feeds.domain`; skipping it
    wholesale would leave every subreddit added after this ships with no favicon forever, since the
    backfill exclusion then guarantees nothing heals it. So a Reddit feed still links an existing
    `domains` doc for its host; only the outbound request is suppressed. **When no such doc exists**
    (a fresh database), `resolveFeedFavicon` cannot create one without the fetch it is forbidden
    (`faviconResolver.ts`: `resolveFeedFavicon`'s existing-doc link is what links, and its `resolveIcon`
    and create branch is what creates and needs the network), so the feed keeps
    the existing lucide fallback icon and that is accepted. The AC 10 gate fixture must seed a
    `reddit.com` domain doc, or its link assertion is unsatisfiable by construction.

    **"Excluded at the selection query" is satisfied by over-select-then-filter.** A Payload/Mongo
    `where` cannot parse a hostname, and the Phase 2 predicate forbids a substring match, so
    selecting `k + reddit_count` and filtering in JS to `k` counts as not occupying a slot. What is
    forbidden is selecting `k` and then skipping, which is what starves the loops.

    Verify: a test with 20 Reddit feeds asserting a non-Reddit domain-less feed is still selected; a
    test asserting a stale reddit.com domain doc does not occupy a revalidation slot; and a test
    asserting a newly added subreddit still has `feeds.domain` linked. *(infrastructure)*
11. An interactive Refresh (scope kick) does not fetch Reddit-hosted feeds: they are excluded
    from the fan-out, served from stored items, and excluded feeds are not counted as failed in
    the kick's outcome aggregation.

    **Both refresh paths are excluded, not just the scope kick.** The per-feed endpoint
    `POST /app-feeds/:id/refresh` calls `fetchAndPersistFeed(..., 'manual')` and is reachable from
    the Refresh button in `ManageFeedsPanel.tsx`, its `refresh-feed` button (handler at `doRefresh`); left alone it would let a repeated tap break
    the once-per-day contract, which is the same harm AC 10 cites to justify skipping the favicon
    resolver. So a Reddit feed's per-feed refresh performs no fetch and returns the once-daily
    named non-fetch outcome, which AC 16a renders. `rateLimitedAt` therefore clears on the
    scheduled poll only for Reddit feeds; AC 3's manual clear still applies to every other
    throttling host.

    Verify: unit test on the scope-refresh feed resolution asserting a Reddit feed in scope produces
    no fetch call and the outcome for a Reddit-plus-healthy scope stays `ok`; plus a test on the
    per-feed endpoint asserting a Reddit feed produces no fetch call and the once-daily response.

    **The user-facing half of this is AC 16a, in Phase 3, and it adds no schema.** Telling the user
    why a Reddit-only refresh did nothing is a surface concern, so it belongs with the other
    surfaces rather than here. It is derived **client-side** from the scope's composition, which
    the reader already knows, and explicitly does **not** add a fifth value to
    `refresh-outcomes.status`: `scopeRefresh.ts`, the `RefreshOutcomeStatus` docblock documents that four-option union as a
    derived type never restated by hand, and widening it would pull in a collection change,
    `pnpm generate:types`, a probe change and a reader-rendering change that no In-scope bullet
    covers.
12. An HTTP 403 from a host in the Reddit host class classifies as rate-limited, taking the same
    path as a 429 (no `consecutiveFailures` increment, no failing mark, deferred `nextDueAt`),
    while a 403 from any other host still counts toward failing. Verify: unit tests for a
    reddit.com feed returning 403 (assert the counter is unchanged and `rateLimitedAt` is set) and a
    non-Reddit feed returning 403 (assert the counter increments).
13. A one-time, **idempotent** migration script — `scripts/migrate-reddit-canonical.ts`,
    re-runnable without effect — brings existing Reddit feed docs onto the canonical endpoint and
    resets `consecutiveFailures` so the red mark clears. **TypeScript, not `.mjs`**, following
    `scripts/backfill-favicons.ts` rather than the older `scripts/migrate-*.mjs` files: this AC
    requires the script to apply "the AC 8 matcher", and a plain-JS script cannot import it, so it
    would hand-copy the matcher and drift from the add path with only five enumerated shapes to
    catch it.

    **Which docs.** Only docs the AC 8 matcher recognizes as subreddit-shaped. A reddit.com doc
    that is a user page (`/u/<name>`), a true multireddit or a comment feed is left completely
    untouched: Out of scope excludes those from URL rewriting, and pointing one at a subreddit
    endpoint would silently destroy the subscription's content.

    **Which fields.** The same rewrite AC 8 performs, meaning **both `url` and `canonicalUrl`**.
    Rewriting only the dedupe key would leave `runPollCycle` fetching the old `feed.url` forever,
    so every pre-existing Reddit feed would keep its old cadence and content while every assertion
    in this AC still passed.

    **The script never merges. It rewrites what is safe and reports the rest.** Decided by Nick
    2026-08-06, after AC 13 produced a blocking review finding in three consecutive rounds (B4,
    C3/C4/C5, D3), each one a unique index the previous round's merge rule had not reached. The
    merge touches four collections behind four unique indexes — `subscriptions ['user','feed']`
    (`Subscriptions.ts`, its `indexes`), `items ['feed','guidHash']` (`Items.ts`, its `indexes`), `item-states
    ['user','item']` (`ItemStates.ts`, its `indexes`), and `feeds.canonicalUrl` — and specifying that safely in
    prose is what kept failing. Production is one user with 36 feeds, so the colliding population is
    a handful of docs and hand-resolving them costs minutes. So:

    a. **No collision** (no other doc in the collection maps to the same target canonical URL, so
       two docs that both map to a target neither currently holds are a collision, not two safe
       rewrites): rewrite `url` and `canonicalUrl` in place, reset `consecutiveFailures` to 0, clear
       `rateLimitedAt`, **clear `etag` and `lastModified`** (they validate the OLD resource, and
       `fetchFeed` sends them as `If-None-Match` / `If-Modified-Since` at `feedFetcher.ts`, `fetchFeed`, its conditional headers,
       so a stale validator against the new URL could return a spurious 304 and leave the feed empty
       for a day per cycle), and **spread `nextDueAt` across the day** as `now + i * 20 minutes` for the
       i-th rewritten doc, rather than stamping them all to now.

       The spread is required, not cosmetic, and it is the migration's half of the rule in AC 9a.

       The **rewrite** population is docs whose canonical form differs from their current
       `canonicalUrl`; an already-canonical doc is not rewritten, which is what makes the re-run in
       Verify (iv) a true no-op rather than a fresh `nextDueAt` stamp and a re-zeroed counter. But
       **collision detection runs over every Reddit-shaped doc, including already-canonical ones.**
       Scoping it to the rewrite population would leave an already-canonical doc invisible as a
       collision partner, and the sequential rewrite of its twin would then violate the unique
       `canonicalUrl` index. That pair is reachable: once AC 8 ships, adding `/r/rust` mints a
       canonical doc alongside a pre-existing `/r/rust/.rss` doc, and the migration runs after.
    b. **Collision** (two or more docs collapse to one canonical URL): **change nothing.** Print a
       report line naming each doc, its `url`, its `canonicalUrl`, its subscriber count and the
       target URL they collide on. The operator resolves those by hand. The script exits 0 with a
       non-empty report; a collision is an expected outcome, not a failure.

    This keeps every unique index untouched by construction, which is why the failure mode above
    cannot recur: the script performs no cross-doc writes at all.

    Verify: migration test seeding (i) a lone `/r/sub/new/.rss` doc asserting it is rewritten in
    place with a zeroed counter, cleared `rateLimitedAt` and `nextDueAt` at or before now, and that
    its `url` **and** `canonicalUrl` both carry the canonical endpoint; (ii) `/r/sub/.rss` and
    `/r/sub/new/.rss` together asserting **neither doc is modified** and both appear in the report;
    (iii) a `/u/<name>` doc and a comment-feed doc asserting both are untouched and absent from the
    report; (iv) a second run asserting no further change; (v) an **already-canonical** doc plus a
    `/r/sub/.rss` doc for the same subreddit, asserting neither is modified and both are reported.
    *(infrastructure)*

### Phase 3 — surfaces

14. Manage feeds shows a rate-limited feed in a distinct state — not the red "Cannot be
    reached" mark — with copy explaining it; a Reddit-hosted feed's copy states that Reddit
    limits how often feeds can be fetched and that the feed updates once daily with the day's
    top posts. Verify: **local browser gate** (not a component test; this repo has no
    component-test facility, see Constraints) with a seeded rate-limited Reddit feed and a seeded
    rate-limited non-Reddit feed asserting the two copy variants.
15. The sidebar row and the scope strip render no warning mark for a rate-limited feed — those
    surfaces show it as a healthy feed. This is the **Phase 3 regression guard on AC 2's Phase 1
    change**: both surfaces read `SummaryFeed.failing` (`reader.tsx`, `scopeFailing`, the sidebar row's `FailingMark`, the scope strip's `FailingMark`),
    which AC 2 already fixes server-side at `unreadSummary.ts`, `computeUnreadSummary`, where it sets `failing`, so Phase 3 writes no new code
    here. The test exists so a later change cannot reintroduce the mark. Verify: **local browser
    gate**, following the existing `scripts/gate-sidebar-dots.mjs` precedent, with a rate-limited
    feed **at `consecutiveFailures = 3`** asserting `FailingMark` is absent and a second feed at the
    same counter without `rateLimitedAt` asserting it is present. Not a component test: this repo
    has no component-test facility (`vitest.config.ts` is `environment: 'node'` and includes only
    `*.test.ts` under `src/` and `video/`, there are no `.test.tsx` files anywhere, and
    `@testing-library/react` is not a dependency), and adding that stack is not in scope for a regression guard.
16. Pasting a reddit.com URL into the add-feed flow surfaces the schedule notice before or at
    confirmation. **The copy splits, because the host class is wider than the canonicalized set:**
    any Reddit-hosted URL is told the feed updates once daily, and a **subreddit-shaped** URL is
    additionally told it carries the day's top posts. A `/u/<name>` or comment feed gets the daily
    cadence (that keys on host) but never the canonical endpoint, so promising it top posts would be
    false. Verify: local browser gate through the add flow with a subreddit URL asserting both
    clauses render, a `/u/<name>` URL asserting only the once-daily clause renders, and a non-Reddit
    URL asserting neither does.
16a. A Refresh that cannot fetch because its target is Reddit-hosted tells the user the feed
    updates once daily, instead of appearing to do nothing. This covers **both** surfaces AC 11
    excludes, because a message rendered on only one of them leaves the other silently dead:
    (i) the reader's scope Refresh on an all-Reddit scope, and (ii) the per-feed Refresh button in
    Manage feeds (`ManageFeedsPanel.tsx`, `doRefresh`, its `setError`), which renders text only on
    `!ok && !refreshDenied` and so would show nothing at all. Both derive the copy **client-side** from the
    feed's host, which both surfaces already know; neither adds a `refresh-outcomes.status` value
    (see AC 11). Verify: **local browser gate** on a Reddit-only scope asserting the daily-schedule
    copy renders and on a mixed scope asserting it does not; plus a gate tapping the Manage feeds
    Refresh button on a Reddit feed asserting the same copy renders **and that "Refresh did not
    complete." is absent**. The endpoint returns `ok: true` carrying the non-fetch outcome:
    `doRefresh` (`ManageFeedsPanel.tsx`, `doRefresh`) calls `setError('Refresh did not complete.')` on any
    `!ok && !refreshDenied`, so returning `ok: false` would render that error beside the new
    once-daily copy. The gate asserts rendered copy only; whether the server issued an outbound
    fetch is not observable from a browser, and AC 11's unit test already owns that assertion.
17. Adding a subreddit succeeds **without contacting Reddit at all**: the add path recognizes the
    subreddit URL, skips the validation fetch (and its two error-path retries at
    `feedActions.ts`, `addFeedForUser`, its `fetchAndDiscover`, `addFeedForUser`, its retry `fetchFeed`), sets `feeds.title` to a placeholder `r/<sub>` from the canonical
    URL, sets `seededFrom` per the rule below, and lets the first poll (due immediately per AC 9)
    populate it.

    **Which title field, and how the real name arrives.** The placeholder is written to
    **`feeds.title`**, never to `Subscriptions.title` — the latter is a per-user override, and
    writing it would pin the lowercased placeholder permanently and block any later correction. And
    because AC 8 lowercases the subreddit segment, the placeholder for `/r/RustJerk` is
    `r/rustjerk`. So the **scheduled poll writes `feeds.title` from the fetched feed title**
    whenever the stored title is still the placeholder. Reddit returns the correctly-cased name, so
    the title self-corrects on the first poll. `feeds.title` is currently written in exactly one
    place, at creation (`feedActions.ts`, `addFeedForUser`, the `title` in its `payload.create`), and no poll path updates it, so this is a new write
    in the poll's observation path and not an existing behavior being relied on.

    **`seededFrom` is the add timestamp MINUS 25 HOURS.** Not T, and not null. (Nick's decision was
    "minus 24 hours"; the extra hour is margin, added on review advice — see the margin note below.) Decided by Nick
    2026-08-06 after this one value was found by three review rounds to be the only one satisfying
    both constraints, having been round-tripped between T (round 1) and null (round 3):

    - It must sit **below the first fill's oldest entry.** `seededFrom` is a display floor:
      `itemAtOrAfter` (`unreadSummary.ts`, `itemAtOrAfter`, applied at `computeUnreadSummary`, its scoped item query and `computeUnreadSummary`, its per-feed count) admits only items
      at or after it. A floor at T hides everything AC 9's first fill returns, because
      `top/.rss?t=day` yields entries dated across `[T-24h, T]`, so the feed reads empty for a day
      and AC 9's fix is silently undone.
    - It must sit **above a reused doc's accumulated pool.** The floor filters the `items`
      collection, not the fetch, and a subreddit doc accrues ~25 items per day indefinitely.
      `addFeedForUser` reuses an existing feed doc (`feedActions.ts`, `addFeedForUser`, its existing-doc lookup) and the current code
      derives the floor from the pool for exactly that case (`feedActions.ts`, `addFeedForUser`'s `newestForFloor` query, consumed by its `seededFrom`). Null therefore floods a
      re-add with months of unread posts. This is reachable inside this spec: AC 13b has the
      operator hand-resolve a collision by unsubscribing one doc, and a later re-add lands on a
      months-old doc.

    **`postLimit` does not apply to a subreddit add.** The add flow's 10/25/50 choice is
    implemented as the subscriber's floor by `seedFloorFrom` (`src/lib/feedSeedLimit.ts`), and this
    AC replaces that floor with a fixed one-day window. The choice is not silently broken, it is
    inapplicable: `top?t=day` is already a bounded ~25-post window, so a count-based floor has
    nothing to bound. AC 16's notice is where the user learns the schedule instead.

    **AMENDED at the Phase 3 walkthrough (Nick, 2026-08-06): the control is HIDDEN rather than
    left visible.** Leaving an inapplicable control on screen reads as a promise, so the dialog
    drops it. Two things about the amendment are load-bearing and neither is derivable from the
    paragraph above:

    - **The hide rule is deliberately WIDER than "a subreddit add".** It fires on the Reddit host
      plus a leading `/r` segment (`feedSeedLimit.ts`, `showsPostLimitControl`), so it hides at
      `reddit.com/r` before a subreddit name has been typed. Nick asked for the earliest signal:
      keyed on `subredditOf` the field survived through `reddit.com/r/` and vanished on the next
      keystroke, which reads as a glitch mid-entry. It is a UI rule and a strict superset of the
      seed rule; the FLOOR still branches on `subredditOf` alone and must never branch on this.
    - **The over-hidden remainder submits the default.** A comment permalink is `/r`-shaped but is
      not canonicalized, so it takes the ordinary count-based seed path where the limit genuinely
      applies. Its control is hidden, so `feedSeedLimit.ts`, `effectivePostLimit` sends
      `DEFAULT_POST_LIMIT` for it:
      hiding a control does not unset it, and `postLimit` is one value shared by both tabs, so
      without this a 50 chosen before the URL was pasted rode along invisibly. Accepted cost, and
      the accepted behaviour is the default rather than the unseen choice.

    Verify (local, `gate-reddit-add-notice.mjs`): the control is absent for `reddit.com/r`, for a
    listing and for a permalink; present for `/u/<name>`, for a non-Reddit URL, for an empty field
    and for a `/r` path on a lookalike host; it returns when the URL is corrected; the OPML tab is
    unaffected; and, measured on the wire rather than on screen, an add with 50 chosen beforehand
    submits 25 for a permalink and for a listing while still submitting 50 where the control shows.

    `T - 24h` is the exact boundary both constraints point at, and `T - 25h` is that boundary plus
    an hour of margin. The margin is not free-floating caution: correctness of the bare 24h value
    depends on the first poll landing at `P ≥ T` and on Reddit measuring its `t=day` window at fetch
    time, so a server clock running ahead of Reddit's publish clock, or a cached listing generated
    before `T`, can push the oldest entry just under the floor. On a reused doc the extra hour
    admits roughly one additional item, so it costs nothing against the second constraint.

    Verify: unit/integration test on the add path with a subreddit URL asserting **zero** fetch
    calls to reddit.com, a successful response, the `r/<sub>` placeholder on `feeds.title` with
    `Subscriptions.title` unset, and `seededFrom` at T minus 25 hours; a test that the first poll's
    items are **visible to the subscriber** in the unread summary (the assertion that would have
    caught a floor at T hiding them); a test on a **reused, months-old feed doc** asserting items
    older than 24 hours stay below the floor (the assertion that would have caught null flooding
    it); a test that adding two subreddits back to back returns in well under the 60s Reddit
    spacing budget; and a test
    that a poll of a placeholder-titled feed overwrites `feeds.title` with the fetched title while
    a poll of a feed whose `feeds.title` is **not** the `r/<sub>` placeholder leaves it alone.
    (The discriminator is the stored `feeds.title`, not a user rename: users rename
    `Subscriptions.title`, and `feeds` is `update: isAdmin` at `Feeds.ts`, its `access.update`.)

## Client / external dependencies

One, and it gates Phase 0: **read access to production data** (the Mongo on main-box, or the
Payload admin) to pull `lastStatus` off the failing Reddit feed docs for AC 1. Nick owns it. No
credentials, third-party accounts or client assets are needed beyond that.

Reddit's endpoint behavior was verified live 2026-08-04 and again 2026-08-06 (this spec,
Problem/Goal). If Reddit later changes `.rss` availability or the limit window, the Phase 1
contract (429 → rate-limited, `Retry-After` honored as a floor) is the part that degrades
gracefully; the Phase 2 cadence numbers may need revisiting.

## Constraints

- **Capacity ceiling, stated explicitly:** at a 60s shared budget, each due Reddit feed costs
  about one minute of poll-cycle wall clock. **Feeds do NOT self-spread.** `runPollCycle` captures
  `now` once per cycle (`pollFeeds.ts`, `runPollCycle`, its cycle-start `now`) and stamps `nextDueAt` from it on every NON-Reddit feed in
  it (`runPollCycle`, its ordinary `nextDueAt` write), so feeds polled together stay synchronised permanently; that is why
  `scripts/stagger-next-due.ts` exists. Spreading is therefore something the spec must DO, and
  **AC 9a is the single mechanism that does it** — at the poll's own stamp, so it covers every way a
  cohort can form (a bulk add, an OPML import, the migration) rather than needing a separate rule
  per write site. Done that way, dozens of subreddits are comfortable; ~50+ coming due in one cycle
  would stretch it toward an hour.
  Acceptable at Riverbed's scale (36 feeds today); revisit the budget before any
  subreddit-heavy growth push.
- The 60s politeness sleep must stay inside the poll loop's heartbeat coverage: the loop
  heartbeats per feed iteration and `STALE_AFTER_MS` is ~5 minutes, so a single 60s wait is
  safe — but the plan must not batch multiple Reddit fetches between heartbeats. **The budget is
  charged once per `guardedFetch` call, never per redirect hop.** `politeWait` sits inside the
  redirect loop (`feedFetcher.ts`, `guardedFetch`, its redirect loop) with `MAX_REDIRECTS = 5` (`feedFetcher.ts`, `MAX_REDIRECTS`), so a per-hop charge would let
  one feed iteration wait up to 360s against a ~300s `STALE_AFTER_MS` (`pollJobRecovery.ts`, `STALE_AFTER_MS`) and
  have its live cycle reclaimed. Reddit does not redirect the canonical URL today; one 301 would be
  enough. The favicon
  loops are the trap here, not the feed loop: they heartbeat once per domain across up to three
  `guardedFetch` calls, which is why AC 10 exempts them from the Reddit budget.
- Feeds are **shared docs** across subscribers; canonicalization (AC 8) and migration (AC 13)
  change the feed for every subscriber of that doc. This is why AC 13 never merges: two
  subscriptions belonging to the **same** user cannot both survive the unique index on
  `['user','feed']`, and the same collision exists on `items ['feed','guidHash']` and
  `item-states ['user','item']`. Three review rounds each found a further index a prose merge rule
  had missed, so the rule was removed rather than extended again. Colliding docs are reported for
  hand resolution; at 36 feeds and one user that is a few minutes of work, against a class of
  data-loss bug that kept regenerating.
- The cron cadence (15 min) and `SCOPE_REFRESH_CONCURRENCY = 4` are unchanged; this spec's
  levers are per-feed cadence, per-host spacing, and outcome classification only.
- Naming: the new state is `rateLimitedAt` everywhere; `throttled` remains claim-denied only; the
  old refresh-tap field becomes `refreshDenied` (see Problem/Goal, three-way collision).
- Repo conventions bind: pnpm, generated Payload types for any collection change (regenerate,
  never hand-edit), tests for every AC, eng pipeline gates (review-spec → create-plan →
  review-plan per phase → implement → review-code per phase).
- **CI is a commit stage, so the ACs split two ways.** Most are unit tests and run in CI. ACs 13,
  14, 15, 16, 16a and AC 9's stagger-script clause are **local gate scripts**, following the repo's `scripts/gate-*.mjs`
  precedent: AC 13 needs a seeded Mongo carrying the real unique indexes, and 14/15/16/16a need a
  browser. No AC requires a component-test stack, which this repo does not have.
  "Tests for every AC" above does not mean every AC runs in CI.
- UI copy in ACs 14, 16 and 16a avoids em-dashes per the global copy rule. (AC 11 carries no copy
  since the AC 16a split moved its user-facing half out.)

## Open questions

- **⚠ OPENED BY PHASE 0's MEASUREMENT, 2026-08-06. Owner: Phase 2's just-in-time plan review, which
  must take a position before Phase 2 is implemented. Phase 1 does not depend on it.**

  **Is request spacing actually the load-bearing fix, and what happens when the one daily fetch is
  the request that gets throttled?**

  Phase 0 swept all thirteen production Reddit feeds. Five polls that day were solitary, with hours
  of quiet before them, and **four of the five still returned 429** — `/r/programming.rss` was
  refused 2h45m after the previous Reddit request. Over the whole day the poller got one 200 in
  thirteen attempts, while a manual `curl` from the same host got 200 twice out of two. A pure
  per-request interval model predicts none of that.

  The consequence is concrete and lands on **AC 9a**. Name it precisely, because the obvious guess is
  wrong: **AC 4 and AC 5 do not apply to Reddit from Phase 2 onward** — both exempt the host class in
  their own text, and AC 5 explains that a `Math.max` there would make AC 9a's test unsatisfiable.
  Adding a retry to AC 4 or AC 5 would be dead code for the one host class this spec exists for,
  while every unit test still passed.

  AC 9a stamps `nextDueAt` to *the next occurrence of `slot(feedId)`*, never `now + interval`, and
  consecutive occurrences of one slot are 24 hours apart. So a 429 at the slot re-stamps it a day
  later. A fetch at slot `S` covers `[S-24h, S]` and the next covers `[S, S+24h]`, so a missed fetch
  leaves its window in no fetch at all — `top/.rss?t=day` never returns it. At the observed hit rate
  that is the common case, not an edge case. **The spec has no intra-day retry**; AC 9a's only
  sub-1440 carve-out is the first-fill and migration transient, which is not one.

  What this does NOT change: the failures are 429 rather than 403, the production IP is not
  blocklisted, and the phase order stands. Phase 0's gate is unaffected — all thirteen feeds were
  measured, and the two not in the original eleven sit below the failing threshold.

  What Phase 2 has to decide: whether **AC 9a's slot stamp** gains a bounded intra-day retry offset
  on a 429 before falling back to the next slot occurrence, and if so how that interacts with AC 10's
  spacing budget. AC 4 and AC 5 enter only as the non-Reddit behaviour the host class is exempted
  from. The alternative is to accept losing a day and say so out loud in Phase 3's copy.

  **Any retry must need no detection.** That is AC 9a's own reason for existing, reached after three
  rounds of blocking findings on one-time phase shifts where detection is what broke each attempt. A
  retry counter or a per-day marker re-opens that stall. It has to stay a pure function of the feed
  id, the clock, and fields that already exist — `rateLimitedAt` from AC 3 is a date and is
  available.

  **Also worth resolving, and there is a named suspect: why the poller's success rate differs so
  sharply from `curl`'s from the same host** (1 in 13 against 2 in 2). The requests are not the same
  request. `fetchFeed` sends conditional headers built from the feed's stored validators
  (`feedFetcher.ts`, `fetchFeed`, its conditional headers, `If-None-Match` from `etag` and `If-Modified-Since` from
  `lastModified`), and `guardedFetch` uses `redirect: 'manual'`. The curls sent neither header. If
  Reddit throttles conditional requests differently, then spacing is not the fix at all and AC 13a's
  clearing of `etag` and `lastModified` is already half of it. One command settles it: re-run the
  main-box curl with `-H "If-None-Match: <the stored etag>"`.

- Exact UI copy wording for the Manage-feeds explanation and the add-time notice (owner: Nick,
  at Phase 3 implementation; the ACs pin the content, not the sentences).
- Whether `old.`/`np.` subdomain feeds that are *not* subreddit-shaped should also normalize
  their host to `www.` during canonicalization (owner: create-plan; cosmetic either way since
  spacing keys on the host group).

### Blocking findings from review round 1 (2026-08-06) — ALL RESOLVED in the text above

Kept as a record of what was decided and why, so a later reader does not reopen them by accident.
B1, B6 and B8 were decided by Nick on 2026-08-06; the rest follow from the code.

**AC numbers inside the finding bodies below are as of round 1 and do NOT match the current
numbering.** The `RESOLVED in AC n` prefixes use current numbers; the prose after them does not.

B1. RESOLVED (Nick, 2026-08-06: rename the old field). **`rateLimited` was already taken, in the very component AC 11 edits.** The naming-hazard
    paragraph covers `throttled` only. `RefreshResult.rateLimited` already exists with a third
    meaning (`feedManageActions.ts`, `RefreshResult`, set at `refreshFeedNow`, its 429 branch from Riverbed's OWN inbound 429 on
    `/app-feeds/:id/refresh`), consumed at `ManageFeedsPanel.tsx`, `doRefresh`, its `setError`. That is the file AC 11
    changes, so it would hold two unrelated `rateLimited` concepts. Decide: rename the new state
    (named, say, upstreamThrottled or hostLimited), or rename the existing field to `refreshDenied`
    as part of Phase 1.

B2. RESOLVED in AC 8. **AC 6 did not say which URL field is rewritten, and the two readings differ in whether
    anything is fixed.** Feeds carry `canonicalUrl` (dedupe key, `unique: true`, "never edited by
    hand") and `url` ("the one we fetch"). `runPollCycle` fetches `feed.url`. Reading A rewrites
    `canonicalUrl` only, so the poller still fetches `/r/sub/.rss` and the daily-top-posts
    contract is never delivered while every test passes. Reading B rewrites both, which changes
    `canonicalizeFeedUrl`'s documented contract. Resolve by stating that Reddit rewriting happens
    in the add path BEFORE `canonicalizeFeedUrl`, writing both fields, leaving
    `canonicalizeFeedUrl` a pure dedupe-key function.

B3. RESOLVED in AC 4. **AC 3 and AC 7 conflicted: is `Retry-After` a schedule or a floor?** Reading A
    (`nextDueAt = now + Retry-After`) makes a Reddit 429 carrying `Retry-After: 30` re-poll in 30
    seconds, breaking AC 7's 1440-minute floor. Reading B treats it as a lower bound. AC 3's
    stated assertion passes under both, so the test cannot discriminate. Resolve to
    `nextDueAt = now + max(Retry-After, effectiveIntervalMinutes(...))` and pin the max in AC 3.

B4. RESOLVED in AC 13. **AC 10's "without losing any subscription" was unsatisfiable for the single-user case, and it
    is silent on items.** `subscriptions` has a unique index on `['user','feed']`
    (`Subscriptions.ts`, its `indexes`), so collapsing `/r/sub/.rss` and `/r/sub/new/.rss` for ONE user makes
    two rows violate it; one must be deleted, losing its per-user `title`, `folder` and
    `seededFrom`. `items` is unique on `['feed','guidHash']` (`Items.ts`, its `indexes`), so the same post
    under both feed docs collides on re-point, and deleting the losing doc orphans read state.
    Specify the merge rule and extend the test to the same-user case.

B5. RESOLVED in AC 8. **AC 6's "preserving the subreddit name's case" defeated dedupe and contradicts AC 10.**
    Reddit subreddit names are case-insensitive, but `canonicalizeFeedUrl` lowercases the host
    only. `/r/Programming/...` and `/r/programming/...` become two feed docs, two subscriptions,
    and two 60-second Reddit fetches a day for one subreddit, reintroducing exactly what AC 10
    merges. Lowercase the subreddit segment; recover the display name from the fetched title.

B6. RESOLVED (Nick, 2026-08-06: add the Phase 0 gate) in AC 1 and AC 12. **The production diagnosis was inferred, not measured, and the spec never classifies a 403.**
    Verified live 2026-08-06: Reddit's 403 is a User-Agent block, and Riverbed's own USER_AGENT
    (`feedFetcher.ts`, `USER_AGENT`, applied at `guardedFetch`, where it sets the header) returns 200 from a residential IP. Reddit also blocks
    by source IP and production runs on a VPS, which could not be ruled out from here. If the
    production failures are 403 rather than 429, all three phases ship and the feeds stay red,
    because every AC keys on 429. Add a Phase 0 gate capturing the actual `lastStatus` on a red
    Reddit feed in production, add a 403 classification rule, and record Asana task
    1216985099198823 as related.

B7. RESOLVED in AC 8 and Out of scope: `+` combos ARE canonicalized. **They fell between AC 6 and the Out-of-scope list.** Verified live
    2026-08-06: `https://www.reddit.com/r/programming+rust/.rss` and
    `https://www.reddit.com/r/programming+rust/top/.rss?t=day` both return 200. AC 6 enumerates
    single-subreddit forms only; Out of scope excludes "multireddits" without naming the `+` form,
    which is `/r/`-shaped and DOES have a working `top?t=day` equivalent. As written the behaviour
    is decided by an unreviewed regex charclass. Decide explicitly and add an AC 6 case.

B8. RESOLVED (Nick, 2026-08-06: the add path skips Reddit validation) in AC 10 and AC 17. **The 60s budget landed on the interactive add path, contradicting user story 3.**
    `politeWait` uses a process-global `lastFetchPerHost` map inside `guardedFetch`
    (the map at `feedFetcher.ts`, `lastFetchPerHost`, `politeWait` at `politeWait`, called from the redirect loop at
    `guardedFetch`, its `politeWait` call), and `addFeedForUser` calls `fetchFeed` on that same boundary
    (`feedActions.ts`, `addFeedForUser`, its validation `fetchFeed`), then `fetchAndDiscover` and `fetchFeed` again on error (`addFeedForUser`, its `fetchAndDiscover`, `addFeedForUser`, its retry `fetchFeed`).
    At 60s shared spacing, adding a second subreddit blocks the HTTP handler for 60s, and AC 14's
    429 path for up to 180s. OPML import routes every entry through the same function
    (`opml.ts`, `runOpmlImport`, its `addFeedForUser` call). Resolve by scoping the Reddit budget to background fetches, or by having the
    add path skip Reddit validation entirely.

B9. RESOLVED in AC 17. **AC 14 created an unfloored subscription, the exact bug the floor exists to prevent.** A
    429'd add has no items, so `seededFrom` falls back to `fetched.items` and lands `null` (the
    `fetched!.items` fallback at `feedActions.ts`, `addFeedForUser`, the `fetched!.items` fallback of `seededFrom`, whose own comment names the consequence:
    the next poll resurfaces the whole backlog). **AC 17 has since replaced that path for a
    subreddit** with `subredditSeedFloor` (`feedActions.ts`, `addFeedForUser`, the `subredditSeedFloor` branch of `seededFrom`), so the fallback is now reached
    only by a non-subreddit add. Add to AC 14 that an item-less add sets `seededFrom` to the add
    timestamp, and assert it.

### Blocking findings from review round 2 (2026-08-06) — ALL RESOLVED in the text above

Round-2 note on the loop (PIPELINE.md, "the re-review loop"): this round is classified **slow
progress, with a watch item**. Eight of the ten are genuinely new ground round 1 never reached.
But **five of the ten sit in the two ACs round 1 rewrote most heavily** (three in AC 13, two in
AC 8), and C3 is round 1's B2 root cause resurfacing in an AC the B2 fix did not touch. If round 3
again finds a round-2 fix carrying a defect in AC 8 or AC 13, that is a stall by shape (b) and the
loop stops for a decision about the migration and the canonicalizer rather than another round.

C1. RESOLVED in AC 2 and AC 15. **AC 14/15 assumed `consecutiveFailures` is 0, but AC 2 explicitly preserves a prior value.**
    AC 15 argues the mark is "already absent" because AC 2 forbids incrementing. That holds only at
    counter 0. Every feed this spec exists to fix is at counter ≥ `FEED_FAILING_THRESHOLD` — AC 1's
    own gate query selects them that way. A 429 never succeeds and never resets, so those feeds
    stay red forever and the planner writes zero code for AC 15. AC 15's test (counter 0) passes
    under both readings.

C2. RESOLVED in AC 9. **The "2880 override is respected" check contradicted `BACKOFF_CAP_MINUTES`.**
    `effectiveIntervalMinutes` returns `Math.min(base * 2 ** failures, BACKOFF_CAP_MINUTES)` with
    the cap at 1440 (`pollFeeds.ts`, `BACKOFF_CAP_MINUTES`, applied at `effectiveIntervalMinutes`), so 2880 returns 1440 today. Either the test asserts 2880
    (silently mandating a semantics change to a function every feed uses) or it asserts 1440
    (identical to the no-override case, proving nothing).

C3. RESOLVED in AC 13 ("Which docs" / "Which fields"). **AC 13 did not say which fields or which
    docs the migration rewrites. This was B2, un-fixed in the migration AC.** B2's fix was applied to AC 8 only. Reading A rewrites `canonicalUrl`
    alone, so `runPollCycle` keeps fetching `/r/sub/.rss` for every pre-existing feed and AC 13's
    verification still passes. Separately, "existing Reddit feed docs" is unqualified while Out of
    scope excludes user pages and comment feeds from rewriting: read literally, the migration
    points a `/u/<name>` subscription at a subreddit endpoint.

C4. RESOLVED in AC 13 rule (b). **The merge tiebreaker was a nullable field with no null ordering.**
    `Subscriptions.seededFrom` is optional, and its own field comment says unset means no floor.
    Every Reddit subscription predating the seed-floor work is null, which is exactly the
    population this migration touches. If null sorts earliest the survivor is the unfloored row and
    the next poll resurfaces the whole backlog, reintroducing B9 through the migration path.

C5. RESOLVED in AC 13 rule (c). **AC 13 left `item-states` unhandled, and its own "no orphaned items" check is unreachable.**
    Read state lives in a separate `item-states` collection keyed by `item`. An item whose
    `guidHash` already exists on the survivor cannot be re-pointed (unique on
    `['feed','guidHash']`), the update is swallowed, and it keeps pointing at a deleted feed doc.
    That orphans the doc and detaches the user's `readAt`, so already-read posts return as unread.
    B4 named this; the fix closed only the subscription and item-pointer halves.

C6. RESOLVED in AC 8 (split, lowercase, dedupe, sort). **`+` combos were canonicalized without
    ordering the segments, which was B5 relocated.**
    `/r/programming+rust/` and `/r/rust+programming/` are one Reddit resource but two canonical
    strings, so two feed docs and two 60-second fetches a day. The B7 fix brought combos into scope
    without applying the B5 rule to them. Duplicate segments (`/r/rust+rust`) likewise.

C7. RESOLVED (Nick, 2026-08-06: the poll refreshes the title) in AC 17. **The claim had no
    mechanism in the code.**
    `feeds.title` is written in exactly one place, `feedActions.ts`, `addFeedForUser`, the `title` in its `payload.create`, at creation. No poll path
    ever updates it, and AC 17 removes the add-time fetch. So `/r/RustJerk` becomes `r/rustjerk`
    permanently, and the justification for lowercasing rests on behavior that does not exist.
    AC 17 also does not say whether it writes `Subscriptions.title` (a per-user override that would
    pin the name forever) or `feeds.title` (a placeholder).

C8. RESOLVED in AC 1 (binary gate, plus the 403 branch pulling AC 12 into Phase 1). **AC 1's pass
    condition contradicted itself.** "The gate passes when the statuses are recorded,
    whatever they are" and "if any is neither 429 nor 403 … it returns to `/eng:review-spec`" state
    both an always-pass and a conditional-fail. Related hole: AC 1 says a 403 finding means AC 12
    carries the fix, but AC 12 is in Phase 2, so Phase 1 would still ship first and the feeds would
    still stay red. Nothing reorders the work in response to the measurement.

C9. RESOLVED in AC 11 and new AC 16a (client-side, no schema change, Phase 3). **The message had
    no defined channel.** The only kick-to-reader channel is
    `refresh-outcomes.status`, a four-option select that `scopeRefresh.ts`, the `RefreshOutcomeStatus` docblock documents as a
    derived type never restated by hand. Adding a fifth value is a collection change plus
    `generate:types` plus a probe and reader change, in three files no In-scope bullet lists. The
    alternative (derive client-side) needs the client to know each feed's host. The AC says neither,
    and sits in Phase 2 while every other user-visible surface is Phase 3.

C10. RESOLVED (Nick, 2026-08-06: poll it on the next cron) in AC 9 "First fill". **A newly added
     subreddit was empty for up to 24 hours.** AC 17 removes the
     add-time fetch and AC 9 schedules the first poll 1440 minutes out, so the feed shows nothing
     for a day. `seededFrom` at the add timestamp then filters out the `t=day` entries published
     before the add. User story 1 claims Reddit becomes "genuinely usable" and story 3 that adding
     "just works"; AC 16's notice does not say the first posts arrive tomorrow. This is the direct
     product consequence of stacking the B8 and B9 fixes.

### Blocking findings from review round 3 (2026-08-06) — ALL RESOLVED; the AC 13 stall was broken
### by removing the merge, not by another round

Round-3 classification (PIPELINE.md, "the re-review loop"). The blocking count is falling
(9 → 10 → 4) and **AC 8 is cleared**: round 3 states plainly that the split/lowercase/dedupe/sort
fix holds and each enumerated case discriminates. That half of the round-2 watch item closes.

**AC 13 is a stall by shape (b)** — the previous round's fix carrying the next defect, in the same
AC, twice running:

| Round | Finding in AC 13 (the migration) | What the fix missed |
|-------|----------------------------------|---------------------|
| 1 | B4: merge violates unique indexes on `subscriptions` and `items` | Named two indexes |
| 2 | C3/C4/C5: which fields, which docs, null `seededFrom`, `item-states` orphaned | Named three indexes, added an ordered five-step rule |
| 3 | D3: rule (c) violates a **fourth** unique index, `item-states ['user','item']` (`ItemStates.ts`, its `indexes`) | Each round names the indexes the last round missed |

The root cause is structural, not textual: **AC 13 specifies a four-collection data merge, guarded
by four unique indexes, in prose inside one acceptance criterion.** Every round discovers the next
collection or index the previous round's prose did not reach. Another round of the same loop would
most likely find a fifth. The loop stops here for a decision about the migration itself. See the
decision recorded below the findings.

D1. RESOLVED in AC 17 (`seededFrom` stays null for a subreddit add). **The mandatory floor hid everything AC 9's first fill fetches.** `seededFrom` is
    a display floor: `itemAtOrAfter` (`unreadSummary.ts`, `itemAtOrAfter`, applied at `computeUnreadSummary`, its scoped item query and `computeUnreadSummary`, its per-feed count)
    admits only `publishedAt >= floor`. AC 17 sets the floor to the add timestamp T; AC 9 has the
    first poll land at ~T+15min against `top/.rss?t=day`, whose entries are all dated within
    `[T-24h, T+15min]`. Every one falls below the floor, so the feed is still empty for a day.
    C10's timing was fixed and its content was not. The stated justification is also wrong for this
    endpoint: `top?t=day` exposes at most ~25 posts from a single day, so there is no backlog to
    dump.

D2. RESOLVED in AC 3 (any non-rate-limited outcome clears it). **Nothing cleared `rateLimitedAt`
    on a non-200 outcome.** AC 3 defines only two transitions
    (429 sets, 200 clears). Read literally, a feed that 429s and then starts returning 500 keeps
    `rateLimitedAt` forever, and AC 2 suppresses its mark at both derivation sites forever. The red
    mark then means nothing for any feed that was ever throttled once. AC 3's stated verification
    (429 then 200) passes under both readings.

D3. RESOLVED (Nick, 2026-08-06: the script never merges) by rewriting AC 13 to rewrite-safe plus
    report-collisions, which performs no cross-doc writes at all. **Rule (c) violated a fourth
    unique index.** `item-states` is unique on `['user','item']`
    (`ItemStates.ts`, its `indexes`). In AC 13's own scenario the user can hold a state row on **both** copies
    of an overlapping post, so re-pointing collides, the losing row is orphaned when its item is
    deleted, and idempotency breaks. No rule says which `readAt` wins. This is the stall entry
    above.

D4. RESOLVED (Nick, 2026-08-06: exclude it) in AC 11. **The per-feed manual refresh was undefined
    for Reddit.** AC 11 excludes Reddit from the scope
    kick only. `POST /app-feeds/:id/refresh` still calls `fetchAndPersistFeed(..., 'manual')` and is
    reachable from the Refresh button in `ManageFeedsPanel.tsx`, its `refresh-feed` button. Either it fetches Reddit
    off-budget (so a button tap breaks the once-per-day contract, the exact harm AC 10 cites to
    justify skipping the favicon resolver), or it is excluded (so AC 3's "a manual 200 clears it"
    has no path for Reddit at all).

### Blocking findings from review round 4 (2026-08-06) — ALL RESOLVED

**AC 13 is CLEARED.** Round 4 states the no-merge rewrite eliminates the defect class rather than
relocating it: the script performs no cross-doc writes, so none of the four unique indexes can be
touched by construction and a fifth index cannot produce a fifth round of the same finding. The
unresolved-collision end state was also checked and is coherent: an untouched colliding doc still
gets AC 9's daily floor and AC 10's spacing, since both key on host rather than URL shape.

**A second stall shape has appeared, on `seededFrom` (E2).** Same shape (b), different subject:

| Round | Finding on `seededFrom` | The fix |
|-------|-------------------------|---------|
| 1 | B9: a 429'd add leaves it null, so the next poll dumps the backlog | Set it to the add timestamp T |
| 3 | D1: a floor at T hides every entry the first fill returns, since `top?t=day` dates land in `[T-24h, T]` | Leave it null |
| 4 | E2: null unfloors a **reused** feed doc, so months of accumulated items arrive unread | ? |

The value has been round-tripped between two wrong answers, because each round optimised for one
constraint and broke the other. Both constraints are real and both are now known, which is what the
earlier rounds lacked.

E1. RESOLVED in AC 17. **It contradicted itself in its own first sentence.** The requirement still says the add "sets
    `seededFrom` to the add timestamp" while the paragraph below it and the Verify clause both
    require null. Un-deleted text from the B9 fix that D1 reversed.

E2. RESOLVED (Nick, 2026-08-06: T minus 24 hours) in AC 17. **Null dumped the accumulated pool on
    a reused feed doc.** The stated rationale
    ("`top?t=day` is a one-day window, so there is no backlog") is true of one fetch, but the floor
    filters the `items` collection, not the fetch, and a subreddit doc accrues ~25 items a day
    forever. `addFeedForUser` reuses an existing doc (`feedActions.ts`, `addFeedForUser`, its existing-doc lookup), and the current code
    computes the floor from the pool for exactly that case (`feedActions.ts`, `addFeedForUser`'s `newestForFloor` query, consumed by its `seededFrom`). Reachable inside this spec:
    AC 13b tells the operator to hand-resolve a collision by unsubscribing one doc, and a later
    re-add hits a months-old doc. AC 17's tests cover a new doc only.

E3. RESOLVED in AC 13a (20-minute spread) and Constraints. **They synchronised every Reddit feed,
    and the capacity analysis misstated the code.**
    `runPollCycle` captures `now` once per cycle (`pollFeeds.ts`, `runPollCycle`, its cycle-start `now`) and stamps
    `nextDueAt = now + interval` on every feed in it (`runPollCycle`, its ordinary `nextDueAt` write), so feeds polled together stay in
    lockstep permanently. `scripts/stagger-next-due.ts`, its header comment documents this and exists to break
    it. AC 13a sets every non-colliding Reddit doc to `nextDueAt = now`, creating exactly that herd.
    The Constraints paragraph asserts the opposite: that staggering "spreads feeds across the day,
    so dozens of subreddits are comfortable". At 60s spacing, N subreddits then cost N minutes of
    serial wall clock inside one 15-minute cron tick.

E4. RESOLVED in AC 15 and Constraints (it is a local browser gate). **Its verification could not
    run anywhere this repo can run it.** It mandates a component test,
    but `vitest.config.ts` sets `environment: 'node'` and includes `src/**/*.test.ts` only, there
    are zero `.test.tsx` files, and `@testing-library/react` is not a dependency. Constraints omits
    AC 15 from the local-gate list, implying it runs in CI, which it cannot.

E5. RESOLVED in AC 16a, which now covers both refresh surfaces. **AC 11 cross-referenced a message
    AC 16a did not define.** AC 16a covers the reader's scope
    Refresh and derives its copy client-side; it defines no server-returned string. The consuming
    surface for the per-feed tap is Manage feeds, where `refreshFeedNow` returned only
    `{ok, newItems}` and `doRefresh` rendered text only when `!ok`. So the button AC 11 names as the
    harm vector had no user-facing criterion at all. (**As recorded, this describes the code BEFORE
    Phase 1.** `RefreshResult` now carries `refreshDenied` (`feedManageActions.ts`, `RefreshResult`) and the
    handler keys on `!ok && !refreshDenied` (`ManageFeedsPanel.tsx`, `doRefresh`, its `setError`). The finding is kept in its
    original terms because that is what was found; the anchors point at what replaced it.)

### Blocking findings from review rounds 5 and 6 (2026-08-06) — ALL RESOLVED

Recorded so AC 9a, the newest criterion, does not arrive without provenance. Naming note: **AC 9a
and AC 16a are acceptance criteria; AC 13's "rule (a)/(b)" are sub-rules of AC 13.** The two
conventions look alike and are not.

**Round 5 — 1 blocking. `seededFrom` = T-25h confirmed to resolve the second stall.** The reviewer
worked both bounds and found no third constraint it breaks.

F1. RESOLVED by new AC 9a. **Every path created a permanent Reddit poll cohort, and the Constraints
    paragraph credited a spreading mechanism that did not exist.** A bulk add, an OPML import
    (`opml.ts`, `runOpmlImport`, its `addFeedForUser` call) and the migration each stamp several feeds with one due time; `runPollCycle`
    then re-stamps them all from one cycle-start `now` (`pollFeeds.ts`, `runPollCycle`, its cycle-start `now` → `runPollCycle`, its ordinary `nextDueAt` write), so they stay
    locked together daily, forever. Round 4's fix had covered only the migration. The Constraints
    text nonetheless cited "AC 9's per-add due time" as a spreading mechanism, when AC 9 sets `now`
    for every add and therefore synchronises.

**Round 6 — 2 blocking, both inside AC 9a, which round 5 had just created.**

G1. RESOLVED in AC 9a ("whichever branch writes the stamp"). **AC 9a and AC 4/5 both claimed the
    Reddit `nextDueAt` stamp with no precedence rule.** `pollFeeds.ts`, `runPollCycle`, its rate-limited `nextDueAt` write and `runPollCycle`, its ordinary `nextDueAt` write are the write
    for every resolved outcome. Either the offset broke AC 4's 24h cap by up to six hours, or the
    rate-limited branch was exempt — and since AC 12 makes a Reddit 403 rate-limited and Phase 0
    exists because production may answer 403 or 429 on every poll, the exempt reading meant the
    de-synchronisation never ran for the feeds it was written for.

G2. RESOLVED in AC 9a ("once, not every poll"). **The offset was re-added at every poll, so it
    compounded.** `now` is already the shifted poll time, so a 6-hour offset settled the feed at a
    30-hour cadence permanently. `top/.rss?t=day` ranks only the previous 24 hours, so each cycle
    left an uncovered window equal to the offset and those posts appeared in no fetch ever. That
    falsifies this spec's central promise and AC 14's mandated copy, while satisfying every
    "≥ 1440 minutes out" assertion in the document.

### Blocking findings from review round 7 (2026-08-06) — ALL RESOLVED; the AC 9a stall was broken
### by removing the need for detection, not by another round

Round 7 returned 2 blocking / 5 advisory. **AC 9a is a stall by shape (b)** — the previous round's
fix carrying the next defect, in the same AC, twice running:

| Round | Finding in AC 9a | What the fix did |
|-------|------------------|------------------|
| 5 | F1: every path creates a permanent Reddit poll cohort | Created AC 9a: offset at the poll's stamp |
| 6 | G1, G2: the offset claimed the same stamp as AC 4/5, and compounded every poll | Made it apply ONCE, on the first poll of a new feed |
| 7 | H1: "first poll of a new feed" is not detectable, so the offset can ship inert | ? |

The root cause is that **de-synchronisation and exact-24h coverage are in tension, and every fix so
far has tried to resolve it with a one-time shift that something has to detect.** Detection is where
it keeps breaking. The cadence cannot move: AC 10's budget forces ≥1440 minutes, and
`top/.rss?t=day` covers only the 24 hours before a fetch, so anything above 1440 leaves posts in no
fetch ever. That pins the steady-state interval to exactly 1440 and leaves phase as the only free
variable, which is what the last three rounds have been circling.

H1. RESOLVED (Nick, 2026-08-06: deterministic daily slots) by replacing AC 9a's one-time shift with
    a design that needs no detection at all. **"Had never been polled before" was not detectable.** The repo's only such signal is
    `feeds.lastPolledAt`, whose admin description claims it is "Set ONLY by the scheduled poll
    cycle" (`Feeds.ts`, the `lastPolledAt` field) — but `addFeedForUser` writes it unconditionally at creation
    (`feedActions.ts`, `addFeedForUser`, the `nextDueAt` in its `payload.create`), and that line does not derive from the validation fetch, so AC 17's
    no-fetch add leaves it untouched. Detecting on `lastPolledAt == null` means the offset **never
    fires** and F1 is unfixed; detecting on `lastStatus == null` means it does. Same spec, opposite
    systems. AC 9a's test hand-builds feed docs (precedent: `pollFeedsThrottle.test.ts`), so it
    passes under both readings while production takes the inert one. There is also an unstated
    cross-phase dependency: AC 9a is Phase 2 and AC 17 is Phase 3, so in Phase 2 the add path still
    fetches and still stamps `lastPolledAt` regardless.

H2. RESOLVED in AC 1 (status-specific rule; 429 is a PASS). **The curl treated a 429 as proof of a
    permanent IP block.** The step says any
    non-200 means the IP is blocked and returns the spec to review. A 429 is a non-200, and the
    live evidence shows two requests seconds apart return 200 then 429, so a manual curl near a poll
    cycle very likely returns 429. But a 429 proves the **opposite**: Reddit is serving this IP and
    merely throttling it, which is the spec's own premise. As written the gate can halt the whole
    spec on the signal that confirms it.

### Blocking findings from review round 8 (2026-08-06) — ALL RESOLVED

Round 8: 1 blocking / 5 advisory. **The three previously stalled areas were all confirmed sound** —
AC 13's no-merge rewrite plus the new `etag`/`lastModified` clear, `seededFrom` at T-25h against
both its bounds, and AC 1's status-specific curl treating 429 as a pass. The single blocker was
editing residue from replacing AC 9a wholesale, not a design defect.

I1. RESOLVED in AC 9. **AC 9's verification clauses still mandated the pre-slot schedule and
    contradicted AC 9a.** AC 9 required the poll's second stamp to be "≥ 1440 minutes out"; AC 9a
    requires it to be the next slot occurrence, which is at most 1440 minutes out. Both claim the
    same write site (`pollFeeds.ts`, `runPollCycle`, its ordinary `nextDueAt` write), so exactly one of the two mandated tests could pass,
    and following AC 9 would have reinstated the permanent cohort that three rounds were spent
    removing. AC 9's stagger clause was stale the same way and now says the script skips the Reddit
    host class entirely.

## Review log

2026-08-06 — changes requested — 9 blocking / 9 advisory
2026-08-06 — changes requested (round 2) — 10 blocking / 11 advisory — classified slow progress;
watch item on AC 8 and AC 13
2026-08-06 — changes requested (round 3) — 4 blocking / 8 advisory — AC 8 watch item CLEARED;
**stall declared on AC 13**, loop stopped for a decision on the migration rather than a round 4
2026-08-06 — changes requested (round 4) — 5 blocking / 10 advisory — **AC 13 CLEARED**, the
no-merge rewrite eliminated the defect class; second stall shape declared on `seededFrom` (E2)
2026-08-06 — changes requested (round 5) — 1 blocking / 12 advisory — **`seededFrom` stall CLEARED**
at T-25h; new AC 9a added for the poll-cohort finding
2026-08-06 — changes requested (round 6) — 2 blocking / 7 advisory — both inside the new AC 9a;
classified slow progress, not a stall (one round of fix-carries-defect, and counts still falling)
2026-08-06 — changes requested (round 7) — 2 blocking / 5 advisory — **stall declared on AC 9a**,
loop stopped for a design decision on de-synchronisation rather than a round 8
2026-08-06 — changes requested (round 8) — 1 blocking / 5 advisory — **all three stalled areas
confirmed sound**; the one blocker was stale AC 9 text left by the AC 9a replacement
2026-08-06 — **APPROVED** (round 9) — 0 blocking / 6 advisory, all six folded in. Nine rounds, three
stalls, each broken by changing the design rather than the wording. Next step: `/eng:create-plan`.
2026-08-07 — **CODE REFERENCES NOW NAME SYMBOLS, NOT LINE NUMBERS** (Nick, after the review stalled a
second time). Every reference in this spec and in `phase-3-surfaces.md` now names the file and then the symbol
inside it, rather than the file and a line number. 151 references converted: 107 file anchors and 44 bare line-number continuations,
counted from the conversion commit's own diff. (The form is a backticked filename, a comma, then the
backticked symbol. It used to be left unwritten here because an example would have tripped the
guard's line-number ban; there is no guard now, so it is spelled out.)

**Why the form changed rather than the contents being fixed again.** Line numbers rot the moment a
file is edited, a stale one still resolves to real code, and no tool can tell the difference, so the
only check was a human reading every claim against every cited line, which is the same act that kept
introducing new errors. Five review rounds went on this, four of them finding that the previous
round's fix had carried the next defect. A symbol survives edits that a line number cannot.

**NO TOOL CHECKS THESE REFERENCES.** A guard was written for that, grew to four reference forms and
an adjacency heuristic, and was deleted on 2026-08-07 (Nick). Five review rounds found their defects
inside it rather than in the product, and its whole reach was these two documents out of the 38 in
`docs/`, **1,241 line references across 34 documents** (measured over `docs/`'s 64 markdown files, excluding the two this change converted and the two transient handoffs, which are edited constantly and made the figure drift). It was costing more than the rot.

**So the reference form is a convention, not an enforced rule.** It survives edits that a line number
cannot, which is the durable half and needs no tool. Rename a symbol these documents name and nothing
will tell you.

⚠ **The line references in the rest of `docs/` are a measured condition, not a backlog.** **1,241 line references across 34 documents** (measured over `docs/`'s 64 markdown files, excluding the two this change converted and the two transient handoffs, which are edited constantly and made the figure drift), including this feature's own sibling phase plans. Converting them is a project. This
change converted 2 documents and does not pretend to have done more.

2026-08-06 — **CITATION AUDIT** (review rounds 3 and 4) — every code reference in this spec verified
against current code and repointed where stale: **84 `file:line` anchors and 33 bare `` `:NNN` ``
continuations, 117 references in all** (56 and 20 of them distinct).

The earlier version of this entry said "58 anchors and 59 continuations". The total was right and the
split was invented: 117 came from the structural checker, which counts both forms together, and the
two halves were never counted separately. A checksum nobody can reproduce is worse than none, because
the next sweep cannot tell a deletion from a number that was never real. The rot was systemic rather than local: Phases 1 to 3 rewrote the
cited files, so most references had drifted by tens of lines while still resolving to real code,
which is why nothing mechanical caught them. Four stale references inside source comments were
corrected in the same pass.

⚠ **THE FIRST PASS MISSED THE CONTINUATIONS AND SAID SO ANYWAY**, which review round 4 caught as a
blocking finding. It swept for `file.ts:NNN` and never for a bare `` `:NNN` `` whose file is named
earlier in the sentence, so nine references were still wrong, five of them on lines the pass had just
edited: repointing an anchor and leaving its continuation behind is the single most likely way to
break one of these. **Any future sweep must match both forms**, and a bare continuation must be
resolved against the last file named in the same paragraph, not the same line, because these
paragraphs wrap.

2026-08-06 — **AMENDED post-approval** (Phase 3 walkthrough) — AC 17 records Nick's call that the
"Posts to start with" control is hidden for a subreddit, the earliest-signal rule that hides it, and
the default-on-submit behaviour for the over-hidden remainder. Also corrected six stale references
to the stagger script under its old `.mjs` name; it is `stagger-next-due.ts`.
