import { createFileRoute } from '@tanstack/react-router'

import type { Feed, Item } from '../payload-types'

// GET /app-reader/outbox — the reader's own view of its OUTBOX (AC 19), session-
// authenticated (mirrors the other /app-reader/* handlers: authenticateAppRoute,
// overrideAccess:false so ownerOnly scopes it to the caller).
// The outbox is the PENDING QUEUE: saves a bridge client has not yet written to
// the vault. Once a save is acked (synced) it leaves the outbox entirely — a
// completed save has no reason to sit here (Nick, 2026-07-21). So this returns
// only NOT-acked saves, newest-first, each with a DERIVED status:
//   error   — syncError set (the client reported a write failure)
//   pending — waiting for a bridge client to pull it
// This is the same not-acked set the token-authenticated GET /app-outbox serves
// the bridge client; the two are still distinct routes with distinct auth and
// must not be merged. There is no server-side `syncing` state — nothing here is
// an in-flight request the reader can observe; the UI shows a transient
// "syncing" only for the window of a Retry click. When real sync-status lands
// (the future gated-schedule sync phase), a synced-in-flight state gets added
// back here.
export const Route = createFileRoute('/app-reader/outbox')({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const { authenticateAppRoute } = await import('../lib/appRouteAuth')
        const auth = await authenticateAppRoute(request)
        if (auth instanceof Response) return auth
        const { payload, user, req } = auth

        // The body-fallback signal. A save's body is rendered at OUTBOX-READ
        // time now, so a template can break AFTER the save was made — the
        // save-time warning fired at `POST /app-save` would never have seen
        // it, and the user's only clue would be default-shaped notes arriving
        // in their vault. `renderBody`'s `ok` depends solely on which tokens
        // the template names, never on their values, so this is a property of
        // the template and is computed ONCE here rather than per pending save.
        const templateRes = await payload.find({
          collection: 'capture-templates',
          where: { user: { equals: user.id } },
          limit: 1,
          depth: 0,
          overrideAccess: false,
          req,
        })
        const { bodyTemplateWouldFallBack } = await import('../lib/captureTemplate')
        const bodyTemplateBroken = bodyTemplateWouldFallBack(templateRes.docs[0]?.body)

        const saves = await payload.find({
          collection: 'saves',
          where: { and: [{ user: { equals: user.id } }, { ackedAt: { exists: false } }] },
          // depth 3 so save.item (1) -> item.feed (2) -> feed.domain (3)
          // populates the domain upload doc with its same-origin favicon url.
          // `populate` narrows each intermediate level so neither `extractedHtml`
          // nor unused feed fields leave Mongo.
          depth: 3,
          // Only what the rows below read. This route is polled every few
          // seconds, and a save's `renderedMarkdown` and its item's
          // `extractedHtml` can each run to a megabyte. `domains` has no entry
          // on purpose: its `url` is built from `filename` by the upload field's
          // own hook, so narrowing it risks a null favicon.
          select: { item: true, why: true, syncError: true, createdAt: true },
          populate: {
            items: { title: true, feed: true },
            feeds: { title: true, url: true, domain: true },
          },
          // Bounded: saves accumulate, so the outbox loads the most recent 200
          // rather than an unbounded list.
          limit: 200,
          sort: '-createdAt',
          overrideAccess: false,
          req,
        })

        const items = saves.docs.map((save) => {
          const item = typeof save.item === 'object' && save.item ? (save.item as Item) : null
          const feed = item && typeof item.feed === 'object' && item.feed ? (item.feed as Feed) : null
          const domain = feed && feed.domain && typeof feed.domain === 'object' ? feed.domain : null
          const status = save.syncError ? 'error' : 'pending'
          return {
            id: String(save.id),
            // itemId lets the reader recreate the save on an undo-remove.
            itemId: item ? String(item.id) : null,
            title: item?.title ?? null,
            why: save.why,
            status,
            savedAt: save.createdAt,
            errorReason: save.syncError ?? null,
            feedTitle: feed?.title || feed?.url || 'Unknown feed',
            faviconUrl: domain && typeof domain.url === 'string' ? domain.url : null,
            // Uniform across rows by construction (one template per user), but
            // carried per-row because it describes what THIS entry will sync
            // as, which is what the row is about.
            bodyTemplateFallback: bodyTemplateBroken,
          }
        })

        return Response.json({ ok: true, items })
      },
    },
  },
})
