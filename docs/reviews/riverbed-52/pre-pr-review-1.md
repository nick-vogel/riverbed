# Pre-PR review: riverbed#52 Keep one unusual feed from losing posts or stopping the poll

**Branch:** `riverbed-52-feed-bugs` (PR #54) vs `origin/main` (merge-base `2217cf260e9ff59e8011ae7f9fd7c4b0c866fa8f`, `Merge pull request #27 from nick-vogel/perf/reader-10x-and-river-scroll`)
**Reviewed at:** HEAD `0e22d8ea7b1f0967dd47ab36b3b9ac3830f61828` (`riverbed#52 Read feeds and pages that are not UTF-8`), no uncommitted changes, 9 files total, +827 / -157
**Reviewed against:** `nick-vogel/riverbed#52`, the PR body, `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6, 2 code-review agents + verify pass, fresh review

## What was verified and how

"Base" is the merge-base. "Live" is this branch's dev server with a real Mongo, driven by `repro/live-odd-feeds.mjs`.

| Check | Method | Result |
| --- | --- | --- |
| Types, lint, build | `tsc --noEmit`, `eslint .`, `vite build` | clean |
| Unit suite | `vitest run` | 144 files, 1980 tests pass |
| Gates | `gate-poll` (32 assertions), `gate-feeds-add` (44), `gate-refresh` (22), `gate-optimistic-sources`, `gate-module-boundary`, `gate-emdash-oracle`, `gate-capture-consumers` | all pass |
| CI on the PR head | read from GitHub | all jobs pass |
| Item hashes, feed shapes | base and HEAD fetchers side by side on 29 feed shapes | same hashes, except finding 1 and a NUL byte (see Minor) |
| Item hashes, wrong label and one broken byte | repro test on both fetchers, then live | **Broke:** a second, garbled copy is stored (finding 1) |
| Plain ASCII under a wrong label | 59 labels, all printable ASCII plus tab and line breaks | Held: no label changes a character. Shift_JIS and ISO-2022-JP change only control characters that XML does not allow |
| UTF-7, HZ, ISO-2022-KR, ISO-2022-CN | `new TextDecoder(label)` | Held: the label is rejected and passed over, so the text is read as it is today. It is not decoded |
| ISO-2022-JP | unit test, read | Held: decoded by its label |
| UTF-16 with no byte order mark | 6 combinations | 3 held, **3 broke** (finding 6) |
| `Buffer.toString('utf8')` against `TextDecoder` | 200,000 random byte strings | Held: no difference |
| A body cut at the size cap | read | Held: over the cap throws, so nothing is decoded half-cut |
| Validators on a new feed | live | Held: stored after the seed, and the next poll gets 304. With a refused item: none stored, logged, and read in full next time |
| Validators on a manual refresh | live | Held: with a refused item the old ETag stays. The item is stored once the publisher fixes it |
| Validators on the poll path | live, unit | Held |
| One guid twice in a feed | live | Held: one item, no log line, ETag kept |
| Two adds of one feed at once | live | Held: one feed, no duplicate items, ETag stored |
| Duplicate check against the installed source | read `@payloadcms/db-mongodb` and `payload` 4.0.0-beta.15 | Held: one error, the path is the first index key (`feed`), the message is the English string, and the error name is set as a literal, so a minified build keeps it |
| A feed deleted during its fetch | live | Held: counted as failed, two log lines, the other feed was polled, the cycle ended `ok` |
| A retry loop, or a feed never polled again | read | Held: at most one extra write per feed and cycle. If that fails too, the next tick picks the feed up |
| A throw before or after the fetch | repro test | **Broke:** three things are lost (finding 4) |
| New tests at base | tests copied onto the base code | 26 of 39 red. The 13 green ones are regression guards. No tautology and no removal test |
| New tests under mutation | 23 behaviours broken one at a time | 15 caught, 8 not (finding 10) |
| The recommended fixes | `repro/recommended-fixes.patch` on a scratch copy | types and lint clean, 1980 tests pass, all 20 repro tests go green |
| **Not run:** Mongo down for a whole cycle | needs the shared database stopped | see Needs Further Investigation |

**Overall:** The six bugs in the issue are fixed, and each fix held on a real server. One criterion is not met: an item that is stored correctly today can get a new hash, which stores it twice (finding 1). One more feed shape from the same class as bug 4 still cannot be added (finding 2). Fix those two before the merge. The other nine are LOW.

## Approach decisions

- **UTF-8 before the label, by weight and not by perfection.** The branch's rule stays. A body counts as UTF-8 when it holds more whole characters than broken ones. This overturns the all-or-nothing check in finding 1.
- **The characters are counted in a loop, not with `split` and `match`** (remediation, finding 1). On 5 MB of Cyrillic with one broken byte, one run each: 18 ms and about 9 MB more peak memory, against 99 ms and about 185 MB. The answers were the same on the four bodies measured.
- **An object from the parser is read as absent**, through `textOf`, on every field that leaves the fetcher.
- **A raw value is hashed, never a repaired one.** Findings 3, 5 and 7 all keep this.
- **A throw in the poll costs that feed only.** The branch's catch stays. Finding 4 changes what it is told.
- `repro/recommended-fixes.patch` holds all the fixes below in one file. It has no comments, so move the doc comment on `decodeText` back above that function, and update the comments each brief names.

## Confirmed Issues

### 1. One broken byte in a wrongly labelled UTF-8 feed stores its items a second time, garbled — MEDIUM

- **Location:** `src/lib/feedFetcher.ts:505`
- **Attribution:** introduced, in `0e22d8e` (`riverbed#52 Read feeds and pages that are not UTF-8`). The repro is green on the base fetcher and red at HEAD.
- **Real-world trigger:** a server that puts one default charset on every file, which the branch's own comment calls ordinary, and one post whose excerpt was cut in the middle of a character. MEDIUM and not HIGH because both have to be true at once. The PR body names this case as rare. It still breaks the criterion that `guidHash` stays the same for every item that is stored correctly today.

**Evidence**

```ts
if (utf8Mark || (!wide && !isAscii(bytes) && isUtf8(bytes))) return bytes.toString('utf8')
```

**Failure mode:** `isUtf8` is false for the whole body when one byte is wrong. The label then decides for every item, including the ones with nothing wrong. Live, a feed labelled `ISO-8859-1` held one item. A second item with a cut character was published, and the poll reported 2 new items:

```
before: Café ☕      https://x.test/café
after:  Café ☕      https://x.test/café
        CafÃ© â˜•    https://x.test/cafÃ©
        Two          2
```

An item gets a second copy when the text it is hashed from is not plain ASCII. An item with an ASCII guid keeps its hash, but every new one is stored with a garbled title. `fetchPageHtml` uses the same function, so an article page can garble the same way.

**Recommended fix**

```diff
+const mostlyUtf8 = (bytes: Buffer): boolean => {
+  if (isUtf8(bytes)) return true
+  const text = bytes.toString('utf8')
+  const broken = text.split('\ufffd').length - 1
+  const whole = text.match(/[^\x00-\x7f\ufffd]/g)?.length ?? 0
+  return whole > broken
+}
-  if (utf8Mark || (!wide && !isAscii(bytes) && isUtf8(bytes))) return bytes.toString('utf8')
+  if (utf8Mark || (!wide && !isAscii(bytes) && mostlyUtf8(bytes))) return bytes.toString('utf8')
```

Measured on one short paragraph in each of 11 languages, in 19 legacy encodings: none was read as UTF-8. The closest were Thai (11 whole, 38 broken) and EUC-JP (30 whole, 93 broken). Slices of 8 to 32 bytes were misread at most 9 times in 403, so a body with only a few non-ASCII characters can still be misread. That body is then read as it is on `main` today.

**Remediation brief**

- **Design intent:** the fetcher turns bytes into text once, in `decodeText`. Item hashes are made from that text and are the only dedupe key, so any change in decoding for a feed that reads correctly today creates duplicates.
- **Full surface:** `src/lib/feedFetcher.ts:505` and the doc comment above `decodeText`, whose capitalised rule changes from "valid UTF-8" to "mostly UTF-8". Tests: the "still reads UTF-8 as UTF-8" table in `src/lib/feedFetcher.test.ts`. The PR body's "One rare case can go the wrong way" paragraph then goes.
- **Must preserve:** the `isUtf8` fast path, so a valid body that contains a real U+FFFD is still UTF-8. The `isAscii` step, so ISO-2022-JP still reaches its label. Every legacy charset test in `the charset of a text body`.
- **Do not touch:** the label order (Content-Type, XML declaration, meta tag).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-52/repro/vitest.config.mjs fetcher -t "wrong label"`. Three red now.

### 2. A feed whose own title is empty but has an attribute cannot be added — MEDIUM

- **Location:** `src/lib/feedFetcher.ts:891-892`
- **Attribution:** pre-existing, untouched. The base has the same two lines at 794 and 795 (`git show 2217cf2:src/lib/feedFetcher.ts`). The branch wraps `siteUrl` and every item field in the same return object, and leaves these two.
- **Real-world trigger:** adding a feed from a blog with no title, whose template always prints the attribute: `<title type="text"></title>`. Nobody can subscribe to it.

**Evidence**

```ts
feedTitle: parsed.title,
feedDescription: parsed.description,
siteUrl,
```

**Failure mode:** the parser returns `{ $: { type: 'text' } }`. An object is truthy, so the fallback to the feed's address in `src/lib/feedActions.ts:137` does not run, and the feed create is refused. Live, the add answered "feed creation failed", while feeds of the same shape with a title were added. The refusal itself is not logged, so its exact text was not seen. An RSS `<description type="html"/>` also comes back as an object. That half was run at the fetcher only, not live.

**Recommended fix**

```diff
-      feedTitle: parsed.title,
-      feedDescription: parsed.description,
+      feedTitle: textOf(parsed.title),
+      feedDescription: textOf(parsed.description),
```

**Remediation brief**

- **Design intent:** `fetchFeed` is the only place that knows the parser's odd shapes. Everything after it may treat each field as a string or absent.
- **Full surface:** `src/lib/feedFetcher.ts:891` and `:892`. Readers: `src/lib/feedActions.ts:137` and `:161`, and the subreddit title correction in `src/lib/pollFeeds.ts`, which already skips an absent title. Add a feed-level case beside the test "is read as absent in the other fields too", and one for `siteUrl` (finding 10).
- **Must preserve:** a title with an attribute and text. rss-parser already unwraps it before this line.
- **Do not touch:** the `|| feedUrl` fallback. It is right once the value is absent.
- **Proof:** the same command as finding 1 with `-t "attributes and no text"`, then `repro/live-odd-feeds.mjs`, whose `untitled` add must answer `ok`.

### 3. An Atom date with white space around it is dropped, although it can be read — LOW

- **Location:** `src/lib/feedFetcher.ts:758-769`
- **Attribution:** introduced, in `711716a` (`riverbed#52 Lose only the date when an Atom date cannot be read`). On the base the whole feed failed, so this is still better than before.
- **Real-world trigger:** a hand-written Atom template that puts the date on its own line. The Atom format forbids that space, and no live feed that does it was found, so it is LOW. Upgrade to MEDIUM if one is.

**Evidence**

```ts
return typeof date === 'string' && Number.isNaN(new Date(date).getTime()) ? date : undefined
```

**Failure mode:** `new Date('\n 2026-07-16T12:00:00Z\n')` is not a date, so the entry is stored with no `publishedAt`. Live: `publishedAt: null`. The reader sorts undated items last, so every post of such a feed sinks to the bottom. RSS dates do not have this problem, because rss-parser trims them.

**Recommended fix:** try the text as published, then trimmed, and hand the parser the one that reads.

```diff
+      const date = [raw, raw.trim()].find((text) => !Number.isNaN(new Date(text).getTime()))
+      return date === undefined ? { unreadable: raw } : { dates: [date] }
```

**Remediation brief**

- **Design intent:** the subclass hides from rss-parser only the dates that would make it throw, and puts the raw text back as `pubDate`, because entries with no link are hashed from their title and date.
- **Full surface:** both `published` and `updated` in `FeedParser.parseItemAtom`.
- **Must preserve:** the order. The untrimmed text comes first, because a padded date with no time (`\n2026-07-16\n`) already parses today, as local time. Trimming it first gives UTC, which changes the stored date and the hash of an entry with no link.
- **Proof:** the same command with `-t "white space around it"`.

### 4. When the poll throws around a fetch, it loses the Retry-After, the item count, or a Reddit feed's day — LOW

- **Location:** `src/lib/pollFeeds.ts:597`, with `:303` and `:557`
- **Attribution:** introduced, in `7c4ba88` (`riverbed#52 Keep polling the other feeds when one feed throws`). On the base the cycle stopped, `nextDueAt` stayed in the past and the next tick tried again.
- **Real-world trigger:** a short database fault that hits one write and is over by the next one. Rare, and the feed recovers alone, so it is LOW.

**Evidence**

```ts
await record(
  bookkeeping ?? { nextDueAt: nextPollAt(feed, interval, feed.rateLimitedAt != null).toISOString() },
)
```

**Failure mode:** the catch knows only the feed, not how far the poll got. Three results, each from a repro test:

- **The claim throws, so nothing was fetched.** A Reddit feed still moves to its next daily slot, 17.9 hours away in the test and up to 24. The comment calls this "one ordinary interval". A subreddit that was just added is due at once for its first fill, and waits too.
- **The write of what the fetch saw throws after a 429.** The host asked for 20 hours and the feed is due again in about one. The PR body says a `Retry-After` is not lost, which is true only when the schedule write is the one that fails.
- **The same write throws after new items were stored.** The cycle reports 0 new items instead of 2.

**Recommended fix:** for a scheduled fetch, `fetchAndPersistFeed` returns that write's error beside its result. The poll records the schedule first and then throws the error, so the catch still counts and logs it. The catch then runs without bookkeeping only when nothing was fetched, and there a Reddit feed waits one hour. The diff is the `pollFeeds.ts` half of the patch.

**Remediation brief**

- **Design intent:** a throw in the poll is Riverbed's own fault, so the failure count stays and the feed moves one interval. A Reddit feed is fetched once a day, and that limit counts requests, not attempts that never left.
- **Full surface:** the final write in `fetchAndPersistFeed` (`:303`), its result type, both `record` calls in `pollFeed`, the catch in `pollOne`, and the comment above `pollOne`. The two manual callers are `src/app/app-feeds.$id.refresh.ts` and `src/lib/scopeRefresh.ts`.
- **Must preserve:** a manual refresh still throws, because `scopeRefresh` reads the thrown error to skip a feed that no longer exists. The error in the log is the first one. A feed is counted once. Pinned by `a feed that throws` in `src/lib/pollFeedsConcurrency.test.ts`.
- **If the fix itself fails:** when the schedule write throws too, both errors are logged, `nextDueAt` stays in the past and the next tick picks the feed up, as now.
- **Proof:** the same command with `poll` in place of `fetcher`. Three red now.

### 5. A guid that holds only white space leaves one item in the whole feed — LOW

- **Location:** `src/lib/feedFetcher.ts:871`
- **Attribution:** pre-existing, untouched. The base hashes the same text.
- **Real-world trigger:** a template that prints `<guid> </guid>` or puts an empty value on its own line. No live feed was found. Upgrade to MEDIUM if any stored item has such a guid, with this query on `items`: `{ guid: /^\s+$/ }`.

**Failure mode:** `' '` is truthy, so every item is hashed from the same guid. Live, three items with different links were stored as one, nothing was logged and the ETag was kept. With an attribute on the tag, the parser drops the space and the fallback works.

**Recommended fix**

```diff
-      const guid = textOf(it.guid)
+      const rawGuid = textOf(it.guid)
+      const guid = rawGuid?.trim() ? rawGuid : undefined
```

**Remediation brief**

- **Design intent:** guid, then link, then title and date. An empty guid is no guid.
- **Full surface:** `src/lib/feedFetcher.ts:871` only. `itemGuidHash` is right for the values it is given.
- **Must preserve:** a real guid with space around it is hashed untrimmed, as today. The one item such a feed has stored gets a new hash and is stored once more. Say so in the commit message, because the issue asks for hashes that do not move.
- **Proof:** the same command with `-t "only white space"`.

### 6. UTF-16 with no byte order mark is still unreadable in three of six cases — LOW

- **Location:** `src/lib/feedFetcher.ts:496-524`
- **Attribution:** pre-existing, untouched. All six cases fail on the base, and the branch fixes three.
- **Real-world trigger:** none known. XML requires the mark for UTF-16, so LOW.

**Failure mode:** big-endian text labelled `utf-16` is decoded as little-endian. Text that names UTF-16 only in its XML declaration never matches, because each letter has a zero byte beside it. Both end as a parse error, so the feed is marked as failing and nothing wrong is stored.

**Recommended fix:** read the byte order from the first `<`, before the labels.

```diff
+  if (bytes[0] === 0x3c && bytes[1] === 0x00) return new TextDecoder('utf-16le').decode(bytes)
+  if (bytes[0] === 0x00 && bytes[1] === 0x3c) return new TextDecoder('utf-16be').decode(bytes)
```

**Remediation brief**

- **Design intent:** the bytes decide before any label does.
- **Full surface:** `decodeText`, beside the two byte order mark lines.
- **Must preserve:** the `wide` check. It still serves a UTF-16 body that does not start with `<`.
- **Proof:** the same command with `-t "UTF-16"`. Three red now.

### 7. A relative Atom link ignores `xml:base`, so it can become a full address that is wrong — LOW

- **Location:** `src/lib/feedFetcher.ts:737-741`
- **Attribution:** introduced, in `77a1b6d` (`riverbed#52 Store a relative item link as a full URL`). Before, the link was stored relative, which was broken in a way you could see.
- **Real-world trigger:** an Atom feed that sets `xml:base` and uses relative links. A short look at live feeds found two that set `xml:base`, both with full links, so no live feed is known to break.

**Failure mode:** with `xml:base="https://real.test/blog/"` on the entry and `<link href="p/1"/>`, the item is stored as `https://odd.example/p/1`. The right address is `https://real.test/blog/p/1`. Opening, reading and saving the item then go to a page that may not exist.

**Recommended fix:** resolve the feed's `xml:base` against the feed's address, then the entry's against that, and use the result when either is set. Otherwise keep the branch's order. The diff is in the patch.

**Remediation brief**

- **Design intent:** `xml:base` is how Atom names the base of a relative link. RSS has no such rule, so the site link stays the best guess there.
- **Full surface:** `FeedParser` (the feed level needs `buildAtomFeed`, the entry level `parseItemAtom`), `absoluteLink`, and its one call.
- **Must preserve:** a full link stays exactly as published. The raw link is hashed. A `siteUrl` that is not a web address is not used as a base.
- **Proof:** the same command with `-t "xml:base"`.

### 8. An item whose title or link sits inside markup is now stored without it — LOW

- **Location:** `src/lib/feedFetcher.ts:872-873`
- **Attribution:** pre-existing, exposed. On the base these items were refused and never stored (read in the installed source, not run). Now they are stored with the field empty, and once stored a later fix does not fill it in.
- **Real-world trigger:** an Atom entry with `<title type="xhtml"><div>...</div></title>`, which the Atom format allows. The RSS half, `<link href="..."/>`, is a publisher's mistake.

**Failure mode:** live, an entry titled "Less is more" in XHTML was stored with no title. An RSS item with its address in `href` is stored with no address (repro test only).

**Recommended fix:** when the title is an object, join the text inside it, leaving out attributes. When the link is an object, take its `href`. The diff is in the patch.

**Remediation brief**

- **Design intent:** `textOf` protects the store from objects. This adds the text that is there to be read before it gives up.
- **Full surface:** the title and link lines of the item map.
- **Must preserve:** an element with attributes and no text is still absent, not an empty string. No stored hash moves, because these items were never stored.
- **Proof:** the same command with `-t "inside an object"`.

### 9. One Atom link written as text still loses the whole feed — LOW

- **Location:** `src/lib/feedFetcher.ts:757`, where the subclass hands the entry to rss-parser
- **Attribution:** pre-existing, untouched, and not one of the six bugs in the issue. It is the same kind: one odd entry costs every other one.
- **Real-world trigger:** an Atom feed written by hand in the RSS style, `<link>https://...</link>`. The feed is marked as failing, so the loss is visible.

**Failure mode:** rss-parser reads `links[i].$.rel` with no guard, and an element with no attributes has no `$`. The parse throws and no item is stored.

**Recommended fix:** in `FeedParser`, turn a link that is a string into `{ $: { href: link } }` before the parser sees it, for the feed and for each entry. The diff is in the patch. A follow-up issue is fine.

**Remediation brief**

- **Design intent:** the subclass exists to hide from rss-parser the values that make it throw.
- **Full surface:** `parseItemAtom` and `buildAtomFeed`. Both read links.
- **Must preserve:** the choice of the `alternate` link when an entry has several.
- **Proof:** the same command with `-t "text and no attributes"`.

### 10. Six new behaviours have no test that fails without them — LOW

- **Location:** `src/lib/feedFetcher.test.ts:841`, `src/lib/pollFeedsConcurrency.test.ts:335`, `src/lib/feedActions.test.ts:346`
- **Attribution:** introduced. Each behaviour below was broken in a scratch copy, and all 305 feed and poll tests still passed. A control, removing the `isUtf8` rule, turned 2 red.
- **Real-world trigger:** a later edit. The code is right today, so LOW.

**Evidence and recommended fix**

| Behaviour that can break unseen | Test to add |
| --- | --- |
| UTF-16BE byte order mark | a big-endian body with the mark reads `Café` |
| UTF-16 with a label and no mark (`wide`) | the same body, little-endian, labelled `utf-16le`, reads `Café` |
| The 1024-byte window for a charset | a page with a 900-character comment before its meta tag reads `Café` |
| `textOf` on `siteUrl` | a channel with `<link rel="x"/>` gives no `siteUrl` |
| A Reddit feed in the poll's catch | the claim throws for a Reddit feed at a fixed time, and the test states the exact `nextDueAt` from finding 4 |
| The warning when the validators cannot be written | the stand-in records warnings, and the test finds the original error in one |

Two more mutations survive and need no test: the error count and the error name in `isDuplicateItem`. The adapter always sends one error with that name. The path check also survives. Keep it, since it costs nothing, or add a case with the same message on another path.

**Remediation brief**

- **Design intent:** a fallback is tested where it fails, and the original error must still surface.
- **Full surface:** the three test files above. In `pollFeedsConcurrency.test.ts`, the header calls `gate-poll.mjs` "the end-to-end proof", but that gate has no refused item, duplicate in one document or throw. Point to the manual step in `src/test/payloadErrors.ts` for those, as `.claude/rules/no-test-database.md` asks.
- **Must preserve:** the 13 tests that are green on the base. They are regression guards, the hash tests above all.
- **Proof:** break each behaviour, watch its test go red, and restore it.

### 11. Comment hygiene — LOW

- `src/lib/pollFeeds.ts:106-107`: "a throw here would cost the feed its poll and end the whole cycle" → "a throw here would cost the feed its poll"
- `src/lib/pollFeeds.ts:222-223`: "`etag`/`lastModified` rely on ten lines down" → "`etag`/`lastModified` rely on below"
- `src/lib/feedActions.ts:92`: "There are nine such reads and skipping only the two fetch calls" → "Skipping only the two fetch calls"
- `src/lib/feedActions.ts:148-150`: the `etag`/`lastModified` bullet describes fields that are no longer in this object → move it to the write after the seed, or delete it
- `src/lib/feedActions.ts:157`: "the six above" → "the ones above"

## Needs Further Investigation

### A. How long a cycle takes when Mongo is down from start to end

Before, the cycle stopped after the feeds in flight. Now every due feed waits for its own calls to time out, several at a time, and the cycle can end as `ok` with every feed counted as failed. The issue asks for exactly this per feed, so it is not a finding. To settle the length, stop a private Mongo in the middle of a cycle with about 100 due feeds, and compare the time with the job's 20-minute lease.

### B. How often finding 1 can happen

Not measured. A count of the live feeds whose `Content-Type` names a charset other than UTF-8 while their bytes are UTF-8 would size it.

## Reviewed and Dismissed

- **Valid UTF-8 wins over the label:** right. Real text in another charset is almost never valid UTF-8, and obeying a wrong label would change hashes today. Only the all-or-nothing part is a finding.
- **UTF-7 and HZ are not decoded:** no decoder exists for them in the platform, and they are read as they are on `main`.
- **`isDuplicateItem` compares an English message:** the config names no other language, and the local API falls back to English.
- **A failed claim leaves `consecutiveFailures` alone:** deliberate and explained in the code. The fault is not the feed's.
- **An item that is always refused makes its feed read in full on every poll:** the PR body says so, and it is the price of not losing the item.
- **Items beyond the chosen post limit are not offered after an add:** as before, and deliberate.
- **The write of the validators can overlap a poll's write on the same feed:** every feed update has this window. The most it costs is one extra poll.
- **Relative links that are already stored are not repaired:** the PR body says so.
- **A Reddit feed's slot after a normal poll:** unchanged. The moved code computes the same time.

## Minor / nits

- A NUL byte in the first 1024 bytes switches off the UTF-8 rule. XML does not allow one, and no publisher is known to send it.
- A relative link such as `www.site.test/p/1` becomes `https://odd.example/www.site.test/p/1`. It was broken before too.
- A manual refresh answers `ok` when an item was refused. The server log has the line.
- `scopeRefresh` skips a feed that was deleted during its fetch, and the poll counts it as failed with two log lines.
- The log line for a refused item prints a very long guid in full.

## Test quality

Tests added: 38, plus 1 rewritten. Green against the base: 13, all regression guards that stay. Tautologies: 0. Removal tests: 0. Self-computed expectations: 0. The gaps are in finding 10. The two hash tests go red when the resolved link or a changed date text is hashed, so they do guard the rule.

## Before opening the PR

- **CI readiness:** types, lint, build and tests are clean.
- **Commit hygiene:** nothing to drop. This folder is new and not committed.
- **Likely reviewer asks:** the PR body's paragraphs on the rare charset case and on `Retry-After` change with findings 1 and 4.

## Verdict

**Not ready to merge as it stands.** The PR is already open. The gate is findings 1 and 2. Findings 3 to 11 can ship as follow-ups, but the fixes for 3, 5 and 8 are worth having before the merge: they decide what gets stored, and a stored item is not repaired later.

## Remediation: 2026-12-28

Scope: findings 1 and 2 only. No verify agents: both are MEDIUM and proved by execution, and the round ran without subagents.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `03e3c91` one broken byte garbled a wrongly labelled UTF-8 feed | red to green: 3 new unit cases and the 3 repro cases (`-t "wrong label"`). Live: the poll reports 1 new item, not 2, and `Café ☕` keeps its one copy | 1, plus the rewritten doc comment | proved by execution |
| 2 (MEDIUM) | `f13b8ee` a feed with an empty title that has an attribute could not be added | red to green: 1 new unit test and the repro test (`-t "attributes and no text"`). Live: the `untitled` add answers `ok` | 0 | proved by execution |
| 3 to 11 (LOW) | not worked | | | deferred, not approved for this round. The `siteUrl` row of finding 10 is closed by the finding 2 test |

- Finding 1 uses a counting loop in place of the recommended diff, for the memory reason in Approach decisions.
- New regression guards, green before the fix too: windows-874, EUC-JP, EUC-KR and GBK text read by its label, valid UTF-8 whose only non-ASCII character is U+FFFD, and a feed title and description with both an attribute and text.
- Typecheck and lint are clean, and 1,990 unit tests pass. `gate-poll` and `gate-feeds-add` pass on this lane's server.
