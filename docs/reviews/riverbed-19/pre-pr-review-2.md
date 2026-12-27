# Pre-PR review: riverbed#19 Privacy and features copy doesn't match what is stored (re-check)

**Branch:** `riverbed-19-privacy-copy` vs `origin/main` (merge-base `4ca487d2917f07077b018342b74208333abf3fd3`, `Merge pull request #14 from nick-vogel/ci-unit-test-workers`)
**Reviewed at:** HEAD `694b1933326b4a7935cad83e044bbc4c5c9ec0ce` (`riverbed#19 pre-PR review 1 closure`) + 0 files with uncommitted changes, 4 files total vs base (+192 / −14)
**Re-check scope:** `docs/reviews/riverbed-19/pre-pr-review-1.md` (added at `ab4642ebbb6f8ab442e42bad66a04c71196c838f`, `riverbed#19 pre-PR review 1`); 1 fix commit: `43ca4b442820ebfa024b7036f962a0d85bfcb98a` (`riverbed#19 pre-PR review 1 finding 1: features page promised a folder mapping step that import doesn't have`, 2 files, +4 / −4)
**Reviewed against:** `docs/reviews/riverbed-19/pre-pr-review-1.md` (Finding 1 remediation brief, Approach decisions, and closure table) and the shipped OPML import code (`src/app/_frontend/AddFeedDialog.tsx`, `src/lib/opml.ts`)
**Date:** 2026-12-27
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Re-check surface discovery | `DOC_AT=$(git log --diff-filter=A --format=%H -1 -- docs/reviews/riverbed-19/pre-pr-review-1.md)` and `git log --reverse --format='%H %s' "$DOC_AT"..HEAD --grep "pre-PR review 1 finding"` | Pass (1 fix commit `43ca4b4`, matching the closure table in `pre-pr-review-1.md`) |
| Finding 1 closure proof | `git grep -n "map each source folder\|OPML import with folder mapping" -- scripts/seed-marketing-copy.mjs docs/design/components/MarketingFeatures.jsx` on HEAD vs parent `43ca4b4^` extracted via `git show` into a `mktemp -d` folder, plus broad `git grep -n -i "OPML\|folder mapping\|map each"` scan and code check against `src/app/_frontend/AddFeedDialog.tsx` and `src/lib/opml.ts` | Pass (4 matches on `43ca4b4^`, 0 matches on HEAD; replacement copy matches shipped behavior and homepage phrasing) |
| Seed script syntax and em-dash hygiene | `node --check scripts/seed-marketing-copy.mjs` (both `43ca4b4^` and HEAD) + em-dash regex scan of `scripts/seed-marketing-copy.mjs` | Pass (valid ESM; 0 em-dashes) |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (0 errors) |
| Typed lint | `pnpm lint` (`eslint .`) | Pass (0 errors) |
| Unit test suite | `pnpm exec vitest run` | Pass (119 test files, 1,757 tests passed) |
| Static gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-optimistic-sources.mjs` | Pass (all assertions passed) |
| Live DB / Playwright gates (`gate-features.mjs`, `gate-content.mjs`) | Not run | Requires running dev server and MongoDB infrastructure; not started per review rules (`pre-pr-review-1.md` closure table records `gate-features` passing 74 checks on `43ca4b4`) |

**Overall:** Commit `43ca4b4` cleanly closes Finding 1 (MEDIUM) from `pre-pr-review-1.md` across both `scripts/seed-marketing-copy.mjs` and `docs/design/components/MarketingFeatures.jsx`, matching the shipped OPML import behavior and the recorded approach decision. No regressions were introduced: syntax, em-dash hygiene, `features` block structure, typecheck, lint, all 1,757 unit tests, and the static gates pass. The branch is ready to open a PR, with Finding 2 (LOW, previously deferred) and the live-admin release checks left as follow-ups.

## Prior-review closure

Re-checked against `docs/reviews/riverbed-19/pre-pr-review-1.md`:

- **Finding 1 (MEDIUM)** — **Fully fixed** by `43ca4b442820ebfa024b7036f962a0d85bfcb98a` (`riverbed#19 pre-PR review 1 finding 1: features page promised a folder mapping step that import doesn't have`). Both `scripts/seed-marketing-copy.mjs:296,299` and `docs/design/components/MarketingFeatures.jsx:12-13` now state that OPML import keeps the folders from the file rather than promising an interactive folder-mapping step on import.
- **Finding 2 (LOW)** — **Untouched (intentionally deferred)** per the closure table in `pre-pr-review-1.md` (findings below MEDIUM stay out of the fix pass). Still open as an optional cleanup or follow-up (`docs/design/components/MarketingFeatures.jsx:33`).

## Approach decisions

- Marketing copy about OPML import: say that folders come from the file, as the homepage copy already does (`scripts/seed-marketing-copy.mjs`, "keep your folders"). The mapping step in the `AddFeedDialog` design mock was deferred, so its design docs stay as they are. (Carried forward from `pre-pr-review-1.md`; `43ca4b4` conforms.)

## Confirmed Issues

None. (0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW.)

## Needs Further Investigation

None added by this re-check. Item A from `docs/reviews/riverbed-19/pre-pr-review-1.md` (checking whether the live `/privacy` page in production Payload admin includes a contact email address for waitlist-only deletion requests) remains an out-of-repo production check outside this re-check's scope.

## Reviewed and Dismissed

- `43ca4b442820ebfa024b7036f962a0d85bfcb98a` (`scripts/seed-marketing-copy.mjs:296,299` and `docs/design/components/MarketingFeatures.jsx:12-13`) — Verified against both the finding's trigger and `src/app/_frontend/AddFeedDialog.tsx:16-20,398-400` and `src/lib/opml.ts:148-167`. The updated body (`"Import an OPML export from Feedly, NetNewsWire, or Inoreader and keep your folders from the file..."`) and bullet (`"OPML import that keeps your folders"`) accurately describe automatic folder preservation from the uploaded OPML file's `<outline>` nesting, preserve the `features` layout block counts (1 `featuresHeader`, 3 `featureDeepDive`, 1 `capabilityGrid` with 6 items, 1 `waitlistCta`), preserve `MarketingFeatures.jsx`'s exports and surrounding `ROWS`/`SPOTS`, and introduce 0 em-dashes in `scripts/seed-marketing-copy.mjs`.

## Minor / nits

None introduced by the fix commit.

## Test quality

Fix commit `43ca4b4` modifies only marketing seed copy and its unshipped design mock, so it adds no test files. All 119 existing test files (1,757 tests), typecheck, typed lint, and the static gates pass.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (119 files / 1,757 tests), `node --check scripts/seed-marketing-copy.mjs`, `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, and `node scripts/gate-optimistic-sources.mjs` all pass. Live-server gates (`gate-features.mjs`, `gate-content.mjs`) will run in CI.
- **Commit hygiene:** Working tree had 0 uncommitted changes before this review doc; commit `docs/reviews/riverbed-19/pre-pr-review-2.md` if you keep re-check docs on the branch.
- **PR description & release sequencing (carried forward from `pre-pr-review-1.md`):**
  - Per `nick-vogel/riverbed#19` Done-when item 3, list the exact new wording for `/privacy` and `/features` in the PR description so it can be applied to the live pages in Payload admin.
  - Land `nick-vogel/riverbed#18` (removing `feed-adds` during account deletion) before or alongside updating the live `/privacy` page so the deletion statement holds for single-URL feed adds too.
  - Confirm whether the live `/privacy` page already carries a contact email address for waitlist-only removal requests (Item A from `pre-pr-review-1.md`).

## Verdict

**Ready to open a PR** (ready with follow-ups).

- **Gate before PR:** Clear. Finding 1 (MEDIUM) from `pre-pr-review-1.md` is closed with no regressions, and 0 confirmed findings remain at MEDIUM or above.
- **Follow-ups:** Finding 2 (LOW, deferred in `pre-pr-review-1.md`: `"cached on your device"` in `docs/design/components/MarketingFeatures.jsx:33`) and the live-admin release checks (Item A and coordinating with `nick-vogel/riverbed#18`).
