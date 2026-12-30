import { createRequire } from 'node:module'
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

import { REPO_ROOT } from './repo-root.mjs'
// Comment lines stripped, so PROSE about a collection is never read as code. The
// two cleanup tools are dense with commentary naming the very collections they
// handle — `dots-seens` is discussed at length in a comment explaining why it is
// NOT in a list — and a scan that skips this step reads those sentences as
// declarations. SHARED with the other convention scans in this directory,
// because a detector that disagrees with its twin is the failure being caught.
import { codeOf } from './source-scan.mjs'
import {
  COLLECTIONS,
  FIXTURE_FEED_QUERY,
  FIXTURE_ITEM_QUERY,
  FIXTURE_PAGE_QUERY,
  FIXTURE_USER_QUERY,
  FIXTURE_WAITLIST_QUERY,
  KEPT_ADMIN_EMAIL,
  REASONS,
  citationResolves,
  cleanedVersionsCollections,
  collectionNameForSlug,
  collectionNames,
  crossRunCollections,
  expiringCollections,
  isFixtureFeed,
  isFixtureItem,
  isFixturePage,
  isFixtureUser,
  isFixtureWaitlistEntry,
  reasonFor,
  selfLimitingCollections,
  unclassified,
  versionsCollectionForSlug,
  versionsCollections,
} from './collection-taxonomy.mjs'

// WHY THIS FILE EXISTS.
//
// `collection-taxonomy.mjs` is a DESCRIPTION, and a description nobody checks
// drifts from the thing it describes. The two hand-maintained lists it replaces
// drifted exactly that way, silently, for months: `refresh-outcomes` was absent
// from one of them and 213 orphaned rows survived a full purge run, and
// `dots-seen` was misspelled in the other and every run reported success.
//
// So this file derives the expected collection set THREE WAYS and fails when any
// derived name is unclassified, naming the collection. It follows the
// convention-scan prior art beside it (`lane.test.mjs`, `mongo-url.test.mjs`,
// `repo-root.test.mjs`): pin the rule by reproducing the conditions, sweep this
// repository's own sources, and give every sweep an ANTI-VACUITY FLOOR so a
// detector that has quietly stopped matching fails instead of reporting a clean
// sweep over nothing.
//
// It needs no database, no browser and no new CI step: `pnpm test` already runs
// in the commit stage and already collects `scripts/**/*.test.mjs`.
//
// NOTHING HERE MAY NAME A PATH ON ONE MACHINE. `pnpm test` runs on ubuntu in CI.

// --- the three derivations ---------------------------------------------------

/** Every `.ts`, `.tsx` and `.mjs` under `dir`, recursively. */
const walk = (dir, out = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') walk(path, out)
    } else if (/\.(ts|tsx|mjs)$/.test(entry.name)) {
      out.push(path)
    }
  }
  return out
}

/**
 * The application source and the scripts directory, minus the taxonomy itself.
 *
 * The taxonomy module and this file are excluded because every name in the repo
 * is written down in them by definition: sweeping them would make the scan agree
 * with itself and discover nothing, which is the vacuity these scans exist to
 * avoid.
 */
const sweptFiles = [...walk(join(REPO_ROOT, 'src')), ...walk(join(REPO_ROOT, 'scripts'))]
  .filter((path) => !path.includes('collection-taxonomy'))
  .map((path) => ({ name: relative(REPO_ROOT, path), code: codeOf(readFileSync(path, 'utf8')) }))

/**
 * DERIVATION 1 — the Payload collections, named the way Mongo really names them.
 *
 * Read from the GENERATED `src/payload-types.ts` rather than from the config,
 * because importing the config runs `chooseDbAdapter()`, which refuses an
 * environment that names no database — and this test must run where there is no
 * database at all. The generated file is produced from the live config by
 * `pnpm generate:types`, so it carries every slug including the `payload-*`
 * internals that never appear in a collection array anyone wrote.
 */
const payloadSlugs = (() => {
  const source = readFileSync(join(REPO_ROOT, 'src', 'payload-types.ts'), 'utf8')
  const block = /export interface Config \{[\s\S]*?\n  collections: \{\n([\s\S]*?)\n  \};/.exec(source)
  if (!block) throw new Error('could not find the `collections` block in src/payload-types.ts')
  return block[1]
    .split('\n')
    .map((line) => /^\s*'?([A-Za-z0-9-]+)'?:/.exec(line))
    .filter(Boolean)
    .map((m) => m[1])
})()

const fromPayloadSlugs = payloadSlugs.map(collectionNameForSlug)

/**
 * DERIVATION 2 — every collection-name literal in the application source and in
 * the scripts directory.
 *
 * Five recognizers, because a string literal is only a collection name in a few
 * recognizable positions, and a scan that guessed more widely would classify
 * every string in the repo:
 *
 *   (a) `db.collection('name')` — the raw driver, which takes the MONGO NAME.
 *   (b) `collection: 'slug'` — the Payload Local and REST APIs, which take the
 *       SLUG. Pluralized here, because that is the name the rows actually live
 *       under and the name a cleanup has to type.
 *   (c) `'_slug_versions'` anywhere — Payload's drafts history.
 *   (d) `['name', …]` at the head of a tuple, IN THE TWO CLEANUP TOOLS ONLY.
 *       Their delete plans are arrays of `[collection, query]` pairs, so a name
 *       in that position is always a collection name and nothing else is. The
 *       recognizer is scoped to those two files because the position means
 *       nothing anywhere else, and a repo-wide sweep for it would demand a
 *       classification for every string that ever starts an array.
 *   (e) `root('slug')` in the same two files, which takes the PAYLOAD SLUG and
 *       is mapped through `collectionNameForSlug` here, because the slug
 *       `waitlist` answers the collection `waitlists`. The purge's five root
 *       names left the tuple heads when it started deriving its plan from the
 *       taxonomy; they did not leave the file, they moved into this position.
 *
 *       ⚠ WITHOUT (d) AND (e) THE SCAN HAS A HOLE THE SIZE OF THE READER SUITE,
 *       proven by mutation in each position. For (e): `root('waitlist')` changed
 *       to `root('waitlistz')` in `scripts/purge-gate-residue.mjs` left all 33
 *       tests in this file green, and that is exactly the RVBD-81 failure. The
 *       purge exits 1 at run time (here, on the taxonomy reconciliation rather
 *       than on `assertKnown`), and `pnpm gate:reader` refuses to run without
 *       its purge, so the whole suite dies. With (e) it fails at commit stage,
 *       naming `waitlistzs`, the collection the misspelled slug pluralizes to.
 *
 * `system.*` is excluded: that namespace is mongod's own (`system.profile` is
 * the profiler, which `gate-probe-index.mjs` reads to prove the probe uses its
 * index). The application does not write it and no cleanup may touch it.
 */
const CLEANUP_TOOLS = ['scripts/purge-gate-residue.mjs', 'scripts/_fixture-cleanup.mjs']

const RECOGNIZERS = [
  { id: 'driver', re: /\.collection\(\s*['"]([^'"]+)['"]/g, asMongoName: (raw) => raw },
  { id: 'payload', re: /\bcollection:\s*['"]([^'"]+)['"]/g, asMongoName: collectionNameForSlug },
  { id: 'versions', re: /['"](_[A-Za-z0-9-]+_versions)['"]/g, asMongoName: (raw) => raw },
  {
    id: 'plan',
    re: /\[\s*['"]([A-Za-z][A-Za-z0-9_-]*)['"]\s*,/g,
    asMongoName: (raw) => raw,
    onlyIn: CLEANUP_TOOLS,
  },
  {
    id: 'root',
    re: /root\(\s*['"]([^'"]+)['"]/g,
    asMongoName: collectionNameForSlug,
    onlyIn: CLEANUP_TOOLS,
  },
]

/** @type {{name: string, recognizer: string, file: string}[]} */
const literalHits = (() => {
  const hits = []
  for (const file of sweptFiles) {
    for (const { id, re, asMongoName, onlyIn } of RECOGNIZERS) {
      if (onlyIn && !onlyIn.includes(file.name)) continue
      for (const match of file.code.matchAll(re)) {
        if (match[1].startsWith('system.')) continue
        hits.push({ name: asMongoName(match[1]), recognizer: id, file: file.name })
      }
    }
  }
  return hits
})()

const hitsFrom = (recognizer) => literalHits.filter((h) => h.recognizer === recognizer)
const fromSourceLiterals = [...new Set(literalHits.map((h) => h.name))]

/**
 * DERIVATION 3 — Better Auth's identity set, which is FIXED rather than derived.
 *
 * These collections are created by the library, not by us: no slug of ours names
 * them and `db.collection('session')` appears in our source only where a cleanup
 * already knows about it. Listing them here is the third independent statement of
 * what exists, and it is what catches a Better Auth upgrade that adds a table.
 * The names come from `better-auth`'s own schema plus the passkey plugin's.
 */
const BETTER_AUTH_COLLECTIONS = ['user', 'session', 'account', 'verification', 'rateLimit', 'passkey']

const derivedNames = [...new Set([...fromPayloadSlugs, ...fromSourceLiterals, ...BETTER_AUTH_COLLECTIONS])].sort()
const derivedSet = new Set(derivedNames)

// --- the taxonomy itself -----------------------------------------------------

describe('the taxonomy', () => {
  it('gives every collection exactly one reason, from the six-value vocabulary', () => {
    for (const [name, entry] of Object.entries(COLLECTIONS)) {
      expect(REASONS, `${name} carries a reason outside the vocabulary`).toContain(entry.reason)
    }
  })

  it('gives a versions collection its parent document reason', () => {
    // A document's history is only ever as disposable as the document.
    expect(reasonFor('_items_versions')).toBe(reasonFor('items'))
    expect(reasonFor('_media_versions')).toBe('kept-on-purpose')
    expect(reasonFor('_posts_versions')).toBe('restored')
  })

  it('names a versions collection after the SLUG, not the pluralized name', () => {
    // `waitlist` is stored as `waitlists`, and its history is `_waitlist_versions`.
    // Getting this backwards is how a name that matches nothing looks correct.
    expect(versionsCollectionForSlug('waitlist')).toBe('_waitlist_versions')
    expect(collectionNames()).toContain('_waitlist_versions')
    expect(collectionNames()).not.toContain('_waitlists_versions')
  })

  it('has no opinion about a collection nobody has classified', () => {
    expect(reasonFor('a-collection-nobody-declared')).toBeUndefined()
  })
})

// --- the check that fails the build ------------------------------------------

describe('every collection this application writes is classified', () => {
  // ANTI-VACUITY FLOORS. Each derivation has produced a known-good count for
  // months; a derivation that silently stops matching would otherwise report a
  // clean sweep over nothing and this whole file would pass while checking
  // zero collections.
  it('sweeps a substantial number of files', () => {
    expect(sweptFiles.length).toBeGreaterThan(200)
  })

  it('derives the Payload collections from the generated types', () => {
    expect(payloadSlugs.length).toBeGreaterThanOrEqual(23)
    expect(fromPayloadSlugs).toContain('users')
    // The two slugs the pluralizer actually changes. If either of these regressed
    // to its slug, a cleanup would name a collection that does not exist.
    expect(fromPayloadSlugs).toContain('waitlists')
    expect(fromPayloadSlugs).toContain('payload-kvs')
  })

  it('finds collection-name literals in both the source and the scripts', () => {
    expect(fromSourceLiterals.length).toBeGreaterThan(25)
    // A floor per recognizer, not one over the union: two of the three could stop
    // matching entirely and the union would still look healthy.
    expect(hitsFrom('driver').length).toBeGreaterThan(20)
    expect(hitsFrom('payload').length).toBeGreaterThan(40)
    expect(hitsFrom('driver').some((h) => h.name === 'feedFetchClaims' && h.file.startsWith('src/'))).toBe(true)
    expect(hitsFrom('payload').some((h) => h.name === 'waitlists' && h.file.startsWith('src/'))).toBe(true)
    expect(hitsFrom('driver').some((h) => h.file.startsWith('scripts/'))).toBe(true)
  })

  it('reads the delete plans of both cleanup tools', () => {
    // SCOPE, because the name of this test is wider than what it checks. This
    // asserts one thing about the purge: no collection name reaches its plan as
    // a TUPLE HEAD any more. Its plan is built from the taxonomy, and the five
    // root names it still types are typed as SLUGS inside `root(...)`, which is
    // the `root` recognizer's business and is asserted below. Anything else the
    // purge names is covered by whichever recognizer matches that position, not
    // by this assertion, and this assertion says nothing about it.
    const planned = hitsFrom('plan')
    expect(planned.filter((h) => h.file === 'scripts/purge-gate-residue.mjs')).toEqual([])

    // `_fixture-cleanup.mjs` still names the three ROOTS of the fixture graph.
    // They are not a list: each one is written once, beside the only query that
    // resolves it, and the three queries have three different shapes. A list is
    // what rots, because a name can go missing from it in silence; a name that
    // carries its own query cannot go missing without the query going too.
    //
    // This floor is also what keeps the recognizer honest. If it ever matched
    // nothing anywhere it would be decoration, and a literal coming back into
    // either plan would go unseen, which is the hole this whole scan closes.
    const roots = planned.filter((h) => h.file === 'scripts/_fixture-cleanup.mjs').map((h) => h.name)
    expect(roots.sort()).toEqual(['feeds', 'items', 'users'])
  })

  it('reads the purge roots the taxonomy resolves, as collection names', () => {
    // THE HOLE THIS CLOSES. The purge's roots stopped being tuple heads and
    // became `root('slug')` arguments, and for a while no recognizer looked in
    // that position: `root('waitlist')` mutated to `root('waitlistz')` left
    // every test here green and broke `pnpm gate:reader` at run time instead.
    //
    // The captured value is a PAYLOAD SLUG, so it is pluralized on the way in
    // and what lands in the classification scan is the collection name the rows
    // really live under. A misspelled slug pluralizes to a name nobody has
    // classified, which is what turns 'classifies every derived collection' red
    // with the collection in the message.
    const roots = hitsFrom('root').filter((h) => h.file === 'scripts/purge-gate-residue.mjs')
    expect(roots.map((h) => h.name).sort()).toEqual(['feeds', 'items', 'marketing-pages', 'users', 'waitlists'])
    // The pluralizing one, called out because it is the whole reason the slug is
    // mapped rather than taken literally: `waitlist` answers `waitlists`.
    expect(roots.map((h) => h.name)).not.toContain('waitlist')
    // Anti-vacuity for the union: each of these names must also be a name the
    // classification scan is actually holding to account.
    for (const { name } of roots) expect(fromSourceLiterals, `${name} never reached the scan`).toContain(name)
  })

  it('finds no hand-typed versions collection name, which is the point', () => {
    // The third recognizer matches NOTHING today, and that is the delivered
    // state rather than a broken detector: both cleanup tools used to type
    // `_items_versions` and friends as literals, and they now derive every one of
    // them from the parent's slug, which is why `_saves_versions` can no longer
    // be the one somebody forgets. The recognizer stays as the trap for a literal
    // coming back — it would be checked for classification like any other name —
    // and this assertion is what stops it from quietly becoming decoration.
    expect(hitsFrom('versions').map((h) => `${h.file}: ${h.name}`)).toEqual([])
  })

  it('reads code and not comments', () => {
    // `purge-gate-residue.mjs` explains at length why `dots-seens` is absent from
    // one of its lists, naming several collections inside that comment. A scan
    // that read comments would attribute those names to the file as declarations
    // and would never notice a name that lives ONLY in prose.
    const withComments = readFileSync(join(REPO_ROOT, 'scripts', 'purge-gate-residue.mjs'), 'utf8')
    expect(withComments).toMatch(/\/\/.*dots-seen/)
    expect(codeOf(withComments)).not.toMatch(/\/\/.*dots-seen/)
  })

  // THE CHECK ITSELF. Proven by being MADE TO FAIL: a name added to any one of
  // the three derivations turns this red and the message names the collection.
  it('classifies every derived collection, and names any it does not', () => {
    const missing = unclassified(derivedNames)
    expect(
      missing,
      missing.length
        ? `Unclassified collection(s): ${missing.join(', ')}.\n` +
          'Every collection this application writes needs exactly one reason in ' +
          'scripts/lib/collection-taxonomy.mjs. The six reasons are: ' +
          `${REASONS.join(', ')}.`
        : '',
    ).toEqual([])
  })

  it('classifies nothing that no derivation found', () => {
    // The mirror of the check above, and it catches the opposite drift: an entry
    // kept for a collection that no longer exists reads as coverage while
    // covering nothing.
    //
    // ⚠ THIS IS NOT COSMETIC, and it replaces `scripts/purge-gate-residue.test.mjs`,
    // which parsed the purge's plan out of its own source text to check the same
    // property one tool at a time. RVBD-81 removed the `dots-seen` collection and
    // left `dots-seens` in that plan; `assertKnown` then exited 1, and because
    // `pnpm gate:reader` refuses to run without its purge, the WHOLE reader suite
    // died on every database created after that point, blaming a pluralization
    // typo. Checking it here checks it for every tool at once, at the source.
    const orphaned = Object.entries(COLLECTIONS)
      .filter(([name, entry]) => !entry.legacy && !derivedSet.has(name))
      .map(([name]) => name)
    expect(orphaned).toEqual([])
  })

  it('uses the legacy escape hatch exactly once, and for a collection that is really gone', () => {
    // The positive control for the check above: without a live subject, "no
    // orphans" is a sentence about an empty set. `dots-seens` IS an entry no
    // derivation finds, so the exemption is load-bearing, and the assertion that
    // it is the only one is what keeps the hatch from becoming the habit.
    const legacy = Object.entries(COLLECTIONS)
      .filter(([, entry]) => entry.legacy)
      .map(([name]) => name)
    expect(legacy).toEqual(['dots-seens'])
    expect(derivedSet.has('dots-seens')).toBe(false)
  })
})

// --- the pluralization rule, pinned against mongoose's own -------------------

describe('the slug to collection-name rule', () => {
  /**
   * Mongoose's real pluralizer, resolved through the adapter that owns it.
   *
   * `mongoose` is not a direct dependency of this repo — it arrives under
   * `@payloadcms/db-mongodb`, which is where `autoPluralization` is decided. So
   * it is required from the adapter's own realpath rather than from here, which
   * is the resolution pnpm's layout actually supports.
   */
  const mongoosePluralize = (() => {
    const adapterDir = realpathSync(join(REPO_ROOT, 'node_modules', '@payloadcms', 'db-mongodb'))
    const require = createRequire(join(adapterDir, 'index.js'))
    return require('mongoose').pluralize()
  })()

  it('agrees with mongoose for every slug in the config', () => {
    // NOT a reimplementation checked against a handful of examples: every slug
    // the live config declares is run through both. A future slug that the local
    // rule gets wrong fails HERE, where the message says which one, instead of in
    // a cleanup that deletes from a collection name that matches nothing.
    for (const slug of payloadSlugs) {
      expect(collectionNameForSlug(slug), `slug ${slug}`).toBe(mongoosePluralize(slug))
    }
  })

  it('agrees with mongoose for the collections this repo has retired', () => {
    // `dots-seen` is the one that got away: the singular slug matched nothing and
    // a full purge run reported success while 509 rows sat untouched.
    expect(collectionNameForSlug('dots-seen')).toBe(mongoosePluralize('dots-seen'))
    expect(collectionNameForSlug('dots-seen')).toBe('dots-seens')
  })

  it('leaves an uncountable slug alone', () => {
    expect(collectionNameForSlug('media')).toBe('media')
  })
})

// --- the classifications that carry an obligation ----------------------------

describe('a self-limiting classification carries a citation that resolves', () => {
  it('cites a module and a window for each one', () => {
    const cited = selfLimitingCollections()
    // Anti-vacuity: the vocabulary exists because two collections needed it.
    expect(cited.map((c) => c.name)).toEqual(['rateLimit', 'verification'])
    for (const { name, module, window } of cited) {
      expect(module, `${name} names no module`).toBeTruthy()
      expect(window, `${name} names no window`).toBeTruthy()
    }
  })

  it('resolves every cited module to a real file', () => {
    // THE POINT OF THE CITATION. Neither of these collections has a TTL index and
    // neither is ours to add one to, so the only evidence that the rows are
    // bounded is Better Auth's own code. A dependency upgrade that moves or
    // removes the file fails here, which is the re-check the citation buys.
    for (const { name, module } of selfLimitingCollections()) {
      expect(citationResolves(module), `${name} cites ${module}, which does not resolve`).toBe(true)
    }
  })
})

describe('an expires classification names its field and its author', () => {
  it('names the expiry field and a module that creates the index', () => {
    const expiring = expiringCollections()
    expect(expiring.map((c) => c.name)).toEqual([
      'authOtpCounters',
      'feedFetchClaims',
      'manualRefreshLimits',
      'waitlistLimits',
    ])
    for (const { name, expiryField, createdBy } of expiring) {
      expect(expiryField, `${name} names no expiry field`).toBeTruthy()
      expect(existsSync(join(REPO_ROOT, createdBy)), `${name} cites ${createdBy}`).toBe(true)
      // The claim is that THAT module builds the TTL index on THAT field.
      const source = codeOf(readFileSync(join(REPO_ROOT, createdBy), 'utf8'))
      expect(source, `${name}: ${createdBy} builds no TTL index`).toContain('expireAfterSeconds')
      expect(source, `${name}: ${createdBy} does not index ${expiryField}`).toContain(expiryField)
    }
  })
})

describe('the cleaned versions sweep', () => {
  // THE SET A TOOL MAY DELETE BY THE ID OF A PARENT IT IS ALSO DELETING, pinned
  // by value for the same reason the cross-run sweep is: this is a delete list,
  // and a history joining or leaving it has to be a deliberate edit here too.
  // `_fixture-cleanup.mjs` reads it, and it used to compute the filter itself.
  it('is exactly the histories whose parent document is cleaned', () => {
    expect(cleanedVersionsCollections().map((c) => c.name).sort()).toEqual([
      '_api-tokens_versions',
      '_capture-templates_versions',
      '_dots-seen_versions',
      '_feed-adds_versions',
      '_feeds_versions',
      '_folders_versions',
      '_item-states_versions',
      '_items_versions',
      '_marketing-pages_versions',
      '_opml-imports_versions',
      '_refresh-outcomes_versions',
      '_saves_versions',
      '_subscriptions_versions',
      '_users_versions',
      '_waitlist_versions',
    ])
  })

  // THE HALF THE FILTER EXISTS FOR. A version row inherits its parent's reason,
  // so a sweep keyed on parent ids with no filter would delete the history of a
  // document a cleanup is told not to touch. Each one is asserted to be NOT
  // `cleaned` first, so a reclassification cannot leave this passing over a
  // collection it no longer proves anything about.
  it('holds out every history beside a parent a cleanup must not touch', () => {
    const names = cleanedVersionsCollections().map((c) => c.name)
    for (const [history, parent] of [
      ['_media_versions', 'media'],
      ['_posts_versions', 'posts'],
      ['_domains_versions', 'domains'],
      ['_poll-outcomes_versions', 'poll-outcomes'],
    ]) {
      expect(reasonFor(parent), `${parent} is cleaned now, so this proves nothing`).not.toBe('cleaned')
      expect(names, `${history} is in the sweep, and its parent is ${reasonFor(parent)}`).not.toContain(history)
    }
  })

  it('carries the parent each row keys on, and changes nothing else about the entry', () => {
    // The sweep deletes by `{ parent: { $in: ids } }`, so the parent name is the
    // half of the entry a caller cannot do without. Filtering is all this
    // derivation does: every entry it returns is the one `versionsCollections()`
    // already had.
    const all = versionsCollections()
    for (const entry of cleanedVersionsCollections()) {
      expect(all, `${entry.name} is not an entry versionsCollections() returned`).toContainEqual(entry)
      expect(entry.parent, `${entry.name} names no parent`).toBeTruthy()
      expect(reasonFor(entry.parent)).toBe('cleaned')
    }
  })
})

describe('the cross-run sweep', () => {
  // THE WHOLE SET, PINNED. This is the one list in the taxonomy that authorises
  // deleting rows nobody identified, so it is asserted by value rather than by
  // shape: a collection gaining `crossRun` has to be a deliberate edit to this
  // test as well, and a collection LOSING it cannot go unnoticed either.
  it('empties exactly the four cross-run collections and their histories', () => {
    expect(crossRunCollections().map((c) => c.name).sort()).toEqual([
      '_domains_versions',
      '_poll-outcomes_versions',
      'domains',
      'payload-jobs',
      'poll-outcomes',
      'waitlistLimits',
    ])
  })

  it('takes a version history along with its parent, never on its own', () => {
    // A history is only ever as disposable as the document, so a `crossRun`
    // history whose parent is not swept would be a history sweep with no
    // document sweep behind it.
    const names = new Set(crossRunCollections().map((c) => c.name))
    for (const { name, parent } of crossRunCollections()) {
      if (!parent) continue
      expect(names, `${name} is swept but its parent ${parent} is not`).toContain(parent)
    }
  })

  it('makes every sweep entry state why no narrower query exists', () => {
    // The flag authorises an unmatched delete. The note is the evidence, and a
    // silent entry would be a delete with no argument behind it.
    for (const { name, note } of crossRunCollections()) {
      expect(note, `${name} is emptied entirely with no reason recorded`).toBeTruthy()
      expect(note.length, `${name}'s reason is too short to be one`).toBeGreaterThan(40)
    }
  })

  it('leaves the hazard collections that are NOT cross-run traps alone', () => {
    // `crossRun` is orthogonal to the reason, and this is the half that proves
    // it: these three are `hazard` too, and sweeping them would mean Payload's
    // own key-value store, the admin document locks and every admin UI
    // preference were emptied on every gate run.
    const names = new Set(crossRunCollections().map((c) => c.name))
    for (const coll of ['payload-kvs', 'payload-locked-documents', 'payload-preferences']) {
      expect(reasonFor(coll), `${coll} is no longer a hazard, so this test proves nothing`).toBe('hazard')
      expect(names).not.toContain(coll)
    }
  })

  it('keeps waitlistLimits classified `expires`, so its TTL index is still asserted', () => {
    // The flag deliberately did NOT become a seventh reason. Folding it into one
    // would have taken this collection out of `expiringCollections()`, and
    // `check-indexes.mjs` would have stopped checking that its TTL index exists.
    expect(reasonFor('waitlistLimits')).toBe('expires')
    expect(expiringCollections().map((c) => c.name)).toContain('waitlistLimits')
    expect(crossRunCollections().map((c) => c.name)).toContain('waitlistLimits')
  })
})

// --- the fixture predicates --------------------------------------------------

// EVERY REAL FEED THE GATES SUBSCRIBE TO. These are live hosts, fetched for real
// during a gate run, and their rows sit in the dev database beside the fixtures.
// A predicate that matched one of them would take the feed, its items and every
// save a user made on them, on a `--apply` run. So they are the negative cases,
// and they are listed rather than sampled.
const REAL_FEEDS = [
  { url: 'https://xkcd.com/atom.xml', canonicalUrl: 'xkcd.com/atom.xml', title: 'xkcd.com' },
  {
    url: 'https://feeds.arstechnica.com/arstechnica/index',
    canonicalUrl: 'feeds.arstechnica.com/arstechnica/index',
    title: 'Ars Technica',
  },
  {
    url: 'https://feeds.arstechnica.com/arstechnica/technology-lab',
    canonicalUrl: 'feeds.arstechnica.com/arstechnica/technology-lab',
    title: 'Ars Technica Technology Lab',
  },
  { url: 'https://daringfireball.net', canonicalUrl: 'daringfireball.net', title: 'Daring Fireball' },
  {
    url: 'https://daringfireball.net/feeds/main',
    canonicalUrl: 'daringfireball.net/feeds/main',
    title: 'Daring Fireball',
  },
  { url: 'https://www.theverge.com/rss/index.xml', canonicalUrl: 'www.theverge.com/rss/index.xml', title: 'The Verge' },
  {
    url: 'https://stackoverflow.com/feeds/tag/typescript',
    canonicalUrl: 'stackoverflow.com/feeds/tag/typescript',
    title: 'TypeScript questions',
  },
  { url: 'https://www.reddit.com/r/rust/.rss', canonicalUrl: 'www.reddit.com/r/rust/.rss', title: 'r/rust' },
  {
    url: 'https://www.reddit.com/r/technology/top/.rss?t=week',
    canonicalUrl: 'www.reddit.com/r/technology/top/.rss?t=week',
    title: 'r/technology',
  },
  // `gate-opml.mjs` imports this one from an OPML fixture, so the outline is a
  // fixture and the SUBSCRIPTION is real: a live host, fetched for real. It was
  // absent from this list until the loopback and subreddit rules were written
  // (riverbed#153), which is the moment every real host had to be enumerated
  // rather than sampled. `http`, not `https`, deliberately: that is the URL the
  // OPML carries, and a rule written against `https` alone would miss it.
  {
    url: 'http://blog.hubspot.com/CMS/UI/Modules/BizBlogger/rss.aspx?tabid=6307&moduleid=8441&maxcount=25',
    canonicalUrl: 'blog.hubspot.com/CMS/UI/Modules/BizBlogger/rss.aspx?tabid=6307&moduleid=8441&maxcount=25',
    title: 'HubSpot Blog',
  },
  // `gate-feeds-add.mjs` stamps the FRAGMENT of a real feed URL so a second run
  // is not a duplicate add. The host is real and the row is a real subscription.
  {
    url: 'https://xkcd.com/atom.xml#cold-1757900000000',
    canonicalUrl: 'xkcd.com/atom.xml',
    title: 'xkcd.com',
  },
]

// EVERY REAL ARTICLE SHAPE THAT CARRIES A FIXTURE MARKER AS A SUBSTRING. The
// widening in riverbed#153 added two rules whose markers are ordinary English
// (`gate`) and an ordinary address (`127.0.0.1`), so the substring collision is
// not hypothetical: `r/gatekeeping` is a real subreddit with thousands of
// subscribers, and an article about loopback addressing quotes `127.0.0.1` in
// its slug. Both rules are anchored at the host or at the `/r/` path segment,
// and these are what proves the anchoring rather than the intention.
const REAL_ARTICLES = [
  'https://www.reddit.com/r/gatekeeping/comments/abc123/some_slug/',
  'https://www.reddit.com/r/rust/comments/abc123/gate1757900000000/',
  'https://www.reddit.com/r/news/comments/abc123/watergate_at_fifty/',
  'https://notreddit.com/r/gate1757900000000/top/.rss?t=day',
  'https://example.com/blog/127.0.0.1-is-not-your-friend',
  'https://example.com/localhost/setup',
  'https://localhost-tools.example.com/feed.xml',
  // REAL ARTICLE HOSTS THE GATES WRITE AS AN ITEM `url`, which `isFixtureItem`
  // put in deletion scope for the first time. A feed is the only thing the old
  // rules could reach, so "every real feed the gates subscribe to" used to be
  // the whole negative-case obligation; the item rule widens it to every real
  // host a gate ever writes onto an item.
  //
  // `gate-extraction.mjs:93,94,137` and `gate-sheet-swipe.mjs:97,152`.
  'https://en.wikipedia.org/wiki/RSS',
  'https://en.wikipedia.org/wiki/List_of_Latin_phrases_(full)',
  'https://www.bloomberg.com/news/articles/2023-01-01/test-article',
  'https://preview.redd.it/generated_by_module/session_file/310519663578024149/XCloQMPbpTwkINFO.png',
]

describe('the fixture feed predicate', () => {
  it('matches the gate fixture hosts', () => {
    expect(isFixtureFeed({ url: 'https://gate-thing-1234.invalid/feed.xml' })).toBe(true)
    expect(isFixtureFeed({ url: 'https://gate-manage.example/feed' })).toBe(true)
    expect(isFixtureFeed({ url: 'https://app.riverbed.test/feed.xml' })).toBe(true)
    expect(isFixtureFeed({ canonicalUrl: 'fixture-4711.invalid/feed.xml' })).toBe(true)
    expect(isFixtureFeed({ title: 'Matrix Feed 12' })).toBe(true)
  })

  it('never matches a real feed the gates subscribe to', () => {
    for (const feed of REAL_FEEDS) {
      expect(isFixtureFeed(feed), `${feed.url} must never be treated as a fixture`).toBe(false)
    }
  })

  it('stays anchored to the host, which is the bug that was already found once', () => {
    // The earlier `{ url: /gate-|riverbed\.test/i }` matched ANYWHERE in the URL.
    // Both of these are plausible real feeds and both would have been deleted
    // with their items and the user's saves on them.
    expect(isFixtureFeed({ url: 'https://example.com/tag/watergate-papers/feed' })).toBe(false)
    expect(isFixtureFeed({ url: 'https://stargate-ai.com/feed' })).toBe(false)
    expect(isFixtureFeed({ url: 'https://example.com/about/riverbed.test/feed' })).toBe(false)
  })

  it('matches a fixture feed served from a gate loopback server', () => {
    // MEASURED 2026-09-14: five gates stand up their own `http.createServer` on
    // `127.0.0.1` and subscribe to it. Making those fixtures conform to the
    // `.invalid` rule instead is not available, because a fixture server has to
    // serve on loopback to be fetched at all.
    expect(isFixtureFeed({ url: 'http://127.0.0.1:39284/atom.xml' })).toBe(true)
    expect(isFixtureFeed({ url: 'http://127.0.0.1:39291/fixtures/large-a.xml' })).toBe(true)
    expect(isFixtureFeed({ url: 'http://localhost:39286/atom-1757900000000.xml' })).toBe(true)
    expect(isFixtureFeed({ url: 'http://[::1]:39285/atom.xml' })).toBe(true)
    expect(isFixtureFeed({ canonicalUrl: '127.0.0.1:39282/atom.xml' })).toBe(true)
  })

  it('matches a fixture feed on any reserved `.test` host', () => {
    // MEASURED 2026-09-16 against the MAIN DEVELOPMENT DATABASE (riverbed#155):
    // 55 fixture feeds on six `.test` hosts, carrying 2,045 items, were all
    // reported as kept on purpose by the rule that named `riverbed.test` alone.
    // Seven gates mint these hosts today, so the shape is current.
    expect(isFixtureFeed({ url: 'https://dot.test/1785366096440.xml' })).toBe(true)
    expect(isFixtureFeed({ url: 'https://refread.test/1785531974116-7.xml' })).toBe(true)
    expect(isFixtureFeed({ url: 'https://probe.test/1785352747660-other.xml' })).toBe(true)
    expect(isFixtureFeed({ url: 'https://cascade.test/1785352747660/label' })).toBe(true)
    expect(isFixtureFeed({ url: 'https://sf.test/a.xml' })).toBe(true)
    expect(isFixtureFeed({ canonicalUrl: 'clock.test/1785352700745.xml' })).toBe(true)
  })

  it('keeps the `.test` rule anchored at the host, so a real host merely containing it is safe', () => {
    // `.test` is reserved as a TLD, and only as a TLD. A real host can carry the
    // same four letters inside it, and the terminator is what separates the two.
    expect(isFixtureFeed({ url: 'https://blog.test.example.com/feed.xml' })).toBe(false)
    expect(isFixtureFeed({ url: 'https://latest.example.com/feed.xml' })).toBe(false)
    expect(isFixtureFeed({ url: 'https://example.com/test/feed.xml' })).toBe(false)
    expect(isFixtureFeed({ canonicalUrl: 'latest.example.com/feed.xml' })).toBe(false)
  })

  it('reads a query string and userinfo as NOT part of the host', () => {
    // FOUND BY REVIEW, 2026-09-16, on the `.test` widening. `[^/]*` stops at the
    // first slash and at nothing else, so it swallowed a query string and
    // userinfo and called them the host. Both of these were TRUE before the fix,
    // and both name a real host that would have been deleted with its items.
    expect(isFixtureFeed({ url: 'https://example.com?q=my.test' })).toBe(false)
    expect(isFixtureFeed({ url: 'https://example.com#anchor.invalid' })).toBe(false)
    expect(isFixtureFeed({ url: 'https://user.test:pw@example.com/feed.xml' })).toBe(false)
    expect(isFixtureFeed({ url: 'https://gate-user@example.com/feed.xml' })).toBe(false)
    expect(isFixtureFeed({ url: 'https://evil.example?x=a.reddit.com/r/gate1757900000000' })).toBe(false)
    expect(isFixtureFeed({ canonicalUrl: 'user.test:pw@example.com/feed.xml' })).toBe(false)
    expect(isFixtureItem({ url: 'https://example.com/post?ref=tracker.test' })).toBe(false)
  })

  it('matches a stamped subreddit fixture on the real reddit host', () => {
    // MEASURED 2026-09-14: six fixtures at `www.reddit.com/r/gate<stamp>…`. The
    // host is real and only the PATH carries the mark, so host anchoring alone
    // misses them. A subreddit fixture has to look like a subreddit URL to
    // exercise the canonicalization path at all.
    expect(isFixtureFeed({ url: 'https://www.reddit.com/r/gate1757900000000a/top/.rss?t=day' })).toBe(true)
    expect(isFixtureFeed({ url: 'https://www.reddit.com/r/gate1757900000000sub/top/.rss?t=day' })).toBe(true)
    expect(isFixtureFeed({ url: 'https://reddit.com/r/gate1757900000000rb/top/.rss?t=day' })).toBe(true)
    expect(isFixtureFeed({ canonicalUrl: 'www.reddit.com/r/gate1757900000000s/top/.rss?t=day' })).toBe(true)
  })

  it('never matches a real article whose URL merely contains a fixture marker', () => {
    for (const url of REAL_ARTICLES) {
      expect(isFixtureFeed({ url }), `${url} must never be treated as a fixture`).toBe(false)
    }
  })

  it('requires the subreddit fixture stamp, so a real subreddit named gate-something is safe', () => {
    // `r/gatekeeping` and `r/gatesofolympus` are real subreddits. Every gate
    // fixture is `gate` immediately followed by `Date.now()`, so the DIGIT is
    // what separates a fixture from a real subscription, and it is required.
    expect(isFixtureFeed({ url: 'https://www.reddit.com/r/gatekeeping/top/.rss?t=day' })).toBe(false)
    expect(isFixtureFeed({ url: 'https://www.reddit.com/r/gatesofolympus/.rss' })).toBe(false)
  })

  it('stays anchored to the start of the title', () => {
    // `{ title: /fixture/i }` matched any real feed titled "Premier League Fixtures".
    expect(isFixtureFeed({ title: 'Premier League Fixtures' })).toBe(false)
    expect(isFixtureFeed({ title: 'The Sidebar Podcast' })).toBe(false)
  })

  it('has an opinion about nothing when given nothing', () => {
    expect(isFixtureFeed({})).toBe(false)
    expect(isFixtureFeed()).toBe(false)
  })
})

describe('the fixture item predicate', () => {
  // WHY AN ITEM NEEDS ITS OWN PREDICATE. Both cleanup tools reach items ONLY
  // through `feed: { $in: feedIds }`, so an item whose parent feed was not
  // selected survives however fixture-shaped its own URL is. Measured
  // 2026-09-14: 37 of the 47 leaked items already matched a fixture pattern by
  // their own URL. The orphaned-items sweep does not catch them either, because
  // the parent feed still exists.
  //
  // An item has `url` and no `canonicalUrl` (src/collections/Items.ts), and its
  // TITLE is an article headline rather than a fixture name, so the title rules
  // are deliberately NOT applied here.
  it('matches an item on a fixture host, whatever its feed is', () => {
    expect(isFixtureItem({ url: 'https://example.invalid/post/1' })).toBe(true)
    expect(isFixtureItem({ url: 'https://gate-thing-1234.invalid/post/1' })).toBe(true)
    expect(isFixtureItem({ url: 'https://app.riverbed.test/post/1' })).toBe(true)
    expect(isFixtureItem({ url: 'http://127.0.0.1:39284/post/1' })).toBe(true)
    expect(isFixtureItem({ url: 'https://www.reddit.com/r/gate1757900000000sub/comments/abc/slug/' })).toBe(true)
    expect(isFixtureItem({ url: 'https://refread.test/1785531974116/7' })).toBe(true)
    expect(isFixtureItem({ url: 'https://latest.example.com/2026/09/an-article' })).toBe(false)
  })

  it('never matches a real article', () => {
    for (const feed of REAL_FEEDS) {
      expect(isFixtureItem({ url: feed.url }), `${feed.url} is a real subscription`).toBe(false)
    }
    for (const url of REAL_ARTICLES) {
      expect(isFixtureItem({ url }), `${url} must never be treated as a fixture`).toBe(false)
    }
    expect(isFixtureItem({ url: 'https://daringfireball.net/2026/09/linked/item' })).toBe(false)
  })

  it('never reads an article headline as a fixture title', () => {
    // `Gate `, `Sidebar ` and `Probe ` are ordinary openings for a headline, and
    // an item carries a headline rather than a name a gate chose.
    //
    // ⚠ EACH CASE IS PAIRED WITH `isFixtureFeed` ON THE SAME FIELDS, and that
    // pairing is what stops this test being vacuous. `isFixtureItem` destructures
    // `url` alone, so asserting `false` on a title it never reads would pass
    // however the title rules were written. The feed predicate answering TRUE on
    // the identical input is the proof that a live rule is being withheld.
    for (const title of ['Gate Repairs Begin', 'Sidebar Redesign Lands', 'Probe Reaches Orbit']) {
      const fields = { url: 'https://daringfireball.net/2026/09/linked/item', title }
      expect(isFixtureFeed(fields), `${title} matches a feed title rule, so this case is live`).toBe(true)
      expect(isFixtureItem(fields), `${title} is an article headline, not a fixture name`).toBe(false)
    }
  })

  it('has an opinion about nothing when given nothing', () => {
    expect(isFixtureItem({})).toBe(false)
    expect(isFixtureItem()).toBe(false)
  })
})

describe('the fixture user predicate', () => {
  it('matches a gate account', () => {
    expect(isFixtureUser('gate-thing-1234@riverbed.test')).toBe(true)
    expect(isFixtureUser('MATRIX-B@RIVERBED.TEST')).toBe(true)
  })

  it('never matches the bootstrap admin', () => {
    // Deleting it would break the whole suite permanently: `first-register` only
    // succeeds on an empty users collection.
    expect(isFixtureUser(KEPT_ADMIN_EMAIL)).toBe(false)
  })

  it('never matches a real address', () => {
    expect(isFixtureUser('reader@example.org')).toBe(false)
    expect(isFixtureUser('someone@riverbed.test.example.com')).toBe(false)
  })
})

describe('the fixture page and waitlist predicates', () => {
  it('matches the slugs the gates create', () => {
    expect(isFixturePage('gate-pages-1234')).toBe(true)
    expect(isFixturePage('matrix-page')).toBe(true)
    expect(isFixturePage('privacy-1755000000000')).toBe(true)
    expect(isFixturePage('draft-only-test')).toBe(true)
  })

  it('never matches the real marketing pages', () => {
    for (const slug of ['home', 'features', 'privacy', 'terms', 'blog']) {
      expect(isFixturePage(slug), `${slug} is real marketing copy`).toBe(false)
    }
  })

  it('matches a gate waitlist signup and not a real one', () => {
    expect(isFixtureWaitlistEntry('gate-waitlist-1@nowhere.net')).toBe(true)
    expect(isFixtureWaitlistEntry('someone@example.com')).toBe(true)
    expect(isFixtureWaitlistEntry('a@riverbed.test')).toBe(true)
    expect(isFixtureWaitlistEntry('reader@example.org')).toBe(false)
  })

  it('never matches a real address that only contains a fixture word', () => {
    for (const email of ['watergate-fan@gmail.com', 'southgate-books@proton.me', 'a@riverbed.testing.com']) {
      expect(isFixtureWaitlistEntry(email), email).toBe(false)
    }
  })
})

describe('the Mongo queries are built from the same rules as the predicates', () => {
  // A query and a function that claim the same rule are two chances to be wrong.
  // These assert they are built from one declaration, by running the query's own
  // regexes over the cases the predicates were just held to.
  const anyMatches = (query, field, value) =>
    query.$or.some((clause) => clause[field] instanceof RegExp && clause[field].test(value))

  it('carries the anchored feed patterns into the query', () => {
    expect(anyMatches(FIXTURE_FEED_QUERY, 'url', 'https://gate-x.invalid/feed')).toBe(true)
    expect(anyMatches(FIXTURE_FEED_QUERY, 'url', 'https://stargate-ai.com/feed')).toBe(false)
    expect(anyMatches(FIXTURE_FEED_QUERY, 'title', 'Premier League Fixtures')).toBe(false)
  })

  it('carries the two widened feed patterns into the query', () => {
    // The purge deletes by this query and the unit tests above exercise the
    // predicate, so a rule present in one and absent from the other is a widening
    // that half the codebase never got.
    expect(anyMatches(FIXTURE_FEED_QUERY, 'url', 'http://127.0.0.1:39284/atom.xml')).toBe(true)
    expect(anyMatches(FIXTURE_FEED_QUERY, 'url', 'https://www.reddit.com/r/gate1757900000000a/top/.rss?t=day')).toBe(
      true,
    )
    expect(anyMatches(FIXTURE_FEED_QUERY, 'url', 'https://www.reddit.com/r/rust/.rss')).toBe(false)
    expect(anyMatches(FIXTURE_FEED_QUERY, 'url', 'https://example.com/blog/127.0.0.1-is-not-your-friend')).toBe(false)
  })

  it('carries the item patterns into the item query', () => {
    expect(anyMatches(FIXTURE_ITEM_QUERY, 'url', 'https://example.invalid/post/1')).toBe(true)
    expect(anyMatches(FIXTURE_ITEM_QUERY, 'url', 'http://127.0.0.1:39284/post/1')).toBe(true)
    expect(anyMatches(FIXTURE_ITEM_QUERY, 'url', 'https://daringfireball.net/2026/09/linked/item')).toBe(false)
    expect(anyMatches(FIXTURE_ITEM_QUERY, 'url', 'https://www.reddit.com/r/gatekeeping/comments/a/b/')).toBe(false)
  })

  it('keeps the bootstrap admin out of the user query', () => {
    expect(FIXTURE_USER_QUERY.$and).toContainEqual({ email: { $ne: KEPT_ADMIN_EMAIL } })
  })

  it('carries the page and waitlist patterns into their queries', () => {
    expect(anyMatches(FIXTURE_PAGE_QUERY, 'slug', 'gate-pages-1')).toBe(true)
    expect(anyMatches(FIXTURE_PAGE_QUERY, 'slug', 'home')).toBe(false)
    expect(anyMatches(FIXTURE_WAITLIST_QUERY, 'email', 'someone@example.com')).toBe(true)
    expect(anyMatches(FIXTURE_WAITLIST_QUERY, 'email', 'reader@example.org')).toBe(false)
  })
})
