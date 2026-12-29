import type { CollectionConfig } from 'payload'

import path from 'path'

import { anyone } from '../access/anyone'
import { isAdmin } from '../access/roles'

// One doc per site (`siteKey` in lib/faviconResolver.ts). Holds the site's favicon as a
// first-party upload, so every feed on the same site shares a single icon and
// nothing is fetched or stored twice (AC 24). Writes are system/admin only (the
// resolver runs with overrideAccess); read is public so the sidebar <img> loads
// it same-origin. Deliberately no Sharp variants: a 16-32px favicon must not be
// re-encoded into derivative sizes the way Media does.
export const Domains: CollectionConfig = {
  slug: 'domains',
  access: {
    create: isAdmin,
    delete: isAdmin,
    read: anyone,
    update: isAdmin,
  },
  hooks: {
    // Serve favicons from `/app-favicons?f=<filename>`, NOT the Payload
    // /api/domains/file route — which 404s in this Vite/Nitro setup, the same
    // reason Media rewrites to /media (see hooks/rewriteMediaURLs). Same-origin
    // either way.
    //
    // ⚠ **This used to rewrite to the static `/favicons/` path, and that was the
    // bug** (Asana 1217111955068438). Files land in `public/favicons`, but the
    // dev server serves that directory only as it looked at BOOT, and a favicon
    // is always written after boot — so a freshly resolved icon 404d until the
    // next restart, which is what reddened `gate-favicons`. It now points at a
    // route that reads the file per request.
    //
    // ⚠ **The filename must stay in the QUERY STRING.** Any path whose last
    // segment carries a file extension is answered by the asset middleware
    // before the router runs, so neither `/favicons/x.ico` nor
    // `/app-favicons/x.ico` can ever reach a handler. See `app/app-favicons.ts`
    // for the measurements.
    afterRead: [
      ({ doc }) => {
        if (doc && typeof doc === 'object' && typeof doc.url === 'string' && doc.url.startsWith('/api/domains/file/')) {
          const filename = doc.url.slice('/api/domains/file/'.length)
          doc.url = `/app-favicons?f=${encodeURIComponent(filename)}`
        }
        return doc
      },
    ],
  },
  admin: {
    useAsTitle: 'domain',
    group: 'Riverbed',
    defaultColumns: ['domain', 'sourceUrl', 'fetchedAt'],
  },
  fields: [
    {
      name: 'domain',
      type: 'text',
      required: true,
      unique: true,
      index: true,
      admin: { description: 'The site this icon belongs to: example.com for an ordinary site, blog.github.io for a blog on a shared host.' },
    },
    {
      name: 'sourceUrl',
      type: 'text',
      admin: { description: 'The favicon URL the stored blob was fetched from (used for conditional revalidation).' },
    },
    {
      name: 'fetchedAt',
      type: 'date',
      admin: { description: 'When the favicon was last (re)fetched; drives the TTL revalidation window.' },
    },
    { name: 'etag', type: 'text' },
    { name: 'lastModified', type: 'text' },
  ],
  upload: {
    staticDir: path.resolve(process.cwd(), 'public/favicons'),
    mimeTypes: ['image/*'],
  },
  timestamps: true,
}
