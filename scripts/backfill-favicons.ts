// One-shot favicon backfill: resolve favicons for every SUBSCRIBED feed that
// never got a domain linked. Bulk OPML import resolves favicons inline, but the
// icon fetch is best-effort and often fails under the load of importing dozens
// of feeds at once, so many feeds end up rendering the RSS fallback. This walks
// the domain-less feeds one batch at a time (well outside bulk-import load, so
// the fetch that failed then usually succeeds now) and links each resolved
// domain. Idempotent: a feed that already has a domain is never touched, and a
// site that genuinely has no favicon is attempted once and left domain-less.
//
// Run:  pnpm payload run scripts/backfill-favicons.ts
// The poll cycle also self-heals a bounded number of these per run; this is the
// catch-up pass for an existing backlog.
import config from '@payload-config'
import { getPayload } from 'payload'

import { resolveFeedFavicon } from '../src/lib/faviconResolver'

const BATCH = 10

const payload = await getPayload({ config })

const subs = await payload.find({
  collection: 'subscriptions',
  limit: 0,
  pagination: false,
  depth: 0,
  select: { feed: true },
  overrideAccess: true,
})
const subscribedIds = [
  ...new Set(subs.docs.map((d) => String(typeof d.feed === 'object' && d.feed ? d.feed.id : d.feed))),
]
payload.logger.info(`backfill: ${subscribedIds.length} subscribed feeds`)

// `tried` excludes feeds we've already attempted this run, so a feed that stays
// domain-less (no icon at source) can't loop forever.
const tried = new Set<string>()
let processed = 0
for (;;) {
  const batch = await payload.find({
    collection: 'feeds',
    where: {
      and: [
        { id: { in: subscribedIds } },
        { domain: { exists: false } },
        ...(tried.size ? [{ id: { not_in: [...tried] } }] : []),
      ],
    },
    limit: BATCH,
    pagination: false,
    overrideAccess: true,
  })
  if (batch.docs.length === 0) break
  await Promise.all(
    batch.docs.map(async (feed) => {
      tried.add(String(feed.id))
      // 'background' because this is a bulk ops sweep, not a user waiting on an
      // add. The Reddit rate-limit work made `scope` required precisely so a
      // caller like this cannot inherit an interactive budget by omission.
      await resolveFeedFavicon(payload, feed, 'background')
    }),
  )
  processed += batch.docs.length
  payload.logger.info(`backfill: attempted ${processed}…`)
}

const stillMissing = await payload.find({
  collection: 'feeds',
  where: { and: [{ id: { in: subscribedIds } }, { domain: { exists: false } }] },
  limit: 0,
  pagination: false,
  overrideAccess: true,
})
payload.logger.info(
  `backfill: done. attempted ${processed}, resolved ${processed - stillMissing.totalDocs}, ` +
    `${stillMissing.totalDocs} still without a favicon (no icon at source).`,
)
process.exit(0)
