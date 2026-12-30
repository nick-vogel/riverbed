import { isAscii, isUtf8 } from 'node:buffer'
import { createHash } from 'node:crypto'
import { lookup as dnsLookup } from 'node:dns/promises'
import { createRequire } from 'node:module'
import { isIP } from 'node:net'

// BOTH halves come from `undici`, deliberately. `pinnedDispatcher` builds an
// `Agent` from this package, and only this package's `fetch` is guaranteed to
// honour it — Node's global fetch carries its own internal undici, and a
// cross-version dispatcher can be silently ignored, which would leave the SSRF
// pin in place and inert.
import { Agent, fetch as undiciFetch } from 'undici'

// rss-parser is CJS; the Vite server-route module runner mis-transforms its
// interop (same class of problem as the tslib pin in vite.config.ts), so load
// it natively. This module is server-only.
import type ParserType from 'rss-parser'

import { FEED_URL_MAX } from './feedUrlLimit'
import { isRedditHostname } from './redditHostClass'
import { decodeEntities } from './textDecode'

const nativeRequire = createRequire(import.meta.url)
const Parser: typeof ParserType = nativeRequire('rss-parser')

// rss-parser strips the tags from every text it makes a summary of, and its own patterns look
// for a `>` again from each `<`: 40 KB of `<` holds the server for seconds. These give the same
// result, letter for letter, in one pass. A `<` with no `>` after it is matched together with
// all it looked through, and put back. As in the original, a tag never holds `\r`, U+2028 or
// U+2029.
const parserUtils: { stripHtml: (html: string) => string } = nativeRequire('rss-parser/lib/utils')
parserUtils.stripHtml = (html) =>
  html
    .replace(
      /([^\n])<\/?(?:h|br|p|ul|ol|li|blockquote|section|table|tr|div)[^\r\u2028\u2029]*?(?:>([^\n])|(?![^\r\u2028\u2029]))/g,
      (all, before: string, after?: string) => (after === undefined ? all : `${before}\n${after}`),
    )
    .replace(/<[^>\r\u2028\u2029]*>?/g, (all) => (all.endsWith('>') ? '' : all))

// The single fetch boundary for everything that touches a user-supplied URL
// (poll job, manual refresh, autodiscovery, OPML). Politeness and the SSRF
// guard live HERE so every caller inherits them (phase-3 binding stance).

type ParsedItem = {
  guidHash: string
  /** Set on Atom entries that share a link under different titles. See `settleSharedLinks`. */
  sharedLinkHash?: string
  guid?: string
  url?: string
  title?: string
  author?: string
  summary?: string
  publishedAt?: string
}

export type FetchResult = {
  status: number
  notModified: boolean
  items?: ParsedItem[]
  feedTitle?: string
  feedDescription?: string
  siteUrl?: string
  etag?: string
  lastModified?: string
  resolvedUrl?: string
  error?: string
  /**
   * The upstream `Retry-After`, resolved to an absolute instant. Only ever set
   * on a non-ok response, which is the only place the header is meaningful.
   * Null/absent means "the host gave us nothing usable" — callers must fall
   * back to their own interval rather than treating that as "retry now".
   */
  retryAfter?: Date
  /** What the body says about a feed link. Only with `discover`, and only for a whole page. */
  discovered?: DiscoverResult
}

type DiscoverResult = {
  feedUrl?: string
  error?: string
}

/**
 * Who a fetch is for. The Reddit group's 60-second budget below applies to
 * `'background'` only.
 *
 * The distinction is not cosmetic: a user action must never sit behind a
 * minute-long politeness sleep. Saving a Reddit self-text post or opening one
 * both fetch a reddit.com host synchronously inside an HTTP handler, so a
 * shared budget applied there would stall the request for up to 60 seconds.
 * Nothing else carried caller context, so it is threaded from every entry
 * point.
 */
export type FetchScope = 'background' | 'interactive'

type FetchDeps = {
  fetchImpl: typeof fetch
  lookup: (hostname: string) => Promise<{ address: string }>
  now: () => number
  sleep: (ms: number) => Promise<void>
  // Caller-owned cancellation, composed with (never replacing) the per-hop
  // timeout below. `extractArticleBounded` sets it so that losing its race
  // actually stops the work instead of leaving it running in the background.
  // Optional, so every existing caller and test is unaffected.
  signal?: AbortSignal
  // Called at the instant a request leaves the machine, with the spacing group,
  // the real hostname and the wire time. This is the only observation point for
  // AC 10's outbound budget; nothing persisted on the feed doc can measure it.
  // Optional for the same reason `signal` is.
  onWireFetch?: (group: string, hostname: string, at: number) => void
  onQueued?: () => void
}

const defaultDeps: FetchDeps = {
  // undici's fetch, NOT the global one — see the import. The global fetch ignores
  // the `dispatcher` this module passes, so with it the address pin would be
  // dead code and every request would resolve the hostname a second time.
  fetchImpl: undiciFetch as unknown as typeof fetch,
  lookup: (hostname) => dnsLookup(hostname),
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  onWireFetch: (group, hostname, at) => {
    // Only the Reddit group, and only in production terms: this exists to make
    // a 60-second budget checkable, and logging every fetch of every feed would
    // bury it.
    if (group === 'group:reddit') console.info(`fetch: wire ${hostname} at ${new Date(at).toISOString()}`)
  },
}

const USER_AGENT = 'RiverbedBot/0.1 (+https://riverbedfeed.com/about-bot; feed reader)'
const FETCH_TIMEOUT_MS = 10_000
const FEED_BODY_CAP = 5 * 1024 * 1024
const HTML_BODY_CAP = 2 * 1024 * 1024
const MAX_REDIRECTS = 5
const PER_HOST_SPACING_MS = 2_000

// AC 10. Every reddit.com host shares ONE outbound budget of 60 seconds.
//
// Shared rather than per-hostname because `www.reddit.com` and `old.reddit.com`
// are one origin as far as Reddit's limiter is concerned, so two feeds on two
// subdomains would otherwise each get their own 2-second lane and burst
// straight past it.
//
// ⚠ Read this before judging AC 10 by production data. This budget is NOT
// observable in `feeds.lastPolledAt`: that value is captured at the top of
// `fetchAndPersistFeed`, before the fetch and therefore before `politeWait`, so
// it measures when a feed's turn began, not when its request left the machine.
// The wire-time log line below is the only production instrument for it.
const REDDIT_SPACING_MS = 60_000

const ipv4ToInt = (ip: string): number =>
  ip.split('.').reduce((acc, octet) => (acc << 8) + Number(octet), 0) >>> 0

const inCidr4 = (ip: string, base: string, maskBits: number): boolean => {
  const mask = maskBits === 0 ? 0 : (~0 << (32 - maskBits)) >>> 0
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask)
}

// Test-only escape hatch, for gate scripts that must serve a fixture feed from
// this machine (AC 28: no gate may depend on a live external host, because a
// timing assertion must not inherit network flakiness).
//
// It opens LOOPBACK ONLY. 10/8, 172.16/12, 192.168/16, 169.254/16 and 100.64/10
// stay forbidden with it on, because those are the ranges an SSRF actually wants
// — 169.254.169.254 is the cloud metadata endpoint. Widening this to "skip the
// guard" would trade a gate's convenience for the whole point of the guard.
//
// TWO independent conditions, both required, and neither is reachable from a
// request: the process must have been started with ALLOW_LOOPBACK_FETCH=1 AND
// must be running in a NAMED non-production environment. A single leaked env var
// in a prod config does not open it. Read per call rather than captured at module
// scope, so the guard carries no stale-at-import state and stays directly testable.
//
// An ALLOWLIST, not `!== 'production'`, and the difference is fail-open versus
// fail-closed. `!== 'production'` treats an UNSET `NODE_ENV` as non-production, so
// any deployment that does not set it — a bare `node .output/server/index.mjs`
// outside the Docker image, which bakes `ENV NODE_ENV=production` — would sit one
// stray env var away from open. Naming the environments that may open it makes an
// unrecognised or missing value fail CLOSED, which is the direction a security
// guard should fail in.
const LOOPBACK_FETCH_ENVS = ['development', 'test']
const loopbackFetchAllowed = (): boolean =>
  process.env.ALLOW_LOOPBACK_FETCH === '1' && LOOPBACK_FETCH_ENVS.includes(process.env.NODE_ENV ?? '')

const isLoopbackIp = (address: string): boolean => {
  const family = isIP(address)
  if (family === 4) return inCidr4(address, '127.0.0.0', 8)
  if (family === 6) {
    const lower = address.toLowerCase()
    return lower === '::1' || (lower.startsWith('::ffff:') && isLoopbackIp(lower.slice(7)))
  }
  return false
}

const isForbiddenIp = (address: string): boolean => {
  if (isLoopbackIp(address) && loopbackFetchAllowed()) return false
  const family = isIP(address)
  if (family === 4) {
    return (
      inCidr4(address, '10.0.0.0', 8) ||
      inCidr4(address, '172.16.0.0', 12) ||
      inCidr4(address, '192.168.0.0', 16) ||
      inCidr4(address, '127.0.0.0', 8) ||
      inCidr4(address, '169.254.0.0', 16) ||
      inCidr4(address, '0.0.0.0', 8) ||
      inCidr4(address, '100.64.0.0', 10)
    )
  }
  if (family === 6) {
    const g = expandIpv6(address.toLowerCase())
    // `isIP` accepts a zone suffix such as `fe80::1%eth0` and the expander does
    // not, so an address that carries one is refused.
    if (!g) return true
    // The embedded-IPv4 forms defer to the v4 rules rather than restating them,
    // so a range added above is closed in every spelling at once.
    const embedded = embeddedIpv4(g)
    return (
      isAll(g, 0) || // ::
      (isAll(g.slice(0, 7), 0) && g[7] === 1) || // ::1
      (g[0] & 0xfe00) === 0xfc00 || // fc00::/7 unique local
      (g[0] & 0xffc0) === 0xfe80 || // fe80::/10 link local
      (g[0] & 0xff00) === 0xff00 || // ff00::/8 multicast
      // The whole NAT64 well-known prefix, 64:ff9b::/32. RFC 6052 places the
      // embedded IPv4 at a different offset for each prefix length, so rather
      // than parse all six the entire reserved block is refused — nothing
      // legitimate is reachable inside it.
      (g[0] === 0x0064 && g[1] === 0xff9b) ||
      (embedded !== null && isForbiddenIp(embedded))
    )
  }
  return true
}

const isAll = (groups: number[], value: number): boolean => groups.every((x) => x === value)

/**
 * An IPv6 address as its eight 16-bit groups, or `null` if it cannot be read.
 *
 * **This replaced a set of per-form regexes, and the reason is that they kept
 * being subtly wrong in the same direction.** Review found three misses in one
 * pass: `2002:a00::` (a 6to4 address whose zero low group compresses away, so a
 * `2002:<hi>:<lo>` pattern cannot match), `64:ff9b:1::a00:1` (NAT64 at a non
 * well-known prefix), and `fe8::1` wrongly refused because an optional fourth hex
 * digit let a 3-character group match. Comparing NUMBERS after expansion has none
 * of those failure modes: compression, zero-padding and case all disappear before
 * any comparison happens.
 *
 * Only reached for addresses `isIP()` already called valid v6, so this parses a
 * known-good shape rather than validating an arbitrary one.
 */
const expandIpv6 = (lower: string): number[] | null => {
  // A trailing dotted quad (`::ffff:127.0.0.1`) becomes two hex groups first, so
  // the rest of the function only ever sees hex.
  const dotted = lower.match(/^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  let text = lower
  if (dotted) {
    const [a, b, c, d] = [dotted[2], dotted[3], dotted[4], dotted[5]].map(Number)
    if ([a, b, c, d].some((n) => n > 255)) return null
    text = `${dotted[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }

  const halves = text.split('::')
  if (halves.length > 2) return null
  const parse = (part: string): number[] | null => {
    if (part === '') return []
    const out: number[] = []
    for (const piece of part.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(piece)) return null
      out.push(parseInt(piece, 16))
    }
    return out
  }
  const head = parse(halves[0] ?? '')
  const tail = halves.length === 2 ? parse(halves[1] ?? '') : []
  if (!head || !tail) return null

  if (halves.length === 1) return head.length === 8 ? head : null
  const gap = 8 - head.length - tail.length
  if (gap < 1) return null
  return [...head, ...Array(gap).fill(0), ...tail]
}

/**
 * The IPv4 address carried inside an IPv6 one, or `null`.
 *
 * Each of these is a documented way to write an IPv4 destination as IPv6, and
 * **`new URL()` never gives you the readable spelling** — it emits the hex form,
 * so `http://[::ffff:169.254.169.254]/` arrives as `::ffff:a9fe:a9fe`. That is
 * worth stating because the tests originally pinned only the dotted spelling,
 * which is the one form that never actually reaches this function from a URL.
 *
 *   * `::ffff:a.b.c.d`   v4-mapped      — what Node's own resolver produces
 *   * `::a.b.c.d`        v4-compatible  deprecated, still routable on some stacks
 *   * `2002:aabb:ccdd::` 6to4           RFC 3056, bits 16-48
 *
 * NAT64 is NOT here: its whole well-known prefix is refused outright above,
 * because RFC 6052 puts the embedded address at a different offset per prefix
 * length and refusing the block is both simpler and stricter.
 */
const embeddedIpv4 = (g: number[]): string | null => {
  const dot = (hi: number, lo: number): string => [hi >>> 8, hi & 255, lo >>> 8, lo & 255].join('.')
  // v4-mapped (::ffff:a.b.c.d) and v4-compatible (::a.b.c.d) differ only in group
  // 5, and both carry the address in the last two groups.
  if (isAll(g.slice(0, 5), 0) && (g[5] === 0xffff || g[5] === 0)) return dot(g[6], g[7])
  // 6to4 carries it in groups 1 and 2 instead.
  if (g[0] === 0x2002) return dot(g[1], g[2])
  return null
}

// Resolve + validate a URL before connecting. Throws on any forbidden target.
//
// RETURNS THE ADDRESS IT VALIDATED, and that is the point rather than a
// convenience. Returning only the URL left the caller to connect BY HOSTNAME,
// which resolves a SECOND time — and the two resolutions can disagree. A short
// TTL, two A records, or an attacker flipping the record between the check and
// the connect is enough for a hostname to validate on a public address and
// connect to a private one. `pinnedDispatcher` closes that window by dialling
// this exact address.
const assertSafeUrl = async (
  rawUrl: string,
  deps: FetchDeps,
): Promise<{ url: URL; address: string; family: number }> => {
  if (rawUrl.length > FEED_URL_MAX) throw new Error('address too long')
  const url = new URL(rawUrl)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`forbidden scheme: ${url.protocol}`)
  }
  const host = url.hostname
  const bare = host.replace(/^\[|\]$/g, '')
  const literalFamily = isIP(bare)
  const address = literalFamily ? bare : (await deps.lookup(host)).address
  if (isForbiddenIp(address)) {
    throw new Error(`forbidden target: ${host} resolves to ${address}`)
  }
  // Classified HERE rather than taken from the resolver, which may omit `family`.
  return { url, address, family: isIP(address) }
}

// An undici dispatcher whose DNS lookup is not a lookup at all: it answers with
// the address `assertSafeUrl` already validated, whatever hostname it is asked
// about. That is what makes the check and the connection one decision instead of
// two that can disagree.
//
// **Why a dispatcher rather than rewriting the URL to the IP.** Connecting to
// `https://93.184.216.34/…` breaks two things at once: TLS certificate validation
// (the SNI name becomes the IP, so no certificate matches) and virtual hosting
// (the origin serves the wrong site, or none). Pinning at the socket layer leaves
// the URL, the `Host` header and the SNI name untouched and changes only which
// address is dialled.
//
// **Two costs of pinning, both accepted deliberately.**
//
//  1. **No connection reuse.** The Agent is per-hop, so every request pays a
//     fresh TCP and TLS handshake where the global pooled agent could reuse one.
//     Cheap here in practice: a poll cycle walks mostly DISTINCT hosts, where a
//     pool buys nothing, and `politeWait` puts 2s between two requests to the same
//     host anyway, which is longer than most keep-alive windows are worth holding.
//  2. **No Happy Eyeballs.** `dns.lookup` returns ONE address and the socket now
//     dials only that, so a host whose first address is transiently unreachable
//     fails where `autoSelectFamily` would have fallen back to another. That is
//     inherent to pinning: the whole point is that the address cannot change
//     between the check and the connect, and a fallback address is one that was
//     never validated.
//
// **Why undici's own `fetch` and not the global one — and this is BELT AND
// BRACES, not a proven necessity.** Mutation-tested: swapping `fetchImpl` back to
// the global `fetch` leaves every assertion in `feedFetcherRebind.test.ts` green,
// because Node 26's internal undici happens to accept an `Agent` from undici 8.
// So the import is not load-bearing TODAY and is documented as untested rather
// than left looking covered.
//
// It is kept because the dispatcher contract is duck-typed across versions and
// the failure mode is silent: a Node upgrade whose internal undici stops
// recognising this Agent would ignore the option, and the SSRF pin would still be
// here, still look right, and do nothing. Importing both halves from one package
// makes them the same version by construction. `feedFetcherRebind.test.ts` is the
// detector if that ever changes — an ignored dispatcher re-resolves the hostname
// and the test goes red.
// **BOTH callback forms are required, and answering only the triple silently
// fails.** Node's `net.connect` may call a custom `lookup` with `{ all: true }`,
// which expects an ARRAY of `{ address, family }`; answering with the
// `(err, address, family)` triple in that case leaves the address `undefined` and
// the connection dies with `ERR_INVALID_IP_ADDRESS: Invalid IP address:
// undefined`.
//
// Which form arrives depends on the Node and undici versions, so both are
// handled. undici's own pinning helper in `lib/core/connect.js` branches on
// exactly this.
const pinnedDispatcher = (address: string, family: number): Agent =>
  new Agent({
    connect: {
      // The parameters are annotated because this branch's `tsconfig` reaches
      // this file under `noImplicitAny` where main's did not: our `FetchDeps`
      // makes the surrounding generic inference give up, so undici's own
      // `LookupFunction` no longer flows in contextually.
      lookup: (
        _hostname: string,
        options: { all?: boolean } | undefined,
        callback: (err: NodeJS.ErrnoException | null, address: string, family: number) => void,
      ) => {
        if (options?.all) (callback as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address, family }])
        else callback(null, address, family)
      },
    },
  })

// Every request instant of the last REDDIT_SPACING_MS per group, sent or reserved.
// All of them and not the newest: a background slot can sit a minute ahead, and
// an interactive caller has to find the free gap before it.
const slotsPerHost = new Map<string, number[]>()

// The spacing key. Every host in the Reddit class collapses onto one key, so
// they share one budget; every other host is its own key exactly as before.
//
// Identity for everything outside the Reddit class, which is what keeps this
// change from touching the spacing of unrelated hosts.
// No production importer: exported so its unit test drives it directly (#112).
export const hostGroupOf = (hostname: string): string =>
  isRedditHostname(hostname) ? 'group:reddit' : hostname

// The Reddit budget is a BACKGROUND-only rate. An interactive caller falls back
// to the ordinary per-host floor, which is the difference between a save that
// returns promptly and one that hangs for a minute.
const spacingFor = (group: string, scope: FetchScope): number =>
  group === 'group:reddit' && scope === 'background' ? REDDIT_SPACING_MS : PER_HOST_SPACING_MS

const liveSlots = (group: string, now: number): number[] => {
  const live = (slotsPerHost.get(group) ?? [0]).filter((at) => at > now - REDDIT_SPACING_MS)
  slotsPerHost.set(group, live)
  return live
}

const firstGap = (slots: number[], from: number): number =>
  [...slots]
    .sort((a, b) => a - b)
    .reduce((at, slot) => (Math.abs(slot - at) < PER_HOST_SPACING_MS ? slot + PER_HOST_SPACING_MS : at), from)

const releaseSlot = (group: string, at: number): void => {
  const slots = slotsPerHost.get(group) ?? []
  const index = slots.indexOf(at)
  if (index !== -1) slots.splice(index, 1)
}

// Record that a request just went out for this group, without waiting. Used for
// the second and later hops of one `guardedFetch` call, which deliberately do
// not re-pay the budget but must still count against the next caller.
const stampGroup = (group: string, deps: FetchDeps): void => {
  const now = deps.now()
  liveSlots(group, now).push(now)
}

// Reserves the caller's outbound slot BEFORE sleeping so concurrent callers
// that converge on the same host group (for example via an unstored cross-host
// redirect during a parallel poll cycle or OPML import) queue cleanly instead
// of waking and firing together. `hostPool.ts` still serializes known hosts
// upfront; this closes the remaining redirect race in one place.
//
// SCOPE CHANGES ONLY THE WAIT, NEVER THE WRITE. An interactive fetch takes the
// first gap PER_HOST_SPACING_MS from every other slot, and still records its
// own, because it really does put a request on the wire. The consequence is
// deliberate: an interactive Reddit request pushes the NEXT background slot
// back, which is honest about what left the machine. A background slot already
// reserved does not move.
const politeWait = async (group: string, scope: FetchScope, deps: FetchDeps): Promise<void> => {
  // An `abort` listener added after the abort never fires, so a slot taken here
  // would never be released.
  if (deps.signal?.aborted) return
  const now = deps.now()
  const slots = liveSlots(group, now)
  const spacing = spacingFor(group, scope)
  const at = spacing === PER_HOST_SPACING_MS ? firstGap(slots, now) : Math.max(now, Math.max(...slots) + spacing)
  slots.push(at)
  if (at === now) return
  deps.onQueued?.()
  let release = () => {}
  const aborted = new Promise<void>((resolve) => {
    release = () => {
      releaseSlot(group, at)
      resolve()
    }
  })
  deps.signal?.addEventListener('abort', release, { once: true })
  try {
    await Promise.race([deps.sleep(at - now), aborted])
  } finally {
    deps.signal?.removeEventListener('abort', release)
  }
}

// Read the response body up to `cap` bytes. The Buffer form is the ground
// truth; the string form is `decodeText` of it. Binary callers (favicons)
// MUST take the Buffer — decoding to text silently corrupts image bytes.
const readCappedBuffer = async (res: Response, cap: number): Promise<Buffer> => {
  const reader = res.body?.getReader()
  if (!reader) return Buffer.alloc(0)
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > cap) {
      await reader.cancel()
      throw new Error(`response body exceeds cap (${cap} bytes)`)
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

// How far into a body a charset may be declared, which is the HTML standard's figure.
const CHARSET_HEAD_BYTES = 1024

const isMostlyUtf8 = (bytes: Buffer): boolean => {
  if (isUtf8(bytes)) return true
  const text = bytes.toString('utf8')
  let wholeMinusBroken = 0
  // Counted in place: a match array holds one string per character, for a body of up to 5 MB.
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === 0xfffd) wholeMinusBroken--
    else if (code > 0x7f) wholeMinusBroken++
  }
  return wholeMinusBroken > 0
}

/**
 * A text body as a string: a byte order mark decides, then the `Content-Type`
 * charset, then the XML declaration (for a page, also a meta tag), then UTF-8. A
 * label nobody knows is passed over, so this never throws.
 *
 * BYTES THAT ARE MOSTLY UTF-8 ARE READ AS UTF-8, whatever the label says: outside
 * ASCII, more whole characters than broken ones. Text in another charset is almost
 * never that, while a server that puts one default label on every file is ordinary.
 * Those feeds are stored correctly today, and obeying the label would garble them and
 * change the hash of every item whose guid or link is not plain ASCII, which stores it
 * a second time. One character cut in half must not do that to the whole feed.
 */
const decodeText = (bytes: Buffer, contentType: string | null, html: boolean): string => {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)

  const head = bytes.toString('latin1', 0, CHARSET_HEAD_BYTES)
  const utf8Mark = head.startsWith('\xef\xbb\xbf')
  // Markup in UTF-16 has a zero byte beside every `<`. Text in any other charset has none.
  const wide = head.includes('\0')
  // Plain ASCII goes on to the labels, because ISO-2022-JP is ASCII until it is decoded.
  if (utf8Mark || (!wide && !isAscii(bytes) && isMostlyUtf8(bytes))) return bytes.toString('utf8')

  const labels = [
    contentType?.match(/;\s*charset\s*=\s*["']?([^\s"';]+)/i)?.[1],
    head.match(/^\s*<\?xml\s[^>]*?\bencoding\s*=\s*["']([^"']+)["']/i)?.[1],
    html ? head.match(/<meta\s[^>]*?\bcharset\s*=\s*["']?\s*([^\s"'/>;]+)/i)?.[1] : undefined,
  ]
  for (const label of labels) {
    if (!label) continue
    let decoder: TextDecoder
    try {
      decoder = new TextDecoder(label)
    } catch {
      continue
    }
    // A UTF-16 label on 8-bit text is wrong by the bytes themselves.
    if (decoder.encoding.startsWith('utf-16') && !wide) continue
    return decoder.decode(bytes)
  }
  return bytes.toString('utf8')
}

type GuardedFetchOpts = { bodyMode?: 'text' | 'html' | 'binary'; timeoutMs?: number }

// The single fetch boundary. The trailing options bag carries `bodyMode`
// ('text' default → string body; 'html' → the same, and a meta tag may name the
// charset; 'binary' → raw Buffer, for image bytes) and a
// per-call `timeoutMs` (default the 10s feed ceiling). The favicon calls
// pass their own shorter timeout. Overloads narrow the body type to the caller's
// chosen mode.
//
// `scope` is REQUIRED and has no default, on purpose. A default would pick a
// side for every call site that forgot to state one: `'background'` would put a
// user's save behind a 60-second sleep, and `'interactive'` would quietly
// dissolve the budget the poll cycle depends on. Neither failure raises a
// compile error or breaks a test. Required makes a forgotten call site a `tsc`
// error instead. `PerFeedResult.rateLimited` (scopeRefresh.ts)
// carries the same discipline for the same reason.
async function guardedFetch(
  rawUrl: string,
  headers: Record<string, string>,
  cap: number,
  deps: FetchDeps,
  scope: FetchScope,
  opts?: { bodyMode?: 'text' | 'html'; timeoutMs?: number },
): Promise<{ res: Response; finalUrl: string; body?: string }>
async function guardedFetch(
  rawUrl: string,
  headers: Record<string, string>,
  cap: number,
  deps: FetchDeps,
  scope: FetchScope,
  opts: { bodyMode: 'binary'; timeoutMs?: number },
): Promise<{ res: Response; finalUrl: string; body?: Buffer }>
async function guardedFetch(
  rawUrl: string,
  headers: Record<string, string>,
  cap: number,
  deps: FetchDeps,
  scope: FetchScope,
  opts?: GuardedFetchOpts,
): Promise<{ res: Response; finalUrl: string; body?: string | Buffer }> {
  const binary = opts?.bodyMode === 'binary'
  const timeoutMs = opts?.timeoutMs ?? FETCH_TIMEOUT_MS
  // The caller's signal, when there is one, is checked at every point this
  // loop is about to spend real time: before a DNS resolve, after the
  // politeness sleep (seconds, or minutes for a background Reddit fetch, during
  // which the caller may well have given up) and before following a redirect.
  // Without these the abort would only be noticed by an in-flight fetch, so a
  // cancelled attempt sitting in politeWait would still go on to make its request.
  const abortedError = () => new Error('fetch aborted by caller')
  let current = rawUrl
  // AC 10: the budget is charged ONCE PER CALL per host group, never once per
  // redirect hop.
  //
  // `politeWait` sits inside this loop, so an unguarded per-hop charge would let
  // one feed iteration wait up to MAX_REDIRECTS + 1 times the group's spacing.
  // At 60s that is 360s of sleeping inside a single feed iteration, which stalls
  // the whole sequential cycle behind one slow host. There was no mechanism for
  // this before: the loop had no notion of "already charged".
  //
  // Tracked per GROUP rather than as a single boolean, so a redirect that
  // crosses to a genuinely different host still pays that host's politeness.
  // Redirects among reddit.com subdomains collapse to one group and so charge
  // once, which is the case that motivated the rule.
  const chargedGroups = new Set<string>()
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (deps.signal?.aborted) throw abortedError()
    // EVERY HOP validates and pins its own address. A redirect is a new origin
    // and gets no inheritance from the one before it.
    const { url, address, family } = await assertSafeUrl(current, deps)
    const group = hostGroupOf(url.hostname)
    if (!chargedGroups.has(group)) {
      chargedGroups.add(group)
      await politeWait(group, scope, deps)
    } else {
      // Already charged on this call, so no WAIT. But the group is still stamped,
      // because a request is about to leave the machine and the next caller must
      // pace from THAT instant, not from the first hop's.
      //
      // Two ways this bites without the stamp. A chain that leaves the Reddit
      // group and comes back (reddit → other host → reddit) fires its second
      // Reddit request seconds after the first, which per-call charging intends,
      // but leaves the map anchored to hop 1, so the NEXT background fetch can
      // go out under 60s after the chain's last Reddit request. And a slow
      // multi-hop chain on one group, at 10s per hop, can trail its own stamp by
      // most of a minute.
      stampGroup(group, deps)
    }
    if (deps.signal?.aborted) throw abortedError()
    // The dispatcher is per-hop and closed in `finally` below. An Agent owns a
    // connection pool, so one left open holds a socket and a keep-alive timer;
    // at one per feed per poll cycle that is a leak with a schedule attached.
    const dispatcher = pinnedDispatcher(address, family)
    // The wire-time log line (AC 10). Stamped at the instant the request leaves
    // the machine, which is the ONLY point in the system where this budget is
    // observable: `lastPolledAt` is captured before the fetch and cannot measure
    // it. Without this there is no way to check the budget in production at all.
    deps.onWireFetch?.(group, url.hostname, deps.now())
    let res: Response
    try {
      res = await deps.fetchImpl(url.toString(), {
        headers: { 'User-Agent': USER_AGENT, ...headers },
        redirect: 'manual',
        // Composed, not replaced: the per-hop ceiling still applies on its own
        // when the caller passes no signal, and when it does, whichever fires
        // first wins.
        signal: deps.signal ? AbortSignal.any([deps.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
        // Not in the standard `RequestInit`, which is why this needs the cast:
        // it is undici's own extension, honoured by the `fetch` imported from
        // the same package. A stubbed `fetchImpl` in a test simply ignores it.
        dispatcher,
      } as RequestInit)
    } catch (err) {
      await dispatcher.destroy().catch(() => {})
      throw err
    }
    // ⚠ **DO NOT tear this down with a bare `close()` and no body release.**
    // The first version did, and claimed "the body is read first where there is
    // one", which is false for the two exits below that hand `res` back without
    // reading it. `close()` waits for in-flight requests, and a response whose
    // body is never read is never complete — so it blocked until the request's own
    // AbortSignal fired.
    //
    // Both halves are here and EITHER ONE alone is sufficient, measured: keeping
    // `releaseBody()` while reverting to `close()` is fast, and keeping `destroy()`
    // while dropping `releaseBody()` is fast. Only removing both is slow. They are
    // kept together because they say different things — release the body because
    // nothing will read it, destroy the pool because nothing else will use it —
    // and the tests pin the observable contract ("returns promptly") rather than
    // either mechanism, so neither is load-bearing on its own.
    //
    // Measured through this function against a local server, 80 KiB body:
    // 302 → 10,011ms and 500 → 10,004ms with `close()`, versus 0-1ms with
    // `destroy()` or with the body cancelled first. Small bodies hid it entirely:
    // anything under undici's 64 KiB stream high-water mark is buffered eagerly
    // and completes on its own, which is why every existing test stayed green.
    //
    // The cost was not theoretical. `runPollCycle` walks feeds SERIALLY, and
    // `faviconResolver` asks every origin for `/favicon.ico` — a site without one
    // answers with an HTML 404 page that is routinely over 64 KiB. At 20 feeds
    // backfilled per cycle that is minutes of pure teardown, added to a cycle that
    // already runs long. Payload's runner extends its own processing lease while
    // the job is alive, so the length alone no longer makes the job selectable by
    // a second runner, but it is still minutes of wall clock spent on nothing.
    const releaseBody = async () => {
      // The returned `res` therefore carries status and headers only, which is all
      // any caller on these paths reads. Cancelling here rather than leaving the
      // stream live also removes the trap where reading it after teardown throws.
      await res.body?.cancel().catch(() => {})
    }
    try {
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location')
        await releaseBody()
        if (!location) return { res, finalUrl: current }
        current = new URL(location, url).toString()
        continue
      }
      if (res.status === 304 || !res.ok) {
        await releaseBody()
        return { res, finalUrl: current }
      }
      const bytes = await readCappedBuffer(res, cap)
      const body = binary ? bytes : decodeText(bytes, res.headers.get('content-type'), opts?.bodyMode === 'html')
      return { res, finalUrl: current, body }
    } finally {
      // Swallowed on purpose: a pool that fails to tear down is not a fetch
      // failure, and throwing here would replace a good result (or a meaningful
      // error) with a teardown detail. `finally` covers the `continue` too, so a
      // redirect chain releases each hop's pool as it leaves it rather than
      // holding all five open to the end.
      await dispatcher.destroy().catch(() => {})
    }
  }
  throw new Error(`redirect cap exceeded (${MAX_REDIRECTS})`)
}

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex')

// guid → link → title+published: the guidHash chain from the phase plan.
// No production importer: exported so its unit test drives it directly (#112).
export const itemGuidHash = (item: {
  guid?: string
  link?: string
  title?: string
  isoDate?: string
  pubDate?: string
}): string => {
  if (item.guid) return sha256(`guid:${item.guid}`)
  if (item.link) return sha256(`link:${item.link}`)
  return sha256(`tp:${item.title ?? ''}|${item.isoDate ?? item.pubDate ?? ''}`)
}

// Below the 40,000 characters Payload allows a textarea with no `maxLength` of its
// own, which `Items.summary` is. One character over and the whole item is refused.
const SUMMARY_MAX = 39_999

const shortenSummary = (text: string | undefined): string | undefined => {
  if (!text || text.length <= SUMMARY_MAX) return text
  const cut = text.slice(0, SUMMARY_MAX)
  // A cut inside a surrogate pair leaves half a character, so drop that half.
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut
}

// xml2js gives an element with attributes and no text as an object: an empty
// `<guid isPermaLink="false"/>` is one. Hashing it throws, and Payload refuses it in a
// text field, so it reads as absent.
const textOf = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

// Every relative link in a feed copies the base and parses it again, and a host name of
// many different characters is slow to parse. Without limits, a body under the cap can
// use gigabytes or minutes.
const LINK_MAX = 1_024
// The longest name DNS allows.
const HOST_MAX = 253

// The site the feed names, when that is a web address, or where the feed came from.
const linkBase = (siteUrl: string | undefined, feedUrl: string): string | undefined => {
  for (const url of [siteUrl, feedUrl]) {
    if (!url || url.length > LINK_MAX || !/^https?:/i.test(url.trim()) || !URL.canParse(url)) continue
    const { href, hostname } = new URL(url)
    if (href.length <= LINK_MAX && hostname.length <= HOST_MAX) return href
  }
  return undefined
}

// A full link stays exactly as published, and so does a relative one over the limits.
const absoluteLink = (link: string | undefined, base: string | undefined): string | undefined => {
  if (!link || !base || link.length > LINK_MAX) return link
  // `new URL` drops these characters, so they must not hide a scheme or a host from the checks.
  const seen = link.replace(/[\t\n\r]/g, '').replace(/^[\0-\x20]+/, '')
  if (/^[a-z][a-z\d+.-]*:/i.test(seen) || /^[\\/]{2,}[^\\/?#]{257}/.test(seen)) return link
  return URL.canParse(link, base) ? new URL(link, base).toString() : link
}

type AtomEntry = Record<string, unknown[] | undefined>
type AtomItem = { pubDate?: string; atom?: true }

// `parseItemAtom` is a real method of rss-parser that its types leave out.
const AtomParser = Parser as unknown as new () => ParserType & { parseItemAtom(entry: AtomEntry): AtomItem }

/**
 * rss-parser calls `toISOString()` on an Atom date with no guard, so one entry with
 * an unreadable date throws and the whole feed is lost. This hides such a date from
 * it, so that entry alone goes without. The raw text is then put back as `pubDate`,
 * which is what rss-parser itself does for an RSS date it cannot read: it is not
 * stored, but it keeps two entries with one title apart in `itemGuidHash`.
 */
class FeedParser extends AtomParser {
  parseItemAtom(entry: AtomEntry): AtomItem {
    const unreadable = (dates: unknown[] | undefined): string | undefined => {
      const date = dates?.[0]
      return typeof date === 'string' && Number.isNaN(new Date(date).getTime()) ? date : undefined
    }
    const published = unreadable(entry.published)
    const updated = unreadable(entry.updated)
    const item = super.parseItemAtom({
      ...entry,
      published: published === undefined ? entry.published : undefined,
      updated: updated === undefined ? entry.updated : undefined,
    })
    item.pubDate ||= published || updated
    item.atom = true
    return item
  }
}

// The XML parser reads a declaration again from its start for each character in it, so its work is
// the square of the length. A comment, CDATA and DOCTYPE do not cost this. The parser allows white
// space between `<` and `!`.
const DECLARATION = /<[ \t\r\n]*!(?!--|\[CDATA\[|DOCTYPE)[^>]*/gi
const DECLARATION_WORK_MAX = 5_000 ** 2

const refuseLongDeclarations = (body: string): void => {
  let work = 0
  for (const [declaration] of body.matchAll(DECLARATION)) work += declaration.length ** 2
  if (work > DECLARATION_WORK_MAX) throw new Error('The declarations in this feed are too long to read')
}

/**
 * RFC 9110 `Retry-After`, in both permitted forms, resolved against `now`.
 *
 * Returns null for anything we cannot act on: an absent header, a value that
 * parses to neither form, or an instant at or before `now`. Null is the safe
 * answer everywhere it is consumed — the caller falls back to its own polling
 * interval, which is never shorter than the interval it would have used anyway.
 *
 * ORDER MATTERS: the delta-seconds form is tested BEFORE the date form on
 * purpose. `Date.parse('120')` succeeds in V8 and yields the year 120, so
 * checking the date form first would turn `Retry-After: 120` into an instant
 * roughly 1900 years in the past, which then reads as "already past" and
 * silently discards a header the host did send.
 *
 * No production importer: exported so its unit test drives it directly (#112).
 */
export const parseRetryAfter = (raw: string | null | undefined, now: Date): Date | null => {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null

  // Form 1: delta-seconds. Digits only, so a leading sign or a decimal point
  // is rejected rather than coerced.
  if (/^\d+$/.test(trimmed)) {
    const at = new Date(now.getTime() + Number(trimmed) * 1000)
    return at > now ? at : null
  }

  // Form 2: HTTP-date.
  const ms = Date.parse(trimmed)
  if (Number.isNaN(ms)) return null
  const at = new Date(ms)
  return at > now ? at : null
}

// `scope` rides on the feed object rather than as a positional argument, which
// keeps the optional `deps` parameter last for every existing caller.
//
// `discover` is for the add path: a body that is no feed is read as a page for the feed
// link, so the same page is not asked for again. Only the link leaves this function. The
// body must never be on the result, which callers log and store parts of.
export const fetchFeed = async (
  feed: { url: string; etag?: string | null; lastModified?: string | null; scope: FetchScope; discover?: boolean },
  deps: FetchDeps = defaultDeps,
): Promise<FetchResult> => {
  try {
    const conditional: Record<string, string> = {}
    if (feed.etag) conditional['If-None-Match'] = feed.etag
    if (feed.lastModified) conditional['If-Modified-Since'] = feed.lastModified

    const { res, finalUrl, body: bytes } = await guardedFetch(feed.url, conditional, FEED_BODY_CAP, deps, feed.scope, {
      bodyMode: 'binary',
    })
    const contentType = res.headers.get('content-type')
    const body = bytes && decodeText(bytes, contentType, false)

    if (res.status === 304) return { status: 304, notModified: true, resolvedUrl: finalUrl }
    if (!res.ok || !bytes || !body) {
      // Extracted here, next to the response, for the same reason `etag` and
      // `lastModified` are: `res` exists nowhere else. Resolved to an absolute
      // instant now rather than passed on raw, so no caller has to re-derive
      // "when" from a delta measured at a moment it does not have.
      //
      // GATED ON 429 DELIBERATELY. `Retry-After` is also legal on a 503 and on
      // a 3xx, and this branch catches both (`guardedFetch` uses
      // `redirect: 'manual'`). The spec puts honouring it on a 503 explicitly
      // out of scope, so populating the field there would leave a loaded gun
      // for a later phase: one `if (result.retryAfter)` written outside the
      // rate-limit branch would silently start obeying 503 backoff.
      const retryAfter =
        res.status === 429 ? parseRetryAfter(res.headers.get('retry-after'), new Date()) : null
      return {
        status: res.status,
        notModified: false,
        resolvedUrl: finalUrl,
        error: `HTTP ${res.status}`,
        ...(retryAfter ? { retryAfter } : {}),
      }
    }

    // Parsed in its OWN try, so a body that arrived but could not be read as a
    // feed keeps the real HTTP status instead of collapsing to the outer
    // catch's `status: 0`.
    //
    // `status === 0` means "never reached the host" and callers act on that:
    // `pollFeeds` clears `rateLimitedAt` only for an outcome that RESOLVED a
    // fetch, so folding a parse failure into 0 would strand the rate-limit mark
    // on the exact shape a Cloudflare-fronted host fails with — an HTTP 200
    // carrying a "Just a moment..." challenge page rather than XML. That feed
    // would then wear no failing mark while delivering nothing.
    let parsed: Awaited<ReturnType<FeedParser['parseString']>>
    try {
      refuseLongDeclarations(body)
      // A new parser for each body. After text behind the end of one feed, xml2js reads the next
      // one without stopping at its errors, and a few thousand wrong tags then take many seconds.
      parsed = await new FeedParser().parseString(body)
    } catch (err) {
      return {
        status: res.status,
        notModified: false,
        resolvedUrl: finalUrl,
        error: err instanceof Error ? err.message : String(err),
        // Decoded again as a page, because a meta tag may name the charset.
        ...(feed.discover && bytes.length <= HTML_BODY_CAP
          ? { discovered: findFeedLink(decodeText(bytes, contentType, true), finalUrl) }
          : {}),
      }
    }
    const siteUrl = textOf(parsed.link)
    const base = linkBase(siteUrl, finalUrl)
    const firstTitles = new Map<string, string | undefined>()
    const sharedLinks = new Set<string>()
    const items: ParsedItem[] = ((parsed.items ?? []) as Record<string, unknown>[]).map((it) => {
      const guid = textOf(it.guid)
      const link = textOf(it.link)
      const title = textOf(it.title)
      const isoDate = textOf(it.isoDate)
      // The RAW link is hashed: the stored hashes were made from it.
      const guidHash = itemGuidHash({ guid, link, title, isoDate, pubDate: textOf(it.pubDate) })
      if (it.atom && link) {
        if (!firstTitles.has(guidHash)) firstTitles.set(guidHash, title)
        else if (firstTitles.get(guidHash) !== title) sharedLinks.add(guidHash)
      }
      return {
        guidHash,
        guid,
        url: absoluteLink(link, base),
        title,
        author: textOf(it.creator) ?? textOf(it.author),
        summary: shortenSummary(textOf(it.contentSnippet) ?? textOf(it.summary)),
        publishedAt: isoDate,
      }
    })
    for (const item of items) {
      // From the hash of the link, so that a long link is not copied for every entry.
      if (sharedLinks.has(item.guidHash)) item.sharedLinkHash = sha256(`shared:${item.guidHash}|${item.title ?? ''}`)
    }

    return {
      status: res.status,
      notModified: false,
      items,
      feedTitle: textOf(parsed.title),
      feedDescription: textOf(parsed.description),
      siteUrl,
      etag: res.headers.get('etag') ?? undefined,
      lastModified: res.headers.get('last-modified') ?? undefined,
      resolvedUrl: finalUrl,
    }
  } catch (err) {
    return { status: 0, notModified: false, error: err instanceof Error ? err.message : String(err) }
  }
}

// One attribute of a tag, as HTML reads it: a value without quotes ends at white
// space or `>`, so a slash before `>` belongs to the value. Whole attributes are
// matched, so `data-href` or a title that holds `href=` is never read as the href.
// A name starts only after a separator, which keeps a long tag to one pass.
const ATTRIBUTE = /(?<![^\s"'/])([^\s"'/>=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>][^\s>]*))/g

const hrefOf = (tag: string): string => {
  const href = [...tag.matchAll(ATTRIBUTE)].find(([, name]) => name.toLowerCase() === 'href')
  return decodeEntities(href?.[2] ?? href?.[3] ?? href?.[4]).trim()
}

// The first feed link a page names, resolved against the address the page came from.
const findFeedLink = (html: string, pageUrl: string): DiscoverResult => {
  // Only up to the last `>`: past it, each `<link` would search the rest of the page for one.
  const linkTags = html.slice(0, html.lastIndexOf('>') + 1).match(/<link\b[^>]*>/gi) ?? []
  for (const tag of linkTags) {
    if (!/rel=["']?alternate["']?/i.test(tag)) continue
    if (!/application\/(rss|atom)\+xml/i.test(decodeEntities(tag))) continue
    const href = hrefOf(tag)
    if (!href || href.length > LINK_MAX) continue
    const feedUrl = URL.parse(href, pageUrl)
    if (!feedUrl) break
    return { feedUrl: feedUrl.toString() }
  }
  return { error: 'no feed link found' }
}

// Autodiscovery: fetch an HTML page (capped) and find the first feed link.
export const fetchAndDiscover = async (
  pageUrl: string,
  scope: FetchScope,
  deps: FetchDeps = defaultDeps,
): Promise<DiscoverResult> => {
  try {
    const { res, finalUrl, body } = await guardedFetch(pageUrl, {}, HTML_BODY_CAP, deps, scope, { bodyMode: 'html' })
    if (!res.ok || !body) return { error: `HTTP ${res.status}` }
    return findFeedLink(body, finalUrl)
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

// A page's HTML: an article for extraction, or a site's front page when its
// <link rel="icon"> has to be scraped, which passes `FAVICON_TIMEOUT_MS`.
// Article URLs come from RSS <link> values, the same externally-supplied
// surface the SSRF guard above exists to close, so this goes through the
// identical guardedFetch (DNS-resolve-then-reject-private-ranges, per-host
// politeness, redirect re-validation) rather than a second, unguarded path.
export const fetchPageHtml = async (
  url: string,
  scope: FetchScope,
  deps: FetchDeps = defaultDeps,
  timeoutMs?: number,
): Promise<{ html: string; finalUrl: string } | { error: string; status?: number; finalUrl?: string }> => {
  try {
    const { res, finalUrl, body } = await guardedFetch(url, {}, HTML_BODY_CAP, deps, scope, { bodyMode: 'html', timeoutMs })
    if (!res.ok || !body) return { error: `HTTP ${res.status}`, status: res.status, finalUrl }
    return { html: body, finalUrl }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

const FAVICON_BODY_CAP = 512 * 1024
export const FAVICON_TIMEOUT_MS = 3_000

// Favicon bytes, through the SAME SSRF/redirect/politeness boundary as feeds,
// but binary-safe (raw Buffer, no UTF-8 decode) and on a short 3s ceiling so a
// slow origin can never dominate the poll cycle. `conditional` carries
// If-None-Match / If-Modified-Since for revalidation.
//
// `opts` carries the required `scope` and so lost its default: the bag can no
// longer be empty, which is what makes a caller that omits the scope a compile
// error rather than a silent guess.
export const fetchBinary = async (
  url: string,
  opts: { conditional?: Record<string, string>; scope: FetchScope },
  deps: FetchDeps = defaultDeps,
): Promise<{
  status: number
  notModified: boolean
  buffer?: Buffer
  etag?: string
  lastModified?: string
  contentType?: string
  finalUrl: string
  error?: string
}> => {
  try {
    const { res, finalUrl, body } = await guardedFetch(url, opts.conditional ?? {}, FAVICON_BODY_CAP, deps, opts.scope, {
      bodyMode: 'binary',
      timeoutMs: FAVICON_TIMEOUT_MS,
    })
    if (res.status === 304) return { status: 304, notModified: true, finalUrl }
    if (!res.ok || !body) return { status: res.status, notModified: false, finalUrl, error: `HTTP ${res.status}` }
    return {
      status: res.status,
      notModified: false,
      buffer: body,
      etag: res.headers.get('etag') ?? undefined,
      lastModified: res.headers.get('last-modified') ?? undefined,
      contentType: res.headers.get('content-type') ?? undefined,
      finalUrl,
    }
  } catch (err) {
    return { status: 0, notModified: false, finalUrl: url, error: err instanceof Error ? err.message : String(err) }
  }
}

// Exported so a caller that needs to add ONE field (a signal) can spread the
// real defaults rather than hand-rolling a second copy of them, which would
// drift the moment a dep is added here.
//
// A FROZEN COPY, not the live object. Exporting the object itself hands every
// consumer a write surface on the fetch boundary: `defaultFetchDeps.lookup = …`
// replaces the SSRF guard's resolver, and `defaultFetchDeps.signal = …` poisons
// every default fetch in the process, poll cycle included. Callers spread it
// (which copies), so freezing costs them nothing.
export const defaultFetchDeps: Readonly<FetchDeps> = Object.freeze({ ...defaultDeps })

// Test seam: internals worth asserting directly.
export const _internals = { assertSafeUrl, isForbiddenIp }
export type { FetchDeps }
