import { createFileRoute } from '@tanstack/react-router'

// `/home` answers with a permanent redirect to `/`. The homepage is the marketing
// page whose slug is `home`, so without this route `/$slug` would show it under a
// second address. The query string is passed on as it was written, because the
// router's own redirect parses it, which turns `1.0` into `1` and rounds long numbers.
export const Route = createFileRoute('/home')({
  server: {
    handlers: {
      GET: ({ request }) =>
        new Response(null, { status: 308, headers: { Location: `/${new URL(request.url).search}` } }),
    },
  },
})
