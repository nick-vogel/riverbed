# Pre-PR review: riverbed#58 keep every Atom post that shares a link

**Branch:** `riverbed-58-shared-links` (PR #60) vs `origin/main` (merge-base `2f07ad1739f9bb27bd7134addb68ca08f2d4335e`, `Merge pull request #54 from nick-vogel/riverbed-52-feed-bugs`)
**Reviewed at:** HEAD `74022113f01f8ac0df8388897427746940da8cb3` (`riverbed#58 Keep every Atom post that shares a link`), no uncommitted changes and no untracked files, 7 files total, +405 / -17
**Reviewed against:** `nick-vogel/riverbed#58`, the text of PR #60, and the repo's own rules. No plan or spec names this issue
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6, one reader, no agents (`--fresh`)

## What was verified and how

"Live" is this lane's own dev server on a real Mongo, driven through the real add and poll routes. "Simulation" is the real parser and poll code over an in-memory store. Each time is one run.

| Check | Method | Result |
| --- | --- | --- |
| Entries that do not share a link, and RSS | Simulation: 4,000 random feeds, 9 polls each, on HEAD and on `main` | Held. Every row is the same after every poll |
| A post `main` stores that HEAD hides | Simulation: 2,000 random feeds with shared links, 18,000 polls, from an empty store | None. Every row of `main` is also in HEAD, field for field |
| A post stored again although nothing changed | The same 2,000 feeds: 4,759 polls of an unchanged document | 0 rows added |
| Owner that leaves and returns, order, titles that change and change back, bumped dates | Simulation: 1,500 more feeds where entries come and go | No link and title pair was stored twice. 3,558 unchanged polls added 0 rows |
| Rows deleted by hand, and failed reads | Simulation: 2,000 feeds with both | At most 2 copies of one pair, and only where a row had been deleted. The 854 feeds with no deleted row had none |
| Odd titles with no dates | Live: spaces at either end, double spaces, a no-break space, `&` escaped once and twice, an emoji, half a surrogate pair, 5,000 characters | Held. 10 rows after each of 5 polls, in two orders |
| Date and title as they come back from Mongo | Live: dates sent without milliseconds, order reversed between polls | Held. Nothing stored again |
| The state the old code leaves | Live: one row for the link, then the poll | Held. The lost post appears once |
| Seed smaller than the feed | Live: 40 entries on one link, 25 seeded, then the full document, also reversed | 25, then 40, and 40 after two more polls. One new entry with the oldest gone gave 41 |
| Failed read of the stored items | The branch's own test, and the simulation | Held back, not lost, and stored by a later poll that can read. The old validators stay, so the next poll gets the document again |
| Hostile feed | Live: 4.86 MB, 5,000 entries on one link | 33.9 s for the first poll, 4.0 s for the second, 0 rows the second time. Slowest other request: 89 ms |
| Parse cost | 48,000 entries, HEAD and `main` | One link: 313 ms and 304 ms. A link for each: 266 ms and 243 ms |
| Real feeds | 12 public feeds, each fetched once and read by HEAD and by `main` | Every hash and field is the same. Two feeds have shared links, see below |
| New tests against `main` | `sharedLinks.test.ts` on the source of the merge-base | 19 red, 8 green |
| New tests against broken code | 14 breaks of the new code, one at a time | Each one fails at least one test |
| Unit suite, types, lint | `vitest run` in two shards, `tsc --noEmit`, `eslint` on 6 changed source and test files | 145 files, 2,026 tests pass. Clean |
| Generated types | `payload generate:types` on a copy of HEAD | Same file as committed |
| Gates | `gate-poll`, `gate-feeds-add`, `gate-refresh` | All pass |
| CI on PR #60 | Read once | All 9 checks pass |
| A failed read on a real Mongo | Not run: the shared container must not be disturbed | Covered by the stand-in only |
| Production build | Not run here | CI builds it |

**Overall:** the branch does what the issue asks. No feed that works on `main` was found to get worse, and no unchanged post was stored again. The one finding is the wording of a log line.

## Real feeds with shared links

- **Daring Fireball** (`https://daringfireball.net/feeds/main`): 48 entries on 47 links. The sponsor post `[Sponsor] Queue: Your New Contacts App` and the later post `Queue` link to the same page. A new feed on `main` stores only one of them. HEAD stores both. This is the bug of the issue in a feed people read.
- **Environment Canada city weather** (`https://weather.gc.ca/rss/weather/45.403_-75.687_e.xml`): 13 of 14 entries share one link, and the titles hold the weather, such as `Current Conditions: Light Snow, 2.2°C`. This is a real feed for the limit that the PR names.

Two archived copies of the weather feed, 1 h 47 min apart on 2025-06-13, were polled live one after the other. The first gave 15 rows and the second added 3: a new reading, and two forecasts with a new temperature. The other 10 forecasts on that link had new ids and new dates, and were not stored again. `main` would hold 2 rows, and never show a new reading.

**The limit is acceptable.** What is added has a new title, a new date and a new id from the publisher, so it is a new report and not the same post again. A poll can add at most one row for each entry in the document. The cost is a busy feed: the reading changes about every hour, so expect a new post on most polls. That rate is an estimate from one pair of copies. No feed was found whose titles change on every fetch while the content stays the same. A rule for this would need the ids or the dates, which is what #59 was dropped for. The PR text should name this feed in place of "a counter".

## Limits, no action

- A row deleted by hand can bring one post back once more, under the other hash. It stops there.
- When the owner has left and another entry has exactly its date, that entry stays hidden while it is the match. `main` hides it too. The PR lists this.
- A forecast with the same words as an older one on the same link is not shown again. The issue accepts this: same link and same title count as one.
- After the release, each existing feed with a shared link shows its lost posts once, at its next full fetch.
- A hostile feed now adds one row for each entry on one link, where `main` adds one row for the link. With a different link for each entry, `main` already takes one row for each, so the most one feed can add does not move.
- Two adds of one new feed at the same moment, with a different document for each, could store one post twice. This was read in the code and not run.

## Test quality

27 tests added. 19 are red on `main`. The other 8 are green there on purpose: they guard what works today, which the issue asks for. No tautology and no removal test was found. The file says what its stand-in cannot prove and gives the manual step.

## Confirmed Issues

### 1. The log says the poll inserts without the check, but entries on a shared link are held back — LOW

- **Location:** `src/lib/pollFeeds.ts:132`
- **Attribution:** introduced. The text is from `main`, where it was true. This branch made the hold-back and left the text
- **Real-world trigger:** the read of the stored items fails during a poll of a feed with shared links, for example on a lost connection to Mongo. LOW, because only a reader of the log is misled. No post is lost

**Evidence**

```ts
payload.logger.warn(`poll: guidHash pre-check failed for feed ${feedId} (${String(err)}); inserting without it`)
return { known, complete: false }
```

**Failure mode:** in the branch's own test for a failed read, the log says `poll: guidHash pre-check failed for feed f1 (Error: connection reset); inserting without it`. In that same poll two entries were not inserted, and `etag` and `lastModified` were not written. Nothing in the log says so.

**Recommended fix**

```diff
-    payload.logger.warn(`poll: guidHash pre-check failed for feed ${feedId} (${String(err)}); inserting without it`)
+    payload.logger.warn(
+      `poll: guidHash pre-check failed for feed ${feedId} (${String(err)}); inserting without it, except entries that share a link`,
+    )
```

**Remediation brief**

- **Design intent:** the read is only an optimisation for most items, because the unique index refuses a duplicate. An entry on a shared link needs the stored row to pick its hash, so after a failed read it waits for the next poll.
- **Full surface:** `src/lib/pollFeeds.ts:132` only. The comment above the function already says this correctly.
- **Must preserve:** the level (`warn`), the feed id and the error text in the message, and `complete: false`. `src/lib/sharedLinks.test.ts` and `src/lib/pollFeedsConcurrency.test.ts` pin the behaviour.
- **Do not touch:** the hold-back itself. It is what stops a second copy after a failed read.
- **Proof:** no new test, because a test on the words of a log line would guard nothing. `pnpm test src/lib/sharedLinks.test.ts` and `pnpm test src/lib/pollFeedsConcurrency.test.ts` stay green.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- The title rule wins over an earlier date match: right, and a test fails without it.
- The seed picks its owner without reading stored rows: right. The feed is new, so there are none, and the full document gives the same hashes afterwards.
- The second copy of a title in one document is refused by the index and not skipped: same as on `main`, and harmless.
- An item that can never be stored keeps the validators from being written: same as on `main`.

## Before opening the PR

- **CI readiness:** green.
- **Commit hygiene:** one code commit. This review is the only new file.
- **PR text:** name the weather feed as the known case of the limit.

## Verdict

Ready. Nothing blocks the merge. Finding 1 can go in now or be left.
