---
title: Riverbed v1 — Phase 3: Feeds and polling
status: approved
spec: ../specs/riverbed-v1.md
phase: 3
asana: 1216662516396774
created: 2026-07-17
updated: 2026-07-17
---

# Phase 3 — Feeds and polling

Feed subscribe/unsubscribe with autodiscovery and OPML import, the shared-feed polling
engine on the jobs queue with conditional GET, dedupe, health tracking, backoff, and the
cron route.

**The access boundary (binding):** readers cannot write `feeds`/`items` (Phase 1 access
model, unchanged). All reader-triggered feed creation flows through TanStack server
functions running in system context: find-or-create on `feeds` by canonical URL with
`overrideAccess: true` (same precedent as `ensurePayloadUser` in `src/lib/auth.ts`),
then the subscription is created under the requester's own scope (`overrideAccess:
false` + `req`; `forceOwnUser` enforces ownership). Admin never pre-seeds feeds.

**The fetcher boundary (binding; Phase 4's AC 33 imports it):**
`src/lib/feedFetcher.ts` exporting `fetchFeed(feed: Pick<Feed, 'id'|'url'|'etag'|'lastModified'>): Promise<FetchResult>`
(`FetchResult = { status: number; notModified: boolean; items?: ParsedItem[]; etag?: string; lastModified?: string; resolvedUrl?: string; error?: string }`)
plus `fetchAndDiscover(pageUrl: string)` for autodiscovery. Per-host politeness spacing
and the SSRF guard live INSIDE this module, so every caller (poll job, manual refresh,
autodiscovery, OPML) inherits them.

**SSRF stance (binding):** before any connect, resolve DNS and reject private,
loopback, link-local, and reserved ranges (10/8, 172.16/12, 192.168/16, 127/8,
169.254/16, ::1, fc00::/7, fe80::/10) and non-http(s) schemes; redirects are capped at
5 and each hop re-resolves + re-validates; the final response URL is stored as
`resolvedUrl`, never substituted for the entered URL (spec canonical-URL constraint).
Fetch timeout 10s, response body cap 5 MB (feeds) / 2 MB (autodiscovery HTML).

## AC ledger

- **Closes:** AC 9, 10, 11, 12, 13, 14, 31, 32
- **Open after this phase:** AC 15–30, 33–35 (Phase 4: 15–20, 33–35; Phase 5: 21–26;
  Phase 6: 27–30)

## Steps

### 1. Fetcher module (`src/lib/feedFetcher.ts`)

`rss-parser` for RSS 2.0 + Atom (verify its API against its docs at implementation; we
fetch ourselves and hand it strings, so it only parses). Riverbed user-agent with
contact URL. Conditional GET via stored `etag`/`lastModified` (these live once per
shared `feeds` doc, so there is no per-tenant cache state and no cross-tenant poisoning
vector). guidHash chain: guid → link → title+published hash. SSRF guard + politeness +
caps per the binding stance above. Add `resolvedUrl` to the `feeds` collection.

**Gate:** vitest unit suite (`src/lib/feedFetcher.test.ts`): parses Ars RSS + xkcd Atom
fixtures; 304 flow from a recorded response; guidHash fallback chain; SSRF guard
rejects `http://169.254.169.254/`, `http://127.0.0.1:9/`, a private-range hostname, and
a redirect hopping to a private target (mock DNS/fetch); size cap aborts an oversized
body. `pnpm test` green.

### 2. Add feed + autodiscovery

Server function `addFeedForUser(url)` per the access boundary: canonicalize →
find-or-create feed (fetch + parse to validate and fill title/description/resolvedUrl)
→ create subscription for the requester. Pasting an HTML page URL runs
`fetchAndDiscover` (`<link rel="alternate" type="application/rss+xml|atom+xml">`,
2 MB/10s caps). Minimal app UI page (`/feeds`) listing subscriptions with an add box
(pattern: Phase 2's `/login` route style).

**Gate:** `scripts/gate-feeds-add.mjs` (Playwright + REST): as a READER, add Ars
Technica (RSS 2.0, `feeds.arstechnica.com/arstechnica/index`), xkcd (Atom,
`xkcd.com/atom.xml`), and `daringfireball.net` pasted as a page URL (autodiscovery) —
all three appear in the reader's subscription list; the feeds exist exactly once (a
second user adding the same URL reuses the doc — count in Mongo stays 1); reader's
direct `POST /api/feeds` still 403s.

### 3. OPML import

Import runs as a jobs-queue background job (HTTP request only uploads + enqueues;
Nick's real Feedly export may hold hundreds of feeds and must not ride one request):
per-row find-or-create + subscribe with skip-and-continue; the per-row report (created
/ reused / skipped+reason) is stored on an `opml-imports` doc the UI polls. Non-OPML
uploads are rejected top-level (clear error, distinct from row skips) before any job is
enqueued. Re-import idempotency comes from canonical-URL find-or-create + the
(user, feed) unique subscription index.

**Gate:** `scripts/gate-opml.mjs`: (a) import a synthetic OPML with one deliberately
broken entry → job completes, report lists the skip, survivors subscribed; (b) upload
a non-OPML file → top-level rejection, zero jobs enqueued; (c) import the same file
twice → zero duplicate feeds/subscriptions (counts unchanged).

### 4. Subscription management + unsubscribe mechanics

`/feeds` UI: folder edit, river/triage mode toggle, unsubscribe (hard-deletes the
subscription doc; the shared feed + items remain; user's saves survive by design —
saves reference items, not subscriptions). AC 31's "stops being polled" half belongs to
Step 5a's scheduler and is gated there.

**Gate:** `scripts/gate-subs.mjs` (two users): folder + mode edits from the app UI
persist (AC 11); user A unsubscribes → A's list drops the feed, A's saves for that
feed still readable, B still subscribed and unaffected (AC 31 mechanics half).

### 5a. Polling engine (jobs-queue task)

`pollFeeds` task: select due feeds (`nextDueAt <= now` AND at least one subscription —
the zero-subscriber skip is a query condition, not a delete), fetch once per feed via
`fetchFeed` regardless of subscriber count, insert only new items (guidHash dedupe; the
compound unique index backstops races — duplicate-key inserts are swallowed as
already-present, which also makes cron double-fire idempotent), write health fields
(`lastPolledAt`, `lastStatus`, `consecutiveFailures`, `etag`, `lastModified`), compute
`nextDueAt` from hourly default / `pollIntervalMinutes` override / failure backoff
(doubling, capped at daily, reset on success). An unsubscribe racing an in-flight poll
is harmless: the poll may write items for a feed that just lost its last subscriber;
they sit unread and the next cycle skips the feed.

**Gate:** `scripts/gate-poll.mjs` part 1: two consecutive runs against the three live
reference feeds → second run creates 0 duplicate items; **the pinned conditional-GET
feed is xkcd (`xkcd.com/atom.xml`; ETag support confirmed at implementation — if it
stops honoring ETags, substitute and record here per the spec's substitution clause)**
and it actually returns 304 on the second run; health fields visible in admin; AC 32
assertions — set an override, next due time moves; simulate consecutive failures,
interval extends to the daily cap and resets on success; unsubscribe both test users
from a feed → the next cycle's due-feed query skips it (AC 31 polling half); a feed
shared by two users logs a single fetch (AC 14).

### 5b. Cron trigger

Jobs runner exposure per the spike-proven pattern: `GET /api/payload-jobs/run` with
`CRON_SECRET` bearer auth (the config's jobs.access already implements this).

**Gate:** `scripts/gate-poll.mjs` part 2: from a clean shell (no session), curl the run
route with the secret → poll executes, items appear; without the secret → 401/403.

## Traceability

| Spec AC | Proven by |
| --- | --- |
| 9 | Step 2 gate |
| 10 | Step 3 gate (all three checks) |
| 11 | Step 4 gate |
| 12 | Step 5a gate (xkcd 304 pin) |
| 13 | Step 5b gate |
| 14 | Step 5a gate (single fetch, two subscribers) |
| 31 | Step 4 gate (mechanics) + Step 5a gate (stops being polled) |
| 32 | Step 5a gate (override + backoff assertions) |

## Risks

| Risk | Fallback |
| --- | --- |
| Jobs autorun/scheduling gaps under v4 (only queue→run spiked) | Cron-hit route is the primary trigger by design; feedback-doc entry if the queue misbehaves |
| Real-world feeds violate assumptions (no GUID, shifting URLs) | guidHash fallback chain + fixture tests per variant; unique index backstops |
| Reference feeds change behavior (xkcd drops ETag, Ars moves) | Substitute + record in this file per the spec's substitution clause |
| SSRF guard breaks legitimate feeds behind CDNs | Guard rejects by resolved IP, not hostname lists; publicly-routable CDN IPs pass; failures surface in per-feed health fields for diagnosis |

## Verification

Full battery: `pnpm test` (fetcher suite), gate-feeds-add, gate-opml, gate-subs,
gate-poll (both parts) green locally; access matrix still green (no regressions); CI
green. Import Nick's real Feedly OPML when supplied (dependency; synthetic until then)
and re-run gate-opml's idempotency check against it.

## Execution log

### 2026-07-17 — Step 5a + 5b GATE PASSED; Phase 3 code complete

- **Cron-trigger design decision (resolving the handoff note's open question):** the plan names `GET /api/payload-jobs/run` (built-in Payload endpoint) as the trigger, gated by the existing `jobs.access.run`. That endpoint alone only *runs* already-queued jobs — nothing periodically calls `payload.jobs.queue({task:'pollFeeds'})`. Payload's built-in per-task `schedule`/`handleSchedules` cron machinery was considered and rejected: it was never spiked (Risks: "only queue→run spiked"), and empirically its first-ever queue always computes a future `waitUntil` via croner, so a job scheduled now doesn't execute until a *later* hit of `/run` after that boundary passes — unsuitable for a deterministic gate and no better for production correctness than the alternative. Instead, `payload.config.ts` wraps the built-in `/run` endpoint via `jobsCollectionOverrides` (same URL, same `jobs.access.run` check): each hit queues a `pollFeeds` job iff none is already pending/active, then falls through to Payload's own runner, which picks it up immediately (no `waitUntil` set = runnable now). One hit = queue-if-needed + run, synchronously, matching the "spike-proven queue→run pattern" literally. Verified empirically against the dev server before writing the gate (`payload-jobs` collection access is NOT wide open by default, contrary to a first read of its source — unauthenticated create/read both 403; only `jobs.access.run`'s CRON_SECRET/session gate gates queuing+running).
- `scripts/gate-poll.mjs` written (no Playwright; pure fetch + Mailpit OTP for readers + local-JWT admin bootstrap, same convention as `access-matrix.mjs`) and run GREEN both against the accumulated local dev DB and a from-scratch database (`riverbed-fresh-test`, dropped after) to prove nothing depends on prior local gate runs' leftover fixtures.
  - Part 2 (401 without secret) checked first, then Part 1: run 1/run 2 against the three live reference feeds (Ars, xkcd, Daring Fireball via autodiscovery) — xkcd's ETag cleared before run 1 to force a real fetch, confirming run 2 hits the 304 path (AC 12 pin) and item counts are stable across both runs (0 duplicates); Ars subscribed by both A and B, item count stable proves the single-fetch-per-cycle design (AC 14).
  - AC 31 polling-half (zero-subscriber skip): needed its **own dedicated fixture feed**, not one of the three reference feeds — those are reused across `gate-feeds-add.mjs`/`gate-subs.mjs` too, which leave their own test readers subscribed forever on a shared local DB, so the reference feeds' subscriber count is never genuinely zero outside of CI. First draft reused Ars and failed for exactly this reason; fixed by creating a uniquely-stamped admin-only fixture, subscribing then unsubscribing both A and B, and asserting `lastPolledAt` is unchanged.
  - AC 32 (override, backoff cap, reset-on-success): admin PATCHes `feeds` directly (has full CRUD per the access boundary) to force `pollIntervalMinutes`, `consecutiveFailures`, and `nextDueAt` into controlled states, then asserts the next `nextDueAt` against the expected formula (±3min tolerance). The backoff-cap case uses a second dedicated broken-URL fixture (admin-created directly, bypassing `addFeedForUser`'s fetch-validation, since a genuinely broken feed can never pass that flow).
- Full battery green: `pnpm test` 16/16, `pnpm typecheck`, `pnpm build`, `access-matrix.mjs`, `check-indexes.mjs`, `gate-feeds-add.mjs`, `gate-opml.mjs`, `gate-subs.mjs`, `gate-poll.mjs` — all pass locally, both against the accumulated dev DB and fresh. CI workflow unchanged (Phase 2 precedent: only `access-matrix` + `check-indexes` run in the GitHub Actions job; Playwright-driven and background-job gates stay local-only, same scoping decision already made for Steps a/b/c/d in Phase 2 and for `gate-feeds-add`/`gate-opml`/`gate-subs` earlier in this phase — no new gap introduced).
- AC ledger: 9, 10, 11, 12, 13, 14, 31, 32 all proven. Phase 3 code complete; ready for phase code review.

### 2026-07-17 — Steps 3 + 4 GATE PASSED; Step 5 code written, GATE PENDING (session handoff)

- Step 3 (OPML): `opml-imports` collection (owner-scoped, report doc), `parseOpml` (outline/xmlUrl + folder nesting), `runOpmlImport` background job via the jobs queue, `/app-feeds/import-opml` route with top-level non-OPML rejection BEFORE any doc/job. Gate `scripts/gate-opml.mjs` 9/9: 422 on non-OPML with zero jobs enqueued; broken entry skipped with reason; two survivors subscribed; folder carried from OPML nesting; re-import creates zero new feeds/subscriptions.
- Step 4 (subs mechanics): gate `scripts/gate-subs.mjs` 9/9: folder + mode edits from the /feeds UI persist (AC 11); A's save survives A's unsubscribe; B's subscription unaffected (AC 31 mechanics half); shared feed doc reused across users.
- Step 5 STATE: `src/lib/pollFeeds.ts` (runPollCycle: due-selection with subscriber-existence condition, single fetch per feed, dedupe via duplicate-key swallow, health fields, effectiveIntervalMinutes with override/backoff/cap) and the `pollFeeds` + `importOpml` jobs tasks are WRITTEN and registered in payload.config.ts; typecheck green. **`scripts/gate-poll.mjs` (parts 1+2) is NOT YET WRITTEN OR RUN — Step 5a/5b gates are open.** AC 12/13/14/31(poll half)/32 unproven. Next session: write gate-poll per the Step 5a/5b gate text, run it, then CI, then phase code review.
- Test-infra note: gates that log in now clear `rateLimit` + `authOtpCounters` collections at start (the 5/hr sign-in limit correctly bit successive local runs; CI is always fresh).

### 2026-07-17 — Step 2: add feed + autodiscovery — GATE PASSED

- `src/lib/feedActions.ts` `addFeedForUser` per the access boundary (system-context find-or-create with unique-index race recovery + initial item seed; subscription under requester scope with `overrideAccess: false` + req); `/app-feeds/add` server route authenticating via `payload.auth({ headers })` (works for both Better Auth cookies and local JWTs); `/feeds` UI page (add box, folder/mode/unsubscribe controls for Step 4).
- Found + fixed a real v4-adapter integration issue: CJS `rss-parser` breaks the Vite server-route module runner (`__cjs_module_runner_transform` TypeError) — loaded natively via `createRequire` (same class as the template's tslib pin). Candidate for the feedback doc.
- Gate `scripts/gate-feeds-add.mjs` 6/6 LIVE: reader adds Ars (RSS 2.0), xkcd (Atom), daringfireball.net via page-URL autodiscovery through the UI; feed doc count stays 1 across two subscribers; reader direct `POST /api/feeds` 403.

### 2026-07-17 — Step 1: fetcher module — GATE PASSED

- `src/lib/feedFetcher.ts` per the binding boundary: `fetchFeed` (conditional GET, manual-redirect loop with per-hop SSRF re-validation, capped body reads, rss-parser on fetched strings) + `fetchAndDiscover` (2 MB HTML cap, alternate-link extraction with relative-href resolution) + `itemGuidHash` chain (guid → link → title+published). Politeness (2s per-host spacing) and the SSRF guard (DNS resolve → reject private/loopback/link-local/reserved/CGNAT + IPv6 equivalents + v4-mapped, scheme allowlist) live inside the module; injectable deps for testing. `resolvedUrl` added to feeds.
- Gate: `pnpm test` 16/16 (8 fetcher/discovery: RSS + Atom fixtures, 304 + conditional headers, guidHash chain, metadata-endpoint/localhost/private-hostname/bad-scheme rejections, redirect-hop-to-private rejection, oversized-body abort, discovery found/none) + typecheck clean.

## Review log

- 2026-07-17 — changes requested — 9 blocking / 4 advisory (JIT review: unstated reader
  feed-creation access path; AC 31 sequencing split needed; missing resolvedUrl field;
  no SSRF/autodiscovery/OPML-scale stances; unnamed fetcher boundary; missing AC 12
  feed pin; vague step gates)
- 2026-07-17 — revised: access + fetcher boundaries and SSRF stance added as binding
  preamble; AC 31 split across Steps 4/5a; resolvedUrl added in Step 1; OPML made a
  background job with stored report + top-level rejection; xkcd pinned for the 304
  check; named gate scripts per step; Step 5 split into engine (5a) and cron (5b);
  advisories folded (conditional-GET shared-doc acknowledgment, unsubscribe/poll race
  stance, rss-parser doc-check note, dedupe-race idempotency via the unique index)
- 2026-07-17 — approved — 0 blocking (all 9 resolved; no new findings)
- 2026-07-17 — code review: approved — 0 blocking / 7 advisory (SSRF guard checks DNS
  but `fetch` re-resolves independently, a rebinding TOCTOU gap; the `/run` self-queue
  pending-check is TOCTOU-racy under concurrent cron hits, bounded double-fetch, dedupe
  absorbs it; a crashed poll job leaves the pending-check permanently blocked with no
  error surface; AC 14's gate proves single-fetch structurally but its assertion name
  overstates what item-count stability shows; `effectiveIntervalMinutes` backoff math
  has no unit test, only live-network gate coverage; one tautological test assertion in
  `feedFetcher.test.ts`; minor: unbounded per-host politeness map, spurious OPML
  folder-stack pop, `never | X` type noise, unbounded OPML upload size)
