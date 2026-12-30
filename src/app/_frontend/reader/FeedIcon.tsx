import { Rss } from 'lucide-react'
import React, { useEffect, useRef, useState } from 'react'

import { cn } from '@/utilities/ui'

/**
 * A feed's own icon, or the neutral glyph when it has none or the image does not load.
 *
 * For the places that name a FEED: the sidebar, a feed's menu, a folder's feed list,
 * Manage feeds and the Outbox. Stories stay text only (riverbed#8), so list rows, grid
 * cards and the article do not use it.
 */
export function FeedIcon({ src, className }: { src?: string | null; className?: string }) {
  // The address that failed, not a flag: a feed that gets a new icon is tried again.
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const image = useRef<HTMLImageElement>(null)

  // The page is server-rendered, so an image can fail before React listens for its error.
  // `decode()` rejects for a broken image. `naturalWidth` is not asked, because it can be 0
  // for an SVG that has no size of its own.
  useEffect(() => {
    if (src && image.current?.complete) image.current.decode().catch(() => setFailedSrc(src))
  }, [src])

  if (!src || src === failedSrc) {
    return <Rss data-testid="feed-glyph" aria-hidden className={cn('h-5 w-5 shrink-0 text-muted-foreground', className)} />
  }
  return (
    <img
      ref={image}
      data-testid="feed-favicon"
      src={src}
      alt=""
      // An image is draggable by default, and would be dragged in place of the feed row it is in.
      draggable={false}
      onError={() => setFailedSrc(src)}
      className={cn('h-5 w-5 shrink-0 rounded-sm object-contain', className)}
    />
  )
}
