import { createServerFn } from '@tanstack/react-start'

import type { Post } from '../payload-types'

// Blog data access for the /blog routes (UI-overhaul Phase 4, AC 17) and the
// RSS feed (AC 18). Same shape as marketingPage.functions.ts: richText (lexical)
// bodies are converted to HTML server-side (convertLexicalToHTMLAsync, the
// first-party converter already shipped with @payloadcms/richtext-lexical — no
// new dependency, and it sidesteps this repo's CJS-in-server-route crash class)
// so the client only ever does dangerouslySetInnerHTML. Reads run with
// overrideAccess: false and no user context, so canReadPost yields published
// posts only; a draft slug resolves to null → the route 404s. Per-request, no
// caching, so a publish is live on the very next request (AC 17's round trip).

const DEFAULT_OG_IMAGE = '/og-default.png'

export type PostSummary = {
  id: string
  slug: string
  title: string
  excerpt: string
  category: string | null
  author: string | null
  dateLabel: string
  dateISO: string
  readMinutes: number
  motif: string
  featured: boolean
}

export type RenderedPost = {
  id: string
  slug: string
  title: string
  excerpt: string
  category: string | null
  author: string | null
  authorRole: string | null
  dateLabel: string
  dateISO: string
  readMinutes: number
  motif: string
  bodyHtml: string
  // ISO timestamp of the last edit (for JSON-LD dateModified); falls back to the
  // publish date when a doc has no updatedAt.
  dateModifiedISO: string
  metaTitle?: string | null
  metaDescription?: string | null
  // Fully-qualified (protocol + host): the post's own ogImage if set, else the
  // site-wide default. Never a bare path — unfurlers require an absolute URL
  // (the same rule marketingPage.functions.ts documents).
  ogImageUrl: string
  // Fully-qualified canonical URL of the post (used by JSON-LD + the RSS link).
  url: string
}

// Adjacent-post link for the post-to-post navigation.
export type PostLink = { slug: string; title: string }

// What the /blog/$slug loader returns: the post plus its neighbours.
type PostPageData = { post: RenderedPost; prev: PostLink | null; next: PostLink | null }

// Recursively collect the plain text of a lexical richText value, for the
// read-time estimate when readMinutes is left blank.
const lexicalToPlainText = (node: unknown): string => {
  if (!node || typeof node !== 'object') return ''
  const n = node as { text?: unknown; children?: unknown; root?: unknown }
  if (typeof n.text === 'string') return n.text
  if (n.root) return lexicalToPlainText(n.root)
  if (Array.isArray(n.children)) return n.children.map(lexicalToPlainText).join(' ')
  return ''
}

const readTimeMinutes = (post: Post): number => {
  if (typeof post.readMinutes === 'number' && post.readMinutes > 0) return post.readMinutes
  const words = lexicalToPlainText(post.body).trim().split(/\s+/).filter(Boolean).length
  return Math.max(1, Math.round(words / 200))
}

// Stable UTC date formatting (no off-by-one from the server's local zone).
const dateFor = (post: Post) => {
  const iso = post.publishedDate || post.createdAt
  const d = new Date(iso)
  return {
    dateISO: d.toISOString(),
    short: new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(d),
    long: new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(d),
  }
}

const toSummary = (post: Post): PostSummary => {
  const d = dateFor(post)
  return {
    id: String(post.id),
    slug: post.slug,
    title: post.title,
    excerpt: post.excerpt || '',
    category: post.category ?? null,
    author: post.author ?? null,
    dateLabel: d.short,
    dateISO: d.dateISO,
    readMinutes: readTimeMinutes(post),
    motif: post.motif || 'river',
    featured: Boolean(post.featured),
  }
}

// Render one post doc to the client shape (body → HTML). Shared by
// getPostBySlugFn and the RSS feed route (AC 18), so both serialize the lexical
// body exactly one way.
// The default HTML converters cover paragraph/heading/list/quote/link but NOT
// code blocks, so a lexical `code` node would render to nothing. Add a converter
// that emits an escaped <pre><code> (the design renders code samples as <pre>).
const escapeCode = (raw: string) => raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export const renderPost = async (post: Post): Promise<RenderedPost> => {
  const { convertLexicalToHTMLAsync } = await import('@payloadcms/richtext-lexical/html-async')
  const { getServerSideURL } = await import('../utilities/getURL')
  const bodyHtml = post.body
    ? await convertLexicalToHTMLAsync({
        data: post.body as never,
        converters: ({ defaultConverters }: { defaultConverters: Record<string, unknown> }) => ({
          ...defaultConverters,
          // The lexical code block stores its lines as text nodes separated by
          // `linebreak` nodes (which carry no `.text`); map those to newlines so
          // a multi-line snippet pasted in admin does not collapse to one line.
          code: ({ node }: { node: { children?: { type?: string; text?: string }[] } }) =>
            `<pre><code>${escapeCode(
              (node.children ?? []).map((c) => (c.type === 'linebreak' ? '\n' : (c.text ?? ''))).join(''),
            )}</code></pre>`,
        }),
      })
    : ''
  const d = dateFor(post)
  const ogImage = typeof post.ogImage === 'object' && post.ogImage ? post.ogImage : null
  const origin = getServerSideURL()
  const ogPath = ogImage?.url || DEFAULT_OG_IMAGE
  return {
    id: String(post.id),
    slug: post.slug,
    title: post.title,
    excerpt: post.excerpt || '',
    category: post.category ?? null,
    author: post.author ?? null,
    authorRole: post.authorRole ?? null,
    dateLabel: d.long,
    dateISO: d.dateISO,
    readMinutes: readTimeMinutes(post),
    motif: post.motif || 'river',
    bodyHtml,
    dateModifiedISO: post.updatedAt ? new Date(post.updatedAt).toISOString() : d.dateISO,
    metaTitle: post.metaTitle,
    metaDescription: post.metaDescription,
    ogImageUrl: ogPath.startsWith('http') ? ogPath : `${origin}${ogPath}`,
    url: `${origin}/blog/${post.slug}`,
  }
}

// schema.org BlogPosting structured data for a post's <head> (SEO). Absolute
// URLs throughout, per the JSON-LD spec.
export const postJsonLd = (post: RenderedPost) => {
  const origin = new URL(post.url).origin
  return {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    ...(post.metaDescription || post.excerpt ? { description: post.metaDescription || post.excerpt } : {}),
    datePublished: post.dateISO,
    dateModified: post.dateModifiedISO,
    image: post.ogImageUrl,
    url: post.url,
    mainEntityOfPage: { '@type': 'WebPage', '@id': post.url },
    author: post.author
      ? { '@type': 'Person', name: post.author }
      : { '@type': 'Organization', name: 'Riverbed' },
    publisher: {
      '@type': 'Organization',
      name: 'Riverbed',
      logo: { '@type': 'ImageObject', url: `${origin}/og-default.png` },
    },
  }
}

// The published posts, newest first, as index-card summaries.
//
// ⚠ **UNBOUNDED ON PURPOSE: `pagination: false` and no limit, so every published
// post loads on every request to `/blog`**, where pagination then happens on the
// client. Deliberate at this size (4 posts), and recorded here — on the query
// itself, which is where anyone profiling `/blog` will land — so it stops
// cycling through the tracker as though it were outstanding work.
//
// **Revisit as the count approaches a hundred.** That is the trigger; server
// pagination is the fix when it arrives. Crawlability is NOT the reason to wait:
// the sitemap and the blog index's JSON-LD already enumerate every post, so
// search engines do not depend on that page paginating.
export const getPublishedPostsFn = createServerFn({ method: 'GET' }).handler(async (): Promise<PostSummary[]> => {
  const { getPayload } = await import('payload')
  const config = (await import('@payload-config')).default
  const payload = await getPayload({ config })
  const result = await payload.find({
    collection: 'posts',
    where: { _status: { equals: 'published' } },
    sort: '-publishedDate',
    depth: 0,
    pagination: false,
    overrideAccess: false,
  })
  return result.docs.map(toSummary)
})

// One published post by slug (drafts resolve to null → the route 404s), plus
// its neighbours for post-to-post navigation. `prev` is the older post, `next`
// the newer one (chronological reading order).
export const getPostBySlugFn = createServerFn({ method: 'GET' })
  .validator((slug: string) => slug)
  .handler(async ({ data: slug }): Promise<PostPageData | null> => {
    const { getPayload } = await import('payload')
    const config = (await import('@payload-config')).default
    const payload = await getPayload({ config })
    const result = await payload.find({
      collection: 'posts',
      where: { slug: { equals: slug } },
      limit: 1,
      depth: 1,
      overrideAccess: false,
    })
    const post = result.docs[0]
    if (!post) return null

    // Published posts newest-first; the current post's neighbours are its
    // adjacent entries (idx-1 newer, idx+1 older).
    const all = await payload.find({
      collection: 'posts',
      where: { _status: { equals: 'published' } },
      sort: '-publishedDate',
      depth: 0,
      pagination: false,
      overrideAccess: false,
      select: { slug: true, title: true },
    })
    const idx = all.docs.findIndex((d) => d.slug === post.slug)
    const toLink = (d?: { slug: string; title: string }): PostLink | null => (d ? { slug: d.slug, title: d.title } : null)
    const newer = idx > 0 ? toLink(all.docs[idx - 1]) : null
    const older = idx >= 0 && idx < all.docs.length - 1 ? toLink(all.docs[idx + 1]) : null

    return { post: await renderPost(post), prev: older, next: newer }
  })

// Shared by the /blog/$slug route head(). Pure function (no RPC round trip).
export const postMeta = (post: RenderedPost) => {
  const title = post.metaTitle || `${post.title} | Riverbed blog`
  // Fall back to the excerpt so every post ships a meta description even when
  // the SEO field is left blank (a missing description is an SEO-score hit).
  const description = post.metaDescription || post.excerpt || undefined
  return [
    { title },
    ...(description ? [{ name: 'description', content: description }] : []),
    { property: 'og:title', content: title },
    ...(description ? [{ property: 'og:description', content: description }] : []),
    { property: 'og:image', content: post.ogImageUrl },
    { property: 'og:type', content: 'article' },
    { property: 'article:published_time', content: post.dateISO },
    ...(post.author ? [{ property: 'article:author', content: post.author }] : []),
    { name: 'twitter:card', content: 'summary_large_image' },
    { name: 'twitter:title', content: title },
    ...(description ? [{ name: 'twitter:description', content: description }] : []),
    { name: 'twitter:image', content: post.ogImageUrl },
  ]
}
