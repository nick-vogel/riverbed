# Pre-PR review: riverbed#52 re-check of the fixes for review 1

**Branch:** `riverbed-52-feed-bugs` (PR #54) vs `origin/main` (merge-base `2217cf260e9ff59e8011ae7f9fd7c4b0c866fa8f`, `Merge pull request #27 from nick-vogel/perf/reader-10x-and-river-scroll`)
**Reviewed at:** HEAD `5eadaed997797cf1df9cf6067ebfc0b2cc88e115` (`riverbed#52 pre-PR review 1: record the fixes for findings 1 and 2`), no uncommitted changes
**Delta under review:** the fixes for `docs/reviews/riverbed-52/pre-pr-review-1.md`, which are 2 commits and 2 source files, +72 / -8:

- `03e3c91` `riverbed#52 pre-PR review 1 finding 1: one broken byte garbled a wrongly labelled UTF-8 feed`
- `f13b8ee` `riverbed#52 pre-PR review 1 finding 2: a feed with an empty title that has an attribute could not be added`

**Reviewed against:** `nick-vogel/riverbed#52` and review 1
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6, one reader, no agents, re-check only

## What was verified and how

"Parent" is the commit before the fix: `8c63cff` for finding 1, `03e3c91` for finding 2. "Live" is this branch's dev server with a real Mongo.

| Check | Method | Result |
| --- | --- | --- |
| Finding 1 repro | `fetcher.repro.test.ts`, "wrong label" | 3 red on the parent, 3 green at HEAD |
| Finding 1, live | `live-odd-feeds.mjs` | Closed: the poll with one cut character reports 1 new item, and `Café ☕` keeps its one copy |
| Finding 2 repro | same file, "attributes and no text" | red on the parent, green at HEAD |
| Finding 2, live | `live-odd-feeds.mjs` | Closed: the `untitled` add answers `ok` |
| The tests the fixes added | HEAD's test file on both parents | 4 red on `8c63cff`, 1 red on `03e3c91`, all green at HEAD. The other new cases are guards, green on both sides |
| Types, lint, unit suite | `tsc --noEmit`, `eslint` on the 2 changed files, `vitest run` | clean, 144 files, 1,990 tests pass |
| Gates | `gate-poll`, `gate-feeds-add`, `gate-refresh`, `gate-capture-consumers` | all pass |
| Does the new rule only move text towards what `main` reads? | 300,000 random byte strings, 6 labels | Held: HEAD and the parent differ on 2,941, and on each of those HEAD reads what `main` reads |
| Text in another charset, real sentences | the admin panel's own translations in 38 languages, 18 charsets, in both normal and capital letters | Nearly held, see "The counting rule" and finding 1 |
| One or two accented words in ISO-8859-1 | 31 words with accents or symbols, 20,000 random mixes per size | Held in normal spelling with ISO-8859-1 punctuation. **Broke** in capitals before a symbol (finding 1) |
| 4-byte characters | hand cases | Held: a whole emoji counts as 2, a cut one as 1 to 3 broken, so only very small bodies are at risk (finding 2) |
| Cost at the 5 MB cap | parent and HEAD in separate processes, 7 kinds of body | Held: at most 27 ms more on the first call, and at most 11 MB more memory at the peak. Valid UTF-8 costs the same as before |

The 10 repro tests that are still red belong to findings 3 and 5 to 9 of review 1, which were left open on purpose.

**Overall:** Both findings are closed for the failures they describe, in tests and on a real server. The new counting rule has two leftovers. Both need a feed with only a few characters outside ASCII, so both are LOW. Nothing here has to change before the merge.

## Prior-review closure

| Finding of review 1 | Verdict |
| --- | --- |
| 1 (MEDIUM) one broken byte garbles a wrongly labelled UTF-8 feed | closed by `03e3c91`. A very small feed can still meet it (finding 2 below, LOW) |
| 2 (MEDIUM) a feed with an empty title that has an attribute cannot be added | closed by `f13b8ee`, no regression found |
| 3 to 11 (LOW) | not worked and not re-checked |

## The counting rule

A body with one or more broken bytes is now UTF-8 when it holds more whole characters than broken ones.

**Hashes that match `main` today.** `main` reads every body as UTF-8. The fix only moves bodies from their label back to UTF-8, so it cannot change a hash that the parent kept. What can still change is a body that names another charset and has at least as many broken characters as whole ones.

**Text in another charset.** Bodies were built from random translation strings, joined by a tag. Strings that a charset cannot hold were left out. The table counts bodies the parent read correctly and HEAD does not. It covers all languages and both letter cases together.

| Strings in the body | Newly misread | Bodies tested |
| --- | --- | --- |
| 1 | 156 | 89,392 |
| 2 | 33 | 113,718 |
| 3 | 4 | 121,805 |
| 5 | 1 | 128,411 |
| 10 | 0 | 132,475 |
| 20 | 0 | 134,268 |

The misread ones are Thai, Japanese, Korean and Chinese, plus one in Slovak. The Western European languages had none at any size. These are short interface strings and not feeds, so the counts show how fast the risk falls with length. They are not a rate for real feeds.

## Approach decisions

- **UTF-8 before the label, by weight.** Carried over from review 1 and kept. A stricter ratio would help finding 1 and make finding 2 worse. Keeping hashes the same as on `main` is the stated goal, so the rule leans the right way.

## Confirmed Issues

### 1. A very small feed in another charset can be read as UTF-8 again — LOW

- **Location:** `src/lib/feedFetcher.ts:485-496`
- **Attribution:** introduced by the fix, in `03e3c91`. The repro is green on its parent and red at HEAD. The garbled text is the same as `main` stores today, so this is a gain lost and not a new kind of damage.
- **Real-world trigger:** a short ISO-8859-1 feed in which most accents are a capital letter directly before a symbol, such as a brand feed that writes `NESCAFÉ®`. The two bytes `É®` happen to be one valid UTF-8 character. One or two short titles in Thai, Japanese, Korean or Chinese can do the same. No live feed was looked for. LOW, because a few ordinary accented words outweigh it. Upgrade to MEDIUM if a real feed is found.

**Evidence**

```ts
if (code === 0xfffd) wholeMinusBroken--
else if (code > 0x7f) wholeMinusBroken++
```

**Failure mode:** three items, two titled `NESCAFÉ® …` and one with `café` in its guid, give 2 whole and 1 broken. The feed is read as UTF-8 and the titles are garbled. When a later post adds enough ordinary accents, the count tips and the label decides again. The item with `café` in its guid then gets a new hash and is stored a second time.

In random mixes of 31 words with accents or symbols, all in capitals, the worst case was 916 of 19,892 bodies: three words, with windows-1252 punctuation. With ten words it was 24 of 20,000. In normal spelling it was 4 of 20,000 at three words and none at the other sizes. Every word on the list has a character outside ASCII and many are followed by a symbol or punctuation on purpose, so these figures are no rate for ordinary text.

**Recommended fix:** no code change. Say it in the PR body, in place of the paragraph on the rare case: "A very small feed in another charset can still be read as UTF-8, as it is today."

**Remediation brief**

- **Design intent:** `decodeText` turns bytes into text once, and item hashes are made from that text. The rule prefers UTF-8 because that is how every stored hash was made.
- **Full surface:** the PR body only. `decodeText` also reads article pages, with the same rule.
- **Must preserve:** the "one character cut in half" cases and the "real text in another charset" cases in `src/lib/feedFetcher.test.ts`.
- **Do not touch:** the threshold. A higher one makes finding 2 more likely.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-52/repro/vitest.config.mjs recheck-2 -t "ISO-8859-1 feed"`. Two red now, and they stay red while the rule is accepted.

### 2. A wrongly labelled UTF-8 feed with very few accents can still store an item twice — LOW

- **Location:** `src/lib/feedFetcher.ts:491-495`
- **Attribution:** introduced by this branch, in `0e22d8e` (`riverbed#52 Read feeds and pages that are not UTF-8`), and left over from finding 1 of review 1. Red on the parent of the fix and at HEAD.
- **Real-world trigger:** a feed with a wrong label, almost no characters outside ASCII, one of them in a guid or link, and a post cut in the middle of a character. The second form also needs posts that already contain published `\ufffd` characters, which a site with old encoding damage prints. LOW, because all of it has to meet in one small feed.

**Evidence**

```ts
if (code === 0xfffd) wholeMinusBroken--
```

**Failure mode:** two forms, each with a repro test.

- **A tie.** One `é` and one cut character give 0, which is not more than 0, so the label decides. The item with the `é` in its guid gets a new hash.
- **Published replacement characters.** A real `\ufffd` in the text is valid UTF-8, but it is counted as broken. Two whole accents, two published `\ufffd` and one cut character give -1.

**Recommended fix:** count a published `\ufffd` as whole. The tie cannot be told apart from a real ISO-8859-1 feed, so leave it.

```diff
+  for (let at = bytes.indexOf('\ufffd'); at !== -1; at = bytes.indexOf('\ufffd', at + 3)) wholeMinusBroken += 2
   return wholeMinusBroken > 0
```

Tried on a scratch copy: the repro for the second form goes green, and all 78 fetcher tests pass. It can wait for a follow-up.

**Remediation brief**

- **Design intent:** the count compares whole characters with broken ones. A published `\ufffd` is three valid bytes, so it is a whole character. The loop has already taken 1 for it, so 2 is added back.
- **Full surface:** `isMostlyUtf8` in `src/lib/feedFetcher.ts`. Add the second repro case to "the charset of a text body" in `src/lib/feedFetcher.test.ts`.
- **Must preserve:** the `isUtf8` fast path, and the count in place, which keeps memory low on a 5 MB body.
- **Do not touch:** the `> 0` threshold.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-52/repro/vitest.config.mjs recheck-2 -t "published replacement"`. Red now, green after.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- **A feed that mixes UTF-8 items with more ISO-8859-1 items:** the UTF-8 items are read by the label and get new hashes. The branch did this before the fix too, no single reading is right for such a body, and the label is right for most of it.
- **The body is decoded twice when it is not valid UTF-8:** that is the cost measured above. It is small beside a 10-second fetch limit.
- **A feed title that holds only markup is now read as absent:** before, that object made the add fail. Now the feed is added under its address.

## Test quality

Tests added by the fixes: 10. Red on the parent: 4. The other 6 are guards for behaviour that was already right, and the commit messages or the closure table say so. Tautologies: 0. Removal tests: 0.

## Verdict

**Ready to merge as it stands, as far as these two fixes go.** Findings 1 and 2 of review 1 are closed, and nothing at MEDIUM or above is open from this re-check. The two LOW leftovers can ship as follow-ups.
