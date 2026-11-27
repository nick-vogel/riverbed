import React from 'react'

// The generated cover for blog cards and post pages. The design uses an
// abstract river/ember motif per post; here it is built from design-system
// token gradients (Tailwind arbitrary-value classes, NOT inline styles per AC 6,
// and NOT a hand-authored <svg> per AC 8), so it re-tints in light/dark and adds
// no icon SVG to the allowlist. `motif` picks the palette; the category chip is
// the one bit of real text, so the cover is only aria-hidden when it carries none.
const MOTIF_BG: Record<string, string> = {
  river: 'bg-[linear-gradient(135deg,var(--primary),color-mix(in_oklab,var(--primary)_35%,var(--card)))]',
  ember: 'bg-[linear-gradient(135deg,var(--ember),color-mix(in_oklab,var(--ember)_35%,var(--card)))]',
  teal: 'bg-[linear-gradient(135deg,var(--chart-2),color-mix(in_oklab,var(--chart-2)_35%,var(--card)))]',
  slate: 'bg-[linear-gradient(135deg,var(--chart-4),color-mix(in_oklab,var(--chart-4)_35%,var(--card)))]',
  dusk: 'bg-[linear-gradient(135deg,#143038,color-mix(in_oklab,var(--primary)_40%,#143038))]',
}

export function BlogCover({
  motif = 'river',
  category,
  className = '',
  ratio = 'aspect-[16/9]',
}: {
  motif?: string
  category?: string | null
  className?: string
  ratio?: string
}) {
  return (
    <div
      aria-hidden={category ? undefined : true}
      className={`relative overflow-hidden rounded-lg border border-border ${ratio} ${MOTIF_BG[motif] ?? MOTIF_BG.river} ${className}`}
    >
      {/* Soft top-left sheen, echoing the design's wave field. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_120%_at_18%_-15%,color-mix(in_oklab,var(--card)_55%,transparent),transparent_58%)]"
      />
      {category && (
        <span className="absolute top-3 left-3 rounded-full bg-background/85 px-2.5 py-1 text-[11px] font-bold tracking-wide text-foreground uppercase backdrop-blur">
          {category}
        </span>
      )}
    </div>
  )
}
