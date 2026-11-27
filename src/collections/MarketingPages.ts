import type { CollectionConfig } from 'payload'

import { isAdmin } from '../access/roles'
import { canReadMarketingPage } from '../access/marketingPages'

// Public marketing/showcase pages (v1.5). Purpose-built block set derived
// from Riverbed's own product — deliberately small, not the template's
// pruned _frontend/blocks scaffold (permanently rejected, see the v1.5 spec's
// Constraints). Drafts/versions enabled so an editor can preview before
// publishing; a published page renders per-request server-side with no
// ISR/CDN caching, so a publish is live on the next request.
const RESERVED_SLUGS = new Set([
  'reader',
  'feeds',
  'login',
  'admin',
  'app-save',
  'app-tokens',
  'auth-meta',
  'app-outbox',
  'api',
  'auth',
  'account',
  'demo',
])

export const MarketingPages: CollectionConfig = {
  slug: 'marketing-pages',
  access: {
    create: isAdmin,
    delete: isAdmin,
    read: canReadMarketingPage,
    update: isAdmin,
  },
  admin: {
    defaultColumns: ['title', 'slug', '_status'],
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
      admin: { description: 'The public route key (e.g. "privacy" → /privacy). "home" is reserved for the homepage.' },
      validate: (value: string | null | undefined) => {
        if (!value) return 'A slug is required.'
        const normalized = value.trim().toLowerCase()
        if (normalized !== 'home' && RESERVED_SLUGS.has(normalized)) {
          return `"${value}" collides with an existing app route and cannot be used as a marketing page slug.`
        }
        return true
      },
    },
    {
      type: 'collapsible',
      label: 'SEO',
      fields: [
        { name: 'metaTitle', type: 'text' },
        { name: 'metaDescription', type: 'text', maxLength: 300 },
        { name: 'ogImage', type: 'upload', relationTo: 'media' },
      ],
    },
    {
      name: 'layout',
      type: 'blocks',
      minRows: 1,
      blocks: [
        {
          slug: 'heroWithVideo',
          labels: { singular: 'Hero with video', plural: 'Hero with video' },
          fields: [
            { name: 'heading', type: 'text', required: true },
            { name: 'subheading', type: 'text' },
            { name: 'ctaLabel', type: 'text' },
            { name: 'ctaHref', type: 'text' },
          ],
        },
        {
          slug: 'featureSection',
          labels: { singular: 'Feature section', plural: 'Feature sections' },
          fields: [
            { name: 'heading', type: 'text', required: true },
            { name: 'body', type: 'richText' },
            {
              name: 'features',
              type: 'array',
              fields: [
                { name: 'label', type: 'text', required: true },
                {
                  name: 'icon',
                  type: 'text',
                  admin: { description: 'A lucide-react icon name (e.g. "Rss", "BookOpen"), looked up at render time.' },
                },
              ],
            },
          ],
        },
        {
          slug: 'richText',
          labels: { singular: 'Rich text', plural: 'Rich text' },
          fields: [{ name: 'body', type: 'richText', required: true }],
        },
        {
          slug: 'faqList',
          labels: { singular: 'FAQ list', plural: 'FAQ lists' },
          fields: [
            {
              name: 'items',
              type: 'array',
              fields: [
                { name: 'question', type: 'text', required: true },
                { name: 'answer', type: 'richText', required: true },
              ],
            },
          ],
        },
        {
          slug: 'waitlistCta',
          labels: { singular: 'Waitlist CTA', plural: 'Waitlist CTAs' },
          fields: [
            { name: 'heading', type: 'text', required: true },
            { name: 'blurb', type: 'textarea', maxLength: 1_000 },
            { name: 'buttonLabel', type: 'text' },
          ],
        },
        // --- /features page block set (Phase 3, ACs 29-31) ---
        // Purpose-built for the bespoke Features layout. These render through
        // the same getMarketingPageBySlugFn switch + MarketingBlocks renderer
        // as the homepage blocks, so a `features` entry stays fully editable
        // (an admin edit publishes with no deploy) like every other page.
        {
          slug: 'featuresHeader',
          labels: { singular: 'Features header', plural: 'Features headers' },
          fields: [
            { name: 'eyebrow', type: 'text', admin: { description: 'Small label above the H1 (e.g. "What Riverbed does").' } },
            { name: 'heading', type: 'text', required: true },
            { name: 'subheading', type: 'textarea', maxLength: 400 },
          ],
        },
        {
          slug: 'featureDeepDive',
          labels: { singular: 'Feature deep-dive row', plural: 'Feature deep-dive rows' },
          fields: [
            { name: 'eyebrow', type: 'text' },
            { name: 'title', type: 'text', required: true },
            { name: 'body', type: 'richText' },
            {
              name: 'points',
              type: 'array',
              fields: [{ name: 'point', type: 'text', required: true }],
            },
            {
              name: 'visual',
              type: 'select',
              required: true,
              admin: { description: 'Which decorative illustration renders alongside this row.' },
              options: [
                { label: 'Feeds (density preview)', value: 'feeds' },
                { label: 'Keep (markdown card)', value: 'keep' },
                { label: 'Vault (file tree)', value: 'vault' },
              ],
            },
            {
              name: 'flip',
              type: 'checkbox',
              defaultValue: false,
              admin: { description: 'Place the visual on the left (text on the right) at desktop width.' },
            },
          ],
        },
        {
          slug: 'capabilityGrid',
          labels: { singular: 'Capability grid', plural: 'Capability grids' },
          fields: [
            { name: 'heading', type: 'text', required: true },
            { name: 'subheading', type: 'textarea', maxLength: 400 },
            {
              name: 'items',
              type: 'array',
              fields: [
                {
                  name: 'icon',
                  type: 'text',
                  admin: { description: 'A lucide-react icon name (e.g. "Rss", "Check"), looked up at render time.' },
                },
                { name: 'title', type: 'text', required: true },
                { name: 'body', type: 'textarea', maxLength: 400 },
              ],
            },
          ],
        },
        // --- homepage block set (Phase 3, AC 12; matches the MarketingHome design) ---
        {
          slug: 'featureCards',
          labels: { singular: 'Feature cards', plural: 'Feature cards' },
          fields: [
            { name: 'eyebrow', type: 'text' },
            { name: 'heading', type: 'text', required: true },
            { name: 'subheading', type: 'textarea', maxLength: 400 },
            {
              name: 'cards',
              type: 'array',
              maxRows: 3,
              fields: [
                { name: 'title', type: 'text', required: true },
                { name: 'body', type: 'textarea', maxLength: 400 },
              ],
            },
          ],
        },
        {
          slug: 'editorialQuote',
          labels: { singular: 'Editorial quote', plural: 'Editorial quotes' },
          fields: [
            { name: 'eyebrow', type: 'text' },
            { name: 'body', type: 'textarea', required: true, maxLength: 600 },
            {
              name: 'emphasis',
              type: 'text',
              admin: { description: 'A phrase inside the body to highlight in ember (must appear in the body verbatim).' },
            },
          ],
        },
      ],
    },
  ],
  timestamps: true,
}
