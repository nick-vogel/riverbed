# Pre-PR review: riverbed#157 one date formatter for old articles (adversarial)

**Branch:** `riverbed-157-date-formatter` vs `origin/main` (merge-base `e05ebb23eba7882ce9411c5c30f566d947754099`)
**Reviewed at:** HEAD `c5df0e8d903f0c9dbefa2b8b0dd016cb093c69bb` (riverbed#157 pre-PR review 2), no uncommitted changes at the start, 6 files total, +293 / −3
**Files:** `src/app/_frontend/reader/shared.ts` (+6 / −1), `src/app/_frontend/reader/shared.test.ts` (+50 / −2), and four files under `docs/reviews/riverbed-157/`
**Reviewed against:** nick-vogel/riverbed#157, `CLAUDE.md`, `.claude/rules/no-test-database.md`. The prior review docs were not read, by design of this pass.
**Date:** 2027-01-01
**Reviewer:** Claude Opus 5.6 (high effort), adversarial pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Attack 1: earliest date a `Date` can hold, from a feed | `fetchFeed` on an RSS body, then `ArticleCardBody` through `renderToString`; also Chromium and WebKit | **Broke** (finding 1) |
| Attack 2: years 0 to 99 | `fetchFeed` then `relativeTime`; also Chromium and WebKit; year 1 in `en_US`, `th_TH`, `fa_IR` | **Broke** (finding 2) |
| Attack 3: the default locale changes while the page is open | Chromium, DevTools locale override | **Broke** (finding 3) |
| Attack 4: every time zone, 8 locales | Base and head run side by side: 418 zones x 300 instants from 1900 to 8 days ago, per locale | Held |
| Attack 5: calendars named by locale tag | The head's formula against `toLocaleDateString`: Hebrew, Umm al-Qura, Chinese, Persian, 125,400 cases each | Held |
| Attack 6: the branch's tests under another zone and locale | `shared.test.ts` under three `TZ` and `LC_ALL` pairs | Held |
| Attack 7: time zone change in an open Chromium page | DevTools time zone override, 4 zones, 4 dates each | Held |
| Attack 8: WebKit | 3 zone and locale pairs, 4 dates each, a new page for each pair | Held |
| Attack 9: formatter count and cost | Chromium, 500 old dates per pass, 40 passes | Held |
| Attack 10: empty, malformed and boundary input | 11 inputs, base against head | Held |
| Attack 11: do the new tests go red on the base source | `shared.test.ts` against the base `shared.ts` in a temporary folder | Held |
| Attacks 12 to 15: shared state, other callers, hydration, a failure at load | Read | Cleared |
| Storage of the date in finding 1 | Mongoose cast and a BSON round trip, no database | The date survives unchanged |
| A real Mongo and a running app | Not run | The row component was rendered by itself |
| Reader tests on the head | `pnpm exec vitest run src/app/_frontend/reader` | 20 files, 453 tests, green |
| Type check, and lint of the two source files | `pnpm exec tsc --noEmit`, `pnpm exec eslint` | Green |
| The recommended fix for findings 1 and 2 | Applied to a copy of the tree: both repro test files and `shared.test.ts`; its formula against base over 12,036 cases in `en-US` and again in `fa-IR` | 5 of 5 and 17 of 17 tests green, 0 differences |

**Overall:** For real article dates since 1900 the text matched the old code in every zone and locale tried, and the formatter is built once. The step that rebuilds the local day with `Date.UTC` fails at the edges of the date range. One such date, which a feed can send, makes the row throw where it used to show text. Fix finding 1 before the merge; the same four lines also fix finding 2.

## Confirmed Issues

### 1. A feed item with the earliest possible date makes the article row throw west of UTC — MEDIUM
- **Location:** `src/app/_frontend/reader/shared.ts:95`
- **Attribution:** introduced. At the merge-base, `git show e05ebb2:src/app/_frontend/reader/shared.ts` line 90 calls `toLocaleDateString`, which returns `Apr 19` for this date. `git log -S'dayFormat.format(Date.UTC' e05ebb2..HEAD -- src` leads to `d0db136` (riverbed#157 pre-PR review 1 finding 1).
- **Real-world trigger:** a publisher puts `-271821-04-20T00:00:00Z` in a feed and a reader west of UTC lists that item. No ordinary feed tool is known to write this date, so it takes a hostile or broken publisher. MEDIUM and not higher for that reason. It is not capped at LOW because feed text is untrusted input that the app's own ingest accepts and keeps. Upgrade to HIGH if production holds any item with `publishedAt` before `-271821-04-21`, check via a count on the `items` collection.

**Evidence**
```ts
const dayFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
function monthAndDay(date: Date): string {
  return dayFormat.format(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
}
```

**Failure mode:** in `America/New_York` the local day is April 19, one day before the first instant a `Date` can hold. `Date.UTC` returns `NaN`, and `format(NaN)` throws `RangeError: Invalid time value`. The repro takes the date through `fetchFeed` and renders `ArticleCardBody`, which throws. Chromium and WebKit throw too. `new Date(iso)` is valid, so the `Number.isNaN(then)` guard in `relativeTime` does not stop it. `src/` has no error boundary and no `errorComponent` (`git grep -i "errorComponent\|ErrorBoundary\|componentDidCatch" -- src` is empty), so the throw leaves the list. That the whole reader view is then replaced is inferred from this, not run.

**Recommended fix:**
```diff
 function monthAndDay(date: Date): string {
-  return dayFormat.format(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
+  const day = new Date(0)
+  day.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate())
+  if (Number.isNaN(day.getTime())) return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
+  return dayFormat.format(day)
 }
```

**Remediation brief**
- **Design intent:** `relativeTime` gives list rows a short stamp, and an article a week old or more shows its local month and day. One module-level formatter serves every row, because building one per row was the cost in riverbed#157. It is fixed to UTC and is handed the local calendar day as a UTC day, so a time zone change needs no new formatter. The text must equal `toLocaleDateString(undefined, { month: 'short', day: 'numeric' })` for every valid date.
- **Full surface:** `src/app/_frontend/reader/shared.ts:94-96` is the only code to change. All callers go through `relativeTime`: `ArticleCardBody.tsx:111` and `:125`, `ReaderItemList.tsx:212`, `ReaderOutboxView.tsx:172` (all in `src/app/_frontend/reader/`), and `src/app/_frontend/reader.tsx:5491`. Move both cases of the repro into `src/app/_frontend/reader/shared.test.ts`, in the "older than a week" block. `ArticleView.tsx:134` formats its own date with `toLocaleDateString` and does not throw.
- **Must preserve:** one formatter for a whole list, and the text after a time zone change, including zones that share an offset today. Both are pinned by `src/app/_frontend/reader/shared.test.ts`. The fallback builds a formatter only for a date whose local day cannot be a UTC `Date`, so ordinary rows never reach it. The fallback itself cannot throw here, because `relativeTime` returns early for an invalid date.
- **Do not touch:** the locale fixed at load (finding 3), and the feed ingest, which keeps every date it can parse.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-157/repro/vitest.config.ts docs/reviews/riverbed-157/repro/extreme-date.repro.test.ts`. The first test fails now with the `RangeError` and must pass after.

### 2. An article dated in the years 0 to 99 can show the wrong day — LOW
- **Location:** `src/app/_frontend/reader/shared.ts:95`
- **Attribution:** introduced, by the same line and commit as finding 1. The base prints the right day for year 0.
- **Real-world trigger:** a feed tool that writes an unset date as `0001-01-01T00:00:00Z`. That value shows the same text as before in English and Persian, and a different day in Thai. The year 0 case needs a feed that sends `0000-02-29`, and no tool is known to. LOW, because the date is a placeholder either way.

**Evidence:** `Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())` reads a year from 0 to 99 as 1900 to 1999.

**Failure mode:** `0000-02-29T12:00:00Z` in UTC shows `Mar 1`, and the base shows `Feb 29`, because 1900 has no February 29. `0001-01-01T00:00:00Z` under `LC_ALL=th_TH.UTF-8` shows `1 ม.ค.`, and the base shows `3 ม.ค.`.

**Recommended fix:** the diff in finding 1. `setUTCFullYear` takes the year as it is. No further change.

**Remediation brief**
- **Design intent:** as in finding 1. The day handed to the formatter must be the article's own year, month and day, because some calendars need the year to name the day.
- **Full surface:** `src/app/_frontend/reader/shared.ts:94-96`, in the same commit as finding 1 or directly after it.
- **Must preserve:** as in finding 1, pinned by `src/app/_frontend/reader/shared.test.ts`.
- **Do not touch:** as in finding 1.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-157/repro/vitest.config.ts docs/reviews/riverbed-157/repro/extreme-date.repro.test.ts`. The second test fails now with `Mar 1` and must pass after.

### 3. The date keeps its old language when the browser's default locale changes in an open page — LOW
- **Location:** `src/app/_frontend/reader/shared.ts:93`
- **Attribution:** introduced. The base read the default locale on each call, and the branch reads it once, at load.
- **Real-world trigger:** none known. It was shown only with the DevTools locale override. Upgrade if a supported browser is found to change its default `Intl` locale in an open page with no reload; Firefox was not installed, so it was not tried.

**Evidence:** `const dayFormat = new Intl.DateTimeFormat(undefined, …)` runs once, when the module loads.

**Failure mode:** after the override from `en-US` to `de-DE`, the head still shows `Dec 31`, and the base shows `31. Dez.`. A reload corrects it.

**Recommended fix:** no code change. The ticket asks for a formatter that is "built once and reused" and names only a time zone change as the case that must follow. In the repro `navigator.language` stayed `en-US` after the override, so it cannot serve as a cache key for this case.

**Remediation brief**
- **Design intent:** one formatter per page load, as the ticket asks.
- **Full surface:** `src/app/_frontend/reader/shared.ts:93` only.
- **Must preserve:** the single build, pinned by "builds one formatter for a whole list" in `src/app/_frontend/reader/shared.test.ts`.
- **Do not touch:** the formatter's build, unless a real path is found.
- **Proof:** `node docs/reviews/riverbed-157/repro/locale-change.repro.mjs` from the repo root, with Playwright's Chromium installed. It exits 1 while the texts differ, and it stays that way when this is accepted.

## Reviewed and Dismissed
- held: every time zone. 125,400 cases in each of `en_US`, `en_GB`, `fa_IR`, `ar_SA`, `th_TH`, `ja_JP`, `he_IL` and `zh_CN`, with 0 differences between base and head.
- held: Hebrew, Umm al-Qura, Chinese and Persian calendars. 125,400 cases each from 1900 on, with 0 differences.
- held: the branch's tests do not depend on the machine. 17 of 17 pass under `Pacific/Apia` with `fa_IR`, `Asia/Tokyo` with `en_US`, and `UTC` with `C`.
- held: a time zone change in an open Chromium page, Denver to Phoenix to Tokyo to Apia. All 16 texts equal the base's.
- held: WebKit in Denver, Apia (`fa-IR`) and New York. All 12 texts equal the base's. The zone was set per page, so a change inside an open WebKit page was not tried.
- held: the formatter is built once. The head built 0 formatters over 40 passes of 500 old dates after load. The median pass took 0.3 ms on the head and 8.9 ms on the base (n = 40 each, headless Chromium on this Mac, the function alone without rendering).
- held: undefined, null, empty and malformed input, a future date, a negative year, a date with no time, and one millisecond either side of seven days all match the base.
- held: the new tests can go red. Against the base source, "builds one formatter for a whole list" fails with 500 `toLocaleDateString` calls.
- cleared: two renders sharing the formatter. `src/app/_frontend/reader/shared.ts:93-96`, the formatter holds no state that `format` changes, and each call passes its own day.
- cleared: the outbox and token stamps reaching finding 1 or 2. `src/app/app-reader.outbox.ts:86` and `src/app/_frontend/reader.tsx:5491`, both show a `createdAt` the server wrote, not feed text.
- cleared: a new hydration mismatch. `src/app/_frontend/reader/ArticleCardBody.tsx:110` and `:124` and `GridCard.tsx:83`, the elements already carry `suppressHydrationWarning`, and the server and browser each used their own locale and zone before this branch too.
- cleared: a failure while the module loads. `src/app/_frontend/reader/shared.ts:93`, the options are constants, `UTC` is always a valid zone, and the code has no network, database or promise.

## Verdict
Not ready to merge. One MEDIUM break (finding 1) blocks the merge, and two LOW breaks are follow-ups. Finding 2 closes with the fix for finding 1. Finding 3 needs no code change.

## Remediation: 2027-01-01

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `868cf09` | New cases in `shared.test.ts`: 2 failed and 17 passed before the fix (`RangeError: Invalid time value`, and `Mar 1` for `Feb 29`). After: all pass, in a run of the 455 tests under `src/app/_frontend/reader`. The 5 repro tests pass | 1, in the test, on why a feed can hold such a date | proved by execution, no agent |

- **Finding 2 (LOW):** closed by the same change. Its case, the leap day in the year 0, is one of the two new ones.
- **Finding 3 (LOW):** deferred. It asks for no code change.
- **The test checks `relativeTime`, not the drawn row.** The repro still draws the row, and it passes.
- **Checks after the fix:** `pnpm typecheck` passes, and so does ESLint on the two changed files. At 54 points (the ends of the date range and of the years 0 to 99, in 6 zones) the text equals `toLocaleDateString`.
- **Cost:** 0.49 to 0.61 µs per call (5,000 dates, 3 rounds, Node, on a Mac).
- **Corrections to this doc:** the reviewer's effort was high, as the session log records for every message. The headings use the separator that the gate tool reads.
