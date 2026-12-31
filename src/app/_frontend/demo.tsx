import { createFileRoute } from '@tanstack/react-router'

import { canonicalLink } from '../../utilities/canonical'
import { DemoPage } from './DemoPage'

// ⚠ THIS FILE HOLDS THE ROUTE AND NOTHING ELSE. Whatever a route file runs or exports beside
// `Route` stays in the entry bundle, with everything it imports. The page once lived here,
// and every public page then loaded the reader's code (riverbed#99). The page is in
// `DemoPage.tsx`, and `scripts/gate-reader-chunk.mjs` checks the build.
export const Route = createFileRoute('/_frontend/demo')({
  // `/demo` is a public, indexable marketing surface (it is listed in
  // sitemap.xml), so it carries a self-referencing canonical like every other
  // public page. It has no loader, so the path is the route's own literal one.
  head: () => ({
    links: [canonicalLink('/demo')],
  }),
  component: DemoPage,
})
