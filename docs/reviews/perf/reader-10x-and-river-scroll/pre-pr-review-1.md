# Pre-PR review: riverbed PR 27, reader performance and River scroll

**Branch:** `perf/reader-10x-and-river-scroll` vs `origin/main` (merge-base `38903d7a5d00eec1fbfa89a1355bc140e0ccbecf`, "Merge pull request #41 from nick-vogel/riverbed-40-unrun-gates")
**Reviewed at:** HEAD `d906f16927a05b408e83f84d75428681949dc034` ("Name the mark route through its shared constant in the retirement test"), no uncommitted changes, 0 untracked files, 35 files total, +3461 / −342
**Reviewed against:** the brief for PR 27 (`~/.claude/state/review-pass/riverbed-perf-reader-10x-brief.md`, requirements 1 to 7) and `CLAUDE.md`. No issue is linked. Run with `--fresh`.
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6 (`claude-opus-5-6`), 3 finder agents, 1 test-audit agent, and a verify pass

## What was verified and how

"Scratch Mongo" is a throwaway database on the already running local Mongo 7.0.37, created for this review and dropped after it. It held 3 users, 4 feeds and 240 items.

| Check | Method | Result |
| --- | --- | --- |
| Typecheck, lint | `npx tsc --noEmit`, `npx eslint .` | Both pass |
| Unit suite | `npx vitest run`, three shards | 141 files, 1862 tests, all pass |
| Requirement 1, same answers | The real `computeUnreadSummary`, Outbox and Recently Read handlers at base and at HEAD on the same scratch Mongo data: 3 users, All plus 6 scopes each | Identical, except that Outbox favicons are now present (requirement 5) |
| Requirement 1, first paint | Read, plus the branch's stand-in tests. `getReaderBootstrapFn` was not run on Mongo | No defect found |
| Requirement 2, rows written | Mark-all and undo at base and at HEAD on scratch Mongo | Same ids marked, same counts restored, same user, item and read state per row. HEAD rows lack two author fields (finding 10) |
| Requirement 2, races | 15 rounds of 3 simultaneous bulk writes plus 10 single marks over 100 items, scratch Mongo | No row lost or duplicated |
| Requirement 2, undo access | Undo with an unreadable item id and a malformed one | Neither is written |
| Requirement 3, feed switch | `repro/feed-switch-offset.repro.test.tsx` at HEAD and base | Fails at both (finding 1) |
| Requirement 4, Reddit budget | `repro/reddit-interactive-wait.repro.test.ts` at HEAD and base | Passes at base, fails at HEAD (finding 2) |
| Requirement 4, one request per host | `repro/import-shared-site.repro.test.ts` | Fails (finding 6) |
| Requirement 6 | Real route options in the real router | A scope switch never runs the loader. `retirementTrace` is dropped (finding 8) |
| Requirement 7 | HEAD connected to a database already holding rows without the indexes | Both indexes built. Both are non-unique, so existing rows cannot make the build fail |
| New tests against base | 13 test files at `38903d7a`, missing modules stubbed | 77 of 135 red, 58 green, of which 38 predate the branch. No removal test and no copy test |
| Mutants | 141 valid mutants in a scratch worktree | 93 killed by the 13 files, 48 survived. The ones that matter are findings 3 and 4 |
| Candidate fixes for 1 and 2 | Applied in a scratch copy: typecheck, repros and the full suite | Their repros pass and typecheck passes. Two existing tests need their own host name (finding 2, Must preserve) |
| CI | PR 27 checks at `d906f169` | Every job was SKIPPED because the PR is a draft, so CI has not checked this commit |
| Not run | Any `scripts/gate-*.mjs`, a browser, a device, a production build | They need a server this review did not start. Requirement 3 on a real desktop and phone was proved by Nick on staging |

**Overall:** The data side holds. Base and HEAD give the same answers on a real database, and the bulk write survives races. Two behaviours fail the brief: a feed switch keeps the old scroll position when the feed already has rows in the river, and opening or saving a Reddit article can now wait up to about 62 seconds behind the poller. Fix findings 1 to 4 before the PR leaves draft.

## Approach decisions

- **Scope switch in the reader list:** remount `ReaderVirtualList` per scope with a React `key`, and let the saved offset be consumed once at mount. It extends commit `befd193` ("Scope saved virtualizer scroll offset so feed switches start at top").
- **Per-host spacing:** keep the reservation that this branch introduced, but record every slot rather than only the latest, so an interactive caller takes the first free gap and an abandoned slot is released.
- **Stand-ins read the query:** extend `src/lib/__fixtures__/payloadStandIn.ts`, which already throws on operators it does not model, rather than writing per-file fakes.
- **Clearing the saved offset (remediation, replaces "consumed once at mount" above):** the page clears it in an effect keyed on `listScopeKey`, because a scope with no rows mounts no list that could clear it. The scope tag on the offset stays: it covers a feed picked from the Outbox, where the list renders before that effect runs.
- **Poll double (remediation):** `pollFeedsConcurrency.test.ts` evaluates its `where` through the exported `matchesWhere` of `payloadStandIn.ts`, rather than checking clauses by hand.

## Confirmed Issues

### 1. A feed switch keeps the old scroll position when the feed already has rows in the river — MEDIUM
- **Location:** `src/app/_frontend/ReaderVirtualList.tsx:68`, mounted at `src/app/_frontend/reader.tsx:6361`
- **Attribution:** pre-existing, untouched. The repro fails the same way at base. It blocks because requirement 3 says "A feed switch starts at the top", and commit `befd193` claims it.
- **Real-world trigger:** scroll down in All, then click a feed whose articles are already in the river. Feed to All, and All to a folder, do the same.

**Evidence**
```tsx
initialOffset: () => (savedOffsetRef.current.scope === scopeKey ? savedOffsetRef.current.offset : 0),
```
**Failure mode** — `initialOffset` is read only when the list mounts. `visibleItems` filters the old items to the new scope at once, so the list stays mounted whenever any of them match, and it keeps its `scrollTop`. Executed: 15 rows down in All, then Feed 2, gives `scrollTop` 1560 instead of 0. The newest unread articles sit above the fold. The existing test passes because its river holds no Feed 2 item, so the list empties and unmounts.

**Recommended fix** — both lines are needed. The key alone reopens Feed 2 at its old offset after Feed 2, All, Feed 2.
```diff
--- a/src/app/_frontend/reader.tsx
         <ReaderVirtualList
+          key={listScopeKey}
           virtualizerRef={virtualizerRef}
--- a/src/app/_frontend/ReaderVirtualList.tsx
     virtualizerRef.current = virtualizer
+    savedOffsetRef.current = { scope: scopeKey, offset: 0 }
     return () => {
```
**Remediation brief**
- **Design intent:** the page owns `savedOffsetRef` because the list does not outlive a view swap. An offset is valid only for the scope it was saved in, and only for the next mount. On a keyed remount the new list renders before the old one's cleanup saves, so the saved value has to be cleared once the new list has mounted.
- **Full surface:** `src/app/_frontend/reader.tsx:6361`, `src/app/_frontend/ReaderVirtualList.tsx:68` and its layout effect at line 80, and the test at `src/app/_frontend/readerRetirementRender.test.tsx:362`. `/demo` has its own virtualizer and is not part of this.
- **Must preserve:** Outbox and back returns to the row the reader left, and a retirement burst keeps visible rows mounted. Both are pinned in `readerRetirementRender.test.tsx`.
- **Do not touch:** setting `scrollOffset` before `flushSync` in `unreadListHooks`, see the dismissals.
- **Proof:** `npx vitest run --config docs/reviews/perf/reader-10x-and-river-scroll/repro/vitest.config.mjs feed-switch` (3 of 4 fail now, 4 pass with the fix). Add to the real suite: All to feed, feed to All, and All to a folder, with a river holding both feeds. The folder case also covers `listScopeKey`, whose folder half no test reaches.

### 2. Opening or saving a Reddit article can wait about 62 seconds behind the poll cycle — MEDIUM
- **Location:** `src/lib/feedFetcher.ts:417-429`
- **Attribution:** introduced by `b075cb1` ("Polish reader SSR layout effect, unread summary parallelism, and politeWait slot reservation"). The repro passes at base.
- **Real-world trigger:** a poll cycle with two or more Reddit feeds is running, and the user opens or saves an article hosted on reddit.com. While the Reddit feeds run in series, a future slot is reserved almost all the time.

**Evidence**
```ts
const last = lastFetchPerHost.get(group) ?? 0
const scheduled = Math.max(now, last + spacingFor(group, scope))
lastFetchPerHost.set(group, scheduled)
```
**Failure mode** — the map used to hold the last request sent. It now holds the last slot reserved, up to 60 seconds in the future, and an interactive caller adds its 2 seconds to that. Executed: a user request arriving 5 seconds in goes out at 62 seconds, where base sends it at once.
- **Opening** has no overall time limit, so the request hangs for that wait.
- **Saving** has a 5-second budget, so the article body is missed and has to be picked up later.
- **The module's own rule** at `feedFetcher.ts:66-69` is broken: "a user action must never sit behind a minute-long politeness sleep".
- **Second effect, same cause:** a caller that gives up while waiting keeps its slot. With five abandoned waiters, the next caller to that host goes out at 12 seconds instead of 2.

**Recommended fix** — tested in a scratch copy.
```diff
-const lastFetchPerHost = new Map<string, number>()
+const slotsPerHost = new Map<string, number[]>()
```
```ts
const liveSlots = (group: string, now: number): number[] => {
  const live = (slotsPerHost.get(group) ?? [0]).filter((at) => at > now - REDDIT_SPACING_MS)
  slotsPerHost.set(group, live)
  return live
}

const firstGap = (slots: number[], from: number): number =>
  [...slots]
    .sort((a, b) => a - b)
    .reduce((at, slot) => (Math.abs(slot - at) < PER_HOST_SPACING_MS ? slot + PER_HOST_SPACING_MS : at), from)

const releaseSlot = (group: string, at: number): void => {
  const slots = slotsPerHost.get(group) ?? []
  const index = slots.indexOf(at)
  if (index !== -1) slots.splice(index, 1)
}

const stampGroup = (group: string, deps: FetchDeps): void => {
  const now = deps.now()
  liveSlots(group, now).push(now)
}

const politeWait = async (group: string, scope: FetchScope, deps: FetchDeps): Promise<void> => {
  if (deps.signal?.aborted) return
  const now = deps.now()
  const slots = liveSlots(group, now)
  const spacing = spacingFor(group, scope)
  const at = spacing === PER_HOST_SPACING_MS ? firstGap(slots, now) : Math.max(now, Math.max(...slots) + spacing)
  slots.push(at)
  if (at === now) return
  const release = () => releaseSlot(group, at)
  deps.signal?.addEventListener('abort', release, { once: true })
  try {
    await deps.sleep(at - now)
  } finally {
    deps.signal?.removeEventListener('abort', release)
  }
}
```
**Remediation brief**
- **Design intent:** every request to a host group is at least 2 seconds from every other one. Background Reddit requests are at least 60 seconds after the latest slot in the group. An interactive caller waits only for the 2-second floor. A slot is reserved before the sleep, so two callers never pick the same instant.
- **Full surface:** `src/lib/feedFetcher.ts:384` and `:401-429` (the map, `stampGroup`, `politeWait` and the comments above them, which describe a single "last" value), and the timing claims at `src/lib/boundedExtraction.ts:9-14`. The only callers are inside `guardedFetch`.
- **Must preserve:** `src/lib/feedFetcherRedditBudget.test.ts` in full. A background slot already reserved stays where it is when an interactive request slips in before it, which is base's behaviour. The `?? [0]` default is what makes a cold host wait under a test clock that starts at 0.
- **Tests that change:** `src/lib/boundedExtraction.test.ts:119` and `:362` run a clock fixed at 0 against `example.com`, which earlier tests in that file already used with the real clock. Give each its own host, `slow-sleep.example` and `polite.example`. Both then pass.
- **If the fix itself fails:** a caller aborted before `politeWait` starts reserves nothing, and `guardedFetch` still throws its abort error on the check that follows.
- **Do not touch:** `runPerHost`. It is still what keeps two whole feed fetches on one host from overlapping.
- **Proof:** `npx vitest run --config docs/reviews/perf/reader-10x-and-river-scroll/repro/vitest.config.mjs reddit-interactive` (2 fail now, both pass with the fix). Move both cases into `feedFetcherRedditBudget.test.ts`.

### 3. Three of the new test doubles answer without reading the query — MEDIUM
- **Location:** `src/app/app-items.mark-all.test.ts:51-56`, `src/lib/unreadSummaryAggregation.test.ts:181-226`, `src/lib/pollFeedsConcurrency.test.ts:53-60`
- **Attribution:** introduced
- **Real-world trigger:** someone edits one of these queries, the wrong rows are marked or hidden, and the suite stays green.

**Evidence**
```ts
const asked = where.id?.in
return { docs: readable.filter((r) => !asked || asked.includes(r)).map((r) => ({ id: r })) }
```
**Failure mode** — executed: replacing the mark-all item query with `where: {}`, which would mark every readable item whatever the scope, passes all 6 tests in that file. The direct `item-states` read has one test, whose fake returns the same rows for any filter and then asserts the filter's literal shape. Every other "on Mongo" test uses a stand-in with no `item-states` model, so it takes the fallback and not the path production runs. The repo rule `.claude/rules/no-test-database.md` forbids an evaluator that silently accepts what it does not model.

**Recommended fix**
- Give `payloadStandIn` an `item-states` model with `find(filter, projection).lean()` evaluated by `matchesMongo`, and model `$ne` and `$exists` there.
- Seed a row with `readAt: null` and a second user with a subscription, a folder and a read state. Assert the summary, then delete the shape-only test.
- Drive the mark-all route test from `payloadStandIn` with a read item, an item below the history floor and a second feed. Cover feed scope and folder scope.
- In `pollFeedsConcurrency.test.ts`, throw on any clause the double does not read.

**Remediation brief**
- **Design intent:** the unit suite has no database, so documents go in, the code's own query is evaluated against them, and the assertion is on the rows that come out.
- **Full surface:** the three locations above and `src/lib/__fixtures__/payloadStandIn.ts` (the `db` block and `matchesMongo`). `src/functions/readerBootstrap.functions.test.ts` shares the fixture and will start taking the production path.
- **Must preserve:** the undo tests in `app-items.mark-all.test.ts`, which do fail when the authorization is removed.
- **Do not touch:** the tests that are green at base only because they state preserved behaviour, listed under Test quality.
- **Proof:** set the `items` query's `where` in `src/app/app-items.mark-all.ts` to `{}` and run `npx vitest run src/app/app-items.mark-all.test.ts`. It passes now and must fail afterwards. Restore the line.

### 4. The rules that keep the reader's seed and the Reddit clock right have no test, and one test pins the opposite of the app — MEDIUM
- **Location:** `src/app/_frontend/readerRouteLoad.test.tsx:47-91`, `src/lib/feedFetcherRedditBudget.test.ts:179`
- **Attribution:** introduced
- **Real-world trigger:** a later edit drops one of these lines and nothing goes red.

**Evidence**
```tsx
// The router parses a bare number as a number, which is no feed id.
['/reader?feed=12', { feed: null, folder: null }],
```
**Failure mode**
- **Route options:** deleting both `gcTime: 0` and `shouldReload: false` leaves all 16 tests in the two reader test files green. The audit found that without `shouldReload`, navigating to the same URL runs the loader again, and that without `gcTime`, leaving and returning on another scope reuses the old seed.
- **Wrong parser:** the test router uses TanStack's default search parser. The app sets `parseSearch: payloadParseSearch` in `src/router.tsx`, and with it `/reader?feed=12` seeds `feed: '12'`. Executed in `repro/route-seed.repro.test.ts`.
- **Reddit clock:** replacing the `Math.max` in `stampGroup` with `deps.now()` leaves all 56 `feedFetcher` tests green. A late redirect hop can then roll back a queued caller's slot.

**Recommended fix**
- Pass `parseSearch: payloadParseSearch` and `stringifySearch: payloadStringifySearch` to the test router, and expect `{ feed: '12', folder: null }`.
- Add a test that navigates to the identical URL and expects one seed call.
- Add a test that leaves for another route, returns on a new feed, and expects the new scope's seed.
- Add a fetcher test: start a Reddit redirect chain, queue a second background caller during it, let the late hop stamp, then start a third. Expect 60 seconds between the second and third.

**Remediation brief**
- **Design intent:** the seed is the first paint only. It is loaded once per page load and never outlives its scope.
- **Full surface:** the two test files. No production change.
- **Must preserve:** the two "keeps the reader on screen" cases, which fail when `loaderDeps` comes back.
- **Do not touch:** the route options themselves, which are right.
- **Proof:** delete `gcTime: 0` and `shouldReload: false` from `src/app/_frontend/reader.tsx`, run `npx vitest run src/app/_frontend/readerRouteLoad.test.tsx`, see it fail, and restore them. If finding 2 lands first, mutate its `stampGroup` instead by deleting the `push`.

### 5. The read-history query cannot be answered from its new index — LOW
- **Location:** `src/lib/unreadSummary.ts:260`, claim at `:231-234`
- **Attribution:** introduced
- **Real-world trigger:** every reader load, for a user with a long read history.

**Evidence**
```ts
.find({ user: userId, readAt: { $exists: true, $ne: null } }, { item: 1, _id: 0 })
```
**Failure mode** — `explain` on Mongo 7.0.37 with 100 read rows shows a FETCH of all 100 documents. With `readAt: { $ne: null }` alone, the read is covered and fetches 0. Answers are the same either way. The time this costs was not measured.

**Recommended fix**
```diff
-      .find({ user: userId, readAt: { $exists: true, $ne: null } }, { item: 1, _id: 0 })
+      .find({ user: userId, readAt: { $ne: null } }, { item: 1, _id: 0 })
```
**Remediation brief**
- **Design intent:** return the item ids of rows whose `readAt` is set, from `{ user, readAt, item }` alone.
- **Full surface:** that line, and the filter literal in `unreadSummaryAggregation.test.ts:220` until finding 3 deletes it.
- **Must preserve:** a row with `readAt: null` stays unread. `$ne: null` excludes both null and missing.
- **Do not touch:** the Local API fallback's `exists: true`, which the adapter translates itself.
- **Proof:** in `mongosh` on a lane database, run `db.getCollection('item-states').find({ user: <an ObjectId from that database>, readAt: { $ne: null } }, { item: 1, _id: 0 }).explain('executionStats')` and read `totalDocsExamined: 0`.

### 6. An OPML import can have two requests in flight to one shared site — LOW
- **Location:** `src/lib/opml.ts:206`, `src/lib/hostPool.ts:14-17`
- **Attribution:** introduced. Base imported one entry at a time.
- **Real-world trigger:** two entries on different feed hosts whose sites share one host, when that host takes more than 2 seconds to answer.

**Evidence**
```ts
(entry) => hostKeysOf(entry.url),
```
**Failure mode** — the key covers the entry's own URL only. The add also fetches the site's favicon and home page. Executed with the real pool and fetcher: 2 requests to the shared host in flight at once. Their starts are still 2 seconds apart, so the harm is small, but requirement 4 says "never two requests to one host at once". Two entries on one domain can also both resolve its favicon before either stores it.

**Recommended fix** — run favicon resolution one at a time per registrable domain, with a module-level map of in-flight promises in `resolveFeedFavicon`. This was not tried. The alternative is to accept it and name the case in the "WHAT IT CANNOT SEE" note.

**Remediation brief**
- **Design intent:** one domain, one favicon fetch. The second feed links the record the first one stored.
- **Full surface:** `src/lib/faviconResolver.ts` (`resolveFeedFavicon`), and the note at `src/lib/hostPool.ts:14-17`.
- **Must preserve:** `resolveFeedFavicon` never throws, and a failed resolution must not block the next feed on that domain.
- **Do not touch:** the unique-index recovery after the domain create.
- **Proof:** `npx vitest run --config docs/reviews/perf/reader-10x-and-river-scroll/repro/vitest.config.mjs import-shared`. It calls the fetcher directly, so a fix in `resolveFeedFavicon` needs its own test through that function.

### 7. Mark-all claims an item another request had just read, so undo makes it unread — LOW
- **Location:** `src/lib/bulkItemStates.ts:97-110`
- **Attribution:** pre-existing, untouched. The single-item path also overwrote an existing row.
- **Real-world trigger:** a scroll-past mark lands between mark-all's read of the unread list and its write, and the user then presses Undo.

**Evidence**
```ts
filter: key,
update: { $set: { readAt: action === 'read' ? stamp : null, updatedAt: stamp }, ...
```
**Failure mode** — executed on scratch Mongo: a row already read is stamped again and returned in the marked ids, so undo clears it. Requirement 2 says undo restores exactly what mark-all changed.

**Recommended fix** — for `read`, filter on `{ ...key, readAt: null }`. A row that is already read then collides on the unique index and is left out of the result. Retry a collision once with the same filter before deciding it is read, because another request may have just created the row unread. This was not tried.

**Remediation brief**
- **Design intent:** `markedIds` names the rows this call turned from unread to read.
- **Full surface:** `bulkUpsert` in `src/lib/bulkItemStates.ts`, and the collision tests in `bulkItemStates.test.ts`, which expect a collided id to be reported as done.
- **Must preserve:** `unread` keeps its unconditional filter, and a genuine write failure is still logged and left out.
- **Do not touch:** the fallback through `applyOne`.
- **Proof:** a `bulkItemStates.test.ts` case whose model holds an already-read row, expecting its id to be absent and its `readAt` unchanged.

### 8. `retirementTrace` leaves the URL as soon as the reader mounts — LOW
- **Location:** `src/app/_frontend/reader.tsx`, the URL sync effect at line 2663
- **Attribution:** pre-existing, untouched. Requirement 6 says it stays.
- **Real-world trigger:** open `/reader?retirementTrace=1` on a phone.

**Evidence**
```tsx
const search = selectedFeed ? { feed: selectedFeed } : selectedFolder ? { folder: selectedFolder } : {}
void navigate({ search, replace: true })
```
**Failure mode** — the new search object leaves the flag out. Executed with the real route options and the app's parser: `?feed=12&retirementTrace=1` becomes `?feed=12`. `sessionStorage` keeps the trace on, so only a browser that blocks storage loses it.

**Recommended fix**
```diff
-    const search = selectedFeed ? { feed: selectedFeed } : selectedFolder ? { folder: selectedFolder } : {}
-    void navigate({ search, replace: true })
+    const scope = selectedFeed ? { feed: selectedFeed } : selectedFolder ? { folder: selectedFolder } : {}
+    void navigate({ search: (prev) => ({ ...scope, retirementTrace: prev.retirementTrace }), replace: true })
```
**Remediation brief**
- **Design intent:** the URL carries the scope, plus the trace flag when the page was opened with it.
- **Full surface:** that effect. It is the only `navigate` that writes the reader's search.
- **Must preserve:** switching from a feed to All still removes `feed`. An absent flag must not appear in the URL as an empty key.
- **Do not touch:** `validateSearch`.
- **Proof:** the `finding 8` case in `repro/route-seed.repro.test.ts` shows the loss for the shape used today. It calls `navigate` itself, so after the fix assert on the reader's own effect instead.

### 9. After one tap, a scrollbar drag or a keyboard scroll no longer holds back removals — LOW
- **Location:** `src/app/_frontend/readerRetirement.ts:450`
- **Attribution:** introduced. Base had no scroll pause.
- **Real-world trigger:** a touchscreen laptop. Tap the list, then drag the scrollbar or press Page Down.

**Evidence**
```ts
if (activity.touchOwned) return activity
```
**Failure mode** — only a `wheel` event takes ownership back from touch. Executed on the pure function: 20 scroll events give a 150 ms pause with no earlier touch, and 0 after one tap. A pass can then move the list during the drag, which requirement 3 rules out. The visible effect was not checked on a device.

**Recommended fix** — also end touch ownership on a `pointerdown` whose `pointerType` is not `touch`, and on a `keydown`, both passive listeners on the list. This was not tried.

**Remediation brief**
- **Design intent:** scroll events after a lift are touch momentum and are ignored on purpose. Any other input means the movement is no longer momentum.
- **Full surface:** `applyScrollActivity` and `ScrollActivityEvent` in `readerRetirement.ts`, the listener effect in `reader.tsx` around line 4381, and its `detach`.
- **Must preserve:** phone momentum must not delay a pass, which `readerRetirement.test.ts` pins. Listeners stay passive.
- **Do not touch:** the 10-second limit, see the dismissals.
- **Proof:** a `readerRetirement.test.ts` case: touch, then a non-touch pointer, then scroll events, expecting a pause above 0.

### 10. Rows written in bulk lack the author fields that the single-item path stores — LOW
- **Location:** `src/lib/bulkItemStates.ts:97-110`, claim at `src/app/app-items.mark-all.ts:14-17`
- **Attribution:** introduced
- **Real-world trigger:** every mark-all.

**Evidence** — the same mark-all on scratch Mongo stored these keys: `_id,createdAt,createdBy,item,readAt,updatedAt,updatedBy,user` at base, and `_id,createdAt,item,readAt,updatedAt,user` at HEAD.

**Failure mode** — Payload v4 stamps `createdBy` and `updatedBy`, and a bulk write skips that. No code in `src` or `scripts` reads them on this collection, and `user` already names the owner, so nothing breaks today. The comment that the rows "match" is wrong.

**Recommended fix** — correct the comment to say the two author fields are left out and why that is fine. Writing them is the alternative.

**Remediation brief**
- **Design intent:** `user` is the ownership field. The author fields are Payload's audit stamps.
- **Full surface:** the comments at `src/app/app-items.mark-all.ts:14-17` and the header of `src/lib/bulkItemStates.ts`.
- **Must preserve:** the row's other keys and their BSON types, which match base.
- **Do not touch:** the upsert's `$setOnInsert`, unless Nick asks for the fields.
- **Proof:** read the corrected comments against the evidence above.

### 11. Comment hygiene — LOW (aggregated)
- `src/lib/hostPool.ts:5-12` — "`politeWait` ... is check-then-act ... wake at the same instant and fire together" → it reserves a slot before sleeping, and the pool exists so whole fetches on one host do not overlap
- `src/lib/pollFeedsConcurrency.test.ts:10-11` — same claim → same correction
- `src/lib/scopeRefresh.ts:165-167` — "defeat a check-then-act spacing map" → the exclusion keeps Reddit off an interactive path
- `src/lib/feedFetcher.ts:510` — "stalls the whole sequential cycle" → holds one of the cycle's slots, and every other Reddit feed
- `src/lib/feedFetcher.ts:590` — "`runPollCycle` walks feeds SERIALLY" → it runs up to 6 hosts at once
- `src/lib/feedFetcherRedditBudget.test.ts:122-126` — "the poll cycle is sequential" → same correction
- `src/lib/jobProvenance.test.ts:98-99` — "`runPollCycle` is a sequential `for` loop" → its imports are shared through `loadFeedClaim`
- `scripts/gate-kick-refresh.mjs:370` — "walks every due feed serially" → up to 6 hosts at once
- `src/access/subscribed.ts:40-43` — "The OPML import is the one that shares a `req` across several adds" → delete, the import now builds one `req` per entry
- `src/app/_frontend/reader.tsx:1870` — names `runInChunks`, which is gone → the bulk write drops per-item failures
- `src/app/app-items.mark.ts:6` — "The single shared write path" → the single-item write path, with `lib/bulkItemStates` as the batch half
- `src/lib/unreadSummary.ts:547` — "skip the per-feed count queries" → skip the count
- `src/lib/unreadSummary.test.ts:15-16`, `src/app/app-reader.probe.ts:12`, `scripts/gate-post-limit.mjs:244-245`, `scripts/gate-reader-unread.mjs:137-138` — counts come from per-feed `payload.count` → from one aggregation
- `scripts/gate-ribbon.mjs:18-20` — quotes a comment that no longer exists → state the rule without the quote
- `src/app/_frontend/reader/adapter.ts:586` — `ReaderSidebar` "renders on every scroll frame" → on `/demo` only
- `src/collections/ItemStates.ts:41-43` — the index is for "both reads" → `explain` shows Recently Read still sorts in memory, so it helps that read's filter only
- `src/lib/bulkItemStates.test.ts:13`, `src/lib/pollFeedsConcurrency.test.ts:14-15`, `src/lib/opmlImportConcurrency.test.ts:11`, `src/app/app-reader.projections.test.ts:14-15`, `src/app/_frontend/readerRetirementRender.test.tsx:47` — each names a gate as the covering proof → the audit read those gates and found none that checks the stored row, host overlap, the folder race, unloaded bodies or wheel movement. Say no gate covers it yet, and name the manual step

## Needs Further Investigation
### A. A list that empties and refills in the same scope reopens at the old offset
A finder agent ran this: scroll to 3120, refresh to an empty list, refresh to 60 rows, and the list mounts at 3120. Base does the same. No repro was kept. To confirm, add an empty and then a full `/app-reader/unread` answer to `repro/feed-switch-offset.repro.test.tsx`. Decide first whether undoing a mark-all should return to the old place, because a plain reset loses that.

### B. One failed folder create can mark several import rows as skipped
By reading only: entries waiting on the shared folder promise in `src/lib/opml.ts:73-88` all receive its rejection, so up to 6 rows can report "skipped" although their feeds were added. To confirm, fail the first folder create in `opmlImportConcurrency.test.ts` with entries on distinct hosts.

## Reviewed and Dismissed
- `aggregateUnreadCounts` and `readActedItemIds` bypass Payload access control — the feed ids and user id come from the caller's own scoped reads, and base and HEAD agree for an admin and two readers on real Mongo.
- The subscription cache could serve one user's feeds to another — it is keyed by user id, evicted on failure, and lives on the request.
- Two simultaneous mark-alls could lose or duplicate rows — 15 racing rounds on real Mongo lost and duplicated none.
- Mark-all with a feed the user does not follow marks everything — documented in `scopeFeedIds` and the same at base.
- Setting `virtualizer.scrollOffset` before `flushSync` — it is the fix for the vanishing rows, and the later scroll event reports the same offset.
- The scroll pause stops protecting after 10 seconds of unbroken movement — deliberate, so rows still leave for a reader who never stops.
- `ReaderArticleSheet` is not memoized with the other chrome — deliberate, its handlers are called while it renders.
- The index build could fail on production data — both indexes are non-unique and built on a populated database.
- `router.invalidate()` would reload the seed — nothing in `src` calls it.
- A thrown database error ends the poll cycle — it did at base too, and feeds in flight now finish first.

## Minor / nits
- `src/lib/hostPool.ts:91` throws the first error and drops later ones without a log line.
- `src/lib/pollFeeds.ts:242` stores `resolvedUrl` only on success, so a feed that redirects to a Reddit answer of 429 is never keyed as Reddit.
- `src/lib/opml.ts:89-94` spells out `Awaited<ReturnType<...>>` where `resolveFolderId` beside it uses `PayloadRequest`.
- `src/app/_frontend/reader/ReaderItemList.tsx:148-153` turns scroll anchoring off for `/demo` too, where nothing corrects the scroll. Rows are placed with `transform`, so there may be no visible effect.
- `src/lib/opmlImportConcurrency.test.ts:136` says the folder's "first lookup failed", but the double fails the create.
- `src/lib/feedFetcherRedditBudget.test.ts:215` asserts a gap between two times the test itself set. Only the two `sleeps[].ms` checks can fail.
- A failed index build on production would be silent, because the adapter does not wait for it. After the deploy, read `getIndexes()` on `item-states` and `saves`. `check-indexes.mjs` writes probe rows, so keep it off production.

## Test quality
Of the 135 tests in the 13 files, 77 fail at `38903d7a` and 58 pass. 38 of those 58 predate the branch. The other 20 state behaviour the branch had to keep, such as the fallback with no Mongoose model and seeding each scope, or are controls. None should be deleted for being green at base.
- **Shape-only or query-blind:** finding 3.
- **Rules with no test:** finding 4, plus the folder half of `listScopeKey` (finding 1), and the wheel and scroll listeners, whose one test fires both events together.
- **"While other hosts proceed"** in `pollFeedsConcurrency.test.ts:186` still passes when a blocked host holds up the queue. Assert the first three starts instead of the peak.
- No removal tests and no copy tests.

## Before opening the PR
- **CI readiness:** typecheck, lint and 1862 unit tests pass locally. CI skipped every job at this commit because the PR is a draft, so mark it ready and wait for a real run.
- **Gates:** `gate-mark-all`, `gate-refresh`, `gate-post-limit`, `gate-opml`, `gate-poll`, `gate-retirement` and `gate-scope-persist` were not run here.
- **Commit hygiene:** the tree was clean. This review adds only `docs/reviews/perf/reader-10x-and-river-scroll/`.
- **Likely reviewer asks:** a feed-switch test with rows from both feeds, and proof that a user's Reddit request does not wait for the poller.

## Verdict

**Not ready.** Findings 1 to 4 must be fixed before PR 27 leaves draft: two behaviours that break the brief, and two gaps that let the suite pass over a broken query or route option. Findings 5 to 11 are LOW and can follow, though finding 5 is one line and delivers part of requirement 1. Requirements 5 and 7 are met. Requirement 1 holds for the answers, requirement 2 except for finding 7, requirement 3 except for findings 1 and 9, requirement 4 except for findings 2 and 6, and requirement 6 except for finding 8.

## Remediation: 2026-12-28

Scope: findings 1 to 4. Findings 5 to 11 are LOW and were deferred. The full suite (141 files, 1880 tests at the last code commit), `tsc --noEmit` and eslint on the changed files passed before each code commit. No `scripts/gate-*.mjs`, browser or device was run.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `463b7e7`, rework `9917219` | red then green: `npx vitest run src/app/_frontend/readerRetirementRender.test.tsx`, and `feed-switch` in `repro/` (4 pass) | 3 lines kept, 2 reworded | half-fixed, then fixed after the rework |
| 2 (MEDIUM) | `d468296`, rework `738d10c` | red then green: `npx vitest run src/lib/feedFetcherRedditBudget.test.ts`, and `reddit-interactive` in `repro/` (2 pass) | 5 lines new, the block above `politeWait` and 4 timing claims reworded | fixed |
| 3 (MEDIUM) | `6442963` | the brief's mutation (`where: {}`) passed before and fails 6 of 9 tests now. 11 other query mutants also fail | test headers only | proved by execution |
| 4 (MEDIUM) | `2a28343` | without `gcTime`, without `shouldReload`, and with `stampGroup` replacing the slots, one test fails each time | test headers only | proved by execution |
| 5 to 11 (LOW) | not worked | | | deferred |

- **Beyond the brief for finding 1:** the keyed remount would have left the `?retirementTrace=1` scroll witness on the detached list, so its effect now depends on `listScopeKey`.
- **`repro/` now:** 7 of 9 pass. The 2 that fail are findings 6 and 8, which were not worked.

### Known regressions, deferred
None introduced.

### Open, not worked
- The scroll witness still stays on a detached list after Outbox and back, and never attaches when a feed's rows arrive after the switch. Both also happen at the parent of `463b7e7`. It affects only a page opened with `?retirementTrace=1`.
- `src/lib/boundedExtraction.test.ts:357` still says `politeWait` holds an attempt "for up to PER_HOST_SPACING_MS". A queued caller can wait longer.
- `src/lib/boundedExtraction.ts:9-14`: the 42 seconds assumes a 5 second fetch timeout. The save path uses the 10 second default, so the reviewer puts the worst case near 72 seconds, by reading and not by running it.

### Rework briefs
- **Finding 1.** Achieve: a scope change starts at the top even when the scope in between shows no list. Preserve: Outbox and back to the same scope returns to the row, and retirement bursts keep visible rows mounted. Proof: the two "by way of" cases in `readerRetirementRender.test.tsx`, red before and green after.
- **Finding 2.** Achieve: comments that no longer give the wait a fixed bound. Preserve: no code change. Proof: `git show 738d10c` changes comment lines only.
