import type { Payload, PayloadRequest } from 'payload'

import type { User } from '../payload-types'

import { cutTo } from './cutText'
import { resolveFeedFavicon, siteKey } from './faviconResolver'
import { addFeedForUser } from './feedActions'
import { coercePostLimit } from './feedSeedLimit'
import { FEED_URL_MAX, FEED_URL_TOO_LONG } from './feedUrlLimit'
import { hostKeysOf, runPerHost } from './hostPool'
import { relId } from './relId'
import { decodeEntities } from './textDecode'

/**
 * How many OPML entries one import adds at once, across DISTINCT hosts only. Two
 * entries on one host never overlap. See `hostPool.ts`.
 */
export const OPML_IMPORT_CONCURRENCY = 6

// OPML parsing is deliberately narrow: outlines with an xmlUrl attribute,
// folder = nearest ancestor outline's text/title. Anything else is a row skip.
type OpmlEntry = { url: string; title?: string; folder?: string }

export const parseOpml = (text: string): OpmlEntry[] | null => {
  if (!/<opml[\s>]/i.test(text) || !/<body[\s>]/i.test(text)) return null
  const entries: OpmlEntry[] = []
  const folderStack: string[] = []
  // Only up to the last `>`: past it, each `<outline` would search the rest of the file for one.
  const tokens = text.slice(0, text.lastIndexOf('>') + 1).match(/<\/?outline\b[^>]*>|<\/body>/gi) ?? []
  for (const token of tokens) {
    if (/^<\/outline>/i.test(token) || /^<\/body>/i.test(token)) {
      folderStack.pop()
      continue
    }
    // Attribute values arrive XML-escaped — every conformant OPML file writes a
    // query string's `&` as `&amp;` — so the captured text is not yet the value.
    // Without this, `?tabid=6307&amp;moduleid=8441` is stored verbatim and the
    // publisher is sent a parameter literally named `amp;moduleid`, which is not
    // the URL the OPML expressed.
    //
    // It fails SILENTLY in every case: the request still returns 200, so nothing
    // in `lastStatus` or `consecutiveFailures` ever surfaces it. Whether it also
    // returns the WRONG CONTENT depends on the publisher — one lenient endpoint
    // was measured on 2026-07-30 ignoring the mangled params entirely — but a
    // publisher that honors its query string (a `?feed=rss2&cat=N` category
    // feed) serves the wrong category with no error anywhere.
    const rawUrl = token.match(/xmlUrl=["']([^"']+)["']/i)?.[1]
    const xmlUrl = rawUrl === undefined ? undefined : decodeEntities(rawUrl)
    // `decodeEntities` is typed `(s?: string | null): string` and returns '' for
    // a falsy input, so decoding unconditionally would turn "no title/text
    // attribute at all" into an empty-string label. Decode only on a real match,
    // keeping `undefined` distinguishable from a present-but-empty label.
    const rawLabel = token.match(/(?:title|text)=["']([^"']*)["']/i)?.[1]
    const label = rawLabel === undefined ? undefined : decodeEntities(rawLabel)
    const selfClosing = /\/>\s*$/.test(token)
    if (xmlUrl) {
      entries.push({ url: xmlUrl, title: label, folder: folderStack[folderStack.length - 1] })
      if (!selfClosing) folderStack.push(label ?? '')
    } else if (!selfClosing) {
      folderStack.push(label ?? '')
    }
  }
  return entries
}

type OpmlRowReport = { url: string; status: 'created' | 'reused' | 'skipped'; reason?: string }

// Reader v2 Phase 2, Step 1: `Subscriptions.folder` is now a relationship, so
// an OPML entry's folder text must resolve to a Folder doc (find-or-create by
// (user, name), unique index) before it can be written. Cached per import run
// so a folder repeated across many entries costs one lookup/create, not N.
//
// THE CACHE HOLDS THE PROMISE, NOT THE ID. Entries run concurrently, so two in
// one folder can both arrive before either lookup resolves. Caching the id would
// let both miss, both create, and the second fail on the unique index and be
// reported as a skipped feed. A rejection is evicted, so a later entry retries.
const resolveFolderId = (
  payload: Payload,
  req: PayloadRequest,
  user: User,
  name: string,
  cache: Map<string, Promise<string>>,
): Promise<string> => {
  const cached = cache.get(name)
  if (cached) return cached
  const pending = findOrCreateFolder(payload, req, user, name).catch((err: unknown) => {
    cache.delete(name)
    throw err
  })
  cache.set(name, pending)
  return pending
}

const findOrCreateFolder = async (
  payload: Payload,
  req: Awaited<ReturnType<typeof import('payload').createPayloadRequest>>,
  user: User,
  name: string,
): Promise<string> => {
  const existing = await payload.find({
    collection: 'folders',
    where: { and: [{ user: { equals: user.id } }, { name: { equals: name } }] },
    limit: 1,
    overrideAccess: false,
    req,
  })
  return existing.docs[0]
    ? String(existing.docs[0].id)
    : String(
        (
          await payload.create({
            // `user` is required by the schema and is passed explicitly here.
            //
            // ⚠ The comment that used to sit here said `forceOwnUser` overrides
            // it to `req.user.id` on create "regardless". That stopped being
            // true on 2026-08-03: the hook now HONOURS an explicit owner when
            // the requester is an admin, and only overwrites it for everyone
            // else (hooks/tenantOwnership.ts). The behaviour here is unchanged
            // either way, because `req` is built from this same `user`, so the
            // value passed and the value the hook would impose are identical —
            // but do not rely on the old "it gets overwritten anyway" reasoning
            // when copying this shape somewhere an admin picks the owner.
            collection: 'folders',
            data: { name, user: user.id },
            overrideAccess: false,
            req,
            user,
          })
        ).id,
      )
}

// The import's second pass, over the feeds it subscribed to. Never throws: an icon
// that fails changes nothing in the report and never holds back `done`.
//
// ONE SITE AT A TIME, BY `siteKey` AND NOT BY HOST. An icon is stored per site, so
// `www.example.com` and `feeds.example.com` asked together would both miss the stored
// icon and both fetch it. In turn, the second links what the first one stored.
const lookUpIcons = async (payload: Payload, feedIds: string[]): Promise<void> => {
  try {
    const missing = await payload.find({
      collection: 'feeds',
      where: { and: [{ id: { in: feedIds } }, { domain: { exists: false } }] },
      select: { url: true, siteUrl: true },
      limit: 0,
      pagination: false,
      depth: 0,
      overrideAccess: true,
    })
    await runPerHost(
      missing.docs,
      OPML_IMPORT_CONCURRENCY,
      // A feed with no key is never asked for an icon, so it holds no site.
      ({ siteUrl, url }) => {
        const site = siteKey(siteUrl || url)
        return site ? [site] : []
      },
      async ({ id }) => {
        try {
          // Read again when its turn comes: the poll's backfill can have linked it by now.
          const feed = await payload.findByID({ collection: 'feeds', id, depth: 0, overrideAccess: true })
          if (!feed.domain) await resolveFeedFavicon(payload, feed, 'interactive')
        } catch (err) {
          payload.logger.warn(`feed ${id}: no icon lookup after its import (${String(err)})`)
        }
      },
    )
  } catch (err) {
    payload.logger.warn(`import: no icon lookups (${String(err)})`)
  }
}

// This used to take a `heartbeat` and thread it through the entry loop and down
// into `addFeedForUser`, because a real 150-feed import runs far past the old
// five-minute staleness bound and would otherwise be reclaimed WHILE ALIVE and
// executed twice against one importId. Payload `4.0.0-canary.27` extends its own
// processing lease from inside the runner, so the import no longer has to prove
// it is alive. See `pollJobRecovery.ts` for what was removed.
export const runOpmlImport = async (
  payload: Payload,
  importId: string | number,
): Promise<void> => {
  const doc = await payload.findByID({ collection: 'opml-imports', id: importId, overrideAccess: true, depth: 0 })

  // An import that already finished is never re-run, and the guard is load-bearing
  // because any job can be executed twice.
  //
  // The window: this function resolves and writes `status: 'done'`, and the
  // container dies before Payload records `completedAt` on the job row. That row
  // is then claimed-but-uncompleted, which is indistinguishable from a job that
  // died MIDWAY, so once its processing lease expires the runner selects it again.
  // Without this, the whole import replays: the doc flips done → running for the
  // length of every live re-fetch, and the closing report overwrites a real
  // result with 0 created / 150 reused.
  //
  // The lease does not cover it, and neither did the heartbeat this repo used to
  // run: both prove a RUNNING job is alive, and say nothing about one that
  // finished its work before its row was marked complete. `status` on our own doc
  // is the only record of that, which is why the guard reads it rather than the
  // job row.
  //
  // Re-uploading the same OPML is unaffected — that creates a NEW import doc.
  if (doc.status === 'done') return

  const userId = relId(doc.user)
  const user = (await payload.findByID({ collection: 'users', id: userId, overrideAccess: true })) as User
  const { createPayloadRequest } = await import('payload')

  await payload.update({ collection: 'opml-imports', id: importId, data: { status: 'running' }, overrideAccess: true })

  const entries = parseOpml(doc.opml) ?? []
  const folderCache = new Map<string, Promise<string>>()
  // Coerced rather than trusted: `defaultValue` only applies at row creation, so
  // an import doc written before this field existed carries no postLimit at all.
  const postLimit = coercePostLimit(doc.postLimit)

  // A Set, because two rows can name one feed.
  const feedIds = new Set<string>()

  const importEntry = async (entry: OpmlEntry): Promise<OpmlRowReport> => {
    // A skipped row and not a refused file: one bad line does not cost the others.
    if (entry.url.length > FEED_URL_MAX) {
      return { url: cutTo(entry.url, FEED_URL_MAX), status: 'skipped', reason: FEED_URL_TOO_LONG }
    }
    try {
      // One req PER ENTRY, never one for the import. Payload keeps the open
      // transaction on `req.transactionID`, so on a replica set two entries
      // sharing a req would share a transaction, and one failing would roll back
      // or close it under the other.
      const req = await createPayloadRequest({ payload, user })
      const result = await addFeedForUser(payload, req, user, entry.url, postLimit, { lookUpIcon: false })
      if (!result.ok) return { url: entry.url, status: 'skipped', reason: result.error }
      feedIds.add(result.feedId)
      const folderName = entry.folder?.trim()
      if (folderName) {
        const folderId = await resolveFolderId(payload, req, user, folderName, folderCache)
        await payload.update({
          collection: 'subscriptions',
          id: result.subscriptionId,
          data: { folder: folderId },
          overrideAccess: false,
          req,
          user: user as never,
        })
      }
      return { url: entry.url, status: result.reused ? 'reused' : 'created' }
    } catch (err) {
      return { url: entry.url, status: 'skipped', reason: err instanceof Error ? err.message : 'unknown error' }
    }
  }

  // Written by INDEX, so the report reads in the file's order whatever order the
  // entries finish in. `importEntry` never throws, so every slot is filled.
  const report = new Array<OpmlRowReport>(entries.length)
  await runPerHost(
    entries,
    OPML_IMPORT_CONCURRENCY,
    // An address over the limit is never fetched, so it holds no host. Its host is not
    // even read: that parses the address, which is the work the limit is there to stop.
    (entry) => (entry.url.length > FEED_URL_MAX ? [] : hostKeysOf(entry.url)),
    async (entry, index) => {
      report[index] = await importEntry(entry)
    },
  )

  // After every subscription, so no feed waits for an icon to show. Before `done`,
  // because the reader reloads for the last time there: a later icon would not show.
  await lookUpIcons(payload, [...feedIds])

  await payload.update({
    collection: 'opml-imports',
    id: importId,
    data: {
      status: 'done',
      report,
      created: report.filter((r) => r.status === 'created').length,
      reused: report.filter((r) => r.status === 'reused').length,
      skipped: report.filter((r) => r.status === 'skipped').length,
    },
    overrideAccess: true,
  })
}
