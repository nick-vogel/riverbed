# Pre-PR review: riverbed#63 re-check of the fix for review 3 (adversarial)

**Branch:** `riverbed-63-page-feed-links` vs `origin/main` (merge-base `4f27e79476f904ff9b904bbbc76835bccbf1304b`, `Merge pull request #62 from nick-vogel/riverbed-61-small-ui-bugs-3`)
**Reviewed at:** HEAD `c995041f1e6cc6b0209abff9b3ed08d86325a3cf` (`riverbed#63 pre-PR review 3 finding 5: Record the fix in the review`), no uncommitted changes and no untracked files at the start, 8 files total, +842 / −3
**Delta under review:** a re-check of `docs/reviews/riverbed-63/pre-pr-review-3.md`. The scope is its one fix commit, `fd9895d` (`riverbed#63 pre-PR review 3 finding 5: Skip a feed address over the app's limit`). The closure table names the same commit
**Reviewed against:** finding 5 of that review and `nick-vogel/riverbed#63`
**Date:** 2026-12-29
**Reviewer:** Claude Opus 5.6, adversarial pass

## What was verified and how

"Main" is the code at the merge-base. "Before the fix" is the parent of `fd9895d`. "Live" is this lane's own server and database, with fixture pages on loopback.

| Check | Method | Result |
| --- | --- | --- |
| Does the limit hold? | Addresses of 1,024 and 1,025 characters, in unit runs and live | Yes. 1,024 is used. 1,025 is skipped and the next link is tried |
| Is an address parsed once? | Count of the parses, before the fix and on the branch head | Yes. One good link is parsed twice before the fix and once after it |
| Is the work on a page no more than on main? | The same generated pages on main, before the fix and on the branch head | **No:** finding 1 |
| Addresses that grow past the limit when parsed | Accented letters in the path and in the query, and an accented host name. Live: added, then polled through the cron route | Held |
| A page with a long address of its own | Live, a long path with a relative link, and a long fragment. Added, then polled | Held: the right feed is found |
| Same answers before and after the fix | 24,000 random addresses under the limit, on 7 page addresses | Held: no difference |
| Regression tests of the fix | The 2 new cases in `src/lib/feedFetcher.test.ts`, on the branch head | Both pass |
| Unit suite, typecheck, lint | `pnpm exec vitest run`, `pnpm exec tsc --noEmit`, `pnpm exec eslint` on the 2 changed code files | 151 files, 2,097 tests pass. The others are clean |
| Poll gate | `gate-poll`, live | All assertions pass |
| `gate-feeds-add` | Not run: it adds feeds from real sites, and this pass uses loopback only | Not run |

**Overall:** The limit holds, and each address is parsed once. One part of finding 5 is still open: the search goes on after a broken address with no limit on how many it tries. The fix changes no answer for an address under the limit.

Review 3's repro has 9 cases, all for its open LOW findings 1 to 4. They still fail, as expected. Finding 5 had no case there.

## Confirmed Issues

### 1. Finding 5 is not fully closed: there is no limit on how many broken addresses are parsed — MEDIUM

- **Location:** `src/lib/feedFetcher.ts:972` to `src/lib/feedFetcher.ts:978`
- **On `origin/main` too:** no. Introduced on this branch by `81d3fb2` (`riverbed#63 Read feed links with &amp; or without quotes`), which goes on after a broken address. Main stops at the first one. `fd9895d` leaves this as it was.
- **Real-world trigger:** a page that holds many feed links with a broken address. No real page like that is known, so it would be one made on purpose. MEDIUM is the severity of finding 5, kept because the part that is open is one that finding names: the branch "goes on after a broken one, so it does more work on the same page".

**Evidence**

```ts
const feedUrl = href && href.length <= LINK_MAX && URL.parse(href, finalUrl)
if (feedUrl) return { feedUrl: feedUrl.toString() }
```

**Failure mode** — a page with 500 links to `//[`. The branch parses 500 addresses and reports "no feed link found". Main parses 1 and reports "Invalid URL". The limit on the length does not help, because each address is short.

**Recommended fix**

```diff
+const BROKEN_LINKS_MAX = 10
+
 // Autodiscovery: fetch an HTML page (capped) and find the first feed link.
```

```diff
+    let broken = 0
     for (const tag of linkTags) {
```

```diff
-      const feedUrl = href && href.length <= LINK_MAX && URL.parse(href, finalUrl)
+      if (!href || href.length > LINK_MAX) continue
+      const feedUrl = URL.parse(href, finalUrl)
       if (feedUrl) return { feedUrl: feedUrl.toString() }
+      if (++broken === BROKEN_LINKS_MAX) break
```

This was tried in a scratch copy. Both repro cases, `feedFetcher.test.ts` and the `feedActions` tests pass, and 6,000 random addresses give the same answers as before.

**Remediation brief**

- **Design intent:** one broken feed link must not hide a good one after it, so the search goes on. The number of addresses it parses must still have a fixed limit that the page cannot raise. An address that is empty or over `LINK_MAX` is never parsed, so it does not count.
- **Full surface:** `src/lib/feedFetcher.ts:972` to `src/lib/feedFetcher.ts:978`, and two cases in `src/lib/feedFetcher.test.ts`: a good link after 9 broken ones is found, and one after 10 is not. `src/lib/feedActions.ts:99` is the only caller, and it reads `feedUrl` and `error` as now.
- **Must preserve:** the cases `a broken address, then a good link`, `a blank href, then a good link` and `an address of 1,025 characters, then a good link` in `src/lib/feedFetcher.test.ts`. After the limit, the message is still "no feed link found". Dropped on purpose: a good link that comes after 10 broken ones. Main does not find it either.
- **Do not touch:** the search for `<link>` tags, which is on main and gets its own change. A lower `LINK_MAX` is no fix, because short addresses do the same.
- **Proof:** `docs/reviews/riverbed-63/repro/recheck.test.ts`. The case of 500 links fails on the branch head and passes with the fix. The other case passes on both.

```sh
pnpm exec vitest run --config docs/reviews/riverbed-63/repro/vitest.config.ts --root . docs/reviews/riverbed-63/repro/recheck.test.ts
```

## Reviewed and Dismissed

- held: the limit counts the address after its character codes are decoded and the blanks around it are removed. An address of 1,024 characters that is longer in the page, because it holds `&amp;`, is used.
- held: an address under the limit that grows past it when parsed is stored in full and polled. Live, addresses with accented letters were stored at 4,866 to 5,991 characters. Each was fetched again by the cron route with status 200 and no failure.
- held: the limit is on the address in the link, not on the result. A short relative link on a page with a long address still gives the right feed.
- held: `URL.parse` accepts and refuses the same addresses as the two calls it replaced. 24,000 random addresses gave no difference, with other schemes, ports, user parts, control characters and character codes among them.
- held: a feed address over the limit worked on main and is now skipped. This is the rule that review 3 chose, so it is no regression.
- cleared: `package.json` asks for Node 24.22.3 or later and the `Dockerfile` uses 24.24.0. Both have `URL.parse`.

## Verdict

Not ready. Finding 5 of review 3 is partly closed: the limit holds and the address is parsed once, but the number of broken addresses has no limit. That is one MEDIUM, and it blocks the merge. `fd9895d` breaks nothing that worked before it.
