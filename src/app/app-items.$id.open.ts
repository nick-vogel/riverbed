import { createFileRoute } from '@tanstack/react-router'

// POST /app-items/:id/open — extraction on first open, system-context write
// (items.access.update is isAdmin; a reader can't PATCH extractedHtml
// itself). Verifies the requester is subscribed to the item's feed with
// their OWN access before doing anything — this route can't be used to
// force-extract items outside the caller's subscriptions.
export const Route = createFileRoute('/app-items/$id/open')({
  server: {
    handlers: {
      POST: async ({ request, params }: { request: Request; params: { id: string } }) => {
        const { authenticateAppRoute } = await import('../lib/appRouteAuth')
        const auth = await authenticateAppRoute(request)
        if (auth instanceof Response) return auth
        const { payload, user, req } = auth

        const item = await payload
          .findByID({ collection: 'items', id: params.id, depth: 0, overrideAccess: false, req })
          .catch(() => null)
        if (!item) return Response.json({ ok: false, error: 'not found' }, { status: 404 })

        if (item.extractionStatus === 'ok' && item.extractedHtml) {
          return Response.json({ ok: true, status: 'ok', html: item.extractedHtml, cached: true })
        }
        // The list may hold only the start of the summary (`unreadSummary.ts`), and a
        // failed extraction shows the summary in place of the article.
        const summary = item.summary ?? undefined
        if (!item.url) {
          return Response.json({ ok: true, status: 'failed', summary, cached: false })
        }

        const { extractArticle } = await import('../lib/extraction')
        const { warmArticleWorker } = await import('../lib/articleWorker')
        // Here and not in `extractArticle`: a save and an outbox poll call that too, and
        // no reader waits there.
        warmArticleWorker()
        const result = await extractArticle(item.url, String(user.id))

        // Routed through the shared helper rather than repeating the write
        // inline: it clamps to the field cap (an over-cap article used to throw
        // out of this route) and swallows a failed write, which is right here
        // for the same reason it is right on the save path — the HTML is
        // already in memory and the response renders from it, so a cache miss
        // costs a re-fetch on some later open and nothing else.
        //
        // A busy server says nothing about the article, so that failure is not
        // stored: the row is shared by every reader and may already hold a good copy.
        const { cacheExtractionResult, clampExtractedHtml } = await import('../lib/itemExtractionCache')
        const notNow = result.status === 'failed' && result.retryable
        if (!notNow) await cacheExtractionResult(payload, req, params.id, result, item.url)

        return Response.json({
          ok: true,
          status: result.status,
          // Clamped in the RESPONSE too, not just in the row. The cached branch
          // above serves the stored (clamped) HTML, so returning the raw article
          // here would make a first open and every later open of the same
          // over-cap item disagree about what the article is. Clamping is
          // idempotent, so this is a no-op for everything under the cap.
          html: result.status === 'ok' ? clampExtractedHtml(result.html, item.url) : undefined,
          summary: result.status === 'failed' ? summary : undefined,
          cached: false,
        })
      },
    },
  },
})
