import { createFileRoute, notFound } from '@tanstack/react-router'

import { BlogPost } from '../../components/BlogPost'
import { MarketingLayout } from '../../components/MarketingLayout'
import { getPostBySlugFn, postMeta } from '../../functions/post.functions'
import { canonicalLink } from '../../utilities/canonical'

// `/blog/$slug` — a single blog post (Phase 4, AC 17). Per-request SSR, no cache,
// so a publish is live on the next request. Reads run with overrideAccess: false
// and no user, so a draft slug resolves to null → notFound() → a public 404
// (drafts never leak). The static `/blog/rss.xml` feed route wins over this
// dynamic segment, so 'rss.xml' can never be shadowed by a post slug.
export const Route = createFileRoute('/_frontend/blog/$slug')({
  loader: async ({ params }) => {
    const data = await getPostBySlugFn({ data: params.slug })
    if (!data) throw notFound()
    return data
  },
  head: ({ loaderData, params }) => ({
    meta: loaderData ? postMeta(loaderData.post) : [],
    links: loaderData
      ? [
          canonicalLink(`/blog/${params.slug}`),
          { rel: 'alternate', type: 'application/rss+xml', title: 'The Riverbed blog', href: '/blog/rss.xml' },
        ]
      : [],
  }),
  component: BlogPostRoute,
  notFoundComponent: () => <p className="p-8 text-muted-foreground">Post not found.</p>,
})

function BlogPostRoute() {
  const { post, prev, next } = Route.useLoaderData()
  return (
    <MarketingLayout active="blog">
      <BlogPost post={post} prev={prev} next={next} />
    </MarketingLayout>
  )
}
