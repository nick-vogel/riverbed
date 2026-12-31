import { createServerFn } from '@tanstack/react-start'

import { assertNever } from '@/lib/assertNever'
import type { LucideIconShapes } from '@/lib/lucideIcon'

import { pageMeta, resolveOgImage } from './pageMeta'

// Rendered, not raw — richText (lexical) fields are converted to HTML
// server-side here (convertLexicalToHTMLAsync, the first-party converter
// already shipped with @payloadcms/richtext-lexical, no new dependency —
// sidesteps this repo's confirmed CJS-in-server-route crash class) so the
// client component only ever does dangerouslySetInnerHTML, matching the
// existing pattern in src/app/reader.tsx's article view.
export type RenderedBlock =
  | { blockType: 'heroWithVideo'; heading: string; subheading?: string | null; ctaLabel?: string | null; ctaHref?: string | null }
  | { blockType: 'featureSection'; heading: string; bodyHtml: string; features: { label: string; icon: LucideIconShapes | null }[] }
  | { blockType: 'richText'; bodyHtml: string }
  | { blockType: 'faqList'; items: { question: string; answerHtml: string }[] }
  | { blockType: 'waitlistCta'; heading: string; blurb?: string | null; buttonLabel?: string | null }
  // --- /features page blocks (Phase 3, ACs 29-31) ---
  | { blockType: 'featuresHeader'; eyebrow?: string | null; heading: string; subheading?: string | null }
  | {
      blockType: 'featureDeepDive'
      eyebrow?: string | null
      title: string
      bodyHtml: string
      points: string[]
      visual: 'feeds' | 'keep' | 'vault'
      flip: boolean
    }
  | {
      blockType: 'capabilityGrid'
      heading: string
      subheading?: string | null
      items: { icon: LucideIconShapes | null; title: string; body?: string | null }[]
    }
  | {
      blockType: 'featureCards'
      eyebrow?: string | null
      heading: string
      subheading?: string | null
      cards: { title: string; body?: string | null }[]
    }
  | { blockType: 'editorialQuote'; eyebrow?: string | null; body: string; emphasis?: string | null }

type RenderedMarketingPage = {
  id: string
  title: string
  slug: string
  metaTitle?: string | null
  metaDescription?: string | null
  // From `resolveOgImage`, so always fully-qualified and never null.
  ogImageUrl: string
  blocks: RenderedBlock[]
}

// Shared by every marketing route's head() (AC 8: unique title + meta
// description + OG/Twitter tags per page, homepage's own image or the
// site-wide default). Pure function, not a server function — no need to
// round-trip this through the RPC boundary.
export const marketingPageMeta = (page: RenderedMarketingPage) =>
  pageMeta({
    title: page.metaTitle || page.title,
    description: page.metaDescription || undefined,
    image: page.ogImageUrl,
    type: 'website',
  })

// Public, unauthenticated read — the same `publishedOrAdmin` access rule
// (published-or-admin) applies via overrideAccess: false, but this loader
// always runs with no user context, so in practice it only ever sees
// published pages. Per-request, no caching, so a publish is live on the
// very next request (AC 4).
export const getMarketingPageBySlugFn = createServerFn({ method: 'GET' })
  .validator((slug: string) => slug)
  .handler(async ({ data: slug }): Promise<RenderedMarketingPage | null> => {
    const { getPayload } = await import('payload')
    const config = (await import('@payload-config')).default
    const payload = await getPayload({ config })
    const { convertLexicalToHTMLAsync } = await import('@payloadcms/richtext-lexical/html-async')
    const { resolveLucideIcon } = await import('@/lib/lucideIcon')

    const result = await payload.find({
      collection: 'marketing-pages',
      where: { slug: { equals: slug } },
      limit: 1,
      depth: 1,
      overrideAccess: false,
    })
    const page = result.docs[0]
    if (!page) return null

    const toHtml = async (data: unknown): Promise<string> =>
      data ? convertLexicalToHTMLAsync({ data: data as never }) : ''

    const blocks: RenderedBlock[] = await Promise.all(
      (page.layout ?? []).map(async (block): Promise<RenderedBlock> => {
        switch (block.blockType) {
          case 'heroWithVideo':
            return {
              blockType: 'heroWithVideo',
              heading: block.heading,
              subheading: block.subheading,
              ctaLabel: block.ctaLabel,
              ctaHref: block.ctaHref,
            }
          case 'featureSection':
            return {
              blockType: 'featureSection',
              heading: block.heading,
              bodyHtml: await toHtml(block.body),
              features: await Promise.all(
                (block.features ?? []).map(async (f) => ({ label: f.label, icon: await resolveLucideIcon(f.icon) })),
              ),
            }
          case 'richText':
            return { blockType: 'richText', bodyHtml: await toHtml(block.body) }
          case 'faqList':
            return {
              blockType: 'faqList',
              items: await Promise.all(
                (block.items ?? []).map(async (item) => ({ question: item.question, answerHtml: await toHtml(item.answer) })),
              ),
            }
          case 'waitlistCta':
            return {
              blockType: 'waitlistCta',
              heading: block.heading,
              blurb: block.blurb,
              buttonLabel: block.buttonLabel,
            }
          case 'featuresHeader':
            return {
              blockType: 'featuresHeader',
              eyebrow: block.eyebrow,
              heading: block.heading,
              subheading: block.subheading,
            }
          case 'featureDeepDive':
            return {
              blockType: 'featureDeepDive',
              eyebrow: block.eyebrow,
              title: block.title,
              bodyHtml: await toHtml(block.body),
              points: (block.points ?? []).map((p) => p.point),
              visual: block.visual,
              flip: Boolean(block.flip),
            }
          case 'capabilityGrid':
            return {
              blockType: 'capabilityGrid',
              heading: block.heading,
              subheading: block.subheading,
              items: await Promise.all(
                (block.items ?? []).map(async (it) => ({
                  icon: await resolveLucideIcon(it.icon),
                  title: it.title,
                  body: it.body,
                })),
              ),
            }
          case 'featureCards':
            return {
              blockType: 'featureCards',
              eyebrow: block.eyebrow,
              heading: block.heading,
              subheading: block.subheading,
              cards: (block.cards ?? []).map((c) => ({ title: c.title, body: c.body })),
            }
          case 'editorialQuote':
            return {
              blockType: 'editorialQuote',
              eyebrow: block.eyebrow,
              body: block.body,
              emphasis: block.emphasis,
            }
          default:
            // A new block type in `MarketingPages.ts` reaches here as a real
            // member rather than as `never`, so it fails `tsc` at this line
            // instead of rendering nothing with no signal. The cast this
            // replaced made the arm compile whatever `block` was, which is what
            // let the four coordinated sites drift.
            return assertNever(block, 'Unknown marketing page block type')
        }
      }),
    )

    const { getServerSideURL } = await import('../utilities/getURL')

    return {
      id: String(page.id),
      title: page.title,
      slug: page.slug,
      metaTitle: page.metaTitle,
      metaDescription: page.metaDescription,
      ogImageUrl: resolveOgImage(page.ogImage, getServerSideURL()),
      blocks,
    }
  })
