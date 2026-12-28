# Pre-PR review: riverbed#35 Fix gate checks that can't fail, part 2 (adversarial)

**Branch:** `riverbed-35-gate-checks-2` vs `origin/main` (merge-base `d3c837d9497f33a6229a5afd27f0fa74293e143d`, `Merge pull request #17 from nick-vogel/ci-node-modules-cache`)
**Reviewed at:** HEAD `3fb6d9e5ddd564c6105aadf1e8128a7ad41d1d31` (`riverbed#35 pre-PR review 2`) + 0 files with uncommitted changes, 31 files total, +730 / -122 (26 of them gate scripts)
**Reviewed against:** `nick-vogel/riverbed#35`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, `~/.claude/rules/tests-can-go-red.md`
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6 (effort level not known to the session), adversarial pass

## What was verified and how

Every live run used throwaway clones of HEAD in a temp folder, each with its own port, database and Mailpit. Each server ran with `VITE_OPENPANEL_API_URL=http://127.0.0.1:9/api`, checked in the served `/src/lib/op.ts` before any gate ran. "Break" means an edit to the app in the clone, never in this worktree.

| Check | Method | Result |
| --- | --- | --- |
| Setup: the 26 changed gates and `gate-pwa-shell`, no break | Each run against a clean clone | All passed, `gate-retirement` included. `gate-sidebar` and `gate-save` each failed once and passed on rerun, see Reviewed and Dismissed |
| 1. Outbox read per capture, in a collection the gate does not list | One `subscriptions` read per item added to `GET /app-outbox`, then `gate-outbox-render` | **Broke:** the gate passed (finding 1) |
| 2. Comment that claims a removed check | Search for readers of `durationMs`, `repro/duration-claim-has-no-reader.mjs` | **Broke:** no gate reads it, the comment still claims one does (finding 2) |
| 3. Service worker never registered | `register('/sw.js')` removed, `gate-pwa-shell` | Held |
| 4. Superseded read leaves its toast loading | `toast.dismiss(toastId)` removed, `gate-read-answers` | Held |
| 5. List offset lost when the sheet closes | Restore writes 0, `gate-sheet` | Held |
| 6. Flat list capped below 500 | `RIVER_LIMIT = 400`, `gate-reader-unread` | Held |
| 7. Waitlist limit one too low | `MAX_PER_WINDOW = 4`, `gate-waitlist` | Held |
| 8. Kick leaves no manual-refresh stamp | `lastManualRefreshAt` write removed, `gate-refresh-read` | Held |
| 9. Logout leaves the session alive | `signOut()` made a no-op, `gate-sidebar` | Held |
| 10. ArrowRight closes the sheet | Sheet closed instead of paged, `gate-recently-read` | Held |
| 11. Active marker on the wrong row | All row marked for a feed scope, `gate-scope-persist` | Held |
| 12. River auto-mark shows no badge | `setJustMarked` removed on the auto path, `gate-optimistic-mark` | Held |
| Both recommended fixes | Applied in a clone, run with and without the break | Pass without it. Finding 1's fix fails with it |

**Overall:** Two breaks, both LOW. The new checks for the PWA, read answers, sheet, list cap, waitlist, kick, logout, paging, scope and auto-mark gates each fail by name when the thing they name is broken. The outbox counter still misses a query, and one comment outlived the check it describes. No app defect was found.

## Confirmed Issues

### 1. The outbox query counter misses a per-capture read in any collection it does not list: LOW

- **Location:** `scripts/gate-outbox-render.mjs:145` (the count) and `:354` (the assertion it feeds)
- **Attribution:** pre-existing, exposed. The base gate read the route's own `X-Riverbed-Finds` number, and it also passed with this break (4 vs 4). Commit `1f123ed` (`riverbed#35 Make the poll and outbox checks count something real`) replaced that counter in order to catch uncounted queries, and its new list of four collections keeps part of the gap.
- **Real-world trigger:** a developer makes `{{source}}` use the reader's own feed name, which lives on `subscriptions.title`, and looks it up once per capture. The gate stays green while a full page issues one extra read per entry. LOW: this is missing coverage, and no such read exists in the route today.

**Evidence**

```js
  const finds = await db.collection('system.profile').countDocuments({
    op: 'query',
    ns: { $in: ['saves', 'items', 'feeds', 'capture-templates'].map((c) => `${db.databaseName}.${c}`) },
  })
```

**Failure mode:** with `repro/outbox-read-per-entry.patch` applied, the gate exits 0 and prints that the fan-out is constant. Counting every read in the same run gives 23 at 6 entries and 111 at 50. The extra 88 are 44 more entries at two reads each, a find and its count.

**Recommended fix**

```diff
-  const finds = await db.collection('system.profile').countDocuments({
-    op: 'query',
-    ns: { $in: ['saves', 'items', 'feeds', 'capture-templates'].map((c) => `${db.databaseName}.${c}`) },
-  })
-  return { ...polled, finds }
+  const reads = await db
+    .collection('system.profile')
+    .find({
+      ns: { $not: /\.(system\.|\$cmd)/ },
+      $or: [{ op: 'query' }, ...['aggregate', 'count', 'distinct'].map((c) => ({ [`command.${c}`]: { $exists: true } }))],
+    })
+    .project({ ns: 1 })
+    .toArray()
+  const collections = new Set(reads.map((r) => r.ns.slice(db.databaseName.length + 1)))
+  return { ...polled, finds: reads.length, collections }
```

```diff
-assert(finds5 >= 4, `the profiler saw the saves, template, items and feeds reads (${finds5} finds at ${at5.json.items.length} entries)`)
+assert(
+  ['saves', 'capture-templates', 'items', 'feeds'].every((c) => at5.collections.has(c)),
+  `the profiler saw the saves, template, items and feeds reads (${finds5} finds in ${[...at5.collections].join(', ')} at ${at5.json.items.length} entries)`,
+)
```

**Remediation brief**

- **Design intent:** `GET /app-outbox` reads a page of saves, one template, the page's items and their feeds, each in one batched query. A per-entry read returns the same bytes, so only a count of database reads can tell them apart. The gate takes that count at a small page and at a full page of 50, and requires the two to be equal.
- **Full surface:** `scripts/gate-outbox-render.mjs:139-151` (`pollCountingFinds`), `:288-290` (first measurement), `:349-357` (second measurement and comparison), `:697` (info line, reads `finds` and needs no change).
- **Must preserve:** the equality at `:354`, the page-limit assertion above it, and the guarantee that all four expected reads were seen. The `finds5 >= 4` line cannot carry that guarantee once authentication reads count too, so the second diff names the four collections. The restriction to four collections is dropped on purpose. The count rises to 11 on the current route, because it now includes the token and user reads and each find's paired count.
- **Do not touch:** the `X-Riverbed-Finds` header in `src/app/app-outbox.ts`. The issue says no app behaviour changes.
- **If the fix itself misfires:** any other request to this server during a measurement would add reads and fail the equality. The gate's own page sits idle on the reader then, and three clean runs of this counter gave equal numbers each time. A future mismatch prints both counts.
- **Proof:** in a lane with its own server and Mailpit, run `git apply docs/reviews/riverbed-35/repro/outbox-read-per-entry.patch`, then `PAYLOAD_SECRET=lane-only CRON_SECRET=lane node scripts/gate-outbox-render.mjs`, then `git apply -R docs/reviews/riverbed-35/repro/outbox-read-per-entry.patch`. Today the gate passes with the patch on. After the fix it must fail on "fan-out is CONSTANT" with the patch on and pass with it off. Start the server with `ALLOW_LOOPBACK_FETCH=1 PAYLOAD_SECRET=lane-only BETTER_AUTH_SECRET=lane-only-ba CRON_SECRET=lane SMTP_HOST=localhost REGISTRATION_OPEN=true VITE_OPENPANEL_CLIENT_ID=lane VITE_OPENPANEL_API_URL=http://127.0.0.1:9/api node scripts/dev.mjs`, never `pnpm dev`, which posts page views to production analytics.

### 2. A comment still says the Reddit gate proves its result by timing, after that check was removed: LOW

- **Location:** `scripts/lib/feed-add.mjs:92-100`, `:121` and the return shape at `:55`
- **Attribution:** introduced. At the base, `scripts/gate-reddit-subreddit-add.mjs:148` read `add.durationMs`. Commit `8b7bcab` (`riverbed#35 Test the Reddit seed count and the row menu clear`) removed that check, and nothing in `scripts` or `src` reads the value now.
- **Real-world trigger:** a developer reads the helper and trusts that a gate guards how long a subreddit add takes. No gate does. The issue asks for a removed check to go "along with any comment that claims it".

**Evidence**

```js
      // include this loop's polling granularity. That distinction is load-bearing
      // for `gate-reddit-subreddit-add`, which proves a subreddit add never
      // contacted Reddit by how long the add took: measured on the poll, the
```

**Failure mode:** `repro/duration-claim-has-no-reader.mjs` prints `files that read durationMs: none`, finds the claim, and exits 1.

**Recommended fix**

```diff
- *   { ok, addId, status, subscriptionId, reused, feedId, error, durationMs, polls }
+ *   { ok, addId, status, subscriptionId, reused, feedId, error, polls }
```

```diff
-      // `timestamps: true` on the collection, and the job writes the terminal
-      // status as its LAST act, so this is the job's own duration and does not
-      // include this loop's polling granularity. That distinction is load-bearing
-      // for `gate-reddit-subreddit-add`, which proves a subreddit add never
-      // contacted Reddit by how long the add took: measured on the poll, the
-      // number would be a property of `intervalMs` instead of the product.
-      const createdAt = Date.parse(doc.createdAt ?? '')
-      const updatedAt = Date.parse(doc.updatedAt ?? '')
-      const durationMs = Number.isFinite(createdAt) && Number.isFinite(updatedAt) ? updatedAt - createdAt : undefined
-
```

```diff
-        durationMs,
         polls: i + 1,
```

**Remediation brief**

- **Design intent:** `addFeedAndWait` queues an add, polls its `feed-adds` row until it is done or failed, and returns one result object for every gate that adds a feed. It should carry only values a gate reads.
- **Full surface:** the three places above. `git grep -n durationMs -- scripts src` lists nothing outside this file.
- **Must preserve:** every other returned field, which the other gates that call `addFeedAndWait` use. The computed duration is dropped on purpose.
- **Do not touch:** the removed timing assertion. See the dismissed Reddit line below.
- **Proof:** `node docs/reviews/riverbed-35/repro/duration-claim-has-no-reader.mjs` exits 1 today and must exit 0. `gate-reddit-subreddit-add` passed with this fix in a clone.

## Reviewed and Dismissed

- held: service worker registration removed, `gate-pwa-shell` fails on "service worker registered on the reader route" and runs to the end.
- held: superseded read's toast left loading, `gate-read-answers` fails on the new case C dismissal line.
- held: list offset set to 0 when the sheet closes, `gate-sheet` fails on the scrolled case. Deleting the restore alone changes nothing on screen, so the gate rightly stays green for that.
- held: list cap lowered to 400, `gate-reader-unread` fails and prints 400.
- held: waitlist limit lowered to 4, `gate-waitlist` fails on the 5th submission.
- held: manual refresh leaves no stamp, `gate-refresh-read` fails with 0 of 30 feeds.
- held: `signOut()` made a no-op, `gate-sidebar` fails on "logout ends the session".
- held: ArrowRight closes the sheet, `gate-recently-read` fails on both paging lines.
- held: the All row carries the active marker for a feed scope, `gate-scope-persist` fails on the server-rendered marker.
- held: the auto-mark badge is not applied, `gate-optimistic-mark` fails on the Undo badge line.
- cleared: the removed Reddit timing check leaves a gap. `src/lib/feedActions.ts:95`, a subreddit add skips the fetch branch, and `src/lib/feedActionsSubreddit.test.ts:92` asserts that no fetch is made. That test's own comment says a stopwatch would not prove it.
- cleared: the removed passkey check on the logged-out homepage leaves a gap. `src/app/_frontend/reader.tsx:5596`, the prompt exists only inside the reader.
- cleared: the removed `lastStatus` type check lets a missing status through. `scripts/gate-poll.mjs:215` and `:219`, run 2 requires exactly 200 and 304.
- cleared: `gate-save` failed once on "the fallback-template warning banner is visible". `scripts/gate-save.mjs:250`, a fixed 400 ms wait this branch did not change. The machine was heavily loaded, a likely reason but not measured. It then passed twice, and the base version passed once.
- cleared: `gate-sidebar` failed once in its sign-in step. `scripts/gate-sidebar.mjs`, the 10 second wait for `/reader` ran out. A cold server is a likely reason, not measured. It passed on a warm one.

## Verdict

Two proven breaks, both LOW: 0 CRITICAL, 0 HIGH, 0 MEDIUM, 2 LOW. Neither blocks the merge. Both are follow-ups.
