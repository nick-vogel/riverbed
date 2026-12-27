# Pre-PR review: riverbed#19 Privacy and features copy doesn't match what is stored (adversarial)

**Branch:** `riverbed-19-privacy-copy` vs `origin/main` (merge-base `4ca487d2917f07077b018342b74208333abf3fd3`)
**Reviewed at:** HEAD `5bcdbba01ba54e3f5d10d9d5da11b58b90c5bb39` (riverbed#19 pre-PR review 2) + 0 files with uncommitted changes, 5 files total, +262 / −14
**Reviewed against:** `nick-vogel/riverbed#19`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, `docs/specs/riverbed-accounts-auth-privacy.md`
**Date:** 2026-12-27
**Reviewer:** Gemini 4 Neon (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Setup: typecheck | `pnpm typecheck` | Pass (0 errors) |
| Setup: typed lint & void policy | `pnpm lint` + `git diff 4ca487d` scan for added `void` and `eslint-disable` | Pass (0 lint errors; 0 new `void` or `eslint-disable` sites) |
| Setup: unit suite | `pnpm exec vitest run` | Pass (119 test files, 1,757 tests) |
| Attack 1: account deletion vs `/privacy` removal promise | Executed Vitest repro driving `cascadeDelete` and `sweepAuthArtifacts` across every non-legacy entry in `userOwnedCollections()` (`docs/reviews/riverbed-19/repro/account-delete-feed-adds.test.ts`) | **Broke** — `feed-adds` rows holding every single-URL feed added by the user survive account deletion |
| Attack 2: waitlist-only removal `"email us"` vs public contact address | Executed Vitest repro inspecting seeded `/privacy` text, `MarketingLayout.tsx`, `$slug.tsx`, and `MarketingBlocks.tsx` (`docs/reviews/riverbed-19/repro/privacy-waitlist-contact.test.ts`) | **Broke** — `/privacy` tells waitlist-only visitors to `"email us"`, while zero contact email addresses or `mailto:` links exist on `/privacy` or the marketing layout |
| Attack 3: seeded copy schema limits, Lexical HTML, Lucide icons, em-dash ban, and `gate-content`/`gate-features` assertions | Executed Node probe loading `home`, `privacy`, `faq`, `features` from `scripts/seed-marketing-copy.mjs`, converting every richText block with `convertLexicalToHTMLAsync`, checking `lucide-react` exports, `MarketingPages.ts` length caps, and `EM_DASH_RE` | Held — 0 schema errors, all Lucide icons resolve, all richText blocks render cleanly (1,281 chars for `/privacy`, 2,180 chars for `/features`), 0 em-dashes, and all `gate-content`/`gate-features` structural assertions hold |
| Attack 4: OpenPanel privacy claims (`no user/email/name attached`, `no third-party ad trackers`) | Executed TypeScript AST scan over every non-test file in `src/` checking for `.identify()`, `.setGlobalProperties()`, `.alias()`, PII in `.track()`/`.screenView()`, and external `<script src=>` tags, plus inspection of `src/lib/op.ts` and `src/app/_frontend.tsx` | Held — 0 `identify`/PII calls, 0 external tracker scripts, and `FrontendLayout` reports pathname-only `screenView` on both marketing pages and `/reader` |
| Attack 5: save/open extraction, post-ack retention, and unlinked shared copies | Executed Vitest probe calling `updateUnackedSave` (`POST /app-outbox/:id/ack`) and inspecting `Items.fields` and `Feeds.fields` alongside `app-items.$id.open.ts` and `app-save.ts` | Held — ack sets `ackedAt` while keeping `renderedMarkdown` and `why`; neither `Items` nor `Feeds` carries a `user` field |
| Attack 6: read times and sign-in IP/browser storage claims | Inspected `ItemStates.ts`, `unreadSummary.ts`, `app-reader.recently-read.ts`, `accountDelete.ts`, and `node_modules/better-auth/dist/db/internal-adapter.mjs` | Held — `unreadSummary` and `recently-read` both query `item-states.readAt`, `cascadeDelete` deletes `item-states`, and Better Auth sessions record `ipAddress` and `userAgent` |
| Attack 7: `/features` OPML folder-preservation claim against Feedly, NetNewsWire, and Inoreader exports | Executed Vitest probe calling `parseOpml` (`src/lib/opml.ts`) on Feedly, NetNewsWire, and Inoreader OPML fixtures including `&amp;` entities, nested folders, and top-level feeds | Held — all three export shapes preserve folders and decode URL entities cleanly |
| Attack 8: remaining `/features` claims (densities, per-feed refresh, mark-all, required why-note, serif reading column, keyboard shortcuts, chronological order, outbox waiting) | Executed Vitest probe against `Users.fields`, `Saves.fields`, `unreadOrder.ts`, `ReaderArticleSheet.tsx`, and `reader.tsx`, plus route checks on `app-feeds.$id.refresh.ts`, `app-items.mark-all.ts`, and `app-outbox.ts` | Held — `condensed`/`comfortable`/`full` densities, `why` required, `-publishedAt` sort, `font-serif` sheet, `j`/`k`/`o`/`m`/`s` + arrow shortcuts, per-feed refresh, mark-all, and pending-only outbox all match the copy |
| Attack 9: `docs/design/components/MarketingFeatures.jsx` false `"cached on your device"` claim (and em-dash on edited line) | Executed Vitest repro comparing `docs/design/components/MarketingFeatures.jsx` against `public/sw.js` (`docs/reviews/riverbed-19/repro/marketing-features-design-copy.test.ts`) + `git grep MarketingFeatures src/` | **Broke** — design component still claims feeds are `"cached on your device"` while `public/sw.js` has no offline cache (and edited line 12 keeps an em-dash); zero runtime imports in `src/` |
| Attack 10: `docs/specs/riverbed-accounts-auth-privacy.md` AC9 and AC10 executable checks | Ran the exact AC9 `awk`/`grep` check on `docs/specs/riverbed-accounts-auth-privacy.md` and AC10 `! grep -qi "encrypt" scripts/seed-marketing-copy.mjs` | Held — both exit 0 |
| Attack 11: live gate scripts (`gate-content.mjs`, `gate-features.mjs`, `gate-account-delete.mjs`) and live seed run | `node --check scripts/seed-marketing-copy.mjs` passed; live gates require a running lane dev server, Mongo, and Mailpit | Not run — no lane server/Mongo/Mailpit running in this review environment (payload schema, Lexical conversion, em-dash, and gate structural checks ran offline in Attack 3) |

**Overall:** Seven attacks held and one live-infrastructure suite could not run, while three executed attacks broke promises tied to this branch. Two MEDIUM breaks block merge: account deletion omits `feed-adds` (leaving every single-URL feed a departing reader added on the server, contradicting the new `/privacy` removal promise), and `/privacy` tells waitlist-only visitors to `"email us"` without providing an email address or contact path anywhere on the site. One LOW break in the non-shipped design prototype `docs/design/components/MarketingFeatures.jsx` can be handled as a follow-up.

## Confirmed Issues

### 1. Account deletion leaves `feed-adds` rows on the server, breaking the new `/privacy` removal promise — MEDIUM
- **Location:** `scripts/seed-marketing-copy.mjs:239-242, 253` (new privacy removal promise and code-check comment) and `src/lib/accountDelete.ts:56-64, 91-118` (`cascadeDelete`)
- **Attribution:** Pre-existing, exposed (paired with an introduced claim) — `git show 4ca487d2917f07077b018342b74208333abf3fd3:src/lib/accountDelete.ts` confirms `OWNER_DELETABLE_COLLECTIONS` already had only 7 slugs and `cascadeDelete` omitted `feed-adds` on `$BASE`; `git log --oneline --reverse -S'That removes your account' 4ca487d2917f07077b018342b74208333abf3fd3..HEAD` traces the new `/privacy` claim (`"That removes your account, your feed list, your saves, your read times and your waitlist entry. The shared copies of articles stay, because other readers may follow the same feeds, but they aren't linked to you."`) and its comment citing `src/lib/accountDelete.ts (what deletion removes)` to `7a22a43` (`riverbed#19 say what the server stores in the privacy and features copy`).
- **Real-world trigger:** Any reader who adds one or more feeds by URL in the reader (`POST /app-feeds/add`, which creates a `feed-adds` document holding `{ user, url, postLimit, status, subscriptionId, reused, error }` with `delete: () => false` and no TTL index) and later deletes their account from `/account` relying on `/privacy`. Their `subscriptions` and `users` documents are deleted, but every `feed-adds` document — retaining the exact feed URLs they added and their `user` ObjectId — remains permanently in MongoDB.

**Evidence** — `scripts/seed-marketing-copy.mjs:239-242, 253`:
```js
// Every sentence here is a claim about the code, so recheck it when one of these changes:
// src/lib/accountDelete.ts (what deletion removes), src/lib/op.ts (no event names a user),
// src/lib/itemExtractionCache.ts and src/collections/Saves.ts (article copies, kept after
// an ack), src/collections/ItemStates.ts (read times).
```
```js
        "How to get removed: if you have an account, you can delete it from your account page. That removes your account, your feed list, your saves, your read times and your waitlist entry. The shared copies of articles stay, because other readers may follow the same feeds, but they aren't linked to you. If you only joined the waitlist, email us and we'll delete your entry.",
```
`src/lib/accountDelete.ts:56-64, 102-116`:
```ts
const OWNER_DELETABLE_COLLECTIONS = [
  'api-tokens',
  'capture-templates',
  'folders',
  'item-states',
  'opml-imports',
  'saves',
  'subscriptions',
] as const
```
```ts
  const refreshOutcomesResult = await payload.delete({
    collection: 'refresh-outcomes',
    where: { user: { equals: actingUser.id } },
    user: actingUser,
    overrideAccess: true,
  })
  if (refreshOutcomesResult.errors.length > 0) {
    throw new Error(`Account deletion failed while removing refresh-outcomes rows for user ${actingUser.id}`)
  }
  const userResult = await payload.delete({
    collection: 'users',
```

**Failure mode** — User adds a feed via `POST /app-feeds/add` (`src/app/app-feeds.add.ts:43-48`), which writes a `feed-adds` row owned by `user.id` containing the exact submitted `url`; `addFeedHandler` (`src/lib/jobTasks.ts:302-313`) marks it `status: 'done'` (or `'failed'`) and leaves it permanently (`scripts/lib/collection-taxonomy.mjs:115` classifies `feed-adds` as `ownerField: 'user', reason: 'cleaned'`, with no TTL). When the user deletes their account, `cascadeDelete` deletes the 7 `OWNER_DELETABLE_COLLECTIONS`, `refresh-outcomes`, and `users`, and `sweepAuthArtifacts` deletes `passkey`, `verification`, `authOtpCounters`, and `waitlists`; neither touches `feed-adds`. Proved by execution in `docs/reviews/riverbed-19/repro/account-delete-feed-adds.test.ts`: after `cascadeDelete` and `sweepAuthArtifacts` complete, `surviving` is `[{ slug: 'feed-adds', rows: [{ id: 'feed-adds-row-1', status: 'done', url: 'https://private-blog.example/rss.xml', user: '665f1f77bcf86cd799439011' }] }]` instead of `[]`.

**Recommended fix** — Delete `feed-adds` inside `cascadeDelete` right beside `refresh-outcomes` using the same documented system-mediated `overrideAccess: true` pattern (because `FeedAdds.access.delete` is `() => false`, identical to `RefreshOutcomes.access.delete`), before deleting the `users` document:
```diff
--- a/src/lib/accountDelete.ts
+++ b/src/lib/accountDelete.ts
@@ -106,6 +106,15 @@ export const cascadeDelete = async (payload: Payload, actingUser: User): Promise
   if (refreshOutcomesResult.errors.length > 0) {
     throw new Error(`Account deletion failed while removing refresh-outcomes rows for user ${actingUser.id}`)
   }
+  const feedAddsResult = await payload.delete({
+    collection: 'feed-adds',
+    where: { user: { equals: actingUser.id } },
+    user: actingUser,
+    overrideAccess: true,
+  })
+  if (feedAddsResult.errors.length > 0) {
+    throw new Error(`Account deletion failed while removing feed-adds rows for user ${actingUser.id}`)
+  }
   const userResult = await payload.delete({
     collection: 'users',
     where: { id: { equals: actingUser.id } },
```

**Remediation brief**
- **Design intent:** `src/lib/accountDelete.ts` implements crash-biased account deletion (spec D2): every user-owned Payload collection is deleted before the `users` document, and Better Auth removes its own `user`/`session`/`account` rows afterward. Collections with `ownerOnly` delete access run inside `OWNER_DELETABLE_COLLECTIONS` with `overrideAccess: false`; collections whose REST delete access is `() => false` (`refresh-outcomes`, and now `feed-adds`) run in `cascadeDelete` with an explicit, documented `overrideAccess: true` scoped strictly to `{ user: { equals: actingUser.id } }`. Deleting `feed-adds` before `users` ensures that if the `feed-adds` delete fails or returns `errors.length > 0`, `cascadeDelete` throws while the `users` doc and Better Auth identity still exist, so the reader can safely retry deletion from `/account` (`DELETE_RETRY_NOTE`, all deletes idempotent). Update the module comments in `src/lib/accountDelete.ts` to name `feed-adds` alongside `refresh-outcomes` as the two cascade exceptions (which matches the 3-occurrence `overrideAccess: true` budget in the module: 1 bootstrap + 2 cascade exceptions).
- **Full surface:**
  - `src/lib/accountDelete.ts:10-27, 47-55, 84-118` — add the `feed-adds` delete in `cascadeDelete` before the `users` delete, and update the adjacent comments to document `feed-adds` beside `refresh-outcomes`.
  - `src/lib/accountDelete.test.ts:62-77, 102-145` — add `'feed-adds'` to `OWNED_SLUGS` and `OVERRIDE_EXEMPT_SLUGS`, and update the `overrideTrueCalls` assertion to expect length `2` and `['feed-adds', 'refresh-outcomes']` (plus keep a regression guard comparing `OWNED_SLUGS` against non-legacy `userOwnedCollections()` from `scripts/lib/collection-taxonomy.mjs` so future owner-scoped collections cannot be missed again).
  - `scripts/gate-account-delete.mjs:136-156` (and its user-A / user-B fixture seeding) — add `'feed-adds'` to `OWNED_MONGO` and seed a `feed-adds` row for both user A and user B so the real-Mongo AC11c isolation gate proves user A's rows drop to 0 and user B's stay intact.
  - `docs/specs/riverbed-accounts-auth-privacy.md:290-370` — update AC11b's named-site grep/prose from `dots-seen` (removed by RVBD-81) to `feed-adds` alongside `refresh-outcomes` so the spec's static checks match the two live `overrideAccess: true` cascade sites (`C=5, T=2, O=2` or `T=2` across the two named sites).
- **Must preserve:** Crash-biased ordering (`users` deleted strictly last inside `cascadeDelete`); `overrideAccess: false` on all 7 `OWNER_DELETABLE_COLLECTIONS` and `users`; `resolvePayloadUserForDeletion` making only one `find` call; `sweepAuthArtifacts` touching only `passkey`, `verification`, `authOtpCounters`, and `waitlists` with scoped filters; green `src/lib/accountDelete.test.ts`, `scripts/lib/collection-taxonomy.test.mjs`, and `scripts/gate-account-delete.mjs` (when run against a lane).
- **Do not touch:** `src/collections/FeedAdds.ts:24` (`delete: () => false` is deliberate so readers cannot tamper with job state over REST); `src/collections/Items.ts` and `src/collections/Feeds.ts` (shared collections verified unlinked to users in Attack 5); `src/lib/op.ts` (verified clean in Attack 4).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-19/repro/vitest.config.ts --root . docs/reviews/riverbed-19/repro/account-delete-feed-adds.test.ts` (currently fails with `feed-adds` surviving; must pass after remediation, alongside `pnpm exec vitest run src/lib/accountDelete.test.ts`).

### 2. `/privacy` tells waitlist-only visitors to `"email us"` with no email address or contact path anywhere on the site — MEDIUM
- **Location:** `scripts/seed-marketing-copy.mjs:253` and `src/components/MarketingLayout.tsx:19-25`
- **Attribution:** Pre-existing, exposed — `git show 4ca487d2917f07077b018342b74208333abf3fd3:scripts/seed-marketing-copy.mjs | grep -n "email us"` shows line 246 on `$BASE` already said `"How to get removed: email us and we'll delete your waitlist entry and any analytics tied to you."`. This branch rewrote the `"How to get removed"` paragraph in `7a22a43` (`riverbed#19 say what the server stores in the privacy and features copy`) specifically to satisfy #19's Done-when criterion (`"The seeded copy for both pages says what is stored, why, and how to remove it"`) and kept `"email us"` as the sole removal mechanism for waitlist-only visitors without providing any email address or contact link.
- **Real-world trigger:** A visitor who joined the waitlist (without an account) or who checks `/privacy` before joining reads `"If you only joined the waitlist, email us and we'll delete your entry."`. Neither `/privacy`, the site header/footer (`MarketingLayout.tsx` links only Features, Blog, FAQ, and Privacy), nor any other seeded marketing page contains a contact email address or `mailto:` link. Even the waitlist confirmation email (`src/lib/waitlistEmail.ts:27-36`) omits a contact address in its body and is sent from an outbound-only subdomain (`MAIL_FROM=Riverbed <riverbed@mail.riverbedfeed.com>` in `.env.example:92-94`).

**Evidence** — `scripts/seed-marketing-copy.mjs:253`:
```js
        "How to get removed: if you have an account, you can delete it from your account page. That removes your account, your feed list, your saves, your read times and your waitlist entry. The shared copies of articles stay, because other readers may follow the same feeds, but they aren't linked to you. If you only joined the waitlist, email us and we'll delete your entry.",
```
`src/components/MarketingLayout.tsx:19-25`:
```tsx
const FOOTER_LINKS: { label: string; href: string }[] = [
  { label: 'Features', href: '/features' },
  { label: 'Blog', href: '/blog' },
  { label: 'FAQ', href: '/faq' },
  { label: 'Privacy', href: '/privacy' },
]
```

**Failure mode** — Rendering `/privacy` inside `MarketingLayout` prints `"If you only joined the waitlist, email us and we'll delete your entry."` while the combined text and markup of `/privacy`, `MarketingLayout.tsx`, `$slug.tsx`, and `MarketingBlocks.tsx` contain zero email addresses and zero `mailto:` links, leaving waitlist-only users with no actionable way to request removal from the site. Proved by execution in `docs/reviews/riverbed-19/repro/privacy-waitlist-contact.test.ts`: `expect(emailMatches.length > 0 || hasMailto).toBe(true)` fails (`Received: false`).

**Recommended fix** — Name the real public contact email address in the `/privacy` removal sentence in `scripts/seed-marketing-copy.mjs:253` (for example, `"If you only joined the waitlist, email <Nick's real public contact address> and we'll delete your entry."`), and carry that exact updated wording into the PR description for the live admin edit. **Do not invent an address:** the repository contains no public inbox address today (`.env.example:92-94` names only the outbound sending subdomain `riverbed@mail.riverbedfeed.com`), so confirm the real monitored address with Nick before committing the copy change.

**Remediation brief**
- **Design intent:** Issue #19 requires `/privacy` to tell visitors what is stored, why, and how to remove it. Account holders can self-delete at `/account`, but waitlist-only visitors have no account and rely solely on the email path described on `/privacy`. Naming the real monitored inbox directly in the `/privacy` richText paragraph makes the removal path self-contained on the page that promises it without requiring a new route or layout change.
- **Full surface:**
  - `scripts/seed-marketing-copy.mjs:253` — replace `"email us"` with `"email <confirmed public address>"` (keep em-dash-free, and avoid the word `encrypt` so AC10 stays green).
  - PR description — include the exact updated `/privacy` wording, because the live `/privacy` page is edited in the Payload admin panel (issue #19 AC3).
- **Must preserve:** Zero em-dashes in rendered `/privacy` HTML (`gate-content.mjs` `EM_DASH_RE`); `"What we collect"` substring (`gate-content.mjs:287`); zero occurrences of `"encrypt"` in `scripts/seed-marketing-copy.mjs` (spec AC10).
- **Do not touch:** `scripts/seed-marketing-copy.mjs:249-252` (the collection, account-storage, and article-copy paragraphs were verified accurate in Attacks 4–6); `src/lib/waitlistEmail.ts` (non-blocking confirmation send is out of scope unless Nick chooses to add the same address there separately).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-19/repro/vitest.config.ts --root . docs/reviews/riverbed-19/repro/privacy-waitlist-contact.test.ts` (currently fails with `false`; must pass once the real contact address is added to `scripts/seed-marketing-copy.mjs`).

### 3. `docs/design/components/MarketingFeatures.jsx` still claims feeds are `"cached on your device"` (and keeps an em-dash on an edited line) — LOW
- **Location:** `docs/design/components/MarketingFeatures.jsx:33` (and `docs/design/components/MarketingFeatures.jsx:12`)
- **Attribution:** Pre-existing, exposed — `git show 4ca487d2917f07077b018342b74208333abf3fd3:docs/design/components/MarketingFeatures.jsx` shows line 33 already read `"Feeds are fetched on your behalf and cached on your device."` and line 12 already carried `—` on `$BASE`. This branch deliberately updated `ROWS` (lines 12–13, 26) and `SPOTS` (lines 34, 37) in `7a22a43` and `43ca4b4` to keep the design reference aligned with the live copy, leaving the false `"cached on your device"` claim on line 33 right above the edited `SPOTS` item.
- **Real-world trigger:** None at runtime. `git grep MarketingFeatures src/` returns zero matches; `/features` renders Payload blocks via `src/components/MarketingBlocks.tsx`, not this design-kit file. **LOW, capped:** upgrade to MEDIUM only if `docs/design/components/MarketingFeatures.jsx` is ever imported by a route under `src/` (check via `git grep MarketingFeatures src/`).

**Evidence** — `docs/design/components/MarketingFeatures.jsx:32-34`:
```jsx
const SPOTS = [
  { icon: "rss", title: "Real RSS, no middleman", body: "Feeds are fetched on your behalf and cached on your device." },
  { icon: "check", title: "A history you can delete", body: "Riverbed records when an article is marked read, so Recently read works. Delete your account and the record goes with it." },
```
`public/sw.js:1-4`:
```js
// Installability only — no offline cache (spec scope). A registered service
// worker with a fetch handler is what Chromium's install-criteria checks for;
// this one is a pure passthrough, so it changes nothing about how requests
// are served.
```

**Failure mode** — `public/sw.js` explicitly implements zero offline caching (`event.respondWith(fetch(event.request))`), and `scripts/seed-marketing-copy.mjs:341` already says `'Feeds are fetched on your behalf.'`, yet `docs/design/components/MarketingFeatures.jsx:33` still states `"Feeds are fetched on your behalf and cached on your device."` (and edited line 12 keeps an em-dash `—`). Proved by execution in `docs/reviews/riverbed-19/repro/marketing-features-design-copy.test.ts`: `expect(designSrc).not.toMatch(/cached on your device/i)` fails.

**Recommended fix** — Align line 33 with `scripts/seed-marketing-copy.mjs:341` (and remove the em-dash on edited line 12):
```diff
--- a/docs/design/components/MarketingFeatures.jsx
+++ b/docs/design/components/MarketingFeatures.jsx
@@ -9,7 +9,7 @@ const ROWS = [
   {
     motif: "river", eyebrow: "Your feeds",
     title: "Bring everything over, keep your shape",
-    body: "Import an OPML export from Feedly, NetNewsWire, or Inoreader and keep your folders from the file. Read in a clean river with condensed, comfortable, or full density — whatever the moment wants.",
+    body: "Import an OPML export from Feedly, NetNewsWire, or Inoreader and keep your folders from the file. Read in a clean river with condensed, comfortable, or full density, whatever the moment wants.",
     points: ["OPML import that keeps your folders", "Three reading densities", "Per-feed refresh and mark-all"],
     visual: "feeds",
   },
@@ -30,7 +30,7 @@ const ROWS = [
 ];
 
 const SPOTS = [
-  { icon: "rss", title: "Real RSS, no middleman", body: "Feeds are fetched on your behalf and cached on your device." },
+  { icon: "rss", title: "Real RSS, no middleman", body: "Feeds are fetched on your behalf." },
   { icon: "check", title: "A history you can delete", body: "Riverbed records when an article is marked read, so Recently read works. Delete your account and the record goes with it." },
   { icon: "quote", title: "Editorial reading", body: "A serif reading column tuned for long articles, not skimming." },
   { icon: "arrow", title: "Keyboard-first", body: "Move through the river, open, keep, and next — without the mouse." },
```

**Remediation brief**
- **Design intent:** `docs/design/components/MarketingFeatures.jsx` is a non-shipped design reference that this branch kept synchronized with `scripts/seed-marketing-copy.mjs` where copy claims changed. Dropping `"and cached on your device"` aligns it with `public/sw.js` and `scripts/seed-marketing-copy.mjs:341` so future design handoffs do not reintroduce a false offline-caching claim.
- **Full surface:**
  - `docs/design/components/MarketingFeatures.jsx:12, 33` — update `SPOTS[0].body` and replace the em-dash on edited line 12.
- **Must preserve:** Exported `MarketingFeatures` component shape matching `docs/design/components/MarketingFeatures.d.ts`.
- **Do not touch:** `scripts/seed-marketing-copy.mjs:341` (already accurate and em-dash-free); `public/sw.js` (no-cache passthrough is by spec).
- **Proof:** `pnpm exec vitest run --config docs/reviews/riverbed-19/repro/vitest.config.ts --root . docs/reviews/riverbed-19/repro/marketing-features-design-copy.test.ts` (currently fails; must pass after remediation).

## Reviewed and Dismissed

- held: Attack 3 — Node probe parsed all four seeded pages (`home`, `privacy`, `faq`, `features`) from `scripts/seed-marketing-copy.mjs`, converted every Lexical `richText` field with `convertLexicalToHTMLAsync`, checked every `MarketingPages.ts` field length cap, resolved every `capabilityGrid` icon in `lucide-react`, scanned rendered HTML with `EM_DASH_RE`, and checked `gate-content`/`gate-features` assertions; zero errors.
- held: Attack 4 — TypeScript AST scan over every non-test file in `src/` confirmed zero `.identify()`, `.setGlobalProperties()`, or `.alias()` calls, zero PII in `.track()`/`.screenView()` payloads, zero external `<script src=>` trackers, and pathname-only `screenView` reporting via `src/app/_frontend.tsx` on both marketing pages and `/reader`.
- held: Attack 5 — Vitest probe calling `updateUnackedSave` confirmed `POST /app-outbox/:id/ack` sets `ackedAt` without clearing `renderedMarkdown` or `why`, and schema inspection confirmed neither `Items` nor `Feeds` carries a `user` field.
- held: Attack 6 — Code verification across `src/collections/ItemStates.ts`, `src/lib/unreadSummary.ts`, `src/app/app-reader.recently-read.ts`, `src/lib/accountDelete.ts`, and `node_modules/better-auth/dist/db/internal-adapter.mjs` confirmed read times back both unread exclusion and Recently read, are removed by `cascadeDelete`, and Better Auth sessions store `ipAddress` and `userAgent`.
- held: Attack 7 — Vitest probe executing `parseOpml` (`src/lib/opml.ts`) against Feedly, NetNewsWire, and Inoreader OPML exports (including `&amp;` query params, nested folders, and top-level feeds) confirmed folder preservation and entity decoding.
- held: Attack 8 — Vitest probe and source checks confirmed `Users` densities (`condensed`, `comfortable`, `full`), required `Saves.why`, `-publishedAt` chronological order (`unreadOrder.ts`), `font-serif` reading column (`ReaderArticleSheet.tsx`), `j`/`k`/`o`/`m`/`s` and arrow shortcuts (`reader.tsx`), per-feed refresh (`app-feeds.$id.refresh.ts`), mark-all (`app-items.mark-all.ts`), and pending-only outbox draining (`app-outbox.ts`).
- held: Attack 10 — Exact AC9 `awk`/`grep` check on `docs/specs/riverbed-accounts-auth-privacy.md` and AC10 `! grep -qi "encrypt" scripts/seed-marketing-copy.mjs` both exited 0.
- not run: Attack 11 — Live gate scripts (`scripts/gate-content.mjs`, `scripts/gate-features.mjs`, `scripts/gate-account-delete.mjs`) and a live `scripts/seed-marketing-copy.mjs` run require a running lane dev server, Mongo, and Mailpit, none of which are running in this review environment; `node --check scripts/seed-marketing-copy.mjs` passed and all payload/schema/HTML checks ran offline in Attack 3.

## Verdict

**Not ready to merge.** Two **MEDIUM** breaks are merge blockers and must be fixed before merge (1: account deletion leaves `feed-adds` rows on the server, contradicting `/privacy`'s removal claim; 2: `/privacy` tells waitlist-only visitors to `"email us"` with no email address or contact path anywhere on the site). One **LOW** break (3: `docs/design/components/MarketingFeatures.jsx` still claims feeds are cached on the device) is a follow-up and does not block merge.

## Remediation: 2026-12-27

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `f248886` merge of `origin/main`, which carries the `feed-adds` deletion from #21 | red→green: `docs/reviews/riverbed-19/repro/account-delete-feed-adds.test.ts` failed before the merge and passes after it. | 0 | proved by execution |
| 2 (MEDIUM) | `0ce8747` privacy page asked people to email us without an address | red→green: `docs/reviews/riverbed-19/repro/privacy-waitlist-contact.test.ts` failed before and passes now. Typecheck, lint, 1,758 tests, and the em-dash, module-boundary and optimistic-sources gates pass. | 0 | proved by execution |
| 3 (LOW) | skipped | | | deferred: findings below MEDIUM stay out of the fix pass |

## Approach decisions

- Contact address: the page names `hello@riverbedfeed.com`, forwarded to a real inbox with Cloudflare Email Routing. The forwarding has to be on before the live page gets this copy, because the domain has no root MX record today.
