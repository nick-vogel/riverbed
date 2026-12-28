// @vitest-environment jsdom
import { act, fireEvent } from '@testing-library/react'
import { hydrateRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'

import { MarketingBlocks } from '../../../../src/components/MarketingBlocks'
import { stubMatchMedia } from '../../../../src/test/renderDom'

const page = <MarketingBlocks blocks={[{ blockType: 'waitlistCta', heading: 'Join', buttonLabel: 'Join' } as never]} />
let root: Root | undefined

vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
afterEach(() => {
  act(() => root?.unmount())
  document.body.replaceChildren()
})

const submitWaitlist = async ({ typed }: { typed: 'before' | 'after' }) => {
  stubMatchMedia(1280)
  const sent: string[] = []
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    sent.push(String(init.body))
    return Response.json({ ok: false, error: 'A valid email address is required' }, { status: 400 })
  })
  const host = document.createElement('div')
  document.body.append(host)
  host.innerHTML = renderToString(page)
  const field = host.querySelector<HTMLInputElement>('[data-testid="waitlist-email"]')!
  if (typed === 'before') field.value = 'early@example.com'
  await act(async () => {
    root = hydrateRoot(host, page)
  })
  if (typed === 'after') fireEvent.change(field, { target: { value: 'early@example.com' } })
  expect(field.value).toBe('early@example.com')
  await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="waitlist-submit"]')!.click())
  return { sent, message: host.querySelector('[data-testid="waitlist-error"]')?.textContent }
}

it('control: an email typed after hydration is sent', async () => {
  expect((await submitWaitlist({ typed: 'after' })).sent).toEqual(['{"email":"early@example.com","sourcePage":"/"}'])
})

it('Finding 1: an email typed before hydration sends no empty request and asks for the email', async () => {
  expect(await submitWaitlist({ typed: 'before' })).toEqual({ sent: [], message: 'Enter your email to join.' })
})
