# Pre-PR review: riverbed#56 Feeds can miss their favicon or show another blog's (adversarial, re-check of review 2)

**Branch:** `riverbed-56-own-icons` vs `origin/main` (merge-base `66be499c42c7206cbd10705eaeef52dcd91304f2`, `Merge pull request #82 from nick-vogel/riverbed-81-feed-icons`)
**Reviewed at:** HEAD `249ca1fddaf1d5a9221dffa80428451d6d19d3c8` (`riverbed#56 pre-PR review 2 finding 1: record the fix`), 0 files with uncommitted changes and 0 untracked files at the start (branch total: 12 files changed, +953 / −37)
**Re-check of:** `docs/reviews/riverbed-56/pre-pr-review-2.md` (added at `beb492f64b88ed4709cf35ccc074d99d9e602247`, `riverbed#56 pre-PR review 2`)
**Scope (fix commits):** `a2f514bf6266c0493d8d7ae9c8e988d5b3b55117` (`riverbed#56 pre-PR review 2 finding 1: the repair left a blog's icon on the shared host itself`) — 3 files changed (`scripts/repair-favicon-links.ts`, `src/lib/faviconResolver.ts`, `src/lib/faviconResolver.test.ts`, +94 / −34); `249ca1fddaf1d5a9221dffa80428451d6d19d3c8` (`riverbed#56 pre-PR review 2 finding 1: record the fix`) — 1 file changed (`docs/reviews/riverbed-56/pre-pr-review-2.md`, +2 / −0). Note: `pre-pr-review-2.md` records the fix inline as `**Status:** fixed in a2f514b` rather than in an appended `## Remediation` closure table; both commits match the `pre-PR review 2 finding` grep after `beb492f`.
**Reviewed against:** `docs/reviews/riverbed-56/pre-pr-review-2.md` (Finding 1 remediation brief, Must preserve, Do not touch, and Proof).
**Date:** 2026-12-29
**Reviewer:** Gemini Neon (high), adversarial pass (re-check)

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Preserved repro for Finding 1 on HEAD | `pnpm exec vitest run --config docs/reviews/riverbed-56/repro/vitest.config.ts --root .` against disposable MongoDB on `127.0.0.1:27019` | **Held:** passed (1/1 test; unlinks `alice.wordpress.com/feed` and `wordpress.com/blog/feed/`, deletes poisoned `wordpress.com` doc, preserves clean `github.io` and `example.com`, and future `www.wordpress.com/blog/feed/` fetches `www.wordpress.com/favicon.ico`) |
| Finding 1 closure across trigger variants | Executed `scripts/repair-favicon-links.ts` (dry run, `--apply`, second run after CDN backfill) in clean `env` (`PATH`, `HOME`, `MONGODB_URL`) via `mktemp -d` harness against disposable MongoDB on `127.0.0.1:27019` | **Held:** passed (all 5 poisoned/unlinked shared-host records removed and all 7 linked feeds unlinked with `domain` and `faviconTriedAt` cleared: `wordpress.com` with no host feed, `bearblog.dev` with blog + host feed, CDN-sourced `substack.com` with blog + host feed, unlinked `tumblr.com`, and `amazonaws.com` poisoned by `foo.s3.amazonaws.com`; dry run wrote nothing; clean `github.io`, `example.com`, `orphan.example`, and `alice.github.io` untouched; second run after CDN re-resolution of `substack.com` reported 0 feeds and 0 icon records) |
| Regression check: `hasSharedHostIcon` parity (`beb492f` vs HEAD) | Imported `git show beb492f:src/lib/faviconResolver.ts` beside HEAD's `src/lib/faviconResolver.ts` in `mktemp -d` and ran 20 test cases | **Held:** passed (20/20 identical outputs across shared hosts, Blogspot ccTLDs, multi-level PSL `s3.amazonaws.com`, moved feeds, host roots, per-blog icons, ordinary subdomains, `siteUrl` overrides, and malformed/IP URLs) |
| Regression check: `scripts/repair-favicon-links.ts` parent (`beb492f`) vs HEAD on clean records, moved feeds, error paths, and credential redaction | Executed `git show beb492f:scripts/repair-favicon-links.ts` beside HEAD's `scripts/repair-favicon-links.ts` in `mktemp -d` against disposable MongoDB on `127.0.0.1:27019` | **Held:** passed (clean `github.io`, `example.com`, and `alice.github.io` untouched on both; moved feed `moved.example/feed` unlinked on both; missing `MONGODB_URL`, missing DB name, query-only path, and unreachable credentialed URL all exit 1 identically without leaking credentials) |
| Unit tests added by fix (`holdsABlogsIcon`) and touched suites | `pnpm exec vitest run src/lib/faviconResolver.test.ts src/lib/faviconResolverReddit.test.ts` | **Held:** passed (2 files, 43 tests, including all 10 new `holdsABlogsIcon` tests) |
| Full unit test suite | `pnpm exec vitest run` | **Held:** passed (166 files, 2,394 tests) |
| Typecheck | `pnpm typecheck` | **Held:** passed (exit 0) |
| Lint | `pnpm lint` | **Held:** passed (exit 0) |
| Diff and `Do not touch` audit (`a2f514b`, `249ca1f`) | `git show a2f514b` and `git show 249ca1f` | **Cleared:** `hasSharedHostIcon` behavior unchanged (pure `isSharedHost` extraction); `scripts/repair-favicon-links.ts` header comment updated to match record removal; concurrent-link guard (`updateMany({ domain: icon._id })` + `findOne({ domain: icon._id })` before `deleteOne`) prevents dangling feed links and leaves feeds relinked elsewhere untouched |

**Overall:** Finding 1 (MEDIUM) from `pre-pr-review-2.md` is closed by `a2f514b` and proved by execution. The preserved repro, all additional poisoned shared-host trigger variants (including CDN-sourced icons, private PSL hosts, multi-level PSL hosts, and unlinked shared-host records), parent-vs-HEAD regression checks, typecheck, lint, and the full 2,394-test unit suite all pass with zero regressions.

## Prior-review closure

From `docs/reviews/riverbed-56/pre-pr-review-2.md` (1 finding: 1 MEDIUM):

- **Fully fixed (1 of 1):**
  - **Finding 1 (MEDIUM)** — closed by `a2f514bf6266c0493d8d7ae9c8e988d5b3b55117` (`riverbed#56 pre-PR review 2 finding 1: the repair left a blog's icon on the shared host itself`), recorded in `249ca1fddaf1d5a9221dffa80428451d6d19d3c8` (`riverbed#56 pre-PR review 2 finding 1: record the fix`). The classification logic lives in `holdsABlogsIcon` (`src/lib/faviconResolver.ts:92-100`) with 10 unit tests in `src/lib/faviconResolver.test.ts:258-278`, and `scripts/repair-favicon-links.ts:44-80` now unlinks all feeds pointing at each flagged `domains` record (clearing `domain` and `faviconTriedAt`) and deletes the record once no feed remains linked to it. Verified by execution against the preserved repro (`docs/reviews/riverbed-56/repro/poisoned-shared-host-domain.test.ts`) and all trigger variants.
- **Partially fixed (0 of 1):** None.
- **Untouched (0 of 1):** None.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: Finding 1 preserved repro (`docs/reviews/riverbed-56/repro/poisoned-shared-host-domain.test.ts`) — passed on HEAD (`249ca1f`); unlinks both `alice.wordpress.com/feed` and `wordpress.com/blog/feed/`, removes the poisoned `wordpress.com` `domains` record, leaves clean `github.io` and `example.com` untouched, and lets a newly subscribed `www.wordpress.com/blog/feed/` fetch `https://www.wordpress.com/favicon.ico`.
- held: Finding 1 trigger variants and idempotency (`scripts/repair-favicon-links.ts`, `holdsABlogsIcon`) — executed in a clean env against disposable MongoDB; dry run writes nothing and reports exact counts, `--apply` cleans poisoned shared hosts with or without host-root feeds (including CDN-sourced `substack.com`, private PSL `bearblog.dev`, unlinked `tumblr.com`, and multi-level PSL `amazonaws.com`), preserves clean `github.io`/`example.com`/`orphan.example`/`alice.github.io`, and a second run after CDN re-resolution of `substack.com` finds 0 feeds and 0 icon records.
- held: `hasSharedHostIcon` regression check (`beb492f` vs HEAD `249ca1f`) — `isSharedHost` extraction in `src/lib/faviconResolver.ts:77-84` produced identical boolean results across all 20 tested feed/record pairs.
- held: `scripts/repair-favicon-links.ts` regression check (`beb492f` vs HEAD `249ca1f`) — clean records, moved feeds, missing/invalid `MONGODB_URL` validation, and credential redaction on unreachable URLs all behaved identically on parent and HEAD.
- cleared: `holdsABlogsIcon` handling of unlinked shared-host records (`src/lib/faviconResolver.ts:99`) — when `linked.length === 0` and `isSharedHost(domain)` is true, the unreferenced shared-host `domains` record is removed (including clean unreferenced records); this is an intentional design choice documented in `a2f514b` and `249ca1f` so orphaned CDN-sourced shared-host icons cannot poison future host-root subscriptions, leaves zero feeds affected, and stays idempotent on subsequent runs.
- cleared: `scripts/repair-favicon-links.ts:63-73` concurrent-write guard — `updateMany({ domain: icon._id }, { $unset: { domain: '', faviconTriedAt: '' } })` leaves any feed already relinked to another `domain` untouched while catching feeds linked to the poisoned record since the initial read, and the follow-up `findOne({ domain: icon._id })` skips `deleteOne` if a feed links in between so no dangling `feeds.domain` reference is created.

## Verdict

**No proven break.** Finding 1 (MEDIUM) from `docs/reviews/riverbed-56/pre-pr-review-2.md` is closed and proved by execution with zero regressions:

- **CRITICAL:** 0
- **HIGH:** 0
- **MEDIUM:** 0
- **LOW:** 0
