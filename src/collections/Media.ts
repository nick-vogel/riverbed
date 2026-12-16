import type { CollectionConfig } from 'payload'

import {
  FixedToolbarFeature,
  InlineToolbarFeature,
  lexicalEditor,
} from '@payloadcms/richtext-lexical'
import path from 'path'

import { anyone } from '../access/anyone'
import { authenticated } from '../access/authenticated'
import { rewriteMediaURLs } from '../hooks/rewriteMediaURLs'

export const Media: CollectionConfig = {
  slug: 'media',
  folders: true,
  access: {
    create: authenticated,
    delete: authenticated,
    read: anyone,
    update: authenticated,
  },
  hooks: {
    afterRead: [rewriteMediaURLs],
  },
  fields: [
    {
      name: 'alt',
      type: 'text',
    },
    {
      name: 'caption',
      type: 'richText',
      editor: lexicalEditor({
        features: ({ rootFeatures }) => {
          return [...rootFeatures, FixedToolbarFeature(), InlineToolbarFeature()]
        },
      }),
    },
  ],
  upload: {
    // Upload to the public/media directory making files publicly accessible even outside of Payload.
    // Anchored to the working directory (the project root for both `vite dev` and `vite preview`)
    // rather than `import.meta.url`, which moves into `dist/` once the config is bundled and would
    // otherwise resolve to a non-existent `dist/server/public/media`.
    staticDir: path.resolve(process.cwd(), 'public/media'),
    // `thumbnail` is a variant name declared on `sharpTransformer` in payload.config.ts.
    adminThumbnail: 'thumbnail',
  },
}
