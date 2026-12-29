# Pre-PR review: riverbed PR 27, reader performance and River scroll (adversarial)

**Branch:** `perf/reader-10x-and-river-scroll` vs `origin/main` (merge-base `b77962f26d47a250fd144ec7c8bfff8a90800ae9`)
**Reviewed at:** HEAD `4ff6f29a94b3d642076e527685beca4c4a9839c8` ("riverbed PR 27 pre-PR review 2"), no uncommitted changes, 0 untracked files, 44 files total, +4799 / −370
**Reviewed against:** the brief `/Users/nick/.claude/state/review-pass/riverbed-perf-reader-10x-brief.md` (no issue is linked), `CLAUDE.md`, and `.claude/rules/no-test-database.md`. The prior review docs were not used.
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6 (effort not shown to the session), adversarial pass

## What was verified and how

The Mongo attacks ran the real Payload config against a throwaway database on the local dev Mongo (`:27019`, a single node with no replica set). It was dropped afterwards. Requests went through the real route handlers with a real login token. The scroll attacks ran the real `/reader` page in jsdom, on the branch's own render harness.

| Check | Method | Result |
| --- | --- | --- |
| Setup: unit suite on the branch head | `pnpm exec vitest run`, two shards | 141 files, 1887 tests, all pass |
| Setup: typecheck, with the two new repro files in place | `pnpm exec tsc --noEmit` | exit 0 |
| Attack 1: six mark-alls racing each other and 60 single marks | real Mongo | held |
| Attack 2: undo with foreign, malformed, duplicate and upper-case ids | real Mongo | held |
| Attack 3: unread summary against the base implementation | real Mongo, 1300 items, base file read with `git show` | held |
| Attack 4: outbox and Recently Read projections | real Mongo | held |
| Attack 5: new indexes on a database that already has rows | real Mongo, 20,000 existing `item-states` | held |
| Attack 6: subscribe, then read, on one request | real Mongo | stale answer, no caller reaches it (dismissed) |
| Attack 7: OPML import across hosts that converge | real Mongo, local HTTP servers | no duplicates, **broke** on one request per host (issue 1) |
| Attack 8: poll cycle across hosts that converge | real Mongo, local HTTP servers, then a stand-in repro | **broke** (issue 1) |
| Attack 9: spacing under random callers and aborts | real fetcher, virtual clock, 776 requests | held |
| Attack 10: a wheel or a scrollbar moving the list while rows fall due | real page, jsdom | held, up to a documented 10 s bound |
| Attack 11: a finger on the list, and a tap followed by a scrollbar | real page, jsdom | the finger held, **broke** for the scrollbar after a tap (issue 2) |
| Attack 12: rows fall due while the Outbox is open | real page, jsdom | held |
| Not run: browser gates, a real compositor, Postgres, a replica set | outside this pass | no claim made |

**Overall:** The read path, the bulk write, the undo, the indexes and the favicons held against a real database. Two requirements fail on their letter in narrow cases. Two pooled feeds can still hit one host at once when that host is only reached by a redirect or a favicon. Rows can also leave during a scrollbar or keyboard scroll if the list was tapped earlier. Neither returns a wrong result or loses data.

## Confirmed Issues

### 1. Feeds that redirect to one shared host are requested from it at the same time — LOW

- **Location:** `src/lib/pollFeeds.ts:585` and `src/lib/opml.ts:203`, through `src/lib/hostPool.ts:68` and `src/lib/feedFetcher.ts:547`
- **Attribution:** introduced. The base walked feeds one at a time (`for (const feed of due.docs)`, `pollFeeds.ts:311` at `b77962f`). `58df66c` ("Poll and import distinct hosts concurrently, and skip items already stored") added the pool. The same repro run against the base `pollFeeds.ts` and `feedFetcher.ts` passes.
- **Real-world trigger:** an OPML file, or a first poll, with several blogs on their own domains that all redirect to one feed host that takes more than 2 seconds to answer. The favicon lookup reaches the same state when two feed subdomains share one site. LOW because the request starts stay at least 2 seconds apart, background Reddit requests stay 60 seconds apart, and nothing is stored wrongly. Upgrade to MEDIUM if a host is seen to block or throttle Riverbed for concurrent connections.

**Evidence**

```ts
await runPerHost(due.docs, POLL_CONCURRENCY, (feed) => hostKeysOf(feed.url, feed.resolvedUrl), pollOne)
```

```ts
if (!chargedGroups.has(group)) {
  chargedGroups.add(group)
  await politeWait(group, scope, deps)
}
```

**Failure mode:** the pool keys a task on URLs known before the request, so it cannot see the redirect target. `politeWait` spaces the start of each request and does not wait for the previous one to finish. Measured:

- Real import, three redirecting feeds and a host that answers in 3.5 s: 2 requests open at once.
- The same import, two feed subdomains with one slow favicon host (2.7 s): 2 open at once.
- Real poll cycle, three redirecting feeds, 3.5 s: 2 open at once.
- Stand-in poll cycle, six redirecting feeds, 9.5 s: 5 open at once.

**Recommended fix:** let a pooled task take a turn on each host group for the length of one hop. This exact change was applied to scratch copies of the three modules, and the poll repro then passed.

In `src/lib/hostPool.ts`:

```diff
+import { AsyncLocalStorage } from 'node:async_hooks'
+
 import { isRedditUrl } from './redditHostClass'
+
+const pooled = new AsyncLocalStorage<true>()
+const turns = new Map<string, Promise<void>>()
+
+export const takeHostTurn = async (group: string): Promise<() => void> => {
+  if (!pooled.getStore()) return () => {}
+  const previous = turns.get(group)
+  let finish = () => {}
+  const mine = new Promise<void>((resolve) => {
+    finish = resolve
+  })
+  turns.set(group, mine)
+  await previous
+  return () => {
+    finish()
+    if (turns.get(group) === mine) turns.delete(group)
+  }
+}
@@ start
-      await run(item, index)
+      await pooled.run(true, () => run(item, index))
```

In `guardedFetch` (`src/lib/feedFetcher.ts`), import `takeHostTurn` from `./hostPool`. Straight after `const group = hostGroupOf(url.hostname)`, add the line below, then wrap the whole rest of the loop body, from `if (!chargedGroups.has(group))` to the end of the hop, in `try { ... } finally { releaseTurn() }`:

```diff
     const group = hostGroupOf(url.hostname)
+    const releaseTurn = await takeHostTurn(group)
+    try {
       ...the existing hop, unchanged...
+    } finally {
+      releaseTurn()
+    }
```

**Remediation brief**

- **Design intent:** one worker pool serves the poll cycle and the OPML import. Different hosts overlap, one host never does, and all Reddit hosts count as one. `politeWait` owns the gap between request starts. The new turn owns "the previous request has finished". A task holds one turn at a time and releases it before the next hop, so two tasks cannot deadlock.
- **Full surface:** `src/lib/hostPool.ts:54-92` (the pool), `src/lib/feedFetcher.ts:547` (the hop loop), `src/lib/pollFeeds.ts:585` and `src/lib/opml.ts:203` (the two callers, no change needed). The import's favicon and discovery requests also go through `guardedFetch`, so the same change covers them. Update the comments this makes false, or that are false already: `hostPool.ts:5-17` and `src/lib/pollFeedsConcurrency.test.ts:11` still call `politeWait` check-then-act, but it now reserves its slot before it sleeps.
- **Must preserve:** a request made outside the pool never waits for a turn. Opening or saving an article must not queue behind a slow background fetch, which is why `takeHostTurn` returns at once with no pool context. Also keep the slot reservation and abort release in `politeWait`, the once-per-call Reddit charge, and the per-hop teardown. Suites: `feedFetcherRedditBudget.test.ts`, `pollFeedsConcurrency.test.ts`, `opmlImportConcurrency.test.ts`, `boundedExtraction.test.ts`.
- **If the fix itself fails:** the release sits in a `finally`, so a throw, a redirect and an early return all free the turn. A hop that hangs is ended by its own request timeout (10 s, or 3 s for a favicon), so a waiting task is delayed and never stuck.
- **Do not touch:** the folder promise cache and the one-request-per-entry rule in `opml.ts`. Both held in attack 7.
- **Proof:** fails now, and must pass after:
  `pnpm exec vitest run --config docs/reviews/perf/reader-10x-and-river-scroll/repro/vitest.config.mjs --root . one-host-overlap`

### 2. After a tap on the list, rows leave while a scrollbar or a key is scrolling it — LOW

- **Location:** `src/app/_frontend/readerRetirement.ts:450` (`touchOwned`), fed by `src/app/_frontend/reader.tsx:4380`
- **Attribution:** pre-existing, untouched on this path. The base had no scroll pause at all (`SCROLL_PAUSE` appears 0 times in the base `readerRetirement.ts`), so it removed rows during any scroll. `d627320` ("Keep visible rows mounted when a retirement burst leaves the river") added the pause, and this path is a gap in it. It counts here because requirement 3 of the brief says nothing is removed while a scroll is in progress.
- **Real-world trigger:** a laptop with a touchscreen. The reader taps the list, and later drags the scrollbar or holds Page Down for a few seconds as rows reach the end of their 30-second dwell. A trackpad or a wheel is not affected, because a `wheel` event ends the touch's ownership. LOW because it needs that mix of inputs, and the position was compensated correctly in the run. Not measured: what a real scrollbar thumb does when `scrollTop` changes during the drag.

**Evidence**

```ts
if (event.kind === 'touch') return { ...NO_SCROLL_ACTIVITY, touchOwned: true }
```

```ts
if (activity.touchOwned) return activity
```

**Failure mode:** one touch makes every later `scroll` event count as touch momentum until a `wheel` arrives, however long ago the touch was. In the repro the list scrolls for about 5 seconds without a wheel event. With an earlier tap, nine rows leave 1,872 ms into the scroll and the list jumps back. Without the tap, the same scroll removes nothing.

**Recommended fix:** let a touch own only the unbroken run of scroll events that follows it. This change was applied to a scratch copy. The existing `readerRetirement.test.ts` cases passed with a time added to their two touch events, and both cases of the page repro passed.

In `src/app/_frontend/readerRetirement.ts`:

```diff
-  | { kind: 'touch' }
+  | { kind: 'touch'; at: number }
@@ applyScrollActivity
-  if (event.kind === 'touch') return { ...NO_SCROLL_ACTIVITY, touchOwned: true }
+  if (event.kind === 'touch') return { ...NO_SCROLL_ACTIVITY, touchOwned: true, lastAt: event.at }
@@
-    if (activity.touchOwned) return activity
+    if (activity.touchOwned) {
+      const isMomentum = activity.lastAt !== null && event.at - activity.lastAt < SCROLL_PAUSE_IDLE_MS
+      if (isMomentum) return { ...activity, lastAt: event.at }
+    }
@@
-  const continues = activity.lastAt !== null && event.at - activity.lastAt < SCROLL_PAUSE_IDLE_MS
+  const continues =
+    activity.startedAt !== null && activity.lastAt !== null && event.at - activity.lastAt < SCROLL_PAUSE_IDLE_MS
```

In `src/app/_frontend/reader.tsx:4380`:

```diff
-      scrollActivityRef.current = applyScrollActivity(scrollActivityRef.current, { kind: 'touch' })
+      scrollActivityRef.current = applyScrollActivity(scrollActivityRef.current, { kind: 'touch', at: performance.now() })
```

**Remediation brief**

- **Design intent:** two pauses protect the scroll correction. The touch pause covers a finger on the glass. The scroll pause covers a wheel, a trackpad or a scrollbar. Touch momentum after the lift is left out of the scroll pause on purpose, because a device measurement showed a pass in that window lands exactly. A pause delays a pass and never drops it.
- **Full surface:** `readerRetirement.ts:408` (the `touchOwned` doc line, which should say ownership ends at the first gap), `:432`, `:437`, `:450` and the `continues` line below it; `reader.tsx:4380`, the only place that sends a touch event; `readerRetirement.test.ts:351` and `:355`, which build touch events with no time. `/demo` does not import this module.
- **Must preserve:** momentum straight after a touch still pauses nothing (test 10), a wheel still takes the list back (test 11), and an own write still excuses one event (tests 7 to 9). The `startedAt !== null` clause is needed: without it, a wheel within 150 ms of a touch continues a burst that has no start, and the pause reads as zero.
- **If the fix itself fails:** a main-thread stall over 150 ms during momentum would count the rest of that momentum as a scroll. The pass then waits until the list stops, within the existing 10-second bound, so rows still leave.
- **Do not touch:** `SCROLL_PAUSE_MAX_MS` and `TOUCH_PAUSE_MAX_MS`. See the bounded wheel line below.
- **Proof:** the "after an earlier tap" case fails now, and both cases must pass after:
  `pnpm exec vitest run --config docs/reviews/perf/reader-10x-and-river-scroll/repro/vitest.config.mjs --root . tap-then-scrollbar`

## Reviewed and Dismissed

- held: six mark-alls raced each other and 60 single marks. No duplicate `(user, item)` row, no failed request, and 0 unread afterwards. Only the 10 marks on a feed the reader does not follow were refused. Bulk rows store the same types as single rows. They lack Payload's own `createdBy` and `updatedBy`, which no code in `src/` or `scripts/` reads for this collection.
- held: undo was sent 572 marked ids plus a duplicate, an upper-case copy, two malformed ids and every item of a feed the reader does not follow. It restored exactly 572 and wrote no row for the foreign items.
- held: the unread summary matched the base implementation for All, a feed, a folder, an unknown folder and an unsubscribed feed, before and after 300 marks, with missing dates, null dates and floors in the data. The scoped first-paint list matched the base scoped list whenever one was returned. The cursor of an empty scope is the current time, so it was left out of the comparison.
- held: the outbox returned the favicon URL for the feed that has one and null for the feed that has none. Recently Read returned 100 rows with their feed titles.
- held: booting the branch on a database with 20,000 `item-states` and only the old unique indexes built both new compound indexes and kept the unique ones. Build time on production-sized data was not measured.
- held: the import created no duplicate feed, subscription, item, folder or domain, including one feed reached by its page and its direct address at once, and one folder name used on several hosts. A feed listed in two folders ended in the last one, as on the base.
- held: 776 requests from random background and interactive callers, some aborted while waiting, never started less than 2,000 ms apart on one host. Background Reddit requests never started less than 60,000 ms apart.
- held: no row left during a 5-second scrollbar scroll with no earlier tap. During a wheel that never stopped, rows left after 9,984 ms. That is the documented 10-second bound (`readerRetirement.ts:397`), which exists so that rows still leave for someone who never stops scrolling. The brief states no bound, so Nick decides if the requirement is meant to be absolute.
- held: no row left while a finger rested on the list for 8 seconds past the dwell, and the rows left just after the lift.
- held: with 17 rows falling due while the Outbox was open, the list came back at the saved place, then removed them with the same first visible row in the same position.
- cleared: `src/access/subscribed.ts:39-43`, a subscription created after a read on the same request leaves that request's cached feed list stale. It ran as described, but no route, job or hook reads through this access before it writes a subscription on the same request.
- cleared: `src/app/_frontend/reader.tsx`, a scope switch re-running the loader. The route has no `loaderDeps` and sets `shouldReload: false`, and `readerRouteLoad.test.tsx` drives the real router through a missing answer and a dropped request. That file passed in the suite run.
- not run: the Postgres fallback in `bulkItemStates.ts` and `unreadSummary.ts`, and transactions on a replica set. The local Mongo is a single node, and no local Postgres belongs to this project.

## Verdict

Two proved breaks, both LOW: issue 1 (introduced) and issue 2 (a gap in the new scroll pause). No break is MEDIUM or higher, so nothing in this pass blocks the merge. Both are follow-ups.

## Who reviewed
Nick approved Claude for the review, the re-check and this pass on 2026-12-28, because Gemini 4 Neon was out of usage and Codex is not allowed on this repo. Gemini and Claude both wrote code on this branch, so the Claude part had no reviewer from another family. Each pass ran in a fresh session.
