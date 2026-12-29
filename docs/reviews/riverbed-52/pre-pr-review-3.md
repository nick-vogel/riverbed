# Pre-PR review: riverbed#52 unusual feeds lose posts or stop other feeds (adversarial)

**Branch:** `riverbed-52-feed-bugs` (PR #54) vs `origin/main` (merge-base `2217cf260e9ff59e8011ae7f9fd7c4b0c866fa8f`, `Merge pull request #27 from nick-vogel/perf/reader-10x-and-river-scroll`)
**Reviewed at:** HEAD `5b87c1de00846dcb33ac07419889ad2ae902040e` (`riverbed#52 pre-PR review 2`), no uncommitted changes, 17 files, +2,013 / -159
**Reviewed against:** `nick-vogel/riverbed#52`, `CLAUDE.md`, `.claude/rules/no-test-database.md`. The open LOW findings of reviews 1 and 2 were read only so that they are not reported again.
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6, adversarial pass

## What was verified and how

"Node 24" is the `node:24` image, v24.22.3, which is the release line the Dockerfile uses (it pins 24.24.0). "Live" is this lane's own dev server and database, on Node 26.3.0. Each body is under the 5 MB cap. Each time is one run.

| Check | Method | Result |
| --- | --- | --- |
| Many short relative links under a long site address | `repro/hostile-links.mjs site39k` with a 1 GB heap, on Node 24 and 26.3.0, against HEAD and `main` | **Broke.** HEAD runs out of memory. `main` reads the same body in 0.6 s |
| The same feed in the poll cycle | Live, server with a 1 GB heap, one ordinary feed due beside it | **Broke.** The worker died on two runs out of two, and the ordinary feed was not polled |
| Many full links with very long host names | `repro/hostile-links.mjs host` on Node 24 | **Broke.** 10.9 s with nothing else running, against 0.08 s on `main` |
| Text from a feed in the new log line | Live refresh, and `repro/adversarial.repro.test.ts` | **Broke.** A guid wrote its own line into the log |
| An Atom date that holds elements | `repro/adversarial.repro.test.ts` | **Broke.** The whole feed fails |
| Slow patterns in the charset and date handling | 5 page heads, 5 feed heads and 4 long `Content-Type` headers built to backtrack, and Atom dates of 4.9 MB | Held |
| Every charset label on plain ASCII, and on windows-1252 punctuation | 44 labels through `TextDecoder` on Node 26.3.0, and 5 again on Node 24 | Held |
| Hash parity with `main` | About 12,000 random feeds with 22 link shapes, 13 dates and 11 labels, HEAD against `main` | Held. All 12,915 items that `main` can store have the same hash and text |
| Deep XML, odd entries, and the next feed after a failed one | 3,000 to 300,000 nested elements, empty entries, `__proto__` elements, on Node 24 | Held |
| Null bytes and lone surrogates | Live, one feed read twice | Held |
| Poll and manual refresh of one feed at one moment | Live, with the claim, and with the claim removed so that both fetch | Held |
| Nine feeds due at once, eight of them broken | Live: HTTP 500, 429, reset, cut body, HTML, empty body, bad gzip, redirect loop | Held |
| Server killed while it stores items | Live, `SIGKILL` after 121 of 801 items | Held |
| The second write of the add | Live: validators lost after the seed, and an older one put back over a newer one | Held |
| Unit suite on HEAD | `pnpm exec vitest run` | 1,990 passed |
| `gate-poll`, `gate-feeds-add` | On this lane's server | Both pass. `gate-feeds-add` first failed on the error overlay that the crash test had left in the dev server, and passed after a restart |

**Overall:** the hash rule, the poll cycle, the crash recovery and the second write of the add all held. The relative-link change did not: it lets one feed take the server down. Fix finding 1 before the merge. Findings 2 and 3 can follow.

**Severity of finding 1:** the rubric keeps HIGH for wrong results, lost user work, tenant isolation, auth and data corruption, so an outage is MEDIUM. It blocks the merge either way.

**The recommended fixes were tried together on a scratch copy.** All three repro tests go green, the 119 existing tests in four affected suites pass (`feedFetcher`, `feedFetcherRebind`, `feedActions`, `pollFeedsConcurrency`), the copy of `feedFetcher.ts` type-checks, and 14,464 random items give the same hash, text and link as HEAD.

## Confirmed Issues

### 1. One feed can take the server down through its links, and stop every other feed — MEDIUM

- **Location:** `src/lib/feedFetcher.ts:751-755`, called for each item at `src/lib/feedFetcher.ts:893`
- **Attribution:** introduced, in `77a1b6d` (`riverbed#52 Store a relative item link as a full URL`). `main` stores the link as it is, and reads the same bodies in 0.6 s and 0.08 s.
- **Real-world trigger:** a publisher who wants to do harm, on a feed that somebody adds or already follows. No ordinary feed was found that does this.

**Evidence**

```ts
if (!link || URL.canParse(link)) return link
const base = siteUrl && URL.canParse(siteUrl) && /^https?:/i.test(siteUrl.trim()) ? siteUrl : feedUrl
return URL.canParse(link, base) ? new URL(link, base).toString() : link
```

**Failure mode:** two forms.

- **Memory.** Each relative link becomes a copy of the whole site address. A site address of 39,000 characters and 180,000 items with the link `a` make a 4.67 MB body, and about 7 GB of links. The process runs out of memory. With a site address of 2.4 MB, the run did not finish in 58 seconds.
- **Time.** Every full link is now parsed, and a host name of many different characters is slow to check. 319 links with 5,000 such characters each took 10.9 s on Node 24. The server answers nobody in that time.

In the live run the poll never wrote the feed's next due time, so the feed stayed due. The poll job stayed claimed until its lease ran out. The next run after that died in the same way. The ordinary feed got its new post only after the hostile feed was made harmless. The dev server restarts its worker by itself. How production restarts, and how much memory it has, was not checked.

A smaller body does less visible damage. A 59 KB feed with 300 relative links made each resolved link longer than the 40,000 characters Payload allows. All 300 items were refused, and the log grew by 11.8 MB in one refresh.

**Recommended fix:** choose the base once for the feed, put a limit on it, and do not parse a link that already has a scheme.

```diff
-const absoluteLink = (link: string | undefined, siteUrl: string | undefined, feedUrl: string): string | undefined => {
-  if (!link || URL.canParse(link)) return link
-  const base = siteUrl && URL.canParse(siteUrl) && /^https?:/i.test(siteUrl.trim()) ? siteUrl : feedUrl
+const LINK_MAX = 1_024
+const LONG_HOST_LINK = /^\s*[\\/]\s*[\\/][^]{256}/
+
+const linkBase = (siteUrl: string | undefined, feedUrl: string): string | undefined =>
+  [siteUrl, feedUrl].find((url) => url && url.length <= LINK_MAX && /^https?:/i.test(url.trim()) && URL.canParse(url))
+
+const absoluteLink = (link: string | undefined, base: string | undefined): string | undefined => {
+  if (!link || !base || link.length > LINK_MAX) return link
+  if (/^\s*[a-z][a-z\d+.-]*:/i.test(link) || LONG_HOST_LINK.test(link)) return link
   return URL.canParse(link, base) ? new URL(link, base).toString() : link
 }
```

```diff
     const siteUrl = textOf(parsed.link)
+    const base = linkBase(siteUrl, finalUrl)
```

```diff
-        url: absoluteLink(link, siteUrl, finalUrl),
+        url: absoluteLink(link, base),
```

With it, on Node 24, the memory body takes 0.7 s and the time body 0.1 s. The worst bodies found against the fix itself are 180,000 links under a base of 1,000 characters (0.9 s, 250 MB) and 6,000 links that start with `//` and a host name of 250 different characters (1.1 s).

**Remediation brief**

- **Design intent:** `fetchFeed` is the one place where a stranger's text becomes items, and the 5 MB body cap is its limit on cost. Work and output must stay in proportion to the body. The hash is made from the raw link, before this function runs, so nothing here can change a hash.
- **Full surface:** `src/lib/feedFetcher.ts:749-755`, `:883` and `:893`. `absoluteLink` has no other caller. The comment at `:749-750` describes the rule and needs the limit added. Add the two bodies, at a small size, to "fetchFeed: a relative item link" in `src/lib/feedFetcher.test.ts:790`.
- **Must preserve:** a full link stays exactly as published, spaces included. A relative link resolves against the site address when that is `http` or `https`, and against the feed's own final address if not. A link that cannot be resolved stays as published. The hash is made from the raw link. "fetchFeed: item hashes stay what they were" and "fetchFeed: a relative item link" pin these.
- **Dropped on purpose:** a relative link of more than 1,024 characters, a link that starts with `//` and has more than 256 characters after it, and every relative link in a feed whose site address and own address are both longer than 1,024 characters. These stay as published, as they are on `main`. When only the site address is too long, the feed's own address is the base.
- **When the fix itself fails:** if neither address can be a base, `linkBase` gives `undefined` and the link is stored as published. No path throws.
- **Do not touch:** the body cap, and the rule that uses the site address before the feed address.
- **Proof:** `node --max-old-space-size=1024 docs/reviews/riverbed-52/repro/hostile-links.mjs site39k` exits 134 now, and prints one line of JSON after. The same script with `host` takes seconds now, and well under one after. The small version is `pnpm exec vitest run --config docs/reviews/riverbed-52/repro/vitest.config.mjs --root . adversarial -t "relative links"`, red now and green after.

### 2. A feed can write its own lines into the server log — LOW

- **Location:** `src/lib/storeFeedItem.ts:64-65`
- **Attribution:** introduced, in `4f69e99` (`riverbed#52 Store long summaries, and log an item that cannot be stored`). `main` logs nothing for a refused item.
- **Real-world trigger:** a feed that wants to mislead the person who reads the log. LOW, because no user sees the log and no program was found that reads it. Review 1 noted the length of this line as a nit. The forged line is new.

**Evidence**

```ts
const name = item.guid || item.url || item.title || item.guidHash
payload.logger.error(`feed ${feed.canonicalUrl}: could not store item ${name} (${String(err)})`)
```

**Failure mode:** an item with a title of 41,000 characters is refused. Its guid holds a new line and then `[12:00:00] INFO: poll: cycle done (due 0, FORGED)`. The live server log then has that text at the start of a line, in the shape of a real one. A guid of any length up to the body cap is also printed in full, each time the feed is read.

**Recommended fix:** print at most 200 characters, as a JSON string.

```diff
-    const name = item.guid || item.url || item.title || item.guidHash
+    const name = JSON.stringify((item.guid || item.url || item.title || item.guidHash).slice(0, 200))
```

**Remediation brief**

- **Design intent:** the line tells the owner which item was refused and why. The feed's address and the start of the guid are enough for that.
- **Full surface:** `src/lib/storeFeedItem.ts:64` only. Both callers, `src/lib/pollFeeds.ts:289` and `src/lib/feedActions.ts:218`, read the return value and not the line.
- **Must preserve:** the order guid, link, title, hash, and the error text at the end. The function still never throws: `guidHash` is always a string, so `slice` is safe.
- **Do not touch:** the choice to log each refused item.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-52/repro/vitest.config.mjs --root . adversarial -t "in the log"`. Red now, green after.

### 3. An Atom date that holds elements still loses the whole feed — LOW

- **Location:** `src/lib/feedFetcher.ts:771-782`
- **Attribution:** pre-existing, untouched. `main` fails on the same body with the same message. It breaks the letter of "A bad Atom date costs that entry its date only".
- **Real-world trigger:** none known. The entry needs an element named `length` inside `<published>` or `<updated>`. LOW: only the feed that does this is hurt, and it is reported as failed.

**Evidence**

```ts
return typeof date === 'string' && Number.isNaN(new Date(date).getTime()) ? date : undefined
```

**Failure mode:** `<published><length>5</length></published>` reaches `rss-parser` as an object. Its `length` passes the parser's own check, and `new Date()` on it throws `Cannot convert object to primitive value`. No entry of that feed is stored.

**Recommended fix:** hand `rss-parser` a date only when it is text.

```diff
-      published: published === undefined ? entry.published : undefined,
-      updated: updated === undefined ? entry.updated : undefined,
+      published: typeof entry.published?.[0] === 'string' && published === undefined ? entry.published : undefined,
+      updated: typeof entry.updated?.[0] === 'string' && updated === undefined ? entry.updated : undefined,
```

**Remediation brief**

- **Design intent:** `FeedParser` hides from `rss-parser` each date that would make it throw. Unreadable text is put back as `pubDate`, because the hash of an entry with no link uses it.
- **Full surface:** `src/lib/feedFetcher.ts:778-782`. Add the case to "fetchFeed: an Atom date that cannot be read" in `src/lib/feedFetcher.test.ts:706`.
- **Must preserve:** a date with an attribute is an object too. `rss-parser` skips it today, so the entry has no date, and it has none after this change either. The hash does not move.
- **Do not touch:** the line that puts unreadable text back as `pubDate`.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-52/repro/vitest.config.mjs --root . adversarial -t "Atom date"`. Red now, green after.

## Reviewed and Dismissed

- held: slow patterns in the charset lookup. The worst of 14 built inputs took 1.5 ms, because the lookup reads only the first 1,024 bytes.
- held: Atom dates of 4.9 MB, and 100,000 unreadable dates in one feed. Under 50 ms and 0.3 s.
- held: an Atom entry that is one text of 4.9 MB. 0.9 s, once per body.
- held: a charset label that changes plain ASCII. Only Shift_JIS changes anything, and only three control characters that no link holds.
- held: windows-1252 quotes and dashes, on Node 24 and 26.3.0. The right characters.
- held: hash parity with `main` over about 12,000 random feeds. The only difference is a relative link that is now full.
- held: link schemes other than `http`, such as `javascript:`, `data:` and `mailto:`. Stored exactly as on `main`.
- held: deep XML up to 300,000 levels. The feed is reported as failed, as on `main`, and the next feed parses.
- held: empty entries, and elements named `__proto__` or `constructor`. Stored with no side effect.
- held: null bytes and lone surrogates. Stored once, and the second reading adds nothing.
- held: a poll and a manual refresh at one moment. One fetch, 21 of 21 items, the right ETag.
- held: the same with the claim removed, where one reading has a refused item. Two fetches, 61 distinct items, and the ETag of the reading that stored everything.
- held: eight broken feeds and one good one in one cycle. 7 failed, 1 rate limited, 1 fetched, each with its own next due time.
- held: a server killed after 121 of 801 items. The old ETag was still there, and the next refresh stored the other 680 with no copy.
- held: an add that dies between the seed and the second write. The next poll reads the feed in full, adds nothing twice, and stores the ETag.
- held: an older ETag written over a newer one by a late second write. The next poll costs one full read and loses nothing.
- cleared: a poll of a new feed before its first subscriber's seed is done. `src/lib/pollFeeds.ts:384` polls subscribed feeds only, and `src/lib/feedActions.ts` creates that subscription after the second write.

## Verdict

**Not ready to merge.** Three proven breaks: one MEDIUM and two LOW. Finding 1 blocks the merge. Findings 2 and 3 are follow-ups.

## Remediation: 2026-12-28

Scope: finding 1 only. No verify agents: it is MEDIUM and proved by execution, and the round ran without subagents.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `c1ace0d` one feed could take the server down through its links | red to green: 6 new unit cases, the repro test (`-t "relative links"`), and `hostile-links.mjs` with `site39k` and `host` | 5 in the source, replacing 1, and 2 in the tests | proved by execution |
| 2 and 3 (LOW) | not worked | | | deferred, not approved for this round. Their two repro tests are still red |

- The recommended diff left two holes, so the fix goes further than it. Both are in Approach decisions.
- Full-size bodies through `fetchFeed` on Node 24 with a 1 GB heap, one run each: `site39k` 0.6 s, `site` 0.3 s, `host` 0.04 s. The control, `ordinary`, takes 0.6 s.
- The worst bodies tried against the fix, run the same way: 180,000 links under a base of about 1,000 characters (0.8 s, 233 MB of heap), and 6,000 links that start with `//` and a host name of 256 different characters (1.1 s). On Node 26.3.0 the slowest was 180,000 links under a host name of 82 different characters (1.8 s, against 0.8 s on Node 24).
- 300,000 random links, sites and feed addresses inside the limits give the same result before and after. 107,404 of them were resolved.
- Typecheck and lint are clean, and 1,996 unit tests pass. `gate-poll` and `gate-feeds-add` pass on this lane's server. The crash in the live poll cycle was not run again.

## Approach decisions

- **The base is chosen once for the feed, and measured after it is written as a URL** (remediation, finding 1). At most 1,024 characters before and after, because a path of 1,000 Chinese characters becomes about 9,000. A site address over the limit gives way to the feed's own address.
- **A base's host name is at most 253 characters, the most DNS allows.** The base is parsed again for every link. With the length limit alone, a host name of 1,000 different characters took 5.1 s for 2,000 links on Node 24. That is about 460 s for 180,000, as an estimate.
- **A link is checked the way `new URL` reads it**, without tabs, new lines and leading control characters. Otherwise one such character hides a scheme or a slow host name from the checks.
