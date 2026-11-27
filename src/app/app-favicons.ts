import { createFileRoute } from '@tanstack/react-router'

// GET /app-favicons?f=<filename> — serve a stored favicon by reading it off disk
// AT REQUEST TIME.
//
// **Why this route exists, because "the dev server already serves public/" is
// the obvious objection.** It does, but only as that directory looked when it
// BOOTED. A favicon is written into `public/favicons` the moment a feed is
// subscribed, which is always after boot, so the file is on disk and valid and
// the URL still answers with the dev 404 page. Proven on 2026-08-03 by changing
// nothing but a restart: `/favicons/arstechnica.com.ico` answered 404 with 167
// bytes, and after the restart the same path answered 200 with 22,382. That was
// the whole reason `gate-favicons` was red, and it was a daily annoyance
// besides: every newly added feed showed the fallback glyph instead of its icon
// until the next dev restart.
//
// **⚠ THE FILENAME IS A QUERY PARAMETER, NOT A PATH SEGMENT, and that is
// load-bearing.** Two earlier versions of this route never ran at all. The first
// served `/favicons/$filename`, a prefix the static handler owns outright. The
// second moved to `/app-favicons/$filename` and still 404d — because the trigger
// is not the prefix, it is the EXTENSION. Measured directly:
//
//     /app-favicons/noextension  ->  404, 9B,   text/plain   (this route ran)
//     /app-favicons/abc.ico      ->  404, 159B, text/html    (never reached it)
//
// Any request whose last path segment looks like a file is answered by the asset
// middleware before the router is consulted, so a favicon can never be served
// from a path ending in `.ico`. Keeping the name in `?f=` sidesteps that
// entirely. If this is ever "tidied" back into a path param it will silently
// stop serving, and the fallback glyph will come back.
//
// **It is inert in production.** With S3 enabled the Domains doc's `url` is a
// bucket URL, so the `afterRead` rewrite in `collections/Domains.ts` never
// produces an app path and nothing routes here. It is harmless if it ever is
// hit: the file will not exist and it answers 404.
export const Route = createFileRoute('/app-favicons')({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const name = new URL(request.url).searchParams.get('f') ?? ''

        // Traversal is the entire risk surface of a route that turns part of a
        // URL into a filesystem path, so that decision lives in
        // `lib/faviconServing.ts` where it is unit-tested against the whole
        // attack list rather than only through a running server. It returns a
        // PATH, not a boolean, so this handler cannot validate one string and
        // then read a different one.
        const { faviconContentType, faviconPath } = await import('../lib/faviconServing')
        const target = faviconPath(name)
        if (!target) return new Response('Not found', { status: 404 })

        const { readFile } = await import('node:fs/promises')
        let bytes: Buffer
        try {
          bytes = await readFile(target)
        } catch {
          return new Response('Not found', { status: 404 })
        }

        return new Response(new Uint8Array(bytes), {
          status: 200,
          headers: {
            'Content-Type': faviconContentType(name),
            'Content-Length': String(bytes.length),
            // Deliberately SHORT, and the REASON changed on 2026-09-13. It used
            // to be a workaround for item 20 in `docs/payload-v4-feedback.md`: a
            // replacement wrote a NEW filename (Payload appended `-1`) and
            // removed the old file, so a cached entry pointed at a URL that no
            // longer existed. `faviconResolver.revalidateDomain` now passes
            // `overwriteExistingFiles: true`, so the filename and the URL are
            // stable across a refetch and that failure is gone.
            //
            // The header stays, for the ordinary reason: the BYTES behind a
            // stable URL still change when a site changes its icon. Five minutes
            // keeps the sidebar cheap without leaving a replaced icon stale for
            // a day. The upstream defect is unfixed on `4.0.0-canary.27`, so do
            // not remove the `overwriteExistingFiles` flag on the assumption
            // this header covers it; it no longer does.
            'Cache-Control': 'public, max-age=300',
            // The bytes are an image and nothing else; never let a sniffer
            // reinterpret a stored file as something executable.
            'X-Content-Type-Options': 'nosniff',
            // ⚠ **THESE TWO ARE FOR SVG, and `nosniff` does not cover it.**
            // `faviconResolver.sniffImageMime` accepts `<svg`, so a feed's own
            // site decides the bytes of a file we then serve from OUR origin. An
            // SVG is a document: navigated to directly it renders, and any
            // <script> inside it executes same-origin. `nosniff` cannot help,
            // because the type is DECLARED rather than sniffed — it is genuinely
            // `image/svg+xml`. The CSP neutralises scripting and any subresource
            // load; the sandbox drops it into an opaque origin so even inline
            // handlers have nothing to reach. Both are inert for a normal
            // <img>, which never runs script from an SVG anyway.
            'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
            'Cross-Origin-Resource-Policy': 'same-site',
          },
        })
      },
    },
  },
})
