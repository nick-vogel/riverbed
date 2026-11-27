import { createFileRoute, notFound } from '@tanstack/react-router'
import { useEffect } from 'react'

import { MarketingBlocks } from '../../components/MarketingBlocks'
import { MarketingLayout } from '../../components/MarketingLayout'
import { getMarketingPageBySlugFn, marketingPageMeta } from '../../functions/marketingPage.functions'
import { canonicalLink } from '../../utilities/canonical'

// `/` — the public marketing homepage, rendering the page whose slug is
// `home` (the homepage's canonical route is `/`, not `/home`).
//
// Any authenticated user (reader OR admin role) landing here redirects to
// `/reader` — `/admin` remains directly reachable for admins. This is
// Step 4's layer on top of Step 3's now-real `/` route.
//
// `login.tsx` no longer relies on this: its post-auth redirects go straight
// to `/reader`, because chaining through here meant every sign-in flashed the
// marketing homepage first. This check still matters for an already-signed-in
// visitor who navigates to `/` directly (a bookmark, the logo link, a shared
// URL), which is why it stays.
export const Route = createFileRoute('/_frontend/')({
  loader: async () => {
    const page = await getMarketingPageBySlugFn({ data: 'home' })
    if (!page) throw notFound()
    return page
  },
  head: ({ loaderData }) => ({
    meta: loaderData ? marketingPageMeta(loaderData) : [],
    // The homepage's canonical is `/`, never `/home` — the `home` slug is an
    // implementation detail of the marketing-pages collection.
    links: [canonicalLink('/')],
  }),
  component: HomeRoute,
  notFoundComponent: () => <p className="p-8 text-muted-foreground">The homepage has not been published yet.</p>,
})

function HomeRoute() {
  const page = Route.useLoaderData()

  // The marketing content below renders unconditionally in SSR (Step 3's
  // no-JS gate depends on this — curl / must show homepage content for
  // EVERY visitor, not just anonymous ones). The auth-redirect is a
  // client-only side effect layered on top, not a render gate: an
  // authenticated visitor with JS enabled sees a brief flash of the
  // homepage before redirecting to /reader, the same tradeoff reader.tsx
  // already accepts for its own unauthenticated-visitor check.
  useEffect(() => {
    fetch('/api/users/me', { credentials: 'include' })
      .then((r) => r.json())
      .then((j) => {
        if (j?.user) window.location.href = '/reader'
      })
      .catch(() => {
        // A dropped probe means no redirect. The homepage already rendered for
        // this visitor, and staying on it is the anonymous experience.
      })
  }, [])

  return (
    <MarketingLayout>
      <div data-testid="marketing-page" data-slug={page.slug}>
        <MarketingBlocks blocks={page.blocks} />
      </div>
    </MarketingLayout>
  )
}
