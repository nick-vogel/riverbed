// The homepage has one address, `/`. Its page in the admin has the slug `home`, so
// `/home` would otherwise show the same page under a second address (riverbed#61).
//
// WHAT THIS CANNOT OBSERVE. The handler is called directly, so nothing here shows
// that the router picks this route before `/$slug`. No gate opens `/home`. Check it
// by hand: `curl -sI '<address from pnpm lane>/home?x=1'` answers 308 with `location: /?x=1`.

import { expect, it } from 'vitest'

import { Route } from './home'

const open = (address: string) => {
  const { handlers } = Route.options.server as unknown as {
    handlers: { GET: (ctx: { request: Request }) => Response }
  }
  return handlers.GET({ request: new Request(`https://riverbed.test${address}`) })
}

it.each([
  ['/home', '/'],
  ['/home?utm_source=mail&id=0012&id=1.0&q=a%20b', '/?utm_source=mail&id=0012&id=1.0&q=a%20b'],
])('sends %s to %s for good, with the query as it was written', (address, target) => {
  const answer = open(address)
  expect(answer.status).toBe(308)
  expect(answer.headers.get('location')).toBe(target)
})
