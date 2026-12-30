# Pre-PR review: riverbed#56 Feeds can miss their favicon or show another blog's (adversarial)

**Branch:** `riverbed-56-own-icons` vs `main` (merge-base `66be499c42c7206cbd10705eaeef52dcd91304f2`)
**Reviewed at:** HEAD `4a6baae15f19c620b092d5c0745b99574103a55c` (`riverbed#56 pre-PR review 1`), 9 files total (8 code/test/script files + 1 prior review doc), +560 / −37 (clean working tree at start)
**Reviewed against:** `nick-vogel/riverbed#56`, `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-29
**Reviewer:** Gemini Neon (high), adversarial pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Full unit test suite | `pnpm exec vitest run` | Passed (166 files, 2,384 tests) |
| Typecheck | `pnpm typecheck` | Passed (exit 0) |
| Lint | `pnpm lint` | Passed (exit 0) |
| Attack 1: `siteKey` edge inputs, shared vs ordinary hosts (AC 2, AC 3), and `faviconPath` compatibility | Vitest execution in `mktemp -d` across 80+ URLs (trailing dots, uppercase, IDN/punycode, IP/localhost, all 8 named shared hosts + Blogspot ccTLDs, wildcard private PSL entries, ordinary subdomains, non-HTTP schemes, leading underscore/hyphen) | Held |
| Attack 2: `hasSharedHostIcon` edge inputs | Vitest execution in `mktemp -d` across 29 cases (Blogspot ccTLDs, multi-level private suffixes, moved sites, `www` host roots, custom `siteUrl`, malformed/blank `siteUrl`) | Held |
| Attack 3: `resolveFeedFavicon` and `stampFaviconTry` failure paths | Vitest execution in `mktemp -d` (`stampFaviconTry` update throwing mid-batch, non-race `domains` create failure, IP-address feed with `siteKey === null`, non-Reddit feed URL with Reddit `siteUrl`) | Held |
| Attack 4: `resolveFeedFavicon` concurrency and duplicate-key race recovery | Vitest execution in `mktemp -d` (simulated `E11000` race on `domains` create for a shared-host blog) | Held |
| Attack 5: `resolveFeedFavicon` caller contracts (`app-feeds.$id.refresh.ts`, `feedActions.ts`, `scripts/backfill-favicons.ts`) | Vitest execution in `mktemp -d` + `git grep` caller trace (interactive refresh ignores recent `faviconTriedAt` cooldown; background scope stamps only on failure) | Held |
| Attack 6: `resolveMissingFavicons` and `Feeds.faviconTriedAt` against real Payload + MongoDB | Vitest execution in `mktemp -d` against real Payload + disposable MongoDB on `127.0.0.1:27019` (dropped after): `pagination: false` + `limit`, `sort: 'faviconTriedAt'` absent/null-first then oldest-first, `exists: false` on both absent and explicit `null`, `less_than_equal` cutoff, `admin.readOnly: true` persistence, `$unset` round-trip | Held |
| Attack 7: `resolveMissingFavicons` `RETRY_MS` boundary and >20 simultaneous expired feeds | Vitest execution in `mktemp -d` (exact 24h cutoff vs +1ms; 25 feeds with identical expired `faviconTriedAt` across two cycles) | Held |
| Attack 8: `scripts/repair-favicon-links.ts` dry run, `--apply`, second-run idempotency, clean env, and error/credential-redaction paths | `env -i PATH=... HOME=... MONGODB_URL=... pnpm payload run scripts/repair-favicon-links.ts` (dry run, `--apply`, second run) against disposable MongoDB on `127.0.0.1:27019` + missing URL, missing DB name, query-only path, and unreachable credentialed URL | Held |
| Attack 9: `scripts/repair-favicon-links.ts` on a pre-deploy poisoned shared-host `domains` record (`wordpress.com` created by `alice.wordpress.com`) with existing and newly subscribed host-root feeds (`wordpress.com/blog/feed/`) | `pnpm exec vitest run --config docs/reviews/riverbed-56/repro/vitest.config.ts --root .` running real `pnpm payload run scripts/repair-favicon-links.ts --apply` against disposable MongoDB + `resolveFeedFavicon` | **Broke** (Finding 1) |
| Attack 10: `src/test/evaluateWhere.ts` `less_than_equal` and `contains` edge inputs | Vitest execution in `mktemp -d` (numbers, `Date` instances, ISO strings, `null`/`undefined`, mixed-case `contains`) | Held |
| Attack 11: Base-checkout test oracle (AC 5) | Ran branch's `src/lib/faviconResolver.test.ts` against `git show 66be499:src/lib/faviconResolver.ts` in `mktemp -d` | Held (all 22 new tests fail against `$BASE`; 3 unchanged tests pass) |
| Attack 12: Repo rules, generated types, and copy scan (`CLAUDE.md` `void` policy, `no-test-database.md`, `src/payload-types.ts`, em-dash check) | `git diff` scan and file inspection | Held |
| `siteKey` and `hasSharedHostIcon` concurrency | Code inspection (`src/lib/faviconResolver.ts:54-83`) | Cleared |
| `src/lib/faviconServing.ts` comment edit | Code inspection (`src/lib/faviconServing.ts:11`) | Cleared |

**Overall:** The backfill queue ordering (`faviconTriedAt` stamping, 24h retry window, real MongoDB `sort`/`limit`/`exists: false` semantics) and per-blog `siteKey` resolution both hold under adversarial execution, and all 22 new unit tests fail against `$BASE`. One MEDIUM break was proved by execution: `scripts/repair-favicon-links.ts --apply` unlinks blog feeds from a shared host's `domains` record but leaves the poisoned `domains` record itself (and any feed on the host's own apex/`www` address linked to it) untouched, so any existing or newly subscribed host-root feed such as `wordpress.com/blog/feed/` permanently displays an unrelated blog's icon and revalidates against that blog's `sourceUrl` every 30 days.

## Confirmed Issues

### 1. `scripts/repair-favicon-links.ts` leaves poisoned shared-host `domains` records behind — MEDIUM

**Status:** fixed in `a2f514b`. The decision is in `holdsABlogsIcon` (`src/lib/faviconResolver.ts`), so it has unit tests. It also takes a shared host's record that no feed is linked to, because an icon from a CDN does not say whose it is.
- **Location:** `scripts/repair-favicon-links.ts:37-64`
- **Attribution:** introduced — `git show 66be499c42c7206cbd10705eaeef52dcd91304f2:scripts/repair-favicon-links.ts` confirms the file did not exist at `$BASE`; added in `f0deb65` (`riverbed#56 Give each blog on a shared host its own icon`).
- **Real-world trigger:** Before this branch deploys, any reader subscribed to a user blog on a shared host (for example `https://alice.wordpress.com/feed` or `https://alice.bearblog.dev/feed/`) causes `resolveFeedFavicon` to store Alice's blog icon in `domains` under the host key (`domain: 'wordpress.com'`, `sourceUrl: 'https://alice.wordpress.com/favicon.ico'`). After deploying this branch and running `MONGODB_URL=... pnpm payload run scripts/repair-favicon-links.ts --apply`, Alice's blog feed is unlinked, but the poisoned `wordpress.com` record remains in `domains` and any feed on the host itself (such as `https://wordpress.com/blog/feed/` or `https://bearblog.dev/discover/feed/`) stays linked to it. Even if no host-root feed existed at repair time, any future subscription to `https://wordpress.com/blog/feed/` or `https://www.wordpress.com/blog/feed/` immediately binds to that poisoned `wordpress.com` record and displays Alice's icon. Because `revalidateDomain` conditionally GETs `domainDoc.sourceUrl` (`https://alice.wordpress.com/favicon.ico`), the 30-day TTL revalidation keeps refreshing Alice's icon onto `wordpress.com` permanently, and a second run of `repair-favicon-links.ts` reports 0 feeds to fix. Capped at MEDIUM as a display/icon defect on a real user path.

**Evidence** — `scripts/repair-favicon-links.ts:37-64`
```ts
  const keyById = new Map(
    (await db.collection('domains').find({}, { projection: { domain: 1 } }).toArray()).map((d) => [String(d._id), String(d.domain)]),
  )
  const feeds = await db
    .collection('feeds')
    .find({ domain: { $ne: null } }, { projection: { domain: 1, siteUrl: 1, url: 1 } })
    .toArray()
  const wrong = feeds.flatMap((f) => {
    const feed = { siteUrl: f.siteUrl as string | null | undefined, url: String(f.url) }
    const icon = keyById.get(String(f.domain))
    return icon && hasSharedHostIcon(feed, icon) ? [{ _id: f._id, domain: f.domain, icon, site: siteKey(feed.siteUrl || feed.url) }] : []
  })
```

**Failure mode** — Seed MongoDB with a pre-deploy `domains` doc `{ domain: 'wordpress.com', sourceUrl: 'https://alice.wordpress.com/favicon.ico' }` and two linked feeds (`https://alice.wordpress.com/feed` and `https://wordpress.com/blog/feed/`), then run `pnpm payload run scripts/repair-favicon-links.ts --apply` followed by `resolveFeedFavicon` for a newly subscribed `https://www.wordpress.com/blog/feed/`. Executed in `docs/reviews/riverbed-56/repro/poisoned-shared-host-domain.test.ts` (exit 1): `https://wordpress.com/blog/feed/` remains linked to the poisoned `ObjectId`, the `wordpress.com` doc with `sourceUrl: 'https://alice.wordpress.com/favicon.ico'` stays in `domains`, and `resolveFeedFavicon` links `https://www.wordpress.com/blog/feed/` to it and revalidates against `https://alice.wordpress.com/favicon.ico` instead of fetching `https://www.wordpress.com/favicon.ico`.

**Recommended fix**
```diff
-  const keyById = new Map(
-    (await db.collection('domains').find({}, { projection: { domain: 1 } }).toArray()).map((d) => [String(d._id), String(d.domain)]),
-  )
+  const domains = await db.collection('domains').find({}, { projection: { domain: 1, sourceUrl: 1 } }).toArray()
+  const domainById = new Map(domains.map((d) => [String(d._id), d]))
   const feeds = await db
     .collection('feeds')
     .find({ domain: { $ne: null } }, { projection: { domain: 1, siteUrl: 1, url: 1 } })
     .toArray()
+  const poisonedDomainIds = new Set<string>()
+  for (const d of domains) {
+    const key = String(d.domain)
+    const sourceKey = typeof d.sourceUrl === 'string' ? siteKey(d.sourceUrl) : null
+    if (sourceKey && sourceKey.endsWith(`.${key}`)) poisonedDomainIds.add(String(d._id))
+  }
+  for (const f of feeds) {
+    const feed = { siteUrl: f.siteUrl as string | null | undefined, url: String(f.url) }
+    const d = domainById.get(String(f.domain))
+    if (d && hasSharedHostIcon(feed, String(d.domain))) poisonedDomainIds.add(String(d._id))
+  }
+  const poisonedDomains = domains.filter((d) => poisonedDomainIds.has(String(d._id)))
   const wrong = feeds.flatMap((f) => {
     const feed = { siteUrl: f.siteUrl as string | null | undefined, url: String(f.url) }
-    const icon = keyById.get(String(f.domain))
-    return icon && hasSharedHostIcon(feed, icon) ? [{ _id: f._id, domain: f.domain, icon, site: siteKey(feed.siteUrl || feed.url) }] : []
+    const d = domainById.get(String(f.domain))
+    const icon = d ? String(d.domain) : undefined
+    return icon && (hasSharedHostIcon(feed, icon) || poisonedDomainIds.has(String(f.domain)))
+      ? [{ _id: f._id, domain: f.domain, icon, site: siteKey(feed.siteUrl || feed.url) }]
+      : []
   })
 
   for (const f of wrong) console.log(`${f._id}  ${f.site}  has the icon of ${f.icon}`)
+  for (const d of poisonedDomains) console.log(`domain ${d._id}  ${d.domain}  (source: ${d.sourceUrl ?? 'unknown'})`)
   if (APPLY) {
     let unlinked = 0
     for (const { _id, domain } of wrong) {
       // `domain` is in the filter, so a feed relinked since the read is left alone.
       const { modifiedCount } = await db
         .collection('feeds')
         .updateOne({ _id, domain }, { $unset: { domain: '', faviconTriedAt: '' } })
       unlinked += modifiedCount
     }
-    console.log(`unlinked ${unlinked} of ${feeds.length} linked feeds. The next poll cycles look for their icons, 20 feeds each.`)
+    let removedDomains = 0
+    for (const d of poisonedDomains) {
+      const remaining = await db.collection('feeds').countDocuments({ domain: d._id })
+      if (remaining === 0) {
+        const { deletedCount } = await db.collection('domains').deleteOne({ _id: d._id })
+        removedDomains += deletedCount
+      }
+    }
+    console.log(`unlinked ${unlinked} of ${feeds.length} linked feeds and removed ${removedDomains} shared-host icon records. The next poll cycles look for their icons, 20 feeds each.`)
   } else {
-    console.log(`DRY RUN: would unlink ${wrong.length} of ${feeds.length} linked feeds. Nothing was written. Add --apply to write.`)
+    console.log(`DRY RUN: would unlink ${wrong.length} of ${feeds.length} linked feeds and remove ${poisonedDomains.length} shared-host icon records. Nothing was written. Add --apply to write.`)
   }
```

**Remediation brief**
- **Design intent:** `domains` holds one upload doc per `siteKey`, and `resolveFeedFavicon` looks up an existing `domains` doc by `domain` before fetching, while `revalidateDomain` forever re-fetches `domainDoc.sourceUrl`. A pre-deploy `domains` doc for a shared host (`wordpress.com`, `github.io`, `substack.com`, `bearblog.dev`, etc.) that was created by a user blog holds that blog's icon and `sourceUrl`. `scripts/repair-favicon-links.ts` must identify every poisoned shared-host `domains` doc (one whose `sourceUrl` belongs to a subdomain site `*.<domain>`, or one that has a blog feed linked to it matching `hasSharedHostIcon`), unlink every feed pointing to it (both blog feeds and host-root feeds), and remove the poisoned `domains` doc once no feed still references it. Using `sourceKey.endsWith('.' + key)` rather than `sourceKey !== key` preserves idempotency when a host's real icon is served from an external CDN (such as `s0.wp.com` for `wordpress.com`). Deleting the Mongo document directly leaves the old upload blob on disk or S3, which is harmless because S3 overwrites on the next upload and local Payload deduplicates (`-1.<ext>`) into a filename `faviconServing.ts` already serves. If a concurrent writer links a feed to a poisoned `domains` doc before deletion, the `countDocuments({ domain: d._id }) === 0` check skips deletion so no dangling `feeds.domain` ObjectId is created, and a subsequent run finishes cleanup.
- **Full surface:** `scripts/repair-favicon-links.ts:11-64` (also update the header comment on line 12, which currently states `The icon records stay.`). No other script reads `hasSharedHostIcon`.
- **Must preserve:**
  - Dry run (without `--apply`) writes nothing and lists every feed and domain record that would be changed (AC 4).
  - Unpoisoned shared-host records (e.g., `github.io` created by `www.github.io` with `sourceUrl: 'https://github.io/favicon.ico'` and no blog feeds linked) and ordinary sites (`example.com` even if `sourceUrl` is `sub.example.com`) stay untouched.
  - Per-feed `{ _id, domain }` guard on `feeds.updateOne` so a feed relinked concurrently is left alone.
  - Second run after `--apply` and backfill finds 0 feeds and 0 domain records to change (idempotent even when a re-resolved host icon comes from a CDN like `s0.wp.com`).
  - Credential redaction on connection failure and `MONGODB_URL` database-name validation (`scripts/repair-favicon-links.ts:28-29, 64-67`).
  - Existing unit suites: `pnpm exec vitest run src/lib/faviconResolver.test.ts src/lib/faviconResolverReddit.test.ts`.
- **Do not touch:** `hasSharedHostIcon` in `src/lib/faviconResolver.ts:78-83` (cleared for its per-feed predicate contract; see Reviewed and Dismissed).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-56/repro/vitest.config.ts --root .` (requires local MongoDB on `127.0.0.1:27019`; fails now with `wordpress.com/blog/feed/` still linked to the poisoned `ObjectId` and `resolveFeedFavicon` reusing `alice.wordpress.com/favicon.ico`, and must pass after the fix).

## Reviewed and Dismissed
- held: Attack 1 (`siteKey` edge inputs, AC 2/3 shared vs ordinary hosts, and `faviconPath` compatibility) — vitest execution over 80+ URLs confirmed trailing dots, uppercase, IDN/punycode, IP/localhost, all 8 named shared hosts plus Blogspot ccTLDs, wildcard private PSL entries, and ordinary subdomains produce the expected `siteKey` and servable filenames; leading-underscore subdomains like `_blog.github.io` fail `SAFE_NAME`, but underscores are illegal in HTTP/TLS hostnames and match `$BASE`'s `getDomain` behaviour with no real user path.
- held: Attack 2 (`hasSharedHostIcon` edge inputs) — vitest execution over 29 cases confirmed Blogspot ccTLDs, multi-level private suffixes (`foo.s3.amazonaws.com` on `amazonaws.com`), moved feeds, `www` host roots, and custom `siteUrl` values classify accurately; blank or relative `siteUrl` values (`'/'`, `'   '`) yield `siteKey === null`, which matches `$BASE`'s `resolveFeedFavicon` fallback so those feeds never acquired a shared-host `domain` link on `$BASE`.
- held: Attack 3 (`resolveFeedFavicon` and `stampFaviconTry` failure paths) — vitest execution confirmed a rejecting `stampFaviconTry` update (deleted feed) does not abort remaining feeds in `resolveMissingFavicons`, a non-race `domains` create failure never throws and stamps `faviconTriedAt` in background scope, an IP-address feed (`siteKey === null`) is stamped so it cannot block the queue, and a non-Reddit feed URL with a Reddit `siteUrl` makes no Reddit request and is stamped.
- held: Attack 4 (`resolveFeedFavicon` concurrency and duplicate-key race recovery) — vitest execution confirmed a simulated `E11000` duplicate-key race on `domains` create recovers via the follow-up `find`, links the winning doc, and leaves `faviconTriedAt` unstamped.
- held: Attack 5 (`resolveFeedFavicon` caller contracts) — vitest execution and `git grep` caller check confirmed `app-feeds.$id.refresh.ts` (`'interactive'`) resolves immediately even when `faviconTriedAt` is 5 minutes old, `feedActions.ts` (`'interactive'`) never starts a 24h cooldown on failed add, and `scripts/backfill-favicons.ts` (`'background'`) stays compatible with stamping.
- held: Attack 6 (`resolveMissingFavicons` and `Feeds.faviconTriedAt` against real Payload + MongoDB) — execution against real Payload and a disposable MongoDB confirmed `pagination: false` honours `limit`, `exists: false` matches both absent and explicit `null` for `domain` and `faviconTriedAt`, `sort: 'faviconTriedAt'` puts absent/null before oldest-first dates, `less_than_equal` excludes a 1h-old stamp and includes an exact cutoff stamp, `admin.readOnly: true` does not block `overrideAccess: true` writes, and `$unset` rows immediately re-enter `missingWhere`.
- held: Attack 7 (`resolveMissingFavicons` `RETRY_MS` boundary and >20 simultaneous expired feeds) — vitest execution confirmed `faviconTriedAt === cutoff` is eligible while `cutoff + 1ms` is excluded, and 25 feeds with identical expired timestamps are all processed across two poll cycles (20 then 5).
- held: Attack 8 (`scripts/repair-favicon-links.ts` dry run, `--apply`, idempotency, clean env, and error paths) — real `pnpm payload run` execution in a clean env (`PATH`, `HOME`, `MONGODB_URL` only) confirmed dry run writes nothing, `--apply` forwards through `payload@4.0.0-beta.15` and unlinks blog feeds while clearing `faviconTriedAt`, a second run finds 0 feeds, and missing URL, missing DB name, query-only path, and unreachable credentialed URL all exit 1 without leaking credentials.
- held: Attack 10 (`src/test/evaluateWhere.ts` `less_than_equal` and `contains`) — vitest execution confirmed ISO-8601 UTC string comparisons, `null`/`undefined` handling, and case-insensitive `contains` match `resolveMissingFavicons`; string-comparing numbers (`9 <= 10` -> `false`) and `Date` instances matches pre-existing `greater_than`/`greater_than_equal` at `$BASE` with no caller passing numbers or `Date` objects.
- held: Attack 11 (base-checkout test oracle for AC 5) — running the branch's `src/lib/faviconResolver.test.ts` against `git show 66be499:src/lib/faviconResolver.ts` failed all 22 new tests and passed the 3 unchanged tests.
- held: Attack 12 (repo rules, generated types, and copy scan) — `git diff` scan confirmed zero em-dashes in added copy, zero new `void` expressions or `eslint-disable` directives, `src/payload-types.ts` matches `Feeds.ts` and `Domains.ts`, and `src/lib/faviconResolver.test.ts` satisfies `.claude/rules/no-test-database.md` (`WHAT THIS CANNOT OBSERVE.` + manual/gate steps).
- cleared: `siteKey` and `hasSharedHostIcon` concurrency — `src/lib/faviconResolver.ts:54-83`, pure stateless functions over immutable string/object inputs.
- cleared: `src/lib/faviconServing.ts` diff — `src/lib/faviconServing.ts:11`, comment-only update (`<registrable-domain>.<ext>` -> `<site>.<ext>`); no runtime code changed.

## Verdict
**Not ready to merge** — 1 MEDIUM break (`scripts/repair-favicon-links.ts` leaves poisoned shared-host `domains` records behind, which is a merge blocker). Zero CRITICAL, zero HIGH, zero LOW breaks.
