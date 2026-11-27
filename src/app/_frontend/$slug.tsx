import { createFileRoute, notFound } from '@tanstack/react-router'

import { MarketingBlocks } from '../../components/MarketingBlocks'
import { MarketingLayout } from '../../components/MarketingLayout'
import { getMarketingPageBySlugFn, marketingPageMeta } from '../../functions/marketingPage.functions'
import { canonicalLink } from '../../utilities/canonical'

// Public marketing page renderer, per-request SSR (no ISR/CDN caching of the
// page body — the loader hits Payload on every request, so a publish is
// live on the very next request, AC 4). Reserved words (app routes) can
// never collide here — the collection's slug field rejects them at write
// time (src/collections/MarketingPages.ts), not detected here after the
// fact.
export const Route = createFileRoute('/_frontend/$slug')({
  loader: async ({ params }) => {
    const page = await getMarketingPageBySlugFn({ data: params.slug })
    if (!page) throw notFound()
    return page
  },
  head: ({ loaderData, params }) => ({
    meta: loaderData ? marketingPageMeta(loaderData) : [],
    links: loaderData ? [canonicalLink(`/${params.slug}`)] : [],
  }),
  component: MarketingPageRoute,
  notFoundComponent: () => <p className="p-8 text-muted-foreground">Page not found.</p>,
})

function MarketingPageRoute() {
  const page = Route.useLoaderData()
  return (
    <MarketingLayout active={page.slug}>
      <div data-testid="marketing-page" data-slug={page.slug}>
        <MarketingBlocks blocks={page.blocks} />
      </div>
    </MarketingLayout>
  )
}
