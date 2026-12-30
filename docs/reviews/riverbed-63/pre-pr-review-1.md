# Pre-PR review: riverbed#63 feed links with `&amp;` or without quotes

**Branch:** `riverbed-63-page-feed-links` vs `origin/main` (merge-base `4f27e79476f904ff9b904bbbc76835bccbf1304b`, `Merge pull request #62 from nick-vogel/riverbed-61-small-ui-bugs-3`)
**Reviewed at:** HEAD `81d3fb2c42c7a1ea890044b3670710162d3d8e81` (`riverbed#63 Read feed links with &amp; or without quotes`), no uncommitted changes and no untracked files at the start, 2 files, +51 / −2
**Reviewed against:** `nick-vogel/riverbed#63`, `CLAUDE.md`, `.claude/rules/`. No plan or spec names this issue
**Date:** 2026-12-29
**Reviewer:** Claude Opus 5.6, 1 code-review agent + verify pass

## What was verified and how

"Real pages" are 160 pages fetched read only on 2026-12-29 that answered 200: WordPress, Ghost, Hugo, Jekyll, Substack, Blogger, Squarespace, GitHub releases, YouTube, Tumblr, Shopify, Joomla, MediaWiki, news sites and personal blogs. Medium answered 403, so it is not in the set.

| Check | Method | Result |
| --- | --- | --- |
| Pages that work today | Old and new code on the 160 real pages | `main` gives an address on 114. The new code gives the same one on 109. On the other 5 (Flickr, Wikipedia, ArchWiki, two Joomla sites) it is the same address with its character codes decoded. None is lost |
| Pages that gain a feed | The same run | 13 more, all with addresses without quotes, such as kubernetes.io, etcd.io, helm.sh and jeffgeerling.com |
| New code against an HTML parser | jsdom on 76 of the 160 real pages, and on about 60 odd tags | One real page differs: finding 1. The odd tags are in findings 2 and 4 and under Dismissed |
| Decoding | Odd tags against jsdom | `&copy=`, `&lang=`, `&reg=` and `&lt=` stay as written. A code written twice is decoded once |
| Time of `ATTRIBUTE` with `matchAll` | 24 hostile tags at 120,000, 240,000 and 480,000 characters | No shape grows faster than its length beyond timer noise. The slowest took 8.5 ms |
| New tests against `main`'s code | The test file in a copy that holds `main`'s `feedFetcher.ts` | 16 of the 23 new cases fail there, 7 pass. See Test quality |
| Mutations of the new code | 12 changed copies | 10 turn a test red. The other two are under Test quality |
| Live, add a page through the app | This lane's server, database and mail, signed in with a code | A page with `&amp;` and one without quotes subscribe. So do kubernetes.io, etcd.io/blog and a Flickr page. gohugo.io/news fails (finding 1), and a page with a script before its link fails (finding 2) |
| `gate-feeds-add` | Live, against the same server | All assertions pass |
| Unit suite, typecheck, lint | `pnpm exec vitest run`, `pnpm exec tsc --noEmit`, `pnpm exec eslint src/lib` | 151 files and 2094 tests pass. Both others are clean |
| Other gates | Not run | Only `gate-feeds-add` goes through the changed code with a page address |

**Overall:** The change does what the issue asks, and on real pages it loses nothing. One MEDIUM remains: the feed type is still compared without decoding, so a page on Hugo's own site is not read. `main` has that too, but it is the same cause in the same tag, and the fix is one line. The three LOWs do not block.

| Requirement of the issue | Result |
| --- | --- |
| A character code in the address is decoded once | Met. The names it knows are those in `src/lib/textDecode.ts`, see Dismissed |
| An address without quotes is read, also at the end of the tag | Met |
| A quote of the other kind does not cut the address | Met |
| Pages that work today give the same address | Met on the real pages, apart from the decoding the issue asks for. Some broken tags differ, see Dismissed |
| Each case has a test that fails first | Met |

## Approach decisions

- A tag's attributes are read with the one `ATTRIBUTE` expression and decoded with `decodeEntities`, the decoder the OPML import uses. Findings 1 and 3 reuse both.
- Markup a browser would not read as a link is taken out before the search, in place of guessing from the address whether it is code.

## Confirmed Issues

### 1. A feed link whose type holds a character code is not found — MEDIUM

- **Location:** `src/lib/feedFetcher.ts:974`
- **On `origin/main` too:** yes. Pre-existing, untouched: `git show 4f27e79:src/lib/feedFetcher.ts` holds the same line at 962.
- **Real-world trigger:** add `https://gohugo.io/news/`. Its link is `<link rel="alternate" type="application/rss&#43;xml" href="/news/index.xml"/>`. This was the only one of the 160 real pages with it. A second Hugo site has the same code in an `<a>` tag, so a likely reason, not checked in Hugo's source, is that its templates write `+` this way.

**Evidence**

```ts
if (!/application\/(rss|atom)\+xml/i.test(tag)) continue
const href = hrefOf(tag)
```

**Failure mode** — the address is decoded and the type is not, so the tag is skipped. Live, adding the page failed with "Feed not recognized as RSS 1 or 2." and no feed was added. Typing the feed's own address still works.

**Recommended fix**

```diff
-      if (!/application\/(rss|atom)\+xml/i.test(tag)) continue
+      if (!/application\/(rss|atom)\+xml/i.test(decodeEntities(tag))) continue
```

**Remediation brief**

- **Design intent:** `fetchAndDiscover` takes the first `<link>` that says it is an alternate and an RSS or Atom feed. HTML decodes every attribute value, so the type is compared after decoding, as the address now is.
- **Full surface:** `src/lib/feedFetcher.ts:974`. Add a case to the `reads the feed address` table in `src/lib/feedFetcher.test.ts`: `['a number code in the type', '<link rel="alternate" type="application/rss&#43;xml" href="/feed">', '/feed']`.
- **Must preserve:** every tag that passes the check today still passes, because `application/rss+xml` holds no code to decode. Only the check reads the decoded tag. `hrefOf` must still get the raw one, or an address is decoded twice (the case `a code written twice, decoded once` covers that).
- **If the fix's own path fails:** `decodeEntities` leaves a code it does not know as it is, so the tag is skipped as today.
- **Do not touch:** the `rel` check on the line above, see Dismissed.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-63/repro/vitest.config.ts --root . -t "finding 1"` fails now and must pass after. With the change, the other real pages give the same address as before it.

### 2. A feed link inside a script or a comment can now win over the page's own — LOW

- **Location:** `src/lib/feedFetcher.ts:971` and `src/lib/feedFetcher.ts:955`
- **On `origin/main` too:** partly. `main` also searches scripts and comments, but it skipped these forms because it could not read their address. Introduced here for them.
- **Real-world trigger:** a page whose script builds a feed link before the real one, or a comment that holds an old link without quotes. None of the 160 real pages has a feed link in a script or a comment, so this is capped at LOW. Upgrade to MEDIUM if a real page shows it.

**Evidence**

```ts
const linkTags = body.match(/<link\b[^>]*>/gi) ?? []
```

**Failure mode** — with each of these before `<link rel="alternate" type="application/rss+xml" href="/feed">` on `https://example.com/blog/`:

| Before the real link | `main` | Branch |
| --- | --- | --- |
| a script with `'<link rel="alternate" type="application/rss+xml" href="' + url + '">'` | `/feed` | `/blog/'%20+%20url%20+%20'` |
| a script with a template string and `href=${url}` | `/feed` | `/blog/$%7Burl%7D` |
| `<!-- <link rel=alternate type=application/rss+xml href=/old> -->` | `/feed` | `/old` |

Only the first address is tried, so the add fails. Live, the first form ended in "HTTP 404".

**Recommended fix**

```diff
-    const linkTags = body.match(/<link\b[^>]*>/gi) ?? []
+    const markup = body.replace(/<!--(?:-?>|[\s\S]*?(?:-->|$))|<script(?=[\s/>])[\s\S]*?(?:<\/script|$)/gi, ' ')
+    const linkTags = markup.match(/<link\b[^>]*>/gi) ?? []
```

**Remediation brief**

- **Design intent:** the search should see the links a browser sees. A script and a comment hold none.
- **Full surface:** `src/lib/feedFetcher.ts:971`, and cases in `src/lib/feedFetcher.test.ts` for the three rows above.
- **Must preserve:** the order of the links and every link outside a script or a comment. On the 160 real pages this change alters no address.
- **Dropped on purpose:** a page whose only feed link is in a comment or a script works on `main` when its address is in quotes, and stops working. A browser finds none there either.
- **If the fix's own path fails:** a script or a comment that is never closed runs to the end of the page, as in HTML, and the answer is "no feed link found".
- **Do not touch:** the `ATTRIBUTE` expression. An address with an apostrophe in double quotes must stay valid.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-63/repro/vitest.config.ts --root . -t "finding 2"` fails now and must pass after.

### 3. The site icon reader has the same two faults — LOW

- **Location:** `src/lib/faviconResolver.ts:54` and `src/lib/faviconResolver.ts:56`
- **On `origin/main` too:** yes. Pre-existing, untouched: the branch does not change this file.
- **Real-world trigger:** subscribe to a site with no `/favicon.ico` that names its icon without quotes. In the real pages that is 5 sites: kubernetes.io, etcd.io, helm.sh, regisphilibert.com and one Hugo theme demo. Live, kubernetes.io and etcd.io were added and got no icon.
- **Severity:** the feed works and shows the general feed icon in place of its own.

**Evidence**

```ts
const rel = tag.match(/rel=["']([^"']+)["']/i)?.[1]?.toLowerCase()
if (!rel || !rel.includes('icon')) continue
const href = tag.match(/href=["']([^"']+)["']/i)?.[1]
```

**Failure mode** — an icon address or `rel` without quotes is not read, an address with `&amp;` is requested as written, and an apostrophe cuts it.

**Recommended fix** — move the reader to its own file and use it in both places. New file `src/lib/htmlTag.ts`, with the comment that now stands above `ATTRIBUTE` (as corrected in finding 4):

```ts
import { decodeEntities } from './textDecode'

const ATTRIBUTE = /(?<![^\s"'/])([^\s"'/>=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>][^\s>]*))/g

export const attributeOf = (tag: string, name: string): string => {
  const found = [...tag.matchAll(ATTRIBUTE)].find(([, key]) => key.toLowerCase() === name)
  return decodeEntities(found?.[2] ?? found?.[3] ?? found?.[4]).trim()
}
```

```diff
-    const rel = tag.match(/rel=["']([^"']+)["']/i)?.[1]?.toLowerCase()
-    if (!rel || !rel.includes('icon')) continue
-    const href = tag.match(/href=["']([^"']+)["']/i)?.[1]
+    if (!attributeOf(tag, 'rel').toLowerCase().includes('icon')) continue
+    const href = attributeOf(tag, 'href')
```

In `src/lib/feedFetcher.ts`, `ATTRIBUTE` and `hrefOf` go, and the call becomes `attributeOf(tag, 'href')`.

**Remediation brief**

- **Design intent:** `/favicon.ico` is tried first, and the page's first icon link after it. An icon never makes a subscribe fail.
- **Full surface:** `src/lib/faviconResolver.ts:54-56`, `src/lib/feedFetcher.ts:951-960` and `:975`, the new file, and tests for the icon reader. PR #57 changes `src/lib/faviconResolver.ts` too, so do this after it lands, or as a follow-up.
- **Must preserve:** any `rel` that holds `icon` counts, `apple-touch-icon` included. A broken address is skipped and the next link is tried: keep the `try` around `new URL`.
- **Why a new file:** `src/lib/faviconResolverReddit.test.ts` replaces the whole `./feedFetcher` module, so a reader exported from there would be missing in that test.
- **Do not touch:** the image check in `sniffImageMime`.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-63/repro/vitest.config.ts --root . -t "finding 3"` fails now and must pass after. With the fixes for findings 1 to 3 applied in a copy, all 6 repro tests and the 263 tests in the feed, favicon and decoder files pass.

### 4. Comment hygiene — LOW

- `src/lib/feedFetcher.ts:952-953` — "Whole attributes are matched, so `data-href` or a title that holds `href=` is never read as the href." → "Whole attributes are matched, so `data-href` is never read as the href, and neither is `href=` in a title, unless the title also holds a `>`, which ends the tag early." New on this branch. `<link … title="a href=/wrong > b" href="/feed">` gives `/wrong`.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Broken tags that `main` reads and the branch does not: a title with no closing quote (`title="Blog href="/feed"`), an empty value without quotes before the address (`title= href="/feed"`), an empty `href` followed by a second one, `href` with two different quotes, and an address only in `data-href`. An HTML parser finds no usable address in these either, and none of the 160 real pages has one.
- Template leftovers without quotes, such as `href={{url}}`, and curly quotes (`href=“/feed”`): read as an address, as an HTML parser does. `main` skipped them. With quotes, `main` reads a leftover too. None in the real pages.
- `href=` with no value before `rel` or `type`: the next attribute is read as the address. An HTML parser does the same and then drops the link. None in the real pages.
- A title with `>` before the address: the tag is cut and the link is missed, on `main` too.
- Two `href` values: the first one wins, as on `main` and in HTML.
- Uppercase, line breaks inside the tag, no space between attributes, and quotes inside a title: the same address as an HTML parser.
- Codes outside the list in `src/lib/textDecode.ts` (`&eacute;`, `&sol;`), and codes without a semicolon: left as written, as on `main`. The decoder keeps a short list on purpose, and none of the 76 pages compared with an HTML parser has one in a feed address.
- `rel="home alternate"` and `rel = "alternate"`: not matched, on `main` too. No real page lost a feed to this.
- A feed already stored under an address with `&amp;`: adding the page again subscribes to the right address as a second feed. That is the fix working.

## Minor / nits

- `&nbsp;` at the end of an address is trimmed, and codes 128 to 159 are not mapped to the characters HTML uses. Neither occurs in the 76 pages compared with an HTML parser.

## Test quality

Tests added: 23 cases. Green against `main`: 7. Tautology shapes found: 0. Removal tests: 0.

- The 7 are a plain `&`, capital letters, no space before `href`, `href=` inside another value, an empty `href` and then a good link, empty, and empty without quotes. Keep them: they hold the rule that pages that work today keep their address, and each fails under at least one mutation of the new code.
- Without the check for a separator before a name, every test still passes. That check only saves time, and a test on time would be unreliable, so none is asked for.
- Ending an address without quotes at a quote also passes every test. An HTML parser keeps the quote, as the code does. No real page depends on it.

## Before opening the PR

- **CI readiness:** unit suite, typecheck and lint are clean here. PR #64 is already open, and its checks pass at this HEAD.
- **Commit hygiene:** one commit, nothing to drop. This doc and `docs/reviews/riverbed-63/repro/` are new and uncommitted.
- **Likely reviewer asks:** the icon reader (finding 3).

## Verdict

Not ready until finding 1 is fixed. The branch meets each requirement of the issue and breaks no real page that was checked. Findings 2 and 4 are small enough to go with finding 1. Finding 3 can be a follow-up after PR #57.

## Remediation: 2026-12-29

Scope: finding 1 only. Findings 2, 3 and 4 are LOW and were not approved for this pass.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `eb14fa8` riverbed#63 pre-PR review 1 finding 1: Find a feed link whose type holds a character code | red to green: `pnpm exec vitest run src/lib/feedFetcher.test.ts`, and the repro test for finding 1 | 0 | proved by execution |
| 2 (LOW) | skipped | | | not approved |
| 3 (LOW) | skipped | | | not approved |
| 4 (LOW) | skipped | | | not approved |

### What was run on the fix

| Check | Result |
| --- | --- |
| Live, add `https://gohugo.io/news/` through the app, one try | "Feed added." The feed is stored as `https://gohugo.io/news/index.xml` with 24 items and one subscription |
| Code before and after the fix on 32 real pages, fetched again on 2026-12-29, among them WordPress, Ghost, Substack and GitHub releases | The same result on 31: the same address on 29 and no address on 2. gohugo.io/news is the other one, and now gives its feed |
| `gate-feeds-add` | All 44 assertions pass |
| `vitest run`, `tsc --noEmit`, `eslint .`, `gate-optimistic-sources` | 151 files, 2,095 tests pass. The others are clean |
