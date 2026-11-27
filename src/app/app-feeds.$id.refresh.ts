import { createFileRoute } from '@tanstack/react-router'

// POST /app-feeds/:id/refresh (AC 33) — auth-checked (caller must hold an
// active subscription to the target feed), fetchAndPersistFeed(..., 'manual')
// backed (items/observation fields + lastManualRefreshAt only — never
// consecutiveFailures/nextDueAt/lastPolledAt, which stay the scheduled
// poller's), per-(user, feed) 60s rate limit. Synchronous within the
// request — an interactive action expecting an immediate result, and
// fetchFeed already bounds itself (10s timeout, size cap).
export const Route = createFileRoute('/app-feeds/$id/refresh')({
  server: {
    handlers: {
      POST: async ({ request, params }: { request: Request; params: { id: string } }) => {
        const { authenticateAppRoute } = await import('../lib/appRouteAuth')
        const auth = await authenticateAppRoute(request)
        if (auth instanceof Response) return auth
        const { payload, user, req } = auth

        const subs = await payload.find({
          collection: 'subscriptions',
          where: { and: [{ user: { equals: user.id } }, { feed: { equals: params.id } }] },
          limit: 1,
          overrideAccess: false,
          req,
        })
        if (subs.docs.length === 0) return Response.json({ ok: false, error: 'not subscribed' }, { status: 403 })

        const feed = await payload.findByID({ collection: 'feeds', id: params.id, overrideAccess: true })

        // AC 11. A Reddit-hosted feed is excluded from this path entirely.
        // Left alone, a repeated tap on Refresh breaks the once-per-day
        // contract the whole spec exists to establish, and each tap spends one
        // of the day's fetches against a host that is already throttling us.
        //
        // `ok: true` with a named outcome, never `ok: false`: the panel's
        // handler trips `setError('Refresh did not complete.')` on a falsy
        // `ok`, and "did not complete" is the wrong thing to tell someone whose
        // feed is working exactly as designed.
        //
        // Checked BEFORE the refresh allowance, so a tap that performs no fetch
        // does not spend the user's 60-second budget for this feed.
        //
        // Consequence, stated plainly: for a Reddit feed `rateLimitedAt` is now
        // cleared only by the scheduled poll. Phase 1's manual clear still
        // applies to every other throttling host.
        const { isRedditUrl, REDDIT_NON_FETCH_OUTCOME } = await import('../lib/redditHostClass')
        if (isRedditUrl(feed.url)) {
          return Response.json({
            ok: true,
            outcome: REDDIT_NON_FETCH_OUTCOME,
            newItems: 0,
            notModified: false,
          })
        }

        const { assertRefreshAllowance } = await import('../lib/refreshLimit')
        const allowed = await assertRefreshAllowance(String(user.id), params.id)
        if (!allowed) return Response.json({ ok: false, error: 'rate limited' }, { status: 429 })

        const { fetchAndPersistFeed } = await import('../lib/pollFeeds')
        const result = await fetchAndPersistFeed(payload, feed, 'manual')

        // The per-feed claim now lives inside `fetchAndPersistFeed`, so this
        // endpoint's effective throttle widened from per-(user, feed) to
        // per-feed-global: a second subscriber of a shared feed inside the
        // window gets no fetch. That is a deliberate consequence of AC 17
        // (see the phase 3 plan's Step 3), and it must NOT read as a failure or
        // as a silent success — the feed genuinely was fetched seconds ago, so
        // it reports the same `all-throttled` outcome the kick uses, which the UI
        // renders as nothing at all since Phase E (AC 34: only failure renders).
        if (result.throttled) {
          return Response.json({ ok: true, outcome: 'all-throttled', newItems: 0, notModified: false })
        }

        // Resolve the favicon if this feed's domain isn't linked yet, or
        // revalidate it if it's past the TTL (AC 24). System context, never
        // throws, never affects the refresh outcome.
        const { resolveFeedFavicon } = await import('../lib/faviconResolver')
        await resolveFeedFavicon(payload, feed, 'interactive')

        return Response.json({
          ok: true,
          outcome: result.error ? 'failed' : 'ok',
          newItems: result.newItems,
          notModified: result.notModified,
          error: result.error,
        })
      },
    },
  },
})
