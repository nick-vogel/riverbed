// Dedupe key for the shared `feeds` collection (spec constraint "Canonical
// feed URL"): lowercase scheme and host, strip the fragment, strip a trailing
// slash, drop utm_* tracking params; path and remaining query are preserved.
// Redirect targets are stored alongside the entered URL, never substituted.
export function canonicalizeFeedUrl(input: string): string {
  const url = new URL(input.trim())

  url.hostname = url.hostname.toLowerCase()
  url.hash = ''

  const trackingKeys: string[] = []
  url.searchParams.forEach((_value, key) => {
    if (key.toLowerCase().startsWith('utm_')) trackingKeys.push(key)
  })
  trackingKeys.forEach((key) => url.searchParams.delete(key))

  if (url.pathname.length > 1) {
    url.pathname = url.pathname.replace(/\/+$/, '')
  }

  let out = url.toString()
  // URL always serializes a bare origin with a trailing slash; strip it so
  // `https://example.com` and `https://example.com/` collapse to one key.
  if (url.pathname === '/' && !url.search) {
    out = out.replace(/\/$/, '')
  }
  return out
}
