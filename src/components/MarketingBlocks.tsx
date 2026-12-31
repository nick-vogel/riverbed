import { ArrowRight, Check, createLucideIcon, Lock, MousePointerClick, Waves } from 'lucide-react'
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import type { RenderedBlock } from '../functions/marketingPage.functions'
import { checkNever } from '../lib/assertNever'
import type { LucideIconShapes } from '../lib/lucideIcon'
import { op } from '../lib/op'
import { asVoidHandler } from '@/lib/asVoidHandler'
import { useEarlyText } from '@/hooks/use-early-text'

// Marketing surfaces render on the Confluence design system (docs/design/brief.md):
// Geist Sans chrome, river-blue primary, ember reserved for the save-with-why
// accent. Colors/spacing come from the shared Tailwind tokens (globals.css), not
// inline styles (AC 6) and not a private palette. Wave geometry + the river-to-ember
// current (the brand's expressive moments) live as CSS in globals.css (`.rb-*`).

// An icon the CMS names. The server sends its shapes, because looking a name up here would
// need the whole icon library in the browser.
const Icon = ({ icon }: { icon: LucideIconShapes | null }) => {
  const Drawn = useMemo(() => icon && createLucideIcon(icon.name, icon.node), [icon])
  return Drawn && <Drawn size={20} />
}

// Scroll-reveal: fades + rises a section in as it enters the viewport. The visual
// motion is defined entirely in globals.css and is gated behind
// `prefers-reduced-motion: no-preference`, so reduced-motion (and no-JS) visitors
// simply see the content in place. IntersectionObserver toggles `is-visible`.
function Reveal({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true)
          io.disconnect()
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -8% 0px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])

  return (
    <div ref={ref} className={`rb-reveal ${visible ? 'is-visible' : ''} ${className}`}>
      {children}
    </div>
  )
}

// Rendered walkthrough loop (v1.5 Phase 4) — hardcoded static asset paths,
// not Payload fields (the videos are produced by a local render command tied
// 1:1 to this one block instance, matching the precedent set by the site-wide
// default OG image; see the phase plan's "Demo implementation seam"-style
// decision for the full reasoning).
//
// TWO variants since v1.5 Phase 5 (2026-08-03). The marketing pages carry a
// full dark token set and a system/light/dark toggle, but the loop was rendered
// once from the LIGHT tokens, so a dark-mode visitor got a bright video sitting
// in a dark hero. The hero now picks the variant from `data-theme` and follows
// the toggle. Only the active variant is ever fetched, so AC 13's size budget
// stays per file.
const VIDEO_SRC = {
  light: '/video/riverbed-walkthrough-2-light.mp4',
  dark: '/video/riverbed-walkthrough-2-dark.mp4',
} as const

const POSTER_STYLE = {
  '--poster-light': 'url(/video/riverbed-walkthrough-light-poster.jpg)',
  '--poster-dark': 'url(/video/riverbed-walkthrough-dark-poster.jpg)',
} as React.CSSProperties

type HeroTheme = keyof typeof VIDEO_SRC

/**
 * The theme currently applied to the document.
 *
 * Reads `data-theme` on `<html>`, which is the single attribute BOTH paths
 * write: the segmented toggle in MarketingLayout writes it for an explicit
 * choice, and the same helper writes it for the resolved system preference.
 * Observing that one attribute therefore catches every transition with one
 * mechanism, and `InitTheme`'s blocking inline script has already set it before
 * hydration, so there is no unset-attribute flash to handle.
 */
function useDocumentTheme(): HeroTheme {
  // Light on the server and during hydration, then the real theme. That first
  // value is a guess, so nothing that loads a file may use it: the <video> has no
  // src until after mount, and CSS chooses the poster.
  return useSyncExternalStore<HeroTheme>(subscribeDocumentTheme, readDocumentTheme, () => 'light')
}

const readDocumentTheme = (): HeroTheme =>
  document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'

function subscribeDocumentTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  return () => observer.disconnect()
}

// Poster-first, lazy: the <video> element renders with NO `src` on first
// paint (only a CSS background-image showing the poster, which is cheap and
// fast), so the mp4 never competes with the hero heading for LCP. The real
// src is assigned after mount, and only if the visitor hasn't asked for
// reduced motion — in that case the poster stays put with a manual play
// control instead.
//
// Deliberately NOT using the native <video poster> attribute: Chrome's LCP
// algorithm treats a video's poster image as a valid LCP candidate the same
// way it treats an <img> — a review gate caught this directly (the hero
// video WAS being reported as the LCP element with a native poster). A CSS
// background-image is explicitly excluded from LCP candidacy per the spec,
// so moving the poster there keeps the exact same poster-first visual
// while letting the H1 heading be the LCP element instead.
//
// The server does not know the theme, so the frame carries both poster URLs as
// custom properties and CSS picks one by `data-theme`, which `InitTheme` sets
// before the first paint. A custom property loads nothing until it is used, so a
// visitor loads only the poster of their own theme.
//
// The poster swapping matters more than it looks: under
// `prefers-reduced-motion` the poster is the ONLY thing a visitor ever sees, so
// swapping the mp4 alone would leave a reduced-motion dark-mode visitor staring
// at the bright variant, which is exactly the defect this work exists to fix.
function HeroVideo() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [reducedMotion, setReducedMotion] = useState(false)
  const [playing, setPlaying] = useState(false)
  const theme = useDocumentTheme()

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReducedMotion(mq.matches)
    if (!mq.matches) setPlaying(true)
  }, [])

  const manualPlay = () => {
    setPlaying(true)
    // Autoplay is blocked without a user gesture once reduced-motion opted
    // out of it initially; this click IS that gesture, so .play() is safe.
    requestAnimationFrame(() => void videoRef.current?.play())
  }

  // Track WHETHER to load rather than WHICH file, so a theme change swaps the
  // source without re-deciding the reduced-motion question. Only the active
  // variant is ever assigned, so the inactive one is never fetched.
  const src = playing ? VIDEO_SRC[theme] : undefined

  return (
    <div
      data-testid="hero-video-frame"
      style={POSTER_STYLE}
      className="relative mx-auto aspect-video w-full max-w-3xl overflow-hidden rounded-xl border border-border bg-(image:--poster-light) bg-cover bg-center dark:bg-(image:--poster-dark) shadow-lg ring-1 ring-foreground/5"
    >
      <video
        ref={videoRef}
        data-testid="hero-video"
        src={src}
        // A theme change gives the element another file, which stops it. This starts it again.
        autoPlay={playing}
        muted
        loop
        playsInline
        preload="none"
        className="block h-full w-full object-cover"
      />
      {reducedMotion && !playing && (
        <button
          type="button"
          data-testid="hero-video-play"
          onClick={manualPlay}
          aria-label="Play walkthrough video"
          className="absolute inset-0 m-auto flex h-16 w-16 items-center justify-center rounded-full border-0 bg-primary/85 text-2xl text-primary-foreground"
        >
          ►
        </button>
      )}
    </div>
  )
}

// The one live form on the marketing surface: the waitlist join. The write path
// is POST /app-waitlist (public, rate-limited; the Waitlist collection's own
// create access is `() => false`, so the endpoint is the only way in). A
// resubmit comes back `ok: true` as well, but now carries `already: true`, so it
// gets its own state. The data layer was always correct (unique index plus a
// normalizing beforeValidate hook, so no duplicate can be written); replaying
// the new-signup message and the confetti was what made a resubmit look like it
// had been accepted as new. On a genuinely new signup, non-reduced-motion
// visitors get a one-shot `.rb-confetti` burst (globals.css, gated behind
// prefers-reduced-motion like every other animation here); reduced-motion
// visitors simply get the success message, no particles mount. A resubmit never
// bursts, whatever the motion preference.
const CONFETTI_PIECES = Array.from({ length: 20 })

function WaitlistForm({ buttonLabel }: { buttonLabel: string }) {
  const [email, setEmail] = useState('')
  const emailField = useEarlyText(setEmail)
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  const [status, setStatus] = useState<'idle' | 'submitting' | 'success' | 'already' | 'error'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [confetti, setConfetti] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (status === 'submitting') return
    const value = email.trim()
    if (!value) {
      setError('Enter your email to join.')
      setStatus('error')
      return
    }
    setStatus('submitting')
    setError(null)
    try {
      const res = await fetch('/app-waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: value, sourcePage: window.location.pathname }),
      })
      const json = (await res.json().catch(() => null)) as
        | { ok?: boolean; already?: boolean; error?: string }
        | null
      if (res.ok && json?.ok) {
        if (json.already) {
          setStatus('already')
          return
        }
        setStatus('success')
        // Only a genuinely NEW signup counts. The `already` branch above returns
        // first, so a resubmit never fires this — the event measures joins, not
        // form submissions.
        // Telemetry, never awaited: the SDK retries a failed beacon with backoff
        // for seconds, and the confetti must not wait on it.
        void op()?.track('waitlist_submit', { sourcePage: window.location.pathname })
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        if (!reduced) setConfetti(true)
        return
      }
      setError(json?.error || 'Something went wrong. Please try again.')
      setStatus('error')
    } catch {
      setError('Could not reach the server. Please try again.')
      setStatus('error')
    }
  }

  // Tear the particles back down once the burst has run, so the DOM does not keep
  // 20 spent nodes around after the moment.
  useEffect(() => {
    if (!confetti) return
    const t = setTimeout(() => setConfetti(false), 1400)
    return () => clearTimeout(t)
  }, [confetti])

  if (status === 'already') {
    return (
      <p data-testid="waitlist-already" className="mt-8 text-lg font-semibold text-foreground" role="status">
        You&rsquo;re already on the list. We&rsquo;ll be in touch.
      </p>
    )
  }

  if (status === 'success') {
    // The confetti overlay is absolute with no `relative` wrapper of its own, so
    // it anchors to the CTA card's content block (the nearest positioned ancestor),
    // and with no overflow clip of its own the burst spreads to the card edges (the
    // card is overflow-hidden), not just this one line of text.
    return (
      <>
        {confetti && (
          <div aria-hidden="true" className="rb-confetti pointer-events-none absolute inset-0">
            {CONFETTI_PIECES.map((_, i) => (
              <span key={i} className="rb-confetti-piece" />
            ))}
          </div>
        )}
        <p data-testid="waitlist-success" className="mt-8 text-lg font-semibold text-foreground" role="status">
          You&rsquo;re on the list. We&rsquo;ll be in touch.
        </p>
      </>
    )
  }

  return (
    <form onSubmit={asVoidHandler(submit)} className="relative mx-auto mt-8 flex max-w-md flex-col items-center gap-3 sm:flex-row">
      <label htmlFor="waitlist-email" className="sr-only">
        Email address
      </label>
      <input
        ref={emailField}
        id="waitlist-email"
        data-testid="waitlist-email"
        type="email"
        required
        autoComplete="email"
        value={email}
        onChange={(e) => {
          setEmail(e.target.value)
          if (status === 'error') {
            setStatus('idle')
            setError(null)
          }
        }}
        placeholder="you@example.com"
        aria-invalid={status === 'error'}
        aria-describedby={status === 'error' ? 'waitlist-error' : undefined}
        className="w-full flex-1 rounded-lg border border-border bg-background px-4 py-3.5 text-base text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/40"
      />
      <button
        type="submit"
        data-testid="waitlist-submit"
        disabled={!ready || status === 'submitting'}
        // Stops Firefox restoring an enabled button on Back. A spread, because React's button type has no autoComplete.
        {...{ autoComplete: 'off' }}
        className="inline-flex w-full items-center justify-center rounded-lg bg-primary px-7 py-3.5 text-base font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60 sm:w-auto"
      >
        {status === 'submitting' ? 'Joining…' : buttonLabel}
      </button>
      {status === 'error' && error && (
        <p
          id="waitlist-error"
          data-testid="waitlist-error"
          role="alert"
          className="w-full text-sm text-destructive sm:absolute sm:-bottom-7 sm:left-0 sm:text-left"
        >
          {error}
        </p>
      )}
    </form>
  )
}

// --- /features page: the three decorative row visuals (Phase 3, AC 29) ---
// These are the ONLY hardcoded content on the Features page (allowlisted): the
// illustrations are fixed product artifacts, not editable copy. Rendered with
// design-system tokens and Tailwind classes only (no inline styles, AC 6). Which
// one shows is driven by the block's `visual` field.
function DeepDiveVisual({ visual }: { visual: 'feeds' | 'keep' | 'vault' }) {
  const glow =
    visual === 'keep'
      ? 'bg-[radial-gradient(circle_at_50%_0%,color-mix(in_oklab,var(--ember)_18%,transparent),transparent_65%)]'
      : 'bg-[radial-gradient(circle_at_50%_0%,color-mix(in_oklab,var(--primary)_16%,transparent),transparent_65%)]'

  return (
    <div
      aria-hidden="true"
      className={`relative aspect-[4/3] overflow-hidden rounded-2xl border border-border bg-card ${glow}`}
    >
      <div className="absolute inset-0 grid place-items-center p-6">
        {visual === 'keep' && (
          <div className="w-full max-w-[340px] overflow-hidden rounded-lg border border-border bg-background shadow-lg">
            <div className="flex items-center gap-2 border-b border-border px-4 py-3 font-mono text-xs text-muted-foreground">
              <span className="h-2 w-2 rounded-full bg-ember-strong" />
              the-web-we-lost.md
            </div>
            <div className="px-4 py-4">
              <div className="font-mono text-xs leading-relaxed text-muted-foreground">
                title: The Web We Lost
                <br />
                source: wired.com
                <br />
                saved: 2026-06-20
              </div>
              <div className="mt-3.5 border-l-[3px] border-ember pl-3 font-serif text-[15px] italic leading-snug text-foreground">
                Why I kept this: the sharpest case I have read for owning your own feeds.
              </div>
            </div>
          </div>
        )}

        {visual === 'vault' && (
          <div className="w-full max-w-[300px] rounded-lg border border-border bg-background px-4 py-4 shadow-lg">
            <div className="mb-3 flex items-center gap-2">
              <Waves className="h-[18px] w-[18px] text-primary" />
              <span className="text-[13px] font-semibold text-foreground">vault</span>
            </div>
            {['reading/', '  the-web-we-lost.md', '  slower-software.md', 'design/', '  type-that-lasts.md', 'tech/', '  own-your-feeds.md'].map(
              (f, i) => (
                <div
                  key={i}
                  className={`whitespace-pre font-mono text-[13px] leading-loose ${f.endsWith('/') ? 'font-semibold text-primary' : 'text-muted-foreground'}`}
                >
                  {f}
                </div>
              ),
            )}
          </div>
        )}

        {visual === 'feeds' && (
          <div className="w-full max-w-[320px] rounded-lg border border-border bg-background px-2 py-2.5 shadow-lg">
            {[
              { dot: 'bg-[#14232B]', w: 'w-[90%]', n: '12' },
              { dot: 'bg-[#D5772C]', w: 'w-[60%]', n: '', active: true },
              { dot: 'bg-[#2E8F8A]', w: 'w-[80%]', n: '9' },
              { dot: 'bg-[#3C5A66]', w: 'w-[50%]', n: '6' },
              { dot: 'bg-[#14232B]', w: 'w-[70%]', n: '3' },
            ].map((r, i) => (
              <div
                key={i}
                className={`flex items-center gap-2.5 rounded-md px-2.5 py-2.5 ${r.active ? 'bg-accent' : ''}`}
              >
                <span className={`h-2.5 w-2.5 flex-none rounded-[3px] ${r.dot}`} />
                <span className={`h-2 rounded-[3px] ${r.w} ${r.active ? 'bg-primary' : 'bg-border'}`} />
                <span className="ml-auto text-[11px] font-bold text-muted-foreground">{r.n}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

// Per-card motif tiles for the homepage featureCards block (river / ember / teal),
// echoing the design's abstract motif squares. Arbitrary-value gradients (classes,
// not inline styles, AC 6).
const CARD_TILE = [
  'bg-[linear-gradient(135deg,var(--primary),color-mix(in_oklab,var(--primary)_40%,transparent))]',
  'bg-[linear-gradient(135deg,var(--ember),color-mix(in_oklab,var(--ember)_40%,transparent))]',
  'bg-[linear-gradient(135deg,var(--chart-2),color-mix(in_oklab,var(--chart-2)_40%,transparent))]',
]

export function MarketingBlocks({ blocks }: { blocks: RenderedBlock[] }) {
  return (
    <>
      {blocks.map((block, i) => {
        switch (block.blockType) {
          case 'heroWithVideo':
            return (
              <section
                key={i}
                data-testid="block-hero"
                className="relative overflow-hidden"
              >
                {/* Soft corner glow (the design's 'glow' hero backdrop), clear of the copy. */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-40 right-[-140px] h-[560px] w-[560px] bg-[radial-gradient(circle_at_58%_42%,color-mix(in_oklab,var(--primary)_20%,transparent),transparent_60%)]"
                />
                {/* Two-column hero (text left, the real walkthrough video right). Above
                    the fold: no scroll-reveal (it would hide the LCP heading on first paint). */}
                <div className="relative mx-auto grid w-full max-w-5xl items-center gap-10 px-6 pt-16 pb-16 sm:pt-24 md:grid-cols-2 md:gap-14">
                  <div>
                    <h1 className="font-serif text-4xl font-bold tracking-tight text-balance sm:text-5xl lg:text-6xl">
                      {block.heading}
                    </h1>
                    {block.subheading && (
                      <p className="mt-5 max-w-md text-lg text-balance text-muted-foreground sm:text-xl">
                        {block.subheading}
                      </p>
                    )}
                    <div className="mt-8 flex flex-wrap items-center gap-3">
                      {block.ctaLabel && block.ctaHref && (
                        <a
                          href={block.ctaHref}
                          className="inline-flex items-center gap-2 rounded-lg bg-primary px-7 py-3.5 text-base font-semibold text-primary-foreground shadow-sm transition-transform hover:-translate-y-0.5 hover:opacity-95"
                        >
                          {block.ctaLabel}
                          <ArrowRight className="h-4 w-4" />
                        </a>
                      )}
                      {/* Points at /demo, not the on-page video. The StoryBrand brief rests the
                          whole authority argument on the demo being used ("the product is the
                          proof" cannot work while registration sits behind a waitlist), and until
                          2026-08-05 the homepage linked it nowhere. The hero video still renders
                          below under #tour, it just no longer owns a button. */}
                      <a
                        href="/demo"
                        className="inline-flex items-center gap-2 rounded-lg border border-border px-6 py-3.5 text-base font-semibold text-foreground transition-colors hover:bg-accent"
                      >
                        <MousePointerClick className="h-4 w-4" />
                        Try it yourself
                      </a>
                    </div>
                    <div className="mt-8 flex items-center gap-2.5 text-sm text-muted-foreground">
                      <Lock className="h-4 w-4 text-ember-strong" />
                      No account, no email.
                    </div>
                  </div>
                  <div id="tour" className="relative scroll-mt-24">
                    <HeroVideo />
                  </div>
                </div>
                {/* The current, running full-width beneath the hero. */}
                <div aria-hidden="true" className="rb-current relative mx-auto h-0.5 w-full max-w-5xl" />
              </section>
            )
          case 'featureSection':
            return (
              <Reveal key={i}>
                <section
                  data-testid="block-feature"
                  className="mx-auto w-full max-w-5xl px-6 py-16"
                >
                  <h2 className="text-3xl font-bold tracking-tight text-balance sm:text-4xl">{block.heading}</h2>
                  <div
                    className="mt-4 max-w-2xl text-lg leading-relaxed text-muted-foreground [&_a]:text-primary [&_a]:underline"
                    dangerouslySetInnerHTML={{ __html: block.bodyHtml }}
                  />
                  {block.features.length > 0 && (
                    <ul className="mt-10 grid gap-4 sm:grid-cols-2">
                      {block.features.map((f, j) => (
                        <li
                          key={j}
                          className="flex items-center gap-4 rounded-xl border border-border bg-card p-5 transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-sm"
                        >
                          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                            <Icon icon={f.icon} />
                          </span>
                          <span className="text-lg font-medium">{f.label}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </Reveal>
            )
          case 'richText':
            return (
              <Reveal key={i}>
                <section
                  data-testid="block-richtext"
                  className="mx-auto w-full max-w-2xl px-6 py-8 text-lg leading-relaxed text-foreground/90 [&_a]:text-primary [&_a]:underline [&_h2]:mt-8 [&_h2]:mb-2 [&_h2]:text-2xl [&_h2]:font-bold [&_h2]:tracking-tight [&_h3]:mt-6 [&_h3]:mb-1 [&_h3]:text-xl [&_h3]:font-semibold [&_li]:mt-1 [&_p]:mt-4 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-6"
                >
                  <div dangerouslySetInnerHTML={{ __html: block.bodyHtml }} />
                </section>
              </Reveal>
            )
          case 'faqList':
            return (
              <Reveal key={i}>
                <section
                  data-testid="block-faq"
                  className="mx-auto w-full max-w-2xl px-6 py-16"
                >
                  <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
                    {block.items.map((item, j) => (
                      <div key={j} className="p-6">
                        <p className="text-lg font-semibold text-foreground">{item.question}</p>
                        <div
                          className="mt-2 text-base leading-relaxed text-muted-foreground [&_a]:text-primary [&_a]:underline"
                          dangerouslySetInnerHTML={{ __html: item.answerHtml }}
                        />
                      </div>
                    ))}
                  </div>
                </section>
              </Reveal>
            )
          case 'waitlistCta':
            return (
              <Reveal key={i}>
                <section
                  id="waitlist"
                  data-testid="block-waitlist-cta"
                  className="mx-auto w-full max-w-5xl scroll-mt-24 px-6 pt-8 pb-4"
                >
                  <div className="relative overflow-hidden rounded-2xl border border-border bg-card px-6 py-14 text-center">
                    {/* Bookend wave field: the river returns at the foot of the page. */}
                    <div aria-hidden="true" className="rb-wave-field pointer-events-none absolute inset-0" />
                    <div className="relative">
                      {/* The ember touch: a flowing river-to-ember current on the one
                          moment that asks the visitor to keep something. */}
                      <div aria-hidden="true" className="rb-current mx-auto mb-6 h-1 w-16 rounded-full" />
                      <h2 className="text-3xl font-bold tracking-tight text-balance sm:text-4xl">{block.heading}</h2>
                      {block.blurb && (
                        <p className="mx-auto mt-3 max-w-xl text-lg text-muted-foreground">{block.blurb}</p>
                      )}
                      <WaitlistForm buttonLabel={block.buttonLabel || 'Join the waitlist'} />
                    </div>
                  </div>
                </section>
              </Reveal>
            )
          case 'featuresHeader':
            return (
              <section
                key={i}
                data-testid="block-features-header"
                className="relative overflow-hidden"
              >
                {/* Ambient river tint behind the page title. */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 mx-auto h-96 max-w-3xl bg-[radial-gradient(circle_at_50%_20%,color-mix(in_oklab,var(--primary)_14%,transparent),transparent_62%)]"
                />
                <div className="relative mx-auto w-full max-w-3xl px-6 pt-16 pb-12 text-center sm:pt-24">
                  {block.eyebrow && (
                    <div className="mb-3.5 text-xs font-bold tracking-[0.1em] text-primary uppercase">
                      {block.eyebrow}
                    </div>
                  )}
                  <h1 className="mx-auto max-w-3xl font-serif text-4xl font-bold tracking-tight text-balance sm:text-5xl lg:text-6xl">
                    {block.heading}
                  </h1>
                  {block.subheading && (
                    <p className="mx-auto mt-5 max-w-xl text-lg text-balance text-muted-foreground sm:text-xl">
                      {block.subheading}
                    </p>
                  )}
                </div>
              </section>
            )
          case 'featureDeepDive': {
            const emberRow = block.visual === 'keep'
            return (
              <Reveal key={i}>
                <section
                  data-testid="block-feature-deepdive"
                  data-visual={block.visual}
                  className="mx-auto w-full max-w-5xl px-6 py-12 sm:py-16"
                >
                  <div className="grid items-center gap-8 sm:gap-14 md:grid-cols-2">
                    <div className={block.flip ? 'md:order-2' : 'md:order-1'}>
                      {block.eyebrow && (
                        <div
                          className={`mb-3 text-xs font-bold tracking-[0.1em] uppercase ${emberRow ? 'text-ember-text' : 'text-primary'}`}
                        >
                          {block.eyebrow}
                        </div>
                      )}
                      <h2 className="font-serif text-3xl font-bold tracking-tight text-balance sm:text-4xl">{block.title}</h2>
                      {block.bodyHtml && (
                        <div
                          className="mt-3.5 max-w-[46ch] text-lg leading-relaxed text-muted-foreground [&_a]:text-primary [&_a]:underline"
                          dangerouslySetInnerHTML={{ __html: block.bodyHtml }}
                        />
                      )}
                      {block.points.length > 0 && (
                        <ul className="mt-6 flex flex-col gap-3">
                          {block.points.map((p, j) => (
                            <li key={j} className="flex items-start gap-3 text-base leading-snug text-foreground">
                              <span
                                className={`mt-0.5 flex h-[22px] w-[22px] flex-none items-center justify-center rounded-full ${emberRow ? 'bg-[color-mix(in_oklab,var(--ember)_22%,transparent)] text-ember-strong' : 'bg-accent text-primary'}`}
                              >
                                <Check className="h-3.5 w-3.5" />
                              </span>
                              {p}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div className={block.flip ? 'md:order-1' : 'md:order-2'}>
                      <DeepDiveVisual visual={block.visual} />
                    </div>
                  </div>
                </section>
              </Reveal>
            )
          }
          case 'featureCards':
            return (
              <Reveal key={i}>
                <section data-testid="block-feature-cards" className="border-y border-border bg-card">
                  <div className="mx-auto w-full max-w-5xl px-6 py-16 sm:py-20">
                    {block.eyebrow && (
                      <div className="mb-3 text-xs font-bold tracking-[0.1em] text-primary uppercase">{block.eyebrow}</div>
                    )}
                    <h2 className="max-w-[18ch] font-serif text-3xl font-bold tracking-tight text-balance sm:text-4xl">
                      {block.heading}
                    </h2>
                    {block.subheading && (
                      <p className="mt-3 max-w-xl text-lg leading-relaxed text-muted-foreground">{block.subheading}</p>
                    )}
                    <div className="mt-10 grid gap-8 sm:grid-cols-3">
                      {block.cards.map((c, j) => (
                        <div key={j} data-testid="feature-card">
                          <div
                            aria-hidden="true"
                            className={`mb-4 h-12 w-12 rounded-lg border border-border ${CARD_TILE[j % CARD_TILE.length]}`}
                          />
                          <h3 className="font-serif text-xl font-bold text-foreground">{c.title}</h3>
                          {c.body && <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{c.body}</p>}
                        </div>
                      ))}
                    </div>
                  </div>
                </section>
              </Reveal>
            )
          case 'editorialQuote': {
            const em = block.emphasis
            const parts = em && block.body.includes(em) ? block.body.split(em) : null
            return (
              <Reveal key={i}>
                <section data-testid="block-editorial-quote">
                  <div className="mx-auto w-full max-w-2xl px-6 py-20 text-center sm:py-24">
                    {block.eyebrow && (
                      <div className="mb-4 text-xs font-bold tracking-[0.1em] text-primary uppercase">{block.eyebrow}</div>
                    )}
                    <p className="font-serif text-2xl leading-snug tracking-tight text-balance text-foreground sm:text-3xl">
                      {parts ? (
                        <>
                          {parts[0]}
                          <span className="text-ember-strong">{em}</span>
                          {parts.slice(1).join(em ?? '')}
                        </>
                      ) : (
                        block.body
                      )}
                    </p>
                  </div>
                </section>
              </Reveal>
            )
          }
          case 'capabilityGrid':
            return (
              <Reveal key={i}>
                <section
                  data-testid="block-capability-grid"
                  className="border-y border-border bg-card"
                >
                  <div className="mx-auto w-full max-w-5xl px-6 py-16 sm:py-20">
                    <h2 className="font-serif text-3xl font-bold tracking-tight text-balance sm:text-4xl">{block.heading}</h2>
                    {block.subheading && (
                      <p className="mt-2 max-w-xl text-lg leading-relaxed text-muted-foreground">{block.subheading}</p>
                    )}
                    <div className="mt-10 grid gap-8 sm:grid-cols-2 lg:grid-cols-3">
                      {block.items.map((item, j) => (
                        <div key={j} data-testid="capability-item">
                          <span className="mb-3.5 flex h-10 w-10 items-center justify-center rounded-lg bg-accent text-primary">
                            <Icon icon={item.icon} />
                          </span>
                          <h3 className="text-lg font-bold text-foreground">{item.title}</h3>
                          {item.body && (
                            <p className="mt-1.5 text-[15px] leading-relaxed text-muted-foreground">{item.body}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </section>
              </Reveal>
            )
          default:
            // Adding a member to `RenderedBlock` fails `tsc` here, which is the
            // point; the null stays because the server function refuses an
            // unknown block type before one can reach this component, so
            // throwing could only take a marketing page down over a case the
            // compiler has already ruled out.
            checkNever(block)
            return null
        }
      })}
    </>
  )
}
