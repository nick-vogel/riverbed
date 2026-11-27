// Migrate existing subreddit feeds onto the canonical daily endpoint (Reddit
// rate-limits spec, AC 13).
//
// Run:  pnpm payload run scripts/migrate-reddit-canonical.ts             (dry run)
//       MIGRATE_COMMIT=1 pnpm payload run scripts/migrate-reddit-canonical.ts   (writes)
//
// ⚠ The commit switch is an ENV VAR, not a CLI flag, and that is not a style
// choice. `pnpm payload run <script> --commit` does NOT forward the flag:
// `process.argv` never sees it, so the script reports DRY RUN and writes
// nothing while looking like it ran. Caught by the gate on 2026-08-06, which is
// exactly the failure a migration must never have — a silent no-op that reads
// as success. `--commit` is still accepted for the case where argv does arrive.
//
// TypeScript, not .mjs, so it can IMPORT the same matcher the add path uses
// (`subredditOf`). A plain-JS script would have to hand-copy the matcher, and a
// hand-copied matcher drifts from the add path, which is how a migration and the
// code it migrates for end up disagreeing about what a subreddit URL is.
//
// ⚠ THIS SCRIPT NEVER MERGES. It performs no cross-document write of any kind.
// A merge would have to touch four collections behind four unique indexes:
// subscriptions ['user','feed'], items ['feed','guidHash'], item-states
// ['user','item'] and feeds.canonicalUrl. Three review rounds each found a
// further index the prose rule had not reached. At one user and a few dozen
// feeds, hand-resolving a handful of docs costs minutes, and a wrong merge costs
// a restore. Collisions are REPORTED and left completely untouched.
import config from '@payload-config'
import { getPayload } from 'payload'

import { subredditFeedUrl, subredditOf } from '../src/lib/redditCanonical'

const COMMIT = process.env.MIGRATE_COMMIT === '1' || process.argv.includes('--commit')
const SPREAD_MINUTES = 20

const payload = await getPayload({ config })

const all = await payload.find({
  collection: 'feeds',
  limit: 0,
  pagination: false,
  overrideAccess: true,
})

// The population is exactly what the add path's matcher recognizes as a
// subreddit LISTING. A /u/<name> feed, a true multireddit and a comment
// permalink are not listings, so they are never in scope and never touched.
type Candidate = {
  id: string
  url: string
  canonicalUrl: string
  subreddit: string
  target: string
  alreadyCanonical: boolean
}

const candidates: Candidate[] = []
for (const feed of all.docs) {
  const url = String(feed.url ?? '')
  const subreddit = subredditOf(url) ?? subredditOf(String(feed.canonicalUrl ?? ''))
  if (!subreddit) continue
  const target = subredditFeedUrl(subreddit)
  candidates.push({
    id: String(feed.id),
    url,
    canonicalUrl: String(feed.canonicalUrl ?? ''),
    subreddit,
    target,
    alreadyCanonical: url === target && String(feed.canonicalUrl ?? '') === target,
  })
}

payload.logger.info(
  `migrate-reddit: ${all.docs.length} feeds scanned, ${candidates.length} subreddit-shaped`,
)

// Collision detection runs over EVERY subreddit-shaped doc, including ones that
// already sit on the canonical endpoint.
//
// Scoping detection to the rewrite population would make an already-canonical
// doc invisible as a partner: its twin would look like a lone safe rewrite, and
// the rewrite would then violate the unique `canonicalUrl` index. Two docs both
// mapping to a target that NEITHER currently holds is equally a collision, not
// two safe rewrites.
const byTarget = new Map<string, Candidate[]>()
for (const c of candidates) {
  const group = byTarget.get(c.target) ?? []
  group.push(c)
  byTarget.set(c.target, group)
}

const collisions: Candidate[][] = []
const rewrites: Candidate[] = []
for (const group of byTarget.values()) {
  if (group.length > 1) {
    collisions.push(group)
    continue
  }
  // A lone doc already on the canonical endpoint needs nothing. Skipping it is
  // what makes a second run a no-op.
  if (!group[0].alreadyCanonical) rewrites.push(group[0])
}

// Subscriber counts, for the report only. Nothing is decided by them; they are
// there so Nick can see which side of a collision is the one people actually
// read before resolving it by hand.
const subscriberCount = async (feedId: string): Promise<number> => {
  const r = await payload.count({
    collection: 'subscriptions',
    where: { feed: { equals: feedId } },
    overrideAccess: true,
  })
  return r.totalDocs
}

if (collisions.length > 0) {
  payload.logger.warn(`migrate-reddit: ${collisions.length} COLLISION group(s), none modified:`)
  for (const group of collisions) {
    payload.logger.warn(`  target ${group[0].target}`)
    for (const c of group) {
      const subs = await subscriberCount(c.id)
      payload.logger.warn(
        `    id=${c.id}  subscribers=${subs}  url=${c.url}  canonicalUrl=${c.canonicalUrl}`,
      )
    }
  }
  payload.logger.warn('  Resolve these by hand. A collision is an expected outcome, not a failure.')
}

payload.logger.info(`migrate-reddit: ${rewrites.length} feed(s) safe to rewrite`)
for (const [i, c] of rewrites.entries()) {
  payload.logger.info(`  ${c.url}  ->  ${c.target}`)
  if (!COMMIT) continue
  await payload.update({
    collection: 'feeds',
    id: c.id,
    data: {
      url: c.target,
      canonicalUrl: c.target,
      // The counter is reset because every one of these feeds is failing for a
      // reason this migration fixes, and Phase 1's suppression only hides the
      // mark while `rateLimitedAt` is live.
      consecutiveFailures: 0,
      rateLimitedAt: null,
      // ⚠ Both validators MUST be cleared. They validate the OLD resource, and
      // `fetchFeed` sends them as If-None-Match / If-Modified-Since, so a stale
      // validator against the new endpoint could return a spurious 304 and leave
      // the feed empty for a full day per cycle. Measured 2026-08-06: no
      // production Reddit feed currently holds either, so this is defensive
      // rather than load-bearing today.
      etag: null,
      lastModified: null,
      // Spread the first poll so the whole migrated set does not land in one
      // cycle. The slot schedule takes over from the poll after that.
      nextDueAt: new Date(Date.now() + i * SPREAD_MINUTES * 60_000).toISOString(),
    },
    overrideAccess: true,
  })
}

if (!COMMIT) {
  payload.logger.info('migrate-reddit: DRY RUN, nothing written. Re-run with --commit.')
} else {
  payload.logger.info(`migrate-reddit: rewrote ${rewrites.length} feed(s)`)
}

// Exit 0 with a non-empty collision report on purpose. A collision is an
// expected outcome that a human resolves, not a failure of this script.
process.exit(0)
