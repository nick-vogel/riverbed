// @vitest-environment jsdom
//
// The marketing pages are server rendered, so a visitor can type an email before
// React owns the field. That text is in the field and not in React's state, and
// the browser's `required` check reads only the field.
//
// WHAT THIS CANNOT OBSERVE. `/app-waitlist` is a stub here, so nothing below says
// what the route stores or how it answers. `scripts/gate-waitlist.mjs` covers that.

import { act, fireEvent, within } from '@testing-library/react'
import { hydrateRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { stubMatchMedia } from '../test/renderDom'
import { MarketingBlocks } from './MarketingBlocks'

const EMAIL = 'early@example.com'

let root: Root | undefined

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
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
