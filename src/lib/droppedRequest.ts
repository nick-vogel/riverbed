// The one message for a request that never reached the server: the network is
// down, or the tab is offline. Shared by every client-side transport that
// answers a dropped request the way it answers a refused one, so the login
// form, the single-feed add and the OPML import state one rule.
export const DROPPED_REQUEST_MESSAGE = 'Could not reach the server. Try again.'
