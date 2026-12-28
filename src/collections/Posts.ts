import type { CollectionConfig } from 'payload'

import { isAdmin } from '../access/roles'
import { publishedOrAdmin } from '../access/publishedOrAdmin'

// The content-marketing blog (UI-overhaul Phase 4, ACs 16-19). Same shape and
// access contract as MarketingPages: drafts/versions enabled so an editor can
// preview before publishing, admin-only writes, public reads see published only.
// A published post renders per-request server-side (no ISR/CDN caching, see
// src/functions/post.functions.ts), so a publish is live on the next request.
// Posts render at /blog/<slug>; the blog's own RSS feed lives at /blog/rss.xml.
//
// Slug reservations: 'rss.xml' is the feed route under /blog. A static route
// wins over the dynamic $slug in TanStack Router, so a post slugged 'rss.xml'
// could never actually be reached, but reserving it keeps the failure obvious
// at write time rather than as a silently unreachable post.
const RESERVED_SLUGS = new Set(['rss.xml', 'index'])

export const Posts: CollectionConfig = {
  slug: 'posts',
  access: {
    create: isAdmin,
    delete: isAdmin,
    read: publishedOrAdmin,
    update: isAdmin,
  },
  admin: {
    defaultColumns: ['title', 'slug', 'category', 'publishedDate', '_status'],
    useAsTitle: 'title',
    group: 'Riverbed',
  },
  versions: {
    drafts: true,
  },
  fields: [
    { name: 'title', type: 'text', required: true },
    {
      name: 'slug',
      type: 'text',
      required: true,
      unique: true,
      index: true,
      admin: { description: 'The public route key (e.g. "why-save-with-why" → /blog/why-save-with-why).' },
      validate: (value: string | null | undefined) => {
        if (!value) return 'A slug is required.'
        const normalized = value.trim().toLowerCase()
        if (RESERVED_SLUGS.has(normalized)) {
          return `"${value}" is reserved (it collides with a /blog route) and cannot be used as a post slug.`
        }
        return true
      },
    },
    {
      name: 'excerpt',
      type: 'textarea',
      maxLength: 300,
      admin: { description: 'Short summary shown on the /blog index cards and used as the RSS description and meta-description fallback.' },
    },
    {
      name: 'category',
      type: 'select',
      admin: { description: 'Drives the /blog category filter.' },
      options: [
        { label: 'Product', value: 'Product' },
        { label: 'Engineering', value: 'Engineering' },
        { label: 'Design', value: 'Design' },
        { label: 'Guides', value: 'Guides' },
        { label: 'Company', value: 'Company' },
      ],
    },
    {
      type: 'row',
      fields: [
        { name: 'author', type: 'text', admin: { width: '50%' } },
        {
          name: 'authorRole',
          type: 'text',
          admin: { width: '50%', description: 'Optional byline role (e.g. "Design").' },
        },
      ],
    },
    {
      type: 'row',
      fields: [
        {
          name: 'publishedDate',
          type: 'date',
          admin: { width: '50%', description: 'The public post date shown in the byline and RSS <pubDate>.', date: { pickerAppearance: 'dayOnly' } },
        },
        {
          name: 'readMinutes',
          type: 'number',
          min: 1,
          admin: { width: '50%', description: 'Estimated read time in minutes. Computed from the body word count when left blank.' },
        },
      ],
    },
    {
      name: 'motif',
      type: 'select',
      defaultValue: 'river',
      admin: { description: 'Cover motif variant used for the generated cover on the index and post pages.' },
      options: [
        { label: 'River', value: 'river' },
        { label: 'Ember', value: 'ember' },
        { label: 'Teal', value: 'teal' },
        { label: 'Slate', value: 'slate' },
        { label: 'Dusk', value: 'dusk' },
      ],
    },
    {
      name: 'featured',
      type: 'checkbox',
      defaultValue: false,
      admin: { description: 'Show this post as the featured lead on the /blog index. The newest featured post wins if several are set.' },
    },
    { name: 'body', type: 'richText', required: true },
    {
      type: 'collapsible',
      label: 'SEO',
      fields: [
        { name: 'metaTitle', type: 'text' },
        { name: 'metaDescription', type: 'text', maxLength: 300 },
        { name: 'ogImage', type: 'upload', relationTo: 'media' },
      ],
    },
  ],
  timestamps: true,
}
