---
title: Phase 1 — Rate-limit-aware polling, any host (Reddit rate limits)
status: approved
spec: ../../specs/riverbed-reddit-rate-limits.md
phase: 1
asana: 1217246816439371
created: 2026-08-06
updated: 2026-08-06
---

# Phase 1 — Rate-limit-aware polling (any host)

Spec: [Rate-limit-aware polling (Reddit)](../../specs/riverbed-reddit-rate-limits.md)

## Deliverable

An upstream HTTP 429 stops being a failure anywhere in Riverbed. It becomes a distinct third health
state that never increments `consecutiveFailures`, never paints the failing mark at any counter
value, defers the next poll by a bounded floor, is counted separately in the cycle summary, and does
not make a manual refresh report the feed as unreachable.

Nothing in this phase is Reddit-specific. It fixes GitHub, Cloudflare-fronted blogs, and any other
throttling host at the same time.

## AC ledger

| Spec AC | This phase | Notes |
|---------|-----------|-------|
| 1 | closed | Phase 0 |
| 2 | **CLOSES** | 429 never increments the counter; mark suppressed at any counter |
| 3 | **CLOSES** | New `rateLimitedAt` date field; `RefreshResult.rateLimited` renamed `refreshDenied` |
| 4 | **CLOSES** | `Retry-After` as a bounded floor |
| 5 | **CLOSES** | Deferral without `Retry-After` |
| 6 | **CLOSES** | Cycle summary counts it separately |
| 7 | **CLOSES** | A manual refresh stops reporting a throttled feed as failed |
| 8, 9, 9a, 10 to 13 | open | Phase 2 |
| 14, 15, 16, 16a, 17 | open | Phase 3 |

Closes 6. Twelve remain open after this phase.

**~~⚠ If Phase 0 Step 3 observed any 403:~~ RESOLVED 2026-08-06, this contingency does NOT fire.**
Phase 0 measured eleven failing Reddit feeds and all eleven carry `lastStatus: 429`; there was no
403. AC 12 and the Reddit host-class predicate therefore stay in Phase 2, and **this ledger needs no
edit**. Left in place rather than deleted so a reader can see the branch was evaluated.

## Client / external dependencies

None. Every step is local code and unit tests.

## Steps

### Step 1 — Add the `rateLimitedAt` field and free the name

**What gets built:**

1. A new `date` field `rateLimitedAt` on `feeds`, inside the existing collapsible alongside
   `lastStatus` and `consecutiveFailures` (`src/collections/Feeds.ts:52-70`). A date rather than a
   boolean so AC 14's Phase 3 copy can say since when, at no extra cost. Admin description states it
   is set by the scheduled poll only. No em-dashes in that description.
2. **The rename that has to happen first:** `RefreshResult.rateLimited` →
   `refreshDenied`, at all three sites — `src/lib/feedManageActions.ts:35` (the type),
   `:40` (the assignment), and `src/app/_frontend/ManageFeedsPanel.tsx:106` (the consumer).

   That field means "Riverbed refused your refresh tap" via its own inbound limiter on
   `/app-feeds/:id/refresh`. It is consumed in the exact component Phase 3 edits. Left alone, one
   200-line file would hold two unrelated `rateLimited` concepts.

3. `pnpm generate:types` (never hand-edit `src/payload-types.ts`).

**Do NOT reuse `lastStatus`.** `feedHealth.ts:29-33` records a prior decision never to key health on
it, because it is written by both fetch paths and a user-initiated kick could then paint the mark.

**Verification:**
- `pnpm generate:types` then `pnpm typecheck` — clean, and `src/payload-types.ts` carries
  `rateLimitedAt` on the `Feed` type.
- `grep -n 'rateLimited' src/lib/feedManageActions.ts src/app/_frontend/ManageFeedsPanel.tsx`
  returns **no** match for the bare `rateLimited` identifier. A repo-wide grep is not the gate — the
  new field legitimately spreads that string; typecheck proves the rest of the rename.

### Step 2 — Classify a 429 in the fetch result and the persist boundary

**Gated by:** Step 1's typecheck is clean and the rename is complete.

**What gets built:** `fetchAndPersistFeed` (`src/lib/pollFeeds.ts:62-122`) learns to tell a
rate-limited outcome from a failure.

- `FetchAndPersistResult` gains `rateLimited: boolean` and `retryAfter: Date | null`.
- `fetchFeed` already returns `{ status, error: 'HTTP 429' }` (`feedFetcher.ts:304-307`); parse and
  surface the `Retry-After` response header alongside it. Both header forms: delta-seconds and
  HTTP-date. Unparseable or already-past values resolve to `null`.

  **Extract it in `feedFetcher.ts`, as a new `retryAfter` field on `FetchResult`**, in the same
  place and shape as the existing `etag` / `lastModified` extraction (`feedFetcher.ts:298-300`).
  The `Response` object is only in scope inside `fetchFeed`, so this is the one location that can
  read the header at all; naming it here stops an implementer inventing a second path.
- The `observation` object writes `rateLimitedAt` on a 429 and clears it otherwise, **subject to the
  source rule below**.

**⚠ The SET is scheduled-only; the CLEAR is not. This is the step's sharpest edge.**

`fetchAndPersistFeed` is the **single shared fetch boundary** — `runPollCycle` calls it with
`source: 'scheduled'`, and every manual path calls it with `source: 'manual'` (`scopeRefresh.ts:132`
and the `/app-feeds/:id/refresh` route). Spec AC 3 is source-asymmetric in one direction only:

> The scheduled poll is the only path that **sets** it ... A manual kick never sets the field, but a
> manual fetch that resolves either way clears it, so a recovered feed carries no stale badge.

So, inside the `observation` block:

- **429 and `source === 'scheduled'`** → set `rateLimitedAt`.
- **429 and `source === 'manual'`** → **omit the key entirely**. Do not set it, and do not clear it. A
  manual 429 resolved no useful outcome and must leave the scheduled poller's bookkeeping alone.
- **Any resolved fetch that is not a 429, either source** → clear it.

**"Leave it alone" means OMIT the key, never write `null`.** `observation` is built up conditionally
and written once through a single partial `payload.update` (`pollFeeds.ts:119`). In a partial update
an omitted key leaves the stored value untouched, while an explicit `null` **actively clears it**. So
the three cases are two different mechanics, not three values:

| Case | Mechanic |
|---|---|
| 429, scheduled | assign `observation.rateLimitedAt = now.toISOString()` |
| 429, manual | **assign nothing** — the key never appears on `observation` |
| resolved non-429, either source | assign `observation.rateLimitedAt = null` |

The function already depends on exactly this distinction two lines apart: `etag` and `lastModified`
are assigned only inside `if (result.etag)` / `if (result.lastModified)` (`pollFeeds.ts:92-93`)
precisely so a response lacking them does not wipe the stored validators. Follow that idiom.

**The failure this prevents.** Writing `null` in the manual-429 branch clears the mark on a feed a
scheduled poll had correctly marked, so a user who taps Refresh on a still-throttled feed makes the
red failing mark **reappear** — and Phase 0 established that every feed this spec targets is already
at or above `FEED_FAILING_THRESHOLD`, so it reappears immediately, on exactly the feeds the phase
exists to fix.

The function already threads exactly this asymmetry for the adjacent field: `lastPolledAt` on
`scheduled`, `lastManualRefreshAt` on `manual`, at `pollFeeds.ts:86-88`. Follow that shape.

**Why this is not a nicety.** Step 4 makes `rateLimitedAt` suppress the failing mark. If a manual tap
could set it, one user's Refresh on any throttling host would un-paint a genuinely failing feed's
health mark — which is precisely the user-written health field `feedHealth.ts:29-33` records a prior
decision to reject, and precisely the defect the spec's own finding H1 caught once already
(`Feeds.ts` claiming `lastPolledAt` was scheduled-only while a manual path wrote it unconditionally).
Step 1's admin description says "set by the scheduled poll only"; without this gate that description
ships false on day one.

**The clearing rule, which is not "on 200":** any poll outcome that **resolved a fetch** and is not
rate-limited clears the field, a success **or** a failure. Clearing only on 200 would leave a feed
that 429s and then starts returning 500 carrying `rateLimitedAt` forever, and Step 4 would suppress
its mark forever, so the red mark would stop meaning anything for any feed throttled once.

**A denied claim clears nothing.** It resolves no fetch, returns at `pollFeeds.ts:80` before an
observation exists, and `runPollCycle` continues at `:192` under the comment at `:177-189` requiring
that feed's bookkeeping be left completely untouched.

**Verification:** `pnpm test src/lib/pollFeeds` — new unit tests assert, with `source: 'scheduled'`,
that a mocked 429 sets `rateLimited: true` and writes `rateLimitedAt`; a 200 clears it; a 500 also
clears it; a denied claim writes neither. Plus the source gate: **a 429 with `source: 'manual'`
leaves `rateLimitedAt` exactly as it found it**, and **a 200 with `source: 'manual'` DOES clear it**.
Those last two are the AC 3 asymmetry and are the assertions most likely to be omitted.

**⚠ The manual-429 fixture MUST start from a non-empty `rateLimitedAt`, or the test proves nothing.**
Seed the feed doc with a pre-existing `rateLimitedAt` (the state a prior scheduled 429 leaves behind),
run the manual 429, then assert that **exact timestamp is still there** — not merely that the field
is absent. Starting from an empty feed makes "omit the key" and "write `null`" produce an identical
observable result, so the assertion would pass against the defective implementation described above.
This is the one gate in the phase where the fixture's starting value, not the assertion, is what
gives it teeth.

### Step 3 — Bookkeeping: the counter, and the bounded `Retry-After` floor

**Gated by:** Step 2's tests pass.

**What gets built:** the `runPollCycle` bookkeeping block (`pollFeeds.ts:195-213`) grows a
rate-limited branch, placed after the existing `result.throttled` early-continue.

- `consecutiveFailures` is **left exactly as it was** — not incremented, and not reset to zero. The
  feed's real failure history survives the throttle and returns if the feed is genuinely dead.
- `nextDueAt = now + max(Retry-After, effectiveIntervalMinutes(override, consecutiveFailures))`.
  A **floor, never a schedule**. Bounded above by `BACKOFF_CAP_MINUTES` (`pollFeeds.ts:7`, 24h).
  Absent, unparseable or past `Retry-After` falls through to the effective interval alone.

**Why the max matters:** a bare `now + Retry-After` would let a Reddit 429 carrying `Retry-After: 30`
re-poll in 30 seconds, which is what Phase 2's whole cadence contract exists to prevent.

**Verification:** `pnpm test src/lib/pollFeeds` —
- a 429 at `consecutiveFailures = 0` leaves it 0; at `= 3` leaves it 3;
- `Retry-After: 120` on a feed whose effective interval is 1440 minutes writes the **1440-minute**
  value, not now + 120s;
- an HTTP-date value is honoured;
- `Retry-After: 999999` is capped at 24h;
- `Retry-After: notanumber` and a past date both fall through to the effective interval.

### Step 4 — Suppress the failing mark, at any counter value

**Gated by:** Step 3's tests pass.

**What gets built:** `isFeedFailing` (`src/lib/feedHealth.ts:38`) widens from taking a bare counter
to taking the feed, and returns false when `rateLimitedAt` is set regardless of the counter. Both
derivation sites inherit it: `SummaryFeed.failing` (`src/lib/unreadSummary.ts:332`) and Manage feeds
(`src/app/_frontend/ManageFeedsPanel.tsx:168`).

**The parameter must accept an absent feed.** Today's signature is
`(consecutiveFailures: number | null | undefined)` and the Manage-feeds site calls it as
`isFeedFailing(s.feed?.consecutiveFailures)` — an optional chain, because `Sub['feed']` can be absent
at runtime. The widened signature therefore takes
`Pick<Feed, 'consecutiveFailures' | 'rateLimitedAt'> | null | undefined` (a structural `Pick`, not
the whole `Feed`, so unit tests need no full fixture), the call site becomes `isFeedFailing(s.feed)`,
and a nullish feed reports **not-failing**. Dropping the optional chain instead would turn a missing
feed into a crash on a hot render path.

**Both derivation sites already carry the field, verified rather than assumed.** `unreadSummary`
queries feeds at `depth: 2` with **no `select`** (`unreadSummary.ts:285-287`), and its own comment at
`:327-328` records that the populated Feed doc already carries the counter. Manage feeds fetches
`/api/subscriptions?limit=200&depth=2` with no projection (`ManageFeedsPanel.tsx:54`), and its `Sub`
type is `Omit<Subscription, 'feed'> & { feed: Feed }` (`:17`), so `Feed` picks up `rateLimitedAt`
from `generate:types` with no local type edit. **No `select` projection has to be widened anywhere.**
Had either site projected, Step 4 would read `undefined`, suppress nothing, and still pass every unit
test in this phase.

**Into the predicate, not the call sites.** `feedHealth.ts`'s docblock records that the threshold has
exactly two derivations through one shared predicate and calls a third importer "a review finding,
not a style call". Adding `&& !rateLimitedAt` at each site is exactly the drift it exists to prevent.

**The counter rule alone is not enough, and this is the step that would have been skipped.** Every
feed this spec exists to fix is already at or above the failing threshold — Phase 0's gate query
selects them that way. A 429 neither succeeds nor resets, so a mark keyed on the counter alone would
leave those feeds red forever while Step 3's tests all passed.

Also update the `feedHealth.ts` docblock: it currently states health keys on `consecutiveFailures`
alone.

**⚠ Existing tests break on this signature change and MUST be migrated in this step.**
`src/lib/feedHealth.test.ts` calls `isFeedFailing` with a **bare number** eleven times (lines 12, 16,
20, 21, 30, 31, 37, 44, 45, 51, including the `null` and `undefined` cases at 44-45 and the negative
at 51). Every one fails to typecheck under the widened parameter. Rewrite each to pass a
`{ consecutiveFailures }` object, keeping the existing threshold assertions intact — they are the
regression guard on `FEED_FAILING_THRESHOLD` and must not be weakened while being reshaped. Preserve
the nullish cases by passing `null` / `undefined` as the **feed**, which is the behaviour the Manage
panel now depends on.

**Verification:** `pnpm test src/lib/feedHealth src/lib/unreadSummary` —
- a feed at `consecutiveFailures = 3` **with** `rateLimitedAt` set reports not-failing at both sites;
- the same feed **without** it reports failing;
- a feed at 0 with neither reports not-failing;
- a `null` and an `undefined` feed both report not-failing;
- every pre-existing threshold assertion in `feedHealth.test.ts` still passes after the reshape, at
  the same boundary values.

### Step 5 — Account it separately in the summary and the manual path

**Gated by:** Step 4's tests pass.

**What gets built:**

1. `PollSummary` (`pollFeeds.ts:20-27`) gains `rateLimited: number`, incremented in the new branch
   and included in the cycle log line at `:236-238`. It stays distinct from `failed` and from the
   claim-denied `throttled`.
2. `runScopeRefresh` (`src/lib/scopeRefresh.ts`) carries the signal through `PerFeedResult`, and
   `aggregateOutcome` (`:65`, called at `:150`) treats a rate-limited feed as **not failed**.

Without (2), a GitHub or Cloudflare 429 during a manual Refresh still paints "Could not reach some
feeds", which is the failure user story 4 names.

**⚠ `scopeRefresh.test.ts`'s local fixture must be widened in this step.** It unit-tests
`aggregateOutcome` directly through a `feed()` helper typed
`Partial<{ throttled: boolean; failed: boolean; newItems: number }>` (`scopeRefresh.test.ts:17-20`),
used across eight assertions. Add the rate-limited field to both that `Partial` and the helper's
default object literal, so the existing eight assertions keep compiling and keep asserting what they
assert today — the precedence order documented at `:10-15` (failed beats new items beats
all-throttled) is a deliberate contract and must come through the change unchanged.

**Decide the precedence explicitly:** a rate-limited feed is **not failed**, and it must not
outrank a genuine failure either. A mixed scope carrying one real failure and one 429 still reports
`failed`. Only a scope with no failures at all may let the rate-limited signal show through.

**Verification:** `pnpm test src/lib/pollFeeds src/lib/scopeRefresh` —
- a mixed cycle (one ok, one failed, one claim-denied, one 429) lands all four in the right buckets
  and the log line includes the rate-limited count;
- `runScopeRefresh` over one healthy feed and one 429ing non-Reddit feed returns an outcome that is
  not `failed`;
- a scope with one genuinely failed feed **and** one 429 still returns `failed`;
- all eight pre-existing `aggregateOutcome` assertions still pass unchanged.

Assert the **outcome only**, never the rendered string: "Could not reach some feeds" renders at
`reader.tsx:639` gated solely on `kickOutcome === 'failed'`, which a server unit test cannot observe.

### Step 6 — Full suite green

**Gated by:** Steps 1 to 5 all pass.

`pnpm typecheck && pnpm test` — the whole suite, not just the touched files. The rename in Step 1
reaches a React component, and `unreadSummary` has broad callers.

**Verification:** both commands exit 0. Any pre-existing failure is recorded here before this phase
is called done, never silently carried.

## Traceability

| Spec AC | Proven by |
|---------|-----------|
| 2 | Step 3's counter assertions (0 stays 0, 3 stays 3) + Step 4's suppression tests at counter 3 |
| 3 | Step 1's `generate:types` + file-scoped grep gate; Step 2's set/clear tests including 429 → 500, **plus the source-asymmetry pair: a manual 429 sets nothing, a manual 200 clears** |
| 4 | Step 3's `Retry-After` tests: 120 against a 1440 interval, HTTP-date, 999999 capped, unparseable |
| 5 | Step 3's fall-through assertion (deferral ≥ effective interval) |
| 6 | Step 5's mixed-cycle summary test |
| 7 | Step 5's `runScopeRefresh` outcome test |

## Risks

| Risk | Fallback |
|------|----------|
| **A manual refresh sets `rateLimitedAt` and un-paints a genuinely failing feed's mark** | Step 2 gates the SET on `source === 'scheduled'` and tests the manual-429 case explicitly. This is the review's first blocking finding, 2026-08-06. |
| **Existing unit tests break silently on the two widened signatures** | Named and scoped in Steps 4 and 5 with the exact files, line numbers and call counts (`feedHealth.test.ts` 11 calls, `scopeRefresh.test.ts` 8 assertions behind one helper). Step 6's full-suite gate is the backstop. |
| Widening `isFeedFailing`'s signature breaks callers that pass a bare number | Typecheck catches every one at Step 4. Both known sites already hold the feed doc, and neither narrows it with `select` — verified against `unreadSummary.ts:285-287` and `ManageFeedsPanel.tsx:54` rather than assumed. |
| The `refreshDenied` rename misses a site and the two concepts silently coexist | Step 1's gate is file-scoped grep plus typecheck. The rename happens BEFORE the new field is introduced, so the compiler sees an unambiguous name at every point. |
| A host sends a hostile `Retry-After` (weeks out) and parks a feed indefinitely | Step 3 caps at `BACKOFF_CAP_MINUTES` (24h) and rejects past/unparseable values. |
| `Retry-After` parsing differs across hosts | Both RFC forms are covered by tests. Anything else falls through to AC 5's path, which is always safe. |

## Verification

Run before calling this phase done:

1. `pnpm typecheck` — clean.
2. `pnpm test` — full suite green.
3. `src/payload-types.ts` regenerated (never hand-edited) and carrying `rateLimitedAt`.
4. No bare `rateLimited` identifier remains in `feedManageActions.ts` or `ManageFeedsPanel.tsx`.
5. A feed receiving only 429s never satisfies `isFeedFailing`, at any counter value.
6. The cycle log line reports rate-limited separately from failed and from throttled.
7. `feedHealth.ts`'s docblock updated to describe the new suppression.
8. **A manual refresh never sets `rateLimitedAt`**, and a manual resolved fetch still clears it.
9. **Both pre-existing test files migrated, not deleted or weakened** — `feedHealth.test.ts` keeps
   its threshold boundary assertions, `scopeRefresh.test.ts` keeps its eight precedence assertions.

## Clarifications

### Session 2026-08-06

Round 1 of the just-in-time review returned two blocking and two advisory findings. All four were
**code-discoverable** and were closed from the repo and the approved spec, so none needed a decision
from Nick. Recorded here, and each one applied into the step it touches rather than only listed:

1. **The SET is scheduled-only (blocking).** Step 2 originally said the observation "writes
   `rateLimitedAt` on a 429 and clears it otherwise", with no source gate, even though
   `fetchAndPersistFeed` is shared by the scheduled cycle and every manual path. Spec AC 3 is
   explicit that only the scheduled poll sets the field while any resolved manual fetch clears it.
   Resolved into Step 2 as a three-case rule, with the two asymmetry assertions added to its gate.
2. **Two existing test files break on the widened signatures (blocking).** `feedHealth.test.ts`
   passes a bare number in 11 places and `scopeRefresh.test.ts` drives eight assertions through one
   typed helper. Neither was mentioned anywhere in the plan. Resolved into Steps 4 and 5 with exact
   locations and an explicit instruction to preserve, not weaken, the existing assertions.
3. **`Retry-After` extraction had no named home (advisory).** Fixed in Step 2: a new `retryAfter`
   field on `FetchResult`, extracted in `feedFetcher.ts` alongside `etag` / `lastModified`.
4. **A stale line citation (advisory).** The denied-claim comment is at `pollFeeds.ts:177-189` and
   the `continue` at `:192`; the plan cited `:190-193` for both. Corrected in place.

Closed by this session independently of the review, because Step 4 would otherwise have shipped a
defect that every unit test in this phase would still have passed:

5. **Neither derivation site projects its feed query**, so `rateLimitedAt` is genuinely in scope at
   both. Verified at `unreadSummary.ts:285-287` (`depth: 2`, no `select`) and
   `ManageFeedsPanel.tsx:54` (`/api/subscriptions?depth=2`). Written into Step 4 as verified fact.
6. **The Manage-feeds call site optional-chains its feed**, so the widened parameter must accept a
   nullish feed and report not-failing. Pinned in Step 4 as a `Pick<Feed, …> | null | undefined`
   signature, which also keeps unit fixtures small.

Round 2 reviewed the edits above rather than the original plan, and returned one further blocking
finding — round 1's own fix carrying the next defect, in the same AC. Also code-discoverable, also
closed without a decision from Nick:

7. **The manual-429 gate could not fail.** Round 1's fix said a manual 429 "writes neither", but a
   partial `payload.update` treats an omitted key and an explicit `null` differently (untouched
   versus actively cleared), and the plan named neither mechanic. Worse, the gate as written would
   have passed against the defective version, because a fixture with no starting `rateLimitedAt`
   makes the two implementations observationally identical. Resolved in Step 2 with an explicit
   three-row mechanics table pointing at the existing `etag` / `lastModified` idiom
   (`pollFeeds.ts:92-93`), and a hard requirement that the manual-429 fixture start from a
   pre-existing timestamp and assert that exact value survives.

Round 2 also positively confirmed three things round 1's edits got right for the right reason: the
three-case rule matches AC 3 and conflicts with neither AC 5 nor AC 7 (AC 7 governs the function's
return value, which stays source-independent); the widened `isFeedFailing` signature compiles at both
call sites, since `unreadSummary.ts:308-309` narrows `feed` to a non-null `Feed` before `:332`; and
Step 5's precedence claim holds against `aggregateOutcome`'s first-match-wins order, with
`all-throttled` still reachable because it keys on the unrelated `throttled` field.

## Execution log

### Step 1 — field + rename — PASSED 2026-08-06

Baseline before any edit: `pnpm typecheck` clean, `pnpm test` 42 files / 637 tests passing.

Built: `rateLimitedAt` date field in the Poll health collapsible (`Feeds.ts:65-73`), admin
description written without em-dashes per the repo copy rule. `RefreshResult.rateLimited` renamed
`refreshDenied` at all three sites, with a comment at `feedManageActions.ts:35-39` recording why the
two concepts must not share a name.

**⚠ TRAP HIT AND WORTH KEEPING: `pnpm generate:types` silently corrupts every ID in
`payload-types.ts` when `MONGODB_URL` is not set.** This worktree has no `.env`. `payload.config.ts:54`
selects the adapter on `process.env.MONGODB_URL` and falls back to `vercelPostgresAdapter` when it is
absent, so the bare command regenerated the file against Postgres and rewrote `id: string` to
`id: number` across every collection, plus every `user: string | User` to `user: number | User`.
That produced 65 insertions / 60 deletions and a typecheck failure in `refresh-outcomes` that looked
like a real defect and had nothing to do with this phase.

Recovered with `git checkout src/payload-types.ts`, then:

```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed pnpm generate:types
```

**Always pass `MONGODB_URL` to `generate:types` in a worktree without `.env`.** A clean run leaves a
diff of exactly the new field and nothing else, which is the real gate on this command.

Gate evidence:

```
$ pnpm typecheck
> tsc --noEmit
(clean, exit 0)

$ git diff src/payload-types.ts
+  rateLimitedAt?: string | null;      (on interface Feed, line 264)
+  rateLimitedAt?: T;                  (on FeedsSelect, line 1121)
(nothing else changed)

$ grep -nE 'rateLimited([^A]|$)' src/lib/feedManageActions.ts src/app/_frontend/ManageFeedsPanel.tsx
PASS: no bare rateLimited identifier in either file

$ grep -n 'refreshDenied' <both files>
ManageFeedsPanel.tsx:106 / feedManageActions.ts:40 / feedManageActions.ts:45

$ pnpm test
Test Files  42 passed (42)
     Tests  637 passed (637)
```

The grep gate is written `rateLimited([^A]|$)` rather than a bare `rateLimited`, because the new
field name legitimately contains that substring. This is the file-scoped form AC 3 asks for.

### Step 2 — 429 at the fetch and persist boundary — PASSED 2026-08-06

Built:

- `parseRetryAfter(raw, now)` exported from `feedFetcher.ts`, both RFC 9110 forms, returning null for
  absent, unparseable, signed, fractional, and at-or-before-now values. **The delta-seconds form is
  tested before the date form deliberately**: `Date.parse('120')` succeeds in V8 as the year 120, so
  the natural ordering would silently discard every numeric `Retry-After` a host sends.
- `FetchResult.retryAfter?: Date`, extracted on the non-ok path next to the response, the same place
  and for the same reason as `etag` / `lastModified`.
- `FetchAndPersistResult` gains `rateLimited: boolean` and `retryAfter: Date | null`.
- The three-case source rule at `pollFeeds.ts:118-122`, with the reasoning inline above it.

Gate evidence:

```
$ pnpm typecheck
(clean, exit 0)

$ pnpm test src/lib/pollFeeds src/lib/feedFetcher
Test Files  3 passed (3)
     Tests  41 passed (41)
```

New file `src/lib/pollFeedsRateLimit.test.ts` (12 cases) and a `parseRetryAfter` block appended to
`feedFetcher.test.ts` (9 cases).

**The mock APPLIES partial updates rather than recording them.** `mkPayload` merges each update into
a stored doc, because omit-versus-null is only observable in the resulting state. A recording-only
mock, or a fixture starting from an empty `rateLimitedAt`, would pass against the defective
implementation — which is precisely what review round 2 caught in the plan.

**Mutation check — 5/5 killed.** Every mutant is a plausible wrong implementation of the rule:

| Mutant | Result |
|---|---|
| A: manual 429 writes `null` instead of omitting the key (**the round-2 defect**) | KILLED |
| B: the set is unconditional, no source gate (**the round-1 defect**) | KILLED |
| C: clears only on 200 rather than on any resolved fetch | KILLED |
| D: source gate inverted, manual sets and scheduled does not | KILLED |
| E: never clears at all | KILLED |

Script: `scratchpad/mutate.py`, which restores the original in a `finally` block. Restore verified
after the run (`pollFeeds.ts:118-122` unchanged, gate re-run green).

### Step 3 — counter untouched, bounded Retry-After floor — PASSED 2026-08-06

Built: the rate-limited branch in `runPollCycle`, placed after the claim-denied `continue` and before
the failure arithmetic. That placement is the load-bearing part, because a 429 carries
`result.error === 'HTTP 429'` and the arithmetic below has only two branches, so falling through
would increment the counter on every throttle. The branch writes `nextDueAt` and nothing else.

`deferMinutes = min(max(askedMinutes, ownInterval), BACKOFF_CAP_MINUTES)`. `PollSummary.rateLimited`
was added here rather than in Step 5 because the branch cannot compile without it; Step 5 still owns
the log line and the `scopeRefresh` half.

Gate evidence:

```
$ pnpm typecheck
(clean, exit 0)

$ pnpm test src/lib/pollFeeds
Test Files  2 passed (2)
     Tests  23 passed (23)
```

Cases proven, all against a real `runPollCycle` rather than the arithmetic in isolation:
counter 0 stays 0 and counter 3 stays 3 (asserting the key is never written, not merely unchanged);
`Retry-After: 120` against a 1440-minute interval defers **1440**, not 2; an HTTP-date value of 180
minutes wins over the hourly default; 999999 seconds caps at 24h; an absent header falls through to
the interval, which at counter 3 is 480 minutes and so also proves the carried counter still shapes
the interval; a 30-second header never shortens the deferral below the interval; and the rest of the
cycle still polls when one feed is throttled.

**Mutation check — 6/6 killed:** Retry-After treated as a schedule rather than a floor; the upper cap
removed; `min` instead of `max` so the host could pull the poll earlier; `consecutiveFailures`
written alongside `nextDueAt`; the early `continue` removed so a 429 falls through to the failure
path; and the interval computed from a zeroed counter. Script `scratchpad/mutate3.py`, original
restored in a `finally`.

**One defect found and fixed while writing these tests**, per the standing rule that a discovered bug
becomes a test concern rather than a silent fix: the multi-feed test originally used
`vi.mocked(fetchFeed).mockImplementation(...)`, but `vi.clearAllMocks()` in `afterEach` clears only
call history and does **not** restore an implementation, so that override would have outlived its
test and silently driven every test running after it. Replaced with two `mockImplementationOnce`
calls, which self-limit, and the reason is recorded in a comment at the call site.

### Step 4 — suppress the failing mark — PASSED 2026-08-06

Built: `isFeedFailing` now takes the feed and returns false whenever `rateLimitedAt` is set, at any
counter. Both derivation sites updated to `isFeedFailing(feed)` / `isFeedFailing(s.feed)`. The
`feedHealth.ts` docblock rewritten: it claimed the counter alone decides the verdict, which is no
longer true.

**⚠ PLAN DEVIATION, deliberate and narrow.** The plan pinned the parameter as
`Pick<Feed, 'consecutiveFailures' | 'rateLimitedAt'> | null | undefined`. That is not writeable:
`Feed.consecutiveFailures` is generated as **required and non-null** (the collection sets
`required: true`), so a `Pick` makes an absent counter inexpressible, and `feedHealth.test.ts`
already had two assertions covering exactly that case, guarding a `select` projection or a doc
predating the field. Honouring the `Pick` literally would have meant deleting live defensive coverage
to satisfy a type. Implemented instead as an exported structural `FeedHealthInput`
(`consecutiveFailures?: number | null; rateLimitedAt?: string | null`) plus a compile-time assertion
that a real `Feed` still satisfies it, so the tie to the generated type is kept and enforced by the
compiler rather than by a comment. Everything else in the step is as planned.

Gate evidence:

```
$ pnpm typecheck
(clean, exit 0)

$ pnpm test src/lib/feedHealth src/lib/unreadSummary
Test Files  2 passed (2)
     Tests  48 passed (48)
```

`feedHealth.test.ts` was migrated, not rewritten: all eight original assertions survive with their
boundary values and their comments intact, reshaped only to pass a feed. Added: suppression at the
threshold, well past it (3 and 99), below it, the paired negative proving the SAME feed marks once
the limit clears, an empty-string timestamp falling through rather than suppressing, and a nullish
feed reading as healthy (a case the old signature could not express at all).

**A gap closed that the plan did not name.** `unreadSummary` had **no** coverage of `failing`
whatsoever, so the sidebar's derivation site was entirely unguarded. Added three cases driving the
real `computeUnreadSummary` through a payload double.

**Mutation check — 7/7 killed:** suppression dropped; suppression inverted; predicate always false;
threshold moved to 1 and to 3 (both directions, per the existing boundary comment); a nullish feed
reading as failing; and **the site narrowing the argument to `{ consecutiveFailures }`** — which
typechecks, passes every predicate test, and silently disables suppression across the whole sidebar.
That last mutant is the one the new `unreadSummary` tests exist for, and nothing else in the suite
catches it. Script `scratchpad/mutate4.py`, both files restored in a `finally`.

### Step 5 — separate accounting in the summary and the manual path — PASSED 2026-08-06

Built: the cycle log line now reports `rate limited N` between `throttled` and `new items`.
`PerFeedResult` carries `rateLimited`, and `aggregateOutcome` excludes a rate-limited feed from the
`failed` row while keeping row 1's precedence, so a real failure sharing the scope still wins.

**⚠ A DEFECT IN MY OWN FIRST IMPLEMENTATION, caught by the mutation check rather than by any test.**
I initially wrote the exclusion in BOTH places: `failed: Boolean(result.error) && !result.rateLimited`
at the `runScopeRefresh` call site AND `r.failed && !r.rateLimited` inside `aggregateOutcome`. Every
test passed. But mutant A — reverting the call site to the naive `Boolean(result.error)`, which is
the exact AC 7 defect — **SURVIVED**, because the second guard silently covered for the first. Two
copies of one rule mean neither is individually guarded, and a later edit removing either one would
have changed no test.

Resolved by giving the rule exactly one home: the call site now records **facts**
(`failed: Boolean(result.error)`, `rateLimited: result.rateLimited` — a 429 genuinely is both), and
`aggregateOutcome` owns the **policy**, which is also the function whose documented contract is the
precedence order and the one directly unit-testable. Re-run after consolidating: 7/7.

Gate evidence:

```
$ pnpm typecheck
(clean, exit 0)

$ pnpm test src/lib/pollFeeds src/lib/scopeRefresh
Test Files  7 passed (7)
     Tests  62 passed (62)
```

Tests added: a mixed cycle landing one feed in each of the four buckets (fetched, failed,
claim-denied, rate-limited) and asserting the log line reports all three failure-ish counts
separately; four `aggregateOutcome` cases; and a new `scopeRefreshRateLimit.test.ts` driving the real
`runScopeRefresh` worker, since the call-site defect is invisible from `aggregateOutcome`'s own
tests. `scopeRefresh.test.ts`'s `feed()` helper was widened in place and all eight of its existing
precedence assertions still pass unchanged.

Outcomes are asserted, never the rendered string: "Could not reach some feeds" renders at
`reader.tsx:639` gated solely on `kickOutcome === 'failed'`, which a server-side unit test cannot
observe.

**Mutation check — 7/7 killed** after the consolidation: the aggregate dropping its rate-limited
exclusion (the AC 7 defect); the call site no longer reporting `rateLimited`; a throttle granting
blanket amnesty to real failures; the aggregate never reporting failed; a 429 counted as `failed`
in the summary; a 429 counted as `throttled`; and the log line dropping the count. Script
`scratchpad/mutate5.py`.

### Step 6 — full suite green — PASSED 2026-08-06

```
$ pnpm typecheck
> tsc --noEmit
(clean, exit 0)

$ pnpm test
Test Files  44 passed (44)
     Tests  684 passed (684)
```

Baseline at the start of the phase was 42 files / 637 tests. **+2 files, +47 tests, zero
regressions, and no pre-existing failure to carry forward** — the suite was green before this phase
and is green after it.

### Verification checklist — all 9 items

| # | Item | Result |
|---|---|---|
| 1 | `pnpm typecheck` clean | ✅ exit 0 |
| 2 | `pnpm test` full suite green | ✅ 44 files / 684 tests |
| 3 | `payload-types.ts` regenerated, never hand-edited, carries `rateLimitedAt` | ✅ 2 occurrences, diff is +5 lines and nothing else |
| 4 | No bare `rateLimited` identifier in the two renamed files | ✅ `grep -nE 'rateLimited([^A]\|$)'` returns nothing |
| 5 | A 429-only feed never satisfies `isFeedFailing`, at any counter | ✅ asserted at counters 0, 1, 2, 3 and 99, plus the paired negative |
| 6 | Cycle log line reports rate-limited separately from failed and throttled | ✅ `pollFeeds.ts:332`, asserted in the mixed-cycle test |
| 7 | `feedHealth.ts` docblock updated | ✅ rewritten; it previously claimed the counter alone decides |
| 8 | A manual refresh never sets `rateLimitedAt`; a manual resolved fetch still clears it | ✅ four tests, seeded fixtures, mutation-checked |
| 9 | Both pre-existing test files migrated, not weakened | ✅ `feedHealth.test.ts` keeps every boundary assertion (8 originals, now 21 calls); `scopeRefresh.test.ts` keeps all eight precedence assertions (now 12 calls) |

### AC ledger — closed by this phase

| AC | Closed | Proven by |
|---|---|---|
| 2 | ✅ | Counter untouched at 0 and 3 (key never written); suppression at counters 2, 3, 99 |
| 3 | ✅ | `generate:types` + file-scoped grep; set/clear across 200/304/500/429; the manual asymmetry pair |
| 4 | ✅ | `Retry-After` 120 vs a 1440 interval, HTTP-date, 999999 capped at 24h, unparseable and past values |
| 5 | ✅ | Absent-header fall-through asserting the deferral equals the effective interval (480m at counter 3) |
| 6 | ✅ | Mixed-cycle test: four buckets, log line carries all three counts |
| 7 | ✅ | `runScopeRefresh` end to end: healthy + 429 is not `failed`, and failure + 429 still is |

Twelve ACs (8, 9, 9a, 10 to 17) remain open for Phases 2 and 3, exactly as the ledger stated.

### Post-review fixes — 2026-08-06

`/eng:review-code` ran three rounds (pinned Opus, same agent resumed each time so it checked its own
findings). Final state: **zero blocking, zero undecided advisories**, suite at 44 files / 704 tests.

**Round 1 — 1 blocking, 6 advisory.**

The blocking finding is the one my own mutation testing missed, and it is worth recording why.
`feedFetcher.ts` has exactly one line that reads the `Retry-After` header. The parser was tested
directly and the scheduler's use of the parsed value was tested through `runPollCycle`, but **nothing
joined the two**: every poll-cycle test injects an already-parsed `Date` into a mocked `FetchResult`,
and `fetchFeed` is module-mocked, so that line was never executed by the suite at all. The reviewer
proved it by renaming the header to `x-never-sent` and re-running: **684 tests still green.** My own
mutation scripts had targeted `pollFeeds.ts` and `feedHealth.ts` and never the extraction itself.
Fixed with six `fetchFeed`-level tests driving real `Response` objects; the reviewer's exact mutant
is now killed.

Five advisories fixed: the `Retry-After` extraction gated on 429 (it is legal on a 503 and on a 3xx,
which the spec puts out of scope, and an ungated field is a loaded gun for a later phase);
`FeedHealthInput` indexed off the generated type so removing `rateLimitedAt` from `Feed` is now a
compile error at this file rather than silent death; `PerFeedResult.rateLimited` made required so a
future producer that forgets it fails `tsc`; and two comments that still described the old one-input
predicate.

**The sixth was a coupled design pair and went to Nick, who chose "fix both":**

1. A transport failure (`status: 0` — DNS, the 10s timeout, an abort) was clearing `rateLimitedAt`,
   although AC 3 scopes the clear to an outcome that **resolved a fetch**. One timeout on a throttled
   feed handed the red mark back for up to 24 hours, on exactly the feeds this phase un-reddens.
2. Suppression was unbounded in time, so any feed leaving the poll population (last subscriber
   unsubscribes, cron dies) kept a suppressed mark forever.

Neither is safe alone — fixing (1) alone makes a permanently-dead host suppress forever — so both
landed together: the clear is gated on `result.status > 0`, and `isFeedFailing` ignores a stamp
outside a bounded window.

**Round 2 — 0 blocking, 3 advisory.** The reviewer verified every round-1 fix by mutation rather than
by reading, including confirming the `Feed[...]` indexing genuinely fails to compile now. All three
new advisories were fixed rather than carried:

- **`status > 0` was not actually "resolved a fetch".** `parser.parseString` sat inside the outer
  try, so an HTTP 200 carrying an HTML challenge page returned `status: 0` and skipped the clear.
  That is the characteristic failure of a Cloudflare-fronted host, which the spec names as a target.
  Fixed by parsing in its own try so a body that arrived keeps its real status. Blast radius checked
  against every consumer: `feedActions.ts` branches on `error`/`items` and never reads `status`.
- **The window was 48h, which is a 1x margin, not 2x.** Only a poll returning 429 re-stamps the
  field, and the production feeds sit at `consecutiveFailures: 11` with the counter never reset, so
  `effectiveIntervalMinutes` is pinned at the 1440-minute cap and they poll at *exactly* 24h. A
  single interleaved timeout reaches a 48h boundary precisely. Raised to **72h** with the scenario
  pinned as a test.
- **The "cannot drift" docblock** no longer held once the predicate took a clock.

**Round 3 — 0 blocking, 1 advisory, fixed.** My round-2 docblock claimed skew "produces a spurious
mark, never a hidden one". False in one corner: for a stamp already past the window, `Math.abs` folds
it back inside when the client is slow by roughly its excess age, so the client hides a mark the
server shows. Not a regression (round 1 hid it too) but the sentence was the justification for
accepting the behaviour, so the comment now states both directions exactly.

Round 3 also traced `lastStatus` consumers the test suite cannot reach and cleared
**`scripts/gate-poll.mjs:265`**, which asserts `lastStatus === 0`: its fixture uses a `.invalid` TLD,
so it stays a DNS failure through the outer catch and still records 0. Worth keeping — a green
`pnpm test` proves nothing about that gate.

**Mutation totals across the phase: 37 mutants, 37 killed** (5 + 6 + 7 + 7 in implementation, then
3 + 6 + 3 across the review rounds), plus the reviewer's own independent runs.

## Review log

- 2026-08-06 — BLOCKED — 2 blocking / 2 advisory (JIT round 1, pinned Sonnet subagent). All four
  triaged code-discoverable and closed from the repo and the spec; zero items required Nick.
- 2026-08-06 — APPROVED — 1 blocking / 0 advisory (JIT round 2, same subagent resumed so it could
  check its own round-1 fixes rather than re-reading the plan cold). The finding was round 1's fix
  carrying the next defect in the same AC — shape (b) in PIPELINE.md's stall test, but its FIRST
  occurrence, not the twice-running pattern that defines a stall, so the loop closed rather than
  escalating. Closed from an existing in-repo idiom. Round 2 additionally confirmed three round-1
  edits correct for the right reason. Cap of 2 passes reached; approved.
- 2026-08-06 — review-code round 1 — BLOCKED — 1 blocking / 6 advisory (pinned Opus subagent).
- 2026-08-06 — review-code round 2 — CLEAN — 0 blocking / 3 advisory. Every round-1 fix
  independently mutation-verified by the reviewer.
- 2026-08-06 — review-code round 3 — CLEAN — 0 blocking / 1 advisory, fixed in place. Cap of 3
  passes reached. **Final: zero blocking, zero undecided advisories.** All ten advisories raised
  across the three rounds were FIXED; none was waived and none carried forward.
