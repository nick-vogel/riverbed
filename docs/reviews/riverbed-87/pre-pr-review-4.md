# Pre-PR review: riverbed#87 Keep articles read by scrolling in the list until a refresh (adversarial re-check of review 3)

**Branch:** `riverbed-87-keep-read-rows` vs `origin/main` (merge-base `ddb148d8616511a3262b5f3f43dc59d02676f056`, `Merge pull request #88 from nick-vogel/riverbed-86-test-purge`)
**Reviewed at:** HEAD `808447c3c5215065bf011b3f6f047589c0ee91e2` (`riverbed#87 pre-PR review 3 remediation record: proof commands that run as written`), clean working tree (0 uncommitted files, 0 untracked files before writing this doc); branch total 43 files, +3625 / -5667
**Re-checked doc:** `docs/reviews/riverbed-87/pre-pr-review-3.md` (added at `58aa2e4410ab7f6a579a32a34a47c34044e4f261`, `riverbed#87 pre-PR review 3`)
**Scope (fix commits since `58aa2e4410ab7f6a579a32a34a47c34044e4f261`):** 7 fix commits (matches the closure table in `pre-pr-review-3.md`), 4 files (`src/app/_frontend/reader.tsx`, `src/app/_frontend/readerReload.ts`, `src/app/_frontend/readerKeepRead.test.tsx`, `src/app/_frontend/readerReload.test.ts`), +131 / -21:
- `aa4caf699db07fbb79fe2707e1cd1892b497a0c9` (`riverbed#87 pre-PR review 3 finding 1: a refresh that a failed reload overtook cleared the read articles later on`)
- `d3ba9a160b52a5c8c1b90125f3b65904e58e43f0` (`riverbed#87 pre-PR review 3 finding 2: new articles landed above the screen when every article on it had gone`)
- `bac78397b644d558421ec67278f09e883513fcb8` (`riverbed#87 pre-PR review 3 finding 3: unread articles with no date left the screen when an import filled the answer`)
- `c217d45eaf7a5ee4bb384ba1abd00afe30cf79d2` (`riverbed#87 pre-PR review 3 finding 4: a late failed mark brought an article back after Mark all read or an unsubscribe`)
- `13c454401ba6a376bed1c2d1acc1a85fa01d8d18` (`riverbed#87 pre-PR review 3 finding 2 rework: new articles still landed above the screen when the whole list had gone`)
- `8f401d203603a79124adf6c43d928bb87dbca208` (`riverbed#87 pre-PR review 3 finding 3 rework: an article that arrived during an answer made it read as incomplete`)
- `3b748443bfc5bbdb6ba1354c880fab72c4c6e0e2` (`riverbed#87 pre-PR review 3 finding 2 rework follow-up: say where a reload goes when no article on screen is left`)
**Reviewed against:** `docs/reviews/riverbed-87/pre-pr-review-3.md` (Findings 1 to 4, their remediation briefs, Approach decisions, and Remediation closure table), `CLAUDE.md`, and `~/.claude/docs/review/recheck.md`
**Date:** 2026-12-30
**Reviewer:** Gemini 4 Neon (high), adversarial pass (re-check)

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Fix-commit surface & closure table parity | `git log --reverse --format='%H %s' 58aa2e4410ab7f6a579a32a34a47c34044e4f261..HEAD --grep "pre-PR review 3 finding"` compared against `pre-pr-review-3.md` Remediation table | Match: exact 7 fix commits (`aa4caf6`, `d3ba9a1`, `bac7839`, `c217d45`, `13c4544`, `8f401d2`, `3b74844`); `fbb1097` and `808447c` touch only `pre-pr-review-3.md` (+39 lines) |
| Preserved repros (Findings 1 to 4) | `pnpm exec vitest run --config docs/reviews/riverbed-87/repro/adversarial.vitest.config.ts --root . -t "Finding 1\|Finding 2\|Finding 3\|Finding 4"` | Pass (5/5 passed: Findings 1, 2, 3, 4a, 4b) |
| Deferred LOW repros (Findings 5 to 8) | `pnpm exec vitest run --config docs/reviews/riverbed-87/repro/adversarial.vitest.config.ts --root . -t "Finding 5\|Finding 6\|Finding 7\|Finding 8"` | Fail red as expected (4/4 deferred LOWs outside this remediation pass) |
| Added regression tests & reader suites | `pnpm exec vitest run src/app/_frontend/readerKeepRead.test.tsx src/app/_frontend/readerReload.test.ts src/app/_frontend/readerListRender.test.tsx src/app/_frontend/readerPage.test.tsx src/app/_frontend/readerRemoval.test.ts` | Pass (5 files, 164 tests, including all 11 new test cases in `readerKeepRead.test.tsx` and 3 updated/added unit cases in `readerReload.test.ts`) |
| Full unit & DOM test suite | `pnpm exec vitest run --reporter=dot` | Pass (166 files, 2,350 tests, exit 0) |
| Typecheck & lint | `pnpm typecheck && pnpm lint` | Pass (0 errors, exit 0) |
| CI source gates & `void`/`eslint-disable` scan on fix commits | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs`, and `git diff 58aa2e4..3b74844 -- src/` | Pass (all 3 gates exit 0; 0 `void` expressions and 0 `eslint-disable` directives added) |
| Finding 1 closure & regression check (`aa4caf6`) | Code trace of `loadUnread` `.catch` (`src/app/_frontend/reader.tsx:1296-1299`) across all request-ordering interleavings + repro + regression test | Held (closed, 0 regressions) |
| Finding 2 closure & regression check (`d3ba9a1`, `13c4544`, `3b74844`) | Code trace of `placeAfterReload` (`src/app/_frontend/readerReload.ts:109-118`) and its sole caller `replaceItems` (`src/app/_frontend/reader.tsx:4497-4535`) across on-screen/off-screen list & grid, `restored`, `next = []`, `removeFeedRows`, and `autoMarkRead` rollback + repro + regression tests | Held (closed, 0 regressions) |
| Finding 3 closure & regression check (`bac7839`, `8f401d2`) | Code trace of `capped` (`src/app/_frontend/reader.tsx:1267-1272`) and `listWindowFloor` (`src/lib/unreadSummary.ts:380-384`) across dated/undated tails, empty `fresh`, arrival race, and scoped reads + repro + regression tests | Held (closed, 0 regressions) |
| Finding 4 closure & regression check (`c217d45`) | Code trace of `heldBackRef` cleanup in `markAllInScope` (`src/app/_frontend/reader.tsx:1699`) and `removeFeedRows` (`src/app/_frontend/reader.tsx:2402`) across Mark all read success/failure/Undo, sidebar unsubscribe, Manage Feeds unsubscribe, and other-feed preservation + repros + regression tests | Held (closed, 0 regressions) |
| Live browser gate (`scripts/gate-retirement.mjs`) | Real Chromium + Mongo + `ALLOW_LOOPBACK_FETCH=1` | Not run (requires running lane server, Mailpit, and Mongo) |

**Overall:** All 4 MEDIUM merge blockers from `pre-pr-review-3.md` (Findings 1 to 4) are cleanly closed, confirmed by all 5 preserved repro tests, the 14 added/updated regression test cases across `readerKeepRead.test.tsx` and `readerReload.test.ts`, and line-by-line caller audits across all 7 fix commits. None of the fix commits introduced a regression, and typecheck, lint, all 3 CI source gates, and all 2,350 unit/DOM tests pass. The 4 LOW findings from review 3 (Findings 5 to 8) were deferred out of this pass as follow-ups.

## Prior-review closure

- **Fully fixed (4 of 4 worked MEDIUMs):**
  - **Finding 1 (MEDIUM)**, closed by `aa4caf699db07fbb79fe2707e1cd1892b497a0c9`: `loadUnread` `.catch` (`src/app/_frontend/reader.tsx:1296-1299`) now clears `dropReadRef.current` whenever `seq === loadSeqRef.current` regardless of `dropRead`. Preserved repro `Finding 1` and new test `stay after a refresh that another reload overtakes, when that reload fails` pass.
  - **Finding 2 (MEDIUM)**, closed by `d3ba9a160b52a5c8c1b90125f3b65904e58e43f0`, `13c454401ba6a376bed1c2d1acc1a85fa01d8d18`, and `3b748443bfc5bbdb6ba1354c880fab72c4c6e0e2`: `placeAfterReload` (`src/app/_frontend/readerReload.ts:109-118`) now sets `where: null` whenever no row from `onward` survives (falling back to the nearest surviving row in `above`, or `{ id: next[0], where: null }` when no prior row survives in a non-empty `next`, and `null` when `next` is empty). Preserved repro `Finding 2`, the 4 list/grid regression cases in `readerKeepRead.test.tsx`, and the 3 unit cases in `readerReload.test.ts` pass.
  - **Finding 3 (MEDIUM)**, closed by `bac78397b644d558421ec67278f09e883513fcb8` and `8f401d203603a79124adf6c43d928bb87dbca208`: `loadUnread` (`src/app/_frontend/reader.tsx:1267-1272`) computes `capped = typeof j?.windowFloor === 'string' || (!fresh.at(-1)?.publishedAt && typeof j?.totalUnread === 'number' && fresh.length < j.totalUnread)` while leaving `listWindowFloor` untouched. Preserved repro `Finding 3` and the new list/grid undated-cap and dated-tail arrival-race regression tests in `readerKeepRead.test.tsx` pass.
  - **Finding 4 (MEDIUM)**, closed by `c217d45eaf7a5ee4bb384ba1abd00afe30cf79d2`: `markAllInScope` (`src/app/_frontend/reader.tsx:1699`) and `removeFeedRows` (`src/app/_frontend/reader.tsx:2402`, before the early return when the feed has no mounted rows) now evict matching feeds from `heldBackRef.current`. Preserved repros `Finding 4a` and `Finding 4b` and both new `stay away when such a mark fails after ...` tests (which also confirm other feeds' failed marks still restore) pass.
- **Partially fixed:** 0.
- **Untouched / deferred (4 LOWs, explicitly outside this remediation pass):** Findings 5 (`selectedFeed` after Manage Feeds unsubscribe), 6 (grid unmount before `scroll` event), 7 (on-screen rows inserted before a held row with `offset > 0` added to `putAboveRef`), and 8 (`Undo` button left on row marked unread).

## Confirmed Issues

No confirmed issues (0 unclosed findings, 0 regressions).

## Reviewed and Dismissed

- held: Finding 1 (`aa4caf6`, `src/app/_frontend/reader.tsx:1296-1299`) — preserved repro and regression test pass; when `dropRead` is `true` or `seq !== loadSeqRef.current`, behaviour is unchanged from parent `58aa2e4`, and when `dropRead` is `false` and `seq === loadSeqRef.current`, clearing `dropReadRef.current` only prevents a stale superseded refresh intent from leaking to a later unasked reload.
- held: Finding 2 (`d3ba9a1`, `13c4544`, `3b74844`, `src/app/_frontend/readerReload.ts:109-118`) — preserved repro and regression tests pass across list and grid; `refresh: true`, surviving `onward` rows, and `next = []` are unchanged from parent `58aa2e4`; on-screen and off-screen `replaceItems` branches (`src/app/_frontend/reader.tsx:4497-4535`), `removeFeedRows`, and `autoMarkRead` rollback handle `{ id, where: null }` cleanly without hiding new unread rows.
- held: Finding 3 (`bac7839`, `8f401d2`, `src/app/_frontend/reader.tsx:1267-1272`) — preserved repro and both regression tests pass; `listWindowFloor` (`src/lib/unreadSummary.ts:380-384`) is untouched; empty `fresh` is guarded by `last !== undefined` in `mergeReload`; dated tails never flip `capped` on a count arrival race; the narrow undated-tail arrival race and 5,000-item scoped undated cap remain accepted/pre-existing LOW items already recorded in `pre-pr-review-3.md`.
- held: Finding 4 (`c217d45`, `src/app/_frontend/reader.tsx:1699, 2402`) — preserved repros 4a and 4b and both regression tests pass; covers Mark all read (`markAllInScope`), sidebar unsubscribe (`unsubscribe` -> `removeFeedRows`), and Manage Feeds unsubscribe (`onChanged` -> `removeFeedRows`); Mark all read failure (`reloadAfterFailedMarkAll` -> `loadUnread()`) and Mark all read Undo (`sendMarkAllUndo` -> `reloadListAndCounts()`) reload from the server and still recover unread items whose auto-marks failed; other feeds' held-back rows stay intact.
- not run: Live browser gate (`scripts/gate-retirement.mjs`) — requires a running lane dev server with `ALLOW_LOOPBACK_FETCH=1`, Mailpit, and MongoDB; neither plain script nor narrowed vitest config can substitute for real Chromium/Mongo execution.

## Verdict

**No proven break.** All 4 MEDIUM blockers from `pre-pr-review-3.md` (Findings 1 to 4) are closed with **0 unclosed findings** and **0 regressions** (0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW). The 4 deferred LOW findings from `pre-pr-review-3.md` (Findings 5 to 8) remain open as follow-ups outside this remediation pass. Confirm `scripts/gate-retirement.mjs` is green in the lane before merging.
