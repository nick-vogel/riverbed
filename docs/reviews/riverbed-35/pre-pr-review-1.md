# Pre-PR review: riverbed#35 Fix gate checks that can't fail, part 2

**Branch:** `riverbed-35-gate-checks-2` vs `origin/main` (merge-base `d3c837d9497f33a6229a5afd27f0fa74293e143d`, `Merge pull request #17 from nick-vogel/ci-node-modules-cache`)
**Reviewed at:** HEAD `3ce9c7bf6c0650a8f4c4e18d82605b1c17e62a99` (`riverbed#35 Prove the sidebar click, the logout and the first paint scope`) + 0 files with uncommitted changes, 0 untracked files, 26 files total, +164 / -94
**Reviewed against:** `nick-vogel/riverbed#35`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, the global rules, and the body of PR #37, which is already open at this HEAD. No plan or prior review doc exists for this issue.
**Date:** 2026-12-28
**Reviewer:** 2 code-review agents + verify pass (Claude Opus 5.6), run with `--fresh`

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Types | `pnpm typecheck` | no findings |
| Lint | `npx eslint` on the 26 changed files | no findings |
| Script syntax | `node --check` on the 26 changed files | all parse |
| Script unit tests | `pnpm exec vitest run scripts` | 17 files, 400 tests passed |
| Rest of the unit suite | Not run here. CI on PR #37 at this HEAD | `unit`, `typecheck`, `lint`, `build`, `app` and `checks` report success |
| The changed gates, live | **Not run.** They need a dev server and Mailpit, and this review starts no infrastructure. The PR body reports all 26 passing | taken from the PR, not confirmed here |
| The PR's break table | **Not rerun**, same reason. Checked by reading the app code each break touches | consistent, except the `optimistic-save` row (finding 4) |
| Polling dedupe | `repro/feeds-answer-304.mjs` against the three live feeds | Ars and xkcd answer 304, Daring Fireball answers 200 (finding 1) |
| Logout check | `repro/logout-session-survives.mjs`, the installed Better Auth 1.6.23 with a refused session delete | session still live, the gate's check sees none (finding 2) |
| Case H row check | `repro/first-row-read-throws.mjs` | the assertion is never reached (finding 4) |
| Suite membership | `gate-reader-suite.mjs`, `gate-demo-suite.mjs` and `scripts/lib` are unchanged and no gate file was added or removed | members unchanged |
| App behaviour | No file under `src/` changed | held |
| Removed checks | Each compared with what is left in its gate and with `src/` | no real coverage lost |
| `gate-pwa-shell` left unchanged | Playwright probe: `waitForFunction` on a promise that resolves to `false` returns at once | the PR's explanation holds |
| New unit tests against the base | None added, so the base-checkout audit does not apply. Gate assertions were audited by reading | see Test quality |

**Overall:** Most repairs are sound, and no removed check loses real coverage. Four items miss the issue's own "each check can fail" rule: two of the three polling dedupe checks, a new logout check that says more than it proves, a new row check that is never reached, and six weak checks left in files the branch repairs. All are changes to gate scripts. No app defect was found.

## Approach decisions

- **A missing row is read with a bounded, null-tolerant read, then asserted by name.** The precedent is `openSheetId` in `scripts/gate-swipe-feedback.mjs` and `clickedFeed` in `scripts/gate-sidebar.mjs`, both added by this branch.
- **A dedupe check needs a fetch that returns items.** The precedent is the existing xkcd line in `scripts/gate-poll.mjs` that clears `etag` and `lastModified`.
- **A logout is judged by the server, using the cookie saved before the click.** An emptied browser cookie jar is not evidence about the server.
- **Opening the reader in `gate-optimistic-save.mjs` is bounded and reported by name too.** The sidebar drops a feed with nothing unread, so the feed click fails before any row is read. It follows the same precedent as the missing-row read.
- **No fix here changes `src/`.** The issue says no app behaviour changes.

## Confirmed Issues

### 1. Two of the three "0 duplicate items" checks in the poll gate cannot catch broken dedupe — MEDIUM

- **Location:** `scripts/gate-poll.mjs:212` and `scripts/gate-poll.mjs:213`
- **Attribution:** pre-existing, exposed. The three run 2 checks are at the base. Commit `1f123ed` added baselines and a comment saying the checks mean something once those hold.
- **Real-world trigger:** a change that breaks item dedupe, such as an unstable `guidHash` or a lost unique index. Readers would then see repeated stories. Today only the Daring Fireball line would catch it, and only while that host keeps ignoring its own validators. Rated MEDIUM because one of the three still works.

**Evidence**

```js
assert(arsItems2 === arsItems1, `Ars: run 2 created 0 duplicate items (${arsItems1} -> ${arsItems2})`)
assert(xkcdItems2 === xkcdItems1, `xkcd: run 2 created 0 duplicate items (${xkcdItems1} -> ${xkcdItems2})`)
assert(xkcdAfter2.lastStatus === 304, `xkcd: run 2 hit the conditional-GET 304 path (AC 12 pin; got ${xkcdAfter2.lastStatus})`)
```

**Failure mode** — `fetchFeed` returns no items on a 304 (`src/lib/feedFetcher.ts`, `if (res.status === 304)`), so the insert loop in `src/lib/pollFeeds.ts` never runs. The gate itself requires xkcd to be a 304 in run 2. Ars stores its validators when it is added and again in run 1, and the repro shows it also answers 304. Neither count can move, whatever dedupe does. The `count > 0` baseline does not help, because those items were seeded by the add.

**Recommended fix**

```diff
-for (const [name, count] of [['Ars', arsItems1], ['xkcd', xkcdItems1], ['Daring Fireball', dfItems1]]) {
+for (const [name, count] of [['Ars', arsItems1], ['Daring Fireball', dfItems1]]) {
   assert(count > 0, `${name}: has items after run 1 (${count})`)
 }
@@
+for (const id of [ars.feedId, df.feedId]) await patchFeed(id, { etag: null, lastModified: null })
 for (const id of [ars.feedId, xkcd.feedId, df.feedId]) await forceDue(id)
 const run2 = await runCron()
@@
-const [arsItems2, xkcdItems2, dfItems2] = await Promise.all([itemCount(ars.feedId), itemCount(xkcd.feedId), itemCount(df.feedId)])
-const xkcdAfter2 = await getFeed(xkcd.feedId)
+const [arsItems2, dfItems2] = await Promise.all([itemCount(ars.feedId), itemCount(df.feedId)])
+const [arsAfter2, xkcdAfter2, dfAfter2] = await Promise.all([getFeed(ars.feedId), getFeed(xkcd.feedId), getFeed(df.feedId)])
 
+for (const [name, feed] of [['Ars', arsAfter2], ['Daring Fireball', dfAfter2]]) {
+  assert(feed.lastStatus === 200, `${name}: run 2 fetched the feed again in full (${feed.lastStatus})`)
+}
 assert(arsItems2 === arsItems1, `Ars: run 2 created 0 duplicate items (${arsItems1} -> ${arsItems2})`)
-assert(xkcdItems2 === xkcdItems1, `xkcd: run 2 created 0 duplicate items (${xkcdItems1} -> ${xkcdItems2})`)
```

Also drop `xkcdItems1` from the run 1 read.

**Remediation brief**

- **Design intent:** a poll inserts every item a feed returns, and the unique `(feed, guidHash)` index rejects the ones already stored. A 304 returns no items, so it says nothing about dedupe. Ars and Daring Fireball should prove dedupe, and xkcd should prove the 304 path.
- **Full surface:** `scripts/gate-poll.mjs`, from the run 1 item reads (about line 187) to the xkcd 304 check at line 215, including the comments above the baselines and above run 2.
- **Must preserve:** the xkcd 304 check, the `lastPolledAt` and `nextDueAt` checks for all three feeds, and clearing xkcd's validators before run 1. Dropping the xkcd count checks is intended. Do not compare xkcd's count before and after run 1 instead: on a reused lane database, run 1 can add real new items.
- **Do not touch:** run 3, dismissed below. `clearFeedClaims` stays, or run 2 is skipped inside the claim window.
- **Proof:** `node docs/reviews/riverbed-35/repro/feeds-answer-304.mjs` shows which feeds return items on a second read (live network). Then change `guidHash: item.guidHash` to `` guidHash: `${item.guidHash}-${Date.now()}` `` in `src/lib/pollFeeds.ts` and run `pnpm gate gate-poll`. Today the Ars line stays green. After the fix it is red. Use a lane database you can drop, because the break stores duplicates, and revert it.
- **If the fix itself fails:** a host outage shows up as the new `lastStatus === 200` check going red by name.

### 2. The new "logout ends the session" check passes while the session is still live on the server — MEDIUM

- **Location:** `scripts/gate-sidebar.mjs:1090` and `scripts/gate-sidebar.mjs:1098`
- **Attribution:** introduced by `3ce9c7b`.
- **Real-world trigger:** any change or fault that clears the browser cookie but leaves the session row. One is already possible: Better Auth logs a failed session delete, clears the cookie and answers 200. Someone holding a copied cookie would stay signed in after the user logs out, and this check would still pass. Rated MEDIUM because it is a gap in an auth check, not a live auth defect.

**Evidence**

```js
const sessionUser = async () =>
  (await page.context().request.get(`${BASE}/auth/get-session`).then((r) => r.json()))?.user?.id ?? null
...
assert(userAfter === null, `logout ends the session (user ${userAfter})`)
```

**Failure mode** — the read uses the browser's own cookie jar, which logout has just emptied. The repro refuses the session delete and prints `sign-out status: 200`, `gate check (emptied jar) sees a user: false`, `replay of the saved cookie sees a user: true`. The read also ignores the response status, so a JSON error such as a 429 after logout counts as signed out.

The check is still an improvement. It catches a logout that never reaches the server, which the old URL check missed.

**Recommended fix**

```diff
-const sessionUser = async () =>
-  (await page.context().request.get(`${BASE}/auth/get-session`).then((r) => r.json()))?.user?.id ?? null
+const sessionCookie = (await page.context().cookies(BASE)).map((c) => `${c.name}=${c.value}`).join('; ')
+const sessionUser = async () => {
+  const res = await fetch(`${BASE}/auth/get-session`, { headers: { Cookie: sessionCookie } })
+  return res.ok ? ((await res.json())?.user?.id ?? null) : `unreadable (${res.status})`
+}
 const userBefore = await sessionUser()
-assert(Boolean(userBefore), 'precondition: the session is alive before logging out')
+assert(Boolean(userBefore) && !String(userBefore).startsWith('unreadable'), `precondition: the session is alive before logging out (${userBefore})`)
```

The assertion after logout stays as written.

**Remediation brief**

- **Design intent:** logging out must end the session on the server, not only forget the cookie in this browser. The same saved cookie is used before and after, so the first read proves the replay works and the second proves the session is gone.
- **Full surface:** `scripts/gate-sidebar.mjs`, the "log out" block near line 1086. No other gate checks the session after logout.
- **Must preserve:** the control-present check, the redirect to `/login`, the comment explaining why the URL is not enough, and `browser.close()` and `cleanupRun()` still running afterwards.
- **Do not touch:** `signOut` in `src/app/_frontend/reader.tsx`, and Better Auth's own error handling.
- **Proof:** `node docs/reviews/riverbed-35/repro/logout-session-survives.mjs` shows the gap now. After the fix, run `pnpm gate gate-sidebar`, which must pass. Then replace `authClient.signOut()` with a no-op in `reader.tsx`, rerun, see the logout check go red, and revert.
- **If the fix itself fails:** an unreadable response makes both assertions red and prints the status.

### 3. Six checks in files this branch repairs still pass when the thing they name breaks — MEDIUM

- **Location:** `scripts/gate-sheet.mjs:155`, `scripts/gate-swipe-feedback.mjs:816`, `scripts/gate-optimistic-mark.mjs:240`, `scripts/gate-sheet-readtime.mjs:62`, `scripts/gate-video-embed.mjs:193`, and the last assertion of `scripts/gate-pages-render.mjs`
- **Attribution:** pre-existing, untouched. All six are at the base, and the branch edits each file.
- **Real-world trigger:** a later change breaks one of these behaviours and the check stays green. Rated MEDIUM because the issue names these gates and asks that every check can fail. In three files the branch fixed a sibling a few lines away and left this one.

**Evidence and failure mode**

| Site | What it says | Why it cannot show that |
| --- | --- | --- |
| `gate-sheet.mjs:155` | list scroll position preserved | The list has not been scrolled yet, so it compares 0 with 0. The scrolled case 26 lines below, which this branch guarded, is the real check. |
| `gate-swipe-feedback.mjs:816` | the sheet opened on the LAST row | It compares the sheet with the row it just clicked. A middle row passes. The branch fixed the same problem in the next block by also requiring Next to be disabled. |
| `gate-optimistic-mark.mjs:240` | exactly one row left the scope | It re-reads the sidebar count asserted on the line above. It counts no rows. |
| `gate-sheet-readtime.mjs:62` | no read-time on the list rows | A zero count after a fixed wait, with no proof that a row rendered. The branch fixed the grid half only. |
| `gate-video-embed.mjs:193` | the other theme's video was never fetched | Passes when no video was requested at all. The message even prints `none`. |
| `gate-pages-render.mjs`, last assertion | the homepage is back to its real content | It only checks that the fixture text is absent. An error page passes. |

**Recommended fix**

- `gate-sheet.mjs`: delete `scrollBeforeA` and its assertion. The scrolled case covers the rule.
- `gate-swipe-feedback.mjs`: move the `atEnd` read into a small helper and use it in both blocks, so line 816 also requires Next to be disabled.
- `gate-optimistic-mark.mjs`: delete line 240. Line 239 already asserts the count.
- `gate-sheet-readtime.mjs`: before line 62, add the same bounded wait the grid check has, on `[data-testid="unread-item"]`, and assert it.
- `gate-video-embed.mjs`: wait up to 8 seconds for `requested` to hold the active theme's file, assert that it does, then check the other file.
- `gate-pages-render.mjs`: record the status of `/` before the gate changes anything, and require the same status in the last assertion.

**Remediation brief**

- **Design intent:** a check that something is absent, unchanged or last needs proof that the thing it looked at was there. Where a stronger check already covers the rule, the weak one goes.
- **Full surface:** the six sites above, plus the `atEnd` read near line 868 of `gate-swipe-feedback.mjs`, which the helper replaces.
- **Must preserve:** in `gate-sheet.mjs`, the focus-return assertion on line 154. In `gate-swipe-feedback.mjs`, the id comparison as well as the new condition. In `gate-pages-render.mjs`, the fixture-text check, and support for a database that had no homepage before the run. That is why the fix compares statuses instead of requiring 200.
- **Do not touch:** the `opacity === 0.6` checks and the new per-mark count in `gate-optimistic-mark.mjs`.
- **Proof:** run each gate with `pnpm gate <name>`, green. Then break each repaired one once: click `.first()` in place of `.last()` in the swipe block, unsubscribe the fixture feed before the read-time check, and point the video listener at a path that never matches. Each must go red by name. The two deletions need no break.
- **If the fix itself fails:** every added wait is bounded and turns a timeout into `false`, so a miss is a named failure and not a crash.

### 4. The new Case H check for a missing row can never fail — MEDIUM

- **Location:** `scripts/gate-optimistic-save.mjs:1001`
- **Attribution:** introduced by `3c9f791`. The same pattern is pre-existing in Cases A1, A2, C, D, E, F1, F2, F3 and G of this file.
- **Real-world trigger:** an earlier case uses up the last row. The gate still fails, because the file's outer handler reports a crash, so no break is hidden. Rated MEDIUM only because the issue forbids adding a check that cannot fail. The practical harm is small: a crash message in place of a named failure, and the cases after it do not run.

**Evidence**

```js
const itemM = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
assert(Boolean(itemM), 'Case H: a target row is present')
```

**Failure mode** — with no row, `getAttribute` waits for its timeout and throws, so the assertion is never reached. With a row, the id is always set. The repro prints `the assertion is reached: false`, and shows that a bounded read hands the assertion `null`. The PR body lists this line as seen red with "no row left for Case H". An empty list cannot produce that line, so that proof needs another look.

**Recommended fix** — add one helper beside `openPrompt` and use it at every site:

```diff
+  const firstRowId = () =>
+    page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id', { timeout: 5000 }).catch(() => null)
@@
-  const itemM = await page.locator('[data-testid="unread-item"]').first().getAttribute('data-item-id')
+  const itemM = await firstRowId()
```

**Remediation brief**

- **Design intent:** a missing row should be a named failure, and the cases after it should still run where they can. `openPrompt` already expects a falsy id and records it, but today that guard can never be reached.
- **Full surface:** `scripts/gate-optimistic-save.mjs` lines 267, 307, 443, 557, 578, 628, 731, 791, 831, 886, 924, 965, 1000 and 1074.
- **Must preserve:** the `!==` comparisons with an earlier row in Cases A2, D, E (5) and F2, the `if (itemM)` and `if (itemK)` blocks, and the outer crash handler near line 1119. The per-row wait drops from 30 seconds to 5 on purpose. `openReader` runs before most of these reads, so check that 5 seconds holds on a slow machine.
- **Do not touch:** the list read at line 354, which reads all rows at once and does not wait.
- **Proof:** `node docs/reviews/riverbed-35/repro/first-row-read-throws.mjs`. After the fix, mark every fixture item read just before Case H in a throwaway copy of the gate. The Case H line must print as `FAIL`, and Case G must still run.
- **If the fix itself fails:** a closed page also gives `null`, so it is reported as a missing row, and the next page call still reaches the crash handler.

### 5. The "standing notice is cleared" check does not look at the visible message — LOW

- **Location:** `scripts/gate-reddit-refresh-notice.mjs:468`
- **Attribution:** introduced in its present meaning by `8b7bcab`, which turned "no notice" into "the standing notice is cleared". Case D at line 296 has the same gap and is pre-existing.
- **Real-world trigger:** someone refreshes a Reddit feed, then another feed within five seconds. If the visible message were no longer dismissed, it would keep saying there is nothing new to fetch. LOW because the result is a wrong message for a few seconds, and the check does catch half of the break.

**Evidence** — `clearRedditScheduleNoticeForTap` in `src/app/_frontend/reader.tsx:731` clears two separate things:

```js
setRedditScheduleNotice(null)
if (standing) toast.dismiss(standing)
```

The gate checks only the screen-reader region, which renders from the first line. Without the second line, the visible toast stays and the check passes. This was traced in the code, not run. The gate's own comment at Case D2 says that checking one alone "would half-cover the regression".

**Recommended fix** — add this beside both region checks:

```js
assert((await visibleNoticeToast().count()) === 0, 'row menu/non-Reddit: and the visible notice is gone too')
```

**Remediation brief**

- **Design intent:** the notice has a spoken half and a visible half, and a new tap clears both.
- **Full surface:** `scripts/gate-reddit-refresh-notice.mjs` lines 296 and 468.
- **Must preserve:** the check that the sample lands inside the notice's own five-second window, at both sites.
- **Do not touch:** `visibleNoticeToast`, which already leaves out a toast that is animating away.
- **Proof:** remove the `toast.dismiss(standing)` line, run `pnpm gate gate-reddit-refresh-notice`, see both new checks go red, and revert.

### 6. The removed timing check leaves an unused field and a false comment — LOW

- **Location:** `scripts/lib/feed-add.mjs:55`, `scripts/lib/feed-add.mjs:91` and `scripts/lib/feed-add.mjs:121`
- **Attribution:** introduced by this branch, which removed the only reader of `durationMs`. `git grep durationMs d3c837d -- scripts src` finds only that gate and this helper.
- **Real-world trigger:** a maintainer reads that the timing is "load-bearing for `gate-reddit-subreddit-add`" and keeps or builds on a proof that no longer exists. The PR body lists the unused field as left for later, but not the false comment.

**Recommended fix** — delete the comment, the `createdAt`, `updatedAt` and `durationMs` constants, the returned field, and the name in the doc comment.

**Remediation brief**

- **Design intent:** the helper waits for an add job to finish and returns its result. Timing was there for one check, and that check is gone.
- **Full surface:** `scripts/lib/feed-add.mjs`, the doc comment, the constants and the return value.
- **Must preserve:** every other returned field, including `polls`.
- **Do not touch:** the `X-Riverbed-Finds` header in `src/app/app-outbox.ts`. See Minor.
- **Proof:** `grep -rn durationMs scripts src` prints nothing, and `pnpm exec vitest run scripts` passes.

### 7. The new "loading toast was dismissed" check does not prove a toast was shown — LOW

- **Location:** `scripts/gate-read-answers.mjs:249`
- **Attribution:** introduced by `bbe8a98`.
- **Real-world trigger:** the loading message stops appearing on Refresh. Every Case C check would then pass on an empty screen. LOW because the check does catch the break it was written for, a toast that is never dismissed.

**Evidence** — the check is a zero count, and `settledToastText` also returns `null` when no toast ever appeared.

**Recommended fix** — after the `sleep(350)` that follows the Case C tap, while the read is still held:

```js
assert(
  (await page.locator('[data-sonner-toast].riverbed-read-toast[data-type="loading"]').count()) === 1,
  'case C: the held read is showing its loading toast',
)
```

**Remediation brief**

- **Design intent:** a superseded read shows a loading toast, then removes it without a message. Both halves have to be seen.
- **Full surface:** `scripts/gate-read-answers.mjs`, Case C.
- **Must preserve:** the first read is held for 2.5 seconds, so the new check has to stay before the scope switch.
- **Do not touch:** `settledToastText`, which Cases A and B share.
- **Proof:** remove the loading toast from the Refresh handler in `reader.tsx`, run `pnpm gate gate-read-answers`, see the new check go red, and revert.

### 8. Comment hygiene — LOW (aggregated)

- `scripts/gate-refresh-read.mjs:14-18` — says the server side requires `lastPolledAt`, `etag`, `lastModified` and `updatedAt` to be byte-unchanged → only `lastPolledAt` must be unchanged, and the background kick must have run. Also drop the three unused fields from the `feedFieldsBefore` projection.
- `scripts/gate-refresh-read.mjs:381-382` — "a refresh that fetches nothing" → a refresh whose read path fetches nothing. The gate now proves the kick does fetch.
- `scripts/gate-sheet-swipe.mjs:290-293` — "only the iframe and the object ever were offenders", with no word on the `svg` now counted → name the `svg`, which the fixture comment at line 122 says overflows without its rule.
- `scripts/gate-retirement.mjs:2403-2405` — "PARSED by the same rule as the dwell and the pause bound at the top of this file" → those two also handle an unreadable file and a non-positive number, and this one does not. Move it up beside them with the same guards, or drop the claim.
- `scripts/gate-outbox-render.mjs:137` — "Counts the queries MONGO ran for one poll" → it counts `find` queries on four named collections. A `count` or an aggregate is not included.

## Needs Further Investigation

None. The live gate runs and the PR's break table were not repeated here. `pnpm gate <name>` on a lane with its server and Mailpit up would confirm them.

## Reviewed and Dismissed

- `gate-poll`, removed `lastStatus` and `consecutiveFailures` type checks — both are set when the feed is added, so they could not fail. The 304 and `lastStatus === 0` checks still catch a status that is never written.
- `gate-poll`, removed "single fetch per cycle" — an exact repeat of the Ars count check.
- `gate-poll` run 3, the skipped feed — removing the subscriber condition moves `lastPolledAt` and turns it red, so it can fail.
- `gate-reddit-subreddit-add`, removed five-second limit — an ordinary fetch finishes inside it, so it never proved that no fetch happened. The empty-field checks do.
- `gate-save`, removed 20-second limit — the address fails at name lookup, and `boundedExtraction.test.ts` covers the budget.
- `gate-read-model`, `gate-sidebar`, `gate-sheet-loading`, `gate-pages-relocate` and `gate-token-ux` removals — each checked something with no trace in `src/`, or repeated the check beside it.
- `gate-optimistic-mark`, `beforeAuto - markRequests` — several automatic marks at once are handled, because each held request lowers the count by one.
- `gate-recently-read`, `items[1]` and `rrUnreadIds[1]` — both match the real sort order.
- `gate-scope-persist` tag pattern — React escapes `>` inside attributes, so a class name cannot cut the tag short.
- `gate-waitlist` counts — four earlier submissions reach the limiter, and the invalid address is refused before it.
- `gate-outbox-render`, `finds5 >= 4` — the route makes exactly four reads for a page that has items and feeds.
- `gate-pages-relocate` `.dashboard` — Payload's own dashboard class, and this app does not override it.
- `gate-pwa-shell` left unchanged — its check can fail, as the PR says.

## Minor / nits

- `src/app/app-outbox.ts:229` still says its header is "the only way to prove the fan-out is bounded", and nothing reads the header now. Removing it changes a response, so it belongs in a follow-up issue. The PR lists it.
- `gate-optimistic-mark.mjs:382`: `dimOf` throws if the automatic mark removes the row, so that break shows as a crash, not a named failure. It copies the pattern in `failCase`.
- `gate-outbox-render.mjs`: if a poll throws, the lane's database keeps profiling on. A `try/finally` would restore it.
- `gate-sheet-loading.mjs:69`: the parameter `checkText` no longer checks any text.
- `gate-poll.mjs:201`: `lastStatus !== 304` also accepts a failed fetch. `=== 200` says what the message says.
- `gate-retirement.mjs`: nothing checks that the tick is longer than the 1,500 ms window at lines 2484 and 2537. A shorter tick would make those two checks prove nothing.

## Test quality

Unit tests added: 0, so the base-checkout audit does not apply. Removal tests added: 0. The branch deletes several. Gate assertions that cannot fail as written: 1 added (finding 4) and 2 left in place under a new claim (finding 1). Added assertions that prove less than their message: 3 (findings 2, 5 and 7). Pre-existing weak checks left in edited files: 6 (finding 3).

## Before opening the PR

PR #37 is already open and is not a draft, so read this as "before merging".

- **CI readiness:** typecheck, lint and the script tests pass here. All checks on the PR are green.
- **Commit hygiene:** add this doc and `repro/`. The three repro files pass lint.
- **Likely reviewer asks:** correct the `optimistic-save` row of the PR's break table, and add a row for each repaired check.

## Verdict

**Not ready to merge.** The gate is findings 1 to 4: they are the issue's own acceptance criteria, and each fix stays inside the gate scripts. Findings 5 to 8 are small and sit in the same files, so they can go in the same pass or into follow-ups. No app behaviour changed, and no HIGH or CRITICAL issue was found.

## Remediation — 2026-12-28

Scope: findings 1 to 4. Findings 5 to 8 are LOW and deferred. Every gate below ran live against this lane's server, with analytics pointed at a discard port. Breaks were temporary and are reverted. No file under `src/` changed.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `551b95c` | `gate-poll` with an unstable `guidHash`: Ars passed before (20 -> 20), fails after (20 -> 40). No break: passes | 1 rewritten: why two feeds lose their validators and xkcd keeps its own | proved by execution |
| 2 (MEDIUM) | `14cff43` | Cookie cleared with the sign-out request never reaching the server: the old read passed, the new one fails. `signOut()` as a no-op: `gate-sidebar` fails on the logout line. No break: passes | 1: why the saved cookie is used | proved by execution |
| 3 (MEDIUM) | `d42afcb` | One break each for swipe, read-time, video and homepage: the old check passed, the new one fails. The two deletions need none. No break: all six gates pass | 0 | proved by execution |
| 4 (MEDIUM) | `4e4ed3b` | All items marked read before Case H: crash before, `Case H: a target row is present` fails by name after, and Case G still runs. No break: the full gate passes | 0 | proved by execution |
| 5 to 8 (LOW) | not worked | | | deferred |

Also run: `pnpm typecheck`, `npx eslint scripts`, and `pnpm exec vitest run scripts` (17 files, 400 tests), all clean.

Finding 4 went one site past its brief. With every item read, `openReader` threw at the feed click, so the recommended helper alone did not make the Case H line fail. The proof for the final code used a copy with Cases A2 to F3c cut for time.

### Known regressions, deferred

None found.
