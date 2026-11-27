---
title: Feed-add feedback and crawl-complete signaling
status: approved
jira: RVBD-4
created: 2026-08-21
updated: 2026-08-21
---

# Feed-add feedback and crawl-complete signaling

## Problem / Goal

This spec batches two children of the RVBD-4 "Feeds and polling" epic. **RVBD-26**: adding a
single feed runs synchronously inside the HTTP handler (worst case ~30 seconds for page-URL
autodiscovery), and the only in-flight signal is the submit button's label swapping to "Adding…",
so the app feels hung. The fix is the pattern the OPML tab of the same dialog already uses: close
the dialog immediately, run the add as a background job, and carry progress through a loading
toast that resolves to success or failure. **RVBD-29**: the reader's new-items dot
(`data-testid="new-items-dot"`) is driven purely by a live "anything newer than my cursor" query,
so during a scheduled poll cycle it lights the instant the first feed persists an item and can
re-light repeatedly as later feeds land. The fix mirrors the `RefreshOutcomes` pattern the manual
Refresh path already has: a durable server-side completion record for the scheduled cycle, with
the probe holding back the pending cycle's OWN arrivals — items tagged with that cycle's job id;
an item persisted by any other path (a manual kick, a feed add) is untouched, and a dot already
raised before the cycle stays up — until the whole cycle finishes. The cycle's new items then
light the dot once, at cycle end. Alongside the RVBD-29 fix, the per-feed sidebar dot (`sidebar-new-dot` and the whole
`dotRule`/`dots-seen` subsystem behind it) is removed cleanly with no replacement indicator, per
Nick's decision at the approval interview.

## User stories

**RVBD-26 (add-feed feedback)**

- **US-1**: As a reader, I want the add-feed dialog to close immediately when I submit a URL, so
  that a slow feed fetch (up to ~30s worst case for autodiscovery) never makes the app feel hung.
- **US-2**: As a reader, I want a visible in-progress indicator (a loading toast) while a feed add
  runs in the background, so that I know the add is still working and I can keep reading in the
  meantime.
- **US-3**: As a reader, I want the toast to resolve into a clear success or failure message when
  the add finishes, so that I know whether the feed landed without reopening the dialog.
- **US-4**: As a reader, I want a failed add to tell me why (bad URL, no feed found, fetch failed)
  and leave me a path to retry, so that a background failure is not silently lost the way an
  inline dialog error would have been.
- **US-5**: As a reader, I want the sidebar and unread list to reflect the newly added feed as
  soon as the background add completes, so that I do not have to refresh manually to see what I
  just added.

**RVBD-29 (crawl-complete signal for the refresh dot)**

- **US-6**: As a reader, I want the new-items dot to appear once, after the whole scheduled crawl
  finishes, so that the dot is a single "there is new stuff" event instead of flickering per feed
  while the crawl is still running.
- **US-7**: As a reader, I want the manual Refresh tap's once-per-kick behavior to stay exactly as
  it is, so that fixing the scheduled crawl does not regress the already-correct manual path.
- **US-8**: As an operator, I want the scheduled poll cycle to persist a durable completion record
  (mirroring the RefreshOutcomes pattern), so that I can verify from the database when a cycle
  last finished and what it found, instead of relying on a log line that disappears with the
  process.

**Sidebar-dot removal (in scope per Nick's decision, under RVBD-29)**

- **US-9**: As a reader, I want the per-feed sidebar dot removed with no replacement indicator, so
  that the action-bar dot is the single new-items signal and the sidebar stops duplicating (and
  mis-timing) it.

Traceability: US-1..5 map to the Phase 1 AC group, US-6..8 to Phase 2 group B, US-9 to Phase 2
group C. The full mapping is at the end of the acceptance criteria.

## In scope

- The Add Feed dialog's "By URL" path: background job, close-immediately, toast lifecycle
  (RVBD-26).
- A new `feed-adds` status collection and `addFeed` job task, mirroring the OPML import's
  doc-plus-job shape.
- A new `poll-outcomes` singleton collection written by the scheduled `pollFeeds` job, mirroring
  `RefreshOutcomes` (RVBD-29).
- Probe-side exclusion of the in-flight cycle's OWN items from `hasNew` (items tagged with the
  pending cycle's job id wait for cycle end; every other item — pre-cycle, manual-kick, feed-add —
  still answers true), with a liveness guard so a dead cycle cannot wedge the dot. This adds a
  provenance field to `items` (FR-D4).
- Clean removal of the per-feed sidebar dot subsystem: `sidebar-new-dot` rendering in
  `ReaderSidebar.tsx`, `dotRule.ts` (+ test), the `dots-seen` baseline machinery (`DotsSeen`
  collection, `dotsSeen.ts` + test, `POST /app-reader/dots-seen`, `dotsSeenAt`/`dottedFeedIds`
  threading through `unreadSummary.ts`, the reader adapters and the demo fixture adapter), and
  the three dot gates (`gate-sidebar-dots.mjs`, `gate-dots-a11y.mjs`, `gate-dots-baseline.mjs`).
- Updates to the gates and harness scripts those removals touch (`gate-feeds-add.mjs`,
  `access-matrix.mjs`, `gate-optimistic-sources.mjs`, `_fixture-cleanup.mjs`,
  `gate-feed-cascade.mjs`, `purge-gate-residue.mjs`), regenerated `payload-types.ts` and
  `routeTree.gen.ts`, and new unit tests per the acceptance criteria.

## Out of scope

- **`ManageFeedsPanel.tsx`'s per-row refresh button** (text-only "Refreshing…" swap). Nick's
  decision at the approval interview: RVBD-26 covers only the add-feed dialog; the Manage Feeds
  refresh button gets its own issue later if it matters. Deferred to a future issue (none filed
  yet).
- **Any replacement indicator for the removed sidebar dot.** The per-feed row simply loses its
  dot; unread-count badges remain the sidebar's only per-feed signal. If a future need appears it
  gets its own issue.
- **Suppressing the dot during a manual Refresh kick.** The manual path's mid-kick raises are
  left as they are: the user is actively refreshing and the kick already has its own
  once-per-kick outcome (`kick-outcome`). Deferred to a future issue if it ever reads as a bug in
  practice.
- **Dropping the orphaned `dots-seens` Mongo collection in dev/prod.** The code and config
  removal lands here; the data drop is a separate operational step (see Open questions).
- **The fetch-scope/Reddit-budget question for background adds.** The add job keeps the
  `interactive` fetch scope (a user is watching the toast); revisiting the 60-second Reddit
  budget for adds is not this spec's work.

## Acceptance criteria

Grouping: two delivery phases. Phase 1 is RVBD-26 (add-feed background job + toast); Phase 2 is
RVBD-29 (crawl-complete signal, then sidebar-dot removal). They touch disjoint subsystems, so the
boundary is clean; the session may further split Phase 2's two AC subgroups (B and C) into
separate phases at create-plan time without changing any AC.

Dry-run evidence below was executed against this worktree on 2026-08-19 (branch
`RVBD-4-feeds-and-polling`, clean tree). Baseline for every "stays green" AC:
`MONGODB_URL=mongodb://127.0.0.1:27019/riverbed pnpm test` → **69 files, 1090 tests, all passed**
(7.94s).

### Phase 1 — RVBD-26: single-feed add becomes a background job with toast feedback

**AC 1 — POST `/app-feeds/add` returns after enqueue, not after the fetch.**
The endpoint (in `src/app/app-feeds.add.ts`) creates a status doc and enqueues a background job
(mirroring `src/app/app-feeds.import-opml.ts`'s create-doc-then-enqueue shape, but triggered via
`runByID` per FR-I1, never a bare `jobs.run()`), returning `{ ok: true, addId }` in well under
the feed-fetch time. It must NOT await
`addFeedForUser` inline.
*Cannot run until the work exists.* Current-repo branch, verified at spec time by reading the
handler: `app-feeds.add.ts` awaits `addFeedForUser(payload, req, user, url, postLimit)` inside
the POST handler and returns its result — fully synchronous, worst case ~3 sequential outbound
fetches × `FETCH_TIMEOUT_MS = 10_000` (`src/lib/feedFetcher.ts`).
Post-work check: with the dev server up, `curl -s -w '%{time_total}'` a POST for a slow-fixture
URL; response arrives in < 2s with an `addId`, and the subscription appears only after the job
completes.

**AC 2 — the dialog closes immediately on Subscribe.**
Clicking `data-testid="add-button"` with a valid URL closes `data-testid="add-feed-dialog"`
within ~1s, while the feed fetch is still in flight — the same close-immediately affordance
`startOpmlImport` already has in `src/app/_frontend/AddFeedDialog.tsx`.
*Cannot run until the work exists.* Current behavior, verified in `submitUrl`
(`AddFeedDialog.tsx`): it awaits `addFeed(...)` and `onChanged()` before `close()`, so the dialog
stays open for the full fetch (the reason RVBD-26 exists).
Post-work check: Playwright (updated `scripts/gate-feeds-add.mjs`, see AC 7) asserts the dialog
is hidden within 1500ms of the click.

**AC 3 — a loading toast carries the in-flight add, and it resolves.**
On submit the reader shows a Sonner loading toast (mirroring `runOpmlImport` in
`src/app/_frontend/reader.tsx`: `toast.loading(...)` → `toast.success/error(..., { id: toastId
})`). Success resolves it to a success message; the client learns completion by polling the
status doc (mirroring `pollOpmlImport` in `src/lib/addFeedActions.ts`), refreshing the sidebar
and unread list on completion so the new feed appears with no manual reload.
*Cannot run until the work exists.* Current behavior, verified in `submitUrl`: the only in-flight
signal is the submit button's label swapping to "Adding…"; no toast, no spinner (Sonner's loading
toast auto-renders one via `src/components/ui/sonner.tsx`).
Post-work check: Playwright asserts the loading toast appears after the dialog closes and
resolves to success, and the feed's row is present in the sidebar afterward.

**AC 4 — failure surfaces in the resolved toast with the server's reason, and the toast carries
the retry.**
A URL that fails (unreachable, not a feed, discovery finds nothing) resolves the toast to an
error carrying the server's error string (the same `error` field `addFeedForUser` returns today),
not a generic "failed". The error toast is persistent — `duration: Infinity`, per FR-U1: it
never auto-dismisses (sonner's timer is off at `Infinity`, and `autoDismissDelay` in
`src/components/ui/touchAutoDismiss.ts` returns `null` for it, so the coarse-pointer net arms no
timer either), staying until the reader dismisses it or acts on it. It carries a "Try again"
action (sonner's `action` slot, the mechanism the reader's Undo/Retry toasts already use);
clicking it dismisses the toast and reopens the Add Feed dialog with the URL field
(`data-testid="add-url"`) prefilled with the failed URL, so the user does not retype it. The
prefill is triggered by the toast action only — a dialog opened fresh from `add-feed-button`
after the toast is gone starts blank, exactly as today.
*Cannot run until the work exists.* Current behavior, verified in `submitUrl`/`AddFeedDialog.tsx`:
errors render inline as `data-testid="add-error"` inside the still-open dialog, where the typed
URL is still on screen; the background move makes the toast the only failure surface, so without
the action the typed URL would be lost when the toast dismisses.
Post-work check: Playwright submits a known-bad URL against a loopback fixture
(`ALLOW_LOOPBACK_FETCH=1`), asserts the error toast text on
`[data-sonner-toast].riverbed-add-toast` (the FR-U1 marker class), then waits a deliberate 5s —
longer than the 3000ms house default, so a timed toast fails this assertion — re-asserts the
toast is still present, clicks its action button, and asserts `add-feed-dialog` is visible with
`add-url`'s value equal to the submitted URL. The persistence wait is what makes the click
deterministic rather than a race against the default duration.

**AC 5 — pre-submit validation stays in the dialog; folder assignment survives the move.**
Client-side validation that can fail before the job exists (empty URL, new-folder name required,
`findOrCreateFolder` failure) still reports inline before the dialog closes. A chosen folder
(existing or new) is applied to the subscription when the background add completes —
`moveSubscriptionFolder` runs on the completion path, and `op()?.track('feed_added')` still fires
only on a successful add (never at enqueue).
*Cannot run until the work exists* (the completion path does not exist yet). Current behavior,
verified in `submitUrl`: folder resolution, the move, and the `feed_added` track all happen
inline, gated on `result.ok`.
Post-work check: unit tests on the new client helper (fetch-mock level, alongside the existing
tests in `src/lib/addFeedActions.test.ts`) assert the order — `feed_added` fires on `done`
BEFORE `moveSubscriptionFolder` runs (matching current `submitUrl`: a failed move must not erase
the add from analytics), and never fires on `failed` or at enqueue; the gate in AC 7 asserts
folder placement end-to-end.

**AC 6 — existing server-logic and client-helper tests stay green.**
Command, run at spec time against the current repo:
`MONGODB_URL=mongodb://127.0.0.1:27019/riverbed npx vitest run src/lib/feedActions.test.ts
src/lib/feedActionsSubreddit.test.ts src/lib/addFeedActions.test.ts` → **3 files, 35 tests, all
passed** (364ms; re-run 2026-08-21 after round-1 review caught the earlier citation quoting other
runs' figures).
Post-work branch: the same command passes, plus new test files for the add-job handler and the
polling helper (new failures found during the work get added as test cases, per repo rule).

**AC 7 — `scripts/gate-feeds-add.mjs` is updated to the new contract and passes.**
`addViaDialog` currently clicks `data-testid="add-button"` and waits up to 45000ms for the dialog
to close (verified at spec time by reading the helper). It must be rewritten to assert the new
sequence — dialog closes fast, loading toast appears, toast resolves, feed lands in the sidebar
(including the `newFolder: 'News'` placement case it already covers).
*Cannot run until the work exists* in its updated form; the current gate also requires a running
dev server plus Docker, so it was not executed in this dry run. Post-work branch: the updated
gate passes against the live reference feeds it already uses (`feeds.arstechnica.com`,
`xkcd.com/atom.xml`, `daringfireball.net` autodiscovery).

**AC 8 — subreddit adds ride the same background path.**
A subreddit URL (near-zero-latency add, no outbound fetch — `canonicalizeSubredditUrl` path in
`src/lib/feedActions.ts`) goes through the same job + toast flow, resolving quickly; no second
synchronous code path survives.
*Cannot run until the work exists.* Post-work check: `src/lib/feedActionsSubreddit.test.ts` still
passes (baseline recorded in AC 6), and the add-job handler test covers a subreddit input. The
"no second synchronous path" clause has a command-tier check: `grep -rn "addFeedForUser"
src/app/` — run at spec time it returns exactly two lines, both in `app-feeds.add.ts` (the
dynamic import and the awaited call); post-work it returns nothing, the route having handed the
call to the job handler in `src/lib/jobTasks.ts` (the OPML import's call in `src/lib/opml.ts` is
already job-side and is unaffected).

### Phase 2, group B — RVBD-29: crawl-complete signal for the scheduled poll cycle

**AC 9 — a durable cycle-status record exists, mirroring `RefreshOutcomes`.**
A new collection (working name `poll-outcomes`; final name at plan time) holds a singleton record
for the scheduled cycle: `status: pending | ok | failed`, `jobId` (the id FR-B4's item exclusion
matches against, and the AC 11 liveness handle), `startedAt` (stamped by the `pending` write;
operator record of when this cycle began), timestamps. Items the cycle persists are tagged with
that same job id (`items.createdByJob`, FR-D4), threaded from `pollFeedsHandler` down the persist
path. It is not
user-scoped (the cycle is system-wide — the `user` relationship in
`src/collections/RefreshOutcomes.ts` is the one part of the mirror that is dropped).
`pollFeedsHandler` (`src/lib/jobTasks.ts`) writes `pending` before `runPollCycle` and the
terminal status as its last act — on the throw path too, exactly as `scopeRefreshHandler` does.
All writes are job-side via Local API `overrideAccess: true`; no REST write access
(`create/update/delete: () => false`, like `RefreshOutcomes`).
Name-collision dry run, executed at spec time: `grep -rn "poll-outcomes\|pollOutcome\|poll-cycle"
src scripts` → one hit, a prose comment in `src/lib/feedFetcher.test.ts` ("every poll-cycle test
injects…"); the slug is free.
*The behavioral check cannot run until the work exists.* Post-work check: a unit test on
`pollFeedsHandler` asserts pending-then-terminal writes, including terminal-on-throw — and that
the job id it records on the singleton is the SAME id it passes down into `runPollCycle`, so the
exclusion key and the tag key cannot diverge. The terminal write must also carry US-8's "what it
found": the test stubs `runPollCycle` to return a `PollSummary` with distinct NONZERO values in
all seven counts (`due`, `fetched`, `notModified`, `failed`, `throttled`, `rateLimited`,
`newItems`) and asserts the `ok` write carries exactly those values — equality against the
returned summary, not mere presence, so a `{ status: 'ok' }` write with counts left at their
defaults fails the test (the round-6 gap: the counts are schema-optional per FR-D2, so only this
assertion forces them to be written). The thrown-`failed` write is asserted to carry NO counts —
absent is the honest answer when no summary exists.

**AC 9a — the tagging write path is exercised for real, in both directions.**
The round-4 gap: AC 10/10a/11/12 all seed `createdByJob` by hand, so an implementation that
added the field and FR-B4's exclusion clause but never threaded the job id through the persist
path would leave every item untagged — `$ne` matches an absent field, so the dot would light
per-feed exactly as today, US-6 entirely unfixed, with every hand-seeded AC still green. This AC
closes that hole by running the REAL write paths and asserting on what they actually wrote. The
assertion tier is the harness's own: the existing pollFeeds harness
(`src/lib/pollFeedsThrottle.test.ts`'s `mkPayload`) stubs `create` as
`async () => ({ id: 'x' })` — it discards its arguments and stores nothing, so "read the
persisted doc back" is not executable there; the equivalent guarantee is a CALL-ARGUMENT
assertion on the recorded `payload.create` calls, which catches the same missing-threading
failure without inventing a Mongo-backed integration harness this repo does not have:
- **Scheduled**: a unit test drives `runPollCycle` with a job id (the argument
  `pollFeedsHandler` passes, per FR-B3) through the pollFeeds harness with its `create` stub
  recording arguments, and asserts every `items` create the cycle issued carried
  `createdByJob` equal to that job id — no hand-seeding of the tag anywhere in the test.
- **Manual**: the same shape through `runScopeRefresh` with its job id: the recorded `items`
  creates carried THAT id.
- **Untagged by design**: the `addFeed` job's test (AC 6's new handler test) additionally
  asserts the seed creates it issued carried NO `createdByJob` (FR-B1's deliberate decision,
  verified rather than assumed).
*Cannot run until the work exists* (the field, the parameter, and the threading do not exist
yet). Current-repo branch, verified at spec time: `payload.create({ collection: 'items', ... })`
in `fetchAndPersistFeed` (`src/lib/pollFeeds.ts`) writes no provenance field of any kind.

**AC 10 — the probe does not raise the dot for an in-flight cycle's own arrivals.**
`probeNewItems` (`src/lib/newItemsProbe.ts`) reads the cycle record; while it is `pending` (and
live, per AC 11) the items query excludes ONLY the cycle's own items per FR-B4:
`createdByJob: { not_equals: <the pending record's jobId> }`. An item the in-flight cycle
persisted (tagged with that job id) cannot answer `hasNew: true`; an item persisted by ANY other
path — untagged, or tagged with a different job — still can, regardless of when it arrived. The
first probe after the terminal write answers the unfiltered question, so the cycle's own
arrivals raise the dot exactly once, at cycle end. The client (`nextProbeState` /
`useNewItemsProbe.ts`) needs no change — the exclusion is server-side, so the response shape of
`/app-reader/probe` is unchanged.
*Cannot run until the work exists.* Current behavior, verified in `probeNewItems`: `hasNew` is
purely `payload.find({ collection: 'items', where: { createdAt: { greater_than: cursor } ... },
limit: 1 })` — it goes true the instant the first feed of an in-progress crawl persists an item.
Post-work check: unit tests on `probeNewItems` with a seeded live `pending` record (jobId J) and
(a) only items tagged J — `hasNew: false`; (b) the same items after the terminal write —
`hasNew: true` — the multi-feed crawl scenario `src/app/_frontend/useNewItemsProbe.test.ts`
currently lacks.

**AC 10a — a dot raised before the cycle started stays raised during the cycle.**
The scenario round 2's review caught, and the one AC 10 alone does not pin: an item arrives
(cycle not running), the dot goes up, the reader has not yet read; a scheduled cycle then starts.
Every probe during that cycle must still answer `hasNew: true` — the pre-cycle item is not
tagged with the pending cycle's job id, so FR-B4's exclusion never touches it. A blanket
`hasNew: false` implementation fails exactly this test, because `nextProbeState` lowers the dot
on a current-cursor false answer.
*Cannot run until the work exists.* Post-work check: a unit test on `probeNewItems` seeds an item
newer than the cursor (untagged, or tagged with an older cycle's job id), then a live `pending`
record with a DIFFERENT `jobId`, and asserts `hasNew: true` while the record is still `pending`.

**AC 11 — a dead cycle cannot wedge the dot.**
A `pending` record whose `payload-jobs` row is gone, completed, or `hasError` does not filter the
query — mirroring `readPendingKick`'s three liveness rules in `src/lib/scopeRefresh.ts`. Without
this, a container death mid-cycle would leave that cycle's exclusion applied forever,
permanently hiding the items it had already persisted before dying (`deleteJobOnComplete` means
no job row survives success either, so liveness must be checked, not assumed).
*Cannot run until the work exists.* Post-work check: a unit test seeds a `pending` record with a
nonexistent `jobId` plus an item newer than the cursor and TAGGED with that same dead job id,
and asserts `hasNew: true` — the exclusion is not applied.

**AC 12 — the manual path's behavior is unchanged, including under an overlapping scheduled
cycle.**
The manual Refresh kick's once-per-kick semantics (`scopeRefresh` job → single
`writeRefreshOutcome` → `kick-outcome`) are unchanged, and — the round-3 scenario — a manual
kick's OWN new items are never held back by a scheduled cycle running at the same time. This
matters because a successful kick's outcome toast is silent (`ok`/`all-throttled` render
nothing), so the dot is the manual kick's only success signal; FR-B4's exclusion matches the
pending cycle's job id only, and a manual kick's items carry the `scopeRefresh` job's id, so
they can never match, whatever the timing overlap. ("Behavior" is the precise claim: the manual
path IS touched internally — its items gain the tag per FR-B3 — but the tag is observably inert
for FR-B4, which treats tagged-with-any-other-job and untagged identically; it exists as
provenance, and the guarantee here would hold even for an untagged manual item.)
*The overlap check cannot run until the work exists.* Post-work check: a unit test on
`probeNewItems` seeds a live `pending` record (jobId J-cycle) and an item newer than the cursor
tagged J-kick (a different id), and asserts `hasNew: true` while the record is still `pending`.
For the unchanged-semantics half — command, run at spec time against the current repo:
`MONGODB_URL=mongodb://127.0.0.1:27019/riverbed npx vitest run src/lib/scopeRefresh.test.ts
src/lib/scopeRefreshConcurrency.test.ts src/lib/scopeRefreshPending.test.ts
src/lib/scopeRefreshReddit.test.ts src/lib/pollFeedsThrottle.test.ts
src/lib/pollFeedsRateLimit.test.ts src/lib/pollFeedsRedditFloor.test.ts
src/lib/pollFeedsRedditSchedule.test.ts src/lib/pollFeedsSubredditTitle.test.ts
src/lib/pollJobRecovery.test.ts src/lib/feedActions.test.ts
src/lib/feedActionsSubreddit.test.ts` → **12 files, 132 tests, all passed** (657ms).
Post-work branch: the same command passes unchanged.

**AC 13 — `scripts/gate-dot.mjs` still passes.**
Its fixture seeds items directly with no cycle record in flight, so its appear/clear/reappear
assertions must hold unchanged — this is the regression guard proving suppression only bites
during a live cycle.
Baseline run, executed for round 2 on 2026-08-21 against this worktree: dev server started on
the lane's own isolation (`MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4`, `PORT=3004`
with :3000 occupied by a sibling lane, `ALLOW_LOOPBACK_FETCH=1`, `CRON_SECRET` set, SMTP
pointed at Mailpit :1025 — required, or the gate's OTP login fails with "no OTP arrived in
Mailpit"), then `MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4
BASE_URL=http://localhost:3004 node scripts/gate-dot.mjs` → **49 ok, 0 failure(s), exit 0**,
including the real-cadence appearance wait, clear-on-read, no-resurrection,
out-of-window (undated and backdated) silence, failed-read recovery, and fixture cleanup
("this run's fixtures are gone").
Post-work branch: the same invocation passes unchanged; whether a new gate for the mid-crawl
suppression itself is worth its runtime is a create-plan decision (a unit-level test per AC 10
is the required minimum).

### Phase 2, group C — sidebar-dot removal (clean removal, no replacement)

Decision, stated per the approval interview: **clean removal with no replacement indicator**, and
the removal takes the whole per-feed-dot subsystem with it — rendering, derivation, server
verdict, and the `dots-seen` baseline machinery — because after the rendering goes, every one of
those has zero consumers while still costing a query per read. Unread-count badges and all other
sidebar affordances are untouched. The residual `dots-seens` Mongo collection in prod keeps its
rows until dropped (see Open questions).

**AC 14 — `sidebar-new-dot` is gone everywhere.**
Command, run at spec time: `grep -rln "sidebar-new-dot" src scripts` → today:
`src/app/_frontend/reader/ReaderSidebar.tsx`, `scripts/gate-dots-a11y.mjs`,
`scripts/gate-sidebar-dots.mjs`.
Post-work branch: the same command returns nothing (exit 1).

**AC 15 — `dotRule.ts` is deleted and unreferenced.**
Command, run at spec time: `grep -rln "dotRule" src scripts` → today 6 files:
`src/app/_frontend/reader.tsx`, `src/app/_frontend/reader/adapter.ts`,
`src/lib/unreadSummary.ts`, `src/lib/unreadSummary.test.ts`, `src/lib/dotRule.test.ts`,
`scripts/gate-sidebar-dots.mjs`.
Post-work branch: the same command returns nothing; `src/lib/dotRule.ts` and
`src/lib/dotRule.test.ts` no longer exist.

**AC 16 — the `dots-seen` baseline subsystem is removed.**
`src/collections/DotsSeen.ts`, `src/lib/dotsSeen.ts` (+ test), `src/app/app-reader.dots-seen.ts`,
the `dotsSeenAt` threading through `readerBootstrap.functions.ts` / `app-reader.unread.ts` / the
reader adapters, and `dottedFeedIds` in `src/lib/unreadSummary.ts`'s responses are all deleted.
Command, run at spec time: `grep -rln "dots-seen\|dotsSeen\|DotsSeen" src scripts` → today 25
files (the set above plus `src/access/roles.ts`, `reader.tsx`, `readerFixtureAdapter.ts`
(+ test), `readerServerAdapter.ts`, `adminLabels.test.ts`, `unreadSummary.test.ts`,
`payload.config.ts`, generated `payload-types.ts` / `routeTree.gen.ts`, and 7 scripts).
Post-work branch: the same command matches only `scripts/purge-gate-residue.mjs` (raw-Mongo
residue cleanup of the orphaned `dots-seens` collection, retained deliberately) — every `src/`
reference is gone, including from the two generated files after regeneration.

**AC 17 — the three dot gates are retired and the harness references updated.**
Command, run at spec time: `ls scripts/gate-sidebar-dots.mjs scripts/gate-dots-a11y.mjs
scripts/gate-dots-baseline.mjs` → today all three exist.
Post-work branch: the same command reports "No such file" for all three (suite membership in
`gate-reader-suite.mjs` is directory-derived, so deletion removes them). Additionally: the
`dots-seen` access section in `scripts/access-matrix.mjs` is removed, and the incidental
references in `scripts/gate-optimistic-sources.mjs` (`sendDotsSeen` in a prose list),
`scripts/_fixture-cleanup.mjs`, and `scripts/gate-feed-cascade.mjs` are updated so those gates
still run clean.

**AC 18 — types regenerate and the repo typechecks.**
Commands, baseline run at spec time: `pnpm typecheck` → **passes, zero errors**.
Post-work branch: `MONGODB_URL=mongodb://127.0.0.1:27019/riverbed pnpm generate:types` (the env
var is mandatory — without it the Postgres fallback corrupts every ID) and
`pnpm generate:importmap`, then `pnpm typecheck` passes with `DotsSeen` absent from
`src/payload-types.ts`. The regeneration itself cannot run until the collection is removed.

**AC 19 — the full suite is green after all three groups.**
Command, baseline run at spec time: `MONGODB_URL=mongodb://127.0.0.1:27019/riverbed pnpm test` →
**69 files, 1090 tests, all passed**.
Post-work branch: the same command passes, with the deleted test files (`dotRule.test.ts`,
`dotsSeen.test.ts`) gone from the count and the new Phase 1/2 test files added.

Traceability: AC 1–8 → US-1..5; AC 9 → US-8; AC 9a, 10, 10a, 11, 12, 13 → US-6, US-7; AC 14–19 →
US-9. (AC 11 moved from US-8 to US-6 at round 5: its failure mode — the dot never re-appearing
after a dead cycle — is the reader's once-per-crawl signal, not the operator record.)

## Functional requirements

All seven categories apply; none are skipped. (For the record: no category is inapplicable here —
the work adds two collections and deletes one [data], changes job orchestration [business logic],
reshapes one endpoint and deletes another [API], changes the dialog/toast/sidebar [UI], adds
job-only-writable records [security], moves a 30-second fetch off the request path and adds a
per-probe read [performance], and registers a new queue task plus retires three gates
[integration].)

### Data

**FR-D1 — `feed-adds` collection (new, RVBD-26).** One doc per single-URL add, mirroring
`src/collections/OpmlImports.ts`:
- `user`: relationship to `users`, required, indexed (not unique — a user adds many feeds).
- `url`: text, required — the URL as submitted, before canonicalization.
- `postLimit`: number — stored on the doc because the job outlives the request, exactly as
  `OpmlImports` stores it.
- `status`: select `queued | done | failed`, required, indexed.
- `subscriptionId`: text — set on `done`, so the client can run the folder move (AC 5). A string,
  not a relationship, for the same reason `RefreshOutcomes.jobId` is.
- `reused`: checkbox — carried through from `addFeedForUser`'s result.
- `error`: text — set on `failed`, the server's reason verbatim (AC 4).
- `timestamps: true`. Admin group "Riverbed", like its siblings.
Growth is per-add, same retention posture as `opml-imports` (kept, no sweep) — parity, not a new
decision.

**FR-D2 — `poll-outcomes` collection (new, RVBD-29).** Singleton record for the scheduled cycle,
the `RefreshOutcomes` mirror minus the `user` relationship (the cycle is system-wide):
- `status`: select `pending | ok | failed`, required.
- `jobId`: text — the `payload-jobs` id, for the AC 11 liveness check and log correlation.
- `startedAt`: date, required — stamped by the `pending` write at cycle start. Retained for the
  operator record ("when did the running/last cycle begin", US-8) as its own explicit field: the
  singleton is UPSERTED, so `createdAt` is the first-ever cycle's date forever, and `updatedAt`
  moves on the terminal write too — neither can serve as "when THIS cycle began". Since round 3
  it is NO LONGER the suppression mechanism — FR-B4 matches items by the cycle's `jobId`
  (FR-D4), not by time.
- Summary counts from `PollSummary`, stored on the terminal write for US-8's operator read:
  `due`, `fetched`, `notModified`, `failed`, `throttled`, `rateLimited`, `newItems` (numbers).
  Deliberately OPTIONAL in the schema, unlike `startedAt`, because `required` cannot fit the
  two-phase lifecycle: the `pending` write happens before the cycle runs, when no counts exist,
  and stamping zeros there would make an unfinished cycle read as a finished-empty one — absent
  counts on a `pending` (or thrown-`failed`, FR-B3) row are meaningful. What `required` would
  have enforced for the terminal write, AC 9 enforces instead, by asserting the write carries
  the counts equal to the summary `runPollCycle` returned — round 6 flagged that without this,
  optional fields left half of US-8 unverifiable.
- `timestamps: true` — `updatedAt` is the "cycle last finished at" answer.
Singleton is enforced the same way `RefreshOutcomes` enforces one-per-user: upsert
(find-then-create with duplicate-race fallback, per `writeRefreshOutcome`'s established shape),
never append.

**FR-D3 — `DotsSeen` collection deleted** (with `src/lib/dotsSeen.ts`, its test, and every
consumer per AC 16). `src/payload-types.ts` regenerated with the `MONGODB_URL` guard; the
orphaned `dots-seens` Mongo collection keeps its rows until explicitly dropped (Open questions).

**FR-D4 — `items.createdByJob` provenance field (new, RVBD-29 round 3).** A text field on the
`items` collection recording the `payload-jobs` id of the job that persisted the item: the
scheduled `pollFeeds` job for cycle arrivals, the `scopeRefresh` job for manual-kick arrivals,
unset for every other path — the `addFeed` job's seeds (deliberately, see FR-B1), the OPML
import, the per-feed refresh route (`app-feeds.$id.refresh.ts`, which calls
`fetchAndPersistFeed(..., 'manual')` with no job in scope), direct fixture seeding. Optional and unindexed: FR-B4's `not_equals` filter is a
residual clause on a query already bounded by the feed scope and the `createdAt` range at
`limit: 1`, and Mongo's `$ne` matches documents where the field is absent, so untagged items
pass the filter with no backfill needed — every pre-existing item in the live database is
correctly "not this cycle's". A string, not a relationship: the job row is deleted on
completion, same reasoning as `RefreshOutcomes.jobId`.

### Business logic

**FR-B1 — `addFeed` job task (new).** Handler in `src/lib/jobTasks.ts` alongside the existing
three, input `{ addId }` (derived types, per that module's `TaskArgs` discipline): load the
`feed-adds` doc, run `addFeedForUser` with the doc's `url`/`postLimit` under a Local req for the
doc's user, then write the terminal status as the last act — on the throw path too, exactly as
`scopeRefreshHandler` does, so a crashed add reads `failed`, never `queued` forever. The fetch
scope stays `interactive` (a user is watching the toast; the 60-second Reddit budget remains
scheduled-only). The items this job seeds are deliberately NOT tagged with `createdByJob`
(FR-D4): untagged items are never excluded by FR-B4's filter, which is the wanted behavior — a
just-added feed's seed items are exactly what the user is waiting to see, and must raise the dot
(and appear on the completion reload) even when a scheduled cycle happens to be mid-flight.

**FR-B2 — client completion polling.** A `pollFeedAdd(addId)` helper in
`src/lib/addFeedActions.ts` mirroring `pollOpmlImport`: poll `/api/feed-adds/:id` until terminal,
bounded tries, `onTick` so the sidebar refreshes while waiting. On `done`, in this order: fire
`op()?.track('feed_added')` FIRST, then run `moveSubscriptionFolder` if a folder was chosen, then
refresh unread + folders and resolve the toast. Track-before-move preserves current `submitUrl`
behavior and its stated rationale: at `done` the feed is already subscribed, so a failed folder
move must not erase the add from analytics. On `failed`/timeout: resolve the toast to the error
(with the retry action per AC 4); no `feed_added` fires.

**FR-B3 — "the crawl is done", precisely.** `pending` is written by `pollFeedsHandler`
immediately before `runPollCycle`, recording the job's own id (the exclusion key) and stamping
`startedAt` (operator record); the terminal is written after `runPollCycle` resolves — meaning
every due feed this cycle has been processed to one of its five outcomes (fetched / 304 /
failed / claim-throttled / rate-limited) and the favicon passes have run. `ok` = the cycle
resolved (a cycle with per-feed failures is still a completed cycle; the counts carry the
detail); `failed` = the handler threw. The handler also threads its job id down the persist
path — `pollFeedsHandler` passes `String(job.id)` into `runPollCycle`, which hands it to
`fetchAndPersistFeed` so every item the cycle creates carries `createdByJob` (FR-D4);
`scopeRefreshHandler` threads its own job id the same way — through `runScopeRefresh`, its
actual path to `fetchAndPersistFeed` — so manual-kick items are tagged with a DIFFERENT id and
can never match the cycle's exclusion. This widens the signatures of `runPollCycle`,
`runScopeRefresh`, and `fetchAndPersistFeed` by an optional job-id parameter (round 2's
"runPollCycle itself is unchanged" no longer holds); the signaling writes still live only in the
handler.

**FR-B4 — suppression rule: exclude the cycle's own items, never blanket-false the answer and
never a bare time bound.** `probeNewItems` reads the singleton first. If `status: pending` AND
the job is live (job row exists, not `completedAt`, not `hasError` — `readPendingKick`'s three
rules, AC 11), the items query runs with one additional clause:
`createdByJob: { not_equals: <the pending record's jobId> }` alongside the existing
`createdAt: { greater_than: cursor }`. Items the in-flight cycle itself persisted (tagged with
its job id, FR-D4) are invisible until the cycle's terminal write lifts the filter; every other
item — untagged, or tagged with any other job — still answers `hasNew: true` throughout,
whenever it arrived. When no live `pending` record exists, the query is unfiltered, exactly as
today.
Why not a flat `hasNew: false` while pending (the shape round 2 caught): `nextProbeState`'s
no-lower rule protects only a SUPERSEDED answer — a current-cursor `hasNew: false` DOES lower the
dot, per its own docblock and the pinned test in `useNewItemsProbe.test.ts`. A blanket false
would therefore hide an already-raised dot for the whole cycle and re-raise it at cycle end — a
new flicker at cron cadence, the exact failure US-6 exists to remove.
Why not a `createdAt < startedAt` time bound (the shape round 3 caught): a time bound is
source-blind — a manual Refresh kick landing mid-cycle persists items after `startedAt`, so its
arrivals would sit suppressed for the rest of the cycle, and the dot is a successful manual
kick's ONLY signal (`ok`/`all-throttled` toasts are silent). Matching on the item's own
provenance excludes exactly the set the cycle produced and nothing else, so an in-flight cycle
can never lower the dot or delay any other path's raise, and the client protocol needs no change
(FR-A3 stays intact).

**FR-B5 — sidebar-dot logic deleted, not stubbed.** `computeFeedDots`/`computeFolderDots`/
`deriveFeedDot` and the `dottedFeedIds` derivation in `computeUnreadSummary` are removed
outright; no dead parameters or empty-map shims remain (AC 15/16's greps are the proof).

### API

**FR-A1 — `POST /app-feeds/add` response changes** to `{ ok: true, addId }` on enqueue (client
helper `addFeed` updated in the same change — it is the only caller, verified by grep during
research). Synchronous validation is unchanged: 401 unauthenticated, 400 missing/non-string
`url`, `coercePostLimit` fallback. The 422-on-failure path moves into the job/doc.

**FR-A2 — `GET /api/feed-adds/:id`** is Payload's own REST read (no custom route), gated
`ownerOnly` — identical to how `pollOpmlImport` reads `/api/opml-imports/:id`.

**FR-A3 — `/app-reader/probe` response shape is unchanged.** Suppression is server-side inside
`probeNewItems`; `useNewItemsProbe` and `nextProbeState` need no protocol change (AC 10).

**FR-A4 — deleted surface:** `POST /app-reader/dots-seen` route removed; `/app-reader/unread` and
the reader bootstrap stop accepting/returning `dotsSeenAt` and `dottedFeedIds`;
`routeTree.gen.ts` regenerates.

### UI

**FR-U1 — Add Feed dialog (By URL tab).** Subscribe: resolve folder (inline errors stay
in-dialog, AC 5) → POST add → on `ok` close immediately and hand off to the reader (the same
handoff shape as `onImportOpml`) → loading toast → resolved toast. The button's "Adding…" swap
survives only for the sub-second enqueue window. All existing `data-testid` hooks are kept. The
add toast is made gate-selectable via a marker class, not a testid: sonner does not forward
arbitrary DOM attributes from a call site — only `toast.className` is composed onto the
`<li data-sonner-toast>` element (verified in `src/components/ui/sonner.tsx`'s `READ_TOAST_CLASS`
comment, sonner 2.0.7). So an `ADD_TOAST_CLASS` (e.g. `riverbed-add-toast`) is exported from
`sonner.tsx` alongside `READ_TOAST_CLASS`, set on EVERY state of the add toast (loading and both
settle states, so the marker cannot be lost mid-measurement), and gates select
`[data-sonner-toast].riverbed-add-toast` — exactly the seam `gate-refresh-read.mjs` already uses
for the read toast. Purely a test seam; no styling hangs off it. The error state additionally
carries AC 4's "Try again" action: its handler dismisses the toast and asks the reader (which
owns `addFeedOpen` and renders the permanently-mounted dialog) to reopen the dialog with an
initial URL — a small prefill prop/callback on `AddFeedDialog`, applied on that open only, so
the dialog's existing `reset()` behavior for ordinary opens is unchanged.
The error toast is PERSISTENT: `duration: Infinity`, so it never auto-dismisses — it leaves the
screen only when the reader swipes/dismisses it or clicks "Try again". The house default is
3000ms and a failure can arrive up to ~30s after the dialog closed, so a timed error toast would
silently lose the failure, the exact US-4 problem. Both dismiss machineries verifiably honor
this: sonner disables its own timer at `duration: Infinity`, and the coarse-pointer net's
`autoDismissDelay` (`src/components/ui/touchAutoDismiss.ts`) returns `null` for
`duration === Infinity` — "an explicitly infinite one", its own words — so no independent timer
is armed either. Interaction with the visible stack: sonner shows at most three toasts and marks
the rest `[data-visible=false]`, whose action button the toaster deliberately re-inerts; if
newer toasts briefly bury the persistent error, that burial is bounded, because every other
toast in this app is timed (loading toasts resolve; the house default is 3s) — the error returns
to the visible stack as siblings dismiss, with its action clickable again. No new mechanism is
needed for that; it is how the existing `expand` + pointer-events rules already compose.

**FR-U2 — sidebar.** The `NewDot` component instances and the `feedDots`/`folderDots` props are
removed from `ReaderSidebar.tsx`; no replacement indicator. Unread-count badges, favicons, folder
chevrons, all other affordances untouched. `ManageFeedsPanel.tsx` untouched (Nick's decision 4).

**FR-U3 — action-bar dot.** Rendering in `ReaderActionBar.tsx` is unchanged; its behavior change
comes entirely from FR-B4.

### Security

**FR-S1 — `feed-adds` access:** `read: ownerOnly`; `create/update/delete: () => false` over REST.
The endpoint creates the doc via Local API with `overrideAccess: true` AND `req` threaded (a
`createLocalReq` for the authenticated user, per the repo's standing rule that `req` rides every
Local API call when available — it keeps the write inside the request's transaction and gives
`forceOwnUser` a `req.user` to act on — the established `app-outbox.ts` pattern). Note:
`app-feeds.import-opml.ts`'s own `payload.create` does NOT thread `req` — that is an existing
gap this spec deliberately does not copy; correcting it there is adjacent cleanup the plan may
pick up. The job's terminal write is system-context. `forceOwnUser` belt-and-braces hook, as on
`RefreshOutcomes`.

**FR-S2 — `poll-outcomes` access:** all four REST rules `() => false` — it carries no user data
but a reader-writable "the crawl finished" would let a client silence or force everyone's dot.
The probe reads it via Local API `overrideAccess: true` (read-only, no tenancy dimension — the
standing rule about constraining `overrideAccess` writes is satisfied because the only writers
are job handlers with no user-supplied ids).

**FR-S3 — no new outbound-fetch surface:** the add job calls the existing `addFeedForUser` →
`guardedFetch` path; the SSRF guard and per-host politeness are untouched.

**FR-S4 — removal shrinks the surface:** the `dots-seen` REST denials leave `access-matrix.mjs`
with that section deleted (AC 17), and one authenticated write endpoint disappears.

### Performance

**FR-P1 — the user-facing add cost drops from worst-case ~30s to sub-second** (enqueue + toast);
the 3-fetch worst case moves to the job.

**FR-P2 — probe cost:** one additional bounded read per tick (singleton find, `limit: 1`,
`depth: 0` — same cost class as the existing `readOutcome`), plus a `findByID` on `payload-jobs`
only in the rare pending case. Acceptable at 120s steady / 3s accelerated cadence. During a
pending window the items query still runs (filtered by `createdByJob: { not_equals: ... }` per
FR-B4 — a residual clause on a query already bounded by the feed scope and the `createdAt`
range, still `limit: 1`, no new index per FR-D4), so the tick's cost class is unchanged in both
states.

**FR-P3 — every unread read gets cheaper:** the `dottedFeedIds` derivation drops out of
`computeUnreadSummary`.

**FR-P4 — add-completion polling** reuses `pollOpmlImport`'s cadence (2s interval, bounded
tries) — a bounded, short-lived cost the OPML path already pays.

### Integration

**FR-I1 — queue registration:** the `addFeed` task is added to `payload.config.ts`'s tasks with
an `inputSchema`, `pnpm generate:importmap` run after the config change (hard-boot-failure trap),
and the enqueue triggers the job with `void payload.jobs.runByID({ id: job.id }).catch(() => {})`
— NOT a bare `jobs.run()`. Per `app-feeds.kick-refresh.ts`'s own comment: `jobs.run()` defaults
to `queue: 'default', limit: 10`, and `pollFeeds` lives on `default`, so a bare trigger would let
an add request execute an uncapped `runPollCycle` (plus its favicon phases) inline, concurrently
with the cron. `runByID` resolves this one job by id and bypasses the queue filter. (The
`import-opml` endpoint's bare `jobs.run()` carries the same latent hazard; fixing it is adjacent
cleanup the plan may pick up, not a requirement of this spec.) The cron `/run` pattern is
untouched.

**FR-I2 — generated artifacts:** `payload-types.ts` (types for both new collections, the new
`items.createdByJob` field, `DotsSeen` gone) via the `MONGODB_URL`-guarded command;
`routeTree.gen.ts` reflects the deleted route.

**FR-I3 — gates and harness:** `gate-feeds-add.mjs` rewritten (AC 7); `gate-sidebar-dots.mjs`,
`gate-dots-a11y.mjs`, `gate-dots-baseline.mjs` deleted; `access-matrix.mjs`,
`gate-optimistic-sources.mjs`, `_fixture-cleanup.mjs`, `gate-feed-cascade.mjs` updated;
`purge-gate-residue.mjs` keeps its raw-Mongo `dots-seens` entries and gains `feed-adds` in its
residue lists (it already covers `opml-imports`). `gate-reader-timings.json` re-derives on the
next full run.

**FR-I4 — demo parity:** `readerFixtureAdapter.ts` (+ test) and `reader/adapter.ts` lose their
`dotsSeen`/dot members, keeping `/demo` running the reader's own modules.

**FR-I5 — analytics:** no new OpenPanel events; `feed_added` keeps its meaning (success-only).
Whether a failure event is wanted is listed under Open questions rather than assumed.

## Client / external dependencies

None. Both issues are internal to the reader: the add path reuses the existing outbound-fetch
machinery against the same reference feeds, the crawl signal is a new internal collection, and
the removal deletes internal code. No new packages, no new external services; Sonner, Payload's
jobs queue, and OpenPanel are already in the dependency tree and are used as-is.

## Constraints

- Payload types come from generated `src/payload-types.ts`; regenerate with
  `MONGODB_URL=mongodb://127.0.0.1:27019/riverbed pnpm generate:types` (without the env var the
  Postgres fallback corrupts every collection's ID type).
- User-scoped Local API calls pass `req` + `overrideAccess: false`; every `overrideAccess: true`
  write needs its own constraint (here: job handlers with no user-supplied ids, and the
  `forceOwnUser` hook on `feed-adds`).
- Admin components are referenced as strings, never imported (applies to the new collections'
  admin config if any custom component is added).
- `pnpm generate:importmap` must run after any `payload.config.ts` change that touches tasks or
  plugins — a stale `src/importMap.js` is a hard boot failure on this canary.
- No doc-only PRs: this spec rides the branch's code PR.
- Work lands on the epic's project branch (`RVBD-4-feeds-and-polling`), one PR to main; commits
  reviewed as they land per the eng pipeline.
- No em-dashes in any user-facing copy this work adds (toast text, admin labels/descriptions).
- Gate runs need the local environment traps observed: Docker up, `MONGODB_URL`,
  `ALLOW_LOOPBACK_FETCH=1`, `CRON_SECRET` set, dev server detached from the session, IPv6
  `localhost` binding.

## Open questions

- **Drop the orphaned `dots-seens` Mongo collection in dev and prod?** The code removal leaves
  the data behind (harmless but dead). Owner: Nick — decide whether to drop it as a one-off
  `mongosh` step after the branch merges, or leave it.
- **Is a failure analytics event wanted for feed adds?** `feed_added` stays success-only; a
  `feed_add_failed` event would make silent-failure rates visible in OpenPanel. Owner: Nick
  (standing rule: always ask before adding OpenPanel tracking).
- **Is a Playwright gate for the mid-crawl suppression worth its runtime?** AC 13 requires the
  unit-level test as the minimum; a browser gate would need a multi-feed staggered fixture and
  adds suite minutes. Owner: the create-plan session (decide at plan review).

### Round 1 review — blocking findings (2026-08-21; all six resolved in the same-day revision)

- **AC 6's command output is wrong.** It cites "12 files / 132 tests and 4 files / 59 tests" as
  the recorded runs for its own command, but neither figure is that command's output (12/132 is
  AC 12's run; 4/59 appears nowhere). Re-run and record: AC 6's actual command
  (`MONGODB_URL=mongodb://127.0.0.1:27019/riverbed npx vitest run src/lib/feedActions.test.ts
  src/lib/feedActionsSubreddit.test.ts src/lib/addFeedActions.test.ts`) returns 3 files / 35 tests.
  *Fixed: the command was re-run 2026-08-21 (3 files / 35 tests, all passed) and AC 6 now records
  that output.*
- **FR-I1's `void jobs.run()` kick would run an uncapped `pollFeeds` cycle inside the add
  request**, per `app-feeds.kick-refresh.ts`'s own comment on why it uses `runByID` instead: a
  bare `jobs.run()` defaults to `queue: 'default', limit: 10`, and `pollFeeds` lives on `default`.
  FR-I1 needs to specify `runByID` (or an equivalent scoped trigger), matching the kick-refresh
  precedent.
  *Fixed: FR-I1 (and AC 1's matching parenthetical) now specify `runByID`, with the kick-refresh
  rationale; `import-opml`'s own bare `run()` is flagged as adjacent cleanup.*
- **FR-U1's toast `data-testid` does not work as specified.** `sonner.tsx`'s own comment
  establishes that sonner does not forward arbitrary DOM attributes from a call site; only
  `toast.className` is composed onto the element. AC 3/AC 4's only check is a Playwright
  assertion on this hook. Needs a testid inside custom JSX toast content, or a different
  selector strategy.
  *Fixed: FR-U1 now specifies an `ADD_TOAST_CLASS` marker class on `toast.className` — the
  `READ_TOAST_CLASS` seam `gate-refresh-read.mjs` already selects on — set on every toast state.*
- **FR-B2 reverses an intentionally ordered pair with no stated reason.** Current code fires
  `op()?.track('feed_added')` BEFORE the folder move, with a comment explaining why (a failed
  move should still count as a successful add). FR-B2 lists the move first. AC 5's "order"
  language never states which order it means.
  *Fixed: FR-B2 and AC 5 now state track-before-move explicitly, with the preserved rationale
  (confirmed by Nick).*
- **FR-S1 claims `req` is threaded "matching `app-feeds.import-opml.ts`", but that file threads
  no `req` on its `payload.create` call.** Given CLAUDE.md's standing rule to always thread `req`
  through Local API calls when available, for correct access control, the fix should thread
  `req` on `feed-adds` creation and drop the false parity claim, not match the unthreaded
  precedent.
  *Fixed: FR-S1 now requires `req` threaded on the `feed-adds` create, drops the parity claim,
  and flags `import-opml`'s unthreaded create as adjacent cleanup not to be copied.*
- **AC 4's retry-path clause has no check and would pass with no retry affordance at all.**
  "The URL is re-enterable" is true of any text input. The failure now lives in a self-dismissing
  toast rather than a persistent open dialog, so the typed URL is gone when the toast fires. US-4
  needs a concrete check for what "retry" means here.
  *Fixed: AC 4 now specifies a "Try again" toast action that reopens the dialog with `add-url`
  prefilled with the failed URL (confirmed by Nick), with the exact Playwright assertion; FR-U1
  states the prefill plumbing.*

### Round 2 review — blocking findings (2026-08-21; both resolved in the same-day revision)

- **FR-B4's claimed client-side monotonic rule does not exist, and suppression can drop an
  already-raised dot for up to a whole cron cycle.** `nextProbeState`'s no-lower rule only
  applies to a superseded answer (per its own docblock and a pinned test); a current-cursor
  `hasNew: false` answer DOES lower the dot. Since FR-B3 writes `pending` at the start of every
  scheduled cycle and FR-B4 then answers `hasNew: false` for the whole cycle, any dot the reader
  had not yet acted on disappears the moment a scheduled cycle starts, re-raising only once the
  cycle ends — a new flicker at cron cadence, which is the exact failure US-6 exists to remove.
  No AC covers this (AC 10 only tests one probe call in each state, server-side, never the
  client-side sequence). Needs a fix that keeps suppression from lowering an already-true dot,
  most likely by having the client treat a suppressed answer as stale/superseded rather than a
  fresh one — this may mean `/app-reader/probe`'s response shape DOES need to change (FR-A3's
  "unchanged" claim would then be wrong too).
  *Fixed (direction confirmed by Nick): FR-B4 now bounds the items query by the cycle's
  `startedAt` (`createdAt < startedAt` alongside `createdAt > cursor`) instead of answering a
  blanket false — pre-cycle truths keep answering true, so an in-flight cycle can never lower
  the dot, and the probe's response shape stays unchanged (FR-A3 holds). FR-D2 gained the
  explicit `startedAt` field (upserted singleton, so `createdAt`/`updatedAt` cannot serve),
  FR-B3 stamps it, FR-P2's "query skipped" claim is corrected, AC 10 and AC 11 are rewritten
  around the bound, and new AC 10a pins the exact caught scenario: a dot raised before the cycle
  started stays raised throughout the cycle. Note: round 3 then replaced the time bound itself
  with a job-id match (see below); the no-blanket-false principle and AC 10a survive unchanged.*
- **AC 13 names a runnable command and executed neither branch the dry-run rule requires.**
  `scripts/gate-dot.mjs` is an EXISTING gate testing TODAY's behavior, not new work — it is
  runnable right now, unlike AC 7's genuinely not-yet-built target. AC 13 instead says "not
  executed in this dry run" plus an unverified "current expectation" sentence. Actually run it
  (dev server + Docker up, per the repo's local environment traps) and record its real output, or
  state a genuine reason it cannot run right now if one exists.
  *Fixed: the gate was actually run 2026-08-21 on this lane's own isolation (database
  `riverbed-rvbd-4`, port 3004; the SMTP-to-Mailpit env turned out to be load-bearing for the
  gate's OTP login and is now recorded in AC 13): 49 ok, 0 failure(s), exit 0. AC 13 records
  the full invocation and result; the dev server started for the run was killed by exact PID
  afterward, leaving no listener.*

### Round 3 review — blocking finding (2026-08-21; resolved in the same-day revision)

- **FR-B4's `startedAt` bound is source-blind: it hides a manual Refresh kick's own new items
  too, for as long as an overlapping scheduled cycle is in flight, contradicting AC 12 ("the
  in-flight suppression applies only to the scheduled cycle's record") and the Out-of-scope
  bullet stating manual mid-kick raises are left untouched.** The bound is a plain time clause
  (`createdAt: { less_than: startedAt }`) applied to ALL items regardless of which job created
  them. A manual kick's items land after `startedAt` (the kick issues a fresh cursor at tap time),
  so they fall inside the bounded, suppressed range for the rest of the cycle. The reader's
  outcome toast tells the user nothing on a successful kick (`ok`/`all-throttled` are silent), so
  the dot is the manual kick's ONLY success signal today — this would delay or hide it whenever a
  scheduled cycle happens to be running, which recurs every ~15 minutes. Needs a decision: either
  scope the bound to the scheduled cycle's own items specifically (requires tagging items with
  their originating job), or accept the interaction and correct AC 12/Out-of-scope to state it
  honestly instead of contradicting it.
  *Fixed (direction confirmed by Nick: scope to the cycle's own items). New FR-D4 adds
  `items.createdByJob` — the `payload-jobs` id of the persisting job, set by `pollFeeds` and
  `scopeRefresh` via a job-id parameter threaded down `runPollCycle`/`fetchAndPersistFeed`
  (FR-B3), deliberately unset for the `addFeed` job (FR-B1: a just-added feed's seeds must raise
  the dot even mid-cycle) and all other paths; optional, unindexed, no backfill — `$ne` matches
  absent fields, so every pre-existing item correctly reads "not this cycle's". FR-B4's clause is
  now `createdByJob: { not_equals: <pending jobId> }` instead of the time bound; `startedAt`
  survives on the singleton as operator record only (FR-D2). AC 9, 10, 10a, and 11 are rewritten
  around the tag (AC 11's wedge test now tags the item with the dead job's own id), and AC 12
  gains the explicit overlap check: an item tagged with a manual kick's job id, arriving while a
  different job's cycle is pending, answers `hasNew: true`. Problem/Goal and the In-scope bullet
  no longer describe a time bound; FR-P2 and FR-I2 updated to match.*

### Round 4 review — blocking findings (2026-08-21; both resolved in the same-day revision,
continuation past the stall flag confirmed by Nick)

- **No acceptance criterion verifies the write half of the job-provenance mechanism.** AC 9
  states the tagging requirement in prose but its only check covers pending-then-terminal writes,
  not tagging; AC 10, 10a, 11 and 12 all seed the tag by hand rather than exercising the real
  write path. An implementation that adds `items.createdByJob` and FR-B4's exclusion clause but
  never actually threads the job id through `runPollCycle` → `fetchAndPersistFeed` would leave
  every cycle item untagged; since `$ne` matches an absent field, the dot would light per-feed
  exactly as it does today, US-6 would be entirely unfixed, and every AC listed above would still
  pass. Needs at least one AC that exercises the real write path end to end (run the tagged
  create, read the persisted doc, assert the field is actually set to the job id) rather than
  only testing the read/exclusion side against a hand-seeded fixture.
  *Fixed: new AC 9a exercises the real write paths with no hand-seeded tags — `runPollCycle`
  driven with a job id through the existing pollFeeds test harness, persisted items read back
  and asserted tagged with that id; the same shape through `runScopeRefresh`; and the reviewer's
  lower-severity companion gap closed in the same AC: the `addFeed` job's test reads its seeds
  back and asserts `createdByJob` is UNSET (FR-B1's decision verified, not assumed). AC 9's
  handler check also now asserts the singleton's recorded job id is the same id passed down into
  `runPollCycle`, so the exclusion key and tag key cannot diverge.*
- **AC 4's "Try again" toast self-dismisses in 3 seconds, undoing the fix.** Sonner's default
  toast duration is 3000ms and nothing in FR-U1 or AC 4 overrides it for the error state. A
  failure can arrive up to ~30 seconds after the dialog closed (the worst-case fetch time this
  spec exists to move off the request path); a 3-second retry window restores the "background
  failure is silently lost" problem US-4 exists to fix, and makes AC 4's Playwright click
  timing-dependent rather than deterministic. Needs an explicit, longer (or persistent) duration
  stated for the error toast.
  *Fixed: the error toast is now specified persistent (`duration: Infinity`) in FR-U1 and AC 4,
  dismissed only by the reader or by the "Try again" click (which also dismisses). Both dismiss
  machineries verified against the current code: sonner's timer is off at `Infinity`, and
  `autoDismissDelay` in `touchAutoDismiss.ts` returns `null` for `duration === Infinity`, so the
  coarse-pointer net arms no timer either. The visible-stack interaction is stated in FR-U1 (a
  buried persistent toast resurfaces as its timed siblings dismiss; the existing
  `[data-visible=false]` pointer-events rule needs no change). AC 4's Playwright check now waits
  a deliberate 5s past the 3000ms default and re-asserts presence before clicking, making the
  click deterministic and the persistence itself the thing tested.*
  *Also taken, from this round's advisories: FR-B3 now names `runScopeRefresh` among the widened
  signatures; FR-D4's untagged-paths list gains `app-feeds.$id.refresh.ts`; AC 12 is retitled to
  claim unchanged BEHAVIOR and now states the manual tag is observably inert for FR-B4
  (provenance only).*

**Pattern flag, per PIPELINE.md's re-review loop rule:** the FR-B4/AC 9-12 suppression mechanism
has now carried a new defect in three rounds running (round 2: blanket-false lowers an
already-raised dot; round 3: the time-bound fix was source-blind to the manual path; round 4: the
tagging fix that replaced it has no AC verifying its own write side). This is shape (b) of a
stall twice running, which the pipeline says to escalate rather than loop through silently. See
the session's message to Nick for the escalation and his decision.

### Round 5 review — blocking finding (2026-08-21; resolved in the same-day revision)

- **AC 10 no longer exists as a numbered criterion; round 4's AC 9a insertion absorbed its body,
  leaving four live cross-references dangling.** `grep -n "^\*\*AC " ` on the spec returns
  `… 9, 9a, 10a, 11, 12 …` — no AC 10 heading. Its original text (the read-side suppression
  check: `probeNewItems` answers `hasNew: false`/`true` correctly around the pending/terminal
  boundary) survives, unlabelled, folded inside AC 9a's body, which now carries two evidence
  blocks and two post-work checks under one heading. Dangling references: AC 9a's own text ("AC
  10/10a/11/12 all seed `createdByJob` by hand"), AC 10a ("the one AC 10 alone does not pin"), AC
  13 ("a unit-level test per AC 10 is the required minimum"), FR-A3 ("(AC 10)"), and the
  traceability line. This is a mechanical editing accident from round 4's insertion, not a new
  design flaw — the round-5 reviewer traced the suppression mechanism end to end and could not
  break it. Fix: give the orphaned read-side check its own AC number again (restoring AC 10, or
  renumbering cleanly) and repoint every dangling reference at it.
  *Fixed: the AC 10 heading is restored above its own (intact) body, splitting AC 9a back to the
  write-side check only. Restoring the original number means every dangling reference resolves
  as written — none needed repointing. `grep -n "^\*\*AC "` now returns the contiguous sequence
  1–9, 9a, 10, 10a, 11–19 with no gap and no two headings over one body.*
  *Also taken, from this round's advisories: AC 9a's mechanism restated as a call-argument
  assertion on the harness's recording `create` stub (verified: `mkPayload`'s `create` is
  `async () => ({ id: 'x' })`, so a literal read-back is not executable there); AC 11 moved from
  US-8 to US-6 in the traceability line (its failure mode is the reader's signal, not the
  operator record); AC 8's "no second synchronous path" clause gained a command-tier grep check,
  dry-run recorded (today: two lines, both in `app-feeds.add.ts`; post-work: none).*

### Round 6 review — blocking finding (2026-08-21; resolved in the same-day revision)

- **US-8's "what it found" half is orphaned: FR-D2's seven summary-count fields have no
  verifying AC.** AC 9's check asserts only pending-then-terminal writes and job-id identity; an
  implementation writing `{ status: 'ok' }` with every count left at its default would pass every
  AC in the spec while half of US-8 stays unfixed. This is the same defect four earlier rounds
  logged as an advisory (docs/review-findings.md), now correctly reclassified as blocking under
  story/AC consistency (`startedAt` is safe because FR-D2 marks it required and Payload rejects
  the create without it; the counts are all optional, so nothing forces them to be written).
  Fix: extend AC 9's check (or add a new AC) to assert the terminal write actually carries
  `PollSummary`'s counts, not just the status/jobId/timestamp fields.
  *Fixed: AC 9's check extended (no new AC number, after round 5's insertion accident). The
  handler test now stubs `runPollCycle` to return a summary with distinct NONZERO values in all
  seven counts and asserts the `ok` write carries exactly those values — equality, not presence,
  so the zero-default dodge fails; the thrown-`failed` write is asserted to carry NO counts,
  since no summary exists on that path. Schema decision, stated in FR-D2: the counts stay
  OPTIONAL rather than adopting `startedAt`'s `required` treatment, because `required` cannot
  fit the two-phase lifecycle — the `pending` write predates the cycle's run, and stamping zeros
  there would make an unfinished cycle read as finished-empty; absence is meaningful on
  `pending` and thrown-`failed` rows, and AC 9's equality assertion now does the enforcement
  `required` would have done for the terminal write.*

## Approval log

- 2026-08-19 — user stories — approved
- 2026-08-19 — acceptance criteria — approved
- 2026-08-21 — functional requirements — approved

## Review log

- 2026-08-21 — changes requested — 6 blocking / 6 advisory
- 2026-08-21 — changes requested — 2 blocking / 8 advisory
- 2026-08-21 — changes requested — 1 blocking / 6 advisory
- 2026-08-21 — changes requested — 2 blocking / 8 advisory (stall pattern flagged, escalated to Nick)
- 2026-08-21 — changes requested — 1 blocking / 9 advisory
- 2026-08-21 — changes requested — 1 blocking / 9 advisory
- 2026-08-21 — approved — 0 blocking / 2 advisory
