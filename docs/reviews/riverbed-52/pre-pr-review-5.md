# Pre-PR review: riverbed#52 re-check of the fix for review 4, and a last look at the branch (adversarial)

**Branch:** `riverbed-52-feed-bugs` (PR #54) vs `origin/main` (merge-base `2217cf260e9ff59e8011ae7f9fd7c4b0c866fa8f`, `Merge pull request #27 from nick-vogel/perf/reader-10x-and-river-scroll`)
**Reviewed at:** HEAD `c3a657d871083670faa8634e326debbab990d0c2` (`riverbed#52 pre-PR review 4 finding 1: record the fix`), no uncommitted changes
**Delta under review:** the fix for `docs/reviews/riverbed-52/pre-pr-review-4.md`, which is one code commit, 2 files, +15 / -2:

- `eef7688b9f427f8e0a3013dc759cd66d89daa96c` `riverbed#52 pre-PR review 4 finding 1: a long link that starts with // was left relative`

`c3a657d` only adds the closure table to review 4. The table names the same code commit. After the re-check, the branch as a whole got one last look: 9 code and test files, +956 / -159.

**Reviewed against:** `nick-vogel/riverbed#52` and review 4
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6, adversarial pass, one reader, no agents

## What was verified and how

"Parent" is `7d8e254` (`riverbed#52 pre-PR review 4`), the commit before the fix. "Node 24" is the `node:24` image, v24.22.3. Other runs are on Node 26.3.0. "Live" is this lane's own dev server with a 1 GB heap limit, and a real Mongo. Each time is one run.

| Check | Method | Result |
| --- | --- | --- |
| The repro of finding 1 | `repro/recheck-4.repro.test.ts` | 3 of 3 green at HEAD. 2 of 3 red on the parent |
| The new unit cases | `src/lib/feedFetcher.test.ts` at HEAD, and against the parent's source | All green at HEAD. The 3 new cases are red on the parent, and the other 84 are green |
| A long `//` link in the app | Live: `repro/live-hostile-poll.mjs` | Closed. The article opens, and the saved markdown holds a full address |
| Which links the changed line lets through | 100,000 random links, at HEAD, on the parent and on `main`, checked against a separate reading of the URL rules | Held. No link whose host part is over 256 characters was resolved |
| What the links that pass can cost | 36 host shapes of at most 256 characters, then two of the slowest kinds as whole feeds just under the 5 MB cap | Held. See "Cost of the slowest links" |
| Item hashes over those links | The same 100,000 links | No hash differs from the parent or from `main` |
| Hostile feeds in the poll cycle | Live: 5 hostile feeds, each with an ordinary feed due beside it | Held. All fetched, none failed, and the server stayed up. Slowest other request: 2.0 s |
| The hostile bodies of review 3 | `repro/hostile-links.mjs` with `site39k`, `site` and `host` | Held. 0.5 s, 0.4 s and under 0.1 s |
| Whole branch: random feeds | 13,034 random RSS and Atom feeds at HEAD and on `main` | Held. No feed fails only at HEAD. Over the 21,223 items of the feeds that `main` can read, no hash differs. The only fields that differ are relative links and long summaries, as intended |
| Whole branch: charset labels | 54 labels, each on UTF-8 text, plain ASCII and random bytes | Held. The first two read as on `main`, and nothing fails |
| Whole branch: real feeds and pages | 20 public feeds (824 items) and 5 public pages, each fetched once and read by HEAD and by `main` | Held. Every item and page is the same |
| Types, lint, unit suite | `tsc --noEmit`, `eslint` on the 9 changed files, `vitest run` in two shards | Clean. 144 files, 1,999 tests pass |
| Gates | `gate-poll`, `gate-feeds-add` | Both pass |
| Production build | `vite build` on a copy of HEAD | Builds. The built server was not started |

**Overall:** finding 1 of review 4 is closed, and no regression from its fix was found. The changed line stopped every host part over 256 characters that was tried. No stored hash moved in any run. The last look at the whole branch found no break.

## Prior-review closure

| Finding of review 4 | Verdict |
| --- | --- |
| 1 (MEDIUM) an ordinary long link that starts with `//` is left relative again | closed by `eef7688` |

The open LOW findings of reviews 1, 2 and 3 were left out on purpose. Nothing seen here makes one of them worse than LOW.

## Cost of the slowest links

A host part of up to 256 characters is let through by design, and it can be slow to check. This pass found a slower kind than review 4 did: half different Chinese characters, half characters that each expand to six. A UTF-16 body holds the most of them, about 9,200 links.

| Links in the body | HEAD, Node 26.3.0 | HEAD, Node 24.22.3 | Parent, Node 26.3.0 |
| --- | --- | --- | --- |
| The slower kind, host only | 3.0 s | 3.5 s | 3.0 s |
| The slower kind, with a path | 3.0 s | 3.2 s | 0.06 s, left as published |
| 256 different Chinese characters, host only | 2.0 s | 2.0 s | 2.3 s |
| 256 different Chinese characters, with a path | 1.9 s | 2.3 s | 0.06 s, left as published |

The heap was at most 95 MB, read once after the feed was parsed, so it is not a peak. Links with a path now cost about what links without one already did, so the most that one feed was seen to cost does not move. It takes a feed built for the purpose. Such a feed can hold the server up for about 3 s in one poll. `main` does not resolve links, so it does not pay this cost: the slower kind in a UTF-8 body takes under 0.1 s there, and 2.1 to 2.2 s at HEAD.

## Limits of this pass

- The random feeds hold many broken dates and empty guids, so `main` could not read 9,417 of the 13,034. Hashes were compared on the rest.
- None of the 20 public feeds showed a relative link, a long summary or a wrongly read charset. They show that ordinary feeds are unchanged, not that the fixes work.
- The last CI run on the PR, all green, is for `0e22d8e` (`riverbed#52 Read feeds and pages that are not UTF-8`). The later commits were not pushed when this was written.

No finding is confirmed in this pass, so the next section is empty.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: a host part of 257 characters or more, behind two or more slashes or backslashes, with tabs, new lines, control characters, a user name or a port. Never resolved in 100,000 random links.
- held: a host part of 256 characters or fewer, in a link within the length limit. Resolved whenever `new URL` can read it, and always to what `new URL` gives.
- held: the slowest links that still pass. About 3 s for a whole feed, the same as before the fix.
- held: item hashes, over random links, random feeds and real feeds.
- held: the live poll with five hostile feeds, each beside an ordinary one.
- held: random RSS and Atom feeds with broken dates, empty guids, attributes, wrong charset labels and long summaries.
- held: every charset label tried, on UTF-8 text, on ASCII and on random bytes.
- held: 20 real feeds and 5 real pages.
- cleared: the production build renames Payload's error class, so a duplicate looks like a failed item. `node_modules/payload/dist/errors/ValidationError.js` sets the name as text, so a rename does not change it.

## Verdict

**No proven break. The branch is safe to merge**, once CI is green on the pushed commits. No finding at MEDIUM or above is open.
