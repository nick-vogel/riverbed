# Pre-PR review: riverbed#56 Feeds can miss their favicon or show another blog's

**Branch:** `riverbed-56-own-icons` vs `origin/main` (merge-base `66be499c42c7206cbd10705eaeef52dcd91304f2`, `Merge pull request #82 from nick-vogel/riverbed-81-feed-icons`)
**Reviewed at:** HEAD `6dc5c3efc40de37b186e5f21c1fe609f43f0628e` (`riverbed#56 Correct the comment on how an icon file is named`), clean working tree (0 uncommitted files, 0 untracked files), 8 files total, +427 / −37
**Reviewed against:** issue `nick-vogel/riverbed#56` ("Feeds can miss their favicon or show another blog's"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, global review rules (`tests-can-go-red`, `tests-state-a-rule`, `comments-must-be-load-bearing`, `whole-surface-of-a-change`, `test-every-fallback-path`, `nearest-in-repo-precedent`, `leave-the-code-better`), and the three branch commits (`c363f734b9dcbd645226b3bf2780f2f68c7e9bd6`, `f0deb65f9d5a4989a82d4656da647b1e0486c994`, `6dc5c3efc40de37b186e5f21c1fe609f43f0628e`). No plan/spec docs or prior review docs exist for `#56` (`--fresh` run).
**Date:** 2026-12-29
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | Pass (exit 0) |
| Typed lint & `void` / `eslint-disable` policy | `pnpm lint` + changed-lines grep | Pass (exit 0; 0 new expression-position `void` or `eslint-disable` directives) |
| Unit tests (full suite) | `pnpm exec vitest run` | Pass (166 files, 2,384 tests, exit 0; includes `src/lib/faviconResolver.test.ts` and `src/lib/faviconResolverReddit.test.ts`) |
| Em-dash oracle gate (CI) | `node scripts/gate-emdash-oracle.mjs` | Pass (all 10 legs, 19 added string literals checked, exit 0) |
| Module boundary gate (CI) | `node scripts/gate-module-boundary.mjs` | Pass (23/23 modules, exit 0) |
| Real Payload + MongoDB query, sort, limit, and `readOnly` write probe | Throwaway `.mts` script in `mktemp -d` via `pnpm payload run` against disposable DB on `127.0.0.1:27019` (dropped after) | Pass: `pagination: false` with `limit: 20` returns 20 docs; `exists: false` matches both absent and `null` `faviconTriedAt`; `sort: 'faviconTriedAt'` places absent/null first then oldest-first; `less_than_equal` excludes a 1h-old stamp; `payload.update(..., { overrideAccess: true })` persists `faviconTriedAt` despite `admin.readOnly: true` |
| End-to-end `scripts/repair-favicon-links.ts` probe | Seeded disposable DB on `127.0.0.1:27019` (8 feeds: absent `domain`, `null` `domain`, 3 wrong shared-host links including moved site, `www.github.io`, own-icon `foo.github.io`, ordinary `feeds.example.com`), ran dry run, `--apply`, second run, and inspected DB (dropped after) | Pass: dry run listed exact 3 of 6 linked feeds and wrote nothing; `--apply` forwarded by `payload@4.0.0-beta.15` unlinked exact 3 feeds and cleared `faviconTriedAt`; second run reported 0 of 3; missing-DB-name and unreachable-host error paths exited 1 without leaking credentials |
| `siteKey` + `faviconPath` edge-case matrix | Node script over 50+ URLs (all 8 named shared hosts, Blogspot ccTLDs, wildcard private PSL entries, trailing dots, uppercase, IDN/punycode, ordinary subdomains) | Pass: every valid DNS hostname produces the expected site key and passes `faviconServing.ts`'s `SAFE_NAME` |
| Tautology audit: base-checkout oracle | Not run (`git worktree add` stays out of non-Claude review runs) | Audited all 23 new test cases in `src/lib/faviconResolver.test.ts` by reading against `git show 66be499:src/lib/faviconResolver.ts`; every new test asserts real outcomes that fail against `$BASE`; 0 removal tests and 0 tautology shapes found |
| Live HTTP gates (`gate-favicons.mjs`, `gate-poll.mjs`, `pnpm build`) | Not run (requires running dev server / mutates `.output/`) | Query semantics, `faviconTriedAt` write persistence, and repair script were verified directly against local MongoDB and Payload instead |

**Overall:** Both bugs in issue `#56` are fixed cleanly, minimally, and accurately, and all five acceptance criteria hold. Background backfill now stamps failed tries in `faviconTriedAt` and orders untried-then-oldest-tried feeds with a 24-hour retry cooldown while leaving interactive adds and manual refreshes immediate; shared-host blogs get per-blog icon keys through `tldts`'s private Public Suffix List plus the explicit list for Substack, WordPress.com, Tumblr, and Blogspot country TLDs while ordinary sites still share one icon; and `scripts/repair-favicon-links.ts` dry-runs and applies cleanly against real MongoDB on `payload@4.0.0-beta.15`. There are zero CRITICAL, HIGH, or MEDIUM findings, and one LOW test-coverage gap (`test-every-fallback-path`) on `stampFaviconTry`'s `catch` block that can be closed now or tracked as a follow-up.

## Confirmed Issues

### 1. `stampFaviconTry`'s error-catching path has no test in which stamping fails — LOW

- **Location:** `src/lib/faviconResolver.ts:235-246` and `src/lib/faviconResolver.test.ts:103-130`
- **Attribution:** introduced in `c363f734b9dcbd645226b3bf2780f2f68c7e9bd6` (`riverbed#56 Send a feed whose icon was not found to the back of the line`). Verified with `git show 66be499:src/lib/faviconResolver.ts | grep -n stampFaviconTry` (no matches). The rule is `test-every-fallback-path`.
- **Real-world trigger:** none today, because `stampFaviconTry` already wraps `payload.update` in `try/catch`. In production, a feed can be deleted while `resolveMissingFavicons` is fetching its site, or a transient DB write error can hit `stampFaviconTry`. Because `stampFaviconTry` runs in `resolveFeedFavicon`'s `finally` block (outside its outer `try/catch`), a later edit that removed `stampFaviconTry`'s `try/catch` would reject out of `resolveFeedFavicon`, abort the remaining feeds in the 20-feed `resolveMissingFavicons` loop, and return `0`, with no unit test failing.

**Evidence**

`src/lib/faviconResolver.ts:227-246`:
```ts
  } finally {
    // Only a background try is stamped. An add often fails under the load of a bulk
    // import, and a stamp there would make those feeds wait a day for the quiet
    // retry that usually finds the icon.
    if (!linked && scope === 'background') await stampFaviconTry(payload, feed)
  }
}

const stampFaviconTry = async (payload: Payload, feed: Feed): Promise<void> => {
  try {
    await payload.update({
      collection: 'feeds',
      id: feed.id,
      data: { faviconTriedAt: new Date().toISOString() },
      overrideAccess: true,
    })
  } catch {
    /* the feed may have been deleted while its site was being asked */
  }
}
```

**Failure mode**

In `src/lib/faviconResolver.test.ts`, the throwing case (`'always throw'`) only makes `fetchBinary` throw, while `mkStore`'s `payload.update` always succeeds. Removing the `try/catch` inside `stampFaviconTry` leaves the entire vitest suite green even though a single failing stamp would abort the rest of `resolveMissingFavicons`'s batch and break `resolveFeedFavicon`'s never-throws contract.

**Recommended fix**

```diff
--- a/src/lib/faviconResolver.test.ts
+++ b/src/lib/faviconResolver.test.ts
@@ -127,6 +127,17 @@ describe('every feed without an icon gets its turn', () => {
     expect(feed('patient').domain).toBeTruthy()
     expect(askedHosts()).not.toContain('www.reddit.com')
   })
+
+  it('keeps backfilling the rest of the batch when stamping a deleted feed fails', async () => {
+    const { payload, feed } = mkStore([aFeed('patient', 0), aFeed('deleted', 1)])
+    vi.spyOn(payload, 'update').mockRejectedValueOnce(new Error('not found'))
+    fetchBinary.mockImplementation(async (url: string) =>
+      new URL(url).hostname === 'patient.example' ? { buffer: PNG, finalUrl: url } : noIcon,
+    )
+
+    expect(await resolveMissingFavicons(payload)).toBe(2)
+    expect(feed('patient').domain).toBeTruthy()
+  })
 
   it('takes the feeds never tried first, then the ones tried longest ago', async () => {
     const triedDaysAgo = (days: number) => ({ faviconTriedAt: new Date(START - days * DAY).toISOString() })
```

**Remediation brief**

- **Design intent:** `resolveFeedFavicon` must never throw to any caller, and `resolveMissingFavicons` iterates sequentially over up to `BACKFILL_K` (20) feeds. Because `stampFaviconTry` runs in `resolveFeedFavicon`'s `finally` block when a background try links no icon, its own `try/catch` is what prevents a deleted feed or write error from rejecting out of `resolveFeedFavicon` and aborting the rest of the backfill batch.
- **Full surface:** `src/lib/faviconResolver.test.ts:129-131` (add one test inside `describe('every feed without an icon gets its turn', ...)`). No production files need changes.
- **Must preserve:** All 26 existing tests in `src/lib/faviconResolver.test.ts`, plus `src/lib/faviconResolverReddit.test.ts`. In the new test, `deleted` (order `1`, newer) must sort before `patient` (order `0`, older) via `-createdAt` fallback so the first `payload.update` call is `deleted`'s `stampFaviconTry` and the second `payload.update` call links `patient`'s domain.
- **Do not touch:** `stampFaviconTry` in `src/lib/faviconResolver.ts:235-246` (already correct).
- **Proof:** Add the test and run `pnpm exec vitest run src/lib/faviconResolver.test.ts` (must pass). Temporarily removing the `try/catch` in `stampFaviconTry` turns the new test red (`resolveMissingFavicons` returns `0` and `feed('patient').domain` is `undefined`).

## Needs Further Investigation

None.

## Reviewed and Dismissed

- **`scripts/repair-favicon-links.ts` reading `--apply` from `process.argv` under `pnpm payload run`** — Checked `node_modules/payload/dist/cli/commands/run.js` and proved by execution on `payload@4.0.0-beta.15` (both a standalone argv probe and a full dry-run / `--apply` / second-run cycle against local MongoDB). Unlike the older Payload canary documented in `scripts/stagger-next-due.ts:51-54`, `payload@4.0.0-beta.15` sets `allowUnknownOption: true` and forwards `scriptArgs` into `process.argv`, so `MONGODB_URL=... pnpm payload run scripts/repair-favicon-links.ts --apply` writes as documented.
- **`resolveMissingFavicons` combining `pagination: false` with `limit: BACKFILL_K + redditish.totalDocs` and `sort: 'faviconTriedAt'`** — Checked `node_modules/@payloadcms/db-mongodb/dist/find.js:107-115`, `buildSortParam.js`, and `sanitizeQueryValue.js`, and verified against real Payload + local MongoDB: `limit` is honoured when `pagination: false`, `exists: false` matches both absent and `null` dates, ascending `faviconTriedAt` sorts absent/null before dated rows with `-createdAt` tie-break, and `admin.readOnly: true` does not block `payload.update(..., { overrideAccess: true })`.
- **`scripts/repair-favicon-links.ts` filtering `{ domain: { $ne: null } }` directly in MongoDB** — Verified against real MongoDB that `{ domain: { $ne: null } }` excludes both absent `domain` fields and `domain: null`, matching only linked feeds (6 of 8 in the probe DB), so the reported count `of N linked feeds` is accurate.
- **`hasSharedHostIcon`'s second check (`siteKey('https://blog.' + recordKey) !== recordKey`) for false positives on moved feeds** — Verified that a blog already linked to its own subdomain (`foo.github.io`) yields `siteKey('https://blog.foo.github.io') === 'foo.github.io'` (returns `false`), an ordinary moved site (`example.com`) returns `false`, and a feed on the host itself (`www.github.io` linked to `github.io`) hits `key === recordKey` (returns `false`).
- **`siteKey` compatibility with `faviconServing.ts`'s `SAFE_NAME` allowlist** — Verified across all 8 shared hosts named in `#56`, Blogspot country TLDs, wildcard private PSL entries, trailing dots, uppercase hostnames, and IDN/punycode hostnames: `SAFE_NAME` allows dots and hyphens and blocks `..`, so every valid DNS site key produces a servable filename.
- **`src/app/app-outbox.ts:171` still calling `tldts.getDomain`** — Unrelated to favicons; it groups article-extraction refusals by registrable domain.
- **`scripts/gate-favicons.mjs` comments referring to "registrable domain (eTLD+1)"** — Those comments describe the two ordinary domains the gate tests and do not misstate touched behaviour.
- **No `index: true` on `Feeds.faviconTriedAt`** — Matches `Feeds.domain` (also unindexed); `resolveMissingFavicons` scopes to `subscribedFeedIds` once per poll cycle.

## Minor / nits

- `src/test/evaluateWhere.test.ts` has no dedicated unit assertions for the two newly modelled operators (`less_than_equal`, `contains`), matching the existing file's convention of testing combinators and unmodelled-operator throws while letting caller tests exercise individual operators.

## Test quality

- Tests added: 23 new cases in `src/lib/faviconResolver.test.ts` (2 in `reaches an older feed...`, 1 in `takes the feeds never tried first...`, 1 in `is asked once a day...`, 9 in `gives two blogs on %s an icon each...`, 1 in `keeps one icon for one blog...`, 8 in `hasSharedHostIcon`, plus 1 unchanged `describe` block of 3 cases kept from `$BASE`).
- Base-checkout oracle: not executed via `git worktree add` (omitted per non-Claude review rules). Audited by reading every new test against `git show 66be499:src/lib/faviconResolver.ts`: every new test asserts real behaviour (`feed.domain`, `askedHosts()`, `icon.domain`, `faviconPath(...)`, `hasSharedHostIcon(...)`) that fails without this branch's changes.
- Removal tests: 0.
- Tautology shapes: 0.
- `.claude/rules/no-test-database.md` compliance: satisfied (`WHAT THIS CANNOT OBSERVE.` blocks at `src/lib/faviconResolver.test.ts:13-20` and `238-241` name the stand-in's limits, the covering gates, and the manual steps; `evaluateWhere` throws on unmodelled operators).
- Fallback-path coverage (`test-every-fallback-path`): 1 gap on `stampFaviconTry` (Finding 1, LOW).

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (166 files, 2,384 tests), `node scripts/gate-emdash-oracle.mjs`, and `node scripts/gate-module-boundary.mjs` all pass.
- **Commit hygiene:** Working tree is clean across 3 well-scoped commits (`c363f73`, `f0deb65`, `6dc5c3e`). Commit this review doc with subject `riverbed#56 pre-PR review 1` if keeping it in the branch.
- **Likely reviewer asks:** None beyond optionally adding the 1 LOW fallback-path unit test (Finding 1) and running `scripts/repair-favicon-links.ts` dry run then `--apply` after deploying the new resolver to production.

## Verdict

**Ready with follow-ups** (0 CRITICAL, 0 HIGH, 0 MEDIUM, 1 LOW). No findings block opening the PR; Finding 1 (LOW) can be added via `/pr-review-remediate` before opening or tracked as a follow-up ticket.
