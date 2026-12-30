// Remove the icons that several blogs on a shared host were given together
// (riverbed#56). Icons used to be stored once per registrable domain, so every blog
// on github.io, substack.com and the like was linked to whichever icon came first.
// The resolver now keeps them apart, but it never looks again at a feed that already
// has an icon, so those links stay wrong until they are removed.
//
// Run:  MONGODB_URL=... pnpm payload run scripts/repair-favicon-links.ts           (lists, writes nothing)
//       MONGODB_URL=... pnpm payload run scripts/repair-favicon-links.ts --apply   (writes)
//
// Run it AFTER the new resolver is deployed: the old one would link the same feeds to
// the same icon again. It clears `domain` and `faviconTriedAt` on the feeds it lists,
// which puts them first in line for the poll's favicon backfill, and deletes the icon
// record they shared. The record has to go because the host's own feeds use it too. The
// image file stays in storage until a new icon with that name replaces it.
//
// A second run finds nothing to do, with one harmless exception: a host whose own icon
// is on one of its subdomains is listed again, and fetched again.
import { MongoClient, type ObjectId } from 'mongodb'

import { holdsABlogsIcon, siteKey } from '../src/lib/faviconResolver'

type FeedRow = { _id: ObjectId; domain: ObjectId | null; siteUrl?: string | null; url: string }
type IconRow = { _id: ObjectId; domain: string; sourceUrl?: string | null }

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

  const linkedTo = new Map<string, FeedRow[]>()
  const feeds = await db
    .collection<FeedRow>('feeds')
    .find({ domain: { $ne: null } }, { projection: { domain: 1, siteUrl: 1, url: 1 } })
    .toArray()
  for (const feed of feeds) linkedTo.set(String(feed.domain), [...(linkedTo.get(String(feed.domain)) ?? []), feed])

  const icons = await db.collection<IconRow>('domains').find({}, { projection: { domain: 1, sourceUrl: 1 } }).toArray()
  const wrong = icons
    .map((icon) => ({ icon, linked: linkedTo.get(String(icon._id)) ?? [] }))
    .filter(({ icon, linked }) => holdsABlogsIcon(icon, linked))

  let unlinked = 0
  let removed = 0
  for (const { icon, linked } of wrong) {
    console.log(`${icon._id}  icon of ${icon.domain}, from ${icon.sourceUrl ?? 'an unknown address'}`)
    for (const feed of linked) console.log(`  ${feed._id}  ${siteKey(feed.siteUrl || feed.url)}`)
    if (!APPLY) continue

    // By the link and not by the list above, so a feed linked since the read is included.
    const { modifiedCount } = await db
      .collection('feeds')
      .updateMany({ domain: icon._id }, { $unset: { domain: '', faviconTriedAt: '' } })
    unlinked += modifiedCount
    // A feed never points at a record that is gone: one linked in between keeps it.
    if (await db.collection('feeds').findOne({ domain: icon._id })) {
      console.log('  kept, because a feed was linked to it just now. Run this again.')
      continue
    }
    removed += (await db.collection<IconRow>('domains').deleteOne({ _id: icon._id })).deletedCount
  }

  if (APPLY) {
    console.log(`unlinked ${unlinked} of ${feeds.length} linked feeds and removed ${removed} of ${icons.length} icon records.`)
    console.log('The next poll cycles look for the icons, 20 feeds each.')
  } else {
    const count = wrong.reduce((n, { linked }) => n + linked.length, 0)
    console.log(`DRY RUN: would unlink ${count} of ${feeds.length} linked feeds and remove ${wrong.length} of ${icons.length} icon records.`)
    console.log('Nothing was written. Add --apply to write.')
  }
  await mongo.close()
} catch (err) {
  // The name only. A driver error can quote the connection string, password included.
  die(`failed with ${err instanceof Error ? err.name : 'an unknown error'}`)
}
process.exit(0)
