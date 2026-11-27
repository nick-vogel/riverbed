import React from 'react'
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from 'remotion'

import { DEMO_FEEDS, DEMO_ITEMS } from '../src/fixtures/demoData'
import { DEFAULT_BODY_TEMPLATE } from '../src/lib/captureDefaults'
import { renderBody } from '../src/lib/captureTemplate'
import { DURATION_IN_FRAMES } from './constants'
import { FONT_SANS, FONT_SERIF, PALETTES, type VideoPalette, type VideoTheme } from './palette'

// A faithful render of the REDESIGNED reader UI — the same neutral-chrome
// Confluence look as the rebuilt /demo (src/app/_frontend/demo.tsx and the
// extracted reader/ components): neutral shell, river-blue reserved for the
// brand, ember for interactive accents, a serif reading view. Phase 5 re-skin
// (2026-07-24): re-authored from the pre-redesign painted-blue-chrome version
// to a tight 3-beat signature loop (open article -> save-with-why -> mark
// read), all real /demo UI (no fabricated add/delete overlays). Fixture-shared
// with /demo.
//
// THEMED since 2026-08-03. The colours used to be literal hex copied by hand
// from globals.css's LIGHT tokens, which is why the loop stayed bright on a
// site that had grown a dark theme and a toggle. They now come from
// ./palette.ts, which `scripts/gate-video-palette.mjs` holds to the stylesheet
// for BOTH themes. The composition renders twice, once per theme; see
// video/Root.tsx.
//
// The palette travels by context rather than as a prop through every helper:
// the five module-level helpers below each read it at the top, so all their
// existing `C.` references are unchanged and the theming cannot be partially
// applied to some of them.
const PaletteContext = React.createContext<VideoPalette>(PALETTES.light)
const usePalette = () => React.useContext(PaletteContext)

const feedRiver = DEMO_FEEDS[0] // 'The Verge', river mode
const feedTriage = DEMO_FEEDS[1] // 'Ars Technica', triage mode
const item = DEMO_ITEMS[0] // 'river-1', "Apple's next chip is a bet on on-device AI"
const item2 = DEMO_ITEMS[1] // second list row, for context
const WHY_LINE = 'Worth keeping for later.'
// The saved note the loop shows: header block plus the full article body. The
// body is no longer appended after the render — `{{content}}` now lives INSIDE
// the template, so renderBody places it, and concatenating it here as well
// would put the article in the frame twice. That would read as perfectly
// plausible footage and ship.
//
// `content` comes from the pre-converted fixture, NOT from convertArticleHtml.
// The converter is server-only, and Remotion bundles this file through its own
// webpack config, which neither `tsc --noEmit` nor any app-side gate exercises
// — a resolution failure here would surface only when someone runs
// `pnpm video:render`.
// Exported ONLY so video/Walkthrough.test.ts can assert the article body
// appears exactly once. `tsc --noEmit` cannot see a double-render (it is a
// value, not a type) and no app gate bundles this file, so without a runtime
// assertion the duplicated-body regression has no gate at all.
export const CAPTURE_DISPLAY = renderBody(DEFAULT_BODY_TEMPLATE, {
  title: item.title,
  url: item.url,
  source: feedRiver.title,
  published: new Date(item.publishedAt).toISOString().slice(0, 10),
  why: WHY_LINE,
  savedAt: new Date(0).toISOString(),
  content: item.articleBodyMarkdown,
  extraction: 'ok',
}).text

// Eased 0->1 ramp over [start, start+dur], frozen at the ends. Calm in-out ease
// (the motion/pacing polish the v1.5 render-feedback asked for).
const ease = (frame: number, start: number, dur: number) =>
  interpolate(frame, [start, start + dur], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.inOut(Easing.ease),
  })

function RssIcon({ size = 16, color }: { size?: number; color: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 11a9 9 0 0 1 9 9" />
      <path d="M4 4a16 16 0 0 1 16 16" />
      <circle cx="5" cy="19" r="1" fill={color} />
    </svg>
  )
}

function pill(active: boolean, C: VideoPalette): React.CSSProperties {
  return {
    fontSize: 14,
    padding: '5px 12px',
    borderRadius: 999,
    border: `1px solid ${active ? 'transparent' : C.border}`,
    background: active ? C.emberStrong : 'transparent',
    color: active ? C.emberFg : C.mutedFg,
  }
}

// Slim neutral header (matches the demo: brand reserved for the wordmark, no
// painted control bar).
function Chrome({ children }: { children: React.ReactNode }) {
  const C = usePalette()
  return (
    <AbsoluteFill style={{ background: C.bg, fontFamily: FONT_SANS, color: C.fg }}>
      <div style={{ height: 60, display: 'flex', alignItems: 'center', gap: 10, padding: '0 28px', borderBottom: `1px solid ${C.border}` }}>
        {/* The product's brand lockup: the penstroke mark (two river waves + one
            ember bed wave) + the River/bed wordmark, matching reader.tsx. */}
        <svg width="26" height="26" viewBox="0 0 44 44" aria-hidden="true">
          <path d="M5 13 C12 7.5 18 7.5 22 11 C26 14.5 32 14.5 39 13 C32 18.5 26 18.5 22 15 C18 11.5 12 11.5 5 13 Z" fill={C.primary} />
          <path d="M5 22 C12 16.5 18 16.5 22 20 C26 23.5 32 23.5 39 22 C32 27.5 26 27.5 22 24 C18 20.5 12 20.5 5 22 Z" fill={C.primary} />
          <path d="M5 31 C12 25.5 18 25.5 22 29 C26 32.5 32 32.5 39 31 C32 36.5 26 36.5 22 33 C18 29.5 12 29.5 5 31 Z" fill={C.ember} />
        </svg>
        <span style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-0.01em' }}>
          <span style={{ color: C.primary }}>River</span>
          <span style={{ color: C.fg }}>bed</span>
        </span>
      </div>
      {children}
    </AbsoluteFill>
  )
}

function Sidebar() {
  const C = usePalette()
  const feedRow = (label: string, count: number) => (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '7px 10px', borderRadius: 8, marginTop: 2, fontSize: 15 }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <RssIcon size={15} color={C.mutedFg} />
        {label}
      </span>
      <span style={{ color: C.mutedFg, fontSize: 14 }}>{count}</span>
    </div>
  )
  return (
    <div style={{ position: 'absolute', top: 60, left: 0, width: 232, bottom: 0, padding: '16px 12px', borderRight: `1px solid ${C.border}` }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '7px 10px', borderRadius: 8, background: C.accent, fontSize: 15, fontWeight: 500 }}>
        <span>All</span>
        <span style={{ color: C.mutedFg, fontSize: 14 }}>2</span>
      </div>
      <p style={{ fontSize: 12, color: C.mutedFg, letterSpacing: '0.04em', margin: '16px 0 2px 10px', textTransform: 'uppercase' }}>Reading</p>
      {feedRow(feedRiver.title, 1)}
      {feedRow(feedTriage.title, 1)}
    </div>
  )
}

// One comfortable list row (matches the demo's ArticleCardBody comfortable layout).
function Row({
  data,
  selected,
  read,
  showSave,
  savePromptProgress,
  captureProgress,
}: {
  data: { title: string; feedTitle: string; summary: string; time: string }
  selected?: boolean
  read?: boolean
  showSave?: boolean
  savePromptProgress?: number
  captureProgress?: number
}) {
  const C = usePalette()
  const whyChars = Math.round(
    interpolate(savePromptProgress ?? 0, [0.15, 0.85], [0, WHY_LINE.length], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }),
  )
  return (
    <div
      style={{
        position: 'relative',
        height: 104,
        boxSizing: 'border-box',
        padding: '12px 16px',
        borderBottom: `1px solid ${C.border}`,
        background: selected ? C.accent : 'transparent',
        boxShadow: selected ? `inset 3px 0 0 0 ${C.primary}` : 'none',
        opacity: read ? 0.6 : 1,
        overflow: (captureProgress ?? 0) > 0 ? 'visible' : 'hidden',
      }}
    >
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', height: '100%' }}>
        <span style={{ marginTop: 2 }}>
          <RssIcon size={16} color={C.mutedFg} />
        </span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: read ? 400 : 600, color: C.fg, lineHeight: 1.3 }}>{data.title}</h3>
            <span style={{ marginLeft: 'auto', fontSize: 12, color: C.mutedFg }}>{data.time}</span>
          </div>
          <p style={{ margin: '2px 0 0', fontSize: 12, color: C.mutedFg }}>{data.feedTitle}</p>
          <p style={{ margin: '4px 0 0', fontSize: 13.5, color: C.mutedFg, lineHeight: 1.4 }}>{data.summary}</p>
        </div>
        {showSave && (
          <div style={{ position: 'absolute', right: 14, top: '50%', transform: 'translateY(-50%)' }}>
            <span style={pill(false, C)}>Save</span>
          </div>
        )}
      </div>
      {(savePromptProgress ?? 0) > 0 && (
        <div
          style={{
            position: 'absolute',
            insetInline: 0,
            bottom: 0,
            display: 'flex',
            gap: 8,
            alignItems: 'center',
            padding: '9px 16px',
            borderTop: `1px solid ${C.border}`,
            background: C.bg,
            opacity: Math.min(1, (savePromptProgress ?? 0) * 5),
          }}
        >
          <div style={{ flex: 1, padding: '6px 10px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 14, color: C.fg, minHeight: '1.3em' }}>
            {WHY_LINE.slice(0, whyChars)}
            <span style={{ opacity: whyChars < WHY_LINE.length ? 1 : 0 }}>|</span>
          </div>
          <span
            style={{
              ...pill(true, C),
              transform: `scale(${interpolate(savePromptProgress ?? 0, [0.85, 0.92, 1], [1, 1.08, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })})`,
            }}
          >
            Save
          </span>
        </div>
      )}
      {(captureProgress ?? 0) > 0 && (
        // The saved note as a distinct card floating over the row (grows past the
        // row height, hence the row's overflow goes visible while capturing). A
        // solid card — never a partial-opacity double-exposure over the row text.
        <div
          style={{
            position: 'absolute',
            top: 6,
            left: 12,
            right: 12,
            padding: '12px 14px',
            background: C.bg,
            border: `1px solid ${C.border}`,
            borderRadius: 10,
            boxShadow: '0 8px 24px rgba(20,35,43,0.12)',
            zIndex: 3,
            opacity: captureProgress,
          }}
        >
          <pre style={{ margin: 0, fontSize: 12.5, whiteSpace: 'pre-wrap', fontFamily: FONT_SANS, color: C.fg, lineHeight: 1.55 }}>{CAPTURE_DISPLAY}</pre>
        </div>
      )}
    </div>
  )
}

// The serif reading view as a SHEET over the river (matches the reader's real
// article sheet: a right-side panel over a scrim, the list still visible behind
// it). The sheet carries its OWN Save (the reader's save-top): the save-with-why
// happens here, while reading, not back on the list.
function ArticleView({
  progress,
  savePromptProgress,
  saved,
}: {
  progress: number
  savePromptProgress: number // 0 = not saving, 1 = why-line fully typed
  saved: boolean // capture confirmed
}) {
  const C = usePalette()
  if (progress <= 0) return null
  const slide = interpolate(progress, [0, 1], [48, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
  const saving = savePromptProgress > 0 && !saved
  const whyChars = Math.round(
    interpolate(savePromptProgress, [0.15, 0.85], [0, WHY_LINE.length], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }),
  )
  return (
    <>
      <AbsoluteFill style={{ background: 'rgba(6,12,15,0.5)', opacity: progress }} />
      <div
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          width: 640,
          background: C.bg,
          borderLeft: `1px solid ${C.border}`,
          boxShadow: '-12px 0 40px rgba(6,12,15,0.28)',
          opacity: progress,
          transform: `translateX(${slide}px)`,
          overflow: 'hidden',
        }}
      >
        {/* Sticky header: Back + the sheet's own Save (→ Saved), and the
            why-line prompt pinned here while saving. */}
        <div style={{ borderBottom: `1px solid ${C.border}`, background: C.bg }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 28px', fontFamily: FONT_SANS }}>
            <span style={pill(false, C)}>← Back</span>
            {saved ? (
              <span style={{ fontFamily: FONT_SANS, fontSize: 14, fontWeight: 700, color: C.emberText }}>✓ Saved to your vault</span>
            ) : saving ? null : (
              // Hidden while the why-line prompt is open (the prompt owns the
              // confirm Save then) — no redundant top Save in the frame.
              <span style={{ ...pill(false, C), fontWeight: 600 }}>Save</span>
            )}
          </div>
          {saving && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '0 28px 14px', fontFamily: FONT_SANS }}>
              <div style={{ flex: 1, padding: '7px 11px', borderRadius: 8, border: `1px solid ${C.border}`, fontSize: 15, color: C.fg, minHeight: '1.4em' }}>
                {WHY_LINE.slice(0, whyChars)}
                <span style={{ opacity: whyChars < WHY_LINE.length ? 1 : 0 }}>|</span>
              </div>
              <span style={{ ...pill(true, C), transform: `scale(${interpolate(savePromptProgress, [0.85, 0.92, 1], [1, 1.08, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })})` }}>Save</span>
            </div>
          )}
        </div>
        <div style={{ padding: '26px 40px 0' }}>
          <p style={{ fontFamily: FONT_SERIF, fontStyle: 'italic', fontSize: 15, color: C.emberText, margin: '0 0 10px' }}>{feedRiver.title}</p>
          <h1 style={{ fontFamily: FONT_SERIF, fontSize: 30, fontWeight: 600, lineHeight: 1.15, margin: '0 0 12px', color: C.fg }}>{item.title}</h1>
          <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginBottom: 20 }}>
            <span style={{ fontFamily: FONT_SERIF, fontStyle: 'italic', fontSize: 14, color: C.mutedFg }}>January 15, 2026</span>
            <span style={{ fontFamily: FONT_SANS, fontSize: 13, fontWeight: 600, color: C.emberText }}>Read at source ↗</span>
          </div>
          <p style={{ fontFamily: FONT_SERIF, fontSize: 18, lineHeight: 1.65, color: C.fg, margin: '0 0 20px' }}>
            The headline number is raw performance, but the real story is where the work happens: on the device, not
            in a data center.
          </p>
          {saved && (
            <pre
              style={{
                margin: 0,
                padding: '12px 14px',
                borderRadius: 10,
                border: `1px solid ${C.border}`,
                background: C.muted,
                fontFamily: FONT_SANS,
                fontSize: 12.5,
                lineHeight: 1.55,
                color: C.fg,
                whiteSpace: 'pre-wrap',
              }}
            >
              {CAPTURE_DISPLAY}
            </pre>
          )}
        </div>
      </div>
    </>
  )
}

export function Walkthrough({ theme = 'light' }: { theme?: VideoTheme }) {
  const frame = useCurrentFrame()

  // The sheet opens early (Beat 1) and stays open through the save (Beat 2),
  // then closes near the end (Beat 3) — the save-with-why happens IN the sheet
  // (the reader's save-top), not back on the list.
  const articleOpen = interpolate(
    frame,
    [28, 46, 234, 250],
    [0, 1, 1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.ease) },
  )
  // Beat 2 (in the sheet): the why-line types, then the capture confirms.
  const savePromptProgress = frame >= 104 ? ease(frame, 104, 56) : 0
  const saved = frame >= 172
  // Beat 3: the sheet closes and the row settles to read; a gentle end-fade loops.
  const rowSelected = frame >= 14 && frame < 246
  const readDim = frame >= 246
  const endFade = interpolate(frame, [DURATION_IN_FRAMES - 12, DURATION_IN_FRAMES], [1, 0.9], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })

  // Times match the fixture publishedAt (river-1 = Jan 15, river-2 = Jan 14).
  const row1 = { title: item.title, feedTitle: feedRiver.title, summary: item.summary, time: 'Jan 15' }
  const row2 = { title: item2.title, feedTitle: feedRiver.title, summary: item2.summary, time: 'Jan 14' }

  return (
    <PaletteContext.Provider value={PALETTES[theme]}>
    <Chrome>
      <div style={{ opacity: endFade }}>
        <Sidebar />
        <div style={{ position: 'absolute', top: 60, left: 232, right: 0, bottom: 0, overflow: 'hidden' }}>
          <Row data={row1} selected={rowSelected} read={readDim} />
          <Row data={row2} />
        </div>
      </div>
      <ArticleView progress={articleOpen} savePromptProgress={savePromptProgress} saved={saved} />
    </Chrome>
    </PaletteContext.Provider>
  )
}
