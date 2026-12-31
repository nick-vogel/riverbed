import type { Payload, Where } from 'payload'

import { parse } from 'tldts'

// The GENERATED type, not a hand-rolled restatement of the same fields. The
// local `DomainDoc` that sat here listed six of them and was cast to in four
// places, so renaming a field in `Domains.ts` kept compiling and failed at
// runtime instead. Payload's find/create are already typed by collection slug,
// which is why removing the alias also removed every cast.
import type { Domain, Feed } from '@/payload-types'

import { FAVICON_TIMEOUT_MS, fetchBinary, fetchPageHtml, type FetchScope } from './feedFetcher'
import { FAVICON_EXTENSIONS } from './faviconServing'
import { isRedditUrl } from './redditHostClass'
import { relId } from './relId'
import { subscribedFeedIds } from './subscribedFeedIds'

// Favicon resolution + domain-keyed dedup (AC 24). One Domains upload doc per
// site (`siteKey` below) holds the site's favicon; every feed on that
// site references it, so nothing is fetched or stored twice. All Payload
// writes run in system context (overrideAccess) — this is never the reader's req.

const TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30 days; a domain is eligible to revalidate once this old.
const REVALIDATE_K = 5 // at most this many domains revalidated per poll cycle.
const BACKFILL_K = 20 // at most this many domain-less feeds resolved per poll cycle.
const RETRY_MS = 24 * 60 * 60 * 1000 // a feed whose icon was not found waits this long for its next background try.

// Validate the bytes ARE a real image (magic-byte sniff), so a corrupted or
// HTML-error-page "favicon" can never be stored as if it were valid.
const sniffImageMime = (buf: Buffer): string | null => {
  if (buf.length < 4) return null
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  if (buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) return 'image/x-icon'
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif'
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP')
    return 'image/webp'
  const head = buf.toString('utf8', 0, Math.min(buf.length, 256)).trimStart().toLowerCase()
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml'
  return null
}

// Blog hosts that give each blog a subdomain and are not on the Public Suffix List
// tldts ships. The list has `blogspot.com` but none of Blogspot's country addresses.
const SHARED_HOSTS = /^(substack|tumblr|wordpress)\.com$|^blogspot\./

/**
 * The site a URL belongs to, which is what one icon is stored under.
 *
 * On an ordinary site that is the registrable domain, so `www.example.com` and
 * `feeds.example.com` share `example.com`. On a shared host it is the blog's own
 * subdomain. The host itself, with or without `www.`, keeps its own name.
 */
export const siteKey = (url: string): string | null => {
  let hostname: string
  try {
    hostname = new URL(url).hostname
  } catch {
    return null
  }
  const icann = parse(hostname)
  if (!icann.domain || !icann.hostname) return null
  // `allowPrivateDomains` turns on the part of the list where shared hosts register
  // themselves (github.io, netlify.app, pages.dev). `isPrivate` says it matched there.
  const listed = parse(hostname, { allowPrivateDomains: true })
  const sharedHost = SHARED_HOSTS.test(icann.domain) ? icann.domain : listed.isPrivate ? listed.publicSuffix : null
  if (!sharedHost) return icann.domain

  const blog = icann.hostname.slice(0, -sharedHost.length).split('.').at(-2)
  return blog && blog !== 'www' ? `${blog}.${sharedHost}` : sharedHost
}

/**
 * Whether a feed is linked to an icon that belongs to its shared host rather than to
 * its own blog, given the key of the record it is linked to.
 */
export const hasSharedHostIcon = (feed: Pick<Feed, 'siteUrl' | 'url'>, recordKey: string): boolean => {
  const key = siteKey(feed.siteUrl || feed.url)
  if (!key || key === recordKey) return false
  // The second half finds a feed whose site has moved off the shared host since.
  return key.endsWith(`.${recordKey}`) || isSharedHost(recordKey)
}

const isSharedHost = (key: string): boolean => siteKey(`https://blog.${key}`) !== key

/**
 * Whether the record of a shared host may hold the icon of one of its blogs, given the
 * feeds linked to it. Used by `scripts/repair-favicon-links.ts`, which removes such a
 * record: a feed of the host itself would show that icon, and revalidating the record
 * asks the same address again.
 */
export const holdsABlogsIcon = (
  { domain, sourceUrl }: Pick<Domain, 'domain' | 'sourceUrl'>,
  linked: Pick<Feed, 'siteUrl' | 'url'>[],
): boolean => {
  if (sourceUrl && siteKey(sourceUrl)?.endsWith(`.${domain}`)) return true
  // Many hosts serve every blog's icon from one CDN, and then the source does not say
  // whose it is. With no feed left to tell, a new fetch costs less than a wrong icon.
  return linked.length === 0 ? isSharedHost(domain) : linked.some((feed) => hasSharedHostIcon(feed, domain))
}

const ICON_HREF_MAX = 1_024

// First <link rel="...icon...">-style href in the page HTML, resolved absolute.
const parseIconHref = (html: string, baseUrl: string): string | null => {
  const linkTags = html.slice(0, html.lastIndexOf('>') + 1).match(/<link\b[^>]*>/gi) ?? []
  for (const tag of linkTags) {
    const rel = tag.match(/rel=["']([^"']+)["']/i)?.[1]?.toLowerCase()
    if (!rel || !rel.includes('icon')) continue
    const href = tag.match(/href=["']([^"']+)["']/i)?.[1]
    if (href && href.length <= ICON_HREF_MAX) {
      try {
        return new URL(href, baseUrl).toString()
      } catch {
        /* skip malformed href */
      }
    }
  }
  return null
}

type ResolvedIcon = { iconUrl: string; buffer: Buffer; mime: string; etag?: string; lastModified?: string }

// /favicon.ico first (cheap + near-universal), else scrape the page's <link>.
const resolveIcon = async (siteUrl: string, scope: FetchScope): Promise<ResolvedIcon | null> => {
  let origin: string
  try {
    origin = new URL(siteUrl).origin
  } catch {
    return null
  }

  // AC 10. No favicon request goes to a reddit.com host, so a subreddit keeps
  // the lucide fallback icon rather than spending one of the day's fetches on
  // an .ico. Returning null here suppresses the NETWORK CALL only; the caller
  // still links an existing `domains` doc if one is present, so a subreddit on
  // a domain another feed already resolved keeps its icon.
  if (isRedditUrl(siteUrl)) return null

  // The scope is THREADED, not hard-coded. The callers of `resolveFeedFavicon`
  // are not all interactive: the add path, the OPML import and the manual
  // refresh route are, but `resolveMissingFavicons` is a background loop riding
  // the poll cycle. A hard-coded 'interactive' here made the backfill loop
  // exempt from every host-group budget, which is invisible today only because
  // Reddit is guarded out above, and would silently mislead the next one.
  const direct = await fetchBinary(`${origin}/favicon.ico`, { scope })
  if (direct.buffer) {
    const mime = sniffImageMime(direct.buffer)
    if (mime) return { iconUrl: direct.finalUrl, buffer: direct.buffer, mime, etag: direct.etag, lastModified: direct.lastModified }
  }

  const page = await fetchPageHtml(siteUrl, scope, undefined, FAVICON_TIMEOUT_MS)
  if ('html' in page) {
    const href = parseIconHref(page.html, page.finalUrl)
    if (href) {
      const scraped = await fetchBinary(href, { scope })
      if (scraped.buffer) {
        const mime = sniffImageMime(scraped.buffer)
        if (mime) return { iconUrl: scraped.finalUrl, buffer: scraped.buffer, mime, etag: scraped.etag, lastModified: scraped.lastModified }
      }
    }
  }
  return null
}

// Ensure the feed's site has a favicon record and the feed points
// at it. Find-or-create (dedup by `siteKey`); if the record exists, link the feed
// and let a stale one revalidate. NEVER throws — a favicon result can never
// fail a subscribe/refresh. A background try that links no icon is stamped on the
// feed, which is what sends it to the back of the line in `resolveMissingFavicons`.
export const resolveFeedFavicon = async (
  payload: Payload,
  // The GENERATED `Feed`, for the same reason `Domain` replaced the local
  // `DomainDoc` above. A hand-rolled structural type sat here restating four
  // fields, and ALL FOUR callers reached it through `as never` — the most
  // permissive cast in the language — so this parameter type checked nothing at
  // all. Renaming `Feeds.url` would have compiled clean and then thrown inside
  // the swallow-all `try` below, losing every favicon with no error anywhere.
  //
  // A first pass fixed one caller and this comment claimed that was the only
  // one; review found the other three. They are all gone now, and none was
  // needed — every caller already holds a full `Feed`. `payload.config.ts`
  // records the same rule for the same reason: unsuppressed it is a compile
  // error, cast it is green tests.
  feed: Feed,
  // REQUIRED, so each caller has to state what it is. Defaulting it is how the
  // background backfill loop came to claim it was interactive.
  scope: FetchScope,
): Promise<void> => {
  let linked = false
  try {
    const siteUrl = feed.siteUrl || feed.url
    const domainKey = siteKey(siteUrl)
    if (!domainKey) return

    const existing = await payload.find({
      collection: 'domains',
      where: { domain: { equals: domainKey } },
      limit: 1,
      overrideAccess: true,
    })
    // `| undefined` restated: `noUncheckedIndexedAccess` is off, so an index
    // access types as present. The guards below rely on it actually being
    // optional.
    let domainDoc: Domain | undefined = existing.docs[0]

    if (domainDoc) {
      if (String(relId(feed.domain) ?? '') !== String(domainDoc.id)) {
        await payload.update({ collection: 'feeds', id: feed.id, data: { domain: String(domainDoc.id) }, overrideAccess: true })
      }
      linked = true
      await revalidateDomain(payload, domainDoc, scope)
      return
    }

    const resolved = await resolveIcon(siteUrl, scope)
    if (!resolved) return // no favicon → feed keeps no domain → lucide fallback in the sidebar

    try {
      domainDoc = await payload.create({
        collection: 'domains',
        data: {
          domain: domainKey,
          sourceUrl: resolved.iconUrl,
          fetchedAt: new Date().toISOString(),
          etag: resolved.etag ?? null,
          lastModified: resolved.lastModified ?? null,
        },
        file: { data: resolved.buffer, mimetype: resolved.mime, name: `${domainKey}.${FAVICON_EXTENSIONS[resolved.mime] ?? 'ico'}`, size: resolved.buffer.length },
        overrideAccess: true,
      })
    } catch {
      // Not `createOrRecoverFromRace`: this create carries an UPLOAD, which
      // that helper deliberately has no parameter for.
      const again = await payload.find({ collection: 'domains', where: { domain: { equals: domainKey } }, limit: 1, overrideAccess: true })
      domainDoc = again.docs[0]
    }
    if (domainDoc) {
      await payload.update({ collection: 'feeds', id: feed.id, data: { domain: String(domainDoc.id) }, overrideAccess: true })
      linked = true
    }
  } catch {
    /* favicon resolution NEVER breaks the caller */
  } finally {
    // Only a background try is stamped. An add often fails under the load of a bulk
    // import, and a stamp there would make those feeds wait a day for the quiet
    // retry that usually finds the icon.
    if (!linked && scope === 'background') await stampFaviconTry(payload, feed)
  }
}

const stampFaviconTry = async (payload: Payload, feed: Feed): Promise<void> => {
  try {
    await payload.update({
      collection: 'feeds',
      id: feed.id,
      data: { faviconTriedAt: new Date().toISOString() },
      overrideAccess: true,
    })
  } catch {
    /* the feed may have been deleted while its site was being asked */
  }
}

// Revalidate ONE domain if it is past the TTL: conditional GET against the
// stored sourceUrl; 304 just refreshes fetchedAt, a 200 with a valid new image
// replaces the single blob (so every feed on the domain updates at once). Never
// throws; on any failure fetchedAt is bumped so a broken origin is not hammered
// every cycle.
export const revalidateDomain = async (
  payload: Payload,
  domainDoc: Domain,
  // Also required, and also because this has two callers with different
  // answers: `revalidateDueDomains` rides the poll cycle, while
  // `resolveFeedFavicon` reaches it from whichever path called IT.
  scope: FetchScope,
): Promise<void> => {
  try {
    if (!domainDoc.sourceUrl) return
    // AC 10. No favicon request ever goes to a reddit.com host. A favicon is
    // worth nothing next to one of the day's fetches against a host that is
    // already throttling us.
    //
    // Checked HERE as well as at the selection queries, because
    // `resolveFeedFavicon` reaches this function without going through them.
    if (isRedditUrl(domainDoc.sourceUrl)) return
    const fetchedAt = domainDoc.fetchedAt ? new Date(domainDoc.fetchedAt).getTime() : 0
    if (Date.now() - fetchedAt < TTL_MS) return // not due

    const conditional: Record<string, string> = {}
    if (domainDoc.etag) conditional['If-None-Match'] = domainDoc.etag
    if (domainDoc.lastModified) conditional['If-Modified-Since'] = domainDoc.lastModified

    const r = await fetchBinary(domainDoc.sourceUrl, { conditional, scope })
    const stamp = new Date().toISOString()

    if (r.notModified) {
      await payload.update({ collection: 'domains', id: domainDoc.id, data: { fetchedAt: stamp }, overrideAccess: true })
      return
    }
    if (r.buffer) {
      const mime = sniffImageMime(r.buffer)
      if (mime) {
        await payload.update({
          collection: 'domains',
          id: domainDoc.id,
          data: { sourceUrl: r.finalUrl, fetchedAt: stamp, etag: r.etag ?? null, lastModified: r.lastModified ?? null },
          file: { data: r.buffer, mimetype: mime, name: `${domainDoc.domain}.${FAVICON_EXTENSIONS[mime] ?? 'ico'}`, size: r.buffer.length },
          // Asks Payload to reuse the filename, so that a favicon URL survives a
          // refetch. `payload@4.0.0-beta.15` ignores this while local storage is
          // on: it writes `<domain>-1.ico`, deletes `<domain>.ico` and repoints
          // the doc, so a URL already rendered into a sidebar 404s until that
          // client re-reads. Item 20 in `docs/payload-v4-feedback.md`. The flag
          // stays, because a later version may honour it.
          //
          // Overwriting in place is safe HERE and is not a general licence. The
          // filename is derived from the domain, one doc owns one domain, and
          // `domain` is `unique`, so there is no second doc whose file this
          // could clobber. The `create` path above keeps the default, because
          // there the collision the rename avoids is a real one.
          overwriteExistingFiles: true,
          overrideAccess: true,
        })
        return
      }
    }
    // Fetch failed or not an image: bump fetchedAt so we don't retry every cycle.
    await payload.update({ collection: 'domains', id: domainDoc.id, data: { fetchedAt: stamp }, overrideAccess: true })
  } catch {
    /* swallow — favicon revalidation never fails a poll/refresh */
  }
}

// Bounded best-effort revalidation for the poll cycle: at most K eligible
// domains per call, oldest first. Added work per cycle is capped at K × 3s and
// can never block or fail the feed poll.
export const revalidateDueDomains = async (payload: Payload): Promise<void> => {
  try {
    const cutoff = new Date(Date.now() - TTL_MS).toISOString()
    const dueWhere: Where = { or: [{ fetchedAt: { less_than_equal: cutoff } }, { fetchedAt: { exists: false } }] }

    // AC 10, and this is a SELECTION-time exclusion, not a skip after selection.
    //
    // This query takes the K oldest due domains. A Reddit domain selected and
    // then skipped would still occupy its slot, and because it is skipped its
    // `fetchedAt` never advances, so it stays the oldest forever. Once K such
    // domains exist, no other domain is ever revalidated again. The same trap
    // sits in `resolveMissingFavicons` below at BACKFILL_K = 20.
    //
    // A Payload/Mongo `where` cannot parse a hostname, and Step 1's predicate
    // forbids a substring match, so the shape is: count the Reddit-ish
    // candidates with a cheap over-approximating `contains`, widen the limit by
    // that many, then filter with the REAL predicate and take K. The `contains`
    // only ever sizes the window; it never decides an exclusion.
    const redditish = await payload.count({
      collection: 'domains',
      where: { and: [dueWhere, { sourceUrl: { contains: 'reddit.com' } }] },
      overrideAccess: true,
    })
    const due = await payload.find({
      collection: 'domains',
      where: dueWhere,
      limit: REVALIDATE_K + redditish.totalDocs,
      sort: 'fetchedAt',
      overrideAccess: true,
    })
    const eligible = due.docs
      .filter((d) => !isRedditUrl(d.sourceUrl ?? ''))
      .slice(0, REVALIDATE_K)
    for (const d of eligible) {
      await revalidateDomain(payload, d, 'background')
    }
  } catch {
    /* swallow */
  }
}

// Backfill favicons for SUBSCRIBED feeds that never got a domain linked. A single
// add looks its icon up inline (addFeedForUser), and an OPML import looks all of
// them up in one pass after its last row (runOpmlImport). Both are best-effort and,
// under the load of importing dozens of feeds at once, often fail or time out, so
// many real feeds end up with no domain and render the RSS fallback until an
// individual refresh resolves them. This retries one feed at a time (not under bulk
// load), so the fetch that failed during import usually succeeds. It can ask one
// site at the same time as an import's icon pass: the unique index on `domain` then
// refuses the second record, and both feeds link the first. Bounded to K per call
// and never throws, so it can ride the poll cycle like revalidateDueDomains. A feed
// whose site genuinely has no favicon stays domain-less, goes to the back of the
// line, and is asked again once RETRY_MS has passed.
export const resolveMissingFavicons = async (payload: Payload): Promise<number> => {
  try {
    const feedIds = await subscribedFeedIds(payload)
    if (feedIds.length === 0) return 0
    const cutoff = new Date(Date.now() - RETRY_MS).toISOString()
    const missingWhere: Where = {
      and: [
        { id: { in: feedIds } },
        { domain: { exists: false } },
        { or: [{ faviconTriedAt: { exists: false } }, { faviconTriedAt: { less_than_equal: cutoff } }] },
      ],
    }

    // AC 10, selection-time again, and this is the worse of the two traps. A
    // Reddit feed is never tried here, so it is never stamped and stays at the
    // front of the line. Once ~20 subreddits exist, BACKFILL_K is fully
    // occupied and NO other feed in the install is ever backfilled again. See
    // the note in `revalidateDueDomains` for why the count-then-widen shape is
    // needed rather than a `where` clause.
    const redditish = await payload.count({
      collection: 'feeds',
      where: { and: [missingWhere, { url: { contains: 'reddit.com' } }] },
      overrideAccess: true,
    })
    const missing = await payload.find({
      collection: 'feeds',
      where: missingWhere,
      limit: BACKFILL_K + redditish.totalDocs,
      // Mongo sorts a missing or null date before every real one, so the feeds
      // never tried come first, then the ones tried longest ago.
      sort: 'faviconTriedAt',
      pagination: false,
      overrideAccess: true,
    })
    const eligible = missing.docs
      .filter((f) => !isRedditUrl(f.url))
      .slice(0, BACKFILL_K)
    // The longest sequential phase of the whole cycle (BACKFILL_K = 20, up to three
    // network calls each), and the one most likely to run long right after a bulk
    // OPML import. Payload's processing lease is what keeps it from looking dead.
    for (const feed of eligible) {
      await resolveFeedFavicon(payload, feed, 'background')
    }
    return eligible.length
  } catch {
    /* swallow — favicon backfill never fails a poll */
    return 0
  }
}
