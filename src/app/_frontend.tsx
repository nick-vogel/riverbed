import { createFileRoute, Outlet, useRouterState } from '@tanstack/react-router'
import { useEffect } from 'react'

import { op } from '@/lib/op'
import { InitTheme } from '@/providers/Theme/InitTheme'
import { Providers } from '@/providers'
// Import the stylesheet as a URL so it can be emitted as a render-blocking
// `<link rel="stylesheet">` in the initial SSR HTML. A bare side-effect import
// (`import '@/globals.css'`) is only injected by client JS after hydration,
// leaving the first paint unstyled (FOUC). This is the demo's mechanism; the
// scaffold dropped it with the frontend pages, which is why app-route Tailwind
// utilities never rendered. It lives here (frontend routes only) rather than in
// __root.tsx, so /admin does NOT load globals.css. The `@layer` order pinned in
// the __root shell keeps the cascade deterministic regardless of load order.
import globalsCss from '@/globals.css?url'
// Payload's resets, tokens and global element rules, which these pages are laid out on.
import frontendBaseCss from '@/frontend-base.css?url'

export const Route = createFileRoute('/_frontend')({
  head: () => ({
    links: [
      { rel: 'stylesheet', href: frontendBaseCss },
      { rel: 'stylesheet', href: globalsCss },
    ],
  }),
  component: FrontendLayout,
})

function FrontendLayout() {
  // The ONE place page views are reported. `op.ts` sets `trackScreenViews: false`,
  // so nothing else observes navigation and a surface outside this layout would be
  // silent — which is not hypothetical: waking analytics only from the five event
  // call sites left `/features`, `/faq`, `/privacy` and `/blog` reporting nothing.
  //
  // ⚠ The PATHNAME is passed explicitly, and that is the whole point. `screenView()`
  // called with no argument uses `window.location.href` and dedupes on it, so
  // `/reader?feed=A` and `/reader?feed=B` would be two views — and `reader.tsx`
  // rewrites that search on every sidebar filter click, so the `/reader` number
  // would count clicks instead of visits. Passing the path makes `screenView` dedupe
  // on the path, so a search-only change is correctly not a new view. Nick's call,
  // 2026-08-03.
  //
  // Reading the path from the ROUTER rather than from `window.location` is
  // future-proofing, and today it is equivalent: `src/` contains exactly one
  // `navigate()` call and it changes only the search, and there is no `<Link>` from
  // `@tanstack/react-router` anywhere, so every page transition is a document load.
  // The day someone adds router links, this keeps reporting instead of going quiet.
  // ⚠ That client-side branch is therefore UNEXERCISED by the gate, because the app
  // gives it nothing to drive. Recorded rather than faked — see the note in
  // scripts/gate-analytics.mjs.
  //
  // It lives on the `_frontend` layout rather than `__root` for the same reason
  // globals.css does: `/admin` is a Payload surface under `_payload` and must not be
  // instrumented.
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  useEffect(() => {
    op()?.screenView(pathname)
  }, [pathname])

  return (
    <div data-frontend="" className="font-sans">
      <InitTheme />
      <Providers>
        <Outlet />
      </Providers>
    </div>
  )
}
