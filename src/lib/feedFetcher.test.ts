import { afterEach, describe, expect, it, vi } from 'vitest'

import { cpuMs, ONE_PASS_MS } from './__fixtures__/cpuTime'
import type { FetchDeps } from './feedFetcher'
import { _internals, fetchAndDiscover, fetchBinary, fetchFeed, fetchPageHtml, itemGuidHash, parseRetryAfter } from './feedFetcher'
import { FEED_URL_MAX } from './feedUrlLimit'

const RSS_FIXTURE = `<?xml version="1.0"?>
<rss version="2.0"><channel>
  <title>Ars Technica</title><link>https://arstechnica.com</link><description>Tech</description>
  <item><guid>tag:ars,1</guid><link>https://arstechnica.com/a1</link><title>First</title><pubDate>Wed, 16 Jul 2026 12:00:00 GMT</pubDate><description>one</description></item>
  <item><link>https://arstechnica.com/a2</link><title>NoGuid</title><pubDate>Wed, 16 Jul 2026 13:00:00 GMT</pubDate></item>
</channel></rss>`

const ATOM_FIXTURE = `<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>xkcd.com</title><link href="https://xkcd.com/"/><id>tag:xkcd</id>
  <entry><id>tag:xkcd,3111</id><title>Comic</title><link href="https://xkcd.com/3111/"/><updated>2026-07-16T00:00:00Z</updated></entry>
</feed>`

const publicLookup = async () => ({ address: '93.184.216.34' })

const mkDeps = (overrides: Partial<FetchDeps>): FetchDeps => ({
  fetchImpl: async () => new Response('', { status: 500 }),
  lookup: publicLookup,
  now: () => 1_000_000,
  sleep: async () => {},
  ...overrides,
})

const okResponse = (body: string, headers: Record<string, string> = {}) =>
  new Response(body, { status: 200, headers })

describe('fetchFeed', () => {
  it('parses RSS 2.0 and Atom fixtures', async () => {
    const rss = await fetchFeed(
      { url: 'https://feeds.example.com/rss', scope: 'background' },
      mkDeps({ fetchImpl: async () => okResponse(RSS_FIXTURE, { etag: '"abc"' }) }),
    )
    expect(rss.feedTitle).toBe('Ars Technica')
    expect(rss.items).toHaveLength(2)
    expect(rss.etag).toBe('"abc"')

    const atom = await fetchFeed(
      { url: 'https://xkcd.example.com/atom.xml', scope: 'background' },
      mkDeps({ fetchImpl: async () => okResponse(ATOM_FIXTURE) }),
    )
    expect(atom.feedTitle).toBe('xkcd.com')
    expect(atom.items).toHaveLength(1)
  })

  // AN ORIGIN THAT HONOURS CONDITIONAL REQUESTS, rather than one that answers
  // 304 unconditionally. It answers 304 only when the request actually carries
  // the matching validator, exactly as a real HTTP server does, so a fetch that
  // failed to send one gets the whole body back instead — and `notModified`,
  // which the poll cycle counts and the feed's bookkeeping turns on, is where
  // that difference shows up.
  const conditionalOrigin =
    (opts: { etag?: string; lastModified?: string; body: string }) =>
    async (_url: URL | RequestInfo, init?: RequestInit) => {
      const sent = new Headers((init?.headers as Record<string, string>) ?? {})
      const ifNoneMatch = sent.get('If-None-Match')
      const ifModifiedSince = sent.get('If-Modified-Since')
      if (opts.etag && ifNoneMatch === opts.etag) return new Response(null, { status: 304 })
      if (
        opts.lastModified &&
        ifModifiedSince &&
        Date.parse(ifModifiedSince) >= Date.parse(opts.lastModified)
      ) {
        return new Response(null, { status: 304 })
      }
      const headers: Record<string, string> = {}
      if (opts.etag) headers.etag = opts.etag
      if (opts.lastModified) headers['last-modified'] = opts.lastModified
      return okResponse(opts.body, headers)
    }

  it('revalidates with a stored ETAG, so an unchanged feed answers 304 instead of a body', async () => {
    const fetchImpl = conditionalOrigin({ etag: '"abc"', body: RSS_FIXTURE })

    const cold = await fetchFeed({ url: 'https://feeds.example.com/rss', scope: 'background' }, mkDeps({ fetchImpl }))
    expect(cold.notModified).toBe(false)
    expect(cold.etag).toBe('"abc"')

    const warm = await fetchFeed(
      { url: 'https://feeds.example.com/rss', etag: cold.etag, scope: 'background' },
      mkDeps({ fetchImpl }),
    )
    expect(warm.notModified).toBe(true)
    expect(warm.items).toBeUndefined()
  })

  it('revalidates with a stored LAST-MODIFIED when the feed offers no etag', async () => {
    // The second validator on its own. A feed serving only `Last-Modified` is
    // common, and dropping this header costs a full body on every poll.
    const lastModified = 'Wed, 16 Jul 2026 12:00:00 GMT'
    const fetchImpl = conditionalOrigin({ lastModified, body: RSS_FIXTURE })

    const warm = await fetchFeed(
      { url: 'https://feeds.example.com/rss', lastModified, scope: 'background' },
      mkDeps({ fetchImpl }),
    )

    expect(warm.notModified).toBe(true)
  })

  it('guidHash chain: guid outranks link, and link outranks title+published', () => {
    // The priority is observable only as an IDENTITY: a rung that outranks the
    // fields below it produces the hash of that rung's field alone. An inverted
    // chain moves both hashes, so each pair below is a real statement about
    // which field the code reached for.
    expect(itemGuidHash({ guid: 'g1', link: 'l1', title: 't1', isoDate: '2026-07-16' })).toBe(
      itemGuidHash({ guid: 'g1' }),
    )
    expect(itemGuidHash({ link: 'l1', title: 't1', isoDate: '2026-07-16' })).toBe(itemGuidHash({ link: 'l1' }))

    // The last rung reads BOTH of its fields, so a feed that reuses a title on
    // two dates still gets two ids.
    expect(itemGuidHash({ title: 't1', isoDate: '2026-07-16' })).not.toBe(
      itemGuidHash({ title: 't1', isoDate: '2026-07-17' }),
    )

    // And the three rungs never collide with each other on the same item.
    const rungs = [
      itemGuidHash({ guid: 'g1' }),
      itemGuidHash({ link: 'l1' }),
      itemGuidHash({ title: 't1', isoDate: '2026-07-16' }),
    ]
    expect(new Set(rungs).size).toBe(3)
  })

  it('SSRF: rejects metadata endpoint, localhost, private-range hostnames', async () => {
    for (const url of ['http://169.254.169.254/latest', 'http://127.0.0.1:9/feed']) {
      const res = await fetchFeed({ url, scope: 'background' }, mkDeps({}))
      expect(res.error).toMatch(/forbidden target/)
    }
    const privateHost = await fetchFeed(
      { url: 'https://internal.corp/feed', scope: 'background' },
      mkDeps({ lookup: async () => ({ address: '10.1.2.3' }) }),
    )
    expect(privateHost.error).toMatch(/forbidden target/)
    const badScheme = await fetchFeed({ url: 'ftp://example.com/feed', scope: 'background' }, mkDeps({}))
    expect(badScheme.error).toMatch(/forbidden scheme/)
  })

  it('SSRF: rejects a redirect hopping to a private target', async () => {
    const lookups: Record<string, string> = {
      'public.example.com': '93.184.216.34',
      'evil.example.com': '192.168.1.1',
    }
    const res = await fetchFeed(
      { url: 'https://public.example.com/feed', scope: 'background' },
      mkDeps({
        lookup: async (host) => ({ address: lookups[host] ?? '93.184.216.34' }),
        fetchImpl: async (url) =>
          String(url).includes('public.example.com')
            ? new Response(null, { status: 302, headers: { location: 'https://evil.example.com/feed' } })
            : okResponse(RSS_FIXTURE),
      }),
    )
    expect(res.error).toMatch(/forbidden target: evil.example.com/)
  })

  it('aborts on oversized bodies', async () => {
    const big = 'x'.repeat(6 * 1024 * 1024)
    const res = await fetchFeed(
      { url: 'https://feeds.example.com/huge', scope: 'background' },
      mkDeps({ fetchImpl: async () => okResponse(big) }),
    )
    expect(res.error).toMatch(/exceeds cap/)
  })
})

describe('fetchAndDiscover', () => {
  it('finds the alternate feed link and resolves relative hrefs', async () => {
    const html = `<html><head>
      <link rel="alternate" type="application/atom+xml" href="/atom.xml">
    </head><body>hi</body></html>`
    const res = await fetchAndDiscover(
      'https://daringfireball.example.net/',
      'interactive',
      mkDeps({ fetchImpl: async () => okResponse(html) }),
    )
    expect(res.feedUrl).toBe('https://daringfireball.example.net/atom.xml')
  })

  it('reports when no feed link exists', async () => {
    const res = await fetchAndDiscover(
      'https://example.com/',
      'interactive',
      mkDeps({ fetchImpl: async () => okResponse('<html><head></head></html>') }),
    )
    expect(res.error).toMatch(/no feed link/)
  })

  const discoverIn = (html: string) =>
    fetchAndDiscover('https://example.com/blog/', 'interactive', mkDeps({ fetchImpl: async () => okResponse(html) }))
  const FEED = 'rel="alternate" type="application/rss+xml"'

  it.each([
    ['&amp;', `<link ${FEED} href="/index.php?format=feed&amp;type=rss">`, '/index.php?format=feed&type=rss'],
    ['a number code', `<link ${FEED} href="/feed?a=1&#38;b=2&#x26;c=3">`, '/feed?a=1&b=2&c=3'],
    ['a code written twice, decoded once', `<link ${FEED} href="/feed?q=a&amp;amp;b">`, '/feed?q=a&amp;b'],
    ['a plain &', `<link ${FEED} href="/feed?format=feed&type=rss&copy=1">`, '/feed?format=feed&type=rss&copy=1'],
    ['no quotes', '<link rel=alternate type=application/rss+xml href=/index.xml title=Blog>', '/index.xml'],
    ['no quotes, last in the tag', '<link rel=alternate type=application/rss+xml href=/index.xml>', '/index.xml'],
    ['no quotes and &amp;', `<link ${FEED} href=/?format=feed&amp;type=rss>`, '/?format=feed&type=rss'],
    ['no quotes, then " />"', `<link ${FEED} href=https://example.com/feed/ />`, '/feed/'],
    ['no quotes, address ends in a slash', `<link ${FEED} href=https://example.com/feed/>`, '/feed/'],
    ['an apostrophe in double quotes', `<link ${FEED} href="/bob's/feed">`, "/bob's/feed"],
    ['a double quote in single quotes', `<link ${FEED} href='/feed?q="a"'>`, '/feed?q=%22a%22'],
    ['spaces around the sign', `<link ${FEED} href = "/feed">`, '/feed'],
    ['capital letters', `<LINK ${FEED} HREF="/feed">`, '/feed'],
    ['no space before href', `<link rel="alternate" type="application/rss+xml"href="/feed">`, '/feed'],
    ['data-href first', `<link ${FEED} data-href="/wrong" href="/feed">`, '/feed'],
    ['href= inside another value', `<link ${FEED} title="the href=/wrong feed" href="/feed">`, '/feed'],
    ['an empty href, then a good link', `<link ${FEED} href=""><link ${FEED} href="/feed">`, '/feed'],
    ['a blank href, then a good link', `<link ${FEED} href=" "><link ${FEED} href="/feed">`, '/feed'],
    ['a number code in the type', '<link rel="alternate" type="application/rss&#43;xml" href="/feed">', '/feed'],
    ['an address of 1,024 characters', `<link ${FEED} href="/${'a'.repeat(1_023)}">`, `/${'a'.repeat(1_023)}`],
    ['an address of 1,025 characters, then a good link', `<link ${FEED} href="/${'a'.repeat(1_024)}"><link ${FEED} href="/feed">`, '/feed'],
  ])('reads the feed address: %s', async (_label, html, path) => {
    expect(await discoverIn(html)).toEqual({ feedUrl: `https://example.com${path}` })
  })

  it.each([
    ['empty', 'href=""'],
    ['empty, no quotes', 'href='],
    ['broken', 'href="http://&#91;"'],
    ['broken, then a good link', `href="http://&#91;"><link ${FEED} href="/feed"`],
    ['only on data-href', 'data-href="/wrong"'],
  ])('reports no feed link when the address is %s', async (_label, href) => {
    expect(await discoverIn(`<link ${FEED} ${href}>`)).toEqual({ error: 'no feed link found' })
  })
})

// --- the loopback escape hatch (AC 28) ---------------------------------------
//
// Every case here is a mutant of the guard: flip one condition and the matching
// expectation must change. The two that carry the security weight are "production
// wins over the env var" and "the hatch is loopback-ONLY" — a bypass that also
// opened 169.254.0.0/16 would hand an SSRF the cloud metadata endpoint, which is
// the single worst thing this guard exists to stop.

describe('the loopback fetch escape hatch', () => {
  const { isForbiddenIp, assertSafeUrl } = _internals

  // `vi.stubEnv` rather than assigning `process.env.*` directly: @types/node
  // declares NODE_ENV readonly, so a direct write fails typecheck, and stubEnv
  // restores every key in one call instead of hand-rolling save/restore.
  const setEnv = (allow: string | undefined, nodeEnv: string | undefined) => {
    vi.stubEnv('ALLOW_LOOPBACK_FETCH', allow)
    vi.stubEnv('NODE_ENV', nodeEnv)
  }

  afterEach(() => vi.unstubAllEnvs())

  it('keeps loopback forbidden by default, with neither condition set', () => {
    setEnv(undefined, 'test')
    expect(isForbiddenIp('127.0.0.1')).toBe(true)
    expect(isForbiddenIp('::1')).toBe(true)
  })

  it('opens loopback when BOTH conditions hold', () => {
    setEnv('1', 'test')
    expect(isForbiddenIp('127.0.0.1')).toBe(false)
    expect(isForbiddenIp('127.1.2.3')).toBe(false)
    expect(isForbiddenIp('::1')).toBe(false)
    expect(isForbiddenIp('::ffff:127.0.0.1')).toBe(false)
  })

  it('stays shut in production even with the env var set', () => {
    setEnv('1', 'production')
    expect(isForbiddenIp('127.0.0.1')).toBe(true)
    expect(isForbiddenIp('::1')).toBe(true)
    expect(isForbiddenIp('::ffff:127.0.0.1')).toBe(true)
  })

  it('stays shut without the exact env var, even outside production', () => {
    setEnv(undefined, 'development')
    expect(isForbiddenIp('127.0.0.1')).toBe(true)
    setEnv('0', 'development')
    expect(isForbiddenIp('127.0.0.1')).toBe(true)
    // only the exact string '1' opens it — no truthiness coercion
    setEnv('true', 'development')
    expect(isForbiddenIp('127.0.0.1')).toBe(true)
  })

  it('FAILS CLOSED on an unset or unrecognised NODE_ENV, not just on production', () => {
    // The whole point of the allowlist. `!== 'production'` would treat every one
    // of these as permission to open, which puts any deployment that does not
    // set NODE_ENV one stray env var away from a live SSRF hatch.
    setEnv('1', undefined)
    expect(isForbiddenIp('127.0.0.1')).toBe(true)
    for (const env of ['staging', 'prod', 'PRODUCTION', 'Development', '']) {
      setEnv('1', env)
      expect(isForbiddenIp('127.0.0.1'), `NODE_ENV=${JSON.stringify(env)} must not open the hatch`).toBe(true)
    }
  })

  it('is loopback-ONLY: every other forbidden range stays shut with the hatch open', () => {
    setEnv('1', 'test')
    expect(isForbiddenIp('169.254.169.254')).toBe(true) // cloud metadata endpoint
    expect(isForbiddenIp('10.0.0.5')).toBe(true)
    expect(isForbiddenIp('172.16.4.2')).toBe(true)
    expect(isForbiddenIp('192.168.1.1')).toBe(true)
    expect(isForbiddenIp('100.64.0.1')).toBe(true) // CGNAT / Tailscale
    expect(isForbiddenIp('0.0.0.0')).toBe(true)
    expect(isForbiddenIp('fd00::1')).toBe(true)
    expect(isForbiddenIp('fe80::1')).toBe(true)
    expect(isForbiddenIp('::')).toBe(true)
    expect(isForbiddenIp('not-an-ip')).toBe(true)
  })

  it('blocks the IPv6 forms that carry a private IPv4 address inside them', () => {
    // FOUND BY REVIEW of the address-pinning change. These were reachable before
    // the pin too, but the pin makes the guard's verdict the FINAL word — the
    // socket now dials exactly what this function approved, with no second
    // resolution that might have landed somewhere else. So a gap here is dialled
    // faithfully.
    //
    // Each of these is a documented way to write an IPv4 destination as an IPv6
    // address, and `new URL()` normalizes the dotted forms into them: the reviewer
    // verified `http://[64:ff9b::10.0.0.1]/` becomes `64:ff9b::a00:1`, which the
    // old check waved through.
    setEnv(undefined, 'test')
    // NAT64 (RFC 6052). The WHOLE 64:ff9b::/32 well-known prefix is refused,
    // because the embedded address sits at a different offset for each permitted
    // prefix length and refusing the block is simpler and stricter.
    expect(isForbiddenIp('64:ff9b::a00:1')).toBe(true) // 10.0.0.1
    expect(isForbiddenIp('64:ff9b::7f00:1')).toBe(true) // 127.0.0.1
    expect(isForbiddenIp('64:ff9b::a9fe:a9fe')).toBe(true) // 169.254.169.254, cloud metadata
    expect(isForbiddenIp('64:ff9b:1::a00:1')).toBe(true) // RFC 8215 local-use prefix
    expect(isForbiddenIp('64:ff9b::8080:8080')).toBe(true) // a PUBLIC v4 inside the prefix
    // IPv4-compatible (deprecated, still routable by some stacks).
    expect(isForbiddenIp('::a00:1')).toBe(true)
    expect(isForbiddenIp('::7f00:1')).toBe(true)
    // 6to4 (RFC 3056): bits 16-48 are the IPv4 address.
    expect(isForbiddenIp('2002:a00:1::')).toBe(true) // 10.0.0.1
    expect(isForbiddenIp('2002:7f00:1::')).toBe(true) // 127.0.0.1
    // The LOW GROUP COMPRESSES AWAY when it is zero, which a two-group pattern
    // cannot match. `new URL('http://[2002:0a00:0000::]/')` really does serialize
    // to `2002:a00::`, so this is the shape that arrives, not a contrived one.
    expect(isForbiddenIp('2002:a00::')).toBe(true) // 10.0.0.0
    expect(isForbiddenIp('2002:c0a8::')).toBe(true) // 192.168.0.0
    expect(isForbiddenIp('2002:a9fe::')).toBe(true) // 169.254.0.0
    // 6to4 carrying a PUBLIC address stays reachable — the rule defers to the v4
    // ranges rather than refusing the whole block.
    expect(isForbiddenIp('2002:5db8:d822::')).toBe(false) // 93.184.216.34
    // READS THE RIGHT GROUPS, and this exact address is what proves it — picking
    // one that distinguishes took two attempts, which is the point.
    //
    // A mutation pass showed that reading groups 2-3 instead of 1-2 survived every
    // other assertion here: the wrong groups kept landing somewhere ALSO
    // forbidden (0.0.0.0/8), so the verdict was right for the wrong reason. The
    // first replacement failed the same way for the opposite reason — both
    // readings came out public.
    //
    // This one is constructed so the two readings DISAGREE about the verdict, not
    // merely about the address: groups 1-2 are 93.184.10.0 (public → allowed),
    // groups 2-3 are 10.0.0.1 (private → refused). Only the correct read answers
    // `false`.
    expect(isForbiddenIp('2002:5db8:a00:1::')).toBe(false)
  })

  it('blocks the HEX v4-mapped form, which is the only one a URL ever produces', () => {
    // THE ASSERTION THIS FILE WAS MISSING, and a mutation pass is what exposed it.
    //
    // Every older assertion here used the DOTTED spelling `::ffff:127.0.0.1` — and
    // that form never reaches this function from a URL at all. The WHATWG
    // serializer emits hex: `new URL('http://[::ffff:169.254.169.254]/').hostname`
    // is `[::ffff:a9fe:a9fe]`. So the hex path was the only thing standing between
    // a pasted feed URL and the cloud metadata endpoint, and deleting it left the
    // entire suite green.
    //
    // It used to be covered by ACCIDENT: the old code sliced the text after
    // `::ffff:` and re-checked it, `isIP('a9fe:a9fe')` returned 0, and the
    // fall-through refused everything unrecognised. Making the parse correct
    // removed the accident, so the case needs a test of its own.
    setEnv(undefined, 'test')
    expect(isForbiddenIp('::ffff:a9fe:a9fe')).toBe(true) // 169.254.169.254
    expect(isForbiddenIp('::ffff:7f00:1')).toBe(true) // 127.0.0.1
    expect(isForbiddenIp('::ffff:a00:1')).toBe(true) // 10.0.0.1
    expect(isForbiddenIp('::ffff:c0a8:1')).toBe(true) // 192.168.0.1
    // And the dotted spelling still works, since a resolver can hand one over
    // even though a URL will not.
    expect(isForbiddenIp('::ffff:169.254.169.254')).toBe(true)
    // A PUBLIC dotted v4-mapped address, which is the only assertion that proves
    // the dotted tail is really PARSED rather than merely refused. Mutation
    // showed that deleting the dotted handling left every other case green: an
    // unparsed address falls through to the fail-closed branch and still reads
    // `true`, so only a case that must come back `false` can tell them apart.
    expect(isForbiddenIp('::ffff:93.184.216.34')).toBe(false)
    // A PUBLIC v4-mapped address stays reachable, so this is not passing by
    // refusing every `::ffff:` address.
    expect(isForbiddenIp('::ffff:5db8:d822')).toBe(false) // 93.184.216.34
  })

  it('reads compressed, padded and fully expanded spellings as the same address', () => {
    // Compression and zero-padding are where a text-matching guard goes wrong, and
    // where the previous per-form regexes did. Comparing expanded groups makes
    // these identical by construction rather than by another pattern.
    setEnv(undefined, 'test')
    expect(isForbiddenIp('0:0:0:0:0:ffff:a00:1')).toBe(true) // fully expanded v4-mapped
    expect(isForbiddenIp('0000:0000:0000:0000:0000:ffff:0a00:0001')).toBe(true) // zero padded
    expect(isForbiddenIp('fe80:0:0:0:0:0:0:1')).toBe(true) // fully expanded link-local
    expect(isForbiddenIp('FE80::1')).toBe(true) // uppercase
    expect(isForbiddenIp('::FFFF:0A00:0001')).toBe(true)
  })

  it('refuses a malformed address rather than guessing at it', () => {
    // Fail closed, and BE HONEST ABOUT WHICH GUARD DOES IT. These inputs are
    // refused by the `isIP() === 0` fall-through, NOT by the expander: `isIP`
    // rejects them first, so `expandIpv6` never sees them.
    //
    // An address with a zone suffix, such as `fe80::1%eth0`, is what reaches the
    // expander's own refusal, and nothing here has one.
    setEnv(undefined, 'test')
    expect(isForbiddenIp('fe80::1::2')).toBe(true) // two compressions, not valid
    expect(isForbiddenIp('12345::1')).toBe(true) // group too long
    expect(isForbiddenIp('::ffff:999.999.999.999')).toBe(true)
    expect(isForbiddenIp('')).toBe(true)
    expect(isForbiddenIp('not-an-ip')).toBe(true)
  })

  it('blocks the whole fe80::/10 link-local range, not just addresses starting fe80', () => {
    // The old check was `startsWith('fe80')`, which is a /16 test standing in for
    // a /10. Link-local is fe80:: through febf::, so everything from fe90:: up was
    // waved through — and on a host with IPv6 those reach neighbours on the local
    // segment.
    setEnv(undefined, 'test')
    expect(isForbiddenIp('fe80::1')).toBe(true)
    expect(isForbiddenIp('fe90::1')).toBe(true)
    expect(isForbiddenIp('fea0::1')).toBe(true)
    expect(isForbiddenIp('febf:ffff::1')).toBe(true)
    // The edges of the range, which is where an off-by-one lives. fec0:: was
    // site-local, deprecated and NOT link-local, so it must stay outside this
    // rule; it is public as far as this guard is concerned.
    expect(isForbiddenIp('fec0::1')).toBe(false)
    expect(isForbiddenIp('fe7f::1')).toBe(false)
    // `fe8::1` is 0fe8::/16 and NOT link-local — a three-character group is a
    // different address from `fe80`. An earlier version made the fourth hex digit
    // optional and refused this one, which fails closed but wrongly: it would
    // reject a legitimate public feed.
    expect(isForbiddenIp('fe8::1')).toBe(false)
    expect(isForbiddenIp('fe::1')).toBe(false)
  })

  it('blocks IPv6 multicast', () => {
    setEnv(undefined, 'test')
    expect(isForbiddenIp('ff02::1')).toBe(true) // all nodes on the link
    expect(isForbiddenIp('ff05::1:3')).toBe(true) // site-local DHCP servers
    expect(isForbiddenIp('ff00::')).toBe(true)
  })

  it('leaves public addresses reachable either way', () => {
    setEnv('1', 'test')
    expect(isForbiddenIp('93.184.216.34')).toBe(false)
    setEnv(undefined, 'test')
    expect(isForbiddenIp('93.184.216.34')).toBe(false)
  })

  it('gates the whole assertSafeUrl path, not just the predicate', async () => {
    const deps = mkDeps({})
    setEnv('1', 'test')
    // Returns `{ url, address, family }` now rather than a bare URL: the address
    // is what the connection pins to (see `pinnedDispatcher`), so it travels with
    // the verdict instead of being re-derived — re-deriving it is the defect.
    const allowed = await assertSafeUrl('http://127.0.0.1:9999/feed.xml', deps)
    expect(allowed.url).toBeInstanceOf(URL)
    expect(allowed.address).toBe('127.0.0.1')
    setEnv(undefined, 'test')
    await expect(assertSafeUrl('http://127.0.0.1:9999/feed.xml', deps)).rejects.toThrow(/forbidden target/)
  })

  it('refuses an address over the limit before it reads or resolves it', async () => {
    const lookup = vi.fn(async () => ({ address: '93.184.216.34' }))
    const ofLength = (length: number) => 'https://example.com/'.padEnd(length, 'a')
    await expect(assertSafeUrl(ofLength(FEED_URL_MAX), mkDeps({ lookup }))).resolves.toMatchObject({ address: '93.184.216.34' })
    lookup.mockClear()

    await expect(assertSafeUrl(ofLength(FEED_URL_MAX + 1), mkDeps({ lookup }))).rejects.toThrow('address too long')
    expect(lookup).not.toHaveBeenCalled()
    // Not an address at all, so a parse would give another error.
    await expect(assertSafeUrl('['.padEnd(FEED_URL_MAX + 1, 'a'), mkDeps({ lookup }))).rejects.toThrow('address too long')
  })

  it('returns the address it validated, and its family, for the connection to pin to', async () => {
    // The three shapes that reach the socket. An IP literal must report ITS OWN
    // address rather than whatever a resolver would say, or a pinned literal
    // could still be steered by DNS — the one case that never had the bug and
    // must not acquire one.
    setEnv('1', 'test')
    const resolved = await assertSafeUrl(
      'http://example.com/feed.xml',
      mkDeps({ lookup: async () => ({ address: '93.184.216.34' }) }),
    )
    expect(resolved).toMatchObject({ address: '93.184.216.34', family: 4 })

    const v4Literal = await assertSafeUrl('http://93.184.216.34/feed.xml', mkDeps({}))
    expect(v4Literal).toMatchObject({ address: '93.184.216.34', family: 4 })

    // Bracketed in the URL, BARE in the address, family 6. The brackets are URL
    // syntax; handing them to the socket is `Invalid IP address`.
    const v6Literal = await assertSafeUrl('http://[2606:2800:220:1:248:1893:25c8:1946]/feed.xml', mkDeps({}))
    expect(v6Literal).toMatchObject({ address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 })
  })
})

// RFC 9110 Retry-After, both permitted forms (Reddit rate-limits spec, AC 4).
// The floor computed in `runPollCycle` is only as trustworthy as this parser:
// every value it wrongly accepts becomes a feed polled too soon, and every
// value it wrongly rejects silently degrades to the plain effective interval.
describe('parseRetryAfter', () => {
  const now = new Date('2026-08-06T12:00:00.000Z')

  it('reads the delta-seconds form', () => {
    // Date.parse('120') is the year 120 in V8, so testing the date form first
    // would read this as an instant ~1900 years ago and discard it.
    expect(parseRetryAfter('120', now)).toEqual(new Date('2026-08-06T12:02:00.000Z'))
  })

  it('reads the HTTP-date form', () => {
    expect(parseRetryAfter('Thu, 06 Aug 2026 12:30:00 GMT', now)).toEqual(
      new Date('2026-08-06T12:30:00.000Z'),
    )
  })

  it('rejects an already-past HTTP-date', () => {
    expect(parseRetryAfter('Thu, 06 Aug 2026 11:00:00 GMT', now)).toBeNull()
  })

  it('rejects a value at exactly now, which buys no delay', () => {
    expect(parseRetryAfter('0', now)).toBeNull()
    expect(parseRetryAfter('Thu, 06 Aug 2026 12:00:00 GMT', now)).toBeNull()
  })

  it('rejects unparseable, empty and absent values', () => {
    expect(parseRetryAfter('notanumber', now)).toBeNull()
    expect(parseRetryAfter('', now)).toBeNull()
    expect(parseRetryAfter('   ', now)).toBeNull()
    expect(parseRetryAfter(null, now)).toBeNull()
    expect(parseRetryAfter(undefined, now)).toBeNull()
  })

  it('rejects signed and fractional delta forms rather than coercing them', () => {
    expect(parseRetryAfter('-30', now)).toBeNull()
    expect(parseRetryAfter('12.5', now)).toBeNull()
    expect(parseRetryAfter('+60', now)).toBeNull()
  })

  it('tolerates surrounding whitespace', () => {
    expect(parseRetryAfter('  120  ', now)).toEqual(new Date('2026-08-06T12:02:00.000Z'))
  })

  it('accepts a very large delta, leaving the cap to the caller', () => {
    // Bounding is the poll cycle's job (BACKOFF_CAP_MINUTES), not the parser's.
    // The parser must report what the host actually said.
    const at = parseRetryAfter('999999', now)
    expect(at).toEqual(new Date(now.getTime() + 999999 * 1000))
  })
})

// The ONE line that reads the header, exercised through `fetchFeed` itself.
//
// WHY THIS BLOCK EXISTS. `parseRetryAfter` is tested above and the scheduler's
// use of the parsed value is tested in pollFeedsRateLimit.test.ts, but until
// these cases existed nothing joined the two: every poll-cycle test injects an
// already-parsed Date into a mocked FetchResult, so the extraction at the
// response boundary was never executed by the suite at all. A header-name typo,
// or a refactor moving the read above the `!res.ok` guard, would have shipped
// with 684 tests green and no host's Retry-After ever honoured again.
//
// AC 4 is also written in terms of header VALUES, not pre-parsed Dates, so this
// is where "both header forms" is actually proven end to end.
describe('fetchFeed: Retry-After at the response boundary', () => {
  const respondWith = (status: number, headers: Record<string, string> = {}) =>
    mkDeps({ fetchImpl: async () => new Response('nope', { status, headers }) })

  it('surfaces the delta-seconds form as an absolute instant', async () => {
    const before = Date.now()
    const res = await fetchFeed({ url: 'https://x.example.com/f', scope: 'background' }, respondWith(429, { 'retry-after': '120' }))

    expect(res.status).toBe(429)
    expect(res.retryAfter).toBeInstanceOf(Date)
    const delta = res.retryAfter!.getTime() - before
    expect(delta).toBeGreaterThan(119_000)
    expect(delta).toBeLessThanOrEqual(121_000)
  })

  it('surfaces the HTTP-date form', async () => {
    // A fixed date far enough ahead to stay in the future regardless of when
    // the suite runs, so this cannot rot into a flake.
    const res = await fetchFeed(
      { url: 'https://x.example.com/f', scope: 'background' },
      respondWith(429, { 'retry-after': 'Wed, 01 Jan 2098 00:00:00 GMT' }),
    )

    expect(res.retryAfter).toEqual(new Date('2098-01-01T00:00:00.000Z'))
  })

  it('leaves retryAfter undefined on a 429 carrying no header', async () => {
    const res = await fetchFeed({ url: 'https://x.example.com/f', scope: 'background' }, respondWith(429))

    expect(res.status).toBe(429)
    expect(res.retryAfter).toBeUndefined()
  })

  it('leaves retryAfter undefined when the header is unparseable', async () => {
    const res = await fetchFeed(
      { url: 'https://x.example.com/f', scope: 'background' },
      respondWith(429, { 'retry-after': 'notanumber' }),
    )

    expect(res.retryAfter).toBeUndefined()
  })

  it('does NOT populate retryAfter on a 503, which the spec puts out of scope', async () => {
    // The header is legal on a 503, and this branch catches every non-ok
    // status. Honouring it there is explicitly out of scope, so the field must
    // stay empty rather than becoming a footgun for a later phase.
    const res = await fetchFeed(
      { url: 'https://x.example.com/f', scope: 'background' },
      respondWith(503, { 'retry-after': '120' }),
    )

    expect(res.status).toBe(503)
    expect(res.retryAfter).toBeUndefined()
  })

  it('does not populate retryAfter on a successful response', async () => {
    const res = await fetchFeed(
      { url: 'https://feeds.example.com/rss', scope: 'background' },
      mkDeps({ fetchImpl: async () => okResponse(RSS_FIXTURE, { 'retry-after': '120' }) }),
    )

    expect(res.retryAfter).toBeUndefined()
  })
})

// A body that ARRIVED but could not be parsed is not a transport failure.
//
// `status === 0` is load-bearing downstream: `pollFeeds` clears `rateLimitedAt`
// only for an outcome that resolved a fetch, so folding a parse failure into 0
// would strand the rate-limit mark on the exact shape a Cloudflare-fronted host
// fails with — HTTP 200 carrying a challenge page instead of XML. The feed
// would wear no failing mark while delivering nothing.
describe('fetchFeed: an unparseable body keeps its real HTTP status', () => {
  it('reports 200, not 0, for a 200 carrying HTML instead of a feed', async () => {
    const res = await fetchFeed(
      { url: 'https://cf.example.com/f', scope: 'background' },
      mkDeps({ fetchImpl: async () => okResponse('<html><body>Just a moment...</body></html>') }),
    )

    expect(res.status).toBe(200)
    expect(res.error).toBeTruthy()
    expect(res.items).toBeUndefined()
  })

  it('still reports 0 for a genuine transport failure', async () => {
    // The paired negative: the distinction only means something if the other
    // side still collapses to 0.
    const res = await fetchFeed(
      { url: 'https://x.example.com/f', scope: 'background' },
      mkDeps({
        fetchImpl: async () => {
          throw new Error('getaddrinfo ENOTFOUND x.example.com')
        },
      }),
    )

    expect(res.status).toBe(0)
    expect(res.error).toMatch(/ENOTFOUND/)
  })
})

describe('fetchFeed: a page where a feed was expected', () => {
  it('gives the link it names only to a caller that asks, and never the page', async () => {
    const deps = mkDeps({
      fetchImpl: async () => okResponse('<html><link rel="alternate" type="application/rss+xml" href="/feed"><p>Hi</html>'),
    })
    const url = 'https://blog.example.com/'
    const answer = {
      status: 200,
      notModified: false,
      resolvedUrl: url,
      error: 'Unexpected close tag\nLine: 0\nColumn: 80\nChar: >',
    }
    expect({
      add: await fetchFeed({ url, scope: 'interactive', discover: true }, deps),
      poll: await fetchFeed({ url, scope: 'background' }, deps),
    }).toEqual({ add: { ...answer, discovered: { feedUrl: 'https://blog.example.com/feed' } }, poll: answer })
  })
})

// One place for whole-feed fetches of a body the publisher got slightly wrong.
const fetchBody = (body: BodyInit, headers: Record<string, string> = {}, url = 'https://odd.example/feeds/all.xml') =>
  fetchFeed(
    { url, scope: 'interactive' },
    mkDeps({ fetchImpl: async () => new Response(body, { status: 200, headers }) }),
  )
const rss = (items: string, channel = '<link>https://odd.example</link>') =>
  `<?xml version="1.0"?><rss version="2.0"><channel><title>Odd</title>${channel}${items}</channel></rss>`
const atom = (entries: string) =>
  `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Odd</title><link href="https://odd.example/"/>${entries}</feed>`

describe('fetchFeed: a very long summary', () => {
  // Payload refuses a textarea over 40,000 characters, counted as `.length`.
  it.each([
    ['RSS', (text: string) => rss(`<item><guid>1</guid><description>${text}</description></item>`)],
    ['Atom', (text: string) => atom(`<entry><title>1</title><content>${text}</content></entry>`)],
  ])('is shortened below the limit, and a normal one is not touched (%s)', async (_label, feed) => {
    const long = 'abcdefghi '.repeat(4_500)
    const [short] = (await fetchBody(feed('A normal summary.'))).items!
    const [cut] = (await fetchBody(feed(long))).items!

    expect(short.summary).toBe('A normal summary.')
    expect(cut.summary!.length).toBeLessThan(40_000)
    expect(cut.summary!.length).toBeGreaterThan(39_000)
    expect(long.startsWith(cut.summary!)).toBe(true)
  })

  it('is never cut through the middle of an emoji', async () => {
    // Each emoji is two characters, so one of these two puts the cut inside one.
    const pairs = '\u{1F600}'.repeat(25_000)
    for (const text of [pairs, `x${pairs}`]) {
      const [item] = (await fetchBody(rss(`<item><guid>1</guid><description>${text}</description></item>`))).items!
      expect(item.summary!.length).toBeLessThan(40_000)
      // Throws on half an emoji.
      expect(() => encodeURIComponent(item.summary!)).not.toThrow()
    }
  })
})

// THE STORED DEDUPE KEY. A changed hash makes an item the feed already holds look
// new, so every feed would fill with duplicates. These values were taken from the
// code at 2217cf2, before riverbed#52 touched the fetcher, and are never regenerated.
describe('fetchFeed: item hashes stay what they were', () => {
  const hashes = async (body: string) =>
    (await fetchBody(body)).items!.map((item) => [item.title, item.guidHash])

  it('for ordinary RSS items', async () => {
    const items = `
      <item><guid isPermaLink="false">tag:plain,1</guid><link>https://plain.example/1</link><title>Guid</title><pubDate>Thu, 16 Jul 2026 12:00:00 GMT</pubDate></item>
      <item><link>https://plain.example/2</link><title>Link</title><pubDate>Thu, 16 Jul 2026 13:00:00 GMT</pubDate></item>
      <item><link>/3</link><title>Relative link</title></item>
      <item><title>Title and date</title><pubDate>Thu, 16 Jul 2026 14:00:00 +0200</pubDate></item>
      <item><title>Title and unreadable date</title><pubDate>1 juillet 2026</pubDate></item>
      <item><title>Title only</title></item>`

    expect(await hashes(rss(items))).toEqual([
      ['Guid', 'bb7c28cd972c7390cfb6a362fc1019bc5ea8b5e3b6688f6a755132365cb57c94'],
      ['Link', 'e0714a0f87e2e3a041bdd136e4bc16fffaf3a91c562cb5620dbdcb3e1d67dc09'],
      ['Relative link', '9bfcb92293710f489a674a629b0b333adbb35d0e2465964f9519de6242093050'],
      ['Title and date', '18147eadba5517508553d90586d4c222874b24596e84f5145a28062e537263f6'],
      ['Title and unreadable date', '93c7f574c571085936ca64155a4f10eba49c97919f09f300cb0c7f5fd9c55ff3'],
      ['Title only', '86a441eae56817b9d94d90d4cd668833829fc1faaba2127eebcd3a1a2b319c93'],
    ])
  })

  it('for ordinary Atom entries', async () => {
    const entries = `
      <entry><id>tag:plain,1</id><title>Link</title><link href="https://plain.example/1"/><published>2026-07-16T12:00:00+02:00</published><updated>2026-07-17T00:00:00Z</updated></entry>
      <entry><id>tag:plain,2</id><title>Published</title><published>2026-07-16T12:00:00+02:00</published><updated>2026-07-17T00:00:00Z</updated></entry>
      <entry><id>tag:plain,3</id><title>Updated</title><updated>2026-07-17T00:00:00Z</updated></entry>
      <entry><id>tag:plain,4</id><title>Good published, bad updated</title><published>2026-07-16</published><updated>hier</updated></entry>
      <entry><id>tag:plain,5</id><title>No date</title></entry>`

    expect(await hashes(atom(entries))).toEqual([
      ['Link', '310152d8186927dae79f94b3d20269b5cd218dc7ebd8075affaba716d921fb84'],
      ['Published', '163c9cd913a2d28d54f960b529f2a00ab94e284d1778753bedb16220ddc83d4e'],
      ['Updated', 'aee8cc0eca8589274256d24cbf7091e4dc03d8146517b17e94ebd5e8af7f4d3f'],
      ['Good published, bad updated', '2c05e5734b8e4964d3d13d74aa5817740f92f5343a915b801b999fcdd2c27fd0'],
      ['No date', '7a47f39fd22720a98bd3ae51f081cdfe79a1b247cadc90b12496b313c507271e'],
    ])
  })
})

describe('fetchFeed: an Atom date that cannot be read', () => {
  it('costs that entry its date only', async () => {
    const result = await fetchBody(
      atom(`
        <entry><title>Good</title><link href="https://odd.example/1"/><published>2026-07-16T12:00:00Z</published></entry>
        <entry><title>Bad</title><link href="https://odd.example/2"/><published>1 juillet 2026 10h</published></entry>
        <entry><title>Bad, but updated</title><link href="https://odd.example/3"/><published>hier</published><updated>2026-07-18T00:00:00Z</updated></entry>
        <entry><title>Both bad</title><link href="https://odd.example/4"/><published>hier</published><updated>demain</updated></entry>`),
    )

    expect(result.error).toBeUndefined()
    expect(result.items!.map((item) => [item.title, item.url, item.publishedAt])).toEqual([
      ['Good', 'https://odd.example/1', '2026-07-16T12:00:00.000Z'],
      ['Bad', 'https://odd.example/2', undefined],
      ['Bad, but updated', 'https://odd.example/3', '2026-07-18T00:00:00.000Z'],
      ['Both bad', 'https://odd.example/4', undefined],
    ])
  })

  it('still tells apart two entries with one title and no link', async () => {
    const result = await fetchBody(
      atom('<entry><title>Daily</title><published>lundi</published></entry><entry><title>Daily</title><updated>mardi</updated></entry>'),
    )

    expect(new Set(result.items!.map((item) => item.guidHash)).size).toBe(2)
  })
})

// xml2js hands back an object, not text, for an element that has attributes or
// children and no text of its own.
describe('fetchFeed: an element with attributes and no text', () => {
  it('an empty guid falls back to the link, and the other items are stored', async () => {
    const guid = '<guid isPermaLink="false"></guid>'
    const result = await fetchBody(
      rss(`
        <item>${guid}<link>https://odd.example/1</link><title>Empty guid</title></item>
        <item><guid>g2</guid><link>https://odd.example/2</link><title>Good</title></item>`),
    )

    expect(result).toMatchObject({ status: 200 })
    expect(result.items).toEqual([
      // The hash of `link:https://odd.example/1`, as for an item with no guid at all.
      expect.objectContaining({
        title: 'Empty guid',
        url: 'https://odd.example/1',
        guid: undefined,
        guidHash: '4f75bb41e45a120295a46125d2359578ca00c9ce6db4cabe73d6493e936f17d7',
      }),
      expect.objectContaining({ title: 'Good', guid: 'g2' }),
    ])
  })

  it('is read as absent in the other fields too, which Payload would refuse as an object', async () => {
    const result = await fetchBody(
      rss(`
        <item><guid>g1</guid><title type="html"/><link rel="x"/><author><name>Ann</name></author></item>
        <item><title type="html"/><pubDate tz="x"/></item>`),
    )

    expect(result.items).toHaveLength(2)
    for (const { title, url, author } of result.items!) expect([title, url, author]).toEqual([undefined, undefined, undefined])
  })

  it("is read as absent in the feed's own fields too", async () => {
    const untitled = await fetchBody(
      '<feed xmlns="http://www.w3.org/2005/Atom"><title type="text"></title><entry><title>One</title></entry></feed>',
    )
    expect([untitled.items?.length, untitled.feedTitle]).toEqual([1, undefined])

    const channel = await fetchBody(rss('<item><guid>1</guid></item>', '<description type="html"/><link rel="x"/>'))
    expect([channel.items?.length, channel.feedTitle]).toEqual([1, 'Odd'])
    expect([channel.feedDescription, channel.siteUrl]).toEqual([undefined, undefined])
  })

  it("keeps a feed's title and description when they have both attributes and text", async () => {
    const atomFeed = await fetchBody('<feed xmlns="http://www.w3.org/2005/Atom"><title type="text">Odd</title></feed>')
    expect(atomFeed.feedTitle).toBe('Odd')
    const channel = await fetchBody(rss('', '<description type="html">About</description>'))
    expect(channel.feedDescription).toBe('About')
  })
})

describe('fetchFeed: a relative item link', () => {
  const urls = async (links: string[], channel?: string) =>
    (await fetchBody(rss(links.map((link) => `<item><link>${link}</link></item>`).join(''), channel))).items!.map((item) => item.url)

  it('is stored as a full URL on the site the feed names', async () => {
    expect(await urls(['/posts/1', 'posts/2', '//cdn.example/3'], '<link>https://site.example/blog/</link>')).toEqual([
      'https://site.example/posts/1',
      'https://site.example/blog/posts/2',
      'https://cdn.example/3',
    ])
  })

  it.each([
    ['names no site', ''],
    ['names its site with a relative link', '<link>/</link>'],
    ['names something that is not a web address', '<link>mailto:me@site.example</link>'],
  ])('is resolved against the address the feed came from when the feed %s', async (_label, channel) => {
    expect(await urls(['/posts/1', 'posts/2'], channel)).toEqual([
      'https://odd.example/posts/1',
      'https://odd.example/feeds/posts/2',
    ])
  })

  it('uses the address after a redirect, and works for Atom', async () => {
    const body = '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><link href="post/3"/></entry></feed>'
    const fetchImpl = async (url: URL | RequestInfo) =>
      String(url) === 'https://old.example/feed'
        ? new Response(null, { status: 302, headers: { location: 'https://new.example/blog/feed' } })
        : okResponse(body)

    const result = await fetchFeed({ url: 'https://old.example/feed', scope: 'interactive' }, mkDeps({ fetchImpl }))

    expect(result.items![0].url).toBe('https://new.example/blog/post/3')
  })

  it('leaves a full link, and one that cannot be resolved, exactly as published', async () => {
    const links = ['HTTPS://Odd.example/a b', 'tag:odd,1', 'http://[broken', '\x01https://odd.example/a b', 'ht\ntps://odd.example/a b']
    expect(await urls(links)).toEqual(links)
  })

  /** Text with no repeated character, which is what makes a host name slow to check. */
  const distinct = (length: number) => String.fromCodePoint(...Array.from({ length }, (_, i) => 0x4e00 + ((i * 7919) % 20_000)))
  const LONG_PATH = 'a'.repeat(39_000)

  it.each([
    ['is very long', `https://site.example/${LONG_PATH}/`],
    ['is very long once written as a URL', `https://site.example/${distinct(1_000)}/`],
    ['has a host name longer than DNS allows', `https://${distinct(250)}.example/`],
  ])('is resolved against the address the feed came from when the site address %s', async (_label, site) => {
    expect(await urls(['a'], `<link>${site}</link>`)).toEqual(['https://odd.example/feeds/a'])
  })

  it('is stored as published when the site and feed addresses are both very long', async () => {
    const site = `<link>https://site.example/${LONG_PATH}/</link>`
    const feedUrl = `https://odd.example/${'a'.repeat(1_024)}/feed`
    const { items } = await fetchBody(rss('<item><link>a</link></item>', site), {}, feedUrl)
    expect(items!.map((item) => item.url)).toEqual(['a'])
  })

  it('is stored as published when it is very long, or names a very long host', async () => {
    const host = distinct(257)
    const hosts = [`//${host}/a`, `/\t/${host}/a`, `\x01//${host}/a`, `////${host}/a`, `\\\\${host}\\a`]
    const withMore = [`//me@${host.slice(3)}?a`, `//${host.slice(3)}:80#a`]
    const links = [`/${'a'.repeat(1_024)}`, ...hosts, ...withMore]
    expect(await urls(links)).toEqual(links)
  })

  it.each([
    ['path', `//site.example/news/${encodeURIComponent('новости'.repeat(8))}/`],
    ['query', `//site.example?utm_campaign=${'daily-news-'.repeat(25)}`],
    ['fragment', `//site.example#${'daily-news-'.repeat(25)}`],
  ])('is stored as a full URL when it names a short host and has a long %s', async (_label, link) => {
    const [url] = await urls([link])
    expect(url).toBe(new URL(`https:${link}`).href)
    expect(url).toMatch(/^https:\/\/site\.example\//)
  })

  it('does not spend time on full links whose host names are slow to check', async () => {
    const links = Array.from({ length: 60 }, () => `http://${distinct(5_000)}/`)
    const started = performance.now()
    expect(await urls(links)).toEqual(links)
    // About 2 s on Node 26 when each link was parsed, on 2026-12-28.
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})

describe('the charset of a text body', () => {
  const XML = '<?xml version="1.0" encoding="LABEL"?>'
  const feedOf = (text: string, prolog = '') =>
    `${prolog}<rss version="2.0"><channel><title>${text}</title><item><guid>g1</guid><title>${text}</title></item></channel></rss>`
  /** One byte per character, which is windows-1252 for everything in these fixtures. */
  const oneByte = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0))
  const utf8 = (text: string) => new TextEncoder().encode(text)
  const utf16le = (text: string) => new Uint8Array(Buffer.from(text, 'utf16le'))
  const titleOf = async (body: Uint8Array<ArrayBuffer>, contentType?: string) => {
    const result = await fetchBody(body, contentType ? { 'content-type': contentType } : {})
    expect(result.feedTitle).toBe(result.items?.[0].title)
    return result.items?.[0].title
  }

  it('is taken from Content-Type', async () => {
    expect(await titleOf(oneByte(feedOf('Café')), 'text/xml; charset=ISO-8859-1')).toBe('Café')
    expect(await titleOf(oneByte(feedOf('Café')), 'text/xml;Charset="iso-8859-1"; x=y')).toBe('Café')
    // 0x93 and 0x94 are curly quotes in windows-1252, and control codes in a naive Latin-1.
    expect(await titleOf(oneByte(feedOf('\x93Caf\xe9\x94')), 'text/xml; charset=windows-1252')).toBe('“Café”')
    // Shift_JIS for 日本.
    expect(await titleOf(oneByte(feedOf('\x93\xfa\x96\x7b')), 'text/xml; charset=Shift_JIS')).toBe('日本')
  })

  it('is taken from the XML declaration when Content-Type names none', async () => {
    expect(await titleOf(oneByte(feedOf('Café', XML.replace('LABEL', 'iso-8859-1'))), 'text/xml')).toBe('Café')
    expect(await titleOf(oneByte(feedOf('\xcf\xf0\xe8', XML.replace('LABEL', 'windows-1251'))))).toBe('При')
  })

  it('prefers Content-Type to the XML declaration, and a byte order mark to both', async () => {
    const body = feedOf('\xcf\xf0\xe8', XML.replace('LABEL', 'iso-8859-1'))
    expect(await titleOf(oneByte(body), 'text/xml; charset=windows-1251')).toBe('При')

    const marked = utf16le(`\ufeff${feedOf('Café', XML.replace('LABEL', 'iso-8859-1'))}`)
    expect(await titleOf(marked, 'text/xml; charset=iso-8859-1')).toBe('Café')
  })

  it('reads a 7-bit encoding that only its label gives away', async () => {
    // ISO-2022-JP for 日本: every byte is ASCII.
    const body = feedOf('\x1b$BF|K\\\x1b(B', XML.replace('LABEL', 'ISO-2022-JP'))
    expect(await titleOf(oneByte(body))).toBe('日本')
  })

  // Every feed that is stored correctly today is UTF-8, and a guid read another way
  // is a new hash, which is a duplicate item. So a wrong label must not move one.
  it.each([
    ['no label at all', feedOf('Café ☕'), undefined],
    ['a wrong Content-Type', feedOf('Café ☕', XML.replace('LABEL', 'utf-8')), 'text/xml; charset=ISO-8859-1'],
    ['a wrong XML declaration', feedOf('Café ☕', XML.replace('LABEL', 'iso-8859-1')), 'text/xml'],
    ['a UTF-16 label on 8-bit text', feedOf('Café ☕', XML.replace('LABEL', 'utf-16')), 'text/xml; charset=utf-16'],
    ['an unknown label', feedOf('Café ☕', XML.replace('LABEL', 'klingon')), 'text/xml; charset=nope'],
  ])('still reads UTF-8 as UTF-8 with %s', async (_label, body, contentType) => {
    expect(await titleOf(utf8(body), contentType)).toBe('Café ☕')
  })

  it('still reads UTF-8 as UTF-8 with a wrong label and one character cut in half', async () => {
    const body = Buffer.from(
      rss('<item><guid>https://x.test/café</guid><title>Café ☕</title></item><item><guid>2</guid><title>cut#</title></item>'),
    )
    body[body.indexOf('#')] = 0xc3

    const { items } = await fetchBody(body, { 'content-type': 'text/xml; charset=ISO-8859-1' })

    expect(items!.map(({ guid, title }) => [guid, title])).toEqual([
      ['https://x.test/café', 'Café ☕'],
      ['2', 'cut\ufffd'],
    ])
    expect(items).toEqual((await fetchBody(body)).items)
  })

  it('still reads valid UTF-8 as UTF-8 when its only other characters are replacement characters', async () => {
    expect(await titleOf(utf8(feedOf('Caf\ufffd')), 'text/xml; charset=ISO-8859-1')).toBe('Caf\ufffd')
  })

  // Some pairs of bytes in these are valid UTF-8 by chance, most of all in Thai and EUC-JP.
  it.each([
    ['windows-874', '\xa2\xe8\xd2\xc7\xc7\xd1\xb9\xb9\xd5\xe9 \xbd\xb9\xb5\xa1\xcb\xb9\xd1\xa1', 'ข่าววันนี้ ฝนตกหนัก'],
    ['EUC-JP', '\xba\xa3\xc6\xfc\xa4\xce\xa5\xcb\xa5\xe5\xa1\xbc\xa5\xb9\xa1\xa2\xc5\xec\xb5\xfe\xa4\xcf\xb1\xab\xa4\xc7\xa4\xb9', '今日のニュース、東京は雨です'],
    ['EUC-KR', '\xbf\xc0\xb4\xc3\xc0\xc7 \xb4\xba\xbd\xba, \xbc\xad\xbf\xef\xbf\xa1 \xba\xf1\xb0\xa1 \xbf\xc9\xb4\xcf\xb4\xd9', '오늘의 뉴스, 서울에 비가 옵니다'],
    ['GBK', '\xbd\xf1\xcc\xec\xb5\xc4\xd0\xc2\xce\xc5\xa3\xac\xb1\xb1\xbe\xa9\xcf\xc2\xd3\xea\xc1\xcb', '今天的新闻，北京下雨了'],
  ])('reads real text in another charset by its label (%s)', async (label, bytes, text) => {
    expect(await titleOf(oneByte(feedOf(bytes)), `text/xml; charset=${label}`)).toBe(text)
  })

  it('reads plain ASCII with a UTF-16 label, and passes over a label nobody knows', async () => {
    expect(await titleOf(utf8(feedOf('Plain')), 'text/xml; charset=utf-16')).toBe('Plain')
    expect(await titleOf(oneByte(feedOf('Café', XML.replace('LABEL', 'iso-8859-1'))), 'text/xml; charset=nope')).toBe('Café')
    // Nothing usable is named, so it is UTF-8 with a replacement character, not an error.
    expect(await titleOf(oneByte(feedOf('Café')), 'text/xml; charset=nope')).toBe('Caf\ufffd')
  })

  it('is taken from a meta tag for a page, and never for a feed', async () => {
    const page = async (html: string, contentType = 'text/html') => {
      const fetchImpl = async () => new Response(oneByte(html), { status: 200, headers: { 'content-type': contentType } })
      const result = await fetchPageHtml('https://odd.example/a', 'interactive', mkDeps({ fetchImpl }))
      return 'html' in result ? result.html : result.error
    }
    expect(await page('<html><head><meta charset="iso-8859-1"></head><p>Café')).toContain('Café')
    expect(
      await page('<meta http-equiv="Content-Type" content="text/html; charset=windows-1251"><p>\xcf\xf0\xe8'),
    ).toContain('При')
    expect(await page('<p>Café', 'text/html; charset=iso-8859-1')).toContain('Café')

    // The meta tag here is inside an article, and says nothing about the feed.
    const quoted = '<rss version="2.0"><channel><title>\xcf</title><description><![CDATA[<meta charset="windows-1251">]]></description><item><title>\xcf</title></item></channel></rss>'
    expect(await titleOf(oneByte(quoted))).toBe('\ufffd')
  })

  it('leaves the bytes of an image alone', async () => {
    const bytes = Uint8Array.from([0xff, 0xfe, 0x00, 0xe9, 0x93, 0x80])
    const fetchImpl = async () =>
      new Response(bytes, { status: 200, headers: { 'content-type': 'image/x-icon; charset=iso-8859-1' } })

    const result = await fetchBinary('https://odd.example/favicon.ico', { scope: 'interactive' }, mkDeps({ fetchImpl }))

    expect([...result.buffer!]).toEqual([...bytes])
  })
})

describe('fetchFeed: the summary of a text full of open tags', () => {
  // Every rule of rss-parser's own code that the text below meets, and what that code gives: a
  // block tag is a new line, another tag is nothing, a tag may hold a new line but not a carriage
  // return, a block tag before a new line takes the text up to the next tag with it, and a code
  // is its character. A changed summary is a changed item on screen.
  const HTML = '<p>One</p><p>Two</p>a <img\nsrc="x"> b <img\rsrc="y"> c<p>\nlost <b>kept &eacute;'
  const TEXT = 'One\nTwo\na  b <img\rsrc="y"> c\nkept \u00e9'

  const field = (name: string) => (text: string) => `<${name}><![CDATA[${text}]]></${name}>`
  it.each([
    ['description', (text: string) => rss(`<item>${field('description')(text)}</item>`)],
    ['content:encoded', (text: string) => rss(`<item>${field('content:encoded')(text)}</item>`)],
    ['Atom content', (text: string) => atom(`<entry>${field('content')(text)}</entry>`)],
  ])('is right, and takes one pass (%s)', async (label, feed) => {
    for (const tag of ['<', 'a<p']) {
      const body = feed(`${HTML}${tag.repeat(100_000 / tag.length)}`)
      let summary: string | undefined
      const ms = await cpuMs(async () => {
        summary = (await fetchBody(body)).items?.[0].summary
      })
      // `content:encoded` costs the same work, and the summary comes from the description.
      if (label !== 'content:encoded') expect(summary!.slice(0, TEXT.length)).toBe(TEXT)
      expect(ms).toBeLessThan(ONE_PASS_MS)
    }
  }, 60_000)
})

describe('fetchFeed: a feed with text after its end', () => {
  it('does not change how the next broken feed is read', async () => {
    await fetchBody(`${rss('<item><guid>1</guid></item>')}text after the end`)

    const broken = `<rss>${'<b>'.repeat(2_000)}${'</c>'.repeat(2_000)}`
    let error: string | undefined
    const ms = await cpuMs(async () => {
      error = (await fetchBody(broken)).error
    })
    expect(error).toMatch(/Unexpected close tag/)
    expect(ms).toBeLessThan(ONE_PASS_MS)
  }, 60_000)
})

describe('fetchFeed: a feed full of long declarations', () => {
  // U+0390 becomes three characters in upper case, which costs the parser the most.
  it.each([
    ['one with no end', `<!${'a'.repeat(200_000)}`],
    ['one with no end, and white space before the `!`', `<rss>< \r\n\t!${'a'.repeat(200_000)}`],
    ['many that end', rss(`<!${'\u0390'.repeat(1_000)}>`.repeat(300))],
  ])('is refused before it is parsed, %s', async (_label, body) => {
    let result: Awaited<ReturnType<typeof fetchBody>> | undefined
    const ms = await cpuMs(async () => {
      result = await fetchBody(body)
    })
    expect(result).toMatchObject({ status: 200, error: 'The declarations in this feed are too long to read' })
    expect(ms).toBeLessThan(ONE_PASS_MS)
  }, 60_000)

  it('is read when its declarations are the ones of a real page in an item', async () => {
    const page = '<!doctype html><!--[if mso]><p>Old</p><![endif]--><![if !mso]><p>New</p><![endif]><!-- a > b -->'
    const item = `<item><title>One</title><description><![CDATA[${page}]]></description></item>`
    const body = rss(item.repeat(2_000)).replace('<rss', `<!DOCTYPE rss [<!ENTITY note "${'long '.repeat(300)}">]><rss`)
    expect((await fetchBody(body)).items).toHaveLength(2_000)
  })
})

describe('fetchAndDiscover: a page full of open link tags', () => {
  const LINK = '<link rel="alternate" type="application/rss+xml" href="/feed">'

  it.each([
    ['its feed named first', `${LINK}${'<link '.repeat(50_000)}`, 'https://odd.example/feed'],
    ['its only feed tag not closed', `${LINK.replace('>', ' ')}${'<link '.repeat(50_000)}`, undefined],
  ])('is read in one pass, %s', async (_label, page, feedUrl) => {
    const fetchImpl = async () => okResponse(page)
    let found: string | undefined
    const ms = await cpuMs(async () => {
      found = (await fetchAndDiscover('https://odd.example/', 'interactive', mkDeps({ fetchImpl }))).feedUrl
    })
    expect(found).toBe(feedUrl)
    expect(ms).toBeLessThan(ONE_PASS_MS)
  }, 60_000)
})
