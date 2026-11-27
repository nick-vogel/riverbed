import { createFileRoute, notFound } from '@tanstack/react-router'

import { MarketingBlocks } from '../../components/MarketingBlocks'
import { MarketingLayout } from '../../components/MarketingLayout'
import { getMarketingPageBySlugFn, marketingPageMeta } from '../../functions/marketingPage.functions'
import { canonicalLink } from '../../utilities/canonical'

// `/features` — the bespoke Features page (Phase 3, ACs 29-31). A dedicated
// STATIC route (it wins over the dynamic `$slug` route in TanStack Router), so
// the page can carry the Features-specific chrome (`active="features"`) while
// still rendering from a block-driven `features` entry in the marketing-pages
// collection. All visible copy is Payload-managed, so an admin edit publishes
// with no deploy — the same per-request SSR + no-cache round trip the homepage
// and `$slug` pages use (getMarketingPageBySlugFn). The only hardcoded content
// is the three decorative row visuals (rendered by MarketingBlocks), which are
// fixed product illustrations, not copy.
export const Route = createFileRoute('/_frontend/features')({
  loader: async () => {
    const page = await getMarketingPageBySlugFn({ data: 'features' })
    if (!page) throw notFound()
    return page
  },
  head: ({ loaderData }) => ({
    meta: loaderData ? marketingPageMeta(loaderData) : [],
    links: [canonicalLink('/features')],
  }),
  component: FeaturesRoute,
  notFoundComponent: () => <p className="p-8 text-muted-foreground">The features page has not been published yet.</p>,
})

function FeaturesRoute() {
  const page = Route.useLoaderData()
  return (
    <MarketingLayout active="features">
      <div data-testid="marketing-page" data-slug={page.slug}>
        <MarketingBlocks blocks={page.blocks} />
      </div>
    </MarketingLayout>
  )
}
