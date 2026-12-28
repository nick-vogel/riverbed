// Fully-qualified (protocol + host): the document's own `ogImage` if set, else
// the site-wide default, so every shared page unfurls with a picture. Never a
// bare path: card validators and unfurlers require an absolute URL and silently
// render no image otherwise.
const DEFAULT_OG_IMAGE = '/og-default.png'

export const resolveOgImage = (ogImage: string | { url?: string | null } | null | undefined, origin: string): string => {
  const path = (typeof ogImage === 'object' && ogImage?.url) || DEFAULT_OG_IMAGE
  return path.startsWith('http') ? path : `${origin}${path}`
}

/** The title, description, OG and Twitter tags of one public page. */
export const pageMeta = ({
  title,
  description,
  image,
  type,
  extra = [],
}: {
  title: string
  description?: string
  image: string
  type: 'website' | 'article'
  /** Tags that belong to this `og:type`, placed right after it. */
  extra?: { property: string; content: string }[]
}) => [
  { title },
  ...(description ? [{ name: 'description', content: description }] : []),
  { property: 'og:title', content: title },
  ...(description ? [{ property: 'og:description', content: description }] : []),
  { property: 'og:image', content: image },
  { property: 'og:type', content: type },
  ...extra,
  { name: 'twitter:card', content: 'summary_large_image' },
  { name: 'twitter:title', content: title },
  ...(description ? [{ name: 'twitter:description', content: description }] : []),
  { name: 'twitter:image', content: image },
]
