# Pre-PR review: riverbed#63 re-check of the fix for review 4 (adversarial)

**Branch:** `riverbed-63-page-feed-links` vs `origin/main` (merge-base `4f27e79476f904ff9b904bbbc76835bccbf1304b`, `Merge pull request #62 from nick-vogel/riverbed-61-small-ui-bugs-3`)
**Reviewed at:** HEAD `791ebae2a0b8cb1b3da4d5a6354fe31bc10d3a73` (`riverbed#63 pre-PR review 4 finding 1: Record the fix in the review`), no uncommitted changes and no untracked files at the start, 10 files total, +1,021 / −3
**Delta under review:** a re-check of `docs/reviews/riverbed-63/pre-pr-review-4.md`. The scope is the 2 commits after it: `07a008c` (`riverbed#63 pre-PR review 4 finding 1: Stop at the first broken feed address`, 2 files, +5 / −3) and `791ebae` (`riverbed#63 pre-PR review 4 finding 1: Record the fix in the review`, the doc only). The closure table names `07a008c`, the only one of the two that changes code
**Reviewed against:** finding 1 of review 4, its remediation decision, and `nick-vogel/riverbed#63`
**Date:** 2026-12-29
**Reviewer:** Claude Opus 5.6

## What was verified and how

"Main" is the code at the merge-base. "Before the fix" is `9b55d43`, the parent of `07a008c`. "Live" is this lane's own server, database and mail, with fixture pages on loopback.

| Check | Method | Result |
| --- | --- | --- |
| Finding 1 is closed: its repro | `pnpm exec vitest run --config docs/reviews/riverbed-63/repro/vitest.config.ts --root .` | The case of 500 broken links passes. The other 15 failures are known: 14 cases of the open LOW findings of reviews 1 and 3, and the case in `recheck.test.ts` that no longer fits |
| Finding 1 is closed: count of the addresses parsed | A page with 500 broken links, on main, before the fix and on the branch head | 1 on main, 500 before the fix, 1 on the branch head |
| The changed test can go red | The branch head's `feedFetcher.test.ts` against the code before the fix | Only `broken, then a good link` fails. On the branch head all pass |
| Nothing else changed, generated pages | 20,000 pages of 1 to 6 feed links (good, broken, empty, over the limit), before the fix and on the branch head. The expected answer comes from how each page was built | The branch head is right on all. 4,688 pages answer differently than before the fix. On each, the first address that is not empty and not over the limit is broken, and a good one is on the same page: the decided change |
| Same answers as main | 8,000 generated pages with plain addresses in double quotes, main and the branch head | The same address on 5,475, and none on both for the other 2,525 |
| Live adds | 8 pages through `POST /app-feeds/add` | 6 are added with the right address: a plain link, an empty address first, one over the limit first, no quotes with character codes, a broken feed link after the good one, and a broken stylesheet link before it. The 2 that start with a broken feed address fail with an error message, as decided |
| Real pages | 168 pages, see below | No page loses an address |
| Unit suite, typecheck, lint | `pnpm exec vitest run`, `pnpm exec tsc --noEmit`, `pnpm exec eslint` on the 2 changed code files | 151 files, 2,097 tests pass. The others are clean |
| Poll gate | `gate-poll`, live | All 32 assertions pass |
| `gate-feeds-add` | Not run: it adds feeds from real sites, and the live part of this pass uses loopback only | Not run here. The remediation of review 4 records a run on the fix |

**Overall:** Finding 1 of review 4 is closed, and the fix broke nothing that was checked. No new finding.

### Real pages

185 pages were requested once each on 2026-12-29, with a generic client name and not the app's own. 168 answered 200 and were saved. The same saved copy went through main's code and the branch head. They are WordPress, Ghost, Hugo, Jekyll, Substack, Blogger, Squarespace, GitHub, YouTube, Tumblr, Shopify, Joomla, MediaWiki, news sites and personal blogs, with the gohugo.io news page among them.

| Result on the branch head, against main | Pages |
| --- | --- |
| The same address | 117 |
| The same address with its character codes decoded, as the issue asks (Flickr, Wikipedia twice, MediaWiki, ArchWiki, two Joomla sites) | 7 |
| An address lost | 0 |
| An address gained (gohugo.io, gohugo.io/news, kubernetes.io, helm.sh, etcd.io, istio.io, opentelemetry.io, regisphilibert.com, mademistakes.com) | 9 |
| No address on both. 4 of these are over the page size limit, so neither version reads them | 35 |
| **Total** | **168** |

Each of the 9 gained addresses was requested once and answers with a feed. The code before the fix gives the same result as the branch head on all 168, so none of these pages depends on the change in `07a008c`.

## Prior-review closure

| Finding of review 4 | State |
| --- | --- |
| 1 (MEDIUM) | Closed by `07a008c`, with the approach its remediation section records |

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: an address that is empty, blank or over the limit is still skipped, and the good link after it is found, in the unit tests, on the generated pages and live.
- held: a broken address on a link that is not a feed link, such as a stylesheet, does not stop the search.
- held: a broken feed link after the good one changes nothing, because the good one is returned first.
- held: main reports "Invalid URL" for a broken address and the branch reports "no feed link found". `src/lib/feedActions.ts:101` shows the error of the first read of the page before this one, so the message in the app comes from that read in both versions.
- cleared: a good feed link after a broken one is no longer found. This is decided on purpose and recorded in review 4. Main does not find it either.

## Verdict

Ready to open the PR: no proven break. Finding 1 of review 4 is closed, and `07a008c` brings in nothing new.
