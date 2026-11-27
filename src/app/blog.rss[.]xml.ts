import { createFileRoute } from '@tanstack/react-router'

import { renderPost } from '../functions/post.functions'

// GET /blog/rss.xml — the blog's own RSS 2.0 feed (Phase 4, AC 18). A dynamic
// server route (like sitemap[.]xml.ts): it lists exactly the currently-published
// posts, a set that changes on every publish/unpublish, so an unpublished post
// drops out by construction. The `[.]` in the filename is TanStack Router's
// escape for a literal dot; this static route wins over the dynamic
// /blog/$slug, so a post can never shadow the feed.
//
// Item identity is the Payload post `id` (guid isPermaLink="false"), NOT the
// URL, so renaming a post's slug never re-notifies subscribers (including
// Riverbed's own self-subscription this AC proves). The lexical body is
// serialized to HTML once, by the shared renderPost, and CDATA-wrapped — never
// hand-templated into the XML the way the sitemap interpolates a bare slug,
// because post prose is full of &, quotes, links, and code spans.
const RSS_TITLE = 'The Riverbed blog'
const RSS_DESCRIPTION = 'Notes on reading, keeping, and owning your words: RSS, feed readers, and markdown vault workflows.'

// CDATA-wrap arbitrary rich text. The only sequence that can close a CDATA
// section early is `]]>`; split it across two sections so a code span
// containing it cannot break the XML.
const cdata = (value: unknown) => `<![CDATA[${String(value ?? '').replace(/]]>/g, ']]]]><![CDATA[>')}]]>`

// Escape a value used in element text / an attribute (channel metadata + the
// absolute <link>/<guid>, none of which are rich text but all deserve escaping).
const xmlEscape = (value: unknown) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

export const Route = createFileRoute('/blog/rss.xml')({
  server: {
    handlers: {
      GET: async () => {
        const { getPayload } = await import('payload')
        const config = (await import('@payload-config')).default
        const payload = await getPayload({ config })
        const { getServerSideURL } = await import('../utilities/getURL')
        const origin = getServerSideURL()

        const result = await payload.find({
          collection: 'posts',
          where: { _status: { equals: 'published' } },
          sort: '-publishedDate',
          depth: 1,
          pagination: false,
          overrideAccess: true,
        })
        const posts = await Promise.all(result.docs.map((doc) => renderPost(doc)))

        const items = posts
          .map((post) => {
            const url = `${origin}/blog/${post.slug}`
            return [
              '    <item>',
              `      <title>${cdata(post.title)}</title>`,
              `      <link>${xmlEscape(url)}</link>`,
              `      <guid isPermaLink="false">${xmlEscape(post.id)}</guid>`,
              post.category ? `      <category>${cdata(post.category)}</category>` : '',
              post.author ? `      <dc:creator>${cdata(post.author)}</dc:creator>` : '',
              `      <pubDate>${new Date(post.dateISO).toUTCString()}</pubDate>`,
              `      <description>${cdata(post.excerpt || post.title)}</description>`,
              `      <content:encoded>${cdata(post.bodyHtml)}</content:encoded>`,
              '    </item>',
            ]
              .filter(Boolean)
              .join('\n')
          })
          .join('\n')

        const lastBuild = posts[0] ? new Date(posts[0].dateISO).toUTCString() : new Date(0).toUTCString()

        const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${cdata(RSS_TITLE)}</title>
    <link>${xmlEscape(origin)}/blog</link>
    <atom:link href="${xmlEscape(origin)}/blog/rss.xml" rel="self" type="application/rss+xml" />
    <description>${cdata(RSS_DESCRIPTION)}</description>
    <language>en-us</language>
    <lastBuildDate>${lastBuild}</lastBuildDate>
${items}
  </channel>
</rss>
`
        return new Response(xml, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } })
      },
    },
  },
})
