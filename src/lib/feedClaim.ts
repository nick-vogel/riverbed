import { appDb, claimOnce } from './ttlWindow'

// The atomic per-FEED fetch claim (AC 17).
//
// WHY THIS EXISTS ALONGSIDE `refreshLimit.ts`, WHICH LOOKS IDENTICAL. They key
// on different things and answer different questions, and conflating them is the
// bug this module was written to close:
//
//   * `manualRefreshLimits` keys `${userId}:${feedId}` — a per-USER rate limit,
//     so one reader cannot hammer refresh. Two subscribers of the same deduped
//     feed both pass it, by design.
//   * this collection keys the FEED ALONE — a per-FEED fetch claim, so the feed
//     is fetched at most once per window no matter who asks or how concurrently.
//
// A read-based version cannot work here. `lastPolledAt` and `lastManualRefreshAt`
// are both WRITTEN only after the fetch completes (`pollFeeds.ts`), so two
// concurrent callers — or a kick landing while `runPollCycle` is mid-fetch on the
// same feed — both read "not touched recently" and both fetch. A unique-index
// insert is atomic by construction, which is why this uses the same
// `claimOnce` as `refreshLimit` rather than inventing a new one.
//
// ⚠ Corrected 2026-08-06: that is true of the WRITE, and false of the VALUE.
// Both timestamps are captured as `new Date()` at the FIRST statement of
// `fetchAndPersistFeed`, before the claim and before any network work; only the
// update lands afterwards. So the field marks when a feed's TURN BEGAN, not when
// its request left the machine, and it cannot be used to measure request timing
// of any kind. The original wording is what made production `lastPolledAt` gaps
// of 161ms on a 2000ms per-host floor read as a spacing violation, when the wire
// spacing was in fact correct throughout.
//
// The conclusion above is unaffected, and in fact stronger: a value captured
// even EARLIER than stated leaves the read-based race wider, not narrower.

/**
 * How long one claim holds the feed. Matches `refreshLimit`'s window so the two
 * throttles cannot disagree about what "recently" means.
 */
const CLAIM_WINDOW_SECONDS = 60

/**
 * Try to claim `feedId` for fetching. `true` means the caller owns the fetch;
 * `false` means someone else fetched it inside the window and the caller must
 * NOT fetch.
 *
 * Never throws for the ordinary contended case — a unique-key collision IS the
 * negative answer, not an error.
 */
export const claimFeedForFetch = (feedId: string): Promise<boolean> =>
  // Any fault other than a held claim throws, and that is on purpose. Read as
  // "held", a transient Mongo failure would become a silent global stop: every
  // feed in the cycle would report throttled, so the poll would fetch nothing,
  // record no failure and log "throttled 30" as though that were a normal
  // outcome. The caller already treats a throw as that feed's failure, and the
  // cycle continues with the rest.
  claimOnce(appDb.collection('feedFetchClaims'), 'feed', feedId, CLAIM_WINDOW_SECONDS)
