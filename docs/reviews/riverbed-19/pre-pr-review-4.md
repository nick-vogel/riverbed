# Pre-PR review: riverbed#19 Privacy and features copy doesn't match what is stored (adversarial re-check)

**Branch:** `riverbed-19-privacy-copy` vs `origin/main` (merge-base `c179f098619fbb7baffebad7955b497db82edd6c`, `Merge pull request #15 from nick-vogel/ci-app-job-boot`)
**Reviewed at:** HEAD `abc3ff0ebc6182a016974ab7989539a7f26877f4` (`riverbed#19 pre-PR review 3 closure`) + 0 files with uncommitted changes, 10 files total vs base (+621 / −14)
**Re-check scope:** `docs/reviews/riverbed-19/pre-pr-review-3.md` (added at `d19ba13ae2b231e7a60e7c5372f7c683852efdbd`, `riverbed#19 pre-PR review 3`); grep fix list has 1 commit: `0ce874784f9167cf26e33e6760b6e3ce1efa0e9a` (`riverbed#19 pre-PR review 3 finding 2: privacy page asked people to email us without an address`, 1 file, +1 / −1). The closure table in `pre-pr-review-3.md` also names `f248886008abf5a32f0b583a8fb8c87de8a8b0a9` (`Merge remote-tracking branch 'origin/main' into riverbed-19-privacy-copy`), which brought in `81bf1c49a7f9cffc88f0341b03cce40e1d0bd95c` (`Merge pull request #21 from nick-vogel/riverbed-18-account-delete-feed-adds`) to close Finding 1.
**Reviewed against:** `docs/reviews/riverbed-19/pre-pr-review-3.md` (Confirmed Issues, remediation briefs, Approach decisions, and Remediation closure table), `scripts/seed-marketing-copy.mjs`, `src/lib/accountDelete.ts`, `src/lib/accountDelete.test.ts`, and `scripts/gate-account-delete.mjs`
**Date:** 2026-12-27
**Reviewer:** Gemini 4 Neon (high), adversarial re-check

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Setup: surface discovery | `DOC_AT=$(git log --diff-filter=A --format=%H -1 -- docs/reviews/riverbed-19/pre-pr-review-3.md)` (`d19ba13`) and `git log --reverse --format='%H %s' "$DOC_AT"..HEAD --grep "pre-PR review 3 finding"` | Pass (1 commit in grep list: `0ce8747`; closure table also names merge commit `f248886` from `origin/main` for Finding 1, noted above) |
| Setup: typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (0 errors) |
| Setup: typed lint | `pnpm lint` (`eslint .`) | Pass (0 errors) |
| Setup: unit suite | `pnpm exec vitest run` | Pass (119 test files, 1,758 tests passed) |
| Setup: static gates | `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, `node scripts/gate-optimistic-sources.mjs` | Pass (all assertions passed) |
| Finding 1 closure: `account-delete-feed-adds` repro & regression tests | Executed preserved repro `pnpm exec vitest run --config docs/reviews/riverbed-19/repro/vitest.config.ts --root . docs/reviews/riverbed-19/repro/account-delete-feed-adds.test.ts`, plus `pnpm exec vitest run src/lib/accountDelete.test.ts scripts/lib/collection-taxonomy.test.mjs`, parent-vs-HEAD check against `f248886^1:src/lib/accountDelete.ts`, AC11 static checks, and inspection of `scripts/gate-account-delete.mjs` | Held (`account-delete-feed-adds.test.ts` passes on HEAD; 59/59 tests pass in `accountDelete.test.ts` and `collection-taxonomy.test.mjs`; `cascadeDelete` deletes `feed-adds` before `users` with scoped `{ user: { equals: actingUser.id } }` and documented `overrideAccess: true`; `gate-account-delete.mjs` derives `OWNED_MONGO` from non-legacy `userOwnedCollections()` and seeds `feed-adds`) |
| Finding 2 closure: `privacy-waitlist-contact` repro & parent-vs-HEAD regression check | Executed preserved repro `pnpm exec vitest run --config docs/reviews/riverbed-19/repro/vitest.config.ts --root . docs/reviews/riverbed-19/repro/privacy-waitlist-contact.test.ts`, plus parent (`0ce8747^`) vs HEAD comparison in `mktemp -d` checking `node --check`, `convertLexicalToHTMLAsync`, `"What we collect"`, `EM_DASH_RE`, AC9, AC10 (`! grep -qi "encrypt" scripts/seed-marketing-copy.mjs`), and exact invariance of `home`, `faq`, and `features` | Held (`privacy-waitlist-contact.test.ts` passes on HEAD; parent had 0 emails and HEAD renders `hello@riverbedfeed.com` cleanly in Lexical HTML with 1,307 chars, 0 em-dashes, 0 `"encrypt"` matches, and byte-identical `home`/`faq`/`features` exports) |
| Live infrastructure gates (`gate-content.mjs`, `gate-features.mjs`, `gate-account-delete.mjs`) | `node --check scripts/seed-marketing-copy.mjs` and `node --check scripts/gate-account-delete.mjs` passed; live gates require a running lane dev server, Mongo, and Mailpit | Not run (no lane server/Mongo/Mailpit running in this review environment; offline Lexical, schema, em-dash, and unit checks passed) |

**Overall:** Both MEDIUM breaks from `docs/reviews/riverbed-19/pre-pr-review-3.md` are closed and proved by execution, with zero regressions introduced by either fix. Typecheck, lint, all 1,758 unit tests, the static gates, and both preserved repros pass cleanly on HEAD. Finding 3 (LOW, unshipped design prototype) remains intentionally deferred, and the Cloudflare Email Routing prerequisite for `hello@riverbedfeed.com` recorded in `pre-pr-review-3.md` must be active before the live `/privacy` page in Payload admin is updated to this copy.

## Prior-review closure

Re-checked against `docs/reviews/riverbed-19/pre-pr-review-3.md`:

- **Finding 1 (MEDIUM)** — **Fully closed** via `f248886008abf5a32f0b583a8fb8c87de8a8b0a9` (`Merge remote-tracking branch 'origin/main' into riverbed-19-privacy-copy`, carrying `81bf1c49a7f9cffc88f0341b03cce40e1d0bd95c`, `Merge pull request #21 from nick-vogel/riverbed-18-account-delete-feed-adds`). `src/lib/accountDelete.ts:115-124` now deletes `feed-adds` rows for `actingUser.id` before deleting `users`, `src/lib/accountDelete.test.ts` dynamically checks every collection with a `users` relationship, `scripts/gate-account-delete.mjs` seeds and checks `feed-adds`, and the preserved repro `docs/reviews/riverbed-19/repro/account-delete-feed-adds.test.ts` passes.
- **Finding 2 (MEDIUM)** — **Fully closed** via `0ce874784f9167cf26e33e6760b6e3ce1efa0e9a` (`riverbed#19 pre-PR review 3 finding 2: privacy page asked people to email us without an address`). `scripts/seed-marketing-copy.mjs:252` now directs waitlist-only visitors to `hello@riverbedfeed.com`, matching the Approach decision in `pre-pr-review-3.md`, and the preserved repro `docs/reviews/riverbed-19/repro/privacy-waitlist-contact.test.ts` passes with no regressions.
- **Finding 3 (LOW)** — **Untouched (intentionally deferred)** per the closure table in `pre-pr-review-3.md` (`docs/design/components/MarketingFeatures.jsx:12,33` remains an optional follow-up).

## Confirmed Issues

None. (0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW.)

## Reviewed and Dismissed

- held: Finding 1 closure (`f248886` / `81bf1c4`) — `docs/reviews/riverbed-19/repro/account-delete-feed-adds.test.ts` passes on HEAD (`f248886^1` omitted `feed-adds`); `src/lib/accountDelete.test.ts` (4 tests) and `scripts/lib/collection-taxonomy.test.mjs` (55 tests) pass; AC11 export and `cascadeDelete` static counts (`3` exports, `3` `overrideAccess: true` code lines total, `C=4, T=2, O=2` across `feed-adds` and `refresh-outcomes`) hold; `scripts/gate-account-delete.mjs` includes `feed-adds` via `OWNED_MONGO` and seeds it via `addFeedAndWait`.
- held: Finding 2 closure and regression check (`0ce8747`, `scripts/seed-marketing-copy.mjs:252`) — `docs/reviews/riverbed-19/repro/privacy-waitlist-contact.test.ts` passes on HEAD; parent (`0ce8747^`) vs HEAD comparison in `mktemp -d` confirms valid ESM syntax, clean Lexical HTML rendering (`1,281` chars -> `1,307` chars, single `richText` block), `"What we collect"` preserved, 0 em-dashes, 0 `"encrypt"` matches (AC10), AC9 intact, and byte-identical `home`, `faq`, and `features` exports.
- not run: Live infrastructure gates (`scripts/gate-content.mjs`, `scripts/gate-features.mjs`, `scripts/gate-account-delete.mjs`) — require a running lane dev server, Mongo, and Mailpit, none of which are running in this review environment; both `scripts/seed-marketing-copy.mjs` and `scripts/gate-account-delete.mjs` pass `node --check`, and offline Lexical, em-dash, and unit checks passed.

## Verdict

**No proven break.** Both MEDIUM findings from `docs/reviews/riverbed-19/pre-pr-review-3.md` are closed with zero regressions, leaving 0 merge blockers. Finding 3 (LOW, `docs/design/components/MarketingFeatures.jsx`) remains a non-blocking follow-up, and per the Approach decision in `pre-pr-review-3.md`, Cloudflare Email Routing for `hello@riverbedfeed.com` should be active before updating the live `/privacy` page in Payload admin.
