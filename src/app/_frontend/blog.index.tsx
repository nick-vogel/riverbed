import { createFileRoute } from '@tanstack/react-router'

import { BlogIndex } from '../../components/BlogIndex'
import { MarketingLayout } from '../../components/MarketingLayout'
import { getPublishedPostsFn } from '../../functions/post.functions'
import { getServerSideURL } from '../../utilities/getURL'
import { canonicalLink } from '../../utilities/canonical'

// `/blog` — the content-marketing blog index (Phase 4, AC 17). Renders through
// the shared MarketingLayout (AC 30: the Features nav item appears here too,
// live-verified by gate-blog.mjs). Posts are fetched per-request server-side
// (getPublishedPostsFn, no cache), so a publish is live on the next request.
//
// ⚠ **EVERY published post loads on every request, and pagination happens on the
// client** — `getPublishedPostsFn` takes no limit. Deliberate at this size, with
// the watch threshold and its revisit trigger recorded on the QUERY itself in
// `src/functions/post.functions.ts`. It lives there rather than here because
// that is where the unbounded `find` actually is, and where anyone profiling
// this page ends up looking.
const BLOG_TITLE = 'The Riverbed blog'
const BLOG_DESCRIPTION =
  'Notes on reading, keeping, and owning your words: RSS, feed readers, and markdown vault workflows from the team building Riverbed.'

export const Route = createFileRoute('/_frontend/blog/')({
  loader: async () => {
    const posts = await getPublishedPostsFn()
    const origin = getServerSideURL()
    return { posts, origin, ogImageUrl: `${origin}/og-default.png` }
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: BLOG_TITLE },
      { name: 'description', content: BLOG_DESCRIPTION },
      { property: 'og:title', content: BLOG_TITLE },
      { property: 'og:description', content: BLOG_DESCRIPTION },
      { property: 'og:image', content: loaderData?.ogImageUrl ?? '' },
      { property: 'og:type', content: 'website' },
      { name: 'twitter:card', content: 'summary_large_image' },
      { name: 'twitter:title', content: BLOG_TITLE },
      { name: 'twitter:image', content: loaderData?.ogImageUrl ?? '' },
    ],
    links: [
      canonicalLink('/blog'),
      { rel: 'alternate', type: 'application/rss+xml', title: 'The Riverbed blog', href: '/blog/rss.xml' },
    ],
  }),
  component: BlogIndexRoute,
})

function BlogIndexRoute() {
  const { posts, origin } = Route.useLoaderData()
  return (
    <MarketingLayout active="blog">
      <BlogIndex posts={posts} origin={origin} />
    </MarketingLayout>
  )
}
