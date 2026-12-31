import { describe, expect, it } from 'vitest'

import { CLIENT_IP_HEADER, clientIp, setClientIpHeader } from './clientIp'

// Which address a request is counted under. `scripts/gate-visitor-limits.mjs` asks the
// same of a running server, with the real library, the limits and a real Mongo.

const CLOUDFLARE = '173.245.48.1'
const CLOUDFLARE_V6 = '2400:cb00::1'
const VISITOR = '192.0.2.1'
const OTHER = '192.0.2.2'
const DIRECT = '198.51.100.1'

const ask = (forwardedFor?: string, connectingIp?: string) => {
  const headers = new Headers()
  if (forwardedFor !== undefined) headers.set('x-forwarded-for', forwardedFor)
  if (connectingIp !== undefined) headers.set('cf-connecting-ip', connectingIp)
  return clientIp(headers)
}

describe('clientIp', () => {
  it.each([
    ['the visitor, when the request came through Cloudflare', CLOUDFLARE, VISITOR, VISITOR],
    ['the visitor, when it came through Cloudflare over IPv6', CLOUDFLARE_V6, VISITOR, VISITOR],
    ['the visitor, when the Cloudflare address is written as IPv6', `::ffff:${CLOUDFLARE}`, VISITOR, VISITOR],
    ['the last hop, when that is not Cloudflare', DIRECT, VISITOR, DIRECT],
    ['the last hop, when Cloudflare is only an earlier one', `${CLOUDFLARE}, ${DIRECT}`, VISITOR, DIRECT],
    ['the last hop, whatever the earlier ones are', `${VISITOR}, ${OTHER}, ${DIRECT}`, undefined, DIRECT],
    ['the visitor, whatever the earlier hops are', `${OTHER}, ${CLOUDFLARE}`, VISITOR, VISITOR],
    ['the Cloudflare address, when it names no visitor', CLOUDFLARE, undefined, CLOUDFLARE],
    ['the Cloudflare address, when the visitor is not an address', CLOUDFLARE, 'unknown', CLOUDFLARE],
    ['the Cloudflare address, when two visitors are named', CLOUDFLARE, `${VISITOR}, ${OTHER}`, CLOUDFLARE],
    ['nothing, without a proxy', undefined, undefined, null],
    ['nothing, without a proxy, whatever visitor is named', undefined, VISITOR, null],
    ['nothing, when the last hop is not an address', `${VISITOR}, unknown`, VISITOR, null],
    ['nothing, when the last hop is empty', `${VISITOR},`, VISITOR, null],
  ])('is %s', (_, forwardedFor, connectingIp, expected) => {
    expect(ask(forwardedFor, connectingIp)).toBe(expected)
  })

  it.each([
    ['through Cloudflare', (ip: string) => ask(CLOUDFLARE, ip)],
    ['as the last hop', (ip: string) => ask(ip)],
  ])('is one address for one IPv6 /64, %s', (_, from) => {
    expect(from('2001:db8:0:1::1')).toBe('2001:0db8:0000:0001:0000:0000:0000:0000')
    expect(from('2001:DB8:0:1:ffff::2')).toBe(from('2001:db8:0:1::1'))
    expect(from('2001:db8:0:2::1')).not.toBe(from('2001:db8:0:1::1'))
  })

  it.each([
    ['173.245.47.255', DIRECT],
    ['173.245.48.0', VISITOR],
    ['173.245.63.255', VISITOR],
    ['173.245.64.0', DIRECT],
    ['2606:4700:ffff::1', VISITOR],
    ['2606:4701::1', DIRECT],
  ])('reads both ends of a range: %s', (hop, expected) => {
    expect(ask(hop, VISITOR) === VISITOR).toBe(expected === VISITOR)
  })
})

describe('setClientIpHeader', () => {
  it('replaces a value that came with the request', () => {
    const headers = new Headers({ [CLIENT_IP_HEADER]: OTHER, 'x-forwarded-for': DIRECT })
    setClientIpHeader(headers)
    expect(headers.get(CLIENT_IP_HEADER)).toBe(DIRECT)
  })

  it('leaves no value when the address is not known', () => {
    const headers = new Headers({ [CLIENT_IP_HEADER]: OTHER })
    setClientIpHeader(headers)
    expect(headers.has(CLIENT_IP_HEADER)).toBe(false)
  })
})
