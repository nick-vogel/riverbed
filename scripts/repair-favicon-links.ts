// Unlink every feed that shows the icon of its shared host instead of its own
// (riverbed#56). Icons used to be stored once per registrable domain, so every blog
// on github.io, substack.com and the like was linked to whichever icon came first.
// The resolver now keeps them apart, but it never looks again at a feed that already
// has an icon, so those links stay wrong until they are removed.
//
// Run:  MONGODB_URL=... pnpm payload run scripts/repair-favicon-links.ts           (lists, writes nothing)
//       MONGODB_URL=... pnpm payload run scripts/repair-favicon-links.ts --apply   (writes)
//
// Run it AFTER the new resolver is deployed: the old one would link the same feeds to
// the same icon again. It only clears `domain` and `faviconTriedAt` on the feeds it
// lists, which puts them first in line for the poll's favicon backfill. The icon
// records stay. A second run finds nothing to do.
import { MongoClient } from 'mongodb'

import { hasSharedHostIcon, siteKey } from '../src/lib/faviconResolver'

const MONGO = process.env.MONGODB_URL
const APPLY = process.argv.includes('--apply')

const die: (m: string) => never = (m) => {
  console.error(`repair-favicon-links: ${m}`)
  process.exit(1)
}

// No default, and a URL that names no database is refused too, because the driver
// would quietly use one called `test`.
if (!MONGO) die('MONGODB_URL is required (no default: an inferred target is how the wrong database gets written)')
if (!/^mongodb(\+srv)?:\/\/[^/]+\/[^/?]+/.test(MONGO)) die('MONGODB_URL must name its database, as in mongodb://host:port/name')

try {
  const mongo = new MongoClient(MONGO)
  await mongo.connect()
  const db = mongo.db()
  console.log(`database: ${db.databaseName} on ${mongo.options.hosts.join(', ')}`)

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

  for (const f of wrong) console.log(`${f._id}  ${f.site}  has the icon of ${f.icon}`)
  if (APPLY) {
    let unlinked = 0
    for (const { _id, domain } of wrong) {
      // `domain` is in the filter, so a feed relinked since the read is left alone.
      const { modifiedCount } = await db
        .collection('feeds')
        .updateOne({ _id, domain }, { $unset: { domain: '', faviconTriedAt: '' } })
      unlinked += modifiedCount
    }
    console.log(`unlinked ${unlinked} of ${feeds.length} linked feeds. The next poll cycles look for their icons, 20 feeds each.`)
  } else {
    console.log(`DRY RUN: would unlink ${wrong.length} of ${feeds.length} linked feeds. Nothing was written. Add --apply to write.`)
  }
  await mongo.close()
} catch (err) {
  // The name only. A driver error can quote the connection string, password included.
  die(`failed with ${err instanceof Error ? err.name : 'an unknown error'}`)
}
process.exit(0)
