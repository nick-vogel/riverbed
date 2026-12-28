# Pre-PR review: riverbed#22 Replace nine useEffects that only copy state (adversarial)

**Branch:** `riverbed-22-derived-state-effects` vs `origin/main` (merge-base `4ca487d2917f07077b018342b74208333abf3fd3`, `Merge pull request #14 from nick-vogel/ci-unit-test-workers`)
**Reviewed at:** HEAD `57d4cdcb2318578e9024c1b77f4f61a83ebbb8cf` (`riverbed#22 pre-PR review 3 closure`) + 0 files with uncommitted changes; fix scope is 1 commit (`e6f7a6cd927450ba8149425cce12b100256bcc13`), 2 files changed (+53 / -8); delta since `b68a019f610c9f24b12b3771ce0b8e1b8f170cea` is 3 files (+64 / -8); full branch vs merge-base is 32 files (+1921 / -434)
**Re-check of:** `docs/reviews/riverbed-22/pre-pr-review-3.md` (added at `b68a019f610c9f24b12b3771ce0b8e1b8f170cea`, `riverbed#22 pre-PR review 3`; prior review HEAD was `93e2513559b3713c55358c3c812227a6eca93218`, `riverbed#22 pre-PR review 2`)
**Fix commits in scope:** `e6f7a6cd927450ba8149425cce12b100256bcc13` (`riverbed#22 pre-PR review 3 finding 1: a quick reopen of Add feed kept the last form`)
**Reviewed against:** `docs/reviews/riverbed-22/pre-pr-review-3.md` (Finding 1 remediation brief, Approach decisions, and Remediation closure table), `src/app/_frontend/AddFeedDialog.tsx`, `src/app/_frontend/AddFeedDialog.test.tsx`, `src/app/_frontend/reader.tsx:5744-5758`, and `docs/reviews/riverbed-22/repro/adversarial-add-feed-exit-reopen.repro.test.tsx`
**Date:** 2026-12-27
**Reviewer:** Gemini Neon (High), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Re-check surface match | `DOC_AT=$(git log --diff-filter=A --format=%H -1 -- docs/reviews/riverbed-22/pre-pr-review-3.md)` (`b68a019`) and `git log --reverse --format='%H %s' "$DOC_AT"..HEAD --grep "pre-PR review 3 finding"` compared against the closure table in `pre-pr-review-3.md` | Match: single fix commit `e6f7a6c` (`Finding 1`, MEDIUM); Findings 2 to 6 (`LOW`) explicitly skipped/deferred in closure table. |
| Finding 1 preserved repro (`pre-pr-review-3.md`) | `pnpm exec vitest run --config docs/reviews/riverbed-22/repro/vitest.adversarial.config.ts --root . docs/reviews/riverbed-22/repro/adversarial-add-feed-exit-reopen.repro.test.tsx` | **Held** (1 file, 1 test passed: resets folder, retry URL, and post limit on fast reopen during exit animation). |
| Earlier fast-reopen repro (`pre-pr-review-1.md` Finding 2) | `pnpm exec vitest run --config docs/reviews/riverbed-22/repro/vitest.config.mjs --root . docs/reviews/riverbed-22/repro/add-feed-fast-reopen.repro.test.tsx` | **Held** (1 file, 1 test passed: picks up new `defaultFolderId` during Radix `unmountSuspended`). |
| Changed unit test suite | `pnpm exec vitest run src/app/_frontend/AddFeedDialog.test.tsx` | **Held** (1 file, 3 tests passed, including the new fast-reopen regression test). |
| Parent (`e6f7a6c^`) vs HEAD parity and StrictMode regression check | Extracted `git show e6f7a6c^:src/app/_frontend/AddFeedDialog.tsx` into a `mktemp -d` folder and ran 6 Vitest jsdom checks under `<React.StrictMode>` comparing parent vs HEAD across: folder preselect, open-rerender typing preservation, blank next open after full unmount, no blank-field flash during 200ms exit animation, multi-cycle fast reopen (including `null` folder/URL reset), URL submit handoff, and zero `console.error` React warnings | **Held** (6/6 passed: parent reproduced the stale form leak on fast reopen while HEAD reset cleanly across multiple fast cycles with zero regressions and zero StrictMode warnings). |
| Promise check (`useEffect` count and `dialog.tsx` untouched) | `git grep -n "useEffect" -- src/app/_frontend/AddFeedDialog.tsx` and `git show --stat e6f7a6c` | **Cleared** (0 `useEffect` occurrences in `AddFeedDialog.tsx`; `src/components/ui/dialog.tsx` untouched). |
| Typecheck on HEAD | `pnpm typecheck` (`tsc --noEmit`) | Pass (exit 0). |
| Typed lint on HEAD | `pnpm lint` (`eslint .`) | Pass (exit 0). |
| Static boundary, em-dash, and optimistic-source gates | `node scripts/gate-module-boundary.mjs && node scripts/gate-emdash-oracle.mjs && node scripts/gate-optimistic-sources.mjs` | Pass (all assertions passed; 95 added string literals clean). |

**Overall:** The single blocking finding from `pre-pr-review-3.md` (Finding 1, MEDIUM) is closed and proved by execution, with zero regressions from `e6f7a6c`. Keying `AddFeedForm` on a render-updated opening count remounts a fresh form on every `false -> true` transition (including reopens inside Radix's 200ms CSS exit animation), keeps fields visible during the closing transition without flashing blank, preserves typing across re-renders while open, and introduces no `useEffect` or StrictMode warnings. Findings 2 through 6 (all LOW) were intentionally deferred in the closure table and remain non-blocking follow-ups.

## Prior-review closure

Re-checking `docs/reviews/riverbed-22/pre-pr-review-3.md` (6 confirmed findings total):

- **Fully fixed (1):**
  - **Finding 1 (MEDIUM) - Closed** by `e6f7a6cd927450ba8149425cce12b100256bcc13` (`riverbed#22 pre-PR review 3 finding 1: a quick reopen of Add feed kept the last form`). `src/app/_frontend/AddFeedDialog.tsx:98-117` tracks `{ open, count }` in state during render, increments `count` only on `false -> true` transitions, and passes `key={opening.count}` to `AddFeedForm`. Both preserved repros (`adversarial-add-feed-exit-reopen.repro.test.tsx` and `add-feed-fast-reopen.repro.test.tsx`), the new unit test in `src/app/_frontend/AddFeedDialog.test.tsx:72-89`, and the parent-vs-HEAD `<React.StrictMode>` parity check all pass on HEAD.
- **Partially fixed (0):** None.
- **Untouched / deferred (5):**
  - **Findings 2, 3, 4, 5 (LOW, introduced) and Finding 6 (LOW, pre-existing untouched) - Deferred** per the closure table in `pre-pr-review-3.md` (findings below MEDIUM stay out of the fix pass). Non-blocking follow-ups.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: Finding 1 preserved repro (`docs/reviews/riverbed-22/repro/adversarial-add-feed-exit-reopen.repro.test.tsx`) passed on HEAD, resetting `defaultFolderId` to `Folder Y`, `initialUrl` to `https://failed.example`, and `postLimit` back to default when reopened while Radix `DialogContent` stays mounted in its closing animation.
- held: Earlier fast-reopen repro (`docs/reviews/riverbed-22/repro/add-feed-fast-reopen.repro.test.tsx`) and the changed unit suite (`src/app/_frontend/AddFeedDialog.test.tsx`, 3 tests) passed on HEAD.
- held: Parent (`e6f7a6c^`) vs HEAD side-by-side `<React.StrictMode>` parity check in a temp dir confirmed parent leaked stale folder/URL/post-limit on fast reopen while HEAD closed the bug across multiple fast reopen cycles and preserved every existing behavior (no blank-field flash while closing, typing preserved on open re-render, blank form after full unmount, submit handoff to `onAddFeed`/`onOpenChange`, and zero React `console.error` warnings).
- cleared: `src/app/_frontend/AddFeedDialog.tsx:98-117` and `src/app/_frontend/reader.tsx:5744-5758`, zero `useEffect` calls exist in `AddFeedDialog.tsx`, `src/components/ui/dialog.tsx` is untouched, and the single production caller (`reader.tsx`) continues to pass `open`, `onOpenChange`, `defaultFolderId`, and `initialUrl` unchanged.

## Verdict

**No proven break. Ready to merge.**

- **Merge blockers:** 0 (0 CRITICAL, 0 HIGH, 0 MEDIUM). Finding 1 (MEDIUM) from `docs/reviews/riverbed-22/pre-pr-review-3.md` is closed and proved by execution, with zero regressions introduced by `e6f7a6cd927450ba8149425cce12b100256bcc13`.
- **Follow-ups (non-blocking LOW, deferred from `pre-pr-review-3.md`):** Findings 2, 3, 4, 5 (introduced, LOW) and Finding 6 (pre-existing untouched, LOW).
