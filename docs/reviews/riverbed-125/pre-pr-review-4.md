# Pre-PR review: riverbed#125 first 100 articles in the page (adversarial re-check of review 3)

**Branch:** `riverbed-125-first-hundred` vs `origin/main` (merge-base `b96cd849f3aae1fe81356ada3f831a87ab3cd73b`, `Merge pull request #147 from nick-vogel/riverbed-132-counts-only`)
**Reviewed at:** HEAD `0ff7969bcb0e534c42648f3e2fea6182631d34f2` (`riverbed#125 Record the fixes of findings 1 and 2 in pre-PR review 3`), clean working tree (0 uncommitted files, 0 untracked files at review start); branch total 17 files, +2697 / -84
**Re-checked doc:** `docs/reviews/riverbed-125/pre-pr-review-3.md` (added at `1343509a5d82e5f7fc281a611785a1a826a5d943`, `riverbed#125 pre-PR review 3`)
**Scope (fix commits since `1343509a5d82e5f7fc281a611785a1a826a5d943`):** 2 fix commits matched by `git log --reverse --format='%H %s' 1343509a5d82e5f7fc281a611785a1a826a5d943..HEAD --grep "pre-PR review 3 finding"` (matches the Remediation table in `pre-pr-review-3.md`), 2 files (`src/app/_frontend/reader.tsx`, `src/app/_frontend/readerKeepRead.test.tsx`), +99 / -5:

- `dd95265f18a0e0244a13929394db306c6ef33f9e` (`riverbed#125 pre-PR review 3 finding 1: A failed mark or save overrides a list answer that knew better`)
- `afaa2c3271e62e90071d03db54fbbeb2c99460ca` (`riverbed#125 pre-PR review 3 finding 2: A feed opened at the second try shows the read articles again`)

One non-fix commit also landed after `1343509a5d82e5f7fc281a611785a1a826a5d943`: `0ff7969bcb0e534c42648f3e2fea6182631d34f2` (`riverbed#125 Record the fixes of findings 1 and 2 in pre-PR review 3`), touching only `docs/reviews/riverbed-125/pre-pr-review-3.md` (+15 / -0).

**Reviewed against:** `docs/reviews/riverbed-125/pre-pr-review-3.md` (Findings 1 to 6, Remediation table, and Approach decisions), `CLAUDE.md`, and `~/.claude/docs/review/recheck.md`
**Date:** 2026-12-31
**Reviewer:** Gemini 4 Neon (high), adversarial re-check

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Fix-commit surface and closure table parity | `git log --reverse --format='%H %s' 1343509..HEAD --grep "pre-PR review 3 finding"` compared against `pre-pr-review-3.md` Remediation table | Match: exact 2 fix commits (`dd95265`, `afaa2c3`); `0ff7969` updates `pre-pr-review-3.md` only |
| Preserved repro (`pre-pr-review-3.md`, Findings 1 and 2) | `pnpm exec vitest run --config docs/reviews/riverbed-125/repro/review-3.vitest.config.ts --root . -t "Finding 1:\|Finding 2:"` | Closed: both Finding 1 and Finding 2 repro cases pass (2/2) |
| Preserved repro (`pre-pr-review-3.md`, all 6 cases) | `pnpm exec vitest run --config docs/reviews/riverbed-125/repro/review-3.vitest.config.ts --root .` | Matches Remediation table: Findings 1 and 2 pass (2/6); deferred LOW Findings 3 to 6 still fail (4/6) |
| Preserved repro (`pre-pr-review-1.md`, Finding 1) | `pnpm exec vitest run --config docs/reviews/riverbed-125/repro/review-1.vitest.config.ts --root . -t "Finding 1:"` | Pass: both `early` and `late` cases pass (2/2), confirming no regression on scroll-read failed saves |
| Targeted reader frontend suites | `pnpm exec vitest run` on 11 reader suites (`readerKeepRead`, `readerAnswer`, `readerPage`, `readerReload`, `readerRemoval`, `readerRouteLoad`, `readerSelectionAdvance`, `readerOutboxLoad`, `readerListRender`, `newItemsDotScope`, `reader/optimisticMutation`) | Pass (11 files, 314/314 tests, including all 99 tests in `readerKeepRead.test.tsx` with the 5 new tests from `dd95265` and 2 new tests from `afaa2c3`) |
| Bootstrap and gate config unit suites | `pnpm exec vitest run src/functions/readerBootstrap.functions.test.ts scripts/lib/gate-suites.test.mjs scripts/lib/eslint-config.test.mjs` | Pass (3 files, 110/110 tests) |
| Typecheck, lint, and diff hygiene | `pnpm typecheck && pnpm lint` and `git diff 1343509..afaa2c3 -- src/` scan for `eslint-disable`, expression-position `void`, and em-dashes | Pass (0 type or lint errors; 0 `eslint-disable`, 0 expression-position `void`, 0 em-dashes) |
| Static source gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-capture-consumers.mjs`, `node scripts/gate-optimistic-sources.mjs` | Pass (all 4 static gates exit 0) |
| Closure and regression audit of `dd95265` and `afaa2c3` | Code trace of `lateMarksRef`, `heldBackRef`, `followMark`, `loadUnread`, `shownScopeRef`, `staysWhenRead`, and `visibleItems` in `src/app/_frontend/reader.tsx` and `src/app/_frontend/readerAnswer.ts` | Held: both MEDIUM findings are closed across their full stated triggers with 0 regressions against their parent commits |
| Live Playwright/MongoDB gates (`gate-first-hundred.mjs`, `gate-cursor-clock.mjs`, `gate-kick-failure.mjs`) and iPhone scroll check | Requires live dev server, MongoDB, Mailpit, and iOS device | Not run (live infrastructure is outside this re-check pass) |

**Overall:** Both MEDIUM merge blockers from `pre-pr-review-3.md` (Findings 1 and 2) are closed by `dd95265` and `afaa2c3`, proved by their preserved repros, 7 new regression tests in `readerKeepRead.test.tsx`, and a clean caller audit with 0 regressions. Resetting `late.changed` in `loadUnread` also closes the in-flight `mark-unread` across a newer list read that the original recommended diff missed, and marking every `late.read` entry removed in the `shownScopeRef` layout effect covers repeated scope switches while an auto-mark is still in flight. Findings 3 to 6 (all LOW) remain deferred as recorded and can ship as follow-up tickets.

## Prior-review closure

- **Fully fixed / closed (2 of 6):**
  - **Finding 1 (MEDIUM, failed mark or save stays in `lateMarksRef` and makes an arriving `loadUnread` resurrect already-read items and inflate unread counts):** Closed by `dd95265f18a0e0244a13929394db306c6ef33f9e`. The preserved `Finding 1` repro and all 5 new tests in `src/app/_frontend/readerKeepRead.test.tsx` pass, covering failed `mark-read` and `save` on items read on another device, failed `mark-unread` whose write reached the server before or during a retried `loadUnread`, and preservation of an earlier successful scroll-read when a later `mark-unread` fails before the original `loadUnread` lands.
  - **Finding 2 (MEDIUM, failed scope-switch retry loses `dropRead` without marking cleared scroll-read rows as removed, resurrecting them into the new scope):** Closed by `afaa2c3271e62e90071d03db54fbbeb2c99460ca`. The preserved `Finding 2` repro and both new tests in `src/app/_frontend/readerKeepRead.test.tsx` pass, proving that retried scope reads with an `early` server answer leave scroll-read rows out when the auto-marks succeed and restore them unread when the auto-marks fail.
- **Partially fixed:** 0.
- **Untouched / deferred (4 of 6):**
  - **Findings 3 to 6 (LOW):** Deferred as below MEDIUM per `pre-pr-review-3.md`'s Remediation table; their 4 preserved repro cases still fail as recorded.

## Confirmed Issues

No confirmed issues.

## Reviewed and Dismissed

- held: `dd95265` closure of Finding 1 across all mark and save paths (`src/app/_frontend/reader.tsx:1041,1260-1263,3228-3256`) - proved by `review-3.repro.test.tsx` (`Finding 1`) and 5 new tests in `readerKeepRead.test.tsx`; entries with `waiting === 0 && !changed` are deleted from `lateMarksRef` before the next list answer settles, closing both the failed-read and failed-unread directions.
- held: `dd95265` regression check on `late.changed` reset in `loadUnread` and `heldBackRef` restoration (`src/app/_frontend/reader.tsx:1260-1263,3253-3256`) - resetting `late.changed = false` in `loadUnread` only clears mutations whose HTTP response already arrived before the newer `loadUnread` was sent (so the server already reflects them), while any still-queued mutation that succeeds afterwards sets `late.changed = true` again; when a `loadUnread` lands while `waiting > 0` and holds the row back in `heldBackRef`, a failing mark still pops `heldBackRef` and restores the row after deleting the `!late.changed` entry; `review-1.repro.test.tsx` (2/2) and all 99 tests in `readerKeepRead.test.tsx` pass.
- held: `afaa2c3` closure of Finding 2 (`src/app/_frontend/reader.tsx:4193-4199`) - proved by `review-3.repro.test.tsx` (`Finding 2`) and 2 new tests in `readerKeepRead.test.tsx`; setting `late.removed = true` for every `late.read` entry in the `shownScopeRef` layout effect ensures retried scope reads (`refresh = false`) hold scroll-read rows back in `heldBackRef` and restore them unread if their auto-mark fails, while leaving `dropReadRef.current = false` on `.catch` (`reader.tsx:1344`) intact for failed manual Refreshes.
- cleared: `afaa2c3` regression check on setting `late.removed = true` across all `late.read` entries on scope change (`src/app/_frontend/reader.tsx:4084-4087,4193-4199`) - the layout effect runs only when `listScopeKey` changes, where line 4198 already filters out every `staysWhenRead` row (`justMarked`, `pendingSheetRemoval`, `exiting`), and a succeeding first scope read already passed `refresh = true`; if an auto-mark held back by an earlier scope later fails after switching to a different feed, `visibleItems` (`scopedItems` at line 4084) excludes foreign-feed rows from rendering, and any later `unread`/`undo` clears `late.removed = false` via `intend(false)` (`reader.tsx:3240`).
- not run: Live Playwright and MongoDB gates (`scripts/gate-first-hundred.mjs`, `scripts/gate-cursor-clock.mjs`, `scripts/gate-kick-failure.mjs`) and the manual iPhone scroll-while-list-arrives check - live dev server, MongoDB, Mailpit, and iOS device are outside this re-check pass.

## Verdict

**Ready to merge (no proven break; Findings 1 and 2 closed with 0 regressions).** Both MEDIUM merge blockers from `pre-pr-review-3.md` are closed by `dd95265` and `afaa2c3` with 0 unclosed findings and 0 regressions (0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW). Findings 3 to 6 (all LOW) remain deferred as follow-ups. Run the remaining live reader gates (`gate-cursor-clock`, `gate-kick-failure`) and the iPhone scroll check per the PR checklist before merge.
