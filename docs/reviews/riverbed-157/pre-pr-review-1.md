# Pre-PR review: riverbed#157 Keep one date formatter for old articles

**Branch:** `riverbed-157-date-formatter` vs `origin/main` (merge-base `e05ebb23eba7882ce9411c5c30f566d947754099`, `Merge pull request #152 from nick-vogel/riverbed-151-waitlist-history`)
**Reviewed at:** HEAD `291160f659f2a70fd06c83e4edb8c7d87649162f` (`riverbed#157 Keep one date formatter for old articles`), clean working tree (0 uncommitted files, 0 untracked files before this doc and its repro), 2 files total, +48 / −3
**Reviewed against:** `nick-vogel/riverbed#157`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, and the global review rules. No plan or spec names this issue.
**Date:** 2027-01-01
**Reviewer:** 1 code-review agent + verify pass (fresh run)

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | Passed (exit 0) |
| Typed lint | `pnpm lint` | Passed, no findings |
| Full unit suite | `env -u ALLOW_LOOPBACK_FETCH pnpm exec vitest run` | Passed (192 files, 2971 tests) |
| Requirement 1, the formatter is reused | The branch's own test at HEAD, and a timing script in Node 26.3.0 on this Mac | Held. `toLocaleDateString` took 24.45 µs per call (20,000 calls), the branch's `monthAndDay` 0.94 µs (200,000 calls) |
| Requirement 2, zones with different offsets today | The branch's own test, and the same test with the offset check removed | Held. Green at HEAD, red with the check removed |
| Requirement 2, zones with the same offset today | `docs/reviews/riverbed-157/repro/same-offset-zone.repro.test.ts` | **Failed, 3 of 3 cases** (finding 1) |
| Same defect in a real browser | Headless Chromium 149.0.7827.55, one open page, zone changed from Denver to Phoenix through the DevTools protocol, running a copy of the function | **Reproduced.** Old code says `Jun 30`, the branch says `Jul 1` |
| Recommended fix, time zones | 418 zones × 1,967 instants (every 13 hours, 2024-01-01 to 2026-12-01), compared with `toLocaleDateString` in Node | 0 mismatches |
| Recommended fix, locales | 9 locales and calendars (Arabic, Persian, Thai, Hebrew, Chinese and Japanese calendars among them) × 5 zones, 225,450 comparisons | 0 mismatches |
| Recommended fix, tests | Applied to a scratch copy, then ran the branch's `shared.test.ts` and the repro | Passed (17 of 17) |
| Tests at `$BASE` | The branch's `shared.test.ts` in a `git archive` copy of `$BASE` | 1 red, 1 green (see Test quality) |
| Invalid and empty dates | Read `shared.ts:79-82`, and the agent ran old and new code side by side | Same output. The `Number.isNaN` guard returns first |
| Reader, demo and site gates | Not run | They need a dev server and Mailpit, and this review starts no infrastructure |

**Overall:** The formatter is now reused and the speed goal is met. The second half of the issue holds only in part: the date text is wrong after the device moves between two zones that share an offset today and differ on the article's date. Fix finding 1 before opening the PR. The fix is smaller than the current code.

## Approach decisions

- Reused date formatters are fixed to `timeZone: 'UTC'`, mirroring `src/functions/post.functions.ts:84-85`. Where the text must show the device's local day, the local year, month and day are read from `Date` and passed through `Date.UTC`. No cache key tracks the device's zone.

## Confirmed Issues

### 1. The date is wrong after a move between two time zones that share an offset today — MEDIUM

- **Location:** `src/app/_frontend/reader/shared.ts:100-105`
- **Attribution:** Introduced. `git show e05ebb2:src/app/_frontend/reader/shared.ts | grep -n toLocaleDateString` shows the base built the text per call, in the current zone. `git log --oneline -S'dayFormatOffset' e05ebb2..HEAD` names `291160f`.
- **Real-world trigger:** A reader in Denver leaves the page or installed app open, travels to Phoenix in winter, and looks at last summer's articles without a reload. New York to Panama and Paris to Lagos behave the same. Rated MEDIUM because it breaks an explicit expectation of the issue, while the effect is a one-day error in a label and only for articles published near midnight.

**Evidence**

```ts
  const offset = new Date().getTimezoneOffset()
  if (!dayFormat || offset !== dayFormatOffset) {
    dayFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
    dayFormatOffset = offset
  }
  return dayFormat.format(date)
```

**Failure mode** — The key is today's offset, but the formatter holds a whole zone with its daylight saving rules. Denver and Phoenix are both at UTC-7 in winter, so the Denver formatter stays in use. An article from `2026-07-01T06:30:00Z` then reads `Jul 1` in Phoenix, where the old code read `Jun 30`. It stays wrong until the offset changes or the page reloads. Of the 1,967 sampled instants, 54 came out wrong for Denver to Phoenix. With the clock at 2027-01-01, 3,628 of the 9,714 ordered zone pairs that share an offset disagree on at least one sampled instant.

**Recommended fix**

```diff
-// Building a formatter costs about 40 times as much as using one, and a grid draws every
-// loaded article, so it is kept between calls (riverbed#157). A formatter holds the time
-// zone it was built in. A page that stays open while the device changes zone therefore
-// gets a new one, as `toLocaleDateString` gave it.
-let dayFormat: Intl.DateTimeFormat | undefined
-let dayFormatOffset: number | undefined
+const dayFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
 function monthAndDay(date: Date): string {
-  const offset = new Date().getTimezoneOffset()
-  if (!dayFormat || offset !== dayFormatOffset) {
-    dayFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
-    dayFormatOffset = offset
-  }
-  return dayFormat.format(date)
+  return dayFormat.format(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
 }
```

Add the three cases from the repro to `src/app/_frontend/reader/shared.test.ts`, inside the existing `describe`, and add `vi.useRealTimers()` to its `afterEach`.

**Remediation brief**

- **Design intent:** `relativeTime` labels a row with its age, and with a month and day once it is a week old. That day is the local day in the device's current zone. `Date`'s local getters always follow the current zone, so they pick the day, and the formatter only turns that day into words. It is fixed to UTC because its input is already a UTC midnight that stands for the local day. One formatter then serves every zone.
- **Full surface:** `src/app/_frontend/reader/shared.ts:93-106` (the helper and its comment) and `src/app/_frontend/reader/shared.test.ts:4-32` (the tests). The callers need no edit: `reader.tsx:5491`, `reader/ArticleCardBody.tsx:111` and `:125`, `reader/ReaderOutboxView.tsx:172`, `reader/ReaderItemList.tsx:212`.
- **Must preserve:** The text equals `toLocaleDateString(undefined, { month: 'short', day: 'numeric' })` in the current zone and default locale. No formatter is built per row. Invalid dates still return `''` from the guard at `shared.ts:82`. Both existing tests in `shared.test.ts` stay and pass. The removed comment and the removed offset check are dropped on purpose, because the fix leaves them nothing to describe or do.
- **Do not touch:** `reader/ArticleView.tsx:134` and `suppressHydrationWarning` on the row's `<time>` elements (see Reviewed and Dismissed).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-157/repro/vitest.config.ts` fails 3 of 3 now and must pass after. Then `pnpm exec vitest run src/app/_frontend/reader/shared.test.ts` must pass with the added cases.

### 2. Comment hygiene — LOW (aggregated)

- `src/app/_frontend/reader/ArticleCardBody.tsx:34-35` — "It also covers `relativeTime`'s tail, which calls `toLocaleDateString` for anything a week old." → "It also covers `relativeTime`'s tail, which shows a local month and day for anything a week old."

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `.format()` throws on an invalid date where `toLocaleDateString` does not — `relativeTime` returns `''` for those at `shared.ts:82`, before the helper runs.
- `ArticleView.tsx:134` still builds a formatter per call — it draws one open article, in a different format, so it is not the per-row cost the issue names.
- Server and browser can show different days for one row — this was true before the branch, and `suppressHydrationWarning` covers it by a recorded decision (#80).
- Keying the cache on the zone's name instead of its offset — reading the name took 25.97 µs per call in the same timing script, about the cost the issue removes.
- A change of the browser's language while the page is open — the issue names only the time zone, and no browser was shown to change its default locale without a reload. Not tested.

## Minor / nits

- `shared.ts:93` gives "about 40 times" with no runtime or date. The fix for finding 1 removes the line.
- `shared.test.ts:24`: with a version that rebuilds on every call, the test goes red with a `TypeError` from the bare spy, not with its own assertion. It still goes red.

## Test quality

Tests added: 2. Green against `$BASE`: 1. Removal tests: 0. Tautology shapes: 0.

- `follows the time zone when it changes while the page is open` is green at `$BASE`, as expected, since it protects behaviour the base already had. It goes red when the offset check is removed, so it is a real guard and stays. Its three zones always have different offsets, so it cannot catch finding 1. The added cases close that gap.
- `builds one formatter for a whole list` is red at `$BASE` for the right reason (`toLocaleDateString` called 500 times). It asserts only on calls, which fits here because the rule is about how often a formatter is built.

## Before opening the PR

- **CI readiness:** typecheck, lint and the unit suite pass at HEAD. The browser gates were not run here.
- **Commit hygiene:** commit this doc and its `repro/` folder with the fix. Nothing to drop.
- **Likely reviewer asks:** a test for two zones that share an offset. No migration, endpoint or user docs are involved.

## Verdict

**Not ready to open a PR.** Finding 1 must be fixed first, because it breaks the second expectation of riverbed#157. Finding 2 is one comment line in the same code path and can go in the same round.

## Remediation: 2027-01-01

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `d0db136` | Repro: 3 of 3 failed before, 3 of 3 pass after. The same three cases in `shared.test.ts`: 3 failed and 14 passed before the fix, and all pass after, in a run of the 453 tests under `src/app/_frontend/reader` | 1, in the test, on why today's offset does not tell the zones apart | proved by execution, no agent |

- **Checks after the fix:** `pnpm typecheck` passes, and so does ESLint on the two changed files.
- **Cost:** 0.32 to 0.36 µs per call, against 22 to 25 µs for `toLocaleDateString` (5,000 dates, 3 rounds, Node, on a Mac). The text was the same for all 5,000 dates, in one zone.
- **Deferred:** finding 2 (LOW), as the review gate leaves findings below MEDIUM in its end report.
- **Heading format:** the two finding headings now use the separator that the gate tool reads. Their words did not change.
