import { Menu, Monitor, Moon, Rss, Sun, X } from 'lucide-react'
import React, { useEffect, useState } from 'react'

import { ShortcutSuppressionProvider } from '../hooks/use-shortcut-suppression'
import { mdMediaQuery } from '../lib/breakpoint'
import { applyThemePref, type ThemePref, themeLocalStorageKey } from '../providers/Theme/shared'

// The shared marketing nav (AC 30). One list drives both the desktop bar and
// the mobile drawer, so a new item appears in both by construction. Rendered on
// every page that wraps in MarketingLayout (marketing AND blog).
const NAV_ITEMS: { label: string; href: string }[] = [
  { label: 'Features', href: '/features' },
  { label: 'FAQ', href: '/faq' },
  { label: 'Blog', href: '/blog' },
]

// Footer links (design: Claude Design MarketingLayout). Only routes that exist
// today are wired; aspirational entries are omitted rather than linked to a 404.
// One column plus the waitlist CTA fills the width without dead links.
const FOOTER_LINKS: { label: string; href: string }[] = [
  { label: 'Features', href: '/features' },
  { label: 'Blog', href: '/blog' },
  { label: 'FAQ', href: '/faq' },
  { label: 'Privacy', href: '/privacy' },
]

// The segmented system / light / dark control, reusing the app reader's toggle
// shape (the design uses the same three-way control in the marketing chrome).
// `idSuffix` namespaces the testids so the desktop and in-drawer copies never
// collide. AC 7's explicit-override mechanism is preserved.
function ThemeToggle({ idSuffix = '' }: { idSuffix?: string }) {
  const [pref, setPref] = useState<ThemePref>('system')

  useEffect(() => {
    let stored: string | null = null
    try {
      stored = window.localStorage.getItem(themeLocalStorageKey)
    } catch {
      // `localStorage` THROWS rather than returning null when storage is
      // blocked (Safari private browsing, a cookie-blocking extension), so
      // there is nothing to recover. `stored` stays null and the line below
      // resolves to 'system', which is the right answer with no readable
      // preference.
    }
    setPref(stored === 'light' || stored === 'dark' ? stored : 'system')
  }, [])

  const choose = (opt: ThemePref) => {
    setPref(opt)
    applyThemePref(opt)
  }

  return (
    <div
      data-testid={`theme-toggle${idSuffix}`}
      role="group"
      aria-label="Theme"
      className="flex items-center gap-0.5 rounded-md bg-secondary p-0.5"
    >
      {(
        [
          ['system', Monitor, 'System theme'],
          ['light', Sun, 'Light theme'],
          ['dark', Moon, 'Dark theme'],
        ] as const
      ).map(([opt, Icon, label]) => (
        <button
          key={opt}
          type="button"
          data-testid={`theme-${opt}${idSuffix}`}
          aria-label={label}
          title={label}
          aria-pressed={pref === opt}
          onClick={() => choose(opt)}
          className={`flex h-7 w-7 items-center justify-center rounded transition-colors ${pref === opt ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
        >
          <Icon className="h-4 w-4" />
        </button>
      ))}
    </div>
  )
}

// Brand penstroke mark (Option 2, per docs/design/brief.md): two river waves
// over one ember bed wave. Allowlisted inline logo SVG (AC 8) — a two-tone,
// token-driven mark that re-tints in light/dark, which a static asset cannot.
// Fills are Tailwind token classes, not inline styles (AC 6). The reader keeps
// its own copy of the same mark; this one serves the marketing chrome.
// The three wave paths, declared ONCE. The footer's brand mark restated all
// three `d` values with a white fill, so a change to the mark's geometry needed
// two edits and drifted silently if it got one. Only the FILL differed, which is
// what `mono` is for.
const MARK_WAVES = [
  'M5 13 C12 7.5 18 7.5 22 11 C26 14.5 32 14.5 39 13 C32 18.5 26 18.5 22 15 C18 11.5 12 11.5 5 13 Z',
  'M5 22 C12 16.5 18 16.5 22 20 C26 23.5 32 23.5 39 22 C32 27.5 26 27.5 22 24 C18 20.5 12 20.5 5 22 Z',
  'M5 31 C12 25.5 18 25.5 22 29 C26 32.5 32 32.5 39 31 C32 36.5 26 36.5 22 33 C18 29.5 12 29.5 5 31 Z',
] as const

/**
 * `mono` renders every wave in `fill-current`, so the mark takes its colour from
 * the surrounding text rather than the brand tokens. The footer needs it: the
 * ember field would swallow the third wave, which is `fill-ember`.
 */
function Mark({ size = 26, mono = false }: { size?: number; mono?: boolean }) {
  const tone = (i: number) => (mono ? 'fill-current' : i === 2 ? 'fill-ember' : 'fill-primary')
  return (
    <svg width={size} height={size} viewBox="0 0 44 44" aria-hidden="true" className="shrink-0">
      {MARK_WAVES.map((d, i) => (
        <path key={d} d={d} className={tone(i)} />
      ))}
    </svg>
  )
}

// The Riverbed wordmark lockup, shared by the header and the mobile drawer.
function BrandLockup() {
  return (
    <a href="/" className="flex items-center gap-2.5 no-underline" aria-label="Riverbed home">
      <Mark />
      <span className="text-lg font-bold tracking-tight">
        <span className="text-primary">River</span>
        <span className="text-foreground">bed</span>
      </span>
    </a>
  )
}

// NOT a duplicate of `Mark`, despite sharing the motif — a carried advisory said
// it was. This is different art: a full-width `preserveAspectRatio="none"` band
// with a filled bed and three foam STROKES, against the mark's three filled
// shapes in a 44x44 box. Reusing `Mark` here would mean stretching a logo, which
// is why the geometry is separate on purpose.
//
// Three waves leading into the footer (Nick's brand idea): the logo's wave
// motif stretched full-width. The ember footer itself RISES in a filled wave
// (fill-ember, matching the footer bg) so there is no white gap between the
// waves and the footer; three river/ember stroke lines ride the crest above,
// on the page. Decorative brand art, an extension of the allowlisted logo mark
// (AC 8); token-driven so it re-tints in light/dark.
function FooterWaves() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-full h-16 overflow-hidden leading-[0] sm:h-20">
      <svg viewBox="0 0 1440 120" preserveAspectRatio="none" className="block h-full w-full">
        {/* The ember bed rising out of the page in a wave (matches the footer
            bg, so the waves ARE the footer, not a separate strip above it). */}
        <path d="M0,44 C240,16 480,72 720,44 C960,16 1200,72 1440,44 L1440,120 L0,120 Z" className="fill-ember-strong" />
        {/* White foam waves rippling within the bed (the three-wave motif). */}
        <path d="M0,60 C240,32 480,88 720,60 C960,32 1200,88 1440,60" fill="none" stroke="#ffffff" strokeWidth="3.5" strokeLinecap="round" opacity="0.85" />
        <path d="M0,76 C240,48 480,104 720,76 C960,48 1200,104 1440,76" fill="none" stroke="#ffffff" strokeWidth="3.5" strokeLinecap="round" opacity="0.5" />
        <path d="M0,92 C240,64 480,120 720,92 C960,64 1200,120 1440,92" fill="none" stroke="#ffffff" strokeWidth="3.5" strokeLinecap="round" opacity="0.3" />
      </svg>
    </div>
  )
}

function NavLinks({ active, onNavigate, mobile }: { active?: string; onNavigate?: () => void; mobile?: boolean }) {
  const suffix = mobile ? '-mobile' : ''
  return NAV_ITEMS.map((item) => {
    const isActive = active === item.label.toLowerCase()
    return (
      <a
        key={item.href}
        href={item.href}
        onClick={onNavigate}
        data-testid={`nav-${item.label.toLowerCase()}${suffix}`}
        aria-current={isActive ? 'page' : undefined}
        className={
          mobile
            ? `rounded-md px-3 py-2.5 text-base font-medium transition-colors hover:bg-accent ${isActive ? 'text-primary' : 'text-foreground/80'}`
            : `rounded-md px-3.5 py-2 text-sm font-medium transition-colors hover:bg-accent hover:text-foreground ${isActive ? 'text-primary' : 'text-foreground/80'}`
        }
      >
        {item.label}
      </a>
    )
  })
}

// The one shared wrapper marketing pages actually have — deliberately NOT
// src/app/__root.tsx, which wraps every route including the authenticated ones
// (/reader, /admin, /account); putting a marketing footer there would leak it
// onto the app. Used by every _frontend marketing route (and blog pages once
// they land). `active` is the lowercased label of the current nav item (e.g.
// "features") so it can carry aria-current.
export function MarketingLayout({ children, active }: { children: React.ReactNode; active?: string }) {
  const [menuOpen, setMenuOpen] = useState(false)
  // Kept mounted through the close animation: `menuOpen` is the desired state,
  // `rendered` is whether the drawer is in the DOM. On close we play the exit
  // animation (slide up), THEN unmount — so the drawer slides down on open and
  // slides back up on close. Under reduced motion it just unmounts. Because the
  // drawer is unmounted when fully closed, its links stay out of the tab order.
  const [rendered, setRendered] = useState(false)
  // Opening sets both, so the drawer is in the DOM in the same render that opens
  // it. Closing sets only `menuOpen`, and the effect below ends the animation.
  const openMenu = () => {
    setMenuOpen(true)
    setRendered(true)
  }
  const closeMenu = () => setMenuOpen(false)

  useEffect(() => {
    if (menuOpen || !rendered) return
    // No `typeof window` guard: effects never run on the server, so it was only
    // ever noise. It is gone from both effects in this file rather than one, so
    // the next reader is not left guessing which pattern is current.
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduce) {
      setRendered(false)
      return
    }
    const t = window.setTimeout(() => setRendered(false), 200)
    return () => window.clearTimeout(t)
  }, [menuOpen, rendered])

  // THIS DRAWER IS A DISCLOSURE, NOT A MODAL DIALOG, and that is a deliberate
  // reading of the guidance rather than a shortcut.
  //
  // A carried advisory asked for `role="dialog"`, `aria-modal` and a focus trap.
  // That was built, and then removed: the modal/disclosure choice turns on
  // whether the thing BLOCKS the rest of the page — "if it prevents user from
  // accessing the rest of the page content (the menu opening takes all the
  // screen for example), it could be considered as a modal" (AcceDe Web, burger
  // menu). This drawer hangs under the header over a page that stays visible, so
  // it is a disclosure. Adrian Roselli treats hamburger navs the same way, and
  // trapping focus is now discouraged even for real dialogs.
  //
  // Making it modal also had a concrete cost: `aria-modal` renders everything
  // outside inert, so the hamburger could no longer close its own menu, and the
  // close control had to be re-created inside the dialog and pinned over the
  // trigger to fake the morph. The pattern was fighting the design.
  //
  // What the disclosure genuinely lacked was FOCUS MANAGEMENT — the two effects
  // below. `aria-expanded`, `aria-controls`, Escape and unmount-when-closed were
  // already right.
  const triggerRef = React.useRef<HTMLButtonElement>(null)
  const drawerRef = React.useRef<HTMLDivElement>(null)
  // The scrim is OURS too, and forgetting that was a regression. See the guard.
  const scrimRef = React.useRef<HTMLButtonElement>(null)
  // Where focus goes when the drawer closes because the viewport grew past `md`
  // and the hamburger no longer exists to receive it. See the restore below.
  const desktopNavRef = React.useRef<HTMLElement>(null)
  // `menuOpen` at the time of the last close, so focus is only restored when the
  // drawer actually closed — not on first mount, where stealing focus to the
  // hamburger would yank it off whatever the reader was doing.
  const wasOpen = React.useRef(false)

  // Focus can only move into a drawer that is in the DOM. `openMenu` sets
  // `menuOpen` and `rendered` together, so the element exists on the first run
  // after an open. The `rendered` check states that need, so an opener that
  // forgets it waits for the drawer instead of focusing nothing.
  useEffect(() => {
    if (menuOpen) {
      // Set BEFORE the `rendered` bail, not after. Set after it, a close landing
      // before the drawer is in the DOM would leave this false and make the
      // restore below decline to act, dropping focus on `<body>`. That is the same
      // defect class this whole effect exists to close.
      wasOpen.current = true
      if (!rendered) return
      // Focus the first link. Without this the reader tabs from the hamburger
      // into the header's remaining controls, not into the menu they opened.
      drawerRef.current?.querySelector<HTMLElement>('a, button')?.focus()
      return
    }
    if (!wasOpen.current) return
    wasOpen.current = false
    // RESTORE ONLY IF FOCUS WAS OURS TO MOVE. Unconditional restore was a defect
    // found in review: this drawer is deliberately NOT a trap, so tabbing out to
    // the page is a supported path — and closing then yanked the reader from
    // wherever they had got to (reproduced: tab into the waitlist form, press
    // Escape, focus jumps to the hamburger) back to the header.
    //
    // `<body>` counts as ours: that is where focus lands when the element it was
    // on unmounts, which is the case the restore exists for.
    // WHAT COUNTS AS "OURS": the drawer, the scrim, `<body>`, or nothing.
    //
    // The scrim was missing from the first version of this guard and review
    // caught it as a regression. The scrim is a real, labelled, tabbable button
    // ("Close menu") — reproduced: five Tabs from open lands on it — so closing
    // from there is a supported keyboard path, and skipping the restore dropped
    // focus to `<body>`, which is the exact outcome this effect exists to
    // prevent. Guarding against stealing focus from the PAGE must not also
    // refuse to restore it from our own UI.
    // Named `focused`, not `active`: this component already takes an `active`
    // prop (the current nav label), and shadowing it inside the effect meant a
    // later edit reaching for the prop would silently get a DOM element instead.
    const focused = document.activeElement
    const ours =
      !focused ||
      focused === document.body ||
      Boolean(drawerRef.current?.contains(focused)) ||
      focused === scrimRef.current
    if (!ours) return
    // A hidden trigger cannot take focus, and calling `.focus()` on one is a
    // silent no-op that leaves focus on `<body>`. That happens when the viewport
    // crosses the `md` breakpoint while the drawer is open — a phone rotating to
    // landscape — and the two earlier versions of this code both got it wrong:
    // the first claimed to blur explicitly and did not, the second documented
    // the loss honestly but still dropped focus to `<body>`, so the next Tab
    // restarted from the top of the document.
    //
    // The fix is NOT a generic `main[tabindex="-1"]` fallback, which would throw
    // away the reader's place in the navigation. At `md` the drawer's REPLACEMENT
    // is the desktop bar, which carries the same links — so focus goes to its
    // first item and the reader continues from the equivalent position.
    const trigger = triggerRef.current
    if (trigger && trigger.offsetParent !== null) {
      trigger.focus()
      return
    }
    desktopNavRef.current?.querySelector<HTMLElement>('a, button')?.focus()
  }, [menuOpen, rendered])

  // CLOSE THE DRAWER WHEN THE VIEWPORT GROWS PAST `md`. Without this the drawer
  // stays `menuOpen` behind `md:hidden`: invisible, its links display-none and
  // unfocusable, while a now-hidden hamburger still reports `aria-expanded=true`.
  // Closing here is also what runs the restore above, which is where the focus
  // handoff to the desktop bar happens.
  //
  // THE BREAKPOINT IS READ FROM THE STYLESHEET, never hardcoded, and the first
  // version of this effect got that wrong in a way worth recording. It queried
  // `(min-width: 768px)` "because Tailwind gives no runtime accessor". Both
  // halves were false: globals.css defines the variant as
  // `@custom-variant md (@media (width >= theme(--breakpoint-md)))` with
  // `--breakpoint-md: 48rem`, and `@theme` (not `@theme inline`) DOES emit that
  // custom property to `:root`, so it is readable at runtime.
  //
  // The units are the whole problem. `rem` in a media query resolves against the
  // browser's DEFAULT font size, not the page's, so the CSS breakpoint moves with
  // the reader's font setting while a px query does not. At Chrome's "Very large"
  // (24px) the CSS `md` is 1152px, and a 1000px window then had the hamburger
  // still visible (`md:hidden` not applied) while this effect thought it was at
  // desktop and slammed the drawer shut on every open — with the desktop bar
  // still `display:none`. The marketing nav was unreachable from 768px to 1152px
  // for exactly the low-vision readers most likely to raise their font size.
  //
  // Reading the token keeps the unit as well as the number, so the two queries
  // cannot diverge. `--breakpoint-2xl` is already hand-edited off Tailwind's
  // default, so a customised scale is not hypothetical here.
  //
  // The query itself lives in `lib/breakpoint` because the reader's sidebar had
  // the identical px-vs-rem split and needs the identical answer. One definition
  // is the point; a second copy here is how this came back the first time.
  useEffect(() => {
    if (!menuOpen) return
    const mq = mdMediaQuery()
    if (mq.matches) {
      setMenuOpen(false)
      return
    }
    const onChange = (e: MediaQueryListEvent) => {
      if (e.matches) setMenuOpen(false)
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [menuOpen])

  // Escape closes the mobile drawer; the effect above returns focus.
  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menuOpen])

  return (
    <div className="flex min-h-screen flex-col bg-background font-sans text-foreground">
      <header className="sticky top-0 z-50 border-b border-border bg-background/85 backdrop-blur">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-6 py-3.5">
          <BrandLockup />

          {/* Desktop bar. Also the focus target when the drawer closes because
              the viewport grew past `md` and took the hamburger with it. */}
          <nav ref={desktopNavRef} data-testid="marketing-desktop-nav" className="hidden items-center gap-1.5 md:flex">
            <NavLinks active={active} />
            <ThemeToggle />
            {/* AC 5: a login link for existing users, reachable from the homepage. */}
            <a
              href="/login"
              data-testid="marketing-login-link"
              className="rounded-md px-3.5 py-2 text-sm font-medium text-foreground/80 transition-colors hover:bg-accent hover:text-foreground"
            >
              Log in
            </a>
            {/* ⚠ `/#waitlist`, NEVER A BARE `#waitlist` (AC 19). This layout
                wraps pages that are not the homepage — `/demo` is the one this
                project added — and a bare fragment resolves against the CURRENT
                path. The result is `/demo#waitlist`: a URL that contains the
                fragment, satisfies any substring check, and goes nowhere,
                because `/demo` has no `#waitlist` element to scroll to. The
                footer's copy of this CTA was already correct, which is how the
                two spellings survived side by side. `scripts/gate-waitlist-
                anchor.mjs` asserts the end state rather than the URL. */}
            <a
              href="/#waitlist"
              data-testid="marketing-waitlist-cta"
              className="rounded-md bg-primary px-3.5 py-2 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
            >
              Join the waitlist
            </a>
          </nav>

          {/* Mobile: theme toggle stays visible in the header (outside the nav
              collapse); only the nav links + auth actions live in the drawer. */}
          <div className="flex items-center gap-1.5 md:hidden">
            <ThemeToggle idSuffix="-mobile" />
            <button
              ref={triggerRef}
              type="button"
              data-testid="nav-mobile-toggle"
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={menuOpen}
              aria-controls="marketing-mobile-menu"
              onClick={menuOpen ? closeMenu : openMenu}
              className="relative flex h-9 w-9 items-center justify-center rounded-md text-foreground/80 transition-colors hover:bg-accent hover:text-foreground"
            >
              <Menu
                className={`absolute h-5 w-5 transition-all duration-200 motion-reduce:transition-none ${menuOpen ? 'scale-75 rotate-90 opacity-0' : 'scale-100 rotate-0 opacity-100'}`}
              />
              <X
                className={`absolute h-5 w-5 transition-all duration-200 motion-reduce:transition-none ${menuOpen ? 'scale-100 rotate-0 opacity-100' : 'scale-75 -rotate-90 opacity-0'}`}
              />
            </button>
          </div>
        </div>

        {/* Mobile drawer: slides down under the header. Conditionally mounted,
            so its items are absent from the DOM (and the tab order) when closed;
            enters with a fade + slide (reduced-motion safe). */}
        {rendered && (
          <div
            ref={drawerRef}
            id="marketing-mobile-menu"
            data-testid="marketing-mobile-menu"
            className={`absolute inset-x-0 top-full z-50 border-b border-border bg-background/95 shadow-lg backdrop-blur duration-200 md:hidden motion-reduce:animate-none ${menuOpen ? 'animate-in fade-in slide-in-from-top-2' : 'animate-out fade-out slide-out-to-top-2'}`}
          >
            {/* Named, so a screen reader's landmark list distinguishes this from
                the desktop bar and the footer. Also outside the five advisories,
                but it is the one thing the burger-menu guidance asks for that the
                markup did not already have. */}
            <nav aria-label="Main" className="mx-auto flex w-full max-w-5xl flex-col gap-1 px-6 py-4">
              <NavLinks active={active} onNavigate={closeMenu} mobile />
              <a
                href="/login"
                onClick={closeMenu}
                data-testid="marketing-login-link-mobile"
                className="rounded-md px-3 py-2.5 text-base font-medium text-foreground/80 transition-colors hover:bg-accent hover:text-foreground"
              >
                Log in
              </a>
              {/* The drawer's copy of the CTA above, and it needs the same
                  leading `/` for the same reason. */}
              <a
                href="/#waitlist"
                onClick={closeMenu}
                data-testid="marketing-waitlist-cta-mobile"
                className="mt-1 rounded-md bg-primary px-3 py-2.5 text-center text-base font-semibold text-primary-foreground transition-opacity hover:opacity-90"
              >
                Join the waitlist
              </a>
            </nav>
          </div>
        )}
      </header>

      {/* Scrim: tap off the menu to close. Rendered at the layout root (NOT
          inside the header) because the header's `backdrop-blur` establishes a
          containing block that would trap a `fixed` child. Sits below the header
          and drawer (z-40 < z-50). */}
      {rendered && (
        <button
          type="button"
          ref={scrimRef}
          data-testid="marketing-mobile-scrim"
          aria-label="Close menu"
          onClick={closeMenu}
          // `backdrop-blur-md` (12px), raised from 1px on 2026-08-05 at Nick's
          // request after looking at it: at 1px the page behind read as merely
          // dimmed and the drawer did not separate from it. Recorded because this
          // is a deliberate visual change and NOT one of the carried advisories
          // this branch is otherwise closing — the next reader bisecting a mobile
          // paint-cost question should find it here rather than infer it.
          className={`fixed inset-0 z-40 cursor-default bg-foreground/10 backdrop-blur-md duration-200 md:hidden motion-reduce:animate-none ${menuOpen ? 'animate-in fade-in' : 'animate-out fade-out'}`}
        />
      )}

      {/* AC 20: the drawer-open signal, published to whatever this layout wraps.
          `menuOpen` is private state and has to stay that way — the alternative
          was lifting it into the demo route, which changes this component's
          signature for every marketing page to serve one of them. Scoped to
          `children` rather than to the whole layout, so the drawer's own Escape
          listener above is untouched by it. */}
      <main className="flex-1">
        <ShortcutSuppressionProvider suppressed={menuOpen}>{children}</ShortcutSuppressionProvider>
      </main>

      {/* The footer IS the bed: a full, deep ember field ("ember is the earth").
          Uses --ember-strong (the readable ember), which is dark enough that
          WHITE text clears WCAG AA in both themes (white-on-ember-strong is the
          token's intended pairing; white on the lighter --ember would fail). */}
      <footer data-testid="marketing-footer" className="relative mt-20 bg-ember-strong text-white">
        {/* The ember rises in waves, with white foam rippling in the bed. */}
        <FooterWaves />
        <div className="relative mx-auto grid w-full max-w-5xl items-start gap-10 px-6 pt-16 pb-2 sm:grid-cols-[1.5fr_0.8fr_1.3fr] sm:pt-20">
          {/* Brand column. White mark (foam over the bed) so all three waves stay
              visible on the ember field. */}
          <div className="max-w-xs">
            {/* `mono` + the anchor's `text-white`: white foam over the ember
                bed, so all three waves stay visible on the ember field. */}
            <a href="/" className="flex items-center gap-2.5 text-white no-underline" aria-label="Riverbed home">
              <Mark size={24} mono />
              <span className="text-lg font-bold tracking-tight">Riverbed</span>
            </a>
            <p className="mt-3.5 text-sm leading-relaxed text-white">
              An RSS reader that saves what you keep to your own markdown vault. Blue is the water, ember is the earth.
            </p>
            <a
              href="/blog/rss.xml"
              data-testid="footer-rss-link"
              className="mt-4 inline-flex items-center gap-2 text-[13px] font-bold text-white no-underline hover:underline"
            >
              <Rss className="h-4 w-4" />
              Subscribe to the feed
            </a>
          </div>

          {/* Explore links. */}
          <div>
            <div className="mb-3.5 text-xs font-bold tracking-[0.06em] text-white uppercase">Explore</div>
            <ul className="flex flex-col gap-2.5">
              {FOOTER_LINKS.map((link) => (
                <li key={link.href}>
                  <a
                    href={link.href}
                    data-testid={`footer-link-${link.label.toLowerCase()}`}
                    className="text-sm font-medium text-white no-underline transition-opacity hover:opacity-75"
                  >
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {/* Waitlist CTA: a light card floating on the ember, filling the right
              side with intent instead of empty space. */}
          <div className="rounded-xl border border-white/15 bg-background p-6 shadow-sm">
            <h2 className="font-serif text-xl font-bold tracking-tight text-foreground">Be there when Riverbed opens.</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
              We open in waves. Join the waitlist and keep what you read from day one.
            </p>
            <a
              href="/#waitlist"
              className="mt-4 inline-flex items-center justify-center rounded-md bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground no-underline transition-opacity hover:opacity-90"
            >
              Join the waitlist
            </a>
          </div>
        </div>

        {/* Bottom bar. */}
        <div className="relative mx-auto mt-12 flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 border-t border-white/20 px-6 pt-6 pb-10 text-[13px] text-white">
          <span>© 2026 Riverbed. Your reading stays yours.</span>
          <span>Made for people who keep what they read.</span>
        </div>
      </footer>
    </div>
  )
}
