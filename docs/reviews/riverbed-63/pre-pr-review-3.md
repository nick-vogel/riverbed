# Pre-PR review: riverbed#63 read feed links with `&amp;` or without quotes (adversarial)

**Branch:** `riverbed-63-page-feed-links` vs `origin/main` (merge-base `4f27e79476f904ff9b904bbbc76835bccbf1304b`, `Merge pull request #62 from nick-vogel/riverbed-61-small-ui-bugs-3`)
**Reviewed at:** HEAD `730a5788106d95cd0e1aa74dd82d3103ad196e09` (`riverbed#63 pre-PR review 2`), no uncommitted changes and no untracked files at the start, 6 files total, +427 / −3. The code is `src/lib/feedFetcher.ts` (+15 / −3) and `src/lib/feedFetcher.test.ts` (+38)
**Reviewed against:** `nick-vogel/riverbed#63` and `CLAUDE.md`
**Date:** 2026-12-29
**Reviewer:** Claude Opus 5.6, adversarial pass

## What was verified and how

"Main" is `src/lib/feedFetcher.ts` at the merge-base. "HTML parser" is parse5 8.0.1. "Live" is this lane's own server and database with fixture pages on loopback.

| Check | Method | Result |
| --- | --- | --- |
| Setup: unit suite on the branch head | `pnpm exec vitest run` | 151 files, 2,095 tests pass |
| Promise: each case has a test that fails first | The branch's `feedFetcher.test.ts` against main's code | 17 of its 24 new cases fail there, with at least one for `&amp;`, for a number code, for no quotes, for no quotes at the end of the tag, and for each kind of quote inside the other |
| A site added before under its undecoded address | Live, then `repro/adversarial.test.ts` | **Broke:** finding 1 |
| Character codes by name | Branch and HTML parser side by side, then the repro | **Broke:** finding 2 |
| A page with `<base href>` | Live, then the repro | **Broke:** finding 3 |
| Other ways to write `rel` | Branch and HTML parser side by side, then the repro | **Broke:** finding 4 |
| Control, null and very large codes in the address or the type | 20 links, side by side | Held |
| A decoded address against one typed by hand, also as a redirect target | 19 addresses, each written plain, in decimal codes, and in hex codes without quotes | Held |
| Generated tags: order, quotes, spacing, codes, extra attributes | 20,000 pages of 1 to 3 links, main, branch and HTML parser | Held |
| Broken tags and the same attribute twice | 23 tags, side by side | Held |
| Real pages | 39 pages, one request each | Held |
| Other charsets, and a tag cut off | 6 charset cases and 5 size cases, main and branch | Held |
| Live add: two parameters without quotes, a double submit, a refused address, a refused redirect | `POST /app-feeds/add` with loopback fixtures | Held |

**Overall:** The branch keeps its promise for `&amp;`, number codes, missing quotes and quotes inside quotes. Four LOW breaks are proved, and none blocks the merge. Only finding 1 is new on this branch. The other three give the same result on `origin/main`.

All repros run with one command from the repo root. Its 9 cases fail on the branch head:

```sh
pnpm exec vitest run --config docs/reviews/riverbed-63/repro/vitest.config.ts --root . docs/reviews/riverbed-63/repro/adversarial.test.ts
```

The diffs in findings 2, 3 and 4 were tried together in a scratch copy. All 8 repro cases for them passed, `feedFetcher.test.ts`, `textDecode.test.ts` and the `feedActions` tests stayed green, and the 20,000 generated pages and 39 real pages gave the same result as without them.

## Confirmed Issues

### 1. A site added before under its undecoded address is added a second time — LOW

- **Location:** `src/lib/feedActions.ts:103` and `src/lib/feedActions.ts:113`, reached from `src/lib/feedFetcher.ts:976`
- **On `origin/main` too:** no. Introduced here. Main finds the same undecoded address each time, so it recognises the feed. Main can only get two copies when the decoded address arrives another way, such as an OPML file.
- **Real-world trigger:** a user added a Joomla site by its page address before this change, and adds it by its page address again after. Joomla writes `/?format=feed&amp;type=rss`, and answers `/?format=feed&amp;type=rss` taken literally with a working feed, so main stored that address. A real Joomla site, magazine.joomla.org, does both.
- **Severity:** LOW. The user has to add a site they already have, nothing is lost, and the extra feed can be removed. Upgrade to MEDIUM if production holds many such feeds: count `feeds` whose `url` contains `&amp;`.

**Evidence**

```ts
feedUrl = discovered.feedUrl
```

```ts
canonicalUrl = canonicalizeFeedUrl(feedUrl)
```

**Failure mode** — live, on a page that names `/joomla/?format=feed&amp;type=rss`. The first add used the address main finds and stores. The second add used the page address, and answered `reused: false`. The user then had two subscriptions to the site, and 6 stored articles for 3 real ones:

```
/joomla/?format=feed&type=rss
/joomla/?format=feed&amp;type=rss
```

**Recommended fix** — no code change. Correct the stored rows once, after the release. Count the `feeds` whose `url` contains `&amp;`. For each one, open the decoded address. When it is the same feed, and no other row has it, write the decoded `url` and its `canonicalizeFeedUrl` value. When another row already has it, decide by hand which feed to keep. With a count of zero, there is nothing to do.

**Remediation brief**

- **Design intent:** `canonicalUrl` is the unique key of the shared `feeds` collection, and the poller fetches `url`. Both must name the same address.
- **Full surface:** the stored `feeds` rows, fields `url` and `canonicalUrl`. No other code writes them on an add than `src/lib/feedActions.ts:119` and the create below it.
- **Must preserve:** the two addresses are not always the same feed. A site that obeys its parameters can answer `/?feed=rss2&amp;cat=5` with the whole site and `/?feed=rss2&cat=5` with one category. So do not make the add look up the undecoded address as well: it would attach a user to the wrong feed. The comment above `src/lib/opml.ts:43` describes the same difference.
- **Do not touch:** `src/lib/canonicalizeFeedUrl.ts`. Decoding there would change the key of every stored feed.
- **Proof:** the case `finding 1` in the repro shows the second add. It stays red under the recommended fix, which corrects rows and not code, so the proof of the fix is a count of zero for the query above.

### 2. A character code written by name is not decoded, unless it is on a short list — LOW

- **Location:** `src/lib/textDecode.ts:44`, used at `src/lib/feedFetcher.ts:959` and `src/lib/feedFetcher.ts:974`
- **On `origin/main` too:** yes, with the same wrong address. The ticket promises that "`&amp;` or another character code is decoded once", so the branch leaves part of its first criterion open.
- **Real-world trigger:** a site with an accented letter in its feed address, whose template turns every such letter into a named code, as PHP's `htmlentities` does: `href="/cat&eacute;gorie/feed"`. None of the 39 real pages has one, so this is LOW. Upgrade to MEDIUM if a real site shows it.

**Evidence**

```ts
const named = NAMED_ENTITIES[body.toLowerCase()]
return named ?? m
```

**Failure mode**

| In the page | Branch and main | HTML parser |
| --- | --- | --- |
| `href="/cat&eacute;gorie/feed"` | `/cat&eacute;gorie/feed` | `/cat%C3%A9gorie/feed` |
| `href="/&Eacute;cole/feed"` | `/&Eacute;cole/feed` | `/%C3%89cole/feed` |
| `href="&sol;index.php&quest;format&equals;feed"` | `/news/&sol;index.php&quest;format&equals;feed` | `/index.php?format=feed` |
| `type="application/rss&plus;xml"` | no feed link found | the feed |

**Recommended fix** — add the accented letters and the signs an address uses, and look a name up in its own case first, because `&Eacute;` and `&eacute;` are different letters:

```diff
   reg: '®',
+  sol: '/',
+  quest: '?',
+  equals: '=',
+  num: '#',
+  colon: ':',
+  plus: '+',
+  period: '.',
+  percnt: '%',
+  lowbar: '_',
+  Agrave: 'À',
+  Ccedil: 'Ç',
+  Eacute: 'É',
+  Egrave: 'È',
+  Ntilde: 'Ñ',
+  Auml: 'Ä',
+  Ouml: 'Ö',
+  Uuml: 'Ü',
+  aacute: 'á',
+  agrave: 'à',
+  acirc: 'â',
+  atilde: 'ã',
+  auml: 'ä',
+  aring: 'å',
+  aelig: 'æ',
+  ccedil: 'ç',
+  eacute: 'é',
+  egrave: 'è',
+  ecirc: 'ê',
+  euml: 'ë',
+  iacute: 'í',
+  icirc: 'î',
+  iuml: 'ï',
+  ntilde: 'ñ',
+  oacute: 'ó',
+  ocirc: 'ô',
+  otilde: 'õ',
+  ouml: 'ö',
+  oslash: 'ø',
+  uacute: 'ú',
+  ugrave: 'ù',
+  ucirc: 'û',
+  uuml: 'ü',
+  szlig: 'ß',
 }
```

```diff
-    const named = NAMED_ENTITIES[body.toLowerCase()]
-    return named ?? m
+    const name = Object.hasOwn(NAMED_ENTITIES, body) ? body : body.toLowerCase()
+    return Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : m
```

**Remediation brief**

- **Design intent:** `decodeEntities` decodes once and never throws, and leaves what it does not know as it is. It holds a short list on purpose, because it also runs for every row the reader draws.
- **Full surface:** `src/lib/textDecode.ts:6` and `src/lib/textDecode.ts:44`. The same function decodes titles and summaries in the reader and the demo, and addresses and labels in `src/lib/opml.ts` and `src/lib/opmlExport.ts`. Those get the new names too, which is intended: a title with `&eacute;` shows the letter.
- **Must preserve:** a name in capitals, such as `&AMP;`, still decodes. A capital letter outside the list falls back to its small form. An unknown name stays as written (`leaves unknown named entities verbatim` in `src/lib/textDecode.test.ts`). `Object.hasOwn` is needed so that a name such as `&constructor;` is unknown too.
- **Do not touch:** number codes above the last valid character stay as written, as the tests in `textDecode.test.ts` state.
- **Proof:** the 4 cases under `finding 2` in the repro.

### 3. A relative feed address ignores the page's `<base>` — LOW

- **Location:** `src/lib/feedFetcher.ts:976`
- **On `origin/main` too:** yes, for an address in quotes. For an address without quotes main finds no link, and the branch now finds the wrong address. The add fails on both.
- **Real-world trigger:** add a page that is not the front page, on a site that sets `<base href="/">` and names its feed with a relative address. The front page of the same site works. Of the 39 real pages 2 have a `<base>`, and both give the right address, so this is LOW. Upgrade to MEDIUM if a real site fails.

**Evidence**

```ts
if (href && URL.canParse(href, finalUrl)) return { feedUrl: new URL(href, finalUrl).toString() }
```

**Failure mode** — live, with `<base href="/">` and `href=base.xml` on `/news/page`. Riverbed asked for `/news/base.xml` and reported "HTTP 404". The feed is at `/base.xml`.

**Recommended fix** — the diff also carries the attribute reader that finding 4 uses:

```diff
-const hrefOf = (tag: string): string => {
-  const href = [...tag.matchAll(ATTRIBUTE)].find(([, name]) => name.toLowerCase() === 'href')
-  return decodeEntities(href?.[2] ?? href?.[3] ?? href?.[4]).trim()
-}
+const attributeOf = (tag: string, wanted: string): string => {
+  const found = [...tag.matchAll(ATTRIBUTE)].find(([, name]) => name.toLowerCase() === wanted)
+  return decodeEntities(found?.[2] ?? found?.[3] ?? found?.[4]).trim()
+}
+
+const baseOf = (html: string, pageUrl: string): string => {
+  for (const tag of html.match(/<base\b[^>]*>/gi) ?? []) {
+    const href = attributeOf(tag, 'href')
+    if (href) return URL.canParse(href, pageUrl) ? new URL(href, pageUrl).toString() : pageUrl
+  }
+  return pageUrl
+}
```

```diff
+    const base = baseOf(body, finalUrl)
     const linkTags = body.match(/<link\b[^>]*>/gi) ?? []
```

```diff
-      const href = hrefOf(tag)
-      if (href && URL.canParse(href, finalUrl)) return { feedUrl: new URL(href, finalUrl).toString() }
+      const href = attributeOf(tag, 'href')
+      if (href && URL.canParse(href, base)) return { feedUrl: new URL(href, base).toString() }
```

**Remediation brief**

- **Design intent:** discovery only names an address. `fetchFeed` then fetches it through `guardedFetch`, which checks it like any other address, so a `<base>` on another host needs no check of its own here.
- **Full surface:** `src/lib/feedFetcher.ts:957` to `src/lib/feedFetcher.ts:976`. `src/lib/faviconResolver.ts` resolves the icon address in the same way, and belongs with finding 3 of `pre-pr-review-1.md`.
- **Must preserve:** without a `<base>`, or with one that has no usable `href`, the page's own address after redirects is the base. An absolute address does not change. The first `<base>` with an `href` wins, as in HTML. If the search for `<link>` tags has changed by then, search for `<base>` in the same way.
- **Do not touch:** links inside scripts and comments, which are finding 2 of `pre-pr-review-1.md`.
- **Proof:** the 2 cases under `finding 3` in the repro, and the `fetchAndDiscover` tests in `src/lib/feedFetcher.test.ts`.

### 4. A feed link is missed when `alternate` is not the first word of `rel` — LOW

- **Location:** `src/lib/feedFetcher.ts:973`
- **On `origin/main` too:** yes. Pre-existing, untouched: the branch does not change this line. The ticket names only the address, so this is not a broken promise.
- **Real-world trigger:** a template that writes `rel="home alternate"` or `rel = "alternate"`. None of the 39 real pages has one, so this is LOW. Upgrade to MEDIUM if a real site shows it.

**Evidence**

```ts
if (!/rel=["']?alternate["']?/i.test(tag)) continue
```

**Failure mode** — `<link rel="home alternate" type="application/rss+xml" href="/feed">` gives "no feed link found". So does `rel = "alternate"`. An HTML parser finds `/feed` for both.

**Recommended fix** — with `attributeOf` from finding 3:

```diff
-      if (!/rel=["']?alternate["']?/i.test(tag)) continue
+      if (!attributeOf(tag, 'rel').toLowerCase().split(/\s+/).includes('alternate')) continue
```

**Remediation brief**

- **Design intent:** `rel` is a list of words in any order, and capitals do not matter. The first link that is an alternate, has a feed type and has a usable address wins.
- **Full surface:** `src/lib/feedFetcher.ts:973`. It needs `attributeOf`, so take it after finding 3, or rename `hrefOf` the same way here.
- **Must preserve:** `rel=alternate` without quotes, `rel="alternate home"` and `rel="ALTERNATE"` still match. Dropped on purpose: a tag whose only `rel=alternate` sits in another attribute, such as `data-rel`.
- **Do not touch:** the type check on the next line.
- **Proof:** the 2 cases under `finding 4` in the repro.

### 5. A feed address has no length limit and is parsed twice — MEDIUM

- **Location:** `src/lib/feedFetcher.ts:976`
- **On `origin/main` too:** partly. Main has no limit either, but it parses once and stops at the first broken address. This branch parses twice and goes on after a broken one, so it does more work on the same page.
- **Source:** the reviewer gave this in the final message. I checked it and added it here.

**Evidence**

```ts
if (href && URL.canParse(href, finalUrl)) return { feedUrl: new URL(href, finalUrl).toString() }
```

**Failure mode** — the cost of a parse grows with the address, and the comment above `LINK_MAX` says why. The links inside a feed have that limit, and the address of the feed itself does not.

**Recommended fix**

```diff
-      if (href && URL.canParse(href, finalUrl)) return { feedUrl: new URL(href, finalUrl).toString() }
+      const feedUrl = href && href.length <= LINK_MAX && URL.parse(href, finalUrl)
+      if (feedUrl) return { feedUrl: feedUrl.toString() }
```

**Remediation brief**

- **Design intent:** `LINK_MAX` is the longest address the app reads out of a feed. The address a page gives for its feed follows the same rule. An address over it is skipped like a broken one.
- **Full surface:** `src/lib/feedFetcher.ts:976`, and cases in `src/lib/feedFetcher.test.ts`: an address over the limit is skipped and the next link is used, and an address of exactly the limit still works.
- **Must preserve:** an empty or broken address is still skipped, and the next link is tried. The usual message still comes when there is none.
- **Proof:** the two cases, red and green, and the existing table.

## Reviewed and Dismissed

- held: control, null and very large codes. 20 links ran and none threw. The branch differs from the HTML parser on codes with no use in an address: a null code (`%00` here, a replacement character there), half of a character pair, a code from the old Windows range such as `&#146;`, and a code above the last valid character (left as written, as `textDecode.test.ts` states).
- held: a code without its semicolon, such as `?a=1&#38b=2`, stays as written, as on main. The HTML parser decodes it. That is an error in the page, and none of the 39 real pages has one in its feed address.
- held: a decoded address meets the same checks as one typed by hand. 19 addresses in 3 spellings gave the same answer as typed by hand and as a redirect target, and the same requests as typed by hand. That covers another scheme, host, port or user part, and addresses that start with two slashes or two backslashes. One spelling could not be read as a link at all, because it holds a `>`.
- held: 20,000 generated pages. The branch agreed with the HTML parser on all of them. Main agreed on 10,178, and the branch agrees on each of those too.
- held: broken tags and the same attribute twice. The branch agrees with the HTML parser on each. Main reads 5 that both others do not: a comma or a semicolon directly before `href`, an empty `href` followed by a second one, a title with no closing quote, and `title=` with no value. None is in the 39 real pages.
- held: 39 real pages, fetched once each on 2026-12-29. For 25 no reader finds a feed link. For 12 all agree. The other 2, magazine.joomla.org and mediawiki.org, have `&amp;` in the address, and only the branch reads them as the HTML parser does.
- held: UTF-16 with and without a byte order mark, Latin-1, Shift_JIS, ISO-2022-JP and UTF-8 with a mark each give the right address without quotes. A tag cut off by the end of the page is not read. A page over the size limit is refused whole, as on main, so no address is cut short by it.
- held: live. Two parameters without quotes arrive as two parameters. Two adds of one page at the same time give one feed and one subscription. A private address, named directly or reached by a redirect, is refused.
- cleared: the contract with callers. `src/lib/feedActions.ts:99` is the only caller of `fetchAndDiscover`, it reads `feedUrl` and `error`, and both keep their shape.
- cleared: a page that names a Reddit feed. `src/lib/feedActions.ts:56` rewrites only an address typed by hand to the one Reddit address Riverbed uses, and a discovered one is stored as found. The branch does not change this, and main does the same.
- cleared: a network or database failure midway. The branch adds no request, no write and no promise. `src/lib/feedFetcher.ts:963` still returns every failure as `error`.

## Verdict

Five proven breaks, four LOW and one MEDIUM. Finding 5 blocks the merge. Finding 1 is new on this branch and needs a count of stored rows, not a code change. Findings 2, 3 and 4 are also on `origin/main` and are follow-ups.

## Remediation: 2026-12-29

Scope: finding 5 only. Findings 1 to 4 are LOW and were not part of this pass.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (LOW) | skipped | | | not in this pass |
| 2 (LOW) | skipped | | | not in this pass |
| 3 (LOW) | skipped | | | not in this pass |
| 4 (LOW) | skipped | | | not in this pass |
| 5 (MEDIUM) | `fd9895d` riverbed#63 pre-PR review 3 finding 5: Skip a feed address over the app's limit | red to green: `pnpm exec vitest run src/lib/feedFetcher.test.ts`, the case of 1,025 characters. The case of 1,024 characters passes before and after | 0 | proved by execution |

### What was run on the fix

| Check | Result |
| --- | --- |
| `URL.parse` | In Node since 22.1.0. `package.json` asks for 24.22.3 or later, and the typecheck accepts it |
| `vitest run`, `tsc --noEmit`, `eslint .`, `gate-optimistic-sources` | 151 files, 2,097 tests pass. The others are clean |
| `gate-feeds-add` | All 44 assertions pass |

## Approach decisions

- A feed address that a page gives follows `LINK_MAX`, as the links inside a feed do. An address over it is skipped like a broken one, and the next link is tried.
