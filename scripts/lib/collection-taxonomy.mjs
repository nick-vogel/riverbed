// THE ONE DESCRIPTION OF EVERY COLLECTION THIS APPLICATION WRITES.
//
// WHY THIS EXISTS. Two cleanup tools each carried their own hand-maintained list
// of collection names: `scripts/purge-gate-residue.mjs` and
// `scripts/_fixture-cleanup.mjs`. The lists already disagreed — `feed-adds` and
// `waitlists` and `marketing-pages` were in one and not the other — and neither
// was checked against anything. A developer adding a collection could leave its
// rows with nothing to clean them, and nothing noticed. The failures that shape
// arrives as are all silent: 213 orphaned `refresh-outcomes` rows survived a
// full purge, and `dots-seen` (really `dots-seens`) survived one too.
//
// So every collection carries EXACTLY ONE REASON for what happens to its rows,
// and `collection-taxonomy.test.mjs` fails the build when a collection appears
// that nobody has classified. The reason is the thing being maintained: a name
// in a list says a tool touches it, a reason says why that is the right answer.
//
// THIS MODULE OPENS NO DATABASE CONNECTION AND SPAWNS NOTHING. It is a
// description, imported by the tools that act on it and by the test that checks
// it, and any of those three may run where there is no database at all.
//
// It does no I/O at import either. The one exception is deliberate and is in the
// API rather than at load time: `citationResolves` stats a path, because the only
// way to check that a citation still points at a real file is to look.
//
// THE REASON VOCABULARY, six values and no seventh:
//
//   cleaned         Fixture rows are deleted by pattern or by parent. The default.
//   expires         A TTL index removes the rows. Names the expiry field.
//   self-limiting   Bounded by application logic rather than by an index. Cites
//                   the module and the window.
//   kept-on-purpose Real content a cleanup must not touch.
//   hazard          State that crosses runs with no fixture-shaped key to match on.
//   restored        Seeded content a gate may mutate, where the obligation is to
//                   re-seed rather than to delete.
//
// `crossRun: true` IS NOT A SEVENTH REASON, and it is deliberately orthogonal to
// the six. A reason answers "what happens to this collection's rows"; `crossRun`
// answers a second and separate question, "does a row left here change the
// verdict of the NEXT run". Four collections answer yes, and they do not share a
// reason: `waitlistLimits` is `expires` (its TTL is an hour, which is longer than
// the gap between two gate runs), and `domains`, `poll-outcomes` and
// `payload-jobs` are `hazard`. Folding the flag into the reason would have forced
// `waitlistLimits` out of `expires` and taken `check-indexes.mjs`'s TTL assertion
// with it, and it would have swept the three `hazard` collections that are NOT
// cross-run traps (`payload-kvs`, `payload-locked-documents`,
// `payload-preferences`).
//
// A `crossRun` collection is EMPTIED ENTIRELY by both cleanup tools. The
// argument for why emptying is the only available answer is at
// `crossRunCollections()` below, and `crossRunNote` on each entry is its
// evidence.
//
// `self-limiting` exists because two collections fit nothing else, and both are
// Better Auth's. Neither has a TTL index and neither is ours to add one to, so
// the citation is what a dependency upgrade re-checks: the test asserts the cited
// file still resolves, and a bump that moves it fails here rather than in
// production six weeks later.

import { existsSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'

import { REPO_ROOT } from './repo-root.mjs'

/** The six reasons, and the order they are documented in. */
export const REASONS = Object.freeze([
  'cleaned',
  'expires',
  'self-limiting',
  'kept-on-purpose',
  'hazard',
  'restored',
])

// --- the taxonomy ------------------------------------------------------------
//
// Keyed by the MONGO COLLECTION NAME, which is not the Payload slug: the mongoose
// adapter pluralizes slugs, so `waitlist` is stored as `waitlists` and
// `payload-kv` as `payload-kvs`. `collectionNameForSlug` below is the conversion,
// and the test pins it against mongoose's own pluralizer so the two cannot drift.
//
// `slug` is present on every collection Payload owns, and absent on the ones
// written through the raw driver (Better Auth's, and our own TTL counters).
//
// `versions: true` means Payload also keeps `_<slug>_versions` beside it. That
// collection inherits this entry's reason, because a document's history is only
// ever as disposable as the document. It is derived rather than listed twice, so
// a reason cannot be given to a document and withheld from its history.

/** @typedef {'cleaned'|'expires'|'self-limiting'|'kept-on-purpose'|'hazard'|'restored'} Reason */

export const COLLECTIONS = Object.freeze({
  // --- Payload, cleaned by fixture pattern or by parent ---------------------
  users: { slug: 'users', versions: true, reason: 'cleaned' },
  feeds: { slug: 'feeds', versions: true, reason: 'cleaned' },
  folders: { slug: 'folders', versions: true, ownerField: 'user', reason: 'cleaned' },
  subscriptions: { slug: 'subscriptions', versions: true, ownerField: 'user', reachableVia: 'feed', reason: 'cleaned' },
  items: { slug: 'items', versions: true, reason: 'cleaned' },
  saves: { slug: 'saves', versions: true, ownerField: 'user', reachableVia: 'item', reason: 'cleaned' },
  'capture-templates': { slug: 'capture-templates', versions: true, ownerField: 'user', reason: 'cleaned' },
  'opml-imports': { slug: 'opml-imports', versions: true, ownerField: 'user', reason: 'cleaned' },
  'feed-adds': { slug: 'feed-adds', versions: true, ownerField: 'user', reason: 'cleaned' },
  'item-states': { slug: 'item-states', versions: true, ownerField: 'user', reachableVia: 'item', reason: 'cleaned' },
  'refresh-outcomes': { slug: 'refresh-outcomes', versions: true, ownerField: 'user', reason: 'cleaned' },
  'api-tokens': { slug: 'api-tokens', versions: true, ownerField: 'user', reason: 'cleaned' },
  'marketing-pages': {
    slug: 'marketing-pages',
    versions: true,
    reason: 'cleaned',
    note: 'The gates create their own pages under `gate-`/`matrix-` slugs; FIXTURE_PAGE below is the pattern. The real marketing copy has neither prefix and is never matched. NOT `restored`, even though `gate-content.mjs` mutates the seeded `home`/`privacy`/`faq` copy: `purge-gate-residue.mjs` really does delete rows here, so `restored` would be a claim about the collection that the plan at that script contradicts and no test could catch. That restore obligation belongs to the one gate that incurs it, and `gate-content.mjs` discharges it in-process; `gate-content-restore.mjs` is the proof.',
  },
  waitlists: { slug: 'waitlist', versions: true, reason: 'cleaned' },

  // A LEGACY COLLECTION, deliberately still here. RVBD-81 removed the
  // `dots-seen` collection from the config, so a database created after that has
  // no such collection — but every database created BEFORE it still carries the
  // rows, and they are still owned by fixture users.
  //
  // ⚠ `legacy: true` IS LOAD-BEARING, and the cost of getting it wrong is the
  // whole reader suite. `dots-seens` stayed in the purge's plan after RVBD-81
  // without being marked optional, `assertKnown` exited 1 on every database
  // created since, and `pnpm gate:reader` refuses to run without its purge — so
  // the entire suite died, blaming a pluralization typo. An absence has to be
  // DECLARED, here, rather than discovered by a tool at run time.
  'dots-seens': { slug: 'dots-seen', versions: true, ownerField: 'user', reason: 'cleaned', legacy: true },

  // --- Better Auth's identity store, cleaned with the user that owns it ------
  //
  // These are SEPARATE from Payload's `users`: `ensurePayloadUser` mirrors one
  // into the other. Measured 2026-08-03 while Payload `users` held 9 rows, `user`
  // held 2,285 and `session` 2,360, so a cleanup that took only the Payload doc
  // left the bigger half behind.
  //
  // `user` is the ROOT of that graph and the other three hang off it by
  // `userId`. ⚠ That is Better Auth's OWN id and not the Payload one: keying the
  // children on the Payload id matches nothing while looking like it worked.
  user: { reason: 'cleaned', betterAuth: true },
  session: { reason: 'cleaned', betterAuth: true, betterAuthUserIdField: 'userId' },
  account: { reason: 'cleaned', betterAuth: true, betterAuthUserIdField: 'userId' },
  passkey: { reason: 'cleaned', betterAuth: true, betterAuthUserIdField: 'userId' },

  // --- Better Auth's self-limiting rows -------------------------------------
  rateLimit: {
    reason: 'self-limiting',
    betterAuth: true,
    citation: {
      module: 'node_modules/better-auth/dist/api/rate-limiter/index.mjs',
      window: 'The row is RESET once `now - lastRequest` passes the rule window, and `deleteExpiredRows` prunes every row older than the LONGEST configured window. Our windows are 3600s (magic-link send, OTP sign-in) and 900s (OTP send), set in src/lib/auth.ts, so the longest is one hour.',
    },
  },
  verification: {
    reason: 'self-limiting',
    betterAuth: true,
    citation: {
      module: 'node_modules/better-auth/dist/db/internal-adapter.mjs',
      window: 'A verification row is checked against its own `expiresAt` when it is consumed, and the expired rows for that identifier are deleted in the same step unless `verification.disableCleanup` is set. We do not set it. The window is the token lifetime Better Auth gives each flow.',
    },
  },

  // --- our own TTL collections, written through the raw driver --------------
  //
  // Each one creates its own index lazily, on first use, guarded by a
  // module-level flag. `scripts/check-indexes.mjs` asserts the index is really
  // there, because a declared index is not a created one.
  authOtpCounters: {
    reason: 'expires',
    expiryField: 'expiresAt',
    createdBy: 'src/lib/auth.ts',
  },
  feedFetchClaims: {
    reason: 'expires',
    expiryField: 'expiresAt',
    createdBy: 'src/lib/feedClaim.ts',
  },
  manualRefreshLimits: {
    reason: 'expires',
    expiryField: 'expiresAt',
    createdBy: 'src/lib/refreshLimit.ts',
  },
  waitlistLimits: {
    reason: 'expires',
    expiryField: 'expiresAt',
    createdBy: 'src/lib/waitlistLimit.ts',
    crossRun: true,
    crossRunNote:
      'FIVE submits per IP per hour, and the counter is pinned at the first insert rather than rolling, so the TTL is an hour whatever the traffic. The IP resolves to the literal `unknown` for every local run (src/lib/waitlistLimit.ts takes it from the forwarding headers, which nothing sets on loopback), so every run on this machine shares ONE key. gate-analytics spends two of the five on every run, so the third run inside an hour is refused, the form shows an error instead of the already-joined state, and the gate reports a product failure that is not real.',
  },

  // --- content that a cleanup must not touch --------------------------------
  media: {
    slug: 'media',
    versions: true,
    reason: 'kept-on-purpose',
    note: 'Uploads backing the marketing site. No gate creates one, and a pattern that could delete a real upload is worth more than the rows it would reclaim.',
  },
  'payload-migrations': {
    slug: 'payload-migrations',
    reason: 'kept-on-purpose',
    note: 'The record of which migrations have run. Deleting a row here re-runs a migration against data that already has it applied.',
  },
  'payload-llm-instructions': {
    slug: 'payload-llm-instructions',
    versions: false,
    reason: 'kept-on-purpose',
    note: 'Payload 4.0.0-beta.15 adds this collection for per-entity LLM instructions. Create is reserved for Payload\'s own sync, and delete is refused, so a cleanup cannot reclaim the rows. An admin can still write additional instructions here, and those are operator content.',
  },

  // --- seeded content, re-seeded rather than deleted -------------------------
  posts: {
    slug: 'posts',
    versions: true,
    reason: 'restored',
    note: '`gate-analytics.mjs` DISCOVERS an existing published post rather than creating one, so a fresh lane needs `node scripts/seed-blog-posts.mjs` first. The seed upserts by slug, so the repair for a mutated post is to re-run it.',
  },

  // --- state that crosses runs with no fixture-shaped key -------------------
  domains: {
    slug: 'domains',
    versions: true,
    reason: 'hazard',
    note: 'One row per real hostname, holding its resolved favicon. `gate-favicons` asserts exactly one Domains doc for arstechnica.com after two feeds on it, and that assertion reads a row an earlier run may have created. Keyed on the hostname, which is a REAL hostname, so there is no fixture-shaped key to match on.',
    crossRun: true,
    crossRunNote:
      'A row here is NEVER deleted, and the resolver short-circuits on an existing row with revalidation suppressed for thirty days. So a stable fixture hostname hands a later run the OLD icon and no refetch, and a gate asserting on a fresh resolution asserts on a cached one instead.',
  },
  'poll-outcomes': {
    slug: 'poll-outcomes',
    versions: true,
    reason: 'hazard',
    note: 'A SINGLETON: one row for the whole installation, upserted by the scheduled poll handler. Growth is bounded at one row, so there is nothing to reclaim, but the row survives every run and a gate that reads it reads whatever the last cycle left.',
    crossRun: true,
    crossRunNote:
      'It has NO KEY AT ALL and no expiry, so there is not even a theoretical run-scoped query to write. A stale `pending` row beside a live-looking `payload-jobs` row suppresses the new-items dot, which is a product assertion several gates make.',
  },
  'payload-jobs': {
    slug: 'payload-jobs',
    reason: 'hazard',
    note: '`deleteJobOnComplete` defaults to true and this repo does not override it, so a finished job deletes itself. What survives is a job that FAILED or is still leased, and that row crosses runs carrying no fixture key.',
    crossRun: true,
    crossRunNote:
      'A leftover poll job with no `completedAt` makes the enqueue path count it as PENDING and skip enqueuing, so the next run measures a cycle that never started. `gate-kick-refresh.mjs` learned this for itself and deleted such rows by hand before seeding; `scripts/lib/lane.mjs` learned it separately, for its own precondition probe.',
  },
  'payload-kvs': {
    slug: 'payload-kv',
    reason: 'hazard',
    note: "Payload's own key-value store. Keys are Payload's, not ours, so there is no fixture shape to match and nothing here may be deleted by pattern.",
  },
  'payload-locked-documents': {
    slug: 'payload-locked-documents',
    reason: 'hazard',
    note: 'Admin-panel document locks. Short-lived in use and never cleaned, so a lock taken by a fixture user outlives the user.',
  },
  'payload-preferences': {
    slug: 'payload-preferences',
    reason: 'hazard',
    note: "Admin-panel UI preferences, keyed on the Payload user. They outlive the fixture user they belong to, and the key is Payload's own composite rather than anything a fixture pattern can match.",
  },
})

// --- derivations -------------------------------------------------------------

// The members of mongoose's uncountables list that this repo's slugs can reach.
// `media` is the live one; the others are here because a future slug ending in
// one of them would otherwise be pluralized wrongly and silently.
const UNCOUNTABLE = new Set(['media', 'data', 'equipment', 'information', 'series', 'news'])

/**
 * The Mongo collection name for a Payload slug.
 *
 * The mongoose adapter pluralizes slugs (`autoPluralization` defaults to true and
 * this repo does not turn it off), which is why `dots-seen` was really
 * `dots-seens` and survived a full purge run. Only two of this repo's slugs are
 * actually changed by the rule — `waitlist` and `payload-kv` — but the rule is
 * applied to all of them, and the test pins this function against mongoose's own
 * pluralizer for every slug in the config so the two cannot drift apart.
 *
 * The rule reproduced here is the small one mongoose applies to the shapes this
 * repo uses: an uncountable word is unchanged, a word already ending in `s` is
 * unchanged, and anything else takes an `s`.
 */
export const collectionNameForSlug = (slug) => {
  const last = slug.split('-').pop()
  if (UNCOUNTABLE.has(last)) return slug
  if (/s$/.test(slug)) return slug
  return `${slug}s`
}

/** The versions collection Payload keeps beside `slug`, which uses the SLUG and not the pluralized name. */
export const versionsCollectionForSlug = (slug) => `_${slug}_versions`

/**
 * Every collection name this taxonomy classifies, versions collections included.
 *
 * @returns {Set<string>}
 */
export const collectionNames = () => {
  const names = new Set()
  for (const [name, entry] of Object.entries(COLLECTIONS)) {
    names.add(name)
    if (entry.versions) names.add(versionsCollectionForSlug(entry.slug))
  }
  return names
}

/**
 * The reason for a collection, or `undefined` when nobody has classified it.
 *
 * A versions collection answers with its parent's reason.
 *
 * @returns {Reason|undefined}
 */
export const reasonFor = (name) => {
  const direct = COLLECTIONS[name]
  if (direct) return direct.reason
  const versioned = /^_(.+)_versions$/.exec(name)
  if (versioned) {
    const parent = Object.values(COLLECTIONS).find((e) => e.versions && e.slug === versioned[1])
    if (parent) return parent.reason
  }
  return undefined
}

/** The names in `names` that nobody has classified, sorted. */
export const unclassified = (names) => [...names].filter((n) => !reasonFor(n)).sort()

/**
 * Every collection whose rows hang off a Payload user.
 *
 * All of them are LEAVES: nothing in this list is the parent of anything else in
 * it, so the order within it does not matter. What does matter is that a cleanup
 * takes the whole list BEFORE it takes the users, feeds and items these rows
 * point at, so nothing is orphaned if the run is interrupted.
 *
 * THIS LIST WAS HAND-MAINTAINED IN BOTH CLEANUP TOOLS AND WAS WRONG IN BOTH.
 * `refresh-outcomes` was absent from the purge and 213 orphaned rows survived a
 * full apply run; `dots-seen` was spelled without the adapter's pluralization and
 * 509 rows survived another. Both tools now read it from here, so a collection
 * added with an owner is cleaned by both or by neither, and the vitest file
 * beside this one is what makes "neither" impossible to reach quietly.
 *
 * `reachableVia` is the SECOND way into some of those rows: `item-states` and
 * `saves` also point at an item, and `subscriptions` also points at a feed. That
 * is a property of the collection, so it is declared here once rather than typed
 * into both cleanup tools, which is the duplication this module exists to end.
 *
 * @returns {{name: string, ownerField: string, reachableVia: string|undefined, legacy: boolean}[]}
 */
export const userOwnedCollections = () =>
  Object.entries(COLLECTIONS)
    .filter(([, e]) => e.ownerField)
    .map(([name, e]) => ({ name, ownerField: e.ownerField, reachableVia: e.reachableVia, legacy: Boolean(e.legacy) }))

/**
 * Every collection a database is allowed NOT to have, because this repo retired
 * it and only an older database still carries the rows.
 *
 * @returns {string[]}
 */
export const legacyCollections = () =>
  Object.entries(COLLECTIONS)
    .filter(([, e]) => e.legacy)
    .map(([name]) => name)

/**
 * The Better Auth collections that hang off a Better Auth user, and the field
 * each one keys on.
 *
 * The `user` row itself is NOT here: it is the parent, deleted after these.
 *
 * @returns {{name: string, userIdField: string}[]}
 */
export const betterAuthChildCollections = () =>
  Object.entries(COLLECTIONS)
    .filter(([, e]) => e.betterAuthUserIdField)
    .map(([name, e]) => ({ name, userIdField: e.betterAuthUserIdField }))

/**
 * Every versions collection, paired with the collection whose history it holds.
 *
 * `_saves_versions`, `_refresh-outcomes_versions` and `_dots-seen_versions` were
 * all missing from the purge's hand-written list, holding 3,273 / 2,324 / 1,123
 * rows after a full apply run — so the claim that version history does not grow
 * without bound was true only for items, feeds and users.
 *
 * ⚠ EACH ONE CARRIES ITS PARENT'S REASON, and a caller that deletes by the id of
 * a parent that is still alive has to read it. `cleanedVersionsCollections()`
 * below IS that filter, and the argument for it is written there, once. Take
 * this list whole only where the reason cannot apply, which is the orphan sweep.
 *
 * @returns {{name: string, parent: string, reason: Reason, legacy: boolean}[]}
 */
export const versionsCollections = () =>
  Object.entries(COLLECTIONS)
    .filter(([, e]) => e.versions)
    .map(([name, e]) => ({
      name: versionsCollectionForSlug(e.slug),
      parent: name,
      reason: e.reason,
      legacy: Boolean(e.legacy),
    }))

/**
 * The histories a cleanup may delete BY THE ID OF A PARENT IT IS ALSO DELETING:
 * `versionsCollections()` filtered to the parents classified `cleaned`.
 *
 * ⚠ **THE FILTER IS THE WHOLE POINT, AND IT IS AN ARGUMENT ABOUT A LIVE PARENT
 * DOCUMENT.** A version row inherits its parent's reason, so a sweep keyed on
 * parent ids with no filter reaches `_media_versions` (kept-on-purpose) and
 * `_posts_versions` (restored) and deletes history a cleanup is told not to
 * touch. The parents in question are alive until the same run takes them, which
 * is what makes the reason apply.
 *
 * ⚠ **AN ORPHAN SWEEP MUST NOT USE THIS ONE.** `purge-gate-residue.mjs` deletes
 * a version row whose parent DOCUMENT NO LONGER EXISTS, and the argument above
 * does not carry there: the reason describes a document that is already gone, so
 * filtering by it only decides which unreachable dead rows stay undeletable
 * forever. It reads `versionsCollections()` whole, deliberately (riverbed#151),
 * and `gate-version-orphans.mjs` proves that sweep.
 *
 * WHAT A CALLER STILL OWES. This names the histories; it cannot say which
 * parent ids a given run resolved. `_fixture-cleanup.mjs` holds ids for feeds,
 * items and users only, so it sweeps a subset of this set and skips the rest for
 * want of a key rather than for want of a name.
 *
 * @returns {{name: string, parent: string, reason: Reason, legacy: boolean}[]}
 */
export const cleanedVersionsCollections = () => versionsCollections().filter((v) => v.reason === 'cleaned')

/**
 * Every collection that is EMPTIED ENTIRELY by both cleanup tools, with the
 * argument for why emptying it is the only available answer.
 *
 * ⚠ **THIS IS THE ONE PLACE A TOOL IS TOLD TO DELETE ROWS IT CANNOT IDENTIFY.**
 * Everywhere else a cleanup matches a fixture pattern, an owner, or a parent id,
 * and that is a deliberate constraint: an unmatched delete cannot tell a fixture
 * from real data. These four have no such pattern available. Three carry no
 * run-scoped key of any kind and one is a singleton, so "attribute the row to a
 * run and delete only that run's" is not a stricter version of this rule, it is
 * an option that does not exist. `crossRunNote` on each entry is the evidence.
 *
 * Nothing here holds content: a limiter counter, a favicon cache, a job queue
 * and a one-row status document. Emptying them costs a refetch and a re-count,
 * and NOT emptying them costs a false product failure in the next run.
 *
 * A HISTORY COLLECTION COMES WITH ITS PARENT, derived rather than listed, for
 * the same reason a reason is: `_domains_versions` and `_poll-outcomes_versions`
 * describe rows that are about to stop existing.
 *
 * @returns {{name: string, note: string|undefined, parent?: string}[]} `parent`
 *   is present only on a derived history entry, naming the collection it is the
 *   history of.
 */
export const crossRunCollections = () => {
  const out = []
  for (const [name, entry] of Object.entries(COLLECTIONS)) {
    if (!entry.crossRun) continue
    out.push({ name, note: entry.crossRunNote })
    if (entry.versions) {
      out.push({
        name: versionsCollectionForSlug(entry.slug),
        note: `The version history of \`${name}\`, which this same sweep empties.`,
        parent: name,
      })
    }
  }
  return out
}

/** The `expires` entries, each with the field its TTL index is on. `scripts/check-indexes.mjs` consumes this. */
export const expiringCollections = () =>
  Object.entries(COLLECTIONS)
    .filter(([, e]) => e.reason === 'expires')
    .map(([name, e]) => ({ name, expiryField: e.expiryField, createdBy: e.createdBy }))
    .sort((a, b) => a.name.localeCompare(b.name))

/** The `self-limiting` entries with their citations. */
export const selfLimitingCollections = () =>
  Object.entries(COLLECTIONS)
    .filter(([, e]) => e.reason === 'self-limiting')
    .map(([name, e]) => ({ name, ...e.citation }))
    .sort((a, b) => a.name.localeCompare(b.name))

/** Whether a cited module path resolves to a real file in this checkout. */
export const citationResolves = (modulePath) =>
  existsSync(isAbsolute(modulePath) ? modulePath : resolve(REPO_ROOT, modulePath))

// --- the fixture predicates --------------------------------------------------
//
// OWNED HERE so the two cleanup tools cannot disagree about what a fixture is.
//
// ⚠ **ANCHORED, deliberately: at the host, or, for the one rule whose fixture
// lives on a real host, at the `/r/` path segment.** These drive a `--apply` delete
// against a database that also holds real subscriptions, so an unanchored
// substring match is a data-loss bug waiting for the right feed to be added. The
// earlier `{ url: /gate-|riverbed\.test/i }` matched anywhere in the URL, so a
// real article feed at `example.com/tag/watergate-papers/feed` or
// `stargate-ai.com/feed` would have been taken along with its items and the
// user's saves on them; `{ title: /fixture/i }` matched any real feed titled
// "Premier League Fixtures". Nothing in the database matched either at the time,
// so this was latent rather than realised — which is exactly when to fix it.
//
// Each rule is declared ONCE, and both the Mongo query and the plain predicate
// are built from it, so a query and a function that claim the same rule cannot
// drift. The predicates are what `collection-taxonomy.test.mjs` exercises
// directly, including every real feed the gates subscribe to as a negative case.

// THE FIVE RULES, each written ONCE as the part of the URL that follows the
// scheme, because the same rule has to be readable off three different fields:
// `feeds.url` and `items.url` always carry a scheme, and `feeds.canonicalUrl`
// may already have had it stripped. Those three arrays used to be typed out
// separately and they had already drifted: `riverbed.test` was in the `url` list
// and missing from the `canonicalUrl` one, for no recorded reason. Deriving them
// is what makes "a rule the predicate has and the query does not" unreachable.
//
// ⚠ **EVERY ONE IS ANCHORED AT THE HOST, OR, FOR THE SUBREDDIT RULE, AT THE
// `/r/` PATH SEGMENT.** See the anchoring argument above: these drive a
// `--apply` delete against a database that also holds real subscriptions.
//
// ⚠ **THE HOST CLASS EXCLUDES `?`, `#` AND `@`, AND NOT ONLY `/`** (review
// finding, 2026-09-16). `[^/]*` stops at the first slash and at nothing else, so
// it reads a QUERY STRING and USERINFO as part of the host: with that class,
// `https://example.com?q=my.test` and `https://user.test:pw@example.com/feed.xml`
// both matched, and neither is a `.test` host. Under the old `riverbed.test` rule
// the gap needed that literal string inside a query and was effectively
// unreachable; widening to the whole TLD made a real feed URL carrying
// `?src=<anything>.test` enough to be DELETED WITH ITS ITEMS. The loopback rule
// below already terminated on `[/?#]` for exactly this reason, and the other four
// rules now agree with it.
const FIXTURE_HOST_RULES = [
  // `*.invalid` is reserved by RFC 2606 and can never resolve, so no real
  // subscription can live there.
  String.raw`[^/?#@]*\.invalid(?:[:/?#]|$)`,
  // A host the gates mint for themselves.
  String.raw`gate-[^/?#@]*`,
  // ANY HOST IN THE RESERVED `.test` TLD, which covers this application's own
  // `riverbed.test` and every other host a gate mints for itself. RFC 6761
  // reserves `.test` for testing and instructs resolvers never to answer for it,
  // so a real subscription cannot live there. That reservation is the same
  // licence the `.invalid` rule above already relies on.
  //
  // ⚠ **THIS RULE WAS `[^/]*riverbed\.test` UNTIL 2026-09-16, and the MAIN
  // DEVELOPMENT DATABASE is what widened it** (riverbed#155). A dry run there
  // reported 55 fixture feeds on `dot.test`, `clock.test`, `probe.test`,
  // `refread.test`, `sf.test` and `shape.test`, carrying 2,045 items, as KEPT ON
  // PURPOSE. Seven gates still mint those hosts, so the shape is current rather
  // than historic. **The lane's fresh-database measurement could not see it**:
  // each of those gates wires `_fixture-cleanup.mjs` and deletes its own rows, so
  // the rows survive only a run that CRASHES, and a crash is what a database with
  // history accumulates and a one-hour measurement does not.
  //
  // ⚠ STILL ANCHORED AT THE HOST, and the terminator is what keeps it there.
  // `blog.test.example.com` does not match, because `.test` is followed by a dot;
  // `latest.example.com` does not match, because the rule requires the leading
  // dot; and an article at `example.com/about/riverbed.test/feed` does not match,
  // because `[^/]*` cannot cross the first slash.
  String.raw`[^/?#@]*\.test(?:[:/?#]|$)`,
  // A GATE'S OWN LOOPBACK FIXTURE SERVER. Measured 2026-09-14 (riverbed#153):
  // five gates stand up an `http.createServer` on `127.0.0.1` and subscribe to
  // it, and none of the three rules above can reach them. Making those fixtures
  // conform instead is not available, because a fixture server has to serve on
  // loopback to be fetched at all. A loopback host is never a real subscription,
  // which is what licenses the rule; the port is optional so a server on 80
  // still matches, and the terminator keeps `localhost-tools.example.com` out.
  //
  // ⚠ **THE HOST ALONE IS THE RULE, AND THAT IS WIDER THAN THE MEASUREMENT
  // PROPOSED.** `docs/gate-residue-measurement.md` sketched "a loopback host
  // carrying a fixture title", a conjunction. The conjunction cannot work: the
  // titles these five gates use are `Analytics Gate Fixture`, `Post Limit Fixture
  // A`, `Health dead`, `Kick Failure Fixture` and `Outcome Latency Fixture`, and
  // not one of them matches the anchored title list, so the conjunction would
  // match nothing at all. The spec settled it the other way, and this follows the
  // spec: "A loopback host, which is never a real subscription."
  String.raw`(?:127\.0\.0\.1|\[::1\]|localhost)(?::\d+)?(?:[/?#]|$)`,
  // A STAMPED SUBREDDIT FIXTURE, where the host is real and only the PATH
  // carries the mark. Measured 2026-09-14: six of them. A subreddit fixture has
  // to look like a subreddit URL to exercise the canonicalization path at all,
  // so this one cannot be made to conform either.
  //
  // ⚠ **THE DIGIT IS REQUIRED AND IS THE WHOLE SAFETY ARGUMENT.** Every one of
  // the six measured fixtures is the literal `gate` immediately followed by
  // `Date.now()`, and `r/gatekeeping` is a real subreddit with a real audience.
  // `r/gate\d` matches all six and no real subreddit anyone subscribes to.
  // The host alternation is a suffix match on `reddit.com`, never a substring,
  // so `notreddit.com/r/gate1757…` does not match.
  //
  // ONE SUBREDDIT FIXTURE IN THE REPOSITORY IS UNSTAMPED AND IS THEREFORE OUT OF
  // REACH, deliberately: `gate-reddit-migration.mjs` writes `r/gatesub`. It was
  // not in the measurement because it never leaks, inserting straight into Mongo
  // and deleting its own rows in a `finally`. Dropping the digit to cover it
  // would buy nothing and would put `r/gatekeeping` inside the rule, which is
  // the trade this whole module exists to refuse.
  String.raw`(?:[^/?#@]*\.)?reddit\.com/r/gate\d`,
]

/**
 * The five rules against a field that carries its scheme: `feeds.url` AND
 * `items.url`.
 *
 * ⚠ NOT named for feeds, deliberately. It was `FIXTURE_FEED_URL` until items
 * gained a predicate of their own, and a shared array with a feed's name in it
 * reads as a feed-only rule that leaked.
 */
/**
 * ⚠ **A URL CARRYING USERINFO IS NEVER A FIXTURE, whatever it looks like.**
 * `NO_USERINFO` is a negative lookahead for an `@` anywhere in the authority, and
 * every rule is built behind it. Excluding `@` from the host class is not enough
 * on its own: in `https://user.test:pw@example.com/feed.xml` the `.test` sits in
 * the USERINFO and the real host is `example.com`, so the rule matched a host that
 * was never there. Refusing the whole shape is the conservative direction, since
 * the cost of a miss is a row KEPT and the cost of a false match is a real
 * subscription DELETED with its items. No fixture in this repository uses
 * userinfo, so nothing is given up. Found by review, 2026-09-16.
 */
const NO_USERINFO = String.raw`(?![^/?#]*@)`

const FIXTURE_URL = FIXTURE_HOST_RULES.map(
  (rule) => new RegExp(String.raw`^https?:\/\/${NO_USERINFO}${rule}`, 'i'),
)

/** The same five against `canonicalUrl`, where the scheme may already have been stripped. Feeds only: an item has no such field. */
const FIXTURE_CANONICAL_URL = FIXTURE_HOST_RULES.map(
  (rule) => new RegExp(String.raw`^(?:https?:\/\/)?${NO_USERINFO}${rule}`, 'i'),
)

/** Titles the gates give their fixtures, anchored at the START so a real "Premier League Fixtures" is safe. */
const FIXTURE_FEED_TITLE = [/^(Gate |Matrix |Probe |RRRead |RRUnread |Mark-All |Sidebar |Contrast )/]

/**
 * The gates' bootstrap account, KEPT by every cleanup.
 *
 * Deleting it would break the whole suite permanently: a gate bootstraps by
 * logging in and falling back to `first-register`, and `first-register` only
 * succeeds on an empty users collection. With real users present it could never
 * succeed again.
 */
export const KEPT_ADMIN_EMAIL = 'matrix-admin@riverbed.test'

const FIXTURE_USER_EMAIL = [/@riverbed\.test$/i]
const FIXTURE_PAGE_SLUG = [/^(gate-|matrix-)/, /^privacy-\d+$/, /^draft-only-test$/]
const FIXTURE_WAITLIST_EMAIL = [/gate-/i, /@example\.com$/i, /riverbed\.test/i]

const matchesAny = (patterns, value) => typeof value === 'string' && patterns.some((p) => p.test(value))

/** Whether a feed document is a gate fixture. Takes the fields, not the document, so it is callable on anything. */
export const isFixtureFeed = ({ url, canonicalUrl, title } = {}) =>
  matchesAny(FIXTURE_URL, url) ||
  matchesAny(FIXTURE_CANONICAL_URL, canonicalUrl) ||
  matchesAny(FIXTURE_FEED_TITLE, title)

/**
 * Whether an ITEM is a gate fixture, judged on its OWN URL rather than on its feed.
 *
 * ⚠ **THIS IS A SECOND WAY IN, NOT A REPLACEMENT FOR THE PARENT LINK.** Both
 * cleanup tools reach items through `feed: { $in: feedIds }`, which is correct
 * and is still the main route: a fixture feed's items go with it whatever their
 * own URLs look like. What that route cannot do is reach an item whose parent
 * feed was never selected. Measured 2026-09-14 (riverbed#153): 47 items survived
 * a full apply run that way, and 37 of them already matched a fixture pattern by
 * their own URL. The orphaned-items sweep does not reach them either, because
 * their parent feed still exists.
 *
 * An item has `url` and no `canonicalUrl` (src/collections/Items.ts), so only the
 * scheme-carrying array applies.
 *
 * ⚠ **THE TITLE RULES ARE DELIBERATELY NOT APPLIED HERE.** A feed title is a
 * name a gate chose; an item title is an article headline off a real wire, and
 * `Gate `, `Probe ` and `Sidebar ` are all ordinary openings for one.
 */
export const isFixtureItem = ({ url } = {}) => matchesAny(FIXTURE_URL, url)

/** Whether a user is a gate fixture. The kept admin is NEVER a fixture, whatever its address looks like. */
export const isFixtureUser = (email) =>
  email !== KEPT_ADMIN_EMAIL && matchesAny(FIXTURE_USER_EMAIL, email)

/** Whether a marketing page is a gate fixture. */
export const isFixturePage = (slug) => matchesAny(FIXTURE_PAGE_SLUG, slug)

/** Whether a waitlist row is a gate fixture. */
export const isFixtureWaitlistEntry = (email) => matchesAny(FIXTURE_WAITLIST_EMAIL, email)

// The Mongo queries the purge runs, built from the very same rules above.
export const FIXTURE_FEED_QUERY = {
  $or: [
    ...FIXTURE_URL.map((url) => ({ url })),
    ...FIXTURE_CANONICAL_URL.map((canonicalUrl) => ({ canonicalUrl })),
    ...FIXTURE_FEED_TITLE.map((title) => ({ title })),
  ],
}
/** The item half, matched on the item's own URL. Built from the same array `isFixtureItem` reads. */
export const FIXTURE_ITEM_QUERY = { $or: FIXTURE_URL.map((url) => ({ url })) }
export const FIXTURE_USER_QUERY = {
  $and: [{ $or: FIXTURE_USER_EMAIL.map((email) => ({ email })) }, { email: { $ne: KEPT_ADMIN_EMAIL } }],
}
export const FIXTURE_PAGE_QUERY = { $or: FIXTURE_PAGE_SLUG.map((slug) => ({ slug })) }
export const FIXTURE_WAITLIST_QUERY = { $or: FIXTURE_WAITLIST_EMAIL.map((email) => ({ email })) }
