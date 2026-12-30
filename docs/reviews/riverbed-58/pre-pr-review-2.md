# Pre-PR review: riverbed#58 keep every Atom post that shares a link (adversarial)

**Branch:** `riverbed-58-shared-links` (PR #60) vs `origin/main` (merge-base `2f07ad1739f9bb27bd7134addb68ca08f2d4335e`, `Merge pull request #54 from nick-vogel/riverbed-52-feed-bugs`)
**Reviewed at:** HEAD `19716cab15b0b472b41f62d9012fd51c09956bd2` (`riverbed#58 pre-PR review 1`), no uncommitted changes and no untracked files, 8 files total, +519 / -17
**Reviewed against:** `nick-vogel/riverbed#58` and the repo's own rules
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6, adversarial pass, one reader, no agents

## What was verified and how

"Real Mongo" is the real parser, add, poll and unread code on this lane's own database, with a local feed server. "In memory" is the same code over an array. "Old code" is the source of the merge-base. Counts are from these runs only.

| Check | Method | Result |
| --- | --- | --- |
| Killed while storing | Real Mongo: 400 entries on one link, process killed at write 1, 2, 150 and 151, then polled twice. In two of the four, three new entries had arrived and two had left | Held. Every entry there once, 0 copies |
| Failure after each write | In memory: 120 cases (stop before or after each of 5 writes, or not at all, old row or none, 5 next documents) | Held. 0 copies, 0 missing |
| Two adds at one moment | Real Mongo, two copies of the code: 6 runs, newest first and oldest first | Held. 25 rows after the adds, 30 after the next poll, 0 copies |
| An add by old code and one by new code at one moment | Real Mongo: 6 runs | Held. Same counts |
| A refresh during an add | Real Mongo: 6 runs, the refresh stored 13 to 18 of the 30 rows | Held. 30 rows, 0 copies |
| Two polls at one moment | Real Mongo, the per-feed claim removed on purpose: 8 runs, 4 with old code as one side. In 7 of them both sides stored rows | Held. 30 rows, 0 copies |
| Old and new code in turns | Real Mongo: 4 feeds, 9 polls each. In memory: 1,500 feeds, 12,000 polls | Held. 0 copies, and no post is missing after the next poll by new code |
| History floor and unread | Real Mongo: feed added and polled by old code, everything read, then polled by new code | See "What a reader sees" |
| Hostile titles | Real Mongo: 12 sets of titles, with and without dates, 4 polls each | One extra copy in one shape, see "Limits" |
| 1,500 entries on one link | Real Mongo, one run | Stored in 6.0 s, up to 2 s of which is the wait between two requests to one host |
| Readers of `guidHash` | Search of `src` and `scripts`, each reader opened | None reads the format of the hash or works it out again |
| Unit tests | `sharedLinks`, `pollFeedsConcurrency`, `feedActions`, `feedFetcher`, `jobProvenance` | 150 pass |
| Gates | `gate-poll`, `gate-refresh`, `gate-feeds-add` | All pass (32, 22 and 44 checks) |
| CI on PR #60 | Read once | All 9 checks pass |

**Overall:** no proven break that blocks the merge. No ordinary feed was found whose posts are stored again or hidden by this change. The cases that do go wrong need a rare chain of events or a feed nobody was found to publish, so they are listed as limits.

## What a reader sees after the release

Old posts do show up as unread, once per feed, at the first full read after the release. The history floor holds, so the number is bounded. In each case the reader had read everything before the poll.

| Entries in the feed | Posts to start with | New rows | New unread |
| --- | --- | --- | --- |
| 60 | 25 | 59 | 24 |
| 60 | 10 | 59 | 9 |
| 120 | 50 | 119 | 49 |
| 20 | 25 | 19 | 19 |
| 60 | subscription with no floor | 59 | 59 |

So a subscription with a floor gets at most the chosen number less one from before the add, plus each lost post published since the add that is still in the feed, plus each entry with no date. The last two were read in the code and not run. A subscription with no floor gets every lost post that is still in the feed. The poll after that added 0 rows in all five cases. This is what the issue asks for, and the PR text should say it.

## Limits, no action

Each of the first four gives a wrong result in a run, and each was left out of the findings because no real feed and no likely way to it was found.

- **The first entry is refused once, and is gone or no longer first at the next poll.** The entry that is first then is stored a second time, once. Seen in memory with one failed insert. It needs one insert to fail while the ones after it succeed, and the feed to change in that way before the next poll. When a new entry arrives on top, which is the usual change, nothing is stored twice.
- **Half a surrogate pair in the first title, and no date.** The database returns a different character, so the title no longer matches and that post is stored once more on the second poll. Polls three and four add nothing. With a date it is found by the date.
- **A refresh that reads before an add has written its first row, on a feed that lists oldest first.** One post is stored twice. Seen in memory in 3 of 4 timings, and not in 3 runs on real Mongo. One process waits 2 s between two requests to one host, so it needs two processes or a very slow add.
- **Two first adds of one feed, with a new post published between their two reads.** The new post stays hidden until the feed is next read in full. Seen in memory, with no copy.
- **Titles of `type="xhtml"`.** The parser gives no title for them, on `main` too, so two such posts with one link still count as one. This is the one place where the first line of the issue is not met to the letter.
- **A title over 40,000 characters.** Payload refuses it on each poll. The other entries are stored once. The code then keeps the old `etag`, so the feed is read in full each time (read, not run).
- **Opening a post on a shared link.** The article text comes from the link, so each post of a one-page changelog opens the same page. Read in the code, not run.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: a process killed in the middle of storing, at four points on real Mongo and 120 in memory.
- held: two adds, an add and a refresh, and two polls at one moment on real Mongo, 26 runs.
- held: old and new code on one feed, in turns and at one moment.
- held: the history floor. A second reader who adds the same feed after the lost posts are in gets 25 unread for a choice of 25.
- held: titles with control characters, a null byte written as a character reference, `$where`, `__proto__`, text that looks like a query, direction marks, and two spellings of one accented letter. Each is a row of its own, stored once.
- held: two titles of 40,000 characters that differ only in the last one. Two rows, stored once.
- held: titles as `type="html"` and in CDATA. Both posts are stored, where `main` stores one.
- cleared: `scripts/check-indexes.mjs:50` and the gates use the hash only as a unique value, and `src/lib/conversionCache.ts:13` only names it in a comment.
- cleared: the add takes its owner from the seeded items only (`src/lib/feedActions.ts:219`). It sorts them newest first, so two adds of one document pick the same owner in any feed order.
- not run: a server of the old code beside one of the new code. Both versions ran in one process on real Mongo in its place.
- not run: the production build. CI builds it.

## Verdict

No proven break. The branch is safe to merge. The one LOW of review 1 is still open and does not block.
