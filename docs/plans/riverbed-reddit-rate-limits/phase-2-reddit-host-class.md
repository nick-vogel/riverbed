---
title: Phase 2 — The Reddit host class (Reddit rate limits)
status: approved
spec: ../../specs/riverbed-reddit-rate-limits.md
phase: 2
asana: 1217246816975711
created: 2026-08-06
updated: 2026-08-06
---

# Phase 2 — The Reddit host class

Spec: [Rate-limit-aware polling (Reddit)](../../specs/riverbed-reddit-rate-limits.md)

## Deliverable

Reddit gets a contract that fits inside its limits instead of fighting them. Every subreddit
subscription canonicalizes to `https://www.reddit.com/r/<sub>/top/.rss?t=day`, is polled once a day
at its own deterministic slot, shares one 60-second outbound budget with every other reddit.com
request, is excluded from both interactive refresh paths, treats a 403 as a throttle rather than a
death, and existing feeds are migrated onto the canonical endpoint.

Detail here is deliberately coarser than Phase 1 in places. This file gets its own `/eng:review-plan`
pass immediately before implementation, informed by what Phase 1 actually shipped.

## AC ledger

| Spec AC | This phase | Notes |
|---------|-----------|-------|
| 1 to 7 | closed | Phases 0 and 1 |
| 8 | **CLOSES** | Canonicalization: both URL fields, lowercased, `+` combos sorted |
| 9 | **CLOSES** | Daily cadence floor, all four write sites, first fill |
| 9a | **CLOSES** | Deterministic daily slots |
| 10 | **CLOSES** | 60s shared budget, background only; favicon carve-out |
| 11 | **CLOSES** | Both refresh paths exclude Reddit |
| 12 | **CLOSES** | A Reddit-host-class 403 is rate-limited |
| 13 | **CLOSES** | Migration: rewrite safe, report collisions |
| 14, 15, 16, 16a, 17 | open | Phase 3 |

Closes 7. Five remain open after this phase.

**⚠ If Phase 0 Step 3 observed any 403: it FIRES. Superseded 2026-08-06.**
Phase 0 measured eleven failing Reddit feeds and recorded all eleven as `lastStatus: 429`, with no
403. **That reading is superseded.** A fresh production read on 2026-08-06 puts the Reddit feed
status histogram at **429 × 12 and 403 × 1**: the feed `https://www.reddit.com/r/typescript.rss`
carries `lastStatus: 403` from that day's 18:00Z poll cycle. AC 12 and the host-class predicate stay
here, and **nothing is removed from this ledger.** Step 6's 403 path covers a state production is
measurably in, so it is not theoretical and its tests are not optional.

## Client / external dependencies

**Step 4's single-replica confirmation: ✅ MET 2026-08-06.** Nick read the Dokploy dashboard for the
`riverbed-app-ljktrg` app and reports `replicas=1` and `order=stop-first`. Step 4 is unblocked and
the in-process `Map` design stands. Details and the dead ends are in the third obligation under
Risks.

**Needed at Step 7: production database access** to run the migration and read its collision
report. Nick owns it. **Slip consequence: Step 7 does not close, and with it AC 13.** Steps 1 to 6
are local code and tests and are unaffected.

## Steps

### Step 1 — The host-class predicate, defined once

**What gets built:** one exported predicate, in a new `src/lib/redditHostClass.ts` or alongside the
canonicalizer. The parsed hostname equals `reddit.com` or ends with `.reddit.com`.

Compared on the **parsed hostname**, never as a substring, so `notreddit.com` is not in the class.
Every "reddit.com hosts", "any reddit.com subdomain" and "Reddit-hosted" in the spec means exactly
this. ACs 9, 9a, 10, 11, 12 and 13 all consume it.

**Verification:** `pnpm test` — unit tests over `reddit.com`, `www.reddit.com`, `old.reddit.com`,
`np.reddit.com`, `notreddit.com` (excluded), `reddit.com.evil.test` (excluded), and a non-URL string.

### Step 2 — Subreddit canonicalization

**Gated by:** Step 1's predicate exists and is tested.

**What gets built:** a Reddit URL rewriter, applied in the add path **before**
`canonicalizeFeedUrl`, which stays a pure dedupe-key function with its existing contract intact
(`src/lib/canonicalizeFeedUrl.ts:1-4`).

- Accepted forms: bare `/r/sub`, trailing slash, `/r/sub/.rss`, `/r/sub/new/.rss`,
  `/r/sub/top/.rss?t=week`, the `+` combo `/r/a+b/.rss`, on `www.`, `old.`, `np.` or no subdomain.
- The positive set is **closed**: after `/r/<sub>` it accepts only an empty segment, `.rss`, or one
  of `new`, `hot`, `top`, `rising`, `controversial` (optionally with `.rss` and a `t=` query). A
  comment permalink (`/r/<sub>/comments/<id>/<slug>/.rss`) is `/r/`-shaped but is not a listing, so
  it passes through unchanged.
- The subreddit segment is normalized so any two spellings of one resource produce one string:
  **split on `+`, lowercase each part, drop duplicates, sort, rejoin with `+`.**
- The result is written to **both `url` and `canonicalUrl`**.

**Both fields, or nothing is fixed.** `runPollCycle` fetches `feed.url` (`pollFeeds.ts:96`) and only
logs `canonicalUrl`. Rewriting the dedupe key alone leaves the poller fetching `/r/sub/.rss` forever
while every assertion in this AC still passes.

**Why lowercase and sort.** Reddit resolves subreddit names case-insensitively and `/r/a+b` and
`/r/b+a` are one resource. Without both rules, one subreddit occupies two feed docs and burns two
60-second fetches a day.

**Verification:** `pnpm test` — each accepted form; `/r/Programming` vs `/r/programming`,
`/r/rust+programming` vs `/r/programming+rust`, and `/r/rust+rust` vs `/r/rust` each producing one
identical result; a comment permalink passing through; `/u/<name>` and non-Reddit URLs unchanged; and
an assertion that the persisted `url` carries the canonical endpoint, not just `canonicalUrl`.

### Step 3 — Daily cadence and the slot schedule

**Gated by:** Step 2's canonicalization is tested.

**What gets built:**

1. **The floor (AC 9).** Reddit-hosted feeds default to 1440 minutes, and a `pollIntervalMinutes`
   override below 1440 is clamped **up**. `BACKOFF_CAP_MINUTES` keeps its current meaning
   (`pollFeeds.ts:7,17`): it caps at 1440, so an override above 1440 is already capped there and
   this spec does not re-cut a function every feed depends on. The floor is applied at the two
   `effectiveIntervalMinutes` call sites, `pollFeeds.ts:279` (the rate-limited branch) and `:302`
   (the normal-outcome branch), not by re-cutting `effectiveIntervalMinutes` itself (`:11-17`); the
   backoff log at `:306` prints that returned interval, so it reports the floored value with no
   further change.
2. **The slot schedule (AC 9a).** A Reddit feed's `nextDueAt` is always the **next occurrence of
   `slot(feedId)`**, where `slot = hash(feedId) mod 72`, multiplied by 20 minutes, on **epoch/UTC**
   arithmetic. `hash` is fixed as **the first 4 bytes of a SHA-256 of the feed id string, read as a
   big-endian unsigned integer** (Node's `crypto.createHash('sha256')`), so the implementation and
   its tests cannot pick incompatible functions. It is computed from the instant of the stamp rather
   than `runPollCycle`'s once-captured `now` (`pollFeeds.ts:206`).

   **Phase 1 split the bookkeeping, so `runPollCycle` now has TWO `nextDueAt` write sites, and for a
   Reddit-host-class feed BOTH must compute `nextDueAt` from the slot schedule instead of their
   current host-agnostic formulas:** the rate-limited early-return branch (`pollFeeds.ts:295`) and
   the normal-outcome branch (`pollFeeds.ts:317`). The rate-limited branch applies the `Retry-After`
   / effective-interval deferral that the spec exempts the Reddit host class from. Patching only the
   success branch would therefore leave a Reddit 429 deferring by the wrong rule, and every test
   except the 429-mocked one would still pass.

   **The bounded intra-day retry (decided 2026-08-06, revised the same day, see Clarifications).** A
   plain slot stamp makes one 429 cost a full day, because a fetch at slot `S` covers `[S-24h, S]`
   and `top/.rss?t=day` never returns the missed window. The stamp therefore takes the earlier of the
   next slot and one retry candidate:

   ```
   // NOT derived from rateLimitedAt. See the note below, this is the whole design.
   const candidate = rateLimitedAtIsSet
     ? mostRecentSlotOccurrence(feedId, stampInstant) + RATE_LIMIT_RETRY_OFFSET_MINUTES  // 360, 6h
     : null
   nextDueAt = candidate && candidate > stampInstant
     ? min(nextSlotOccurrence(feedId, stampInstant), candidate)
     : nextSlotOccurrence(feedId, stampInstant)
   ```

   **The candidate is anchored to the SLOT, not to `rateLimitedAt`. `rateLimitedAt` is only a
   boolean gate here, never an arithmetic input.** This is the difference between a retry that
   terminates and one that does not, and it is the single easiest thing to get wrong:

   - Anchored to the slot: a 429 at slot `S` gives `candidate = S+6h`, which is in the future, so the
     stamp is `S+6h`. A 429 at `S+6h` computes the SAME `candidate = S+6h` (the most recent slot
     occurrence is still `S`), which is no longer strictly greater than the stamp instant, so the
     guard fails and the stamp falls back to `nextSlot = S+24h`. **Exactly two attempts a day, in
     steady state, forever.**
   - Anchored to `rateLimitedAt`: every 429 re-stamps `rateLimitedAt`, so the candidate walks forward
     with it and gives `S+6h`, `S+12h`, `S+18h`, then the next slot, and repeats that every day.
     **Four attempts a day, forever, on precisely the most persistently blocked feeds.** That is four
     times the outbound volume of the 24h-capped backoff shipping today, on the feeds this spec
     exists to stop hammering, and it contradicts this file's own Deliverable ("polled once a day").

   **`candidate > stampInstant` is load-bearing, not defensive**, and it is what terminates the
   retry. It also covers the reused-document case: `rateLimitedAt` is cleared only by a later poll OF
   THAT FEED, so a feed that left the poll population and returned can carry a `rateLimitedAt` many
   days old. Without the guard `min` could return a past instant, `nextDueAt` would be permanently
   due, and the feed would be fetched every single cycle.

   **Why this needs no detection**, the constraint every earlier attempt broke on: it reads the feed
   id, the clock, and whether one already-existing field is set. No counter, no per-day marker, no
   new state, and no arithmetic on a value that the poll itself rewrites. A resolved fetch clears
   `rateLimitedAt` (Phase 1's rule), which collapses the formula back to the plain slot.
3. **First fill.** A newly added subreddit sets `nextDueAt` to now, so the next cron populates it
   within minutes. Its first slot afterward may be under 1440 minutes away (greater than zero, at
   most 1440): one early extra fetch per new feed, never a late one.
4. All four `nextDueAt` write sites respect this: the two in `runPollCycle` (`pollFeeds.ts:295` and
   `:317`), the add path's hardcoded one-hour value (`feedActions.ts:99`), and
   `scripts/stagger-next-due.ts`, which **skips the Reddit host class entirely**, excluded from its
   subscribed-feed population rather than its write loop (it derives `n`, its `(i/n)*60min` spread and both read-back gates from that one list, and
   its null gate at `:224-237` would otherwise fail and exit 1).

**Slots, not a one-time offset.** A per-poll offset compounds, because `now` is already the shifted
poll time: a 6-hour offset settles the feed at a 30-hour cadence, and `top?t=day` covers only the
previous 24, so posts fall in no fetch ever. A one-time offset needs to detect the first poll, and
`lastPolledAt` is already stamped at creation by `addFeedForUser` (`feedActions.ts:96`) despite
`Feeds.ts:57` claiming only the poll writes it. Slots need no detection and cannot compound.

**Collisions are accepted, not prevented.** Hashing 36 feeds into 72 slots collides somewhere with
near-certainty (about nine pairs). A colliding pair polls in one cycle 60 seconds apart, and each
feed still runs at exactly 1440 minutes. The rule guarantees feeds do not ALL share one time; it does
not guarantee pairwise uniqueness.

**Verification:** `pnpm test` —
- effective interval for a Reddit host with no override (1440), a 60 override (clamped to 1440), a
  720 override (clamped to 1440). Do **not** assert a 2880 override returns 2880; the existing cap
  forbids it;
- `slot(feedId)` stable across runs, distributing across the grid rather than concentrating;
- three Reddit feeds **whose ids occupy distinct slots**, polled in one simulated cycle **with a 429
  mocked for at least one**, each stamped with its own next slot occurrence, all three differing;
- the same feeds polled again 24 hours later: interval exactly 1440, no drift;
- a first stamp after an add may be under 1440 but never over;
- a newly added subreddit's `nextDueAt` is at or before now;
- a non-Reddit feed's stamp is unchanged;
- the stagger script writes no Reddit feed at all.

Retry tests (AC 9a's bounded retry). **The first of these must run as genuine sequential cycles**,
each reading back what the previous cycle actually persisted, not as independent tests that hand-seed
`rateLimitedAt` before a single call. Only the sequential form can tell a terminating retry from a
runaway one; hand-seeded fixtures pass under both:
- **the termination test.** Run three consecutive rate-limited cycles against ONE feed doc, starting
  at its slot `S`. Assert the stamps are `S+6h`, then `S+24h`, then `S+30h`. A `rateLimitedAt`-anchored
  implementation produces `S+6h`, `S+12h`, `S+18h` here and fails, which is the point of the test;
- a 429 at slot `S` with the candidate earlier than the next slot: the stamp is `S+6h`;
- a feed whose slot is positioned so the candidate lands **later** than the next slot: the slot wins;
- **a candidate already in the past** (the reused-document case, a feed re-entering the population
  carrying an old `rateLimitedAt`): the stamp is the plain slot, and `nextDueAt` is **strictly**
  after the stamp instant. Assert the strict inequality, not merely that the slot was chosen;
- a resolved fetch clears `rateLimitedAt` (Phase 1's rule) and the following stamp is the plain slot;
- a non-Reddit feed carrying `rateLimitedAt` is unaffected by the retry rule;
- the candidate is computed from the slot and never from `rateLimitedAt`: two feeds sharing a slot
  but carrying `rateLimitedAt` values hours apart produce the **same** stamp.

### Step 4 — The shared 60-second budget

**Gated by:** Step 3's tests pass **and Step 5's exclusions are in place.** This is deliberately out
of file order. Step 5 removes two of the three concurrency sources that defeat a 60-second budget, so
it lands first or in the same change, never after. See the concurrency constraint below.

**What gets built:** `politeWait` (`src/lib/feedFetcher.ts:175-180`, over the `lastFetchPerHost` map
at `:173`) keys on a **host group** rather than the exact hostname, and the Reddit group carries a
budget of at least 60 seconds. Non-Reddit hosts keep the existing 2-second spacing.

- The budget is **scoped to background poll fetches**, so no interactive path can block on it.
  **This needs a mechanism built, decided 2026-08-06 (see Clarifications): thread a scope parameter,
  `'background' | 'interactive'`, from `fetchAndPersistFeed` (`pollFeeds.ts:77`) and `addFeedForUser`
  (`feedActions.ts:50,53,59`) down through `fetchFeed` and `guardedFetch` to `politeWait`, and apply
  the host-group budget only to `'background'`.** Nothing carries caller context today:
  `fetchAndPersistFeed`'s existing `source: 'scheduled' | 'manual'` stops at that layer and is never
  passed down. Without this, the spec's claim that the budget is background-only is unimplemented.
  The concrete defect it prevents is an add of a **non-subreddit** Reddit URL (a `/u/<name>` or a
  comment permalink). Step 2 passes those through unchanged and Phase 3's AC 17 removes the add-path
  fetch only for subreddit-shaped URLs, so such an add reaches `fetchFeed` synchronously inside an
  HTTP handler and would block it for up to 60 seconds whenever any Reddit host was recently touched.
  Scoping is the general fix: it protects every interactive path from every future host budget, not
  just this one.

  **That enumeration is incomplete, and the omission is the more serious half.**
  `fetchArticleHtml` (`feedFetcher.ts:452`) routes through the same `guardedFetch` (`:457`) and
  therefore the same `politeWait`. It has two call sites, both `'interactive'`: `extraction.ts:52`
  (inside `extractArticle`) and `boundedExtraction.ts:48` (inside `attempt`, reached from
  `extractArticleBounded` at `:66`). A Reddit self-text post's article URL is itself a `reddit.com`
  URL, so both go live the moment the Reddit host group carries a 60-second budget.

  **The two extraction paths fail differently, and both must be named.** `POST /app-save`
  (`app-save.ts:76-77`) calls `extractArticleBounded`, which races the attempt against
  `EXTRACTION_BUDGET_MS = 5_000` (`boundedExtraction.ts:24`, race at `:79`). The save handler
  therefore does not hang for a minute. It burns the whole 5-second budget and returns
  `status: 'failed', reason: 'extraction timed out'`, so **every save of a `reddit.com` article URL
  loses its article body deterministically** whenever any Reddit host was recently touched. `POST
  /app-items/:id/open` (`app-items.$id.open.ts:34-35`) calls `extractArticle`, which takes no deps
  and carries no bound at all (`extraction.ts:51-55`), so **that** handler is the one held for the
  full 60 seconds. `/app-save` is Riverbed's core save action, so neither path is extraction-only
  plumbing and neither may be dropped later as if it were.

  **A losing attempt still charges the budget, which is a third reason to scope.** `politeWait`
  stamps `lastFetchPerHost` at `:179`, after the sleep at `:178` and before `guardedFetch` rechecks
  the abort signal at `:257`. An abandoned `/app-save` attempt therefore wakes up to 60 seconds
  later, pushes the Reddit group forward by another 60 seconds, and only then throws, with no
  request ever leaving the machine. An interactive save would repeatedly defer the background poller
  while contributing nothing on the wire.

  **The signature change has fallout at every existing call site, and this plan named none of them.**
  Once `guardedFetch` takes a scope, its three overload declarations and its implementation
  signature (`feedFetcher.ts:216-242`) all carry the parameter, and all five callers must supply a
  value: `fetchFeed` (`:342`), `fetchAndDiscover` (`:432`), `fetchArticleHtml` (`:457`),
  `fetchBinary` (`:487`) and `fetchPageHtml` (`:514`). `fetchBinary` and `fetchPageHtml` are in turn
  called from four places in the favicon resolver (`faviconResolver.ts:78,84,88,179`). Those two do
  not need `'interactive'` for correctness, because this step's favicon carve-out already stops them
  ever reaching a Reddit host, but they still need a value at every call site once the signature
  changes.

  **The scope parameter is REQUIRED, never defaulted.** A default turns a forgotten call site into a
  silent wrong-scope bug that typechecks and passes every existing test; required turns it into a
  `tsc` error. This matches the habit the codebase already has for exactly this hazard:
  `PerFeedResult.rateLimited` (`scopeRefresh.ts:49`) is required rather than optional, and the
  comment above it (`:44-48`) records the same reasoning.
- Charged **once per `guardedFetch` call, never per redirect hop.** `politeWait` sits inside the
  redirect loop (loop at `:253`, the `politeWait` call at `:256`) with `MAX_REDIRECTS = 5`, so a
  per-hop charge would let one feed iteration wait up to 360s against a ~300s `STALE_AFTER_MS`
  (`pollJobRecovery.ts:51`) and have its live cycle reclaimed. **This is real work with no existing
  mechanism behind it:** a redirect `continue` at `:270` re-enters the loop and charges `politeWait`
  again for the next hop, and the loop today carries no notion of "already charged on this call", so
  the implementer adds one.
- **The favicon resolver skips reddit.com hosts**, excluded **at the selection query**, not after
  selection. `resolveMissingFavicons` (`faviconResolver.ts:261-267`) selects domain-less subscribed
  feeds at `limit: BACKFILL_K` (20); a Reddit feed selected then skipped stays domain-less forever
  and occupies a slot permanently, so once ~20 subreddits exist no other feed is ever backfilled.
  `revalidateDueDomains` (`:209-232`) has the same shape at `REVALIDATE_K` (5), sorted by oldest
  `fetchedAt`. A Payload/Mongo `where` cannot parse a hostname and Step 1's predicate forbids a
  substring match, so **over-select-then-filter** (select `k + reddit_count`, filter in JS, take `k`)
  satisfies this.
- **The skip is of the network fetch, not the domain link.** `resolveFeedFavicon` is also called
  inline from the add path (`feedActions.ts:148`) and is what links `feeds.domain`. A Reddit feed
  still links an existing `domains` doc; only the outbound request is suppressed. With no such doc
  (a fresh database) the feed keeps the lucide fallback icon, which is accepted.
- **A wire-time log line, stamped inside `guardedFetch` at the moment of the `deps.fetchImpl` call
  (`feedFetcher.ts:258`)**, recording the host and the instant the request leaves the machine. No such
  line exists today, so it is an explicit deliverable of this step rather than an existing capability.
  It is the only production instrument that can observe this budget, for the reason recorded under
  `lastPolledAt` below.
- **Correct the stale docblock at `src/lib/feedClaim.ts:15-18`** as part of this phase. It states that
  `lastPolledAt` and `lastManualRefreshAt` are "written only AFTER the fetch completes". That is false
  of the value: the value is captured before the fetch (`pollFeeds.ts:79`) and only the write lands
  after. The wrong claim is what made the production data read as a spacing violation. The module's
  own conclusion (a read-based claim cannot work) is unaffected and stays.

**`lastPolledAt` cannot measure request spacing, so it cannot gate this budget.**
`fetchAndPersistFeed` captures `const now = new Date()` as its first statement (`pollFeeds.ts:79`) and
writes it into the update at `:101`. That is upstream of the claim insert, upstream of `fetchFeed`
(`:96`) and therefore upstream of `politeWait` (`feedFetcher.ts:256`). It marks when a feed's turn
began, not when its request left the machine. In the sequential loop (`pollFeeds.ts:237-239`) the gap
between two consecutive `lastPolledAt` stamps equals the whole duration of the *earlier* feed's turn,
including that turn's own politeness sleep. The first feed of a given host in a cycle finds a stale or
absent map entry, computes a negative wait at `feedFetcher.ts:177` and does not sleep, so its turn is
short and its same-host successor is stamped only a few hundred milliseconds later, then sleeps out
the remainder before touching the wire. Confirmed against production on 2026-08-06: same-host pairs
showed gaps of 161 ms (`www.reddit.com`), 584 ms (`github.com`) and 361 ms (`nlvcodes.com`), always on
the *first* pair of a same-host run, with every later pair at or above 2000 ms and the 2 s wire floor
honoured throughout. Those sub-2000 ms figures were an artifact of the instrument, not a violation.
A gate reading `lastPolledAt` therefore **fails a correct implementation**, which is why this step's
fake-timer unit tests are the authoritative instrument and any production read-back comes from the
wire-time log line above.

**Constraint: `politeWait` is check-then-act, so concurrent callers defeat the budget.** It reads
`lastFetchPerHost` at `feedFetcher.ts:176`, `await`s the sleep at `:178`, and writes the map only at
`:179`. N concurrent callers for one host all read the same value, all compute the same wait, all
sleep to the same instant, and all fire together. Raising the Reddit group from 2 s to 60 s widens
that race window 30 times. Three concurrency sources exist in the code today, all verified:

1. the scope-kick worker pool of 4 (`src/lib/scopeRefresh.ts:171`);
2. the per-feed manual refresh route (`src/app/app-feeds.$id.refresh.ts`);
3. job reclaim producing two concurrent `runPollCycle` runs. The phenomenon is explained in the
   heartbeat docblock (`src/lib/pollJobRecovery.ts:114`), which is prose, not the mechanism. The
   code that performs the reclaim is `reclaimStalePollJobs` (`:160-256`), whose
   `processing: false` write loop is at `:198-205`.

The per-feed claim (`src/lib/feedClaim.ts`) keys on the **feed**, not the host, so it does not prevent
two different Reddit feeds firing simultaneously.

**Step 5 is what removes the first two sources, so Step 5 is a prerequisite of Step 4 and must land in
the same change, not after it.** The step numbering is left alone so every cross-reference in this
file and in the spec still resolves; the two "Gated by" lines carry the corrected order instead.

**The third source is not removed by Step 5, and it defeats an in-process budget even on a single
replica.** Job reclaim can put two `runPollCycle` runs in one process, and both would pace against
their own view of the map. **Decided 2026-08-06 (see Clarifications): the in-process `Map` stays, and
this residual race is accepted.** It is rare, it is self-limiting (the reclaim window is bounded by
`STALE_AFTER_MS`), and the alternative, a database-backed lock keyed on host group, puts a round trip
in the fetch path for a failure mode measured at zero occurrences. The decision is contingent on the
single-replica confirmation still outstanding in the Risks section's third obligation; if that check
comes back with more than one replica, the `Map` is unsound for the ordinary case and not just the
rare one, and this decision is reopened.

**Verification:** `pnpm test` with fake timers —
- two poll fetches to `www.reddit.com` and `old.reddit.com` back to back are spaced ≥60s apart,
  measured on the test's fake clock at the fetch boundary, never on `lastPolledAt`;
- a non-Reddit host keeps 2s;
- **an `'interactive'`-scoped fetch to a reddit.com host is NOT subject to the 60s budget**, asserted
  against a preceding `'background'` fetch to the same host so the budget would otherwise be live;
- **a `'background'` fetch to a reddit.com host IS subject to it**, so the scope parameter cannot be
  defaulted the wrong way round and still pass;
- **a save-triggered extraction of a `reddit.com` article URL is NOT held by the budget**, driven
  through `extractArticleBounded` after a preceding `'background'` reddit fetch has made the budget
  live, asserting the extraction returns `status: 'ok'` and not `'extraction timed out'`;
- **an open-triggered extraction of a `reddit.com` article URL is NOT held by the budget** either,
  driven through `extractArticle`'s path, which has no bound of its own to hide the wait behind;
- one `guardedFetch` following 3 redirects to reddit.com charges the budget once;
- the favicon resolver issues no request to a reddit.com host;
- with 20 Reddit feeds present, a non-Reddit domain-less feed is still selected for backfill;
- a stale reddit.com domain doc does not occupy a revalidation slot;
- a newly added subreddit still has `feeds.domain` linked when the domain doc exists.

### Step 5 — Exclude Reddit from both refresh paths

**Gated by:** Step 3's tests pass. **This step no longer waits on Step 4, and Step 4 now waits on
it**, because the scope kick and the per-feed refresh route both fire concurrent same-host fetches
that a check-then-act `politeWait` cannot pace. Step 4 carries the full reasoning.

**What gets built:** Reddit-hosted feeds are excluded from **both** interactive paths, and excluded
feeds are not counted as failed in the kick's outcome aggregation:

1. the scope kick's fan-out (`src/lib/scopeRefresh.ts`);
2. the per-feed endpoint `POST /app-feeds/:id/refresh`
   (`src/app/app-feeds.$id.refresh.ts`), which calls `fetchAndPersistFeed(..., 'manual')` and is
   reachable from the Refresh button in `ManageFeedsPanel.tsx:210` (handler at `:102-108`). Left
   alone, a repeated tap breaks the once-per-day contract.

The per-feed endpoint returns `ok: true` carrying a named non-fetch outcome. Phase 3's AC 16a renders
it. `ok: false` would trip `setError('Refresh did not complete.')` at `:103-108`.

Consequence to state plainly: `rateLimitedAt` clears on the scheduled poll only for Reddit feeds.
Phase 1's manual clear still applies to every other throttling host.

**Verification:** `pnpm test` — a Reddit feed in scope produces no fetch call and a
Reddit-plus-healthy scope stays `ok`; the per-feed endpoint on a Reddit feed produces no fetch call
and returns the non-fetch outcome with `ok: true`.

### Step 6 — A Reddit 403 is a throttle

**Gated by:** Step 5's tests pass.

**What gets built:** an HTTP 403 from a host in the Reddit host class takes Phase 1's rate-limited
path — no counter increment, no failing mark, deferred `nextDueAt`. A 403 from any other host still
counts toward failing.

The carve-out rests on Riverbed always sending a valid User-Agent via `guardedFetch`
(`feedFetcher.ts:259`), which makes an IP-level block the only remaining explanation for a Reddit
403. Phase 0 Step 2 is what confirms that block is not permanent.

**Verification:** `pnpm test` — a reddit.com feed returning 403 leaves the counter unchanged and sets
`rateLimitedAt`; a non-Reddit feed returning 403 increments the counter.

### Step 7 — The migration

**Gated by:** Steps 1 to 6 pass and the full suite is green.

**What gets built:** `scripts/migrate-reddit-canonical.ts` — **TypeScript, not `.mjs`**, following
`scripts/backfill-favicons.ts`, because it must apply Step 2's matcher and a plain-JS script cannot
import it (it would hand-copy it and drift from the add path).

**The script never merges.** It performs no cross-document writes at all:

- **Population:** only docs Step 2's matcher recognizes as subreddit-shaped. A `/u/<name>`, a true
  multireddit or a comment feed is left completely untouched.
- **No collision** (no other doc in the collection maps to the same target canonical URL — so two
  docs both mapping to a target neither currently holds is a collision, not two safe rewrites):
  rewrite `url` and `canonicalUrl`, reset `consecutiveFailures` to 0, clear `rateLimitedAt`, clear
  **`etag` and `lastModified`** (they validate the OLD resource and `fetchFeed` sends them as
  `If-None-Match` / `If-Modified-Since` at `feedFetcher.ts:339-340`, so a stale validator could
  return a spurious 304 and leave the feed empty for a day per cycle), and spread `nextDueAt` as
  `now + i * 20 minutes`.
- **Collision:** change nothing. Print a report line naming each doc, its `url`, `canonicalUrl`,
  subscriber count and the target URL. Exit 0 with a non-empty report; a collision is an expected
  outcome, not a failure. Nick resolves those by hand.
- **Collision detection runs over every Reddit-shaped doc, including already-canonical ones**, even
  though the rewrite population excludes them. Scoping detection to the rewrite population would
  leave an already-canonical doc invisible as a partner and its twin's rewrite would violate the
  unique `canonicalUrl` index.

**Why no merge.** The merge would touch four collections behind four unique indexes —
`subscriptions ['user','feed']` (`Subscriptions.ts:85`), `items ['feed','guidHash']`
(`Items.ts:88`), `item-states ['user','item']` (`ItemStates.ts:52`) and `feeds.canonicalUrl`. Three
review rounds each found a further index the prose rule had not reached. At one user and 36 feeds,
hand-resolving a handful of docs costs minutes.

**Verification:** local seeded-Mongo gate (not CI — it needs the real unique indexes):
1. a lone `/r/sub/new/.rss` doc is rewritten in place, with `url` **and** `canonicalUrl` canonical, a
   zeroed counter, cleared `rateLimitedAt`/`etag`/`lastModified`, and `nextDueAt` spread;
2. `/r/sub/.rss` and `/r/sub/new/.rss` together: **neither modified**, both reported;
3. a `/u/<name>` doc and a comment-feed doc: untouched and absent from the report;
4. a second run: no further change;
5. an **already-canonical** doc plus a `/r/sub/.rss` doc for the same subreddit: neither modified,
   both reported.

Then run it against production and record the report in the Execution log.

### Step 8 — Full suite green

`pnpm typecheck && pnpm test`, plus the local gates from Steps 7. Any pre-existing failure recorded
here before the phase is called done.

## Traceability

| Spec AC | Proven by |
|---------|-----------|
| 8 | Step 2's form enumeration, case/order/duplicate collapse, comment-permalink pass-through, both-fields assertion |
| 9 | Step 3's interval tests (no override, 60, 720), first-fill timing, four write sites |
| 9a | Step 3's slot tests: stability, distribution, three distinct slots with a 429 mocked, no-drift at 24h, first stamp bound; plus the six bounded-retry tests, including the past-candidate hot-loop guard |
| 10 | Step 4's fake-timer spacing tests, the interactive-versus-background scope tests, per-call redirect charge, both favicon loops, domain link preserved |
| 11 | Step 5's scope-kick and per-feed endpoint tests |
| 12 | Step 6's Reddit-403 and non-Reddit-403 tests |
| 13 | Step 7's five seeded-Mongo gate cases |

## Risks

**⚠ READ FIRST — opened by Phase 0's measurement, 2026-08-06. Positions taken by the just-in-time
`/eng:review-plan` pass and Nick's Gate A decisions, same day. Read the Clarifications section for
the decisions themselves; this block is the reasoning behind them.**

Phase 0 swept all thirteen production Reddit feeds. Four of the five *solitary* polls that day
returned 429, one of them 2h45m after the previous Reddit request, and the poller managed one 200 in
thirteen attempts while a manual `curl` from the same host got 200 twice out of two. **Spacing may
therefore not be the load-bearing fix**, which puts AC 10 in question as this phase's main lever.

**Position taken 2026-08-06: AC 10 ships, but as hygiene rather than as the fix, and this file no
longer claims otherwise.** The evidence above, plus the same-day curl that returned 200 while the
poller got 429 on the identical feed, shows per-request spacing does not explain Reddit's behaviour
on its own. AC 10 still earns its place, because Phase 0 caught the poller firing eight Reddit feeds
in twelve seconds and Riverbed should not be generating its own bursts. But **the load-bearing fix in
this phase is AC 9 and AC 9a, the once-daily cadence and the deterministic slot**, and what makes the
residual 429 rate survivable is AC 12's 403 carve-out plus Phase 1's rule that a 429 is not a
failure. Do not expect AC 10 to drive the 429 count to zero, and do not treat it failing to as a
defect in this phase.

The sharp end is **AC 9a, not AC 4 or AC 5.** Both of those exempt the Reddit host class from this
phase onward in their own text, so a retry added there would be dead code for the one host class this
spec exists for, and every unit test would still pass. AC 9a stamps `nextDueAt` to the next
occurrence of `slot(feedId)`, and consecutive occurrences are 24 hours apart, so **one throttled
request costs a full day** — and since a fetch at slot `S` covers `[S-24h, S]`, `top/.rss?t=day`
never returns the missed window. Decide here whether AC 9a's stamp gains a bounded intra-day retry
offset before falling back to the next slot, or whether the loss is accepted and said out loud in
Phase 3's copy.

**Decided 2026-08-06: the stamp gains the bounded retry**, anchored to the slot rather than to
`rateLimitedAt`. The formula, its no-detection argument, its termination argument and the
past-candidate guard are all in Step 3 point 2, with tests in that step's Verification list. The
first form of this decision anchored the candidate to `rateLimitedAt` and was revised the same day
when review round 2 showed it never terminates: it gives four fetches a day forever on a permanently
blocked feed. **The revision is the whole reason the anchor matters, so do not "simplify" it back.**
Phase 3's copy therefore does not need to explain a lost day, but it does still need to explain a
feed that is throttled all day, which is a different sentence.

**Second suspect, tested and REJECTED by measurement, 2026-08-06.** The hypothesis was that the
poller and `curl` are not the same request: `fetchFeed` sends `If-None-Match` and `If-Modified-Since`
from the feed's stored validators (`feedFetcher.ts:339-340`) and `guardedFetch` uses
`redirect: 'manual'`, while the curls sent neither header, so Reddit might throttle conditional
requests differently and spacing would not be the lever at all. Two measurements refute it. First,
**0 of the 13 production Reddit feeds carry an `etag` or a `lastModified`**, where 20 of the 54 total
feeds do; `fetchFeed` has therefore never sent `If-None-Match` or `If-Modified-Since` to Reddit, and
the poller's request was never different from `curl` in that respect. Second, a curl from the
production host carrying Riverbed's exact `User-Agent` and `--max-redirs 0` (matching
`guardedFetch`'s `redirect: 'manual'`) to `https://www.reddit.com/r/programming.rss` returned
**HTTP 200**, on a day the poller received 429 on that same feed, so the request *shape* is not the
differentiator either. Consequence: AC 13a's clearing of `etag` and `lastModified` remains correct as
defensive hygiene, and it is a no-op for the current production population. This paragraph stays as
the record of a hypothesis that was tested and rejected.

**Third obligation, and AC 10 may not be implemented before it is met.** AC 10's shared 60-second
budget is an in-process `Map` (`feedFetcher.ts:173`), which is only sound while exactly one process
owns polling. Phase 0 could not establish that from timing evidence and deliberately did not claim
to. Run the check the deploy plan already specifies, and paste the output into this file's Execution
log:

```
docker service inspect <service> --format 'replicas={{.Spec.Mode.Replicated.Replicas}} order={{.Spec.UpdateConfig.Order}}'
```

It must read `replicas=1 order=stop-first` (`docs/plans/riverbed-v1-phase-6-deploy.md:406`, `:822`).
A second instance would poll unpaced, every fake-timer unit test on one module instance would still
pass, and production would keep returning 429.

**✅ MET 2026-08-06. Nick read both values from the Dokploy dashboard and reports `replicas=1` and
`order=stop-first`.** Attributed to his dashboard read, not to a measurement taken here; the shell
route stayed closed throughout (see below). Setting the Order required also supplying
`updateConfigSwarm.Parallelism`, which Dokploy validates as a required number and the form was
submitting as undefined; it was set to 1. **Step 4's precondition is therefore satisfied and the
in-process `Map` decision stands.** The rest of this block is kept as the record of why the check was
hard to get, so the next person does not repeat the dead end.

**The shell route was closed.** The `docker` command above was attempted from main-box over SSH and could not run: the
account is not in the `docker` group and `sudo` requires a password, so the socket at
`/var/run/docker.sock` is unreadable. Traefik's dynamic config
(`/etc/dokploy/traefik/dynamic/riverbed-app-ljktrg.yml`) points at a single swarm service VIP, which
load-balances across replicas transparently and therefore reveals nothing about the count.

**The route that worked, and it needs no shell access:** the Dokploy dashboard exposes both values
for the `riverbed-app-ljktrg` app, per `docs/plans/riverbed-v1-phase-6-deploy.md:368-370`. **Advanced
→ Cluster Settings** gives the replica count and **Advanced → Swarm Settings → Update Config** gives
the Order. Re-run this check if the deployment topology ever changes: if it reads anything other than
`replicas=1`, the in-process `Map` decision recorded in Step 4 is reopened and a database-backed lock
becomes the design.

**Constraint on any answer to the AC 9a question above: it must need no detection.** That is AC 9a's
whole reason for existing — it was reached after three rounds of blocking findings on one-time phase
shifts (F1, G1/G2, H1), and the spec records that detection is where every one of them broke. A retry
implemented as a counter, a per-day marker, or any new state field re-opens that stall. Keep it a
pure function of the feed id, the clock, and fields that already exist (`rateLimitedAt` from AC 3 is
available and is a date). **Answered 2026-08-06: the bounded retry in Step 3 point 2 satisfies this.
It reads only the feed id, the clock and `rateLimitedAt`, and adds no state.**

Full evidence tables are in the spec's Open questions and in `phase-0-measure-production.md` Step 1a.

| Risk | Fallback |
|------|----------|
| The migration's collision report is large, so hand resolution is not "a few minutes" | The report is read before anything is changed. If it is large, stop and reconsider a scripted merge as its own spec, with the four indexes designed in rather than described. |
| Keying `politeWait` on a host group changes spacing for unrelated hosts | The group function is the identity for every host outside the Reddit class; Step 4 asserts non-Reddit hosts keep 2s. |
| A 60s wait inside the poll loop trips the stale-job reclaim | One 60s wait per feed iteration against ~300s `STALE_AFTER_MS`, with a heartbeat per iteration. Step 4's per-call (not per-hop) rule is what keeps this true through redirects. |
| The slot hash distributes badly and concentrates feeds | Step 3 asserts distribution across the grid. A concentrated hash is a one-line change; the design tolerates collisions by construction. |
| Excluding Reddit from favicon resolution regresses icons for subreddits added later | Step 4 preserves the domain link and only suppresses the network fetch; the fallback icon is the accepted worst case. |
| The single-replica check cannot be run, so Step 4 stalls | The shell route is already closed (no docker group, sudo needs a password). The Dokploy dashboard gives the same two values with no shell at all: **Advanced → Cluster Settings** and **Advanced → Swarm Settings → Update Config** (`docs/plans/riverbed-v1-phase-6-deploy.md:368-370`). If neither route is available, Step 4 is deferred out of this phase and AC 10 moves to a follow-up; Steps 1, 2, 3, 5, 6 and 7 still close six of this phase's seven ACs. |
| The bounded retry raises outbound Reddit load, the thing this spec exists to reduce | The ceiling is **two attempts a day per throttled feed, recurring** (not a one-time total), against thirteen feeds, and only while a feed carries a live `rateLimitedAt`. That is double the daily cadence, not quadruple, because the candidate is anchored to the slot. If measured 429 rates get worse after this lands, `RATE_LIMIT_RETRY_OFFSET_MINUTES` is a single constant and removing the retry is deleting one `min`. |
| A permanently blocked subreddit never earns the failing mark, because `rateLimitedAt` re-stamps well inside Phase 1's 72h suppression window | Accepted and surfaced rather than fixed here. This follows from a daily cadence meeting Phase 1's suppression rule and is not caused by the retry: a once-daily poll alone re-stamps every 24h. The user-facing answer is the spec's **AC 14** (Phase 3), which already requires Manage feeds to show a rate-limited feed in a distinct state with copy explaining it. **AC 15 deliberately keeps the sidebar and scope strip clean**, so Manage feeds is the only surface that tells the user, by design. Phase 3 carries one addition: AC 14's copy must read sensibly when `rateLimitedAt` is arbitrarily old, because for a permanently blocked feed it always will be. |

## Verification

Run before calling this phase done:

1. `pnpm typecheck` and `pnpm test` — green.
2. Every accepted subreddit form canonicalizes to one identical URL, in both `url` and
   `canonicalUrl`.
3. Step 4's fake-timer unit tests are the authoritative instrument for the budget: two poll fetches to
   different reddit.com subdomains are spaced ≥60s apart on the fake clock, and a non-Reddit host
   stays 2s. **Do not gate this on production `lastPolledAt`.** That value is captured before the
   fetch (`pollFeeds.ts:79`), so consecutive same-host stamps read roughly 0.2s on the first pair of a
   cycle even when the budget is working perfectly, and the earlier form of this item therefore failed
   a correct implementation. Any production read-back comes from the wire-time log line Step 4 adds
   inside `guardedFetch` at the `deps.fetchImpl` call (`feedFetcher.ts:258`).
4. Neither refresh path fetches a Reddit feed.
5. An `'interactive'`-scoped fetch to a reddit.com host is not held by the 60s budget; a
   `'background'` one is.
6. Three consecutive rate-limited cycles against one Reddit feed doc, run sequentially with read-back
   between them, stamp `S+6h`, `S+24h`, `S+30h`. **Not** `S+6h`, `S+12h`, `S+18h`, which is what an
   implementation anchored to `rateLimitedAt` produces and is the defect this test exists to catch.
   A candidate already in the past stamps the plain slot, strictly in the future.
7. A Reddit 403 leaves the counter unchanged; a non-Reddit 403 increments it.
8. The migration gate passes all five seeded cases, and the production run's report is recorded.
9. `pnpm generate:types` run if any collection field changed.
10. A save-triggered extraction of a `reddit.com` article URL is not held by the budget, and neither
    is the unbounded open path.
11. The single-replica confirmation is recorded. ✅ Done 2026-08-06: `replicas=1`, `order=stop-first`,
    read by Nick from the Dokploy dashboard.

## Clarifications

### Session 2026-08-06

Three decisions taken by Nick at Gate A, and two questions closed by measurement rather than by
decision. Each one is also applied into the steps it touches; this section is the index, not the
specification.

| # | Question | Decision | Applied in |
|---|----------|----------|-----------|
| 1 | Does AC 9a's stamp gain a bounded intra-day retry, or is the lost day accepted? | **Bounded retry.** `nextDueAt` takes the earlier of the next slot and one retry candidate, guarded so a past candidate falls back to the plain slot. **Revised later the same day (row 4) after review round 2.** | Step 3 point 2 and its Verification list; Traceability AC 9a; Risks |
| 2 | The 60s budget is an in-process `Map`, and single-instance ownership is unconfirmed. Keep it, move to a database-backed lock, or defer AC 10? | **Keep the `Map`**, contingent on confirming `replicas=1 order=stop-first`. **✅ Confirmed 2026-08-06 from the Dokploy dashboard, so the contingency is discharged.** Step 5 lands in the same change, which removes two of the three concurrency sources. The third, job reclaim, is an accepted residual risk. Re-run the check if the topology ever changes. | Step 4's concurrency constraint; Client / external dependencies; Risks table and third obligation |
| 3 | An interactive add of a non-subreddit Reddit URL could block on the 60s budget. Thread a scope parameter, or widen the add path's Reddit skip? | **Thread a scope parameter**, `'background' \| 'interactive'`, from `fetchAndPersistFeed` and `addFeedForUser` down to `politeWait`. It is the general fix and it implements a claim the spec already makes but nothing backs. Review round 2 then found the add path is not the worst case: the extraction path reaches the same budget from `POST /app-save` and from the unbounded `POST /app-items/:id/open`. The parameter covers all of them. | Step 4's first bullet and its Verification list; Traceability AC 10 |
| 4 | Review round 2: the row-1 retry never terminates, because `rateLimitedAt` re-stamps on every 429 and the candidate walks forward with it. That is four fetches a day forever on a permanently blocked feed. | **Anchor the candidate to the slot, not to `rateLimitedAt`**, which becomes a boolean gate only. Steady state is two attempts a day, still detection-free and still no new state. | Step 3 point 2 (the anchor note is the load-bearing part); its Verification list, where the sequential three-cycle test is what catches a regression; Risks table |
| 5 | A permanently blocked subreddit re-stamps `rateLimitedAt` well inside Phase 1's 72h suppression window, so it never earns the failing mark and reads as healthy. | **Accept it and surface it in Phase 3.** No spec change is needed: **AC 14** already requires Manage feeds to show a rate-limited feed in a distinct state with explanatory copy, and **AC 15 deliberately keeps the sidebar and scope strip clean**. This is inherent to a daily cadence meeting Phase 1's rule, not caused by the retry, since a once-daily poll alone re-stamps every 24h. Phase 3 carries one addition, not a new AC: AC 14's copy must read sensibly when `rateLimitedAt` is arbitrarily old. | Risks table; carried to Phase 3 |

Closed by measurement, not by decision:

- **The conditional-request hypothesis is refuted.** 0 of the 13 production Reddit feeds carry an
  `etag` or a `lastModified`, so `fetchFeed` has never sent a conditional header to Reddit, and a
  curl carrying Riverbed's exact `User-Agent` and `--max-redirs 0` returned 200 on a day the poller
  got 429 on that same feed. The request shape is not the differentiator. Recorded in Risks.
- **The apparent politeness-spacing violation was an instrument artifact.** Production `lastPolledAt`
  is captured before the fetch (`pollFeeds.ts:79`), so it measures when a feed's turn began, not when
  its request left the machine. The 2 s wire floor was honoured throughout. This invalidated the
  phase's own production-facing spacing gate, which has been rewritten. Recorded in Step 4.

Nothing in this phase is left flagged "decide during implementation," and no external dependency
remains outstanding except production database access at Step 7, which is needed to close AC 13 and
nothing else.

**Carried to Phase 3, so it is not lost when this file stops being read:**

- AC 14's copy must read sensibly for a `rateLimitedAt` of arbitrary age (row 5). For a permanently
  blocked subreddit it always will be old, and Manage feeds is the only surface that tells the user.
- The daily cadence means a newly added subreddit shows nothing for up to a day. That is AC 16's
  notice, and it is now a stronger requirement than when Phase 3 was drafted.

## Execution log

**Baseline before any Phase 2 code, 2026-08-06.** `pnpm typecheck` clean, `pnpm test` green at
**44 files / 704 tests**. Recorded so a later failure cannot be mistaken for pre-existing.

**Precondition, single-replica ownership (Step 4's gate): MET 2026-08-06.** Nick read the Dokploy
dashboard for `riverbed-app-ljktrg` and reports **`replicas=1`** and **`order=stop-first`**.
Attributed to his dashboard read; the shell route was closed throughout (the account on main-box is
not in the `docker` group and `sudo` needs a password, so `/var/run/docker.sock` was unreadable, and
Traefik's dynamic config points at a swarm service VIP that hides the replica count). Setting the
Order additionally required `updateConfigSwarm.Parallelism`, which Dokploy validates as a required
number and its form submitted as undefined; set to 1.

### Step 1 — The host-class predicate — PASSED 2026-08-06

Built `src/lib/redditHostClass.ts`, exporting `isRedditHostname(hostname)` and `isRedditUrl(input)`.
Compares the parsed hostname against `reddit.com` or a `.reddit.com` suffix, lowercased, with a
trailing root dot stripped. An unparseable input is NOT in the class, so a bad value surfaces as a
feed missing the daily cadence rather than being silently exempted.

Gate, `pnpm vitest run src/lib/redditHostClass.test.ts`:

```
Test Files  1 passed (1)
     Tests  25 passed (25)
```

Covers the apex, `www.`/`old.`/`np.`/`oauth.` subdomains, mixed case, a fully-qualified root dot,
and the exclusions `notreddit.com`, `reddit.com.evil.test`, `reddit.org`, `reddit.com.br`, the empty
string and four unparseable inputs.

**Mutation check** (the substring footgun, which is the only way this predicate fails dangerously):
replacing the comparison with `host.includes(REDDIT_APEX)` fails **5 of 25** tests. The exclusion
cases are load-bearing, not decoration.

### Step 2 — Subreddit canonicalization — PASSED 2026-08-06

Built `src/lib/redditCanonical.ts`, exporting `subredditOf`, `subredditFeedUrl` and
`canonicalizeSubredditUrl`. `canonicalizeFeedUrl` was NOT touched; its dedupe-key contract is
intact.

**Deviation from the plan's letter, and it is deliberate.** The plan said the rewriter is applied
"before `canonicalizeFeedUrl`". It is applied at the TOP of `addFeedForUser` (`feedActions.ts:61`),
before the add-path fetch, rather than immediately before the canonicalize call. Both satisfy the
"before" wording, but only the earlier placement makes the both-fields requirement structural: the
fetch, the stored `url` and the `canonicalUrl` key all read one variable, so there is no way to
rewrite the key and forget the URL. It also means the add fetches the endpoint it is about to store.

**Second shape handled that the plan's accepted-forms list did not enumerate:** `/r/<sub>.rss`, with
no slash before the extension. Production holds both this and `/r/<sub>/.rss` as distinct
`canonicalUrl` values (7 of the 13 Reddit feeds use the bare form, e.g.
`https://www.reddit.com/r/webdev.rss`). A subreddit name cannot contain a dot, so stripping a
trailing `.rss` off the name segment is unambiguous. Without this the migration would have left more
than half the population untouched.

Gates:

```
pnpm vitest run src/lib/redditCanonical.test.ts   ->  1 passed,  38 tests
pnpm vitest run src/lib/feedActions.test.ts       ->  1 passed,  11 tests
```

`redditCanonical.test.ts` covers all fourteen accepted forms, the case/order/duplicate collapse
(`/r/Programming` = `/r/programming`, `/r/rust+programming` = `/r/programming+rust`, `/r/rust+rust` =
`/r/rust`), idempotence on its own output, and thirteen pass-through cases including a comment
permalink with and without `.rss`, `/u/` and `/user/` feeds, a wiki page, an unrecognized listing,
an over-deep path, and the two lookalike hosts.

`feedActions.test.ts` gained the persistence assertions: five input shapes each producing
`url` **and** `canonicalUrl` equal to `https://www.reddit.com/r/rust/top/.rss?t=day`, a check that
`fetchFeed` is called with the canonical endpoint rather than the typed URL, and two
leave-alone cases. The OPML import inherits this, since `importOpml` routes through the same
`addFeedForUser`.

**Mutation check** of the both-fields rule, which is the defect the plan explicitly warns about:
moving the rewrite so it feeds only `canonicalizeFeedUrl` and leaves `feed.url` raw fails **6 of 11**
tests in `feedActions.test.ts`.

Full suite after this step: `pnpm typecheck` clean, `pnpm test` **46 files / 775 tests** passed
(from the 44 / 704 baseline).

### Step 3 — Daily cadence, slots and the bounded retry — PASSED 2026-08-06

Built `src/lib/redditSchedule.ts`: `slotOf`, `mostRecentSlotOccurrence`, `nextSlotOccurrence` and
`redditNextDueAt`, plus `redditFloor` exported from `pollFeeds.ts`.

**All four `nextDueAt` write sites now respect the schedule:**

| Site | What changed |
|---|---|
| `pollFeeds.ts` rate-limited branch | Stamps `redditNextDueAt(id, now, true)` for a Reddit feed. `Retry-After` and the effective interval play no part, per the AC 4 exemption. |
| `pollFeeds.ts` normal-outcome branch | Stamps `redditNextDueAt(id, now, markLive)`, where `markLive` mirrors what this poll's own observation did to `rateLimitedAt`: a resolved fetch (`status > 0`) cleared it, a transport failure (`status 0`) left it alone. |
| `feedActions.ts` add path | A new Reddit feed is due immediately instead of in one hour. Non-Reddit keeps the hour. |
| `scripts/stagger-next-due.ts` | Reddit excluded from the subscribed-feed POPULATION, so `n`, the spread and both read-back gates all derive from the filtered list. Filtering only at the write loop would have left the null gate counting feeds it deliberately did not write, failing and exiting 1. |

The floor is applied via `redditFloor` at both `effectiveIntervalMinutes` call sites, not by re-cutting
that function. For a Reddit feed the value now only reaches the failure log line, since the slot is
what sets `nextDueAt`; it is still floored so the log cannot report an interval the scheduler will not
honour.

Gates:

```
pnpm vitest run src/lib/redditSchedule.test.ts            ->  1 passed, 15 tests
pnpm vitest run src/lib/pollFeedsRedditSchedule.test.ts   ->  1 passed,  6 tests
pnpm vitest run src/lib/feedActions.test.ts               ->  1 passed, 13 tests
```

The cycle-level file drives the real `runPollCycle` against a Payload double that merges updates the
way Mongo does. It covers three feeds in distinct slots with a 429 mocked for one (so both write
sites run in a single cycle), the 1440-minute recurrence with no drift, a sub-daily
`pollIntervalMinutes` override being ignored, a non-Reddit feed keeping its hourly interval, a
23-hour `Retry-After` being ignored on a Reddit feed, and `consecutiveFailures` surviving a Reddit
429 untouched.

**Two mutation checks, both on the anchor, which is the one thing in this step that is easy to get
wrong and impossible to see in review:**

Re-anchoring the retry candidate to the poll instant rather than to the slot, which is exactly what a
`rateLimitedAt`-derived implementation does, fails **2 of 15** tests in `redditSchedule.test.ts`:
the sequential three-cycle termination test (it produces `S+6h, S+12h, S+18h` instead of
`S+6h, S+24h, S+30h`) and the test that three poll instants in one slot day all give one answer.
The first of those was the only discriminator until the second was strengthened; as originally
written it compared two feeds at the SAME instant, which the defective implementation also satisfies.

**Two defects found in my own tests by running them, both fixed:**

1. Two assertions asserted the bounded retry applied without pinning the clock to the feed's slot.
   For a feed whose slot is more than 6 hours back the guard correctly returns the next slot, so the
   tests were asserting the wrong value roughly three-quarters of the time. Both now pin the clock
   with `mostRecentSlotOccurrence`.
2. `runPollCycle` takes `(payload, heartbeat)` and the new tests passed one argument. **Vitest ran
   them green; `tsc` caught it.** Worth recording: the suite alone would have shipped this.

Full suite: `pnpm typecheck` clean, `pnpm test` **48 files / 798 tests**.

### Step 5 — Exclude Reddit from both refresh paths — PASSED 2026-08-06

Run before Step 4, per the revised gating.

**The scope kick** (`scopeRefresh.ts`): a Reddit-hosted feed is recognized inside the worker and
pushed as a result with every flag false and a new `skipped: true`, without ever calling
`fetchAndPersistFeed`. `PerFeedResult.skipped` is **required, not optional**, following the
`rateLimited` precedent in the same file: an omitted field would default the exclusion off and
silently restore "Could not reach some feeds". That discipline paid immediately, since `tsc` failed
on five existing fixtures the moment the field landed.

**The per-feed endpoint** (`app-feeds.$id.refresh.ts`): returns `ok: true` with
`outcome: REDDIT_NON_FETCH_OUTCOME` (`'reddit-scheduled'`, exported from `redditHostClass.ts` so the
endpoint, the panel and the tests cannot drift onto three spellings). `ok: false` would trip
`setError('Refresh did not complete.')` in `ManageFeedsPanel.tsx`, which is the wrong thing to tell
someone whose feed is working as designed.

**One decision taken during implementation, worth flagging:** the Reddit check sits **before**
`assertRefreshAllowance`, so a tap that performs no fetch does not spend the user's 60-second budget
for that feed. The plan did not specify an order.

Gates:

```
pnpm vitest run src/lib/scopeRefreshReddit.test.ts  ->  1 passed,  3 tests
pnpm vitest run src/lib/scopeRefresh.test.ts        ->  1 passed, 17 tests
```

The aggregation tests cover a Reddit-only scope staying `ok`, a Reddit-plus-healthy scope staying
`ok`, new items still surfacing, a skipped feed never reading as `all-throttled`, and the paired
negative that a genuine failure alongside a skipped feed still reports `failed`.

The behavioural tests drive the real `runScopeRefresh`: no fetch at all for a Reddit-only scope, and
for a mixed scope exactly one fetch **against the right feed** (asserted on the argument, not just
the call count, since a count-only test passes with the exclusion inverted).

**Mutation check:** deleting the exclusion block fails **2 of 3** behavioural tests. The third,
which asserts a skipped feed still counts toward `result.feeds`, correctly survives, because scope
size is not what the exclusion changes.

Full suite: `pnpm typecheck` clean, `pnpm test` **49 files / 806 tests**.

### Step 6 — A Reddit 403 is a throttle — PASSED 2026-08-06

One line, at the single place the flag is computed (`pollFeeds.ts`):

```
const rateLimited = result.status === 429 || (result.status === 403 && isRedditUrl(feed.url))
```

Setting it there rather than adding a branch downstream is what makes the whole of Phase 1 apply
with no further change: `rateLimitedAt` gets set, `consecutiveFailures` is left exactly as found, the
failing mark stays suppressed, and the poll cycle's rate-limited branch stamps the slot schedule
including the bounded retry.

Gate, `pnpm vitest run src/lib/pollFeedsRedditSchedule.test.ts` — 9 tests. A Reddit 403 leaves a
seeded counter of 4 untouched and stamps slot + 6h; it sets `rateLimitedAt`; and a 403 from
`example.com` still increments 4 to 5.

**Mutation check, both directions, which is what makes this pair meaningful:**

| Mutation | Result |
|---|---|
| Drop the Reddit carve-out (`status === 429` only) | **2 fail** |
| Widen it to every host (`status === 429 \|\| status === 403`) | **1 fails** (the paired negative) |

The second direction is the one worth having. Without it, "a Reddit 403 is a throttle" could be
implemented as "a 403 is never a failure", which would hide genuine auth walls on every other host
in the reader, and the first mutation alone would not notice.

**One test defect found by running it:** the non-Reddit assertion expected `rateLimitedAt` to be
absent. It is `null`, because a 403 is a RESOLVED fetch (`status > 0`) and Phase 1's rule actively
clears the mark rather than leaving it alone. The assertion was wrong, not the code.

Full suite: `pnpm typecheck` clean, `pnpm test` **49 files / 809 tests**.

### Step 4 — The shared 60-second budget — PASSED 2026-08-06

Landed as three independently-green commits rather than one, so a stall could never leave a
half-threaded signature on the branch.

**4a, the budget.** `politeWait` keys on `hostGroupOf(hostname)`, which collapses every reddit.com
host onto one key and is the identity for everything else. Charged **once per call per group** via a
`chargedGroups` set inside the redirect loop; per group rather than a boolean so a redirect crossing
to a genuinely different host still pays that host's politeness. Adds `deps.onWireFetch`, stamped at
the instant a request leaves the machine, which is **the only point in the system where this budget
is observable at all**.

**4b, the scope.** `FetchScope = 'background' | 'interactive'` threaded from `fetchAndPersistFeed`
(mapping its existing `source`) and `addFeedForUser` down through all five wrappers to `politeWait`.
Required, never defaulted, so a missed call site is a `tsc` error. An interactive fetch still updates
the shared map, since a real request went out; it just does not wait the 60 seconds.

**4c, the favicon carve-out.** Three separate guards, because there are three separate ways in:
`resolveIcon` returns null for a Reddit site URL (suppressing the network call, not the domain link);
`revalidateDomain` returns early for a Reddit `sourceUrl`; and both bounded selection queries
count Reddit-ish candidates with a cheap over-approximating `contains`, widen `limit` by that many,
then filter with the real predicate and take K.

**The worst defect this step avoided, and it is not the one the plan led with.** The plan named the
add path. Review round 2 found the extraction path is worse: a Reddit self-text post's article URL
is itself a reddit.com URL, and extraction runs synchronously from `POST /app-save` and from
`POST /app-items/:id/open`, which carries no bound at all.

**A hole found during implementation and closed by 4c.** `revalidateDomain` has two callers, and the
scope threading gave it `'background'` uniformly, but `resolveFeedFavicon` calls it on the
INTERACTIVE add path. An add whose favicon origin was Reddit and past its TTL would have blocked the
handler for 60 seconds. That is precisely the defect the scope threading exists to prevent, arriving
by the one route the scope could not describe. The `revalidateDomain` guard closes it.

Gates:

```
pnpm vitest run src/lib/feedFetcherRedditBudget.test.ts  ->  1 passed,  8 tests
pnpm vitest run src/lib/faviconResolverReddit.test.ts    ->  1 passed,  5 tests
```

**Six mutation checks, all killed:**

| Mutation | Result |
|---|---|
| Charge per hop instead of per call | 1 fails |
| Key on hostname instead of group | 3 fail |
| `spacingFor` always charges the Reddit budget | interactive test fails |
| `spacingFor` never charges it | background test plus the subdomain test fail |
| Selection queries take `limit: k` (skip after selection) | **2 fail** |
| Drop the `resolveIcon` guard / drop the `revalidateDomain` guard | 1 fails each |

The fifth is the one that matters most: it is the difference between excluding at the selection query
and skipping after selection, and skipping after selection would mean that once about twenty
subreddits exist, no other feed in the install is ever backfilled again.

Full suite: `pnpm typecheck` clean, `pnpm test` **51 files / 822 tests**.

### Step 7 — The migration — gate PASSED 2026-08-06, production run pending Nick

Built `scripts/migrate-reddit-canonical.ts` (TypeScript, so it imports the add path's own
`subredditOf` rather than hand-copying it) and `scripts/gate-reddit-migration.mjs`.

**The gate found a real defect, and it is the exact defect a migration must never have.**
`pnpm payload run <script> --commit` does **not** forward the flag: `process.argv` never sees it, so
the script took the dry-run path, wrote nothing, and reported success. Every case-1 assertion failed
while the collision cases "passed", because those assert that nothing was modified and a silent
no-op satisfies them. The switch is now `MIGRATE_COMMIT=1`, and the gate asserts that a commit run
does not print `DRY RUN`, so the switch cannot quietly come unwired again.

Gate, `node scripts/gate-reddit-migration.mjs` against local seeded Mongo: **20 assertions, all
passed.** It seeds real docs behind the real unique indexes, runs the real script as a child process,
reads back from Mongo directly, and removes only the docs it created.

| Case | Covers |
|---|---|
| 1 | A lone `/r/sub/new/.rss` doc: `url` **and** `canonicalUrl` canonical, counter zeroed, `rateLimitedAt`, `etag` and `lastModified` all cleared, `nextDueAt` spread |
| 2 | Two non-canonical docs for one subreddit: neither modified, both reported by id |
| 3 | A `/u/<name>` doc and a comment-feed doc: untouched and absent from the report |
| 4 | A second run: no further change, and `nextDueAt` is not re-stamped |
| 5 | An **already-canonical** doc plus a non-canonical twin: neither modified, collision reported |
| extra | Anti-vacuity: a dry run writes nothing, so the other cases cannot pass against a script that never writes |

Case 5 is the one that justifies detecting over every Reddit-shaped doc rather than over the rewrite
population. An already-canonical doc is outside the rewrite population, so population-scoped
detection would miss it as a partner and the twin's rewrite would violate the unique `canonicalUrl`
index.

**Production dry run, 2026-08-06:**

```
migrate-reddit: 54 feeds scanned, 13 subreddit-shaped
migrate-reddit: 13 feed(s) safe to rewrite
  https://www.reddit.com/r/programming.rss   ->  .../r/programming/top/.rss?t=day
  https://www.reddit.com/r/typescript.rss    ->  .../r/typescript/top/.rss?t=day
  https://www.reddit.com/r/selfhosted.rss    ->  .../r/selfhosted/top/.rss?t=day
  https://www.reddit.com/r/reactjs.rss       ->  .../r/reactjs/top/.rss?t=day
  https://www.reddit.com/r/nextjs.rss        ->  .../r/nextjs/top/.rss?t=day
  https://www.reddit.com/r/devops.rss        ->  .../r/devops/top/.rss?t=day
  https://www.reddit.com/r/cscareerquestions.rss -> .../r/cscareerquestions/top/.rss?t=day
  https://www.reddit.com/r/ExperiencedDevs.rss -> .../r/experienceddevs/top/.rss?t=day
  https://www.reddit.com/r/webdev.rss        ->  .../r/webdev/top/.rss?t=day
  https://www.reddit.com/r/astrojs.rss       ->  .../r/astrojs/top/.rss?t=day
  https://www.reddit.com/r/technews/.rss     ->  .../r/technews/top/.rss?t=day
  https://www.reddit.com/r/PayloadCMS/.rss   ->  .../r/payloadcms/top/.rss?t=day
  https://www.reddit.com/r/technology/.rss   ->  .../r/technology/top/.rss?t=day
migrate-reddit: DRY RUN, nothing written.
```

**ZERO collisions.** The Risks table's "the collision report is large, so hand resolution is not a
few minutes" fallback does not fire, and the scripted-merge escape hatch is not needed. All 13
production Reddit feeds rewrite cleanly.

Note both stored shapes are present and both are handled: ten feeds use `/r/<sub>.rss` (no slash) and
three use `/r/<sub>/.rss`. Handling only the shape the plan enumerated would have migrated three of
thirteen. Case-folding is visible in the output (`ExperiencedDevs` to `experienceddevs`,
`PayloadCMS` to `payloadcms`), which is what stops one subreddit occupying two feed docs.

**Production COMMIT run, 2026-08-06, authorised by Nick: `migrate-reddit: rewrote 13 feed(s)`.**

Read back from production Mongo directly, not from the script's own output:

```
reddit feeds: 13
url === canonicalUrl on all: true
all on canonical endpoint:   true
counters all zero:           true
rateLimitedAt all null:      true
etag/lastModified cleared:   true
distinct canonicalUrl:       13
```

`nextDueAt` spread 20 minutes apart from 21:18Z to 2026-08-07T01:18Z. Thirteen distinct
`canonicalUrl` values across thirteen feeds confirms no two subreddits collapsed onto one key, which
is the failure the case-folding and `+`-sorting rules exist to prevent.

**Idempotence confirmed against production:** an immediate second dry run reports
`13 subreddit-shaped, 0 feed(s) safe to rewrite`.

⚠ **The running production build is still the pre-Phase-2 image.** The data now points at the
canonical endpoints, but the deployed code does not yet carry the daily cadence, the slot schedule,
the 60-second budget or the 403 carve-out. Until this branch is deployed, those feeds poll on the old
2-hour cadence against the new URLs. That is strictly better than before (the endpoint is correct and
the counters are clean) but it is not the contract this phase specifies.

### Step 8 — Full suite green — PASSED 2026-08-06

```
pnpm typecheck                        ->  clean
pnpm test                             ->  51 files, 822 tests passed
node scripts/gate-reddit-migration.mjs -> GATE PASSED (20 assertions)
git status --short src/payload-types.ts -> empty
```

From a 44 files / 704 tests baseline at the start of the phase: **+7 files, +118 tests.** No
pre-existing failure was found, and none was introduced.

`pnpm generate:types` was **not needed and not run**: this phase added no collection field. That is
worth stating rather than leaving implicit, because the Verification list asks for it conditionally
and this worktree has no `.env`, so a needless run would have silently rewritten every ID in
`src/payload-types.ts` from string to number.

### Verification checklist, against the list at the top of this file

| # | Item | Result |
|---|---|---|
| 1 | `pnpm typecheck` and `pnpm test` green | ✅ 51 files / 822 tests |
| 2 | Every accepted subreddit form canonicalizes to one URL, in both fields | ✅ 38 unit tests plus 5 persistence assertions |
| 3 | Reddit subdomains spaced ≥60s on the fake clock, non-Reddit stays 2s | ✅ `feedFetcherRedditBudget.test.ts` |
| 4 | Neither refresh path fetches a Reddit feed | ✅ `scopeRefreshReddit.test.ts` AND `app-feeds.$id.refresh.test.ts` (the endpoint test was missing; added after the review caught it) |
| 5 | Interactive not held by the budget, background is | ✅ both directions mutation-checked |
| 6 | Three sequential rate-limited cycles stamp `S+6h`, `S+24h`, `S+30h` | ✅ the termination test |
| 7 | Reddit 403 leaves the counter unchanged, non-Reddit 403 increments | ✅ both directions mutation-checked |
| 8 | Migration gate passes all five seeded cases, production report recorded | ✅ 20 assertions, 13 rewritten, 0 collisions |
| 9 | `pnpm generate:types` if any collection field changed | ✅ none changed, not run |
| 10 | Save-triggered extraction of a reddit.com URL not held by the budget | ✅ asserted in `extraction.test.ts` and `boundedExtraction.test.ts` (was claimed on the implementation alone; the review caught it) |
| 11 | Single-replica confirmation recorded | ✅ `replicas=1`, `order=stop-first` |

### Code review — round 1 findings and their fixes, 2026-08-06

Reviewed on Fable rather than Opus, because the diff carries a data migration that had already run
against production. Range `7a0a9f2..HEAD`. **2 blocking, 4 advisory. All six fixed** (Nick,
2026-08-06: reviews now end at zero findings of any severity, there is no waive; the rule is updated
in `review-code`'s skill and in PIPELINE.md).

**B1 — AC 9a was violated in the implementation, having been stated correctly in this plan.** Both
Reddit write sites passed `runPollCycle`'s once-captured cycle `now` to `redditNextDueAt`. The spec
forbids exactly that, and this file's Step 3 restated it, and the code did it anyway.

Why it matters, in one concrete case: a Reddit cycle is paced by the 60-second budget, so feed *j*
is written roughly *j* minutes after the cycle began. A feed whose slot falls inside that window gets
a `nextDueAt` already in the past, is due again on the very next 15-minute cron, and is fetched an
extra time that day. On a host that is rate-limiting us, polling MORE than intended is the expensive
direction. Fixed by evaluating `new Date()` at each write site. Regression test: a cycle that starts
5 minutes before the slot and whose fetch advances the clock 15 minutes past it, asserting the stamp
is strictly in the future. **Mutations, after round 2:** reverting EITHER write site alone now fails exactly one test. Round 2 caught that the first regression test drove a status 200 and so guarded only the normal-outcome site: reverting the rate-limited site alone left all 855 tests green. A 429 variant now guards it. Two write sites is this phase's recurring hazard and it caught us twice.

**B2 — four verifications the spec and this plan mandate did not exist**, and the earlier
verification checklist in this log claimed three of them by citing implementation rather than tests.
That is the more embarrassing half of the finding and the checklist above has been corrected.

| Missing | Now | Mutation proving it is not vacuous |
|---|---|---|
| Per-feed refresh endpoint (AC 11) | `src/app/app-feeds.$id.refresh.test.ts`, 7 tests, driving the real route handler | Inverting the guard fails 5 of 7; moving the check below `assertRefreshAllowance` fails exactly the ordering test |
| Extraction scope, both entry points (AC 10) | extended `extraction.test.ts` and `boundedExtraction.test.ts` | Flipping either literal to `'background'` fails one test each |
| Stagger script excludes Reddit (AC 9) | script ported `.mjs` to `.ts`, planning extracted to `src/lib/staggerPlan.ts`, 8 tests | Filtering at the write loop instead of the population fails the spread-rescaling test, and ONLY that one, which is the spec's exact point |
| The daily floor (AC 9) | `src/lib/pollFeedsRedditFloor.test.ts`, 6 tests | `Math.max` to `Math.min` fails 4 of 6; deleting the clamp fails 3 of 6 |

The port also removed the hand-duplicated hostname predicate the spec objected to, and switched
`--commit` to `STAGGER_COMMIT=1` for the same reason the migration script did: `pnpm payload run`
does not forward the flag.

**The four advisories, all fixed:**

1. A Reddit 403 logged as `(HTTP 429)`. Now prints `result.status`. Production carries a real 403, so
   this would have misreported the single most interesting line in the log.
2. `subredditOf` missed the fused listing form `/r/rust/top.rss`. Now handled in both positions, with
   three accepted-form tests and three pass-through tests proving the closed set did not widen.
3. `resolveIcon` hard-coded `'interactive'` while claiming the add path was its only caller. It has
   three, one of which is the background backfill loop. `scope` is now threaded through
   `resolveFeedFavicon` and `revalidateDomain` as a required parameter, with tests asserting backfill
   reports `'background'` and the add path reports `'interactive'`.
4. A redirect chain that left the Reddit group and returned did not re-stamp it, so the next fetch
   could go out under 60s after the chain's last Reddit request. Later hops now stamp without
   re-charging. **The first version of this test was vacuous** (the fake clock never advanced between
   hops, so stamping and not stamping were indistinguishable) and the mutation check is what caught
   it; the test now advances the clock per hop and the mutation kills it.

**Not changed:** `docs/specs/riverbed-reddit-rate-limits.md` still names `stagger-next-due.mjs`. The
spec is `approved`, and a filename is not a scope change, but it is also not this phase's to edit
unilaterally. Flagged for Phase 3 or the next spec touch.

### AC ledger, closed by this phase

ACs **8, 9, 9a, 10, 11, 12 and 13** are all closed. ACs 14, 15, 16, 16a and 17 remain open for
Phase 3, exactly as the ledger at the top of this file states.

## Review log

- 2026-08-06 — BLOCKED — 8 blocking / 4 advisory (round 1, just-in-time). Citation drift throughout
  after Phases 0 and 1 landed; the two `nextDueAt` write sites Phase 1 created; a 403 now present in
  production contradicting the ledger note; the scope-threading mechanism claimed but unimplemented;
  no fallback for the single-replica check; AC 9a's retry question unresolved.
- 2026-08-06 — BLOCKED — 4 blocking / 1 advisory (round 2, fact-checking round 1's fixes). The
  retry formula never terminates; its termination test was not specified as sequential; the scope
  threading omitted the extraction path; one imprecise citation. Round 2 earned its keep: three of
  its four findings were defects introduced by round 1's own fixes, which is exactly what a second
  pass is for.
- 2026-08-06 — **CODE REVIEW, 5 rounds, APPROVED — 0 blocking / 0 advisory.** Pinned to Fable
  rather than Opus because the diff carries a data migration that had already run against
  production. Findings by round: **6** (2 blocking, 4 advisory), then **1**, **1**, and **1 of seven
  characters**. Every finding was fixed; none was waived, per Nick's rule the same day that a review
  ends at zero findings of any severity.

  **The shape of it is worth keeping.** Each round's finding sat strictly inside the previous
  round's fix: a spec violation in the implementation (AC 9a's stamp clock), then a coverage gap in
  that fix (the regression test guarded only one of the two write sites), then hygiene in that test
  (a leaked mock implementation that made the file order-dependent), then a needless `as never` in
  that harness. The reviewer's own classification: "A stall looks like findings of constant size
  orbiting the same decision; this was a residue shrinking to zero."

  Round 3 was the one that mattered most for how it was fixed. Rounds 2 and 3 each found a defect in
  the previous round's fix, in the same file, which is the stall shape PIPELINE.md names. The
  response was to fix the harness so the NEXT test appended to that file is safe by construction,
  rather than to patch two call sites and leave the trap armed.

  Two defects were found only by mutation, never by reading: a regression test whose fake clock never
  advanced between redirect hops, so it passed against the very defect it was written to catch; and
  a write-instant test that drove a 200 and so left the rate-limited branch revertible with all 855
  tests green.

- 2026-08-06 — APPROVED — 0 blocking outstanding. Round 2's four findings were all resolved: two by
  direct fix (the extraction-path scope gap, the citation) and two by Nick's decisions (the
  slot-anchored retry, and accepting the never-failing mark with AC 14 as its surface).
  **Both review passes are spent, so the resolutions themselves were not re-reviewed.** The
  slot-anchored retry in Step 3 point 2 is new logic that no review pass has seen; treat its
  sequential three-cycle test as the real gate on it, and mutation-check that test at review-code.
