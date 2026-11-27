// Self-referencing `rel="canonical"` for the PUBLIC pages (RVBD-51).
//
// Why a separate origin resolver rather than `getServerSideURL()`: that helper
// falls back to `http://localhost:3000`, which is the right answer for CORS and
// for a dev-time OG image, and the WRONG answer for a canonical tag. A canonical
// pointing at localhost is worse than no canonical at all, because a crawler
// treats it as the authoritative URL for the page. So this reads the SAME env
// vars (one site URL for the whole app, no new configuration surface) and floors
// them at the production apex instead.
//
// The apex is the canonical host by decision: www.riverbedfeed.com redirects to
// it at the edge, so every page has exactly one address here too.
export const DEFAULT_CANONICAL_ORIGIN = 'https://riverbedfeed.com'

// Hostnames that are never a valid public authority for a crawler. `::1` is
// spelled with brackets because that is how `new URL()` reports an IPv6 host.
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '0.0.0.0', '[::1]'])

/**
 * Pure origin resolution, so the precedence and the trimming are testable
 * without touching `process.env`.
 */
export const resolveCanonicalOrigin = (env: Record<string, string | undefined>): string => {
  const raw = (env.NEXT_PUBLIC_SERVER_URL || env.SERVER_URL || '').trim()
  // A trailing slash on the env var would produce `https://host//features`.
  const trimmed = raw.replace(/\/+$/, '')
  if (!trimmed) return DEFAULT_CANONICAL_ORIGIN

  // Floor a configured-but-unusable value, not just an absent one. The env var
  // this reads is shared with CORS and OG images, and `.env.example` ships it as
  // `http://localhost:3000`, so a deployment that forgets to override it would
  // otherwise hand every crawler a localhost authority. A value with no scheme
  // is worse still: `riverbedfeed.com/features` is a RELATIVE href that resolves
  // against whatever page is being served.
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return DEFAULT_CANONICAL_ORIGIN
  }
  if (parsed.protocol !== 'https:') return DEFAULT_CANONICAL_ORIGIN
  if (LOOPBACK_HOSTNAMES.has(parsed.hostname)) return DEFAULT_CANONICAL_ORIGIN

  // `origin` drops any path, credentials or query the value carried.
  return parsed.origin
}

/**
 * The live origin. `head()` runs during hydration as well as during SSR, and
 * `process` does not exist in the browser bundle, so the lookup is guarded
 * rather than assumed. Both sides land on the same value whenever the deployed
 * site URL is the apex, which is the only configuration production runs.
 */
const canonicalOrigin = (): string =>
  resolveCanonicalOrigin(typeof process !== 'undefined' && process.env ? process.env : {})

/**
 * Absolute, self-referencing canonical URL for a route path.
 *
 * Trailing-slash convention: no trailing slash anywhere except the root, which
 * is `https://riverbedfeed.com/`. This is the convention `sitemap.xml` already
 * emits (`${origin}/` for the homepage, `${origin}/demo` for the rest), so the
 * sitemap and the canonical tags name byte-identical URLs.
 *
 * Query strings and fragments are stripped: `/blog?page=2` and `/blog` are one
 * page, and the canonical is what says so.
 */
export const canonicalHref = (path: string, origin: string = canonicalOrigin()): string => {
  const pathOnly = path.split('?')[0].split('#')[0]
  const withLeadingSlash = pathOnly.startsWith('/') ? pathOnly : `/${pathOnly}`
  const collapsed = withLeadingSlash.replace(/\/{2,}/g, '/')
  const normalized = collapsed.length > 1 ? collapsed.replace(/\/+$/, '') : collapsed
  return `${origin}${normalized}`
}

/**
 * The `links` entry a route's `head()` returns. TanStack Router merges the
 * `links` arrays of every matched route, so this sits alongside the root
 * route's favicons and the `_frontend` layout's stylesheet without replacing
 * them.
 */
export const canonicalLink = (path: string): { rel: 'canonical'; href: string } => ({
  rel: 'canonical',
  href: canonicalHref(path),
})
