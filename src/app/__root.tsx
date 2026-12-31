import { withPayloadRoot } from '@payloadcms/tanstack-start/client'
import { createRootRoute, HeadContent, Scripts } from '@tanstack/react-router'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      // Default document title (AC 10 / WCAG: every page needs a non-empty
      // <title>); routes can override with a more specific one.
      { title: 'Riverbed' },
      // Responsive viewport (AC 26 mobile floor): without this, phones assume a
      // ~980px layout viewport and render the reader zoomed out. Locks the
      // layout width to the device so the 375px flows lay out at 375px.
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      // Confluence brand: river-blue browser chrome + Windows tile.
      { name: 'theme-color', content: '#0E4D6E' },
      { name: 'msapplication-TileColor', content: '#0E4D6E' },
    ],
    links: [
      // Brand fonts are self-hosted (Geist Sans/Mono in public/fonts, wired via
      // @font-face in globals.css; reading serif = Georgia stack). No Google
      // Fonts.
      //
      // ⚠ The Inter/Roboto load that used to sit here was NOT leftover, which is
      // what this comment claimed until 2026-08-06. It was serving the ADMIN
      // panel: Payload's design tokens hard-code `--font-family-sans: 'Inter'`
      // and every heading token derives from it. Dropping the link left /admin
      // asking for a font nothing served, and its headings render in the browser
      // default serif because that token carries no generic fallback. /admin now
      // gets Geist from `src/payload-overrides.css`, linked from the head of
      // src/app/_payload.tsx. That route links two other sheets first, and BOTH
      // matter: `src/payload-foundation.css` is ours (a barrel of @imports into
      // @payloadcms/ui, and the file through which `tokens.css` (and
      // `typography.css` with its `'Inter'` token) actually enter), then
      // `@payloadcms/ui/css/app.css`. The public pages get the same tokens from
      // `src/frontend-base.css`, linked from src/app/_frontend.tsx.
      // `src/lib/adminFonts.test.ts` pins the three admin links and their order.
      // Do not "clean up" a font load from this file, or an @import from that
      // barrel, without checking /admin first.
      // Favicon set — broad coverage. Safari desktop does not reliably render SVG
      // favicons and iOS Home Screen uses apple-touch-icon (not the manifest), so
      // PNG + ICO carry the load and SVG is a progressive enhancement.
      { rel: 'icon', href: '/favicon.ico', sizes: '32x32' },
      { rel: 'icon', type: 'image/png', sizes: '32x32', href: '/favicon-32.png' },
      { rel: 'icon', type: 'image/png', sizes: '16x16', href: '/favicon-16.png' },
      { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
      { rel: 'apple-touch-icon', href: '/icons/apple-touch-icon.png' },
      { rel: 'mask-icon', href: '/mask-icon.svg', color: '#0E4D6E' },
      { rel: 'manifest', href: '/manifest.webmanifest' },
    ],
  }),
  // Single Payload integration touch point: `withPayloadRoot` renders the
  // Payload admin document shell on `/admin` routes and our own shell
  // everywhere else. No root loader, no manual theme/html threading.
  shellComponent: withPayloadRoot(MarketingHtml),
})

// Frontend `globals.css` is wrapped in `@layer tailwind` (see
// `postcss-wrap-layer.js`), and Payload's UI styles live in earlier layers
// such as `payload-default`. With cascade layers, the layer declared LAST
// wins, so `tailwind` must be ordered after Payload's layers for the
// frontend's utilities to apply.
// Previously this happened only by accident — `globals.css` was injected by
// client JS after hydration, so it loaded last (causing a FOUC). Now that the
// stylesheet is render-blocking, we pin the layer order explicitly so the
// cascade is deterministic regardless of stylesheet load order. This shell is
// frontend-only (Payload renders its own document on `/admin`), so it does not
// affect the admin UI.
const layerOrder = '@layer base, properties, utilities, payload, payload-default, tailwind;'

function MarketingHtml({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/*
          A hoistable style (has `href` + `precedence`) so React manages it as a
          resource. It is rendered before `HeadContent`, so its precedence group
          is encountered first and React places it above every other stylesheet
          in <head> — guaranteeing the layer order is parsed before any CSS that
          declares those layers.
        */}
        <style href="frontend-layer-order" precedence="frontend-layer-order">
          {layerOrder}
        </style>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}
