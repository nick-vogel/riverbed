# Pre-PR review: riverbed#95 Send only the start of a long summary in the unread list

**Branch:** `riverbed-95-list-summaries` vs `origin/main` (merge-base `583bf35c8faceded51f2907718fdec8a04cb1cab`, `Merge pull request #106 from nick-vogel/riverbed-87-keep-read-rows`)
**Reviewed at:** HEAD `01150886ae7b41190ccfd6a51940f965d1323f26` (`Merge remote-tracking branch 'origin/main' into riverbed-95-list-summaries`), clean working tree (0 uncommitted files, 0 untracked files before writing this doc and its repro), 11 files total, +234 / −7
**Reviewed against:** `nick-vogel/riverbed#95` ("The unread list sends whole articles that a row never shows"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, and the global review rules in `~/.claude/rules/` and `~/.claude/docs/review/rules/`
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Working surface & commit range | `git diff --stat` / `--name-status` / `git log --oneline` from `583bf35c8faceded51f2907718fdec8a04cb1cab` to `01150886ae7b41190ccfd6a51940f965d1323f26` | Clean tree before doc write; 11 files (+234 / −7), 1 branch commit (`db3fb1bb49ee60fa74560bdf7318aa81106abb7c`) + 1 `origin/main` merge (`01150886ae7b41190ccfd6a51940f965d1323f26`) |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | **Pass** (0 errors) |
| Typed lint & `void` / `eslint-disable` policy | `pnpm lint` (`eslint .`) + filtered added-line diff scan over `src/` and `scripts/` | **Pass** (0 lint errors; 0 expression-position `void` additions and 0 `eslint-disable` additions in changed lines) |
| CI source gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs` | **Pass** (all 3 exit 0) |
| Full unit & DOM test suite | `pnpm exec vitest run` | **Pass** (166 files, 2,370 tests, exit 0) |
| Differential harness on `src/lib/unreadSummary.ts` (`HEAD` vs `$BASE`) | Temp Vitest harness importing `git show 583bf35:src/lib/unreadSummary.ts` beside `HEAD` across 9 unchanged inputs (`<= 1,500` chars across river, feed scope, and `listScope`), 4 over-cap inputs, 1 ZWJ emoji split, and 1 HTML-entity split | **Pass** (12/12: byte-identical on all 9 unchanged inputs; expected divergence on all 4 over-cap inputs; confirmed ZWJ split difference vs `cutTo`) |
| Base-checkout test oracle (Phase 4.5) | Temp Vitest checks against `git show 583bf35:src/lib/unreadSummary.ts` and `git show 583bf35:src/app/app-items.$id.open.ts`, plus manual inspection of all 4 new tests in `src/app/_frontend/readerPage.test.tsx` (full base-checkout `git worktree add` not run per non-Claude reviewer rules) | **Pass** (7/7 server tests proved red at `$BASE`; 3/4 reader DOM tests red at `$BASE`, 1/4 verified guard on the new `setOpenItem` check; 0 removal tests, 0 tautologies) |
| Chromium `innerText` check for `scripts/gate-article.mjs` | Headless Playwright Chromium rendering `longSummary.slice(0, 1500) + '…'` in a `42rem` container with `overflow-wrap: anywhere` | **Pass** (`innerText` preserves trailing space before `…` and matches both assertions in part `(f)`) |
| Preserved repro for Finding 1 | `pnpm exec vitest run --config docs/reviews/riverbed-95/repro/review-1.vitest.config.ts --root .` | **Confirmed red** (1/1 fails on exact assertion: `'a'.repeat(1497) + '👩\u200d…'` vs `'a'.repeat(1497) + '👩…'`) |
| Live Mongo / Playwright gate (`scripts/gate-article.mjs`) and running-server list-size measurement | Not run locally (requires running lane dev server with `ALLOW_LOOPBACK_FETCH=1`, Mailpit, and MongoDB) | Not run locally; must be run in the lane before opening the PR |

**Overall:** The implementation meets every functional requirement and constraint of `riverbed#95`: unread list reads (both `GET /app-reader/unread` and the SSR bootstrap, scoped and unscoped) cut summaries over 1,500 characters server-side with `summaryCut: true`, `/app-items/$id/open` returns the stored full summary on extraction failure and no-URL items with zero extra queries, failed open requests surface the cut summary with the missing-rest notice, and Recently Read, `/demo`, saving, and search stay unchanged. Zero CRITICAL, zero HIGH, and zero MEDIUM issues were found. Two **LOW** issues (one `nearest-in-repo-precedent` / dangling-ZWJ finding in `listSummary` and one comment-hygiene entry on `SummaryItem.summary`) are recorded below as optional fixes or follow-ups; the branch is ready to open a PR once `scripts/gate-article.mjs` is confirmed green and the PR body includes the running-server before/after list size measurement required by the issue.

## Approach decisions

- **Server-side list truncation with explicit flag (`SummaryItem.summaryCut`):** `computeUnreadSummary` cuts `item.summary` in `readList` (`src/lib/unreadSummary.ts`) so SSR bootstrap (`getReaderBootstrapFn`), unscoped river reads, and scoped feed/folder reads share one rule without modifying stored items, and emits `summaryCut: true` only when truncated.
- **Full summary returned on `/app-items/$id/open` failure only:** `POST /app-items/:id/open` (`src/app/app-items.$id.open.ts`) reuses `item.summary` already loaded by `findByID` (zero extra queries), returning it on `!item.url` and `result.status === 'failed'` (both retryable and non-retryable) and omitting it on `status: 'ok'`.
- **In-sheet replacement guarded by sequence and open-item identity:** `openArticle` (`src/app/_frontend/reader.tsx:3793-3796`) replaces `openItem`'s `summary` and clears `summaryCut: undefined` only when `seq === openSeqRef.current`, `item.summaryCut && summary`, and `prev?.id === item.id`, so a late response after closing the sheet cannot reopen it and a failed open request leaves `summaryCut: true` to show `"This is only the start of the summary. The rest did not load."` in `ArticleView`.
- **Reuse `cutTo` from `src/lib/cutText.ts` for character-bounded cuts:** mirrors `src/lib/itemExtractionCache.ts:83`, `src/lib/articleToMarkdown.ts:210`, and `src/lib/opml.ts:179` (`ae4888ea440e753505c66382dc34e750587ccf8d`, `riverbed#23 Share the text cut between the note renderer and the extraction cache`).

## Confirmed Issues

### 1. `listSummary` duplicates string truncation inline instead of using `cutTo`, leaving a dangling zero-width joiner before the ellipsis on compound emoji — LOW
- **Location:** `src/lib/unreadSummary.ts:71-76`
- **Attribution:** Introduced on this branch by `db3fb1bb49ee60fa74560bdf7318aa81106abb7c` (`riverbed#95 Send only the start of a long summary in the unread list`). `git show 583bf35c8faceded51f2907718fdec8a04cb1cab:src/lib/unreadSummary.ts` has no `listSummary` helper and returned `summary: item.summary` directly.
- **Real-world trigger:** Any subscribed feed item whose stored summary exceeds 1,500 UTF-16 code units with a ZWJ emoji sequence (such as `👩‍💻` or `👨‍👩‍👧‍👦`) straddling index 1,500 produces a summary ending in a stranded `U+200D` joiner immediately before `…`. Violates the global `nearest-in-repo-precedent` rule because `src/lib/cutText.ts` (`cutTo`, introduced in `ae4888ea440e753505c66382dc34e750587ccf8d` and already used by `src/lib/itemExtractionCache.ts:83`, `src/lib/articleToMarkdown.ts:210`, and `src/lib/opml.ts:179`) is the repo's shared helper for this exact shape (`${cutTo(text, max)}…`). Rated **LOW** because no content or functionality is lost and the visible impact is a stray invisible joiner before the ellipsis.

**Evidence** — `src/lib/unreadSummary.ts:71-76`:
```ts
const listSummary = (summary: string | null | undefined): Pick<SummaryItem, 'summary' | 'summaryCut'> => {
  if (!summary || summary.length <= LIST_SUMMARY_MAX) return { summary }
  // A cut inside a surrogate pair leaves half a character, so drop that half.
  const start = summary.slice(0, LIST_SUMMARY_MAX).replace(/[\uD800-\uDBFF]$/, '')
  return { summary: `${start}…`, summaryCut: true }
}
```

**Failure mode** — Given `summary = 'a'.repeat(1497) + '👩\u200d💻 and more'`, index 1,499 is `U+200D` (ZWJ), which does not match `/[\uD800-\uDBFF]$/`. `listSummary` returns `'a'.repeat(1497) + '👩\u200d…'` (ending in `U+1F469`, `U+200D`, `U+2026`), whereas `cutTo(summary, 1500) + '…'` backs off the trailing `U+200D` and returns `'a'.repeat(1497) + '👩…'`. Proved by execution in `docs/reviews/riverbed-95/repro/review-1.repro.test.ts`.

**Recommended fix** — Delegate the boundary cut to `cutTo` from `./cutText`:
```diff
 import type { Payload, PayloadRequest, Where } from 'payload'
 
+import { cutTo } from './cutText'
 import { type ReadScope, scopeFeedIds } from './readScope'
```
```diff
 const listSummary = (summary: string | null | undefined): Pick<SummaryItem, 'summary' | 'summaryCut'> => {
   if (!summary || summary.length <= LIST_SUMMARY_MAX) return { summary }
-  // A cut inside a surrogate pair leaves half a character, so drop that half.
-  const start = summary.slice(0, LIST_SUMMARY_MAX).replace(/[\uD800-\uDBFF]$/, '')
-  return { summary: `${start}…`, summaryCut: true }
+  return { summary: `${cutTo(summary, LIST_SUMMARY_MAX)}…`, summaryCut: true }
 }
```

**Remediation brief**
- **Design intent:** `src/lib/cutText.ts` (`cutTo`) is the single shared UTF-16-safe truncation helper for `src/lib/` (zero dependencies, safe to import anywhere without loading `turndown`). It slices to `end` and loops backwards over both lone high surrogates (`0xD800..0xDBFF`) and trailing zero-width joiners (`0x200D`), clamping at `0` so it never throws or produces a negative slice. `listSummary` preserves the `<= LIST_SUMMARY_MAX` early return (omitting `summaryCut`) and appends `…` with `summaryCut: true` only when `summary.length > LIST_SUMMARY_MAX`.
- **Full surface:** `src/lib/unreadSummary.ts:1-6` (import `cutTo`) and `src/lib/unreadSummary.ts:71-76` (`listSummary`), plus a ZWJ boundary test case in `src/lib/unreadSummary.test.ts`. (Note: `src/lib/feedFetcher.ts:764` has an unrelated pre-existing `shortenSummary` from `4f69e99b2818c9db1112b830f7ef7f4ab769015f` outside this branch's surface; do not pull it into this fix.)
- **Must preserve:** Exact equality on all inputs `<= 1,500` characters (`null`, `undefined`, `''`, 1,500 chars with no `summaryCut` property), lone-high-surrogate backoff (`'a'.repeat(1499) + '😀 and more'` → `'a'.repeat(1499) + '…'`), and all tests in `src/lib/unreadSummary.test.ts` and `src/lib/unreadSummaryAggregation.test.ts`. Edge case of the fix itself: a >1,500-char string of all ZWJs or lone high surrogates backs off to `''` via `cutTo`'s `cut > 0` guard and returns `{ summary: '…', summaryCut: true }`.
- **Do not touch:** Do not alter `src/lib/cutText.ts` (its U+FE0F retention invariant is documented and pinned by `src/lib/articleToMarkdown.test.ts`), and do not touch `src/lib/feedFetcher.ts:764` in this commit.
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-95/repro/review-1.vitest.config.ts --root .` (fails red now with trailing `\u200d` before `…`; must pass after the fix alongside `pnpm exec vitest run src/lib/unreadSummary.test.ts`).

### 2. Comment hygiene — LOW (aggregated)
- `src/lib/unreadSummary.ts:53` — `/** At most the first \`LIST_SUMMARY_MAX\` characters. \`/app-items/:id/open\` answers with all of it. */` → `/** At most the first \`LIST_SUMMARY_MAX\` characters plus an ellipsis when cut. \`/app-items/:id/open\` answers with all of it. */`

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `useEffect(..., [openItem])` hooks in `src/app/_frontend/reader.tsx:3923-3932, 3939-3964` re-running when `setOpenItem` replaces a cut summary — cleared: `:3923` re-applies the captured `scrollTopAtOpenRef.current` (no-op while the modal sheet holds scroll lock) and `:3939` filters `pendingSheetRemovalRef` by `id !== openItem?.id`, which stays equal to `item.id` so the open item is never prematurely drained; `DialogPrimitive.Root` (`open={!!openItem}`) and `SaveNote` stay mounted without losing focus or draft state.
- `openArticle` race when the sheet closes or advances while `/app-items/$id/open` is in flight (`src/app/_frontend/reader.tsx:3789-3797`) — cleared: `seq !== openSeqRef.current` drops responses superseded by a newer open (including closing and reopening the same item), and `prev?.id === item.id` inside `setOpenItem` leaves `prev === null` untouched when the sheet was closed without opening another item.
- SSR bootstrap (`src/functions/readerBootstrap.functions.ts`) vs `GET /app-reader/unread` parity — cleared: both call `computeUnreadSummary`, and `readList` runs `listSummary` for the unscoped river (`items`), scoped feed/folder (`scoped: true`), and SSR scoped seed (`listScopeItems`), verified by the differential harness.
- Recently Read, `/demo`, saving (`POST /app-save`, `GET /app-outbox`), and search (`ManageFeedsPanel`) — cleared: `app-reader.recently-read.ts` queries `items` directly without `listSummary` and `historyToItem` omits `summaryCut`; `/demo` and `readerFixtureAdapter.ts` omit `summaryCut` on `ArticleView`; `app-save.ts` and `app-outbox.ts` read items from MongoDB and never read client summaries; no article-summary search exists in the reader.
- `POST /app-items/$id/open` (`src/app/app-items.$id.open.ts`) extra-query and branch coverage — cleared: `item.summary` is already present on the existing `payload.findByID` call (no `select`, zero extra queries), returned on both `!item.url` and `result.status === 'failed'` (retryable and non-retryable), and omitted on cached and fresh `status: 'ok'` responses.
- `scripts/gate-article.mjs` part `(f)` `innerText` assertion on `longSummary.slice(0, 1500) + '…'` (whose 1,500th character is a space after `word-0149`) and `serviceWorkers: 'block'` context — cleared: verified in headless Playwright Chromium that `innerText` preserves `"word-0149 …"` under `overflow-wrap: anywhere` in a `42rem` box, and opening `noUrlItem` in part `(e)` does not mark it read so it remains unread in `/reader?feed=${feedId}` for part `(f)`.
- `src/lib/unreadSummary.ts:66-68` (`about 1,070 characters in a window 2560 px wide`) — cleared: at 2560 px minus the ~240 px sidebar and `px-4` padding (~2,288 px at `0.86rem`), 3 lines hold ~1,070 Latin characters, so 1,500 fills 3 lines and the comment explains the constant's derivation.

## Minor / nits

- `src/lib/unreadSummary.ts:71-76` — `listSummary` slices raw RSS text before client-side `decodeEntities`, so an HTML entity straddling index 1,500 (for example `&#8217;` cut to `&#8…`) renders its raw prefix right before the ellipsis when `/app-items/$id/open` fails (on list rows it sits past line 3 unless the prefix has heavy entity shrinkage). Left as a nit because it only surfaces on the degraded failed-open fallback and `src/lib/feedFetcher.ts:764` (`shortenSummary`) already uses the same non-entity-aware cut.
- `src/lib/feedFetcher.ts:764` (`shortenSummary`, pre-existing from `4f69e99b2818c9db1112b830f7ef7f4ab769015f`, outside this branch's surface) — has the same inline `/[\uD800-\uDBFF]$/` surrogate-only cut instead of `cutTo`; good candidate for a small follow-up cleanup if desired.

## Test quality

- **Tests added / modified:** 11 test cases total (4 in `src/lib/unreadSummary.test.ts`, 3 in `src/app/app-items.$id.open.test.ts`, 4 in `src/app/_frontend/readerPage.test.tsx`), plus live browser/Mongo assertions `(e)` and `(f)` in `scripts/gate-article.mjs`.
- **Green against `$BASE` (`583bf35c8faceded51f2907718fdec8a04cb1cab`):** 1 of 11, verified as a legitimate guard rather than a tautology:
  - `src/app/_frontend/readerPage.test.tsx` `stays closed when the answer comes after the sheet was closed`: passes at `$BASE` only because `$BASE` never called `setOpenItem` after `await openItemContent`; it directly guards the `prev?.id === item.id` check in the new `setOpenItem` call (`src/app/_frontend/reader.tsx:3795`), and would fail red if that guard were omitted. Keep.
  - All 7 server tests (`unreadSummary.test.ts` and `app-items.$id.open.test.ts`) were proved red against `$BASE` via the temp Vitest harness; the other 3 DOM tests in `readerPage.test.tsx` assert behaviours (`WHOLE` replacement and `NOTE` rendering) absent at `$BASE`.
- **Tautology shapes / removal tests found:** 0 removal tests, 0 tautology shapes. `src/lib/unreadSummary.test.ts:362-364` and `src/app/app-items.$id.open.test.ts:7-8` both carry `WHAT THIS CANNOT OBSERVE` comments naming the live gates (`scripts/gate-article.mjs` and `scripts/gate-extraction.mjs`) per `.claude/rules/no-test-database.md`.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (166 files / 2,370 tests), `gate-emdash-oracle.mjs`, `gate-module-boundary.mjs`, and `gate-capture-consumers.mjs` all pass. Run `node scripts/gate-article.mjs` (and the reader/demo suites if applicable) against a live lane server before opening the PR.
- **PR body requirement (`riverbed#95`):** Include the unread list response size before and after this change, measured on a running server (per the issue's final constraint).
- **Commit hygiene:** Commit `docs/reviews/riverbed-95/pre-pr-review-1.md` (and `docs/reviews/riverbed-95/repro/review-1.{repro.test.ts,vitest.config.ts}` if preserving Finding 1's repro) with subject `riverbed#95 pre-PR review 1`.
- **Likely reviewer asks:** Confirmation that live `scripts/gate-article.mjs` passed and the running-server before/after list payload sizes from the PR description.

## Verdict

**Ready to open a PR** (0 CRITICAL, 0 HIGH, 0 MEDIUM, 2 optional LOWs), subject to confirming `node scripts/gate-article.mjs` passes against a live lane server and recording the running-server before/after list size in the PR description as required by `nick-vogel/riverbed#95`.
