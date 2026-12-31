# Pre-PR review: riverbed#95 Send only the start of a long summary in the unread list (adversarial)

**Branch:** `riverbed-95-list-summaries` vs `origin/main` (merge-base `583bf35c8faceded51f2907718fdec8a04cb1cab`, `Merge pull request #106 from nick-vogel/riverbed-87-keep-read-rows`)
**Reviewed at:** HEAD `c45594dd347e6401c093ddf339697ba34406bd03` (`riverbed#95 pre-PR review 1`), clean working tree (0 uncommitted files, 0 untracked files before writing this doc and its repro), 14 files total, +385 / −7 (11 non-review files, +234 / −7)
**Reviewed against:** `nick-vogel/riverbed#95` ("The unread list sends whole articles that a row never shows"), `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-30
**Reviewer:** Gemini Neon (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Full unit & DOM test suite | `pnpm exec vitest run` | Pass (166 files, 2,370 tests) |
| Typecheck | `pnpm typecheck` | Pass |
| Typed lint & `void`/copy checks | `pnpm lint` + diff scan over changed lines | Pass (0 lint errors, 0 new `void` / `eslint-disable` / em-dashes in shipped copy) |
| Attack 1: HTML entity split across index 1,500 | Vitest repro via real `rss-parser` Atom `<summary>` + RSS CDATA double-encoded entity → `computeUnreadSummary` → `decodeEntities` / `cleanExcerpt` | **Broke (LOW)** — raw broken entity fragments (`Birdfy&#8…`, `&md…`) leak before the ellipsis |
| Attack 2: Unicode & ZWJ emoji sequence across index 1,500 | Vitest repro via `computeUnreadSummary` on empty/null/undefined/1500/1501, surrogate pair at 1499, and `👨‍👩‍👧‍👦` at 1497 | **Broke (LOW)** — surrogate pairs and boundaries hold, but ZWJ sequence leaves dangling U+200D (`👨\u200D…`) because `listSummary` does not use `cutTo` |
| Attack 3: All `computeUnreadSummary` branches & stored-doc immutability | Vitest harness over unscoped river, scoped feed, scoped folder, and SSR `listScopeItems` (feed + folder) | **Held** |
| Attack 4: 2560 px 3-line fill on indented HTML feed | Vitest harness via real `rss-parser` on 40 indented `<p>` blocks → `computeUnreadSummary` → `cleanExcerpt` + whitespace collapse | **Held** (1,086 visible chars >= ~1,070) |
| Attack 5: `POST /app-items/$id/open` edge inputs, failure paths, query count | Vitest harness on real route handler: null/empty URL, cached `ok` HTML, `ok` with empty HTML, re-failed item, `cacheExtractionResult` DB throw, fresh `ok`, null/empty summary | **Held** (1 `findByID`, `summary` present on every failed branch, absent on `ok` branches) |
| Attack 6: Rapid switch A → B with late A full summary and failed B open | Vitest jsdom harness on `ReaderPage` | **Held** |
| Attack 7: Close and reopen same cut item while request 1 is in flight | Vitest jsdom harness on `ReaderPage` (stale full summary arrives before req 2 fails 500) | **Held** |
| Attack 8: Save draft + Mark read in sheet while `/open` is in flight for cut item | Vitest jsdom harness on `ReaderPage` verifying `setOpenItem` new ref keeps draft and deferred list row | **Held** |
| Attack 9: `openItemContent` failure modes, `ok` extraction on cut item, failure on uncut item | Vitest jsdom harness on `ReaderPage` (HTTP 204 empty, HTTP 200 HTML non-JSON, network throw, `summary: ''`, `status: 'ok'`, uncut HTTP 500) | **Held** |
| Attack 10: Adjacent surfaces (Recently Read & Grid layout) | Vitest harness on `GET /app-reader/recently-read` + jsdom `ReaderPage` in Recently Read and Grid views | **Held** |
| Attack 11: Close/reopen recovery cycle (HTTP 500 → full summary → HTTP 503) | Vitest jsdom harness on `ReaderPage` | **Held** |
| Live Playwright/Mongo gate (`scripts/gate-article.mjs`) | Not executed (requires live dev server, MongoDB, and Mailpit) | **Not run** |

**Overall:** The core concurrency, failure-path, scope, and adjacent-surface contracts of `#95` held across every executed attack: there are zero CRITICAL, HIGH, or MEDIUM breaks. Two LOW breaks were proved in `listSummary` (`src/lib/unreadSummary.ts`), both at the 1,500-character cut boundary: slicing mid-entity leaves raw HTML entity fragments before the ellipsis, and re-implementing trailing-surrogate stripping instead of calling `cutTo` strands a U+200D zero-width joiner. Both are cosmetic follow-ups that do not block merge.

## Confirmed Issues

### 1. `listSummary` slices through HTML entities at index 1,500, leaking raw entity syntax — LOW
- **Location:** `src/lib/unreadSummary.ts:71-76`
- **Attribution:** introduced by `db3fb1b` (`riverbed#95 Send only the start of a long summary in the unread list`); at merge-base `583bf35c8faceded51f2907718fdec8a04cb1cab`, `src/lib/unreadSummary.ts:531` returned `summary: item.summary` uncut (`git show 583bf35c8faceded51f2907718fdec8a04cb1cab:src/lib/unreadSummary.ts | grep -n -C 3 "summary: item.summary"`).
- **Real-world trigger:** An Atom entry with `<summary>` and no `<content>` (`src/lib/feedFetcher.ts:963` stores `it.summary` without `rss-parser`'s `entities.decodeHTML`) or an RSS `<description>` with double-encoded entities inside CDATA (`<![CDATA[...&amp;#8217;...]]>`) produces a stored `items.summary` > 1,500 characters containing literal HTML entities (the same feed corpus pattern `src/lib/textDecode.ts` exists to decode). When an entity such as `&#8217;` or `&mdash;` straddles UTF-16 index 1,500 and the open request fails (offline or HTTP 500), the fallback sheet renders the cut summary down to its end directly above the missing-rest notice, displaying raw broken entity syntax (`Birdfy&#8…`, `&md…`).

**Evidence** — `src/lib/unreadSummary.ts:71-76`
```ts
const listSummary = (summary: string | null | undefined): Pick<SummaryItem, 'summary' | 'summaryCut'> => {
  if (!summary || summary.length <= LIST_SUMMARY_MAX) return { summary }
  // A cut inside a surrogate pair leaves half a character, so drop that half.
  const start = summary.slice(0, LIST_SUMMARY_MAX).replace(/[\uD800-\uDBFF]$/, '')
  return { summary: `${start}…`, summaryCut: true }
}
```

**Failure mode** — Real Atom `<summary>` or RSS CDATA input parsed by `rss-parser` with `Birdfy&#8217;s` at indices 1,491–1,504 (or `&mdash;` at 1,497–1,504) → `computeUnreadSummary` emits `...Birdfy&#8…` (or `...&md…`) → `decodeEntities` (`ArticleView.tsx:156`) and `cleanExcerpt` (`ArticleCardBody.tsx:142`, `ReaderItemList.tsx:213`) cannot match the truncated entity without its `;` and render literal `Birdfy&#8…` / `&md…` on screen.

**Recommended fix** — Use `cutTo` (aligned with Finding 2) and back off before an incomplete entity prefix at the end of `start` when the original `summary` completes a `;`-terminated character reference right after the cut:
```diff
+import { cutTo } from './cutText'
...
 const listSummary = (summary: string | null | undefined): Pick<SummaryItem, 'summary' | 'summaryCut'> => {
   if (!summary || summary.length <= LIST_SUMMARY_MAX) return { summary }
-  // A cut inside a surrogate pair leaves half a character, so drop that half.
-  const start = summary.slice(0, LIST_SUMMARY_MAX).replace(/[\uD800-\uDBFF]$/, '')
-  return { summary: `${start}…`, summaryCut: true }
+  const start = cutTo(summary, LIST_SUMMARY_MAX)
+  const entity = start.match(/&(?:#x[0-9a-f]{0,8}|#[0-9]{0,8}|[a-z]{0,10})$/i)
+  const trimmed =
+    entity && /^&(?:#x[0-9a-f]{1,8}|#[0-9]{1,8}|[a-z]{1,10});/i.test(summary.slice(entity.index!))
+      ? cutTo(summary, entity.index!)
+      : start
+  return { summary: `${trimmed}…`, summaryCut: true }
 }
```

**Remediation brief**
- **Design intent:** `listSummary` bounds every unread list summary (`GET /app-reader/unread` and `getReaderBootstrapFn`) to ~1,500 characters plus `…` while leaving `decodeEntities` / `cleanExcerpt` on the client responsible for decoding feed entities. Backing off only when `summary.slice(entity.index!)` starts with a complete `;`-terminated reference (bounded to `{0,8}`/`{1,8}` hex/decimal digits and `{0,10}`/`{1,10}` letters, covering every entity `decodeEntities` in `src/lib/textDecode.ts` decodes) preserves literal ampersands such as `R&D`, keeps complete entities ending at index 1,500 intact, and bounds the back-off to at most 11 characters so pathological `&aaa...;` input cannot collapse the summary. Passing `entity.index!` back through `cutTo` ensures a back-off never exposes a preceding lone high surrogate or ZWJ. If an unknown short `&foo;` (<= 10 chars) straddles index 1,500, it backs off at most 11 characters, leaving ~1,489 characters (still above the ~1,070-character 3-line width at 2560 px).
- **Full surface:** `src/lib/unreadSummary.ts:71-76` (`listSummary`, the single truncation point shared by unscoped, scoped, and SSR `listScopeItems` reads via `readList` at `src/lib/unreadSummary.ts:547`) and `src/lib/unreadSummary.test.ts:365-407`.
- **Must preserve:** Exact-length 1,500 summaries stay uncut with no `summaryCut`; `null`, `undefined`, and `''` pass through with no `summaryCut`; 1,501+ summaries end with `…` and `summaryCut: true`; literal `&` without `;` (e.g. `R&D`) and complete entities ending at index 1,500 are not stripped. Pinned by `src/lib/unreadSummary.test.ts` and `src/lib/textDecode.test.ts`.
- **Do not touch:** `src/lib/textDecode.ts` (`decodeEntities` / `cleanExcerpt` deliberately leave malformed or unrecognized entities verbatim) and `src/app/app-reader.recently-read.ts` (Recently Read must remain uncut).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-95/repro/review-2.vitest.config.ts --root .` (`docs/reviews/riverbed-95/repro/review-2.repro.test.ts`, repro 1 tests fail now and must pass after).

### 2. `listSummary` strands a trailing U+200D zero-width joiner instead of reusing `cutTo` — LOW
- **Location:** `src/lib/unreadSummary.ts:71-76`
- **Attribution:** introduced by `db3fb1b` (`riverbed#95 Send only the start of a long summary in the unread list`); at merge-base `583bf35c8faceded51f2907718fdec8a04cb1cab`, `src/lib/unreadSummary.ts:531` did not truncate `item.summary`.
- **Real-world trigger:** An item whose summary exceeds 1,500 characters has a ZWJ emoji sequence (such as `👨‍👩‍👧‍👦`, `👩‍💻`, or `🏳️‍🌈`) straddling UTF-16 index 1,500, and the user opens it when `/app-items/$id/open` fails (or views it on a wide row reaching the end).

**Evidence** — `src/lib/unreadSummary.ts:71-76` vs repo helper `src/lib/cutText.ts:13-22`
```ts
const listSummary = (summary: string | null | undefined): Pick<SummaryItem, 'summary' | 'summaryCut'> => {
  if (!summary || summary.length <= LIST_SUMMARY_MAX) return { summary }
  // A cut inside a surrogate pair leaves half a character, so drop that half.
  const start = summary.slice(0, LIST_SUMMARY_MAX).replace(/[\uD800-\uDBFF]$/, '')
  return { summary: `${start}…`, summaryCut: true }
}
```

**Failure mode** — `summary = 'a'.repeat(1497) + '👨‍👩‍👧‍👦 and the rest of the article.'` → index 1,500 falls right after `👨` (`\uD83D\uDC68`) and `\u200D` (ZWJ) → `.replace(/[\uD800-\uDBFF]$/, '')` does not match `\u200D`, so `computeUnreadSummary` emits `'a'.repeat(1497) + '👨\u200d…'` with a dangling zero-width joiner immediately before the ellipsis, violating the contract `src/lib/cutText.ts` enforces for every other length cap in the repo (`articleToMarkdown.ts`, `itemExtractionCache.ts`, `opml.ts`).

**Recommended fix** — Replace the inline slice-and-regex in `listSummary` with `cutTo(summary, LIST_SUMMARY_MAX)` from `./cutText` (same diff as Finding 1 above, so both findings land cleanly together without conflict):
```diff
+import { cutTo } from './cutText'
...
-  // A cut inside a surrogate pair leaves half a character, so drop that half.
-  const start = summary.slice(0, LIST_SUMMARY_MAX).replace(/[\uD800-\uDBFF]$/, '')
+  const start = cutTo(summary, LIST_SUMMARY_MAX)
```

**Remediation brief**
- **Design intent:** `src/lib/cutText.ts` is the repo's shared pure boundary-safe cutter; its loop backs off both trailing lone high surrogates (`0xd800–0xdbff`) and trailing zero-width joiners (`0x200d`) while intentionally keeping variation selectors (`U+FE0F`) so valid emojis like `⚠️` are not rewritten. Reusing `cutTo` removes the duplicate boundary logic in `unreadSummary.ts` and aligns it with `articleToMarkdown.ts`, `itemExtractionCache.ts`, and `opml.ts`.
- **Full surface:** `src/lib/unreadSummary.ts:71-76` and `src/lib/unreadSummary.test.ts:403-406`.
- **Must preserve:** Existing surrogate-pair cut (`'a'.repeat(1499) + '😀 and more'` → `'a'.repeat(1499) + '…'`), variation selector preservation (`U+FE0F`), and `summaryCut` boundary semantics. Pinned by `src/lib/unreadSummary.test.ts` and `src/lib/articleToMarkdown.test.ts`.
- **Do not touch:** `src/lib/cutText.ts` itself (already implements the right loop and has zero dependencies) and `src/lib/feedFetcher.ts:766` (`shortenSummary` is outside this branch's diff).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-95/repro/review-2.vitest.config.ts --root .` (`docs/reviews/riverbed-95/repro/review-2.repro.test.ts`, repro 2 test fails now and must pass after).

## Reviewed and Dismissed

- held: Attack 3 (`computeUnreadSummary` scopes & immutability) — ran `computeUnreadSummary` over unscoped river, scoped feed, scoped folder, and SSR `listScopeItems` (feed and folder) with a 2,000-character summary; every branch cut to 1,500 chars + `…` with `summaryCut: true` and left the stored item doc untouched.
- held: Attack 4 (`rss-parser` indented HTML vs 2560 px 3-line fill) — parsed 40 indented HTML `<p>` blocks through real `rss-parser` and `computeUnreadSummary`, then ran `cleanExcerpt` and whitespace collapse; 1,086 visible characters remained, above the ~1,070-character 3-line budget at 2560 px.
- held: Attack 5 (`POST /app-items/$id/open` edge inputs, failure paths, and query count) — ran the real handler across null/empty URL, cached `ok` HTML, `ok` with empty `extractedHtml`, previously failed item, `cacheExtractionResult` throwing on `updateOne`, fresh `ok` extraction, and null/empty summaries; every branch made 1 `findByID` query, returned full `summary` on every failure, and omitted `summary` on every `ok` response.
- held: Attack 6 (rapid switch A → B concurrency) — opened cut item A, switched to cut item B via `ArrowRight`, failed B with HTTP 500, then resolved A late with full summary in `ReaderPage`; sheet stayed on B showing B's cut summary and missing-rest notice without leaking A's summary.
- held: Attack 7 (close & reopen same cut item concurrency) — opened cut item A, closed via `Escape`, reopened A, resolved stale request 1 with full summary, then failed request 2 with HTTP 500 in `ReaderPage`; `openSeqRef` ignored request 1 and showed the cut summary + missing-rest notice on request 2's failure.
- held: Attack 8 (Save draft + Mark read in sheet during in-flight `/open`) — opened cut item A, marked read via `mark-read-top`, opened Save via `save-top` and typed a why-line draft while `/open` was in flight, then resolved `/open` with full summary; `setOpenItem` updated to the full summary while preserving the why-line draft and keeping `item-0` in the deferred background list.
- held: Attack 9 (`openItemContent` failure modes, `ok` extraction on cut item, failure on uncut item) — ran `ReaderPage` across HTTP 204 empty response, HTTP 200 HTML non-JSON, network `TypeError`, empty-string `summary`, `status: 'ok'` HTML on a cut item, and HTTP 500 on an uncut item; every case rendered the exact expected fallback or body and only showed the cut notice when `summaryCut` stayed set on a failed load.
- held: Attack 10 (Recently Read & Grid layout adjacent surfaces) — ran `GET /app-reader/recently-read` via `payloadStandIn` and `ReaderPage` in Recently Read and Grid views; Recently Read returned and rendered an uncut 6,000-character summary with no cut notice even on HTTP 500 `/open`, and Grid layout showed the full summary on extraction failure and cut summary + notice on `/open` failure.
- held: Attack 11 (close/reopen recovery cycle) — opened the same cut item in `ReaderPage` across HTTP 500 → recovered full summary → HTTP 503; each transition rendered accurately without mutating the list item or leaking stale state.
- not run: `scripts/gate-article.mjs` live browser/Mongo execution — requires a running lane dev server, MongoDB, and Mailpit, which an adversarial review pass does not start; static review confirmed its new `(e)` and `(f)` assertions and suite registration, while the vitest/jsdom harnesses above executed the underlying server routes and `ReaderPage` UI directly.

## Verdict

Ready with follow-ups: **0 CRITICAL, 0 HIGH, 0 MEDIUM, 2 LOW** (zero merge blockers). Both LOW breaks live in `listSummary` (`src/lib/unreadSummary.ts:71-76`) and can ship as follow-ups or be folded into one small cleanup commit.
