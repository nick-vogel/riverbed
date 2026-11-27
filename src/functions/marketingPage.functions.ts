import { createServerFn } from '@tanstack/react-start'

import { assertNever } from '@/lib/assertNever'

// Rendered, not raw — richText (lexical) fields are converted to HTML
// server-side here (convertLexicalToHTMLAsync, the first-party converter
// already shipped with @payloadcms/richtext-lexical, no new dependency —
// sidesteps this repo's confirmed CJS-in-server-route crash class) so the
// client component only ever does dangerouslySetInnerHTML, matching the
// existing pattern in src/app/reader.tsx's article view.
export type RenderedBlock =
  | { blockType: 'heroWithVideo'; heading: string; subheading?: string | null; ctaLabel?: string | null; ctaHref?: string | null }
  | { blockType: 'featureSection'; heading: string; bodyHtml: string; features: { label: string; icon?: string | null }[] }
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
      items: { icon?: string | null; title: string; body?: string | null }[]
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
  // Fully-qualified URL (protocol + host, not just a path) — the page's own
  // `ogImage` if set, else the site-wide default (AC 8's fallback, so every
  // shared page unfurls with a picture, per S7). Never null: `/og-default.png`
  // is always the floor. A relative path here is a real bug, not a style
  // choice — Twitter/LinkedIn card validators and unfurlers require an
  // absolute og:image/twitter:image URL and silently render no image
  // otherwise (a review caught this: the previous version emitted a bare
  // path, which passed its own gate's substring check while being broken
  // against a real deployed host).
  ogImageUrl: string
  blocks: RenderedBlock[]
}

const DEFAULT_OG_IMAGE = '/og-default.png'

// Shared by every marketing route's head() (AC 8: unique title + meta
// description + OG/Twitter tags per page, homepage's own image or the
// site-wide default). Pure function, not a server function — no need to
// round-trip this through the RPC boundary.
export const marketingPageMeta = (page: RenderedMarketingPage) => {
  const title = page.metaTitle || page.title
  const description = page.metaDescription || undefined
  return [
    { title },
    ...(description ? [{ name: 'description', content: description }] : []),
    { property: 'og:title', content: title },
    ...(description ? [{ property: 'og:description', content: description }] : []),
    { property: 'og:image', content: page.ogImageUrl },
    { property: 'og:type', content: 'website' },
    { name: 'twitter:card', content: 'summary_large_image' },
    { name: 'twitter:title', content: title },
    ...(description ? [{ name: 'twitter:description', content: description }] : []),
    { name: 'twitter:image', content: page.ogImageUrl },
  ]
}

// Public, unauthenticated read — the same `canReadMarketingPage` access rule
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
              features: (block.features ?? []).map((f) => ({ label: f.label, icon: f.icon })),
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
              items: (block.items ?? []).map((it) => ({ icon: it.icon, title: it.title, body: it.body })),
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

    const ogImage = typeof page.ogImage === 'object' && page.ogImage ? page.ogImage : null
    const { getServerSideURL } = await import('../utilities/getURL')
    const origin = getServerSideURL()
    const ogPath = ogImage?.url || DEFAULT_OG_IMAGE

    return {
      id: String(page.id),
      title: page.title,
      slug: page.slug,
      metaTitle: page.metaTitle,
      metaDescription: page.metaDescription,
      ogImageUrl: ogPath.startsWith('http') ? ogPath : `${origin}${ogPath}`,
      blocks,
    }
  })
