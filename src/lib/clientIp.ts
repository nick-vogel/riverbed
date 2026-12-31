import { getIp } from 'better-auth/api'
import { BlockList, isIP } from 'node:net'

import { CLOUDFLARE_RANGES } from './cloudflareRanges'

// The address a request is counted under, for the limits in `auth.ts` and `waitlistLimit.ts`.
//
// One proxy stands in front of the app, and it writes the address that connected to it as the
// last entry of `x-forwarded-for`. When that address is Cloudflare's, `cf-connecting-ip` names
// the visitor. In every other case the last entry is the visitor. No other entry is read.

/** The header that carries the result to Better Auth, which takes an address from a header only. */
export const CLIENT_IP_HEADER = 'x-riverbed-client-ip'

const familyOf = (ip: string) => (isIP(ip) === 6 ? 'ipv6' : 'ipv4')

const cloudflare = new BlockList()
for (const range of CLOUDFLARE_RANGES) {
  const [network, prefix] = range.split('/')
  cloudflare.addSubnet(network, Number(prefix), familyOf(network))
}

const addressIn = (value: string | null | undefined): string | null => {
  const ip = value?.trim() ?? ''
  return isIP(ip) ? ip : null
}

/** Better Auth's own spelling of an address, which is one value for each IPv6 /64. */
const grouped = (ip: string): string | null =>
  getIp(new Headers({ [CLIENT_IP_HEADER]: ip }), {
    advanced: { ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] } },
  })

/** The visitor's address, or `null` when no proxy named one, as in local development. */
export const clientIp = (headers: Headers): string | null => {
  const lastHop = addressIn(headers.get('x-forwarded-for')?.split(',').at(-1))
  if (!lastHop) return null
  const visitor = cloudflare.check(lastHop, familyOf(lastHop)) ? addressIn(headers.get('cf-connecting-ip')) : null
  return grouped(visitor ?? lastHop)
}

/** Set `CLIENT_IP_HEADER` on a request's headers, in place of any value it came with. */
export const setClientIpHeader = (headers: Headers): void => {
  const ip = clientIp(headers)
  if (ip) headers.set(CLIENT_IP_HEADER, ip)
  else headers.delete(CLIENT_IP_HEADER)
}
