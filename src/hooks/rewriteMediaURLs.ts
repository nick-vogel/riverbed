import type { CollectionAfterReadHook } from 'payload'

import { isCloudStorageEnabled } from '../lib/storage'

const API_FILE_PREFIX = '/api/media/file/'
const STATIC_PREFIX = '/media/'

const toStaticURL = (url: unknown): unknown =>
  typeof url === 'string' && url.startsWith(API_FILE_PREFIX)
    ? url.replace(API_FILE_PREFIX, STATIC_PREFIX)
    : url

// Dev (local disk) serves files from the static /media path, since Payload's own
// /api/media/file route 404s in this Vite/Nitro setup. In prod the S3/R2 storage
// adapter is active and already rewrites `url` + every `variants[].url` to the public
// bucket URL — but it leaves `thumbnailURL` on the /api/media/file route, so we
// point that at the already-rewritten thumbnail size (falling back to the main
// url). The two branches never both apply: both gate on the same shared flag the
// storage adapter uses, so the hook and the config can't disagree.
//
// ⚠ **The cloud branch is a WORKAROUND, and it is still load-bearing.** Re-tested
// 2026-09-13 against `4.0.0-canary.27`: `@payloadcms/plugin-cloud-storage` and
// `@payloadcms/storage-s3` both contain ZERO occurrences of `thumbnailURL` in
// their dist at that version, so the adapter still cannot be rewriting it. That
// is item 14 in `docs/payload-v4-feedback.md`; see "Workaround-removal sweep on
// `4.0.0-canary.27`" there for the method. Delete this branch only after that
// count stops being zero.
export const rewriteMediaURLs: CollectionAfterReadHook = ({ doc }) => {
  if (!doc || typeof doc !== 'object') return doc

  if (isCloudStorageEnabled) {
    if (typeof doc.thumbnailURL === 'string' && doc.thumbnailURL.startsWith(API_FILE_PREFIX)) {
      const variants = doc.variants as Record<string, { url?: unknown }> | undefined
      const thumb = variants?.thumbnail?.url
      doc.thumbnailURL = typeof thumb === 'string' ? thumb : (doc.url ?? doc.thumbnailURL)
    }
    return doc
  }

  doc.url = toStaticURL(doc.url)
  doc.thumbnailURL = toStaticURL(doc.thumbnailURL)

  if (doc.variants && typeof doc.variants === 'object') {
    for (const size of Object.values(doc.variants as Record<string, { url?: unknown }>)) {
      if (size && typeof size === 'object') {
        size.url = toStaticURL(size.url)
      }
    }
  }

  return doc
}
