import { createFileRoute } from '@tanstack/react-router'

// GET /sitemap.xml — MUST be a dynamic route, not a static file: it lists
// exactly the currently-published marketing pages (AC 8), a set that
// changes on every publish/unpublish. A static file would pass once and
// then silently go stale. The `[.]` in the filename is TanStack Router's
// documented escape for a literal dot in a file-route segment — an
// unescaped `sitemap.xml.ts` would route to `/sitemap/xml`, not
// `/sitemap.xml` (this repo's file router splits on every unescaped `.`).
export const Route = createFileRoute('/sitemap.xml')({
  server: {
    handlers: {
      GET: async () => {
        const { getPayload } = await import('payload')
        const config = (await import('@payload-config')).default
        const payload = await getPayload({ config })

        const published = await payload.find({
          collection: 'marketing-pages',
          where: { _status: { equals: 'published' } },
          depth: 0,
          pagination: false,
          select: { slug: true },
          overrideAccess: true,
        })

        // Published blog posts (Phase 4, AC 17): the /blog index plus each
        // post at /blog/<slug>. Same published-only, per-request query as the
        // marketing pages, so an unpublished post drops out of the sitemap by
        // construction.
        const publishedPosts = await payload.find({
          collection: 'posts',
          where: { _status: { equals: 'published' } },
          depth: 0,
          pagination: false,
          select: { slug: true },
          overrideAccess: true,
        })

        // Deduped (a page whose slug happens to collide with the hardcoded
        // /demo entry — unlikely, since 'demo' is in MarketingPages.ts's
        // reserved-slug denylist, but cheap insurance against listing it
        // twice) — a plain array with a repeated <loc> is a real, if minor,
        // sitemap defect a review flagged.
        const paths = new Set([
          ...published.docs.map((doc) => (doc.slug === 'home' ? '/' : `/${doc.slug}`)),
          '/demo',
          '/blog',
          ...publishedPosts.docs.map((doc) => `/blog/${doc.slug}`),
        ])

        // <loc> entries MUST be fully-qualified per the sitemaps.org
        // protocol — Search Console rejects relative URLs outright. A
        // review caught the original version emitting bare paths, which
        // passed this route's own gate (a substring check) while being
        // invalid against a real deployed host.
        const { getServerSideURL } = await import('../utilities/getURL')
        const origin = getServerSideURL()

        const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[...paths].map((p) => `  <url><loc>${origin}${p}</loc></url>`).join('\n')}
</urlset>
`
        return new Response(xml, { headers: { 'Content-Type': 'application/xml' } })
      },
    },
  },
})
