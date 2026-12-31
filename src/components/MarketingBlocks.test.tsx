// @vitest-environment jsdom
//
// The marketing pages are server rendered, so a visitor can type an email before
// React owns the field. That text is in the field and not in React's state, and
// the browser's `required` check reads only the field.
//
// WHAT THIS CANNOT OBSERVE. `/app-waitlist` is a stub here, so nothing below says
// what the route stores or how it answers. `scripts/gate-waitlist.mjs` covers that.

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { AlertTriangle } from 'lucide-react'
import { hydrateRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { resolveLucideIcon } from '../lib/lucideIcon'
import { applyThemePref } from '../providers/Theme/shared'
import { stubMatchMedia } from '../test/renderDom'
import { MarketingBlocks } from './MarketingBlocks'

const EMAIL = 'early@example.com'

let root: Root | undefined

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  act(() => root?.unmount())
  root = undefined
  window.localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

const submitWaitlist = async ({ typed }: { typed: 'before hydration' | 'after hydration' | 'never' }) => {
  stubMatchMedia(1280)
  const sent: unknown[] = []
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)))
    // A refusal, because an accepted email also reports an analytics event.
    return Response.json({ ok: false, error: 'Refused by the stub' }, { status: 400 })
  })

  const page = <MarketingBlocks blocks={[{ blockType: 'waitlistCta', heading: 'Early access', buttonLabel: 'Join' }]} />
  const host = document.createElement('div')
  document.body.append(host)
  host.innerHTML = renderToString(page)
  const form = within(host)
  const field = form.getByRole<HTMLInputElement>('textbox', { name: 'Email address' })
  const button = form.getByRole<HTMLButtonElement>('button', { name: 'Join' })
  const couldPress = { beforeHydration: !button.disabled, afterHydration: false }
  const servedAutocomplete = button.getAttribute('autocomplete')

  if (typed === 'before hydration') field.value = EMAIL
  await act(async () => {
    root = hydrateRoot(host, page)
  })
  couldPress.afterHydration = !button.disabled
  if (typed === 'after hydration') fireEvent.change(field, { target: { value: EMAIL } })
  expect(field.value).toBe(typed === 'never' ? '' : EMAIL)

  // An empty field gets the event and not a click, because `required` stops a click
  // before the form's own check runs.
  await act(async () => {
    if (typed === 'never') fireEvent.submit(field.form!)
    else fireEvent.click(button)
  })
  return { sent, form, field, couldPress, servedAutocomplete }
}

describe('the waitlist form', () => {
  it('sends an email typed after hydration', async () => {
    const { sent } = await submitWaitlist({ typed: 'after hydration' })
    expect(sent).toEqual([{ email: EMAIL, sourcePage: '/' }])
  })

  it('sends an email typed before hydration on the first press, and keeps it in the field', async () => {
    const { sent, field } = await submitWaitlist({ typed: 'before hydration' })
    expect(sent).toEqual([{ email: EMAIL, sourcePage: '/' }])
    expect(field.value).toBe(EMAIL)
  })

  it('cannot be submitted until hydration, when the browser would reload the page and lose the email', async () => {
    const { couldPress, servedAutocomplete } = await submitWaitlist({ typed: 'before hydration' })
    expect(couldPress).toEqual({ beforeHydration: false, afterHydration: true })
    // Only presence: jsdom does not restore form state. `docs/reviews/riverbed-45/repro/firefox-back.mjs` shows the effect.
    expect(servedAutocomplete).toBe('off')
  })

  it('asks for the email and sends nothing when the field is empty', async () => {
    const { sent, form } = await submitWaitlist({ typed: 'never' })
    expect(sent).toEqual([])
    expect(form.getByRole('alert').textContent).toBe('Enter your email to join.')
  })
})

// WHAT THIS CANNOT OBSERVE. jsdom plays no media, so the test reads whether the
// browser is told to play the file it is given. A page that asks for less motion
// and then switches theme has no gate: open `/` with reduced motion on, press play,
// switch the theme, and see the video run on.
describe('the hero video for a visitor who asks for less motion', () => {
  const openHero = () => {
    stubMatchMedia(1280)
    const forWidth = window.matchMedia
    window.matchMedia = (query) => ({ ...forWidth(query), matches: query === '(prefers-reduced-motion: reduce)' })
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
    applyThemePref('light')
    const { container } = render(<MarketingBlocks blocks={[{ blockType: 'heroWithVideo', heading: 'Riverbed' }]} />)
    return container.querySelector('video')!
  }

  it('waits for the play button, then goes on playing when the theme changes', async () => {
    const video = openHero()
    expect({ file: video.getAttribute('src'), plays: video.autoplay }).toEqual({ file: null, plays: false })
    fireEvent.click(screen.getByRole('button', { name: 'Play walkthrough video' }))
    await act(async () => applyThemePref('dark'))
    expect({ file: video.getAttribute('src'), plays: video.autoplay }).toEqual({
      file: '/video/riverbed-walkthrough-2-dark.mp4',
      plays: true,
    })
  })
})

// WHAT THIS CANNOT OBSERVE. jsdom loads no stylesheet, so it cannot show which
// poster is on the page. `scripts/gate-video-embed.mjs` reads that in both themes.
// No gate lists the posters a visit loads: open `/` in each theme with the network
// panel on, and see one poster file.
it('serves both hero posters without choosing one, because the server cannot know the theme', () => {
  const host = document.createElement('div')
  host.innerHTML = renderToString(<MarketingBlocks blocks={[{ blockType: 'heroWithVideo', heading: 'Riverbed' }]} />)
  const frame = host.querySelector('video')!.parentElement!
  // A custom property loads nothing by itself. A background image loads at once.
  expect({
    light: frame.style.getPropertyValue('--poster-light'),
    dark: frame.style.getPropertyValue('--poster-dark'),
    chosen: frame.style.backgroundImage,
  }).toEqual({
    light: 'url(/video/riverbed-walkthrough-light-poster.jpg)',
    dark: 'url(/video/riverbed-walkthrough-dark-poster.jpg)',
    chosen: '',
  })
})

// `src/lib/lucideIcon.test.ts` covers which names resolve, and to what.
describe('an icon an editor picked by name', () => {
  const library = renderToString(<AlertTriangle size={20} />)

  it('is drawn from its shapes as the library draws it, in both blocks that take one', async () => {
    const icon = await resolveLucideIcon('AlertTriangle')
    const html = renderToString(
      <MarketingBlocks
        blocks={[
          { blockType: 'featureSection', heading: 'Features', bodyHtml: '', features: [{ label: 'One', icon }] },
          { blockType: 'capabilityGrid', heading: 'Grid', items: [{ title: 'Two', icon }] },
        ]}
      />,
    )
    expect(html.split(library)).toHaveLength(3)
  })

  it('is left out when the name resolved to nothing, and the text beside it stays', () => {
    const { container } = render(
      <MarketingBlocks
        blocks={[{ blockType: 'featureSection', heading: 'Features', bodyHtml: '', features: [{ label: 'One', icon: null }] }]}
      />,
    )
    expect(container.querySelector('svg')).toBeNull()
    expect(screen.getByText('One')).toBeDefined()
  })
})
