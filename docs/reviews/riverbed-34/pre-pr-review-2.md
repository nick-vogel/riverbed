# Pre-PR review: riverbed#34 Fix gate checks that can't fail, part 1 (re-check of review 1)

**Branch:** `riverbed-34-gate-checks-1` vs `origin/main` (merge-base `d3c837d9497f33a6229a5afd27f0fa74293e143d`)
**Reviewed at:** HEAD `effe624f52865e0a6a2ba2e4550479b618ee8e63` ("riverbed#34 pre-PR review 1: record the remediation of findings 1 to 4") + 0 files with uncommitted changes, 0 untracked files, 31 files total, +723 / −293
**Re-checked doc:** `docs/reviews/riverbed-34/pre-pr-review-1.md`, added in `ebe4f3e`
**Scope, the four fix commits:**
- `7836d61` finding 2: the converter check missed re-exports and the video's own files
- `16db4cb` finding 3: six checks could not fail
- `34f4db6` finding 4: the ember label on the dark features page was too low in contrast
- `94b57dc` finding 1: the accessibility audit could not see sections below the first screen

The closure table in review 1 names the same four commits.
**Reviewed against:** the findings and briefs in review 1. A re-check does not look for new defects in code the fixes did not touch.
**Date:** 2026-12-28
**Reviewer:** 1 reader, no agents

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Finding 2 repro | `bash docs/reviews/riverbed-34/repro/capture-consumers-gaps.sh`, with the gate from `7836d61^` and then from HEAD | Parent: 2 of 4 cases wrong, exit 1. HEAD: all 4 correct, exit 0 |
| Finding 2 regression test | `pnpm exec vitest run scripts/lib/gate-capture-consumers.test.mjs`, at HEAD and in a scratch worktree holding the parent's gate | Parent: 2 failed, 1 passed. HEAD: 3 passed |
| Findings 1 and 4 repro | `node docs/reviews/riverbed-34/repro/a11y-hidden-sections.mjs`, in a scratch worktree at `34f4db6^` and at HEAD | Parent: 1 contrast violation on `/features` dark with reduced motion, exit 1. HEAD: 0 violations and 0 hidden sections with reduced motion on both pages in both themes, exit 0 |
| Finding 3, the four repaired waits | The wait and assertion lines taken from each gate at `16db4cb^` and at HEAD, run in Chromium on a stub page where the app works and where it is broken | Working: `ok` on both sides. Broken: the parent throws `TimeoutError` with no check name, HEAD prints `FAIL:` with the check's name. Same result for all four |
| Finding 3, the two deletions | Read, with the replacement coverage located | See Prior-review closure |
| Regression check per commit | Each fix diff read with its direct callers. The converter gate also run with the parent's and HEAD's version on the same tree | None found (see Reviewed and Dismissed) |
| Typecheck, typed lint | `pnpm typecheck`, `pnpm lint` | Pass. Lint does not cover `scripts/**/*.mjs` |
| Unit suite | `pnpm exec vitest run` | Pass, 123 files, 1706 tests |
| Static gates | `gate-capture-consumers.mjs`, `gate-module-boundary.mjs`, `gate-emdash-oracle.mjs` | Pass |
| Live browser gates | Not run: this lane's app server and Mailpit are down, and a review starts no infrastructure | The live results for `gate-a11y`, `gate-chrome`, `gate-blog`, `gate-features`, `gate-account-delete`, `gate-demo-stateless` and `gate-demo-shell` are the remediation's own record, not repeated here |

**Overall:** All four fixed findings are closed, and no fix broke something that worked. Two things from review 1 are still open before the PR: Nick's answer on the one-word colour change, and a live run of the changed gates that no pass has run yet.

## Prior-review closure
Fixed: 4. Partly fixed: 0. Not attempted: 2 (findings 5 and 6, both LOW, left out of the remediation on purpose).

- **Finding 1 (MEDIUM), closed.** The marketing audit runs with reduced motion, where every section shows at once, and a new assertion fails when any section is still at opacity 0. The repro runs the same setting and the same opacity test: without reduced motion it counts 3 of 4 and 5 of 6 sections hidden, with it 0.
- **Finding 2 (MEDIUM), closed.** Both stated ways in now turn the gate red, and the new test fails against the old gate. The video's scan went from 5 files to 7 (`video/constants.ts` and `video/palette.ts`).
- **Finding 3 (MEDIUM), closed.** The four repeated waits now report by name. The passkey count in the `identity` case is gone, and the `isolation` case still proves passkey deletion with an enrolled passkey (`scripts/gate-account-delete.mjs:883` before, `:915` after). The skipped theme click is gone, and `scripts/gate-demo-shell.mjs` still asserts that `/demo` has no `reader-theme-toggle`.
- **Finding 4 (LOW), closed.** The label uses `--ember-text`. In light both tokens are `#a85517`, so only dark changes.

## Confirmed Issues
None. No finding is still open among the four fixed, and no regression was found.

## Needs Further Investigation
### A. The changed gates no pass has run live
Carried over from review 1, item A, now smaller. The remediation ran 6 of the 25 changed gates that need a live lane, which leaves 19 (`gate-demo-shell` was run too, but this branch does not change it). To confirm the rest, seed a live lane as review 1 describes, then run `pnpm gate:reader`, `pnpm gate:demo`, `pnpm gate gate-blog-rss`, `pnpm gate gate-opml` and `gate-c-limits` (two modes, described in its header).

## Reviewed and Dismissed
- `34f4db6` and `scripts/gate-features.mjs:210`, which looks for `text-ember-strong` in the home page markup. It reads the quote's emphasis span at `src/components/MarketingBlocks.tsx:698`, which the fix leaves alone.
- `7836d61`, `resolveTs` returning a path with no extension when no file matches. The parent always added `.ts`. All three `src/` modules the video imports are `.ts` files and resolve as before, and the gate gives the same verdicts on the current tree with both versions.
- `16db4cb`, a gate that carries on after a wait fails. Each of the three gates counts the failure and exits 1 at the end, or throws on a later step after the named `FAIL` line. The parent also exited non-zero.
- `16db4cb`, the lost theme click in `gate-demo-stateless.mjs`. `/demo` renders no such control, so the click never ran.
- `94b57dc`, the hero video no longer audited while it autoplays. Review 1 declared that drop. `scripts/gate-video-embed.mjs` still checks that the video loads and which file each theme plays, though not its accessibility.

## Test quality
Tests added by the fixes: 3, in `scripts/lib/gate-capture-consumers.test.mjs`. Against the parent's gate 2 fail, as they should. The third passes on both sides: it is the control that the unmodified tree is clean.

## Before opening the PR
- **CI readiness:** typecheck, lint, the unit suite and the three static gates pass at HEAD.
- **Commit hygiene:** the tree is clean apart from this doc. Commit it as `riverbed#34 pre-PR review 2`.
- **Decision for Nick:** the issue says no app behaviour changes, and `34f4db6` changes one colour class in the app. Keep `34f4db6` and `94b57dc` together or drop them together: without the colour change, `gate-a11y` fails on `/features` in dark.

## Verdict
**The fixes pass the re-check, and nothing here needs another fix round.** Before the PR opens, Nick answers the colour question and the gates under item A run on a live lane. Findings 5 and 6 can be follow-ups.
