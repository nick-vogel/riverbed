# Pre-PR review: riverbed#52 re-check of the fix for review 3 (adversarial)

**Branch:** `riverbed-52-feed-bugs` (PR #54) vs `origin/main` (merge-base `2217cf260e9ff59e8011ae7f9fd7c4b0c866fa8f`, `Merge pull request #27 from nick-vogel/perf/reader-10x-and-river-scroll`)
**Reviewed at:** HEAD `efa41b542961120d1db917769226743ae32048a7` (`riverbed#52 pre-PR review 3 finding 1: record the fix`), no uncommitted changes
**Delta under review:** the fix for `docs/reviews/riverbed-52/pre-pr-review-3.md`, which is one code commit, 2 files, +57 / -7:

- `c1ace0dbf131f9c4b58d65d88506ec3d8c13197d` `riverbed#52 pre-PR review 3 finding 1: one feed could take the server down through its links`

`efa41b5` only adds the closure table to review 3. The table names the same code commit.

**Reviewed against:** `nick-vogel/riverbed#52` and review 3
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6, adversarial pass, one reader, no agents, re-check only

## What was verified and how

"Parent" is `36a16fa` (`riverbed#52 pre-PR review 3`), the commit before the fix. "Node 24" is the `node:24` image, v24.22.3. Other runs are on Node 26.3.0. "Live" is this lane's own dev server on Node 26.3.0 with a 1 GB heap limit, and a real Mongo. Each body is under the 5 MB cap. Each time is one run.

| Check | Method | Result |
| --- | --- | --- |
| The hostile bodies of finding 1 at HEAD | `repro/hostile-links.mjs` with `site39k`, `site` and `host`, 1 GB heap, on Node 24 and 26.3.0 | Closed. At most 0.7 s, 0.4 s and 0.1 s |
| The same bodies on the parent | `site39k` and `host`, on Node 26.3.0 | Red, as it should be: exit 134, and 10.5 s |
| The small repro test | `repro/adversarial.repro.test.ts`, "relative links" | Green at HEAD |
| The hostile feeds in the live poll cycle, with an ordinary feed due beside each | `repro/live-hostile-poll.mjs`, 5 hostile feeds, run twice | Closed. See "The live poll" |
| Bodies built against the new limits | 22 shapes on Node 24, 13 of them again on 26.3.0 at HEAD and on `main` | Held. See "Cost of the new limits" |
| 20 chosen links and site addresses | HEAD, parent and `main` | **Broke.** A long `//` link is no longer resolved (finding 1). The other differences are under "Reviewed and Dismissed" |
| 200,000 random links, some over the limits | HEAD against the parent | No hash differs. Every link that differs starts with `//`, is over 1,024 characters, or starts with `http:` or `https:` and cannot be read alone |
| A long `//` link in the app | Live: open the article, then save it | **Broke.** The article does not open, and the saved markdown holds the `//` link |
| Types, lint, unit suite | `tsc --noEmit`, `eslint` on the 2 changed files, `vitest run` in two halves | Clean. 144 files, 1,996 tests pass |
| Gates | `gate-poll`, `gate-feeds-add` | Both pass |

**Overall:** finding 1 of review 3 is closed, in single runs and in the live poll cycle. No body was found that costs far more than the limits allow. The fix has one regression: a link that starts with `//` is judged by its whole length and not by its host, so an ordinary long one stays relative. The cure is a one-line change. Make it before the merge.

## Prior-review closure

| Finding of review 3 | Verdict |
| --- | --- |
| 1 (MEDIUM) one feed can take the server down through its links | closed by `c1ace0d`, with one regression (finding 1 below) |
| 2 and 3 (LOW) | not worked and not re-checked. Their repro tests are still red, as review 3 says |

## The live poll

Each hostile feed was due together with an ordinary feed that had one new post. In all ten cycles both feeds were fetched, none failed, both new items were stored, the hostile feed got its next due time, and the server stayed up.

The last column is the slowest answer to another request during the cycle, from the second run. The first run sent those requests to a path that did not wait for the poll, so its times are not used.

| Hostile feed | Cycle | Slowest other request |
| --- | --- | --- |
| `site39k`, 180,000 relative links under a site address of 39,000 characters | 4.3 s | 0.6 s |
| `site`, 90,000 relative links under one of 2.4 MB | 3.6 s | 0.3 s |
| `host`, 319 full links with host names of 5,000 characters | 3.7 s | under 0.1 s |
| `slowBase`, 175,000 relative links under a host name of 82 different characters | 5.9 s | 2.0 s |
| `slowLinks`, 6,000 `//` links with host names of 256 different characters | 3.4 s | 1.3 s |

The cycle time holds more than the feed: the poll also looks for missing favicons. Each hostile feed repeats a link that it already holds, so that the shared Mongo is not flooded. The crash on the parent was not repeated live. The same body crashes the parent in a plain process with the same heap limit.

## Cost of the new limits

The worst bodies found, on Node 26.3.0. The heap is read once, after the feed is parsed, so it is not a peak.

| Body | HEAD | `main` |
| --- | --- | --- |
| 190,000 short links, ordinary site address (the control) | 0.5 s, 80 MB | 0.4 s, 68 MB |
| The same under a slow host name and a path of 700 characters | 2.0 s, 241 MB | 0.4 s, 71 MB |
| The same under a path of 1,000 characters | 0.7 s, 246 MB | 0.4 s, 71 MB |
| 6,400 `//` links, each with 256 characters that expand when read | 1.6 s, 29 MB | 0.1 s, 19 MB |

This is more than `main` uses, but it has a ceiling. On Node 24 the slowest of the 22 shapes took 1.3 s. Database growth was not measured for a feed whose links are all different.

## Approach decisions

- **The limits of review 3 stay:** 1,024 characters for a base and for a link, and 253 for the host name of a base.
- **The limit on a `//` link belongs to its host.** Only the host is slow to check. The path is already limited by the 1,024 characters of the whole link.

## Confirmed Issues

### 1. An ordinary long link that starts with `//` is left relative again — MEDIUM

- **Location:** `src/lib/feedFetcher.ts:771`
- **Attribution:** introduced by the fix, in `c1ace0d`. The parent resolves the link. `main` stores it as published, so this is a gain of the branch that the fix lost.
- **Real-world trigger:** a publisher whose item links start with `//`, and whose post has a long address. Feeds with `//` links are real: the [Go blog](https://golang.org/issue/17961) had them, and a reader could not open its posts. A headline in Hindi or Russian becomes long when it is written in a link, because each letter takes 6 to 9 characters. A long tracking query does the same. No live feed with both was looked for. MEDIUM, because it needs only ordinary input and breaks "A relative item link is stored as a full URL".

**Evidence**

```ts
if (/^[a-z][a-z\d+.-]*:/i.test(seen) || /^[\\/]{2}[^]{257}/.test(seen)) return link
```

**Failure mode:** `[^]{257}` counts every character after the `//`, so the path and the query count as host. `//site.example/news/` and a Hindi headline of about 55 characters is over the limit, and is stored with no `https:`. A shorter post in the same feed is stored in full.

In the live run, a long and a short `//` link pointed to the same article text on one server. The short one opened. The long one answered `failed`, and its saved markdown held a link that starts with `//`, which is not a web address in a vault.

**Recommended fix:** count only the host, which ends at the next slash, `?` or `#`.

```diff
-  if (/^[a-z][a-z\d+.-]*:/i.test(seen) || /^[\\/]{2}[^]{257}/.test(seen)) return link
+  if (/^[a-z][a-z\d+.-]*:/i.test(seen) || /^[\\/]{2,}[^\\/?#]{257}/.test(seen)) return link
```

`{2,}` is needed because `new URL` skips extra slashes. Without it, `////` and a long host name would pass the check.

Tried on a scratch copy: all three new repro tests are green, and 150 existing tests in six files pass (the `feedFetcher`, `feedActions` and `pollFeedsConcurrency` suites). The hostile bodies of review 3 take the same time as at HEAD. The worst body built against this change is 6,400 links with a slow host name and a path. It takes 1.4 s on Node 24, against 1.2 s for the same host names without a path at HEAD.

**Remediation brief**

- **Design intent:** a host name of many different characters is slow to check, and a feed can hold thousands of them. The pattern keeps such links away from `new URL`. Paths and queries are cheap.
- **Full surface:** `src/lib/feedFetcher.ts:771` only. `absoluteLink` has one caller, at `:912`. Add a long path and a long query to "fetchFeed: a relative item link" in `src/lib/feedFetcher.test.ts`, and `////` with a long host to the case at `:848`.
- **Must preserve:** a `//` link whose host is over 256 characters stays as published, also when tabs, new lines or control characters hide it. The case at `src/lib/feedFetcher.test.ts:848` pins that. The hash is made from the raw link and does not move.
- **Dropped on purpose:** nothing. A long host behind three or more slashes was left as published before, and still is.
- **When the fix itself fails:** a link that passes the check and cannot be resolved is stored as published, by the line below. No path throws.
- **Do not touch:** `LINK_MAX`, `HOST_MAX` and `linkBase`.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-52/repro/vitest.config.mjs --root . recheck-4`. Two red and one green now, all three green after. For the app, `node docs/reviews/riverbed-52/repro/live-hostile-poll.mjs` prints `"open":"failed"` for the long link now, and should print `"open":"ok"` after. That was not run with the fix.

## Reviewed and Dismissed

- held: 22 bodies built against the limits, among them characters that expand, stacked accents, many short host labels, long runs of `../`, and one-byte charsets. The slowest took 2.0 s.
- held: the live poll with five hostile feeds.
- held: a site address with spaces around it, in capitals, with a user name, with a query, in Cyrillic, or with no `https:`. The same result as on the parent.
- held: links such as `?p=1`, `#a`, `/a:b`, `title: sub` and `https:/site/a`. The same result as on the parent.
- held: item hashes. None of 200,000 random links changed its hash.
- cleared: a relative link over 1,024 characters stays relative. Review 3 dropped this on purpose, and a headline would need well over 100 letters in Hindi to reach it.
- cleared: `https:` with nothing after it, or `https:?p=1`, stays as published, where the parent resolved it. No publisher is known to write this, and `main` stores the same.

## Test quality

The fix added 6 test cases and widened one. The finding above is a missing case: the test for a very long host has no `//` link with a short host and a long path. The new timing test allows 1 s, and the work now takes far less.

## Verdict

**Not ready to merge.** Finding 1 of review 3 is closed. One regression is open, at MEDIUM, and it blocks the merge. The fix is one line and is already tried.

## Remediation: 2026-12-28

Scope: finding 1 only. No verify agents: it is MEDIUM and proved by execution, and the round ran without subagents. The open LOW findings of reviews 1, 2 and 3 were not worked.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `eef7688` a long link that starts with // was left relative | red to green: 3 new unit cases, and `recheck-4` (2 red, then 3 green). `live-hostile-poll.mjs` prints `"open":"ok"` for the long link | 0 | proved by execution |

- The recommended diff was applied as written. The case for a very long host now also covers `////`, backslashes, a user name and a port, each one character over the limit. Eight wrong versions of the pattern each fail a unit test.
- 200,000 random links give the same result before and after, except 23,087. Each of those starts with two slashes, has a host part of at most 256 characters, and is now what `new URL` makes of it. No hash differs.
- The live poll ran once with the fix, on Node 26.3.0 with a 1 GB heap. All five hostile cycles fetched both feeds and stored both new items, and the server stayed up. The slowest other request took 1.9 s, in `slowBase`. The long `//` link opened, and its saved markdown holds a full address.
- Typecheck and lint are clean, and 1,999 unit tests pass in 144 files. `gate-poll` and `gate-feeds-add` pass on this lane's server.

The worst bodies found with the host part at its limit of 256 characters, through `fetchFeed` with a 1 GB heap. Each body is about 4.76 MB, just under the cap, and each time is one run, unless the table says otherwise, on a Mac that was also doing other work. The heap is read once, after the feed is parsed, so it is not a peak.

| Links in the body | Node 24.22.3 | Node 26.3.0 | Heap at most |
| --- | --- | --- | --- |
| Host only, 6,263 links. At `efa41b5`: 1.2 s and 1.4 s | 1.2 s | 1.4 s | 28 MB |
| A user name, a port, backslashes, or hidden tabs and new lines | 0.9 to 1.2 s | 1.1 to 1.5 s, two runs of each | 35 MB |
| Host and a path of 765 Chinese characters, 1,612 links | 0.4 s | 0.5 s | 30 MB |
| Host only, in a UTF-16 body, which holds 8,778 links. At `efa41b5`: 1.7 s and 2.0 s | 1.7 s | 1.9 s | 34 MB |
| Host one character over the limit, behind `////` | 0.06 s | 0.05 s | 25 MB |

A host with a path was left as published at `efa41b5`, in under 0.1 s. It now costs about what a host with no path already did, so the ceiling of a feed does not move. The slowest body tried is still 184,666 short relative links under a slow site address: 2.0 s on Node 26.3.0, at `efa41b5` and with the fix.
