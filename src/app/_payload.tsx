import { payloadLayoutRoute } from '@payloadcms/tanstack-start/client'
import { createFileRoute } from '@tanstack/react-router'
// Imported as URLs and linked from this route's head, so only /admin loads them. A
// side-effect `import 'x.css'` in a route file goes into the entry CSS instead, which
// every page waits for before it paints (riverbed#98).
import payloadFoundationCss from '@/payload-foundation.css?url'
import payloadAppCss from '@payloadcms/ui/css/app.css?url'
import payloadOverridesCss from '@/payload-overrides.css?url'

import { getLayoutDataFn, serverFunctionHandler } from './_payload/server.functions.js'

export const Route = createFileRoute('/_payload')({
  ...payloadLayoutRoute({
    load: getLayoutDataFn,
    serverFunction: serverFunctionHandler,
  }),
  // The order matters: resets and tokens, then Payload's components, then ours.
  // `src/lib/adminFonts.test.ts` pins it.
  head: () => ({
    links: [payloadFoundationCss, payloadAppCss, payloadOverridesCss].map((href) => ({
      rel: 'stylesheet',
      href,
    })),
  }),
})
