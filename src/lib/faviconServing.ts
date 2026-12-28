import path from 'node:path'

// The pure half of `app/app-favicons.ts`: deciding whether a requested favicon
// name is one this app is willing to read off disk, and what to call it when it
// answers. Extracted from the route so the part with a security consequence can
// be unit-tested directly — a route handler that needs a running server to
// exercise is a route handler whose traversal guard nobody checks.

const FAVICON_DIR = (): string => path.resolve(process.cwd(), 'public/favicons')

// Exactly the shape `faviconResolver` writes: `<registrable-domain>.<ext>`, plus
// the `-1` suffix Payload appends when it de-duplicates a filename. An ALLOWLIST
// rather than a denylist on purpose — a denylist here would have to anticipate
// `..`, `%2e%2e`, absolute paths, NUL bytes, backslashes and every encoding of
// each, and being wrong once turns this into an arbitrary file read.
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.[A-Za-z0-9]+$/

/**
 * The absolute path to serve for `name`, or `null` if the name is not one this
 * app will read.
 *
 * Returns a path, NOT a boolean, so the caller cannot accidentally validate one
 * string and then read a different one.
 */
export const faviconPath = (name: string, dir: string = FAVICON_DIR()): string | null => {
  if (!SAFE_NAME.test(name) || name.includes('..')) return null
  const target = path.resolve(dir, name)
  // Belt and braces behind the regex: the resolved path must still be a direct
  // child of the favicons directory. Unreachable while SAFE_NAME holds; it stays
  // so that loosening SAFE_NAME later cannot silently become a file-read
  // primitive.
  if (target !== path.join(dir, name)) return null
  if (!target.startsWith(dir + path.sep)) return null
  return target
}

/** The extension each favicon type is stored under. A type not listed here cannot be served. */
export const FAVICON_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/x-icon': 'ico',
  'image/gif': 'gif',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
}

const TYPES: Record<string, string> = {
  jpeg: 'image/jpeg',
  ...Object.fromEntries(Object.entries(FAVICON_EXTENSIONS).map(([type, ext]) => [ext, type])),
}

/** Content-Type for a favicon filename; a generic binary type when unknown. */
export const faviconContentType = (name: string): string =>
  TYPES[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream'
