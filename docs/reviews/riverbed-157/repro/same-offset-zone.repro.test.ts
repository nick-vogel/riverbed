import { afterEach, expect, it, vi } from 'vitest'
import { relativeTime } from '../../../../src/app/_frontend/reader/shared'

const zone = process.env.TZ
afterEach(() => {
  vi.useRealTimers()
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
})

const plain = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

it.each([
  ['America/Denver', 'America/Phoenix', '2026-07-01T06:30:00Z'],
  ['America/New_York', 'America/Panama', '2026-07-01T04:30:00Z'],
  ['Europe/Paris', 'Africa/Lagos', '2026-07-01T22:30:00Z'],
])('follows the time zone from %s to %s, which share an offset in winter', (from, to, iso) => {
  vi.useFakeTimers({ now: new Date('2027-01-01T12:00:00Z'), toFake: ['Date'] })
  process.env.TZ = from
  const before = plain(iso)
  const offset = new Date().getTimezoneOffset()
  expect(relativeTime(iso)).toBe(before)
  process.env.TZ = to
  expect(new Date().getTimezoneOffset()).toBe(offset)
  expect(plain(iso)).not.toBe(before)
  expect(relativeTime(iso)).toBe(plain(iso))
})
