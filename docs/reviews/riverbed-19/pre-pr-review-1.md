# Pre-PR review: riverbed#19 Privacy and features copy doesn't match what is stored

**Branch:** `riverbed-19-privacy-copy` vs `origin/main` (merge-base `4ca487d2917f07077b018342b74208333abf3fd3`, `Merge pull request #14 from nick-vogel/ci-unit-test-workers`)
**Reviewed at:** HEAD `7a22a43a1d1b875f1d4a8a3d5c6f9b7dcf3b2a2c` (`riverbed#19 say what the server stores in the privacy and features copy`) + 0 files with uncommitted changes, 3 files total, +17 / −10
**Reviewed against:** GitHub issue `nick-vogel/riverbed#19` ("Privacy and features copy doesn't match what is stored"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, global rules (`whole-surface-of-a-change`, `leave-the-code-better`, `comments-must-be-load-bearing`), and `docs/specs/riverbed-accounts-auth-privacy.md`
**Date:** 2026-12-27
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` (`tsc --noEmit`) | Pass (0 errors) |
| Typed lint | `pnpm lint` (`eslint .`) | Pass (0 errors) |
| Unit test suite | `pnpm exec vitest run` | Pass (119 test files, 1,757 tests passed) |
| Seed script syntax | `node --check scripts/seed-marketing-copy.mjs` | Pass |
| Em-dash static gate | `node scripts/gate-emdash-oracle.mjs` + scan of `scripts/seed-marketing-copy.mjs` | Pass (10/10 oracle legs; 0 em-dashes in `scripts/seed-marketing-copy.mjs`) |
| Module boundary & optimistic sources gates | `node scripts/gate-module-boundary.mjs` and `node scripts/gate-optimistic-sources.mjs` | Pass (22/22 modules; AC 7, AC 21, AC 22 pass) |
| Claim-by-claim code verification | Audited every sentence in `privacy` and `features` in `scripts/seed-marketing-copy.mjs` and `docs/design/components/MarketingFeatures.jsx` against `src/collections/`, `scripts/lib/collection-taxonomy.mjs`, `src/lib/accountDelete.ts`, `src/lib/auth.ts`, `src/lib/op.ts`, `src/lib/opml.ts`, `src/lib/unreadOrder.ts`, `src/lib/unreadSummary.ts`, `src/lib/itemExtractionCache.ts`, `src/app/app-save.ts`, `src/app/app-items.$id.open.ts`, `src/app/app-outbox.ts`, `src/app/app-outbox.$id.ack.ts`, `src/app/app-reader.outbox.ts`, `src/app/app-reader.recently-read.ts`, `src/app/_frontend/AddFeedDialog.tsx`, `src/app/_frontend/AccountPanel.tsx`, `src/app/_frontend/ManageFeedsPanel.tsx`, `src/app/_frontend/reader/ReaderArticleSheet.tsx`, `src/components/MarketingLayout.tsx`, and `public/sw.js` | 2 confirmed findings (1 MEDIUM, 1 LOW); 1 item needs verification against the live admin DB |
| Live DB / Playwright gates (`gate-content.mjs`, `gate-features.mjs`, `gate-account-delete.mjs`) | Not run | Requires running dev server and MongoDB infrastructure; not started per review rules |
| Tautology audit (Phase 4.5) | Skipped | Branch adds or modifies no test files |

**Overall:** The rewritten privacy copy and the updated read-history, vault, and outbox claims on `/features` match what the application stores, why it stores it, and how deletion works, and all static checks, typecheck, lint, and unit tests pass. However, Issue #19 requires checking every other claim on both pages against the code, and `/features` still claims an interactive OPML folder-mapping step on import that was explicitly deferred and never built (`AddFeedDialog.tsx` only imports the file's existing folder names automatically). Fix that claim (MEDIUM) before opening the PR, and remove the walked-past `"cached on your device"` phrase in `docs/design/components/MarketingFeatures.jsx` (LOW) while you are there.

## Confirmed Issues

### 1. `/features` still claims interactive OPML folder mapping "on the way in", which was never built — MEDIUM

- **Location:** `scripts/seed-marketing-copy.mjs:296,299` (and design mirror `docs/design/components/MarketingFeatures.jsx:12-13`)
- **Attribution:** Pre-existing, untouched on `$BASE` (`4ca487d2917f07077b018342b74208333abf3fd3`), verified with `git show 4ca487d2917f07077b018342b74208333abf3fd3:scripts/seed-marketing-copy.mjs | grep -n -C 2 "OPML"` (identical text on lines 291 and 294 at base). Exposed as an incomplete requirement check on this branch because `nick-vogel/riverbed#19` Done-when item 2 explicitly requires: "Every other claim on those pages is checked against the code."
- **Real-world trigger:** Any visitor reading `/features` before signing up (or migrating from Feedly, NetNewsWire, or Inoreader) is told they can map each source folder to a Riverbed folder on the way in, then opens the Import OPML tab in `AddFeedDialog` and finds only a file picker and post-limit dropdown with no folder-mapping step.

**Evidence** — `scripts/seed-marketing-copy.mjs:293-301`:
```js
      eyebrow: 'Your feeds',
      title: 'Bring everything over, keep your organization',
      body: rt(
        'Import an OPML export from Feedly, NetNewsWire, or Inoreader and map each source folder to a Riverbed folder on the way in. Read in a clean river with condensed, comfortable, or full density, whatever the moment wants.',
      ),
      points: [
        { point: 'OPML import with folder mapping' },
        { point: 'Three reading densities' },
        { point: 'Per-feed refresh and mark-all' },
      ],
```

And the actual implementation in `src/app/_frontend/AddFeedDialog.tsx:16-20`:
```ts
// The OPML folder mapping comes from the file's own nesting (the Step 1 relationship
// fix); interactive per-group remap from the design mock is deferred pending a
// preview/remap endpoint the plan deliberately excludes.
```

**Failure mode** — `src/app/_frontend/AddFeedDialog.tsx:375-419` has no folder preview or remap UI (only file upload, `Posts to start with`, and `Import`), `src/app/app-feeds.import-opml.ts:15-40` accepts only `{ opml, postLimit }`, and `src/lib/opml.ts:148-167` creates or reuses folders directly from the OPML file's own `<outline>` nesting (`entry.folder`). The sentence in `scripts/seed-marketing-copy.mjs:296` was copied from the unbuilt interactive remap design in `docs/design/components/AddFeedDialog.jsx:54,68` and `docs/design/components/readme.md:10`, whereas the homepage (`scripts/seed-marketing-copy.mjs:184`) already describes the shipped behavior accurately (`'Import your OPML from wherever you read now and keep your folders.'`).

**Recommended fix**

In `scripts/seed-marketing-copy.mjs:295-301`:
```diff
       body: rt(
-        'Import an OPML export from Feedly, NetNewsWire, or Inoreader and map each source folder to a Riverbed folder on the way in. Read in a clean river with condensed, comfortable, or full density, whatever the moment wants.',
+        'Import an OPML export from Feedly, NetNewsWire, or Inoreader and keep your folders from the file. Read in a clean river with condensed, comfortable, or full density, whatever the moment wants.',
       ),
       points: [
-        { point: 'OPML import with folder mapping' },
+        { point: 'OPML import that keeps your folders' },
         { point: 'Three reading densities' },
```

In `docs/design/components/MarketingFeatures.jsx:12-13`:
```diff
-    body: "Import an OPML export from Feedly, NetNewsWire, or Inoreader and map each source folder to a Riverbed folder on the way in. Read in a clean river with condensed, comfortable, or full density — whatever the moment wants.",
-    points: ["OPML import with folder mapping", "Three reading densities", "Per-feed refresh and mark-all"],
+    body: "Import an OPML export from Feedly, NetNewsWire, or Inoreader and keep your folders from the file. Read in a clean river with condensed, comfortable, or full density — whatever the moment wants.",
+    points: ["OPML import that keeps your folders", "Three reading densities", "Per-feed refresh and mark-all"],
```

**Remediation brief**
- **Design intent:** `scripts/seed-marketing-copy.mjs` is the version-controlled source of truth for Payload's `marketing-pages` collection, and every factual claim on `/features` must match the shipped reader rather than deferred design-mock features. OPML import preserves folder nesting from the uploaded OPML file automatically (`src/lib/opml.ts:148-167`), with no interactive per-folder remap step (`src/app/_frontend/AddFeedDialog.tsx:16-20`).
- **Full surface:**
  - `scripts/seed-marketing-copy.mjs:296` (first `featureDeepDive` body)
  - `scripts/seed-marketing-copy.mjs:299` (first `featureDeepDive` bullet)
  - `docs/design/components/MarketingFeatures.jsx:12-13` (design mirror kept in sync by this branch)
- **Must preserve:** Zero em-dashes in `scripts/seed-marketing-copy.mjs` (enforced by `scripts/gate-content.mjs` and `scripts/gate-features.mjs`); `features` layout block counts (1 `featuresHeader`, 3 `featureDeepDive`, 1 `capabilityGrid` with 6 items, 1 `waitlistCta`, asserted by `scripts/gate-features.mjs:92-97`); valid ESM syntax (`node --check scripts/seed-marketing-copy.mjs`).
- **Do not touch:** `scripts/seed-marketing-copy.mjs:184` (homepage already says `'Import your OPML from wherever you read now and keep your folders.'`) and `src/app/_frontend/AddFeedDialog.tsx:398-400` (already accurately explains `'Folders are mapped from the file\'s own structure.'`).
- **Proof:**
  - Confirm the false phrase is gone from both files: `! git grep -n "map each source folder\|OPML import with folder mapping" -- scripts/seed-marketing-copy.mjs docs/design/components/MarketingFeatures.jsx`
  - Confirm syntax and em-dash hygiene: `node --check scripts/seed-marketing-copy.mjs && node -e 'const fs=require("fs"); if (/—|&mdash;|&#8212;|&#x2014;/i.test(fs.readFileSync("scripts/seed-marketing-copy.mjs","utf8"))) process.exit(1)'`

### 2. Design mirror `MarketingFeatures.jsx` still says feeds are `"cached on your device"` right beside the edited `SPOTS` lines — LOW

- **Location:** `docs/design/components/MarketingFeatures.jsx:33`
- **Attribution:** Pre-existing, untouched on `$BASE` (`4ca487d2917f07077b018342b74208333abf3fd3`), verified with `git show 4ca487d2917f07077b018342b74208333abf3fd3:docs/design/components/MarketingFeatures.jsx | grep -n "cached on your device"`. Walked past while editing `SPOTS` at lines 34 and 37 (`whole-surface-of-a-change`, `leave-the-code-better`).
- **Real-world trigger:** No direct user path (`docs/design/components/MarketingFeatures.jsx` is a design reference mock not imported by `src/`, and `scripts/seed-marketing-copy.mjs:341` already dropped the phrase). Severity capped at LOW; only affects designers or maintainers copying from the reference component.

**Evidence** — `docs/design/components/MarketingFeatures.jsx:32-39`:
```jsx
const SPOTS = [
  { icon: "rss", title: "Real RSS, no middleman", body: "Feeds are fetched on your behalf and cached on your device." },
  { icon: "check", title: "A history you can delete", body: "Riverbed records when an article is marked read, so Recently read works. Delete your account and the record goes with it." },
```

**Failure mode** — Riverbed does not cache feeds on the user's device: `public/sw.js:1-4` is an installability-only passthrough service worker (`// Installability only — no offline cache (spec scope).`), and `src/` uses neither `indexedDB` nor `caches.open` (`localStorage` holds only theme, sidebar collapse, and keyboard-hint dismissal). `scripts/seed-marketing-copy.mjs:341` already reads `'Feeds are fetched on your behalf.'`, so line 33 of `MarketingFeatures.jsx` contradicts both the code and the seeded copy one line above the lines this branch updated.

**Recommended fix**
```diff
-  { icon: "rss", title: "Real RSS, no middleman", body: "Feeds are fetched on your behalf and cached on your device." },
+  { icon: "rss", title: "Real RSS, no middleman", body: "Feeds are fetched on your behalf." },
```

**Remediation brief**
- **Design intent:** This branch updates `docs/design/components/MarketingFeatures.jsx` alongside `scripts/seed-marketing-copy.mjs` so inaccurate storage/offline claims do not survive in the reference mock and get copied back into live copy later.
- **Full surface:** `docs/design/components/MarketingFeatures.jsx:33` (`scripts/seed-marketing-copy.mjs:341` is already clean).
- **Must preserve:** All other `SPOTS` entries and the component's export shape in `docs/design/components/MarketingFeatures.jsx`.
- **Do not touch:** Pre-existing em-dashes in `docs/design/components/MarketingFeatures.jsx` (lines 12, 19, 26, 36, 87); `docs/specs/riverbed-ui-overhaul.md:404` notes the design mock carries em-dashes that are stripped in `scripts/seed-marketing-copy.mjs`.
- **Proof:** `! git grep -n "cached on your device" -- docs/design/components/MarketingFeatures.jsx`

## Needs Further Investigation

### A. `"If you only joined the waitlist, email us and we'll delete your entry."` names no contact address anywhere on the site — check the live `/privacy` page in Payload admin

- **Where:** `scripts/seed-marketing-copy.mjs:252` (pre-existing wording on `$BASE:246` was `"How to get removed: email us and we'll delete your waitlist entry and any analytics tied to you."`).
- **What we checked:** Neither `scripts/seed-marketing-copy.mjs` (`home`, `privacy`, `faq`, `features`), `src/components/MarketingLayout.tsx` (header and footer), nor any public route under `src/app/_frontend/` displays a contact email address or `mailto:` link. Waitlist signups do receive a confirmation email (`src/lib/waitlistEmail.ts:55-64`, sent from `process.env.MAIL_FROM`), but this checkout cannot verify whether `MAIL_FROM` accepts replies or whether the live `/privacy` document in production Payload admin already carries a contact email address.
- **What would confirm or clear it:** Inspect the live `/privacy` page in production Payload admin (and check whether Nick wants a public contact address checked into this public repo or added only in the live admin page when copying the new wording over). If the live page has no email address either, a waitlist-only visitor reading `/privacy` has no way to know where to send a deletion request.

## Reviewed and Dismissed

- `scripts/seed-marketing-copy.mjs:252` (`"That removes your account, your feed list, your saves, your read times and your waitlist entry."`) vs `src/lib/accountDelete.ts` missing `feed-adds` — `cascadeDelete` does currently leave `feed-adds` rows behind, which is already tracked as a separate code bug in open issue `nick-vogel/riverbed#18` ("Account deletion leaves submitted feed URLs behind"). Do not rewrite the privacy copy to document that bug; instead coordinate the live admin copy update with `#18` landing.
- `scripts/seed-marketing-copy.mjs:249` (OpenPanel analytics claim) — verified against `src/lib/op.ts` and all 5 `.track()` call sites plus `screenView(pathname)` in `src/app/_frontend.tsx:52`: `trackScreenViews`, `trackOutgoingLinks`, and `trackAttributes` are disabled, and no call site invokes `identify()` or attaches name, email, or account ID.
- `scripts/seed-marketing-copy.mjs:250-251` (stored account data and article copies) — verified against `scripts/lib/collection-taxonomy.mjs`, `src/collections/Users/index.ts`, `src/collections/ItemStates.ts`, `src/collections/Saves.ts`, `src/app/app-items.$id.open.ts`, `src/app/app-save.ts`, `src/app/app-outbox.ts`, `src/app/app-outbox.$id.ack.ts`, `src/app/app-reader.recently-read.ts`, `src/lib/unreadSummary.ts`, and Better Auth's `session` schema (`ipAddress`, `userAgent`): every listed item is stored for the stated reason, opened/saved articles are fetched and cached on `items.extractedHtml`, and `saves` rows (with `why` and `renderedMarkdown`) stay after `ackedAt` is stamped.
- `scripts/seed-marketing-copy.mjs:252` (`"delete it from your account page"`) — verified against `src/app/_frontend/account.tsx` (`/account`) and `src/app/_frontend/AccountPanel.tsx:454-510` (rendered both inside the reader under Account and standalone at `/account`).
- `scripts/seed-marketing-copy.mjs:239-242` (source-linkage comment above `privacy`) — passes `comments-must-be-load-bearing`: all five cited file paths exist and accurately name the invariants whose changes require re-checking the privacy copy.
- `scripts/seed-marketing-copy.mjs:300-349` (remaining `/features` claims: three reading densities, per-feed refresh and mark-all, one-line why-note, ember accent, serif reading column, keyboard shortcuts, outbox waiting for companion app, chronological non-algorithmic ordering) — verified against `src/collections/Users/index.ts:127-135`, `src/app/app-feeds.$id.refresh.ts`, `src/app/_frontend/ManageFeedsPanel.tsx:96`, `src/app/_frontend/reader/ReaderActionBar.tsx:162`, `src/app/app-save.ts`, `src/app/_frontend/reader/ReaderArticleSheet.tsx:307`, `src/app/_frontend/reader.tsx:5363-5399`, `src/app/app-outbox.ts`, and `src/lib/unreadOrder.ts`.
- `docs/design/components/MarketingFeatures.jsx:26` (em-dash on edited line) — `docs/design/components/MarketingFeatures.jsx` is an unshipped design-system mock with pre-existing em-dashes on lines 12, 19, 26, 36, and 87 (`docs/specs/riverbed-ui-overhaul.md:404`); shipped copy in `scripts/seed-marketing-copy.mjs` contains 0 em-dashes.
- `docs/specs/riverbed-accounts-auth-privacy.md:963-965` (AC10 correction note) — accurately records that the 2026-08-19 check covered encryption only and cross-references `#19`; no other spec repeats the removed false claims.
- `scripts/gate-content.mjs:96-102` (placeholder privacy copy inside the content gate) — temporary fixture text written and restored inside `gate-content.mjs`, never shipped to users.

## Minor / nits

- `scripts/seed-marketing-copy.mjs:326` — pre-existing pronoun mismatch on an edited line: `"Your saves persist beyond Riverbed because it was never locked inside it."` (`saves` plural vs `it was` singular).

## Test quality

Branch adds no tests (Phase 4.5 tautology audit skipped). Existing unit tests (119 files, 1,757 tests), typecheck, typed lint, and static gates all pass.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (119 files / 1,757 tests), `node --check scripts/seed-marketing-copy.mjs`, `node scripts/gate-emdash-oracle.mjs`, `node scripts/gate-module-boundary.mjs`, and `node scripts/gate-optimistic-sources.mjs` all pass. Live-server gates (`gate-content.mjs`, `gate-features.mjs`) were not run here and will run in CI.
- **Commit hygiene:** Remediate Finding 1 (and optionally Finding 2) before opening the PR; leave no scratch files in the tree.
- **PR description & release sequencing:**
  - Per `nick-vogel/riverbed#19` Done-when item 3, list the exact new wording for `/privacy` and `/features` in the PR description so it can be applied to the live pages in Payload admin.
  - Land `nick-vogel/riverbed#18` (removing `feed-adds` during account deletion) before or alongside updating the live `/privacy` page so the deletion statement holds for single-URL feed adds too.
  - Confirm whether the live `/privacy` page already has a contact email address for waitlist-only removal requests (Item A above).

## Verdict

**Not ready to open a PR yet.**

- **Gate before PR:** Fix **Finding 1 (MEDIUM)** so `/features` no longer claims interactive OPML folder mapping on import (`scripts/seed-marketing-copy.mjs:296,299` and `docs/design/components/MarketingFeatures.jsx:12-13`), completing Issue #19's requirement that every other claim on both pages matches the code.
- **Optional / follow-up:** Include **Finding 2 (LOW)** (`docs/design/components/MarketingFeatures.jsx:33`) in the same cleanup or leave as a follow-up; confirm the waitlist contact email on the live `/privacy` page (**Item A**) and coordinate the live admin update with `nick-vogel/riverbed#18`.

## Remediation: 2026-12-27

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `43ca4b4` features page promised a folder mapping step that import doesn't have | red→green: `git grep -n "map each source folder\|OPML import with folder mapping" -- scripts/seed-marketing-copy.mjs docs/design/components/MarketingFeatures.jsx` (4 matches before, none after). Seeded a local database and read the new text back from `/features`. `gate-features` passes (74 checks), and so do typecheck, lint and 1,757 tests. | 0 | proved by execution |
| 2 (LOW) | skipped | | | deferred: findings below MEDIUM stay out of the fix pass |

## Approach decisions

- Marketing copy about OPML import: say that folders come from the file, as the homepage copy already does (`scripts/seed-marketing-copy.mjs`, "keep your folders"). The mapping step in the `AddFeedDialog` design mock was deferred, so its design docs stay as they are.
