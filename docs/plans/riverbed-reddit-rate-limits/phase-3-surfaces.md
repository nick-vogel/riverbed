---
title: Phase 3 — Surfaces (Reddit rate limits)
status: approved
spec: ../../specs/riverbed-reddit-rate-limits.md
phase: 3
asana: 1217254472092950
created: 2026-08-06
updated: 2026-08-06
---

# Phase 3 — Surfaces

Spec: [Rate-limit-aware polling (Reddit)](../../specs/riverbed-reddit-rate-limits.md)

## Deliverable

The user understands what is happening. A rate-limited feed reads as scheduled rather than broken,
adding a subreddit explains the daily cadence and never waits on Reddit, and a Refresh that cannot
fetch says why instead of appearing to do nothing.

This is the phase where copy matters. Exact wording is Nick's at implementation time; the criteria
pin the content, not the sentences. **No em-dashes in any of it** (global copy rule).

Detail here is deliberately coarser than Phases 1 and 2. This file gets its own `/eng:review-plan`
pass immediately before implementation, informed by what those phases actually shipped.

## AC ledger

| Spec AC | This phase | Notes |
|---------|-----------|-------|
| 1 to 13 | closed | Phases 0, 1, 2 |
| 14 | **CLOSES** | Manage feeds rate-limited state, two copy variants |
| 15 | **CLOSES** | No warning mark in sidebar or scope strip |
| 16 | **CLOSES** | Add-flow schedule notice, split copy |
| 16a | **CLOSES** | Both Refresh surfaces explain the daily schedule |
| 17 | **CLOSES** | Subreddit add never contacts Reddit |

Closes 5. **Zero remain open.** This is the final phase.

## Client / external dependencies

**Nick's copy decisions, needed during Steps 1, 3 and 4.** The criteria pin what each message must
convey; the sentences are his. **RESOLVED at Gate A, 2026-08-06 (see Clarifications).** The real
wording is below and goes in on the first pass, so no placeholder copy is written. Step 6 remains the
sign-off on the rendered screens.

## Clarifications

### Session 2026-08-06

**1. Copy voice: "scheduled, not broken".** Every message leads with the schedule rather than with
the limit, so a throttled feed reads as working on a slower cadence. That is the whole point of
AC 14. The approved strings are pinned verbatim in Steps 1, 3 and 4 below.

**2. Manage feeds shows NO date.** The state and the cadence are shown; `rateLimitedAt` is never
rendered. It is re-stamped every day on a permanently blocked subreddit, so it is always fresh even
when the block is months old. "Limited since <date>" would state a start date that is simply false,
and "Last limited <date>" reads as yesterday's news every day while adding nothing the cadence
sentence does not already say. The field still drives **variant selection**; it is just never shown.
This closes Phase 2's carried requirement that the copy read sensibly for a stamp of arbitrary age:
it reads sensibly because it does not depend on the stamp's age at all.

**3. One shared helper for the `r/<sub>` placeholder**, exported once and used by both the add path
and the poll path, per the repo's "two derivation sites, one source" doctrine. The 25 hour constant
is a named export for the same reason. Settled from repo convention, not escalated.

**4. Variant selection keys on a live `rateLimitedAt` alone.** `consecutiveFailures` never enters the
copy or the variant choice, even though the two axes are independent and the elevated-counter case is
the typical Reddit steady state.

## Steps

### Step 1 — Manage feeds shows a rate-limited state

**What gets built:** `ManageFeedsPanel.tsx` renders a rate-limited feed in a distinct state, not the
red "Cannot be reached" mark, with copy explaining it. Two variants, selected by a **live
`rateLimitedAt` alone**, never by `consecutiveFailures`:

- **any throttling host** with a live `rateLimitedAt`:

  > On a slower schedule. This host limits how often Riverbed can fetch this feed.

- **a Reddit-hosted feed** with a live `rateLimitedAt`:

  > On a slower schedule. Reddit limits how often Riverbed can fetch this feed, so it updates once a
  > day with the day's top posts.

**No date is rendered on either variant** (Gate A decision 2). `rateLimitedAt` selects the variant
and is never displayed.

`consecutiveFailures` is a separate axis and can independently sit at or above the failing threshold
while `rateLimitedAt` is what actually suppresses the red mark (`isFeedFailing`,
`feedHealth.ts`, `isFeedFailing`). That combination is the *typical* Reddit steady state, because a 429 never
increments the counter and never resets it either. So the elevated counter must not leak into the
copy or into variant selection.

A Reddit-hosted feed whose `rateLimitedAt` is **not** live (never throttled, or its suppression has
aged out past the 72 hour window) is **out of scope for this copy**. It falls through to the ordinary
failing-mark treatment like any other feed. Do not route every Reddit feed through the new state.

Reads the `rateLimitedAt` field Phase 1 added. Because it is a date, the copy can say since when.
**Phase 2 carries one constraint into this copy: it must read sensibly when `rateLimitedAt` is
arbitrarily old**, since a permanently blocked subreddit re-stamps it daily and it will in practice
always be old (Phase 2, "Carried to Phase 3"). Do not phrase it as if the stamp is recent.

**No server change is required.** Manage feeds already receives the full `Feed` doc, including
`rateLimitedAt`, through its existing `depth=2` subscriptions fetch (`ManageFeedsPanel.tsx`, its `depth=2` subscriptions fetch, no
`select` restriction). This step is pure client-side rendering against data already on the wire.

**Also in this step: correct the stale docblock at `src/lib/feedHealth.ts`, the `FEED_FAILING_THRESHOLD` docblock.** It states a dead
feed earns the mark in "~3 hours", which no longer holds for a Reddit-hosted feed at the daily
cadence Phase 2 shipped (about two days at `FEED_FAILING_THRESHOLD = 2` against a 1440 minute floor).
It has been outstanding since Phase 1 and is assigned to this phase by both the spec
(`riverbed-reddit-rate-limits.md`, its failing-mark timescale clause) and the handoff (`docs/HANDOFF-reddit-feeds.md`, its corrections list).
The number stays accurate for the hourly-default host class, so correct it by naming both cadences
rather than replacing one figure with the other.

**Verification:** local browser gate (not a component test — `vitest.config.ts` is
`environment: 'node'` and includes only `*.test.ts` under `src/` and `video/`, there are no
`.test.tsx` files anywhere, and `@testing-library/react` is not a dependency). Seed a rate-limited
Reddit feed and a rate-limited non-Reddit feed; assert the two copy variants render and the red mark
does not.

### Step 2 — Regression guard on the sidebar and scope strip

**Gated by:** Step 1's gate passes.

**What gets built:** nothing, most likely. This is a **guard on Phase 1's change**, not new
behaviour: both surfaces read `SummaryFeed.failing` (`reader.tsx`, `scopeFailing`, the sidebar row's `FailingMark`, the scope strip's `FailingMark`),
which Phase 1 already fixed server-side inside `isFeedFailing`.

The test exists so a later change cannot reintroduce the mark.

**Verification:** local browser gate, following `scripts/gate-sidebar-dots.mjs`. A rate-limited feed
**at `consecutiveFailures = 3`** shows no `FailingMark`; a second feed at the same counter without
`rateLimitedAt` does show it.

### Step 3 — The add flow explains the schedule

**Gated by:** Step 2's gate passes.

**What gets built:** pasting a reddit.com URL surfaces a schedule notice before or at confirmation.
**The copy splits, because the host class is wider than the canonicalized set:**

- any Reddit-hosted URL:

  > Reddit feeds update once a day.

- a **subreddit-shaped** URL:

  > Reddit feeds update once a day. This one carries the day's top posts. Expect the first batch
  > within a day.

"Within a day" is the honest framing Phase 2 asked for: a new subreddit is due immediately, but its
first fill can still be minutes away and its steady state is once daily.

A `/u/<name>` or comment feed gets the daily cadence (that keys on host) but never the canonical
endpoint, so promising it top posts would be false.

**Verification:** local browser gate through the add flow — a subreddit URL renders both clauses, a
`/u/<name>` URL renders only the once-daily clause, a non-Reddit URL renders neither.

### Step 4 — A Refresh that cannot fetch says why

**Gated by:** Step 3's gate passes.

**What gets built:** the user-facing half of Phase 2's Step 5, on **both** surfaces Phase 2 excluded.
A message on only one of them leaves the other silently dead.

1. the reader's scope Refresh, on an all-Reddit scope;
2. the per-feed Refresh button in Manage feeds (`ManageFeedsPanel.tsx`, its `refresh-feed` button).

The approved copy, identical on both surfaces:

> Reddit feeds update once a day on a set schedule. There is nothing new to fetch right now.

Both derive the copy **client-side** from the feed's host, which both surfaces already know: the
reader carries `SummaryFeed.feedUrl` (`unreadSummary.ts`, `SummaryFeed.feedUrl`) and Manage feeds carries the populated
`Feed.url`, so `isRedditUrl(...)` runs client-side against data already present. **No new field, and
no `rateLimitedAt` exposure on the reader, is needed.** `SummaryFeed` ships `failing` as a
pre-suppressed boolean and nothing else health-adjacent (`unreadSummary.ts`, `SummaryFeed`), which is exactly
why the copy keys on host rather than on health.

Neither surface
adds a value to `refresh-outcomes.status`: `scopeRefresh.ts`, the `RefreshOutcomeStatus` docblock documents that four-option union
as a derived type never restated by hand, and widening it would pull in a collection change,
`pnpm generate:types`, a probe change and a reader-rendering change.

**Verification:** local browser gate — a Reddit-only scope renders the daily-schedule copy, a mixed
scope does not; tapping the Manage feeds Refresh button on a Reddit feed renders the same copy **and
"Refresh did not complete." is absent** (Phase 2 returns `ok: true`, so `setError` at `ManageFeedsPanel.tsx`, `doRefresh`, its `setError`
must not fire). The gate asserts rendered copy only; whether the server issued a fetch is not
observable from a browser, and Phase 2's unit test owns that assertion.

### Step 5 — Adding a subreddit never contacts Reddit

**Gated by:** Step 4's gate passes.

**What gets built:** `addFeedForUser` (`src/lib/feedActions.ts`) recognizes a subreddit URL and skips
the validation fetch entirely, along with its retry after autodiscovery (`feedActions.ts`, `addFeedForUser`, its validation `fetchFeed`,
`addFeedForUser`, its retry `fetchFeed`). It:

- sets `feeds.title` to a placeholder `r/<sub>` from the canonical URL — **never
  `Subscriptions.title`**, which is a per-user override that would pin the lowercased placeholder
  permanently and block any later correction;
- sets `seededFrom` to **the add timestamp minus 25 hours**;
- sets `nextDueAt` to now (Phase 2's first fill).

**What the branch must skip or replace, precisely.** `fetched` is read at **nine further sites**
beyond the two fetch calls, and "skip the fetch" alone would throw at every one of them. Seven fields
in the `payload.create` for a new feed doc (`feedActions.ts`, `addFeedForUser`, the observation spread in its `payload.create`, note that `lastPolledAt` at
`addFeedForUser`, the `lastPolledAt` in that spread does not read `fetched`), the item-seed loop (`addFeedForUser`, its item-seed loop), and the `seededFrom` fallback
(`addFeedForUser`, the `fetched!.items` fallback of `seededFrom`). For a subreddit
add:

- `title` is set explicitly to the placeholder, never derived from `fetched`.
- `description`, `siteUrl`, `resolvedUrl`, `etag`, `lastModified`, `lastStatus` are all **left
  unset**. None of the six is read anywhere that misbehaves on absence. `siteUrl` falls back to
  `feed.url` wherever it is read (`faviconResolver.ts`, `resolveFeedFavicon`'s `siteUrl`; `ManageFeedsPanel.tsx`, where it reads `feed.url` and builds the row), and
  `feed.url` for a subreddit is already the reddit.com endpoint, so favicon resolution behaves
  exactly as it does today for a fetched subreddit (Phase 2's Step 4 suppresses the network call
  either way). `lastStatus` is explicitly never read by the health verdict (`feedHealth.ts`, the `FEED_FAILING_THRESHOLD` docblock).
  `resolvedUrl` and `description` have no downstream reader at all. `etag` and `lastModified` only
  feed the next fetch's conditional-request headers, so unset means the first poll does an
  unconditional GET, which is correct.
- **the item-seed loop does not run.** Zero items are seeded at add time. The next scheduled poll,
  due immediately, does the real seeding through `fetchAndPersistFeed`'s own item loop.
- **the `newestForFloor` query and both `seedFloorFrom` calls are skipped entirely**, for the
  new-doc path *and* the reused-doc path. That computation sits **outside** the `if (!feedDoc)` block
  and reaches both today, which is why the `fetched.items` fallback at `feedActions.ts`, `addFeedForUser`, the `fetched!.items` fallback of `seededFrom` is unconditionally
  reachable and would throw. `seededFrom` is set directly to the add timestamp minus 25 hours
  instead. Leaving the query in place and discarding its result is not acceptable: it is wasted work
  and the easy way to leave the throwing fallback behind as dead code.

`seededFrom` lives on **`subscriptions`** (`Subscriptions.ts`, the `seededFrom` field), not on `feeds`. Favicon
resolution at `feedActions.ts`, `addFeedForUser`, its `resolveFeedFavicon` call reads `feedDoc`, never `fetched`, so it is unaffected.

**The `seededFrom` value is the one number in this phase worth understanding.** It is a display floor
(`unreadSummary.ts`, `itemAtOrAfter`, applied by `computeUnreadSummary` in both its scoped item
query and its per-feed count). It must sit **below**
the first fill's oldest entry — `top?t=day` returns entries dated across the previous 24 hours, and a
floor at the add time hides every one of them, so the feed reads empty for a day. It must sit
**above** a reused doc's accumulated pool — the floor filters the `items` collection, not the fetch,
and a subreddit doc accrues ~25 items a day forever, so null floods a re-add with months of unread
posts (reachable: Phase 2's collision report has Nick unsubscribe a doc, and a later re-add lands on
a months-old one). `T - 24h` is the exact boundary; the extra hour is margin for clock skew and
cached listings, at a cost of about one extra item.

`postLimit` does not apply to a subreddit add. The 10/25/50 choice is implemented as the subscriber's
floor by `seedFloorFrom` (`src/lib/feedSeedLimit.ts`), and this replaces it with a fixed one-day
window. It is not silently broken, it is inapplicable: `top?t=day` is already bounded.

**The title self-corrects.** The scheduled poll writes `feeds.title` from the fetched feed title
whenever the stored title is still the placeholder, so `/r/RustJerk` stops being `r/rustjerk` after
the first poll **that actually resolves**. A 429 never gets there: `fetchFeed` returns an error for
any non-ok status, and the whole block is gated on `!result.error`. A permanently blocked subreddit
therefore keeps its placeholder title, which is correct, because nothing has ever told us its real
one. `feeds.title` is currently written in exactly one place, at creation
(`feedActions.ts`, `addFeedForUser`, the `title` in its `payload.create`), and no poll path updates it, so this is a new write in the poll's observation
path.

The write lands inside `fetchAndPersistFeed`'s existing conditional block (`pollFeeds.ts`, `fetchAndPersistFeed`, its `rateLimitedAt` branch,
alongside `etag`, `lastModified` and `resolvedUrl`) and **must follow the omit-means-unchanged idiom
documented at `fetchAndPersistFeed`, the `observation` docblock**: `observation` is a partial update, so an absent key leaves the stored
value alone while an explicit null actively clears it. Set `observation.title` only when all four
hold: the fetch resolved (`!result.error`), the source is `'scheduled'`, a fresh `result.feedTitle`
is available, and the feed's pre-poll `title` still equals the placeholder reconstructed from its own
canonical URL. `FeedForFetch` (`pollFeeds.ts`, `FeedForFetch`) gains a `title` field to make that comparison possible;
`runPollCycle`'s `due.docs` already carry it, so this is a type widening and not a data-availability
problem.

**Reconstruct the placeholder from the feed's own subreddit** via `subredditOf`
(`redditCanonical.ts`, `subredditOf`, already exported), never a loose `/^r\//` match, so a title that
happens to look like a different subreddit's placeholder is not mistaken for this one. `feeds` is
`update: isAdmin` (`Feeds.ts`, its `access.update`), so a stored `feeds.title` can only have been set by
system-context code, never by a user. User renames land on `Subscriptions.title`, which the poll
never touches. That is what makes the stored value itself a safe discriminator with no new flag.

**One helper, two call sites.** The add path and the poll path must derive the `r/<sub>` placeholder
from a single shared exported helper, per the repo's own "two derivation sites, one source" doctrine
in `feedHealth.ts`. Two independent spellings of the placeholder is the exact failure that breaks the
self-correction silently. The 25 hour constant is a named export for the same reason, mirroring
`RATE_LIMIT_SUPPRESSION_MAX_AGE_MINUTES`.

**Verification:** `pnpm test` —
- the add path with a subreddit URL issues **zero** fetch calls to reddit.com, returns success, sets
  the `r/<sub>` placeholder on `feeds.title` with `Subscriptions.title` unset, and `seededFrom` at
  T minus 25 hours;
- the same add seeds **zero rows in `items`** and leaves `description`, `siteUrl`, `resolvedUrl`,
  `etag`, `lastModified` and `lastStatus` unset on the new feed doc (the assertion that catches a
  half-applied branch still reading `fetched`);
- the first poll's items are **visible to the subscriber** in the unread summary (the assertion that
  catches a floor set too high);
- a **reused, months-old feed doc**: items older than the floor stay hidden (the assertion that
  catches a floor set too low, or null);
- adding two subreddits back to back returns well under the 60s Reddit budget;
- a poll of a placeholder-titled feed overwrites `feeds.title`; a poll of a feed whose `feeds.title`
  is not the placeholder leaves it alone. (The discriminator is the stored `feeds.title`, not a user
  rename: users rename `Subscriptions.title`, and `feeds` is `update: isAdmin` at `Feeds.ts`, its `access.update`.)

### Step 6 — Attended walkthrough with Nick

**Gated by:** Steps 1 to 5 all pass.

Scripted gates are necessary and never sufficient for UI. Walk Nick through: a rate-limited Reddit
feed in Manage feeds, the sidebar showing no warning, adding a subreddit and seeing it fill on the
next cron, tapping Refresh on a Reddit feed, and the copy in all four places.

**Verification:** Nick signs off on the screens and the wording. Copy changes land before the phase
closes.

### Step 7 — Full suite and every gate green

`pnpm typecheck && pnpm test`, plus every local browser gate from Steps 1 to 4. Nothing pre-existing
carried silently.

## Traceability

| Spec AC | Proven by |
|---------|-----------|
| 14 | Step 1's browser gate, two copy variants, red mark absent |
| 15 | Step 2's browser gate at `consecutiveFailures = 3`, with and without `rateLimitedAt` |
| 16 | Step 3's browser gate: subreddit (both clauses), `/u/<name>` (one), non-Reddit (none) |
| 16a | Step 4's browser gate on both surfaces, including the absent error string |
| 17 | Step 5's zero-fetch, placeholder-title, `seededFrom`, visibility, reused-doc and title-correction tests |

## Risks

| Risk | Fallback |
|------|----------|
| Copy is written to fill a gate and never revisited | Step 6 is the gate for wording specifically, and the phase does not close without it. |
| The browser gates are slow or flaky and get skipped | They are local, never CI (repo rule: CI is a commit stage). Follow the existing `scripts/gate-*.mjs` precedent, which already works in this repo. |
| A subreddit add still fills empty despite Step 5 | The visibility assertion is the specific guard: it fails if the floor hides the first fill. It exists because that defect passed every other assertion in review. |
| The placeholder title never self-corrects because the poll's write is missed | Step 5's last assertion pair covers both directions. |
| Step 1's copy assumes a fresh `rateLimitedAt` and reads oddly on a permanently blocked feed | The copy is written against the worst case, an arbitrarily old stamp, from the start, per Phase 2's carried note. Step 6's walkthrough is the check. |
| The no-fetch branch is applied to the two fetch calls only, leaving `fetched` read elsewhere | Step 5 enumerates all eight remaining read sites, and its zero-items / unset-fields assertion fails a half-applied branch rather than letting it throw only in production. |

## Verification

Run before calling this phase done:

1. `pnpm typecheck` and `pnpm test` — green.
2. Every local browser gate from Steps 1 to 4 passes.
3. A rate-limited Reddit feed reads as scheduled in Manage feeds and unmarked in the sidebar.
4. Adding a subreddit issues no Reddit request, fills on the next cron, and shows the day's posts.
5. Both Refresh surfaces explain the daily schedule on a Reddit feed.
6. No em-dashes in any added copy.
7. `src/lib/feedHealth.ts`'s docblock states the daily-cadence timescale correctly and no longer
   claims ~3 hours for every host class.
8. Nick has walked through all four surfaces and signed off on the wording.
9. **The AC ledger closes: all 19 spec ACs are proven across Phases 0 to 3, none open.**

## Execution log

### Step 1 — Manage feeds shows a rate-limited state (2026-08-06) — PASSED

**Built.** A new shared copy module `src/lib/feedScheduleCopy.ts` holds all five approved strings and
the two selectors (`throttledNoticeFor`, `addScheduleNoticeFor`). One module rather than inline
strings, because AC 16a's message renders on two surfaces and two spellings of one sentence is the
same defect with a longer fuse. `isRateLimitSuppressionLive` is now exported from `feedHealth.ts` so
the copy layer and the mark share one definition of "live" instead of re-deriving the window.
`ManageFeedsPanel.tsx` renders the notice under the feed URL, keyed on a live `rateLimitedAt` alone.
The stale `feedHealth.ts` docblock now names BOTH cadences (~3h hourly, ~2 days on Reddit's daily
interval) rather than replacing one figure with the other.

**Gate: `node scripts/gate-reddit-manage-state.mjs` → PASS, 18 assertions, 0 failures.**

```
ok: reddit throttled: the row carries a schedule notice
ok: reddit throttled: it is the approved Reddit copy
ok: reddit throttled: and it wears NO red mark
ok: precondition: that feed really is at or above the failing threshold (11)
ok: non-reddit throttled: it is the approved generic host copy
ok: the two variants are genuinely different strings, not one string twice
ok: reddit / non-reddit: the notice carries no ISO date, and no year either
ok: reddit healthy: a Reddit feed with no rate limit gets NO notice
ok: reddit stale: a stamp past the suppression window earns NO notice
ok: reddit stale: and the ordinary red mark comes back
gate-reddit-manage-state: PASS
```

**Unit gate: `pnpm vitest run src/lib/feedScheduleCopy.test.ts` → 15 passed.** Includes the
load-bearing assertion that `consecutiveFailures: 11` while throttled still selects the throttled
variant, which is the typical Reddit steady state rather than an edge case, plus a mechanical
em-dash and en-dash check over every exported string.

**Mutation-checked, not assumed.** Mutant: replace the liveness check with a bare
`if (!feed.rateLimitedAt)` truthiness test, so the notice keys on the mere presence of a stamp.
Result: the unit test failed (`stops explaining once suppression has aged out`) AND the browser gate
failed (`reddit stale: a stamp past the suppression window earns NO notice`). Both guards have teeth.
Mutant reverted, suite green again at 15 passed.

**Typecheck:** `pnpm typecheck` clean.

### Step 2 — Regression guard on the sidebar and scope strip (2026-08-06) — PASSED

**Built: nothing, as the plan predicted.** Both surfaces already read the pre-suppressed
`SummaryFeed.failing` that Phase 1 fixed server-side. The deliverable is the guard.

**Gate: `node scripts/gate-reddit-sidebar-clean.mjs` → PASS, 14 assertions, 0 failures.**

```
ok: server: a rate-limited feed at 3 failures ships failing=false (got false)
ok: server: the SAME counter without a rate limit ships failing=true (got true)
ok: sidebar: a rate-limited feed at 3 failures wears NO mark (AC 15)
ok: sidebar: the control at the SAME counter still wears it
ok: scope strip: NO mark while a rate-limited feed is the scope (AC 15)
ok: scope strip: the control DOES show it
gate-reddit-sidebar-clean: PASS
```

**Why it checks the server verdict first.** Both client surfaces only ever render a boolean computed
in `computeUnreadSummary`. Had that regressed, the DOM assertions would still be measuring a faithful
rendering of a wrong answer, so `/app-reader/unread` is read directly before any pixel is inspected.

**The control feed carries the same counter and differs only in `rateLimitedAt`**, which is what
stops every "no mark" assertion from being trivially true. A build that stopped drawing marks
entirely fails this gate on the control legs.

### Step 3 — The add flow explains the schedule (2026-08-06) — PASSED

**Built.** `AddFeedDialog.tsx` renders the notice under the URL field, derived on every keystroke
from `addScheduleNoticeFor(url)` rather than held in state, so it cannot drift from the field the
user is looking at. Shown BEFORE confirmation on purpose: a notice that only appears after Subscribe
is a receipt, not an explanation.

**Gate: `node scripts/gate-reddit-add-notice.mjs` → PASS, 40 assertions, 0 failures.**

Re-recorded 2026-08-06 after the walkthrough added the seed-limit control cases; the earlier
transcript here ended at the old CASE 5 and the current script cannot produce it.

```
ok: the Add feed dialog opened
ok: subreddit: a schedule notice is shown
ok: subreddit: it is the approved subreddit copy, both clauses (got "Reddit feeds update once a day. This one carries the day's top posts. Expect the first batch within a day.")
ok: subreddit: it carries the daily cadence clause
ok: subreddit: and the top-posts clause
ok: subreddit: the canonical top/.rss?t=day shape reads the same
ok: /u/<name>: a schedule notice is shown, because the cadence keys on HOST
ok: /u/<name>: it is the cadence-only copy (got "Reddit feeds update once a day.")
ok: /u/<name>: and it does NOT promise the day's top posts, which it would never receive
ok: the two Reddit variants are genuinely different strings
ok: comment permalink: /r/-shaped but not a listing, so it gets the cadence-only copy too
ok: non-Reddit: no schedule notice at all
ok: lookalike host: notreddit.com gets no notice — the class is not a substring match
ok: precondition: the notice is showing before the field is replaced
ok: the notice clears when the URL stops being Reddit-hosted
ok: subreddit: the seed-limit control is hidden — it does nothing on this path
ok: subreddit: and its "Posts to start with" label goes with it, not just the select
ok: subreddit: the canonical top/.rss?t=day shape hides it too
ok: reddit.com/r: hidden at the FIRST /r segment, before any subreddit name is typed
ok: reddit.com/r/: still hidden with the trailing slash and nothing after it
ok: /u/<name>: the control STAYS — Reddit-hosted but never /r-shaped, so the limit applies normally
ok: comment permalink: hidden too, the accepted cost of the earliest-signal rule
ok: non-Reddit: the control is present, which is the ordinary case
ok: non-Reddit: the label is bound to the select by `for`, so the absence check above is real
ok: empty field: the control is present before anything is typed, so it cannot flicker away mid-entry
ok: precondition: hidden again before the field is corrected
ok: the control returns when the URL stops being a subreddit
ok: lookalike host: a /r path on notreddit.com does NOT hide the control
ok: OPML tab: its seed-limit control is unaffected by a subreddit URL typed on the other tab
ok: carry-back: a 50 set on the OPML tab does not resurrect the hidden control on the URL tab
ok: carry-back: the OPML tab's 50 really is the URL tab's value (got "50")
ok: precondition: the add request was captured for the permalink
ok: OPML-tab 50 carried back to a permalink submits the DEFAULT (got 25)
ok: precondition: the add request was captured for the same-tab permalink
ok: permalink with 50 chosen beforehand submits the DEFAULT, not the unseen 50 (got 25)
ok: subreddit with 50 chosen beforehand submits the default too (got 25)
ok: a URL whose control is VISIBLE still submits the user's 50 (got 50)
ok: precondition: the subscription list is readable (HTTP 200)
ok: precondition: the response carries a docs array, so a count of 0 means something
ok: the notice is shown BEFORE confirmation — nothing was subscribed (0 subscriptions)
gate-reddit-add-notice: PASS
```

**Raised at Step 6 rather than fixed here, and RESOLVED there (2026-08-06).** The "Posts to start
with" control rendered for a subreddit URL, and Step 5 makes it inapplicable to that path
(`top?t=day` is already bounded to one day, so the 10/25/50 choice has nothing to act on). It was not
silently broken, but it was a control that would not do what its label implies for this one host
class. Hiding or annotating it was a copy and layout decision, so it went to Nick at the walkthrough
rather than being widened into this step.

**His call: hide it, at the earliest signal.** Shipped after the walkthrough. See Step 6 below for
the decision and what it cost; the spec's AC 17 carries the durable record.

### Step 4 — A Refresh that cannot fetch says why (2026-08-06) — PASSED

**Built, on both surfaces, from one shared constant.**

- **Reader scope Refresh.** New `scopeIsAllReddit()` derives from `SummaryFeed.feedUrl`, already on
  the wire. `every`, not `some`, and an empty scope is not all-Reddit. The notice is raised **after
  the read's `finally`**, the same placement `kickRefresh` uses and for the same reason:
  `gate-refresh-read.mjs` measures the first `[data-sonner-toast]` and sonner prepends, so a toast
  raised inside the read's window would be mistaken for the read's own and produce a falsely fast
  pass. It carries no `READ_TOAST_CLASS`, which is the marker those gates select on.
- **Manage feeds per-feed Refresh.** Derived from the feed's host read out of the current `subs`
  before `reload()` replaces them.

**Two separate channels, deliberately.** `REDDIT_SCHEDULE_TOAST_ID` is its own id, and the notice has
its own live region rather than going through `kickStatus`. That region documents itself as
failure-only and `gate-mark-all` selects on it. Sharing one toast id would also make a genuine
failure and this explanation replace each other, silently dropping whichever fired first.

**Gate: `node scripts/gate-reddit-refresh-notice.mjs` → PASS, 16 assertions, 0 failures.**

```
ok: reader/all-Reddit: it is the approved copy
ok: reader/all-Reddit: the failure message is ABSENT
ok: reader/mixed: NO schedule notice — a mixed scope really does fetch its non-Reddit feeds
ok: reader/single Reddit feed: the notice is scoped to the VIEW, not to the account
ok: manage feeds/Reddit: it is the SAME approved copy as the reader
ok: the two surfaces render one identical string — the shared constant is doing its job
ok: manage feeds/Reddit: "Refresh did not complete." is ABSENT
ok: manage feeds/non-Reddit: NO schedule notice
gate-reddit-refresh-notice: PASS
```

**Scope of the gate, stated rather than left implicit.** It asserts rendered copy only. Whether the
server issued an outbound request is not observable from a browser; Phase 2's unit tests own that
assertion, and the plan says so.

**An existing guard caught this step before it committed, which is the system working.** The notice
first shipped as a bare `toast(...)` carrying an id, and `touchAutoDismiss.test.ts` failed: a no-type
sonner variant cannot clear a loading toast, so an id on one is a latent wedge. That guard is
deliberately broader than the instance that provoked it, and it was right here. Changed to
`toast.info`, which sets `type: 'info'` and therefore resolves, and which is the honest variant for
something that is neither a success nor a warning. Full suite re-run green at 871, and the browser
gate re-run after the change rather than assumed to be unaffected.

### Step 5 — Adding a subreddit never contacts Reddit (2026-08-06) — PASSED

**Built.** `addFeedForUser` branches on `subredditOf(feedUrl)` and, for a subreddit, makes **zero
requests**. `fetched` is now `FetchResult | null` and all nine reads are guarded. The `payload.create`
omits every fetch-derived observation, the item-seed loop does not run, and the `newestForFloor`
query plus both `seedFloorFrom` calls are skipped outright for both the new-doc and reused-doc paths.
Two shared exports back it: `redditCanonical.ts`, `subredditPlaceholderTitle`; and
`feedSeedLimit.ts`, `SUBREDDIT_SEED_FLOOR_HOURS` and `subredditSeedFloor`. The poll path gains a
conditional `observation.title` write following Phase 1's omit-means-unchanged idiom.

**One deviation from the plan's letter, deliberate and in the direction of honesty.** The plan listed
`lastPolledAt` as untouched, since it does not read `fetched`. It is now **omitted** for a subreddit
add. It is the scheduled poller's bookkeeping and the cron-liveness gate reads it, so writing "polled
just now" onto a feed nothing has ever polled is the same category of invention as the six fields the
plan does omit, and a liveness check would read it as evidence of a poll that did not happen. Both
the unit test and the gate assert its absence.

**A Phase 2 test was superseded and replaced, not deleted.** `fetches the canonical endpoint, not the
URL the user typed` asserted the behaviour AC 17 removes. What it actually protected (the rewrite
reaches the URL that is USED, not just the dedupe key) is still covered by the persisted-field cases
beside it, so it became `makes NO fetch at all for a subreddit add`, plus a new companion, `still
fetches a Reddit URL that is not subreddit-shaped`, which keeps a live assertion on the fetch target.

**Unit gates.**
- `src/lib/feedActionsSubreddit.test.ts` → **15 passed.** Zero fetches, placeholder via the shared
  helper, `Subscriptions.title` unset, all seven observations unset, zero items seeded, due
  immediately, the floor in both directions, and a permalink still taking the fetching path.
- `src/lib/pollFeedsSubredditTitle.test.ts` → **10 passed.** Uses the merging payload double from
  `pollFeedsRateLimit.test.ts`, so "key omitted" and "key written" are distinguishable outcomes.

**Browser gate: `node scripts/gate-reddit-subreddit-add.mjs` → PASS, 24 assertions, 0 failures.**

```
ok: the subreddit add succeeded (200)
ok: and returned in 218ms, far inside the 60s Reddit budget it never entered
ok: feeds.title is the placeholder (got "r/gate...sub")
ok: [description|siteUrl|resolvedUrl|etag|lastModified|lastStatus|lastPolledAt] was not invented
ok: zero items were seeded at add time (got 0)
ok: seededFrom sits 25h before the add
ok: ALL 3 items of the first fill are visible to the subscriber (got 3)
ok: still exactly ONE feed doc for that subreddit (got 1) — the doc was reused
ok: the second subscriber sees only the recent 3, NOT the accumulated 6 (got 3)
gate-reddit-subreddit-add: PASS
```

**Why the visibility assertion is a gate and not a unit test.** The floor is applied as a Mongo
`Where` (`unreadSummary.ts`, `itemAtOrAfter`), whose own docblock records that a bare `publishedAt >= floor` silently
hides undated items because a Mongo range comparison matches neither null nor a missing field. A JS
re-implementation of that predicate in a test would re-implement the semantics the bug lives in, so a
green result would prove only that two pieces of our own code agree. The real database is the only
honest oracle. The first fill is simulated by insert rather than polled, because polling for real
would contact reddit.com, which is the exact thing AC 17 forbids; what matters is the fill's SHAPE
(entries dated across the previous 24 hours), and the fixture includes one at 23 hours old
specifically, since that is the entry a too-high floor hides.

**Mutation-checked over the load-bearing lines, three mutants, all killed.**

| Mutant | Killed by |
|---|---|
| `SUBREDDIT_SEED_FLOOR_HOURS = 0` (floor too high) | gate: `ALL 3 items of the first fill are visible` → **got 0**, the feed reads empty for a day |
| `seededFrom = null` for a subreddit (floor too low) | gate: `the second subscriber sees only the recent 3` → **got 6**, the flood case |
| poll title write made unconditional | 5 of 10 unit tests failed, including `leaves an already-corrected title alone` |

All three reverted, `pnpm typecheck` clean, `pnpm test` **897 passed / 57 files**, and the browser
gate re-run green afterwards rather than assumed.

### Step 7 — Full suite and every gate green (2026-08-06) — PASSED, with one pre-existing failure isolated

**Automated.** `pnpm typecheck` clean. `pnpm test` → **57 files, 897 tests, 0 failures** (was 55 / 871
at the phase start, so this phase added 2 files and 26 tests).

**Every gate this phase added, re-run together on 2026-08-06, BEFORE the seed-limit hide.** The
add-notice row is superseded by the 40-assertion transcript recorded under Step 3 above; the others
are unaffected by that change.

| Gate | Result | Assertions |
|---|---|---|
| `gate-reddit-manage-state.mjs` | PASS | 18 |
| `gate-reddit-sidebar-clean.mjs` | PASS | 14 |
| `gate-reddit-add-notice.mjs` | PASS | 16 |
| `gate-reddit-refresh-notice.mjs` | PASS | 16 |
| `gate-reddit-subreddit-add.mjs` | PASS | 24 |

**Pre-existing gates re-run, because this phase touched the reader's toast surface, the add dialog
and the poll path:**

| Gate | Result |
|---|---|
| `gate-refresh-read.mjs` | PASS, 0 failures. Its own assertion `the marked selector settled on the READ's toast despite a newer toast in front of it` is the exact risk Step 4's toast placement was reasoned around. |
| `gate-mark-all.mjs` | PASS, all assertions |
| `gate-feeds-add.mjs` | PASS, all assertions |
| `gate-sidebar-dots.mjs` | PASS, all assertions |
| `gate-kick-failure.mjs` | PASS |
| `gate-feed-health.mjs` | **53 ok / 4 FAIL — pre-existing, NOT this phase** |

**The `gate-feed-health` failure, isolated rather than assumed.** All four failures are in its Case 7
leg, where a real scheduled poll must clear the mark: `the poll actually fetched the feed (0 → 0
fixture hits)`. The cron trigger is accepted (200) but the fixture is never fetched, so the counter
never resets.

It was **not** taken on trust that this was environmental. The four files this phase changed in the
fetch path (`pollFeeds.ts`, `feedActions.ts`, `feedSeedLimit.ts`, `redditCanonical.ts`) were checked
out at `4e26f3a`, the pre-phase-3 commit, the dev server restarted against them, and the gate re-run:
**the identical four failures reproduced**. The phase-3 files were then restored and every gate above
re-run green. The cause is this worktree's environment, which has no `.env` (see the handoff's
environment trap); the `CRON_SECRET` supplied on the command line satisfies the endpoint's auth but
the job path still does not fetch here. Two other gates needed `ALLOW_LOOPBACK_FETCH=1` on the dev
server for the same reason, and passed once it was set.

**This is a real gap in local coverage and is recorded as one, not waved past.** Nothing in this
phase depends on that leg, and the 53 passing assertions cover the failing-mark behaviour this phase
touches. It belongs in the handoff as an environment item for whoever next runs the full gate set
here.

**Command used for the dev server throughout** (this worktree has no `.env`, so all three are
explicit, and `localhost` is required because the server binds IPv6-only):

```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed ALLOW_LOOPBACK_FETCH=1 \
  CRON_SECRET=<any> PORT=3000 pnpm dev
```

### Step 6 — Attended walkthrough with Nick — DONE (2026-08-06)

Walked on a dev server against seeded state: a throttled Reddit feed and a throttled non-Reddit feed
in Manage feeds, the sidebar and scope strip, the add dialog, and all three refresh surfaces. Both
items were put to him and both were decided.

1. **The "Posts to start with" control on a subreddit URL — HIDE IT, at the earliest signal.**
   Not annotate, and not leave it. The rule keys on the Reddit host plus a leading `/r` segment, so
   it fires at `reddit.com/r` before a subreddit name is typed: keyed on `subredditOf` the field
   survived through `reddit.com/r/` and vanished on the next keystroke, which he read as a glitch.

   **The accepted cost, stated to him before he chose:** a comment permalink is `/r`-shaped but is
   not canonicalized, so it takes the ordinary count-based seed path where the limit genuinely
   applies. Its control is hidden and the add takes the default. `feedSeedLimit.ts`,
   `effectivePostLimit` enforces that
   rather than leaving the hidden 50 to ride along, which was a blocking review finding in its own
   right. AC 17 in the spec carries the durable version of all of this.

2. **The copy, in all four places — APPROVED AS RENDERED.** No changes. Gate A approved it as text
   in a plan; this was the first time he saw it on screen and it held.

### Code review, the seed-limit hide — 10 rounds (2026-08-06 to 2026-08-07)

| Round | Blocking | Advisory | Where the findings came from |
|---|---|---|---|
| 1 | **1** | 3 | the walkthrough change as first built |
| 2 | 0 | 4 | two of the four from **round 1's own spec fix** |
| 3 | 0 | 3 | one of the three from **round 2's own spec fix** |
| 4 | **1** | 4 | the blocker from **round 3's own fix**, the citation audit |
| 5 | **3** | 6 | two blockers from **round 4's own fix**; the third extended the audit to THIS file |
| 6 | **4** | 7 | three blockers from **round 5's own fix**, including a guard that could not fail |
| 7 | **3** | 6 | all three blockers from **round 6's own fix**, inside the guard itself |
| 8 | **4** | 5 | all four blockers from **round 7's own fix**, inside the guard again |
| 9 | **4** | 5 | the first round after the guard was cut back; all in the guard or its claims |
| 10 | **2** | 7 | round 9's fix pinned one list and left its sibling loose |

**Not closed at zero yet.** The last row is the last round that has reported. This section is a clean
close only when a row reads 0 blocking and 0 advisory, and no row does. Do not close the Asana subtask
on it.

This sentence has now named the wrong round twice, once in each of two consecutive commits, because
each time it stated a number that the same commit made stale. It states the rule instead. Do not read this section as a clean close, and do not close the Asana
subtask on it. The sibling table above is titled "closed CLEAN **at zero findings**" because that one
genuinely reached a 0/0 round; this one has not.

**Round 1's blocking finding.** Hiding the control did not unset it. `postLimit` is one value shared
by both tabs and reset only when the dialog closes, so a 50 chosen on the URL tab before pasting, or
on the OPML tab and carried back, was still submitted for a URL whose control was off screen. A
comment permalink is not a subreddit, so the server honoured it and seeded a 50-item floor the user
never asked for and could not see. Every assertion about the hide was about what is DRAWN, so none of
them could see it. Closed with `feedSeedLimit.ts`, `effectivePostLimit`, plus gate assertions that
read the request body.

**⚠ THAT GUARD IS THE ONE CI NEVER RUNS.** The defect was at the CALL SITE
(`AddFeedDialog.tsx`, `submitUrl`, its `addFeed` call), and restoring the old line leaves the whole unit suite green, and `tsc` clean too (there is no
`noUnusedLocals`, so the orphaned import does not red either):
`feedSeedLimit.test.ts`, `effectivePostLimit` is exercised in isolation and never through the
dialog. Only
`gate-reddit-add-notice.mjs` catches it, and that needs a dev server, Mongo and Mailpit, so it is
local by policy. The repo carries no `.test.tsx` at all (`vitest.config.ts` is `environment: 'node'`
and `@testing-library/react` is not a dependency), so this is a standing limit rather than an
omission here. **Anyone changing that call site must run the gate.**

**A stall was declared and escalated at round 4's predecessor.** Rounds 2, 3 and 4 each found stale
`file:line` citations in the spec, twice inside the previous round's own fix. Presented to Nick, who
chose to audit every citation at once rather than chase them. The audit then drew round 4's blocker
by claiming a completeness it did not have: it swept for `file.ts:NNN` and never for a bare
`` `:NNN` `` continuation, leaving nine wrong, five on lines it had just edited. Both forms are now
swept, and the spec's changelog records the rule.

**One correction came out of the walkthrough itself**, and it was an instruction defect rather than a
build defect: the scope Refresh raises the schedule notice only when EVERY feed in the scope is
Reddit (`reader.tsx`, the `scopeIsAllReddit()` raise after `kickRefresh`), so pressing it on a mixed "All items" scope is correctly silent. The
walkthrough script had said to press Refresh without first selecting the Reddit feed.

### Code review, the schedule-notice work — 4 rounds, closed CLEAN at zero findings (2026-08-06)

**Scoped to Steps 1 to 5 as first built.** The seed-limit hide that came out of Step 6 shipped after
this close and has its own review below; this table does not cover it.

| Round | Blocking | Advisory | Where the findings came from |
|---|---|---|---|
| 1 | 0 | 4 | the original phase code |
| 2 | **1** | 1 | **round 1's own fix** |
| 3 | 0 | 2 | **round 2's own fix** |
| 4 | 0 | 0 | CLEAN |

**Round 2's blocking finding is the one worth remembering.** Round 1's fix cleared the schedule notice
at the start of a tap with `toast.dismiss(CONSTANT_ID)` and re-raised on that same id about 100ms
later. That lands inside sonner's removal window, where a re-raise takes `create`'s already-exists
branch and inherits `delete: true`, so the toast never renders. Silently: no error. Measured at **8 of
8 second taps on an all-Reddit scope showing neither toast nor live region**, which is AC 16a unmet on
the exact scenario it exists for. `kickWarning.ts` had documented this trap in full since Phase E; the
fix was written without reading it. Resolved by minting a **fresh toast id per raise**, which never
reaches the merge branch, so this channel needs no re-raise scheduler. Re-measured 8/8 correct, and
0/6 lost on the harder zero-gap dismiss-then-raise the round-3 fix introduced.

**A stall was declared and escalated at round 3**, per PIPELINE.md: rounds 2 and 3 each found the
previous round's fix carried the next defect, in the same AC and the same channel, which is the
stall's shape (b) twice running. Presented to Nick with the option to move the notice inline and drop
sonner's lifecycle entirely. **Nick chose to accept the current design and run one confirming pass**
(2026-08-06). Round 4 came back clean, which broke the pattern rather than deferring it.

**Two defects were found in the phase's own TESTS, not just in its code**, and both would have made a
gate green against a broken build:

1. The clear-on-tap case's sleeps outlasted the notice's 5s lifetime, so it passed by **expiry**
   rather than by the fix. Caught by mutation testing. It now polls for the raise and asserts the
   sample lands inside the window.
2. `bodyHas(...)` could not fail for a missing toast, because `document.body.innerText` includes the
   `sr-only` live region (Tailwind clips it to 1x1 rather than removing it). Measured returning
   `true` with **every sonner node deleted from the DOM**. Replaced with a real
   `[data-sonner-toast]:not([data-removed="true"])` element check, verified against the live DOM.

**Every fix carries a regression test and every one was mutation-checked.** Mutants executed and
killed across the review: dropping the suppression liveness check, the floor at 0h, a null floor, an
unconditional poll-path title write, reverting the clear-on-tap, the stale `folders` closure, removing
server-side suppression, a constant toast id, removing the row-menu raise, and disabling the toast
while keeping the live region.

**Final verification**: `pnpm typecheck` clean, `pnpm test` **57 files / 897 tests / 0 failures**, all
five phase gates PASS, plus `gate-refresh-read`, `gate-mark-all` and `gate-kick-failure` green. The
refresh-notice gate was run three times consecutively because its row-menu case depends on hover plus
a Radix dropdown, the flake-prone shape; stable across all three.

## Review log

- 2026-08-06 — BLOCKED — 3 blocking / 2 advisory. Just-in-time pass against the shipped Phases 0 to 2.
  Two stale citations in Step 5 (`feedActions.ts` shifted when Phase 2 moved canonicalization to the
  top of `addFeedForUser`). One substantive: "skip the validation fetch" would have thrown, because
  `fetched` is read at nine further sites including an unconditionally reachable `seedFloorFrom`
  fallback that both the new-doc and reused-doc paths reach. Advisories: Phase 2's carried AC 14
  constraint was dropped, and the new poll-path title write did not reference Phase 1's
  omit-means-unchanged idiom. Separately surfaced: the phase also owns the stale `feedHealth.ts`
  docblock, which the spec and handoff both assign here and this file never mentioned.
- 2026-08-06 — APPROVED — 0 blocking / 1 advisory, fixed. Pass 2 fact-checked the pass 1 edits rather
  than re-reviewing the plan: 18 code claims verified, 17 confirmed, 1 wrong (the read-site count was
  eight, actually nine). Also traced that a 429 never reaches the title-write block, which the edited
  text already gated correctly, and confirmed `Feeds.ts` has no hooks and no required field among the
  six left unset. Gate A resolved the copy and the date question; both are recorded under
  Clarifications and pinned verbatim into Steps 1, 3 and 4.
- 2026-08-06 — CODE REVIEW CLEAN — 4 rounds (1 blocking / 7 advisory total, all fixed, none waived).
  Round 2 found a blocking defect in round 1's own fix; a stall was declared at round 3 and escalated
  to Nick, who chose to keep the design and run one confirming pass; round 4 returned zero findings.
  Full round table and the two test-level defects are in the Execution log above.
- 2026-08-07 — **GUARD DELETED, REVIEW STOPPED** (Nick). The reference guard only ever read two
  markdown documents and five source comments, so it could not affect the product. Rounds 6 to 10
  produced 17 blocking findings, and the 13 from round 7 on were all in the guard or in claims
  about it, with none in the product code, which has drawn none since round
  1. Round 10 then measured its reach: 2 of the 64 documents in `docs/`, with 1,241 line references across 34 documents (measured over `docs/`'s 64 markdown files, excluding the two this change converted and the two transient handoffs, which are edited constantly and made the figure drift)
  untouched. **It was costing more than the rot, so it is gone**: `check-doc-refs.mjs`, its test
  and its package script are removed.

  What survives is the part that needed no tool. The two documents name a file and a symbol instead
  of a file and a line number, which is durable on its own. Reference accuracy is a reader's job
  again, here and everywhere else in `docs/`.

  **The honest account of this review:** the product change is 110 lines across two files and was
  correct from round 2. The remaining 1,000-odd lines of churn were documentation and the tool. The
  stall was declared twice and broken twice, and both times the fix moved the problem rather than
  ending it. Ending it took deleting the tool.
- 2026-08-07 — REVIEW ROUND 10 — 2 blocking / 7 advisory, all closed. Round 9 pinned the DOCUMENT
  list and left the LINE-REFERENCE SCOPE loose, so swapping the phase plan there for a newly converted
  source file kept the length at 7, kept both paths in the output, and left every test green while
  the larger document went unscanned. The scope line is now asserted whole rather than by substring,
  two more self-test legs pin the second document and the source-file continuation scan, and a floor
  on the reference count stops the surface shrinking by document split. The resolver was
  case-insensitive on macOS, so a citation with the wrong case would pass locally and red on CI
  against a protected `main`.

  **The round also resized the problem.** The backlog of 24 is SOURCE files only. There are 1,241 line references across 34 documents (measured over `docs/`'s 64 markdown files, excluding the two this change converted and the two transient handoffs, which are edited constantly and made the figure drift),
  including this feature's own sibling phase plans. This change converted 2 of the 64 documents in `docs/`.
- 2026-08-07 — REVIEW ROUND 9 — 4 blocking / 5 advisory, all closed. The first round since the cut,
  and the findings are smaller because the guard is. One surviving sentence still claimed the guard
  checks symbols, which also falsified the entry announcing that it does not. The file-existence rule
  covers three extensions and both the script and the spec stated it without qualification, so a
  cited `ci.yml` or handoff path reads as covered when it is not. The guard's rules could all fire
  while guarding almost nothing: dropping the phase plan from its document list removed half the
  surface with every check green, so the surface is now printed and the suite asserts its membership.
  The script, its package script and its test were named for symbol checking, which the script had to
  undo by printing a disclaimer; they were renamed, and then the whole guard was deleted, one entry
  above.
- 2026-08-07 — STALL DECLARED AND BROKEN BY CUTTING THE GUARD BACK (Nick). Rounds 6, 7 and 8 each
  found four, three and four blocking defects inside the reference guard, since deleted, and none in the product code,
  which has drawn no blocking finding since round 1. The cause was structural rather than careless:
  symbol checking meant reading English prose with regular expressions, so each pattern added to stop
  a silent miss created a false failure, and each narrowing created a new miss. The script now checks
  only that named files resolve and that no line reference survives, which requires no judgement
  about prose. **Written at the time; the script was deleted entirely a day later.** It went from
  343 lines to 164, and round 9's fixes took it back to 183. **Symbols are no longer checked at all**, and both
  documents say so where they used to claim otherwise.
- 2026-08-07 — REVIEW ROUND 8 — 4 blocking / 5 advisory, all closed. All four blockers were in round
  7's own fix to the guard, which is the third consecutive round whose findings were inside the tool
  rather than the product. The "one leg per form" assertion compared the leg count to itself and so
  could not notice a form added with no leg; the forms are now one declared list and the counts come
  off it. The adjacency heuristic missed three of four ordinary shapes, and a live citation of
  `isRateLimitSuppressionLive` was unread; a fourth reference form covers the prose order. The
  recorded backlog was wrong at 18 and is 24 across 19 files. Symbol resolution was a substring test,
  so a rename to a superstring survived it. **Most of these fixes were then deleted with the symbol
  checking itself**, one entry above; they are recorded because they are the evidence that led to
  that decision, not because the code survives.
- 2026-08-07 — REVIEW ROUND 7 — 3 blocking / 6 advisory, all closed. **Written in the present tense
  at the time; most of what it describes was deleted with the symbol checking on 2026-08-07.** All three blockers were in round
  6's own fix to the guard. The line-reference ban could not see a BARE `:NNN` continuation, which is
  round 4's blocking defect returning inside the tool written to end it, and the spec had already
  stated the rule the ban did not implement. The guard also overstated its reach: it reported 12
  prose-only references while 49 of 178 file mentions matched no reference form at all, and a stale
  symbol beside one of them passed. It now measures coverage by character offset, reports the real
  number, and FAILS when an unread mention sits next to a symbol. Two more self-test legs cover the
  continuation and the unread mention, and the guard's suite test asserted one leg per declared form
  rather than a fixed list, so adding a form without a leg reds.
- 2026-08-07 — REVIEW ROUND 6 — 4 blocking / 7 advisory, all closed. **Written in the present tense
  at the time; most of what it describes was deleted with the symbol checking on 2026-08-07.** Three blocking findings were in
  the previous round's own fix again: one citation repointed onto the wrong subject, two invented
  counts, and a check script that could not fail for either symbol the change introduced, proven by
  the reviewer renaming both and watching it report PASS. The script now reads three reference forms,
  checks that every named file resolves, bans line references in the documents and in the five source
  files this change renumbered, and carries a `--self-test` that mutates each form to prove the check
  fires. The guard's suite test ran both, so CI enforced them without an edit to
  `ci.yml`, which another lane owns.

  **Backlog, deliberately not done here.** Recounted 2026-08-07 with the guard's own two patterns, and
  the earlier figure of eighteen was wrong in both directions: **24 line references across 19 SOURCE
  files** outside the two documents this change converted, excluding the guard script's own example strings and six
  `a.test:3000` host:port artifacts in `devTrustedOrigins.test.ts`, which are not references at all.

  ⚠ **AND THAT IS ONLY THE SOURCE HALF.** A further **1,241 line references across 34 documents (measured over `docs/`'s 64 markdown files, excluding the two this change converted and the two transient handoffs, which are edited constantly and made the figure drift)**, including this feature's own sibling phase plans: `phase-2-reddit-host-class.md` holds
  51, `phase-1-rate-limit-aware-polling.md` 38, `phase-0-measure-production.md` 21. They are NOT
  backlogged, because converting them is a project rather than a follow-up, and this change converted
  2 of the 64 documents in `docs/`. Clearing the 24 above does not clear the rot; it clears the part this change
  is answerable for.

  Fourteen modules: `boundedExtraction.ts` and its test, `captureTemplate.ts`,
  `captureTemplateExemplar.test.ts`, `conversionCache.ts`, `extraction.test.ts`,
  `feedActions.test.ts`, `feedFetcher.ts`, `opml.test.ts`, `opmlExport.test.ts`,
  `pollFeedsRedditFloor.test.ts`, `unreadSummary.ts`, `DotsSeen.ts`, `reader.tsx`. Five gates:
  `gate-chrome.mjs`, `gate-kick-refresh.mjs`, `gate-opml.mjs` (two), `gate-opml-export.mjs`,
  `gate-token-ux.mjs`.

  **`gate-kick-refresh.mjs` holds five bare continuations**, the largest single concentration in the
  repo and the exact form round 7 blocked on, so convert that one first. `pollFeedsRedditFloor.test.ts`
  is live rot rather than bookkeeping: it cites the failure log line at a line that is now a comment
  about subreddit placeholder titles. The boundary was a list inside the deleted guard; it is now just this paragraph.
- 2026-08-07 — CODE REFERENCES CONVERTED — every reference in this file and in the spec now names a
  file and a symbol instead of a file and a line number, and a guard asserted each named symbol still
  existed. **The symbol half was removed on 2026-08-07 and the guard itself deleted shortly after**;
  see the entries above. The reference form survives as a convention with no tool behind it. Nick's call after the review stalled a second time on citation rot. The
  script caught two real errors in the conversion itself, one of them a symbol that never existed.
- 2026-08-06 — CODE REVIEW, SEED-LIMIT HIDE — 5 rounds so far, NOT clean (5 blocking / 20 advisory,
  all fixed as found). This is a SECOND review, on the Step 6 walkthrough change, and it is separate
  from the clean close above: that one covers Steps 1 to 5 as first built. Round 1's blocker was a
  hidden control whose value was still submitted. Rounds 2 to 5 were dominated by one root cause,
  stale `file:line` citations in the spec, twice inside the previous round's own fix; a stall was
  declared at round 3 and escalated to Nick, who chose a full audit over chasing instances. Round 4
  then blocked on the audit claiming a completeness it did not have, and round 5 on two further
  defects in that fix plus the same rot in THIS file, which the audit had not covered. **The phase's
  Asana subtask must not close until a round reports zero findings.**
